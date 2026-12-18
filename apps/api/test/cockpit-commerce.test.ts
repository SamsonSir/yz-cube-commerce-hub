process.env.COCKPIT_OFFLINE = 'true';
process.env.NODE_ENV = 'test';
delete process.env.COCKPIT_COMMERCE_SHOP_ID;
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import * as XLSX from '@e965/xlsx';
import sharp from 'sharp';
import {
  directoryInfo,
  mergeCandidate,
  updateSpec,
  parseSheet,
  groupFor,
  type Product,
} from '../src/cockpit-catalog';
import { MountProvider, DavProvider, bytes, scan } from '../src/cockpit-catalog-assets';
import { composeCover, styles } from '../src/cockpit-template';
import {
  afterVoucher,
  preflight,
  variation,
  type Listing,
  type Limits,
} from '../src/cockpit-publish-matrix';
import { priceGrid } from '../src/cockpit-phase-price';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { PublishQueue, type Job } from '../src/cockpit-publish';
import { SimulatedCommerce } from '../src/cockpit-publish-simulation';
import { PlatformWriteError } from '../src/shopee-client';
import type { Data, Platform } from '../src/cockpit-publish-platform';
const image = () =>
  sharp({ create: { width: 240, height: 150, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
const family = 'YZ3CSC28-W、YZ3CSC28-G（SC28三镜头WiFi、4G）';
const cards =
  '16G-32G-64G-128G内存卡（YZ3CSO16SD、YZ3CSO16SD-2、YZ3CSO32SD-2、YZ3CSO64SD-1、YZ3CSO128SD-1）';
test('real folder names split distinct models and five memory cards, ignored files and groups', () => {
  assert.deepEqual(directoryInfo(family).codes, ['YZ3CSC28-W', 'YZ3CSC28-G']);
  assert.equal(directoryInfo(cards).codes.length, 5);
  assert.equal(directoryInfo(cards).codes[0], 'YZ3CSO16SD');
  assert.deepEqual(
    ['白底图/1.jpg', '主图.png', 'sku/1.webp', '详情_01.jpg', '视频.mp4', 'Thumbs.db', '.DS_Store'].map(
      groupFor,
    ),
    ['白底图', '主图候选', 'SKU 规格图', '详情图', '视频', null, null],
  );
});
test('mount scan hashes aliases, imports parameters, incremental merge retains manual price/category and deleted hashes', async (t) => {
  const root = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'commerce-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, family);
  await mkdir(dir);
  const data = await image();
  await Promise.all([
    writeFile(join(dir, '图.png'), data),
    writeFile(join(dir, '图副本.png'), data),
    writeFile(join(dir, '参数.txt'), '色温：暖白\n默认售价：60'),
    writeFile(join(dir, '.DS_Store'), 'ignore'),
  ]);
  const c = await scan(new MountProvider(root), 'mount', family);
  assert.equal(c.assets.length, 1);
  assert.match(c.assets[0].thumbnail!, /^data:image\/webp/);
  const products: Product[] = [];
  mergeCandidate(products, c, true);
  assert.equal(products.length, 2);
  const p = products[0];
  assert.equal(p.price, 60);
  updateSpec(p, { 默认售价: '80', 分类: '手工', 色温: '自然' }, true);
  p.removed.push(p.assets.pop()!.hash);
  mergeCandidate(products, c, true);
  assert.deepEqual([p.assets.length, p.price, p.category, p.params.色温], [0, 80, '手工', '自然']);
  assert.equal(products[1].assets.length, 1);
  const single: Product[] = [];
  mergeCandidate(single, c, false);
  assert.equal(single.length, 1);
  assert.deepEqual(await readdir(root), [family]);
});
test('providers reject paths outside configured roots, WebDAV streams only same-origin direct children and closes streams on errors', async (t) => {
  const root = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'commerce-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const mount = join(root, 'allowed');
  await mkdir(mount);
  await writeFile(join(root, 'outside'), 'x');
  await symlink(join(root, 'outside'), join(mount, 'link'));
  const local = new MountProvider(mount);
  await assert.rejects(local.open('../outside'));
  await assert.rejects(local.open('link'));
  assert.deepEqual(await local.list(''), []);
  const requests: string[] = [];
  const dav = new DavProvider('https://nas.invalid/root', 'Basic simulated', async (url, opts) => {
    requests.push(opts!.method + ' ' + url);
    assert.equal(opts!.redirect, 'error');
    return new Response(
      opts!.method === 'PROPFIND'
        ? '<d:multistatus xmlns:d="DAV:"><d:response><d:href>/root/sku/</d:href><d:collection/></d:response><d:response><d:href>https://other.invalid/root/x</d:href></d:response></d:multistatus>'
        : 'data',
    );
  });
  assert.deepEqual(await dav.list(''), [{ name: 'sku', directory: true }]);
  await assert.rejects(dav.open('../outside'));
  assert.equal((await bytes(await dav.open('sku/a.png'))).toString(), 'data');
  assert.equal(requests.length, 2);
  const stream = Readable.from([Buffer.alloc(30)]);
  await assert.rejects(bytes(stream, 12));
  assert.equal(stream.destroyed, true);
});
test('Excel binary, OOXML, CSV and TXT import compatible numeric and parameter columns', () => {
  const rows = [{ 内部编码: 'A', 默认售价: '12.5', RAM: '64' }],
    book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), '商品');
  for (const type of ['xls', 'xlsx'] as const)
    assert.deepEqual(
      parseSheet('a.' + type, XLSX.write(book, { type: 'buffer', bookType: type })),
      rows,
    );
  assert.equal(parseSheet('a.csv', Buffer.from('内部编码,默认售价\nA,12.5'))[0]['默认售价'], '12.5');
  assert.equal(parseSheet('a.txt', Buffer.from('RAM：64'))[0].RAM, '64');
});
test('five shop styles render distinct 800 square covers with the original subject and escaped copy', async () => {
  const raw = await image();
  const images = new Set<string>();
  for (const style of styles) {
    const {bytes, shape} = await composeCover(raw, style, { headline: 'A<& B', name: 'Dash Cam', points: ['WiFi'] });
    const meta = await sharp(bytes).metadata();
    assert.deepEqual([meta.width, meta.height, meta.format, shape], [800, 800, 'jpeg', 'horizontal']);
    assert.ok(bytes.length < 2 * 1024 * 1024);
    const pixel = await sharp(bytes).extract({ left: 400, top: 465, width: 1, height: 1 }).raw().toBuffer();
    assert.ok(pixel[0] > 240 && pixel[1] < 10);
    images.add(bytes.toString('base64'));
  }
  assert.equal(images.size, 5);
});
function products() {
  const products: Product[] = [];
  for (const family of ['YZ123（主机）', 'YZ124（主机二）', 'YZ200（内存卡）', 'YZ201（备用电源）'])
    mergeCandidate(products, directoryInfo(family), true);
  return products.map((p, i) => ({
    ...p,
    packFee: 3,
    cost: i < 2 ? 6 : 0.6,
    price: i < 2 ? 100 : 10,
    weight: i < 2 ? 1 : 0.1,
  }));
}
const limits: Limits = {
  count: 50,
  ratio: 5,
  titleMin: 1,
  titleMax: 120,
  descMin: 1,
  descMax: 4000,
  optionMax: 30,
  required: [1],
};
function draft(): Listing {
  return {
    shop: 'sim-ph',
    category: '室内摄像头',
    name: 'Camera Kit',
    description: 'Local camera bundle',
    categoryId: 1001,
    logisticId: 7001,
    attributes: [
      { attribute_id: 1, attribute_value_list: [{ value_id: 0, original_value_name: 'ABS' }] },
    ],
    rows: priceGrid(products(), {mains:['YZ123','YZ124'], accessories:['YZ200','YZ201'],stock:9}).rows,
    discount: 2000,
    vouchers: [3000],
  };
}
test('publish validation compacts disabled grid rows and enforces price ratio, stock and count', () => {
  const d = draft();
  assert.equal(afterVoucher(118, { minimum: 100, amount: 0, percent: 0.1, cap: 8 }), 110);
  assert.equal(afterVoucher(99, { minimum: 100, amount: 10, percent: 0, cap: 0 }), 99);
  d.rows[0].enabled = false;
  assert.equal(variation(preflight(d, limits), 12, {}).model.length, 7);
  d.rows[1].stock = 0;
  assert.throws(() => preflight(d, limits), /库存/);
  d.rows[1].stock = 9;
  d.rows[1].original = 10000;
  assert.throws(() => preflight(d, limits), /价差/);
  assert.throws(() => preflight(d, { ...limits, count: 2 }), /数量/);
});
function fixture(failStep = '', loseCreate = false) {
  const store = new CommerceStore(':memory:'),
    sim = new SimulatedCommerce(store, 'sim-ph');
  const calls: string[] = [];
  let count = 0,
    now = 1000000;
  const platform: Platform = {
    get: (path, q) => sim.get(path, q),
    post: async (path, b) => {
      calls.push(path);
      if (path === failStep && !count++) {
        if (loseCreate) {
          await sim.post(path, b);
          throw new PlatformWriteError(true, '回执丢失');
        }
        throw new PlatformWriteError(false, '模拟拒绝');
      }
      return sim.post(path, b);
    },
  };
  const queue = new PublishQueue(store, {
    now: () => now,
    interval: 1000,
    platform: () => platform,
    image: async (_j, k) => 'image-' + k,
  });
  return { store, sim, queue, calls, advance: (ms: number) => (now += ms) };
}
async function categoryVoucher(f: ReturnType<typeof fixture>) {
  await f.sim.post('discount/add_discount', {discount_name:'Configured discount'});
  const v = await f.sim.post('voucher/add_voucher', {
    voucher_type: 2,
    minimum: 0,
    item_id_list: [123],
    voucher_name: 'existing',
  });
  return v.voucher_id;
}
test('REVIEWING persists, NORMAL resumes scheduled discounts and preserves existing classification voucher products', async () => {
  const f = fixture();
  try {
    const vid = await categoryVoucher(f),
      job = f.queue.enqueue('local-test-job-01', 'tester', draft(), 'cover', [], []);
    await f.queue.tick();
    let saved = f.store.get<Job>('job', job.id)!;
    assert.equal(saved.status, 'waiting');
    assert.ok(!f.calls.includes('discount/add_discount_item'));
    await f.queue.tick();
    assert.equal(f.store.get<Job>('job', job.id)!.status, 'waiting');
    f.advance(1100);
    await f.queue.tick();
    saved = f.store.get<Job>('job', job.id)!;
    assert.equal(saved.status, 'done');
    assert.deepEqual(saved.voucherIds, [vid]);
    const v = await f.sim.get('voucher/get_voucher', { voucher_id: vid });
    assert.deepEqual(v.item_id_list, [123, saved.item]);
    const d = await f.sim.get('discount/get_discount', { discount_id: saved.discountId });
    assert.equal(d.item_list[0].model_list[0].model_promotion_price, draft().rows[0].promo);
    const models = await f.sim.get('product/get_model_list', { item_id: saved.item });
    assert.equal(models.model[0].original_price, draft().rows[0].original);
    assert.equal(f.queue.enqueue(job.id, 'tester', draft(), 'cover', [], []).item, saved.item);
    await f.queue.run(job.id);
    assert.equal(f.calls.filter((x) => x === 'product/add_item').length, 1);
  } finally {
    f.store.close();
  }
});
test('uncertain create reconciles marker on restart, rejected discount resumes its failed step without creating a second item', async () => {
  for (const path of ['product/add_item', 'discount/add_discount_item']) {
    const f = fixture(path, path === 'product/add_item');
    try {
      await categoryVoucher(f);
      const job = f.queue.enqueue('local-test-job-02', 'tester', draft(), 'cover', [], []);
      let j = await f.queue.run(job.id);
      if (j.status === 'waiting') {
        f.advance(2000);
        j = await f.queue.run(job.id);
      }
      assert.equal(j.status, 'failed');
      const original = j.item;
      j = await f.queue.run(job.id);
      if (j.status === 'waiting') j = await f.queue.run(job.id);
      assert.equal(j.status, 'done');
      if (original) assert.equal(j.item, original);
      assert.equal(f.calls.filter((x) => x === 'product/add_item').length, 1);
    } finally {
      f.store.close();
    }
  }
});
test('voucher rejection retains item and discount receipts for retry; incomplete readback cannot complete', async () => {
  const f = fixture('voucher/update_voucher');
  try {
    const vid = await categoryVoucher(f),
      job = f.queue.enqueue('local-test-job-03', 'tester', draft(), 'cover', [], []);
    await f.queue.run(job.id);
    const j = await f.queue.run(job.id);
    assert.equal(j.status, 'failed');
    assert.deepEqual(j.expectedVoucherItems?.[vid], [123]);
    assert.ok(j.discountId && j.item);
    assert.match(j.error, /模拟拒绝/);
    const restore = f.sim.get.bind(f.sim);
    f.sim.get = async (path, q) => {
      const r = await restore(path, q);
      return path === 'voucher/get_voucher' ? { ...r, item_id_list: [] } : r;
    };
    assert.equal((await f.queue.run(job.id)).status, 'failed');
    assert.equal(f.calls.filter((x) => x === 'product/add_item').length, 1);
  } finally {
    f.store.close();
  }
});

test('publishing reopens durable receipts after a process restart without creating a second item', async (t) => {
  const dir = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'commerce-restart-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'tasks.db');
  const open = () => {
    const db = new CommerceStore(file),
      platform = new SimulatedCommerce(db, 'sim-ph');
    return {
      db,
      platform,
      queue: new PublishQueue(db, { platform: () => platform, image: async () => 'image' }),
    };
  };
  const first = open(),
    d = draft();
  await first.platform.post('discount/add_discount', {discount_name:'Configured discount'});
  d.vouchers = [];
  const job = first.queue.enqueue('restart-disk-test', 'tester', d, 'cover', [], []);
  const waiting = await first.queue.run(job.id);
  assert.equal(waiting.status, 'waiting');
  first.db.close();
  const second = open();
  try {
    const completed = await second.queue.run(job.id);
    assert.equal(completed.status, 'done', completed.error);
    assert.equal(completed.item, waiting.item);
    assert.equal(
      (
        await second.platform.get('product/get_item_list', {
          item_status: 'NORMAL',
          offset: 0,
          page_size: 100,
        })
      ).item.length,
      1,
    );
  } finally {
    second.db.close();
  }
});

test('Shopee uploads preserve the 800px minimum for small, tall and EXIF-rotated images', async () => {
  const { prepareShopeeUploadImage } = await import('../src/cockpit-commerce');
  for (const [width, height, orientation, expectedWidth, expectedHeight, corrected] of [
    [474, 471, 1, 800, 795, true],
    [790, 2500, 1, 800, 2532, true],
    [900, 5000, 1, 900, 4000, true],
    [1200, 600, 6, 800, 1600, true],
    [1600, 2400, 1, 1333, 2000, false],
  ] as const) {
    const raw = await sharp({ create: { width, height, channels: 3, background: 'white' } })
      .jpeg().withMetadata({ orientation }).toBuffer();
    const result = await prepareShopeeUploadImage(raw);
    const info = await sharp(result.buffer).metadata();
    assert.equal(info.width, expectedWidth);
    assert.equal(info.height, expectedHeight);
    assert.equal(result.upscaled, corrected);
  }
});

test('on-demand source buffers leave only metadata and cached per-shop image IDs on success and failure', async (t) => {
  const { Commerce } = await import('../src/cockpit-commerce');
  const root = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'commerce-media-')),
    previous = process.env.COCKPIT_COMMERCE_DIR;
  process.env.COCKPIT_COMMERCE_DIR = root;
  const service = new Commerce(),
    raw = await image();
  const hash = (await import('../src/cockpit-catalog')).digest(raw),
    p = products()[0];
  p.assets = [{ source: 'browser:drop', path: 'sample.png', hash, group: '白底图' }];
  service.catalog.putProduct(p);
  service.db.put('image', 'shopA/' + hash, 'undersized-legacy-id');
  let writes = 0;
  service.platform = () => ({
    get: async () => ({}),
    post: async () => {
      if (++writes === 1) throw Error('模拟传输失败');
      return { image_info: { image_id: 'remote-' + writes } };
    },
  });
  try {
    await assert.rejects(service.upload('shopA', 'test', hash, raw.toString('base64')), /模拟传输失败/);
    assert.equal(await service.upload('shopA', 'test', hash, raw.toString('base64')), 'remote-2');
    assert.equal(await service.upload('shopA', 'test', hash), 'remote-2');
    assert.equal(await service.upload('shopB', 'test', hash, raw.toString('base64')), 'remote-3');
    assert.equal(service.db.get('image', 'shopA/w800/' + hash), 'remote-2');
    const qualified = await sharp({ create: { width: 800, height: 800, channels: 3, background: 'white' } })
      .jpeg().toBuffer();
    const qualifiedKey = await service.saveImage(qualified);
    service.db.put('image', 'shopA/' + qualifiedKey, 'qualified-legacy-id');
    assert.equal(await service.upload('shopA', 'test', qualifiedKey), 'qualified-legacy-id');
    assert.equal(writes, 3);
    assert.ok(
      (await readdir(root)).every((name) =>
        /^catalog(?:-simulation)?\.sqlite(?:-shm|-wal)?$/.test(name),
      ),
    );
    for (const name of await readdir(root)) {
      const content = await (await import('node:fs/promises')).readFile(join(root, name));
      assert.equal(content.includes(raw), false);
      assert.equal(content.includes(raw.toString('base64')), false);
    }
  } finally {
    service.onModuleDestroy();
    if (previous === undefined) delete process.env.COCKPIT_COMMERCE_DIR;
    else process.env.COCKPIT_COMMERCE_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});
