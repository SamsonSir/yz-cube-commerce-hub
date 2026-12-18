import 'reflect-metadata';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { SimulatedCommerce } from '../src/cockpit-publish-simulation';
import { PublishQueue } from '../src/cockpit-publish';
import { liveCommercePlatform } from '../src/cockpit-commerce-live';
import { voucherBody } from '../src/cockpit-publish-platform';
import { ShopeeClient, signature, PlatformWriteError } from '../src/shopee-client';
import type { ShopeeApp } from '../src/config';
import type { Shops } from '../src/shops';
import type { Listing } from '../src/cockpit-commerce-types';

const draft = (): Listing => ({
  shop: 'sim-ph',
  name: 'Camera',
  description: 'Camera package',
  category: '室内摄像头',
  categoryId: 1001,
  logisticId: 7001,
  attributes: [{ attribute_id: 1, attribute_value_list: [{ value_id: 0, original_value_name: 'ABS' }] }],
  rows: [
    {
      sku: 'CAM',
      main: 'CAM',
      parts: [],
      options: ['Standard'],
      stock: 10,
      enabled: true,
      limit: 1,
      cost: 50,
      base: 100,
      weight: 1,
      original: 100,
      promo: 80,
      image: '',
    },
  ],
  discount: 2000,
  vouchers: [3000],
});
const coupon = { voucher: { minimum: 50, amount: 0, percent: 0.1, cap: 5 }, quantity: 100, duration: 30 };
test('signed v2 requests to the local simulated upstream cover multipart, UNLIST, review, discount, percentage voucher and readback', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 8, 0, 0) });
  const db = new CommerceStore(':memory:'),
    sim = new SimulatedCommerce(db, 'sim-ph'),
    calls: string[] = [];
  const app: ShopeeApp = {
    id: 'test',
    name: 'simulated',
    environment: 'sandbox',
    partnerId: 21,
    partnerKey: randomBytes(32).toString('hex'),
    baseUrl: 'https://shopee.invalid',
  };
  const original = globalThis.fetch;
  const config = {
    COCKPIT_COMMERCE_LIVE_WRITE: 'true',
    COCKPIT_ORDER_APP_ID: 'test',
    COCKPIT_COMMERCE_SHOP_ID: '17',
  };
  for (const [k, v] of Object.entries(config)) {
    const previous = process.env[k];
    process.env[k] = v;
    t.after(() => {
      if (previous === undefined) delete process.env[k];
      else process.env[k] = previous;
    });
  }
  t.after(() => {
    globalThis.fetch = original;
    db.close();
  });
  const handle = async (req: Request) => {
    const url = new URL(req.url);
    assert.equal(url.origin, app.baseUrl);
    assert.equal(
      url.searchParams.get('sign'),
      signature(app, url.pathname, Number(url.searchParams.get('timestamp')), 'sim-token', '17'),
    );
    assert.ok(url.pathname.startsWith('/api/v2/'));
    const path = url.pathname.slice(8);
    calls.push(req.method + ' ' + path);
    const query = Object.fromEntries(
      [...url.searchParams].map(([k, v]) => [
        k,
        /^(item_id|category_id_list|page_no|page_size|offset|voucher_id|discount_id)$/.test(k)
          ? Number(v)
          : v,
      ]),
    );
    let result;
    if (req.method === 'GET') result = await sim.get(path, query);
    else {
      const data = Buffer.from(await req.arrayBuffer());
      if (path === 'media_space/upload_image') {
        assert.match(String(req.headers.get('content-type')), /multipart\/form-data/);
        assert.match(data.toString(), /name="image"/);
        result = { image_info: { image_id: 'test-image' } };
      } else {
        const body = JSON.parse(data.toString());
        if (path === 'voucher/add_voucher') {
          assert.equal(body.reward_type, 2);
          assert.equal(body.percentage, 10);
          assert.equal(body.max_price, 5);
          assert.equal(body.item_id_list.length, 0);
        }
        if (path === 'product/add_item') {
          assert.equal(body.item_status, 'UNLIST');
          assert.equal(body.original_price, 100);
          assert.ok(!('promo' in body));
        }
        result = await sim.post(path, body);
      }
    }
    return Response.json({ error: '', response: result });
  };
  const server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const response = await handle(
        new Request(new URL(req.url!, app.baseUrl), {
          method: req.method,
          headers: { 'content-type': req.headers['content-type'] || '' },
          body: chunks.length ? new Uint8Array(Buffer.concat(chunks)) : undefined,
        }),
      );
      res.writeHead(response.status, { 'content-type': 'application/json' });
      res.end(await response.text());
    } catch {
      res.writeHead(500);
      res.end('{"error":"invalid_test_request"}');
    }
  });
  try {
    const listening = once(server, 'listening');
    server.listen(0, '127.0.0.1');
    await listening;
    app.baseUrl = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    t.diagnostic(
      'Sandbox disallows loopback listening. Checking signed requests and serialized multipart in memory.',
    );
    globalThis.fetch = (input, init) => handle(new Request(input, init));
  }
  const client = new ShopeeClient(),
    adapter = liveCommercePlatform(
      {
        list: async () => [
          {
            id: 'conn-test',
            appId: 'test',
            shopId: '17',
            region: 'PH',
            environment: 'live',
            status: 'CONNECTED',
          },
        ],
        read: (_shop: string, _actor: string, path: string, q: Record<string, string>) =>
          client.read(app, path, 'sim-token', '17', q),
        write: (_shop: string, _actor: string, path: string, b: object) =>
          client.write(app, path, 'sim-token', '17', b),
      } as unknown as Shops,
      '17',
      'tester',
      'publish',
    );
  const queue = new PublishQueue(db, {
    platform: () => adapter,
    image: async () => {
      const form = new FormData();
      form.set('image', new Blob(['simulated bytes'], { type: 'image/jpeg' }), 'camera.jpg');
      return (await adapter.post('media_space/upload_image', form)).image_info.image_id;
    },
  });
  await adapter.post('discount/add_discount', { discount_name: 'Group discount' });
  await adapter.post(
    'voucher/add_voucher',
    voucherBody('Group voucher', 'ABCDE', 2, coupon, Math.floor(Date.now() / 1000) - 90, []),
  );
  const j = queue.enqueue('transport-loopback-01', 'tester', draft(), 'cover', [], []);
  assert.equal((await queue.run(j.id)).status, 'waiting');
  const result = await queue.run(j.id);
  assert.equal(result.status, 'done', result.error);
  assert.deepEqual(result.estimated, { CAM: 75 });
  assert.ok(calls.includes('GET discount/get_discount'));
  assert.ok(calls.includes('GET voucher/get_voucher'));
});
test('voucher readback retry preserves the original voucher, other items and submitted terms', async () => {
  const db = new CommerceStore(':memory:');
  try {
    const sim = new SimulatedCommerce(db, 'sim-ph'),
      d = draft();
    await sim.post('discount/add_discount', { discount_name: 'Group discount' });
    const args = voucherBody('Camera vouchers', 'ABCDE', 2, coupon, Math.floor(Date.now() / 1000), [44]);
    const old = (await sim.post('voucher/add_voucher', args)).voucher_id;
    let rejected = false;
    const platform = {
      get: sim.get.bind(sim),
      post: async (path: string, body: any) => {
        if (path === 'voucher/update_voucher' && body.voucher_id === old && !rejected) {
          rejected = true;
          throw new PlatformWriteError(false, '模拟暂时不可用');
        }
        return sim.post(path, body);
      },
    };
    const queue = new PublishQueue(db, { platform: () => platform, image: async () => 'image' });
    const j = queue.enqueue('voucher-retry-job-01', 'tester', d, 'cover', [], []);
    await queue.run(j.id);
    const failed = await queue.run(j.id);
    assert.equal(failed.step, 'voucher');
    assert.equal(failed.status, 'failed');
    const result = await queue.run(j.id);
    assert.equal(result.status, 'done', result.error);
    assert.equal(result.item, 1000);
    assert.deepEqual(result.draft.vouchers, [old]);
    assert.deepEqual(result.voucherIds, [old]);
    assert.deepEqual(result.receipts?.vouchers?.[0].itemIds, [44, 1000]);
    assert.equal(result.receipts?.vouchers?.[0].terms.percent, 0.1);
    assert.equal(queue.enqueue('browser-refresh-key', 'tester', d, 'cover', [], []).id, j.id);
  } finally {
    db.close();
  }
});
test('review timeout at 24h keeps the original item and concurrent workers cannot acquire its shop twice', async () => {
  const db = new CommerceStore(':memory:');
  try {
    const sim = new SimulatedCommerce(db, 'sim-ph');
    await sim.post('discount/add_discount', { discount_name: 'Group discount' });
    let now = 1000;
    const platform = {
      post: sim.post.bind(sim),
      get: async (path: string, q?: any) => {
        const r = await sim.get(path, q);
        if (path === 'product/get_item_base_info')
          r.item_list = r.item_list.map((v: any) => ({
            ...v,
            item_status: v.item_status === 'NORMAL' ? 'REVIEWING' : v.item_status,
          }));
        return r;
      },
    };
    const queue = new PublishQueue(db, {
      platform: () => platform,
      image: async () => 'image',
      now: () => now,
    });
    const j = queue.enqueue('timeout-test-job', 'tester', { ...draft(), vouchers: [] }, 'cover', [], []);
    await Promise.all([queue.run(j.id), assert.rejects(queue.run(j.id), /正在执行/)]);
    now += 86400001;
    await queue.tick();
    const saved = db.get<any>('job', j.id);
    assert.equal(saved.item, 1000);
    assert.equal(saved.status, 'failed');
    assert.match(saved.error, /24 小时/);
    assert.deepEqual((await sim.get('discount/get_discount', { discount_id: 2000 })).item_list, []);
  } finally {
    db.close();
  }
});
