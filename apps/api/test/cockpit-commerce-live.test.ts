import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Commerce } from '../src/cockpit-commerce';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { ShopSettings } from '../src/cockpit-phase-settings';
import { SimulatedCommerce } from '../src/cockpit-publish-simulation';
import { liveCommercePlatform } from '../src/cockpit-commerce-live';
import { PublishQueue } from '../src/cockpit-publish';
import type { Job, Listing } from '../src/cockpit-commerce-types';
import { Shops } from '../src/shops';
import type { Data } from '../src/cockpit-publish-platform';

const shop = '8291';
function env(t: TestContext, values: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(values)) {
    const old = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
}
function setup(t: TestContext) {
  env(t, {
    COCKPIT_ORDER_APP_ID: 'goods',
    COCKPIT_COMMERCE_SHOP_ID: shop,
    COCKPIT_COMMERCE_LIVE_WRITE: undefined,
    COCKPIT_OFFLINE: undefined,
  });
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const sim = new SimulatedCommerce(db, shop);
  const row = {
    id: 'target',
    appId: 'goods',
    shopId: shop,
    region: 'PH',
    shopName: 'TestCam',
    environment: 'live',
    status: 'CONNECTED',
  };
  const rows = [
    { ...row, id: 'ads', appId: 'ads' },
    { ...row, id: 'other', shopId: '777' },
    { ...row, id: 'sandbox', environment: 'sandbox' },
    row,
  ];
  const calls: string[] = [];
  const shops = {
    list: async () => rows,
    read: async (id: string, _actor: string, path: string, query: Data) => {
      assert.equal(id, 'target');
      calls.push('GET ' + path);
      return sim.get(path.slice(8), query);
    },
    readWithoutRefresh: async (id: string, path: string, query: Data) => {
      assert.equal(id, 'target');
      calls.push('STRICT ' + path);
      return sim.get(path.slice(8), query);
    },
    write: async (id: string, _actor: string, path: string, body: Data) => {
      assert.equal(id, 'target');
      calls.push('POST ' + path);
      return sim.post(path.slice(8), body);
    },
  } as unknown as Shops;
  return { db, sim, shops, row, calls };
}
test('production mode isolates storage, signs only for its exact authorized shop, and denies writes until explicitly opened and confirmed', async (t) => {
  const { shops, row, calls } = setup(t);
  const dir = await mkdtemp(join(tmpdir(), 'live-commerce-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  env(t, { COCKPIT_COMMERCE_DIR: dir });
  const service = new Commerce(shops);
  assert.equal(service.simulated, false);
  const platform = service.platform(shop, 'operator', 'publish');
  await platform.get('product/get_category');
  await assert.rejects(platform.post('product/add_item', {}), /真实上架未开启/);
  await assert.rejects(service.links.publish('missing', {}, 'actor'), /真实上架未开启/);
  service.db.put('proof', 'live', true);
  service.onModuleDestroy();
  process.env.COCKPIT_COMMERCE_LIVE_WRITE = 'true';
  assert.throws(() => service.platform('777'), /范围/);
  await assert.rejects(service.platform().post('product/add_item', {}), /确认/);
  await assert.rejects(
    service.platform(shop, 'operator', 'optimize').post('product/unlist_item', {}),
    /确认/,
  );
  await assert.rejects(
    service.platform(shop, 'operator', 'optimize').get('product/get_item/../other'),
    /范围/,
  );
  const strict = liveCommercePlatform(shops, shop, 'diagnostic', undefined, true);
  await strict.get('logistics/get_channel_list');
  await assert.rejects(strict.post('product/add_item', {}), /确认/);
  row.region = 'MY';
  await assert.rejects(platform.get('product/get_category'), /有效.*授权/);
  assert.deepEqual(calls, [
    'GET /api/v2/product/get_category',
    'STRICT /api/v2/logistics/get_channel_list',
  ]);
  env(t, { NODE_ENV: 'test', COCKPIT_OFFLINE: 'true' });
  const offline = new Commerce();
  assert.equal(offline.simulated, true);
  assert.equal(offline.db.get('proof', 'live'), undefined);
  offline.onModuleDestroy();
  assert.deepEqual((await readdir(dir)).filter((s) => s.endsWith('.sqlite')).sort(), [
    'catalog-live-' + shop + '.sqlite',
    'catalog-simulation.sqlite',
  ]);
});
test('explicitly confirmed publishing and retry use the scoped live adapter and recover a lost coupon creation receipt', async (t) => {
  const { db, sim, shops, calls } = setup(t);
  const make = (purpose: 'publish') => liveCommercePlatform(shops, shop, 'operator', purpose);
  const settings = new ShopSettings(db, shop, liveCommercePlatform(shops, shop, ''));
  const now = Math.floor(Date.now() / 1000);
  let c = await settings.promotion({
    revision: 0,
    kind: 'discount',
    name: 'Activity',
    start: now - 100,
    end: now + 86400,
  });
  c = await settings.promotion({
    revision: c.revision,
    kind: 'voucher',
    name: 'Coupon',
    scope: 'group',
    start: now - 100,
    end: now + 86400,
    quantity: 10,
    voucher: { minimum: 0, amount: 10, cap: 0, percent: 0 },
  });
  assert.equal(calls.length, 0);
  const draft: Listing = {
    shop,
    category: 'group-A',
    categoryId: 1001,
    name: 'Home Camera',
    description: 'Indoor network camera',
    attributes: [
      { attribute_id: 1, attribute_value_list: [{ value_id: 0, original_value_name: 'ABS' }] },
    ],
    rows: [
      {
        main: 'CAM',
        parts: [],
        sku: 'CAM-1',
        options: ['Camera'],
        enabled: true,
        stock: 10,
        limit: 0,
        cost: 20,
        weight: 0.5,
        base: 539,
        original: 1099,
        promo: 539,
        image: 'white',
      },
    ],
    discount: c.discounts[0].id,
    discountPlan: c.discounts[0].plan,
    vouchers: [c.coupons[0].id],
    voucherPlans: [c.coupons[0].voucherPlan!],
  };
  let clock = Date.now();
  const queue = new PublishQueue(db, {
    shop,
    liveShop: shop,
    now: () => clock,
    platform: (_, purpose) => make(purpose || 'publish'),
    image: async () => 'image',
  });
  const legacy = {
    ...queue.enqueue('confirmed-live-link', 'operator', draft, 'cover', [], []),
    id: 'legacy',
  };
  delete legacy.confirmedLiveShop;
  db.put('job', 'legacy', legacy);
  await assert.rejects(queue.run('legacy'), /确认记录/);
  process.env.COCKPIT_COMMERCE_LIVE_WRITE = 'true';
  const write = shops.write.bind(shops);
  let lost = true;
  shops.write = async (...args) => {
    const response = await write(...args);
    if (args[2].endsWith('/voucher/add_voucher') && lost) {
      lost = false;
      throw new Error('模拟回执丢失');
    }
    return response;
  };
  sim.failNext(2);
  await queue.run('confirmed-live-link');
  const planned = await queue.run('confirmed-live-link');
  assert.equal(planned.status, 'waiting');
  clock = planned.next;
  const failed = await queue.run('confirmed-live-link');
  assert.deepEqual([failed.status, failed.step], ['failed', 'discount']);
  const coupon = await queue.run(failed.id);
  assert.deepEqual([coupon.status, coupon.step], ['failed', 'voucher']);
  const pending = await queue.run(failed.id);
  clock = pending.next;
  const complete = await queue.run(failed.id);
  assert.equal(complete.status, 'done', complete.error);
  assert.equal(complete.receipts?.vouchers?.[0].id, settings.read().coupons[0].platformId);
  assert.equal(complete.estimated?.['CAM-1'], 529);
  assert.equal(db.get<Job>('job', 'legacy')?.status, 'queued');
  assert.equal(calls.filter((c) => c === 'POST /api/v2/product/add_item').length, 1);
  assert.equal(calls.filter((c) => c === 'POST /api/v2/voucher/add_voucher').length, 1);
});
test('strictly GET-only checks stop on expired authorization without triggering refresh or a remote operation', async () => {
  const db = {
    shopConnection: { findUnique: async () => ({ status: 'CONNECTED', accessExpiresAt: new Date(0) }) },
  };
  const shops = new Shops(db as never, {} as never, {} as never);
  await assert.rejects(shops.readWithoutRefresh('id', '/api/v2/product/get_category', {}), /续期/);
});

test('production cockpit HTTP confirms the displayed revision and signed member scope before publishing; reads back original prices, discounted models and voucher', async (t) => {
  const f = setup(t),
    dir = await mkdtemp(join(tmpdir(), 'live-http-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  env(t, {
    NODE_ENV: 'test',
    COCKPIT_COMMERCE_DIR: dir,
    COCKPIT_STATE_FILE: join(dir, 'state.json'),
    COCKPIT_RELEASE_STANDBY: 'true',
    SHOPEE_APPS_FILE: undefined,
    LISTING_DATA_DIR: dir,
    WEB_ORIGIN: 'http://127.0.0.1:3100',
    TOKEN_ENCRYPTION_KEY: (await import('node:crypto')).randomBytes(32).toString('base64'),
  });
  const { createCockpitApp } = await import('../src/cockpit-main');
  const { Database } = await import('../src/database');
  const { Auth } = await import('../src/auth');
  const { CockpitMembers } = await import('../src/cockpit-members');
  const { createExamples } = await import('../src/cockpit-phase-examples');
  const { simulationAi } = await import('../src/cockpit-phase-ai');
  const { request, checkBrowserPhotos } = await import('./commerce-test-http');
  const app = await createCockpitApp();
  t.after(() => app.close());
  const db = app.get(Database);
  db.onModuleInit = async () => {};
  db.onModuleDestroy = async () => {};
  // Replace only boundaries: persisted sessions, member lookup, image/copy inference, Shopee transport.
  const auth = app.get(Auth),
    members = app.get(CockpitMembers);
  auth.onModuleInit = async () => {};
  auth.session = async () => ({ id: 'session', userId: 'member', user: { id: 'member' } }) as never;
  let assigned = [shop];
  members.scope = async () => ({
    role: 'operator',
    enabled: true,
    shops: assigned,
    sales: false,
    commission: false,
    revision: 1,
    name: '运营',
  });
  Object.assign(app.get(Shops), f.shops);
  const s = app.get(Commerce);
  Object.defineProperty(s, 'ai', { get: () => simulationAi });
  s.aiStatus = () => ({
    mode: 'live',
    source: 'cockpit',
    configured: true,
    planner: true,
    image: true,
    cutout: true,
  });
  await app.init();
  const {
    ids: [id],
  } = await createExamples(s);
  const server = app.getHttpServer();
  const req = (method: string, path: string, body?: unknown) => request(server, method, path, body);
  const state = await req('GET', '');
  assert.deepEqual([state.data.simulated, state.data.liveWrite], [false, false]);
  assert.equal(state.data.shop.name, 'TestCam');
  await checkBrowserPhotos(server, shop);
  let detail = await req('GET', '/links/' + id);
  for (const attr of detail.data.review.requiredAttributes) {
    if (attr.value) continue;
    detail = await req('POST', '/links/' + id + '/content/attribute.set', {
      revision: detail.data.revision,
      key: attr.key,
      value: attr.options[0],
    });
    assert.equal(detail.status, 201, JSON.stringify(detail.data));
  }
  const revision = detail.data.revision;
  assert.equal(detail.data.status, 'ready', JSON.stringify(detail.data.issues));
  assert.ok(detail.data.platform.logistics.length > 0);
  assert.equal(
    (await req('POST', '/links/' + id + '/publish', { revision, confirmed: true })).status,
    403,
  );
  process.env.COCKPIT_COMMERCE_LIVE_WRITE = 'true';
  assert.equal(
    (
      await request(
        server,
        'POST',
        '/links/' + id + '/publish',
        { revision, confirmed: true },
        'admin',
        'https://other.invalid',
      )
    ).status,
    403,
  );
  assigned = ['771'];
  assert.equal(
    (await req('POST', '/links/' + id + '/publish', { revision, confirmed: true })).status,
    403,
  );
  assigned = [shop];
  assert.equal((await req('POST', '/links/' + id + '/publish', { revision })).status, 400);
  assert.equal(
    (
      await req('POST', '/batch/publish', {
        ids: [id],
        confirmed: true,
        revisions: { [id]: revision - 1 },
      })
    ).status,
    409,
  );
  assert.ok(!f.calls.some((c) => c.startsWith('POST')));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  f.sim.failNext(2);
  const submitted = await req('POST', '/batch/publish', {
    ids: [id],
    confirmed: true,
    revisions: { [id]: revision },
  });
  assert.equal(submitted.status, 201, JSON.stringify(submitted.data));
  const pendingDiscount = await s.queue.run(id);
  t.mock.timers.setTime(pendingDiscount.next);
  await s.queue.run(id);
  const failed = await req('GET', '/links/' + id);
  assert.equal(failed.data.status, 'failed', JSON.stringify(failed.data.progress));
  const resumed = await req('POST', '/links/' + id + '/retry', {});
  assert.equal(resumed.data.status, 'running');
  t.mock.timers.setTime(s.db.get<Job>('job', id)!.next);
  await s.queue.tick();
  const retry = await req('GET', '/links/' + id);
  assert.equal(retry.data.status, 'live', JSON.stringify(retry.data.progress));
  assert.equal(retry.data.itemId, failed.data.itemId);
  assert.equal(
    retry.data.receipts.models.length,
    detail.data.grid.rows.filter((r: Data) => r.enabled).length,
  );
  for (const m of retry.data.receipts.discount.models) {
    const r = detail.data.grid.rows.find((r: Data) => r.sku === m.sku);
    assert.equal(m.promo, r.promo);
    assert.equal(retry.data.estimated[m.sku], r.final);
  }
  assert.equal(f.calls.filter((c) => c === 'POST /api/v2/product/add_item').length, 1);
});
