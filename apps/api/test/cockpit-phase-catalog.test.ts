import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as xlsx from '@e965/xlsx';
import sharp from 'sharp';
import { confirmCreatedSkuProduct, savedSkuMap, skuMappingFor } from '../src/cockpit-sku-map';
import { digest } from '../src/cockpit-catalog';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { PhaseCatalog } from '../src/cockpit-phase-catalog';
import { photoSources } from '../src/cockpit-catalog-photos';
import {
  defaultPricing,
  priceGrid,
  priceImpact,
  type GridInput,
  type PriceQuote,
} from '../src/cockpit-phase-price';
import { variation } from '../src/cockpit-publish-matrix';
import type { Product } from '../src/cockpit-commerce-types';
function product(
  code: string,
  name: string,
  cost: number,
  price: number,
  packFee: number,
  accessory = false,
): Product {
  return {
    code,
    name,
    optionName: name,
    role: accessory ? '配件' : '主商品',
    category: '室内监控',
    family: name,
    params: {},
    tags: [],
    points: [],
    assets: [{ source: 'synthetic', hash: 'image-' + code, path: 'test.jpg', group: '白底图', whiteVerified:true }],
    packing: [],
    removed: [],
    edited: [],
    cost,
    price,
    packFee,
    weight: 0.5,
    dimensions: '',
    paramStatus: 'confirmed',
  };
}
const host = product('A', 'Bulb', 41.5, 539, 3);
test('resolve model hints below a shared multi-resolution folder and prefer the main-photo directory', () => {
  const family = 'YZTEST（2MP、3MP太空人）';
  const assets = ['资料/备用.jpg', '0-主图候选/产品.jpg', '3MP/正面.jpg'].map(path =>
    ({source:'browser', group:'主图候选' as const, path:family + '/' + path, hash:path}));
  assert.deepEqual(photoSources({...host, family, optionName:'2MP', assets}).map(v => v.asset.hash),
    ['0-主图候选/产品.jpg', '资料/备用.jpg']);
});
const hosts = [host, product('B', '3MP', 58, 1129, 4.5), product('C', '2MP', 58, 829, 4.5)];
const coupon = { minimum: 600, percent: 0.1, cap: 150, amount: 0 };
test('November oracle: bulb ₱539 −2.4%, 3MP ₱1129 23.8%, 2MP ₱829 and −4.7% after best single coupon', () => {
  const cable = product('L', 'Cable', 5.5, 39, 0, true);
  const g = priceGrid(
    [...hosts, cable],
    { mains: hosts.map((p) => p.code), accessories: ['L'] },
    defaultPricing,
    [{ ids: ['C', 'L'], normal: 889, cost: 63.5 }],
    [coupon, { ...coupon, amount: 30, percent: 0 }],
  );
  const bare = g.rows.filter((r) => !r.parts.length);
  assert.deepEqual(
    bare.map((r) => r.promo),
    [539, 1129, 829],
  );
  assert.deepEqual(
    bare.map((r) => r.margin!.toFixed(1)),
    ['-2.4', '23.8', '4.5'],
  );
  assert.deepEqual(
    bare.map((r) => r.final),
    [539, 1016, 746],
  );
  assert.equal(bare[2].marginAfter!.toFixed(1), '-3.5');
  const twoMP = g.rows.filter((r) => r.main === 'C');
  assert.equal(Math.min(...twoMP.map((r) => r.promo)), 829);
  assert.equal(Math.min(...twoMP.map((r) => r.marginAfter!)).toFixed(1), '-4.7');
  assert.ok(g.warnings.some((w) => w.code === 'voucherLoss' && w.keys.includes(twoMP[1].key)));
});
test('loss acknowledgement is specific to the current economic inputs; disabled rows do not block listing', () => {
  const spec: GridInput = { mains: ['A'] };
  const evalGrid = (p: Product) => priceGrid([p], spec);
  const initial = evalGrid(host);
  assert.deepEqual(
    initial.issues.map((i) => i.code),
    ['loss'],
  );
  const row = initial.rows[0];
  spec.overrides = { [row.key]: { lossSignature: row.lossSignature } };
  assert.deepEqual(evalGrid(host).issues, []);
  assert.deepEqual(
    evalGrid(host).warnings.map((i) => i.code),
    ['confirmedLoss'],
  );
  assert.ok(evalGrid({ ...host, cost: 42 }).issues.some((i) => i.code === 'loss'));
  spec.original = 1199;
  assert.ok(evalGrid(host).issues.some((i) => i.code === 'loss'));
  spec.overrides[row.key].enabled = false;
  assert.deepEqual(
    evalGrid(host).issues.map((i) => i.code),
    ['enabled'],
  );
});
test('40 stable grid rows, package bundles and first-tier images for multi/single host', () => {
  const cards = [16, 32, 64, 128].map((n) => product('C' + n, n + 'GB 内存卡', 1, 19, 0, true));
  const cords = [3, 5, 10].map((n) => product('L' + n, n + 'M', 2, 39, 0, true));
  const parts = [...cards, ...cords];
  const all = [...hosts.slice(0, 2), ...parts];
  const q: PriceQuote = { ids: ['L5', 'C16', 'A'], normal: 1200, cost: 51, packFee: 4, no_comm: 1050 };
  const spec = { mains: ['A', 'B'], accessories: parts.map((p) => p.code) };
  const g = priceGrid(all, spec, defaultPricing, [q]);
  assert.equal(g.rows.length, 40);
  assert.deepEqual(
    g.tiers.map((t) => [t.name, t.options.length]),
    [
      ['Model', 2],
      ['Package', 20],
    ],
  );
  const row = g.rows.find((r) => r.main === 'A' && r.parts.includes('L5') && r.parts.includes('C16'))!;
  assert.deepEqual(
    [row.promo, row.cost, row.packFee, row.original, row.image],
    [1200, 51, 4, 2999, 'image-A'],
  );
  const after = priceGrid(all, spec, { ...defaultPricing, mode: 'no_comm' }, [q]);
  assert.equal(after.rows.find((r) => r.key === row.key)!.promo, 1050);
  const single = priceGrid(all, { mains: ['A'], accessories: [cards[0].code], bundles: [['L3', 'L5']] });
  assert.deepEqual(
    single.tiers.map((t) => t.name),
    ['Memory Card', 'Package'],
  );
  assert.deepEqual(single.rows.at(-1)!.options, ['16GB', '3M + 5M']);
  const cardImage = single.tiers[0].options[1];
  assert.deepEqual(cardImage.composition, ['image-A', 'image-C16']);
  assert.ok(single.rows.filter(r=>r.parts.includes('C16')).every(r=>r.image===cardImage.image));
  const tier = variation(
    single.rows,
    88,
    {...Object.fromEntries(all.map((p) => ['image-' + p.code, 'sim-' + p.code])), [cardImage.image]:'sim-kit'},
    single.tiers.map((t) => t.name),
  ).standardise_tier_variation;
  assert.deepEqual(
    tier[0].variation_option_list.map((o) => o.image_id),
    ['sim-A', 'sim-kit'],
  );
  assert.equal(
    tier[1].variation_option_list.some((o) => o.image_id),
    false,
  );
});
test('preview counts enabled specifications, preserves manual prices and applies category fees including locks', () => {
  const g = priceGrid(hosts, { mains: ['A', 'B', 'C'] });
  assert.deepEqual(priceImpact([g]), { links: 1, specifications: 3, belowFloor: 2, loss: 1, voucherLoss: 1 });
  const gear = { ...host, category: '门锁' };
  const initial = priceGrid([gear], { mains: ['A'] });
  assert.equal(initial.rows[0].fee, 0.251);
  const updated = priceGrid(
    [gear],
    { mains: ['A'], original: 1300, overrides: { [initial.rows[0].key]: { promo: 888 } } },
    { ...defaultPricing, mode: 'no_comm', origMult: 3 },
  );
  assert.deepEqual(
    [updated.rows[0].promo, updated.rows[0].original, updated.rows[0].fee],
    [888, 1300, 0.146],
  );
});
test('catalog scan, review by family, prepared white image, filtered use count and rescan retain human fields', async (t) => {
  const dir = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'phase-product-'));
  const db = new CommerceStore(':memory:');
  const previous = process.env.COCKPIT_ASSET_SOURCES;
  t.after(async () => {
    if (previous === undefined) delete process.env.COCKPIT_ASSET_SOURCES;
    else process.env.COCKPIT_ASSET_SOURCES = previous;
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  process.env.COCKPIT_ASSET_SOURCES = JSON.stringify([{ id: 'demo', root: dir }]);
  const path = join(dir, 'webcam');
  await mkdir(path);
  for (const [index, name] of ['1080', '2k', '4K'].entries()) {
    const image = await sharp({ create: { width: 20 + index, height: 30, channels: 3, background: 'blue' } })
      .png()
      .toBuffer();
    await writeFile(join(path, name + '.png'), image);
  }
  const catalog = new PhaseCatalog(db, 'example', () => 2);
  const scanned = await catalog.scan('demo', 'webcam');
  assert.equal(scanned.products.length, 3);
  assert.equal(catalog.list({ status: '编码待补', search: '网络' }).length, 3);
  const product = scanned.products[0];
  const pending = await catalog.recognize(product.id);
  assert.equal(pending.paramStatus, 'ai');
  assert.ok(pending.proposedParams.resolution);
  assert.equal(pending.params.resolution, undefined);
  const ready = catalog.confirm({
    items: [
      { id: product.id, version: pending.version, merchantCode: 'MOCK-1', params: { resolution: 'checked' } },
    ],
  })[0];
  assert.equal(ready.paramStatus, 'confirmed');
  const edit = catalog.edit(product.id, {
    version: ready.version,
    fields: { cost: 41, packFee: 4, price: 200 },
  });
  assert.equal(edit.uses, 2);
  assert.throws(() => catalog.edit(product.id, { version: ready.version, fields: { cost: 100 } }), /刷新/);
  const prepared = await catalog.white(product.id);
  const white = prepared.assets.find((a) => a.group === '白底图')!;
  assert.equal((await sharp(await catalog.raw(white)).metadata()).format, 'jpeg');
  await catalog.scan('demo', 'webcam');
  assert.deepEqual(
    [catalog.detail(product.id).params, catalog.detail(product.id).storePrices.normal],
    [{ resolution: 'checked' }, 200],
  );
  assert.deepEqual(catalog.detail(product.id).states, []);
  assert.equal(new PhaseCatalog(db, 'other').list().length, 0);
});
test('legacy workbook merged labels, operator bindings, preview and normal/no-commission price imports', async () => {
  const db = new CommerceStore(':memory:');
  try {
    const cat = new PhaseCatalog(db, 'demo');
    cat.putProduct(host);
    cat.putProduct(product('SD', '内存卡', 1, 19, 0, true));
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(
      book,
      xlsx.utils.aoa_to_sheet([
        ['价格表'],
        ['产品', null, '产品价格（附海运费）', '打包费', '产品变体', '闪购价格', '免佣店价格'],
        ['产品甲', null, 44, 3, '裸机', 500, 480],
        [null, null, 50, 3, '加内存卡', 800, 700],
      ]),
      '价格',
    );
    const data = xlsx.write(book, { type: 'buffer', bookType: 'xlsx' }).toString('base64');
    const preview = await cat.importSheet({ data, preview: true });
    assert.deepEqual(
      preview.outside.map((p) => [p.reference, p.family]),
      [
        ['价格!3', '产品甲'],
        ['价格!4', '产品甲'],
      ],
    );
    assert.equal(cat.product('A').cost, 41.5);
    await cat.importSheet({ data, bindings: { '价格!3': ['A'], '价格!4': ['A', 'SD'] } });
    assert.deepEqual([cat.product('A').cost, cat.product('A').storePrices?.no_comm], [44, 480]);
    const g = priceGrid(cat.products(), { mains: ['A'], accessories: ['SD'] }, defaultPricing, cat.quotes());
    assert.deepEqual(
      g.rows.map((r) => [r.cost, r.promo]),
      [
        [44, 500],
        [50, 800],
      ],
    );
    cat.edit('A', { version: cat.detail('A').version, fields: { cost: 45, price: 510 } });
    await cat.importSheet({ data, bindings: { '价格!3': ['A'], '价格!4': ['A', 'SD'] } });
    assert.deepEqual([cat.product('A').cost, cat.product('A').price], [45, 510]);
  } finally {
    db.close();
  }
});

test('previous simulation catalog is visible only to its original shop, retaining manually confirmed data', () => {
  const db = new CommerceStore(':memory:');
  try {
    const legacy = product('M', 'Camera', 50, 800, 4.5);
    delete legacy.paramStatus;
    legacy.edited = ['price', 'params'];
    legacy.params = { power: 'USB' };
    db.put('product', 'M', legacy);
    const catalog = new PhaseCatalog(db, 'sim-ph');
    const found = catalog.detail('M');
    assert.equal(found.paramStatus, 'confirmed');
    catalog.edit('M', { version: found.version, fields: { packFee: 5 } });
    assert.equal(catalog.products().length, 1);
    assert.equal(catalog.detail('M').storePrices.normal, 800);
    assert.deepEqual(new PhaseCatalog(db, 'another').list(), []);
  } finally {
    db.close();
  }
});

test('paired store sheets merge repeated variant labels across reordered rows and keep flash price distinct from coupon assumptions', async () => {
  const db = new CommerceStore(':memory:');
  try {
    const catalog = new PhaseCatalog(db, 'sample');
    catalog.putProduct(host);
    catalog.putProduct(hosts[1]);
    const header = ['产品', '产品变体', '成本', '打包费', '闪购价格', '券后价', '总费用', '利润率'];
    const book = xlsx.utils.book_new();
    const ordinary = [
      ['系列', '同一个名称', 10, 3, 419, 369, 369 * 0.246, 0.1],
      ['', '同一个名称', 20, 3, 519, 469, 469 * 0.251, 0.11],
    ];
    const commissionFree = [
      ['系列', '同一个名称', 20, 3, 499, 449.1, 449.1 * 0.146, 0.2],
      ['', '同一个名称', 10, 3, 399, 359.1, 359.1 * 0.146, 0.3],
    ];
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([header, ...ordinary]), '其他店铺价格');
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([header, ...commissionFree]), '免佣');
    const data = xlsx.write(book, { type: 'buffer', bookType: 'xlsx' }).toString('base64');
    const preview = await catalog.importSheet({ data, preview: true });
    assert.equal(preview.outside.length, 2);
    assert.equal(preview.pending.length, 0);
    assert.equal(catalog.quotes().length, 0);
    await catalog.importSheet({ data, bindings: { '其他店铺价格!2': ['A'], '其他店铺价格!3': ['B'] } });
    const quote = catalog.quotes().find((q) => q.ids[0] === 'A')!;
    assert.deepEqual([quote.normal, quote.no_comm, quote.figures?.no_comm?.reference], [419, 399, '免佣!3']);
    const spec = { mains: ['A', 'B'] };
    const normal = priceGrid(catalog.products(), spec, defaultPricing, catalog.quotes());
    assert.deepEqual(
      normal.rows.map((r) => r.fee),
      [0.246, 0.251],
    );
    const free = priceGrid(
      catalog.products(),
      spec,
      { ...defaultPricing, mode: 'no_comm' },
      catalog.quotes(),
    );
    assert.deepEqual(
      free.rows.map((r) => [r.promo, r.final, r.fee, r.sheetFigures?.afterVoucher]),
      [
        [399, 399, 0.146, 359.1],
        [499, 499, 0.146, 449.1],
      ],
    );
    await catalog.importSheet({ data });
    assert.equal(catalog.product('A').cost, 10);
    assert.equal(catalog.product('B').cost, 20);
  } finally {
    db.close();
  }
});

test('operator photo supplements store a local derivative', async () => {
  const db = new CommerceStore(':memory:');
  try {
    const catalog = new PhaseCatalog(db, 'photo-shop', () => 0, async () => { throw new Error('离线'); });
    for (const [id, width, height] of [
      ['vertical', 32, 70],
      ['horizontal', 100, 36],
    ] as const) {
      const p = product(id, id, 40, 500, 3);
      p.assets = [];
      catalog.putProduct(p);
      const version = catalog.detail(id).version;
      await assert.rejects(catalog.addImage(id, { version, data: 'AA==', group: '白底图' }), /图片/);
      const raw = await sharp({ create: { width, height, channels: 3, background: '#4287ac' } })
        .png()
        .toBuffer();
      const result = await catalog.addImage(id, { version, group: '白底图', data: raw.toString('base64') });
      assert.equal(result.assets.length, 1);
      await assert.rejects(
        catalog.addImage(id, { version, group: '详情图', data: raw.toString('base64') }),
        /刷新/,
      );
      assert.equal((await sharp(await catalog.raw(result.assets[0])).metadata()).format, 'jpeg');
    }
  } finally {
    db.close();
  }
});

test('split directory labels, keep a malformed/ambiguous weight pending and import other fields', async (t) => {
  const { directoryVariant } = await import('../src/cockpit-catalog-matching');
  const { updateSpec } = await import('../src/cockpit-catalog');
  assert.deepEqual(directoryVariant('2MP、3MP太空人', 'DEMO-A', 1, 2), { name: '太空人 3MP', option: '3MP' });
  assert.equal(directoryVariant('SC28三镜头WiFi、4G', 'DEMO-G', 1, 2)?.name, 'SC28三镜头 4G');
  const p = { ...host, weight: null } as Product;
  updateSpec(p, { 重量: '约半斤', 分辨率: '3MP' });
  assert.equal(p.params.分辨率, '3MP');
  assert.deepEqual(p.scanNotes, ['重量待补']);
  updateSpec(p, { 重量: '150g', '净重毛重（G/KG)': '单机重：42g' });
  assert.equal(p.weight, null);
  updateSpec(p, { 重量: '150g' });
  assert.equal(p.weight, 0.15);
  assert.deepEqual(p.scanNotes, []);
});

test('price rows outside the current directory stay out of pending totals and return when matching goods arrive', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const catalog = new PhaseCatalog(db, 'directory');
  const data = Buffer.from('产品,产品变体,成本,闪购价格\nN4,裸机,20,100\nS70,裸机,30,120').toString('base64');
  const result = await catalog.importSheet({ name: '目录外.csv', data });
  assert.equal(result.pending.length, 0);
  assert.equal(result.outside.length, 2);
  catalog.putProduct(product('N4', 'N4', 20, 100, 2));
  const sheet = catalog.pendingPrices()[0];
  assert.deepEqual(sheet.pending.map((r) => r.family), ['N4']);
  assert.deepEqual(sheet.outside.map((r) => r.family), ['S70']);
  const confirmed = await catalog.confirmPrices({
    name: sheet.name, version: sheet.version, parts: { [sheet.pending[0].parts[0].key]: 'N4' },
  });
  assert.equal(confirmed.count, 1);
  assert.equal(confirmed.pending.length, 0);
  assert.equal(confirmed.outside[0].family, 'S70');
});

test('component reconciliation reuses a human card choice and missing cable records across variants, import and restart', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const catalog = new PhaseCatalog(db, 'north');
  const objects = [
    product('BULB1', '单摄灯泡监控', 5, 50, 2),
    product('BULB2', '双摄灯泡监控', 8, 80, 2),
    product('CARD1', '16GB 内存卡', 1, 10, 0, true),
    product('CARD2', '16GB 内存卡', 1, 10, 0, true),
  ];
  objects.forEach((p) => catalog.putProduct(p));
  const csv =
    '产品,产品变体,成本,打包费,闪购价格\n单摄灯泡,双光源,5,2,50\n,双光源+16G,8,2,80\n,双光源双摄+16G,11,2,110\n,双光源+延长线-3,9,2,100\n,双光源双摄+16G+延长线-3,18,2,140';
  const body = { name: '样表.csv', data: Buffer.from(csv).toString('base64') };
  const pre = await catalog.importSheet({ ...body, preview: true });
  assert.equal(pre.count, 1);
  assert.equal(catalog.quotes().length, 0);
  assert.equal(catalog.pendingPrices().length, 0);
  const out = await catalog.importSheet(body);
  assert.equal(out.pending.length, 2);
  assert.equal(out.outside.length, 2);
  assert.deepEqual(out.outside, pre.outside);
  assert.ok(out.outside.every((row) => row.parts.some((p) => p.key === 'cord/灯泡/3' && !p.choices.length)));
  const initial = catalog.pendingPrices()[0];
  assert.deepEqual(initial.pending.map((r) => r.reference), out.pending.map((r) => r.reference));
  assert.deepEqual(initial.outside.map((r) => r.reference), out.outside.map((r) => r.reference));
  const partial = await catalog.confirmPrices({
    name: initial.name, version: initial.version, parts: { 'card/16': 'CARD2' },
  });
  assert.equal(partial.pending.length, 0);
  assert.equal(partial.count, 3);
  assert.equal(partial.outside.length, 2);
  assert.equal(partial.outside.find((r) => r.variant.includes('16G'))!.parts.find((p) => p.key === 'card/16')?.selected, 'CARD2');
  const pending = catalog.pendingPrices()[0];
  const actual = await catalog.confirmPrices({
    name: pending.name,
    version: pending.version,
    parts: { 'cord/灯泡/3': null },
  });
  assert.equal(actual.count, 5);
  assert.equal(actual.pending.length, 0);
  const cable = catalog.list().find((p) => p.name === '灯泡 3米延长线')!;
  assert.ok(cable.states.includes('缺图'));
  assert.equal(cable.type, '配件');
  assert.equal(cable.code, '');
  assert.ok(
    catalog
      .quotes()
      .some(
        (q) =>
          q.ids.includes('BULB2') && q.ids.includes(cable.id) && q.ids.includes('CARD2') && q.normal === 140,
      ),
  );
  const again = new PhaseCatalog(db, 'north');
  assert.equal((await again.importSheet(body)).count, 5);
  assert.equal(again.products().length, 5);
  assert.equal(new PhaseCatalog(db, 'south').products().length, 0);
  await assert.rejects(
    () =>
      catalog.confirmPrices({ name: pending.name, version: pending.version, parts: { 'card/16': 'CARD1' } }),
    /更新/,
  );
});

test('AI can select only a catalog candidate above the confidence threshold, and one component is requested once per import', async (t) => {
  const { simulationAi } = await import('../src/cockpit-phase-ai');
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const choices = { ids: ['absent'], confidence: 0.99 };
  let calls = 0;
  const cat = new PhaseCatalog(
    db,
    'shop',
    undefined,
    undefined,
    {
      ...simulationAi,
      async matchPriceRow(input) {
        calls++;
        assert.deepEqual(
          input.candidates.map((c) => c.ids),
          [['M1'], ['M2']],
        );
        return choices;
      },
    },
    true,
  );
  [
    product('H1', '单摄灯泡', 5, 50, 2),
    product('H2', '双摄灯泡', 8, 80, 2),
    product('M1', '16GB 内存卡', 1, 10, 0, true),
    product('M2', '16GB 内存卡', 1, 10, 0, true),
  ].forEach((p) => cat.putProduct(p));
  const input = {
    name: 'demo.csv',
    data: Buffer.from(
      '产品,产品变体,成本,闪购价格\n单摄灯泡,双光源+16G,10,100\n,双光源双摄+16G,20,200',
    ).toString('base64'),
    preview: true,
  };
  assert.equal((await cat.importSheet(input)).count, 0);
  assert.equal(calls, 1);
  choices.ids = ['M2'];
  choices.confidence = 0.84;
  assert.equal((await cat.importSheet(input)).count, 0);
  choices.confidence = 0.85;
  assert.equal((await cat.importSheet(input)).count, 2);
});

test('batch processing reports each item, preserves partial progress after reopening and continues after failure', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db, 'batch');
  const image = await sharp({ create: { width: 23, height: 24, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  cat.putProduct({ ...host, code: 'empty', assets: [], paramStatus: 'pending' });
  cat.putProduct({ ...host, code: 'withImage', assets: [], paramStatus: 'pending' });
  cat.putProduct({ ...host, code: 'memory', role: '配件', assets: [], paramStatus: 'pending' });
  const accessory = cat.detail('memory');
  assert.equal(accessory.paramStatus, 'none');
  assert.ok(!accessory.states.includes('参数待确认'));
  assert.equal(cat.detail('withImage').type, '主商品');
  for (const type of ['主商品', '主机']) {
    assert.equal(cat.edit('withImage', {
      version: cat.detail('withImage').version,
      fields: { type },
    }).type, '主商品');
    assert.deepEqual(cat.list({ type }).map(p => p.id), ['empty', 'withImage']);
  }
  const request = {
    action: 'recognize' as const,
    ids: ['memory', 'withImage'],
    requestId: '22222222-2222-4222-8222-222222222222',
  };
  assert.deepEqual(cat.startBatch(request).items.map(item => item.id), ['withImage']);
  assert.equal(cat.startBatch(request).id, request.requestId);
  await cat.addImage('withImage', {
    version: cat.detail('withImage').version,
    group: '主图候选',
    data: image.toString('base64'),
  });
  const batch = cat.startBatch({ action: 'recognize', all: true });
  assert.deepEqual(batch.items.map(item => item.id), ['empty', 'withImage']);
  const first = await cat.nextBatch(batch.id);
  assert.equal(first.done, 1);
  assert.equal(first.items[0].status, 'failed');
  assert.match(first.items[0].error!, /缺图/);
  const resume = new PhaseCatalog(db, 'batch');
  const next = await resume.nextBatch(batch.id);
  assert.equal(next.done, 2);
  assert.equal(next.items[1].status, 'done');
  assert.equal(resume.detail('withImage').paramStatus, 'ai');
  assert.equal((await resume.nextBatch(batch.id)).done, 2);
  const cut = resume.startBatch({ action: 'white', ids: ['withImage'] });
  await resume.nextBatch(cut.id);
  assert.ok(resume.detail('withImage').assets.some((a) => a.group === '白底图'));
});

test('two repeated workbook labels keep operator feature mappings when price rows reorder', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db, 'shop');
  [product('one', '样品一', 1, 30, 1), product('two', '样品二', 1, 30, 1)].forEach((p) => cat.putProduct(p));
  const body = (prices: number[]) => ({
    name: '重复.csv',
    data: Buffer.from(
      '产品,产品变体,成本,闪购价格\n' + prices.map((p) => '同名系列,同名款,' + p + ',' + p * 10).join('\n'),
    ).toString('base64'),
  });
  await cat.importSheet(body([12, 15]));
  const snapshot = cat.pendingPrices()[0];
  await cat.confirmPrices({
    name: snapshot.name,
    version: snapshot.version,
    parts: Object.fromEntries(snapshot.outside.map((r) => [r.parts[0].key, r.cost === 12 ? 'one' : 'two'])),
  });
  assert.equal((await cat.importSheet(body([15, 12]))).count, 2);
  assert.equal(cat.product('one').cost, 12);
  assert.equal(cat.product('two').cost, 15);
});

test('new coded products and component rows share one import regardless of source order', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db, 'single-import');
  const text = '商品编码,商品名称,类型,成本,闪购价格\nA+C,套装,,15,120\nA,主机甲,主机,10,90\nC,线,配件,5,30';
  const result = await cat.importSheet({ name: '价格.csv', data: Buffer.from(text).toString('base64') });
  assert.equal(result.count, 3);
  assert.equal(result.pending.length, 0);
  assert.equal(cat.product('C').role, '配件');
  assert.equal(cat.quotes().find((q) => q.ids.length === 2)?.normal, 120);
});

test('all-pending request can be replayed after disconnect, resumes on same shop and hides filesystem failures in GET', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const { simulationAi } = await import('../src/cockpit-phase-ai');
  const { allowsCommerceRoute } = await import('../src/cockpit-members');
  const id = 'dc983538-86ef-4d8d-a2f0-5525408cdf57';
  const shop = new PhaseCatalog(
    db,
    'a',
    undefined,
    async () => {
      throw Error('ENOENT /private/synthetic-location/hidden-detail');
    },
    simulationAi,
  );
  const picture = { ...host.assets[0], source: 'phase-generated', group: '主图候选' as const };
  shop.putProduct({ ...host, code: 'no-pic', assets: [], paramStatus: 'pending' });
  shop.putProduct({ ...host, code: 'missing-file', assets: [picture], paramStatus: 'pending' });
  shop.putProduct({ ...host, code: 'ready', paramStatus: 'confirmed' });
  const opts = { action: 'white' as const, all: true, requestId: id };
  assert.equal(shop.startBatch(opts).items.length, 2);
  await shop.nextBatch(id);
  const retry = shop.startBatch(opts);
  assert.equal(retry.id, id);
  assert.equal(retry.done, 1);
  const result = await shop.nextBatch(id);
  assert.equal(result.done, 2);
  assert.equal(result.items[0].error, '缺图，请先补图');
  assert.equal(result.items[1].error, '原图无法读取，请检查商品目录并复扫');
  assert.ok(!JSON.stringify(shop.batch(id)).includes('synthetic-location'));
  assert.throws(() => new PhaseCatalog(db, 'b').batch(id), /不存在/);
  const base = '/api/v1/cockpit/commerce/products/batches';
  assert.equal(allowsCommerceRoute('finance', 'GET', base + '/' + id), true);
  assert.equal(allowsCommerceRoute('finance', 'POST', base), false);
  assert.equal(allowsCommerceRoute('finance', 'POST', base + '/' + id + '/next'), false);
});

test('price confirmation uses the exact preview model answer, including a pending result, with no second call', async (t) => {
  const { simulationAi } = await import('../src/cockpit-phase-ai');
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  let calls = 0,
    answer: string | null = null;
  const catalog = new PhaseCatalog(
    db,
    'preview',
    undefined,
    undefined,
    {
      ...simulationAi,
      async matchPriceRow() {
        calls++;
        return { ids: answer ? [answer] : [], confidence: answer ? 0.99 : 0 };
      },
    },
    true,
  );
  [product('S1', '16GB 内存卡', 1, 20, 0, true), product('S2', '16GB 内存卡', 1, 20, 0, true)].forEach((p) =>
    catalog.putProduct(p),
  );
  const body = {
    name: '报价.csv',
    data: Buffer.from('产品,产品变体,成本,闪购价格\n内存卡,16G,10,99').toString('base64'),
  };
  const pre = await catalog.importSheet({ ...body, preview: true });
  assert.ok(pre.previewToken);
  assert.equal(pre.pending.length, 1);
  answer = 'S1';
  const pending = await catalog.importSheet({ ...body, previewToken: pre.previewToken });
  assert.equal(calls, 1);
  assert.deepEqual(pending.pending, pre.pending);
  const accepted = await catalog.importSheet({ ...body, preview: true });
  assert.ok(accepted.previewToken);
  assert.equal(accepted.count, 1);
  answer = 'S2';
  await catalog.importSheet({ ...body, previewToken: accepted.previewToken });
  assert.equal(calls, 2);
  assert.equal(catalog.quotes()[0].ids[0], 'S1');
});

test('price preview rejects changed workbook, candidate, stored component choice or request binding before calling AI', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const catalog = new PhaseCatalog(db, 'preview');
  [product('S1', '16GB 内存卡', 1, 20, 0, true), product('S2', '16GB 内存卡', 1, 20, 0, true)].forEach((p) =>
    catalog.putProduct(p),
  );
  const file = {
    name: '本月.csv',
    data: Buffer.from('产品,产品变体,成本,闪购价格\n内存卡,16G,10,99').toString('base64'),
  };
  const preview = () => catalog.importSheet({ ...file, preview: true });
  const pre = await preview();
  assert.ok(pre.previewToken);
  await assert.rejects(
    catalog.importSheet({
      ...file,
      data: Buffer.from('changed').toString('base64'),
      previewToken: pre.previewToken,
    }),
    /重新预览/,
  );
  await assert.rejects(
    catalog.importSheet({ ...file, bindings: { 'Sheet1!2': ['S1'] }, previewToken: pre.previewToken }),
    /重新预览/,
  );
  catalog.edit('S1', { version: catalog.detail('S1').version, fields: { name: '16GB 内存卡 A版' } });
  await assert.rejects(catalog.importSheet({ ...file, previewToken: pre.previewToken }), /重新预览/);
  const fresh = await preview();
  assert.ok(fresh.previewToken);
  await catalog.importSheet({ ...file, name: '另一本.csv' });
  const other = catalog.pendingPrices()[0];
  await catalog.confirmPrices({ name: other.name, version: other.version, parts: { 'card/16': 'S2' } });
  await assert.rejects(catalog.importSheet({ ...file, previewToken: fresh.previewToken }), /重新预览/);
  const latest = await preview();
  catalog.edit('S2', { version: catalog.detail('S2').version, fields: { weight: 0.2 } });
  assert.equal((await catalog.importSheet({ ...file, previewToken: latest.previewToken })).count, 1);
});

test('webcam source selection follows the variant across both vision operations and preserves the selected original', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const {simulationAi} = await import('../src/cockpit-phase-ai');
  const {digest} = await import('../src/cockpit-catalog');
  const originals = new Map<string, Buffer>();
  const files = [];
  for (const [i, path] of ['6.jpg','1080-1.png','Q20.png','4k.png','1080.jpg','2k.png','详情/3.png','1.jpg'].entries()) {
    const long = path === '6.jpg';
    const input = sharp({create: {width:60, height:long ? 240 : 60, channels:3, background:{r: 100+i*10,g:40,b:90}}});
    const image = await (path.endsWith('.jpg') ? input.jpeg() : input.png()).toBuffer();
    const thumb = await sharp(image).resize(100,100,{fit:'inside'}).webp().toBuffer();
    const hash = digest(image);
    originals.set(hash, image);
    files.push({path:'webcam/' + path, hash, thumbnail:'data:image/webp;base64,' + thumb.toString('base64'), size:image.length});
  }
  const used: string[] = [];
  const ai = {...simulationAi,
    async parameters(p: Product, bytes: Buffer) {
      used.push(digest(bytes));
      return simulationAi.parameters(p,bytes);
    },
    async whiteBackground(bytes: Buffer) {
      used.push(digest(bytes));
      return simulationAi.whiteBackground(bytes);
    },
  };
  const cat = new PhaseCatalog(db, 'webcam', () => 0, undefined, ai);
  const {products} = await cat.scanBrowser({folder:'webcam',files});
  for (const [label, name] of [['1080P','1080.jpg'],['2K','2k.png'],['4K','4k.png']]) {
    const p = products.find(v => v.optionName === label)!;
    assert.equal(p.name, 'Q20 网络摄像头 ' + label);
    assert.equal(p.photoSource?.path, 'webcam/' + name);
    assert.ok(!p.photoCandidates.some(a => a.path === 'webcam/6.jpg' || a.group === '详情图'));
    const hash = p.photoSource!.hash;
    await cat.saveOriginal(hash, originals.get(hash)!.toString('base64'));
    const proposed = await cat.recognize(p.id);
    assert.equal(proposed.photoSource?.hash, hash);
    const white = await cat.white(p.id);
    assert.equal(white.assets.filter(a => a.group === '白底图').length, 1);
    assert.deepEqual(used.splice(0), [hash, hash]);
  }
  const p = cat.detail(products[0].id);
  const override = p.photoCandidates.find(a => a.path === 'webcam/Q20.png')!;
  const edited = cat.edit(p.id, {version:p.version, fields:{photoSourceHash:override.hash}});
  assert.equal(edited.photoSource?.hash, override.hash);
  assert.equal(edited.paramStatus, 'pending');
  await cat.saveOriginal(override.hash, originals.get(override.hash)!.toString('base64'));
  const old = p.assets.find(a => a.group === '白底图')!.hash;
  const recut = await cat.white(p.id, undefined, {version:edited.version,regenerate:true});
  const active = recut.assets.filter(a => a.group === '白底图');
  assert.equal(active.length, 1);
  assert.notEqual(active[0].hash, old);
  assert.deepEqual(recut.whiteHistory.map(a => a.hash), [old]);
  const uploaded = await cat.addImage(p.id, {version:recut.version, group:'白底图', data:originals.get(override.hash)!.toString('base64')});
  assert.equal(uploaded.assets.filter(a => a.group === '白底图').length, 1);
  assert.equal(uploaded.whiteHistory[0].hash, active[0].hash);
  assert.throws(() => cat.restoreWhite(p.id,{version:recut.version,hash:old}), /刷新/);
  const restored = cat.restoreWhite(p.id,{version:uploaded.version,hash:old});
  assert.equal(restored.assets.find(a => a.group === '白底图')?.hash, old);
  assert.equal(restored.assets.find(a => a.group === '白底图')?.cutoutSource?.hash, p.photoSource?.hash);
  assert.equal(restored.photoSource?.hash, override.hash);
  assert.ok(cat.product(p.id).whiteChangedAt! > 0);
  const rescanned = await cat.scanBrowser({folder:'webcam',files});
  assert.equal(rescanned.products.find(v => v.id === p.id)?.assets.find(a => a.group === '白底图')?.hash, old);
});

test('detail artwork alone cannot be used for recognition or committed as a white-background photo', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db, 'detail');
  const id = 'Q20';
  cat.putProduct({...host, code:id, assets:[{group:'详情图',source:'browser',path:'webcam/详情/6.jpg',hash:'detail'}]});
  await assert.rejects(cat.recognize(id), /源图不是产品单品图/);
  await assert.rejects(cat.white(id), /源图不是产品单品图/);
  assert.throws(() => cat.edit(id, {version:cat.detail(id).version,fields:{photoSourceHash:'detail'}}), /单品图/);
  assert.deepEqual(cat.detail(id).photoCandidates, []);
  assert.ok(cat.detail(id).states.includes('待抠白底'));
});

test('shared original uses the highest enabled offer, names excessive reductions, and preserves a link override', () => {
  const spec: GridInput = {mains:['A','B']};
  for (const mode of ['normal','no_comm'] as const) {
    const grid = priceGrid(hosts,spec,{...defaultPricing,mode});
    const maxTarget = Math.max(...grid.rows.map(r => r.promo)) * 2;
    const top = maxTarget >= 1000
      ? Math.ceil((maxTarget + 1) / 1000) * 1000 - 1
      : Math.ceil((maxTarget + 1) / 100) * 100 - 1;
    assert.deepEqual([...new Set(grid.rows.map(row => row.original))],[top]);
    const cheap = grid.rows[0], expensive = grid.rows[1];
    assert.ok(grid.issues.some(i => i.code === 'depth' && i.message.includes('Bulb') && i.keys[0] === cheap.key));
    const hidden = priceGrid(hosts,{...spec,overrides:{[expensive.key]:{enabled:false}}},{...defaultPricing,mode});
    assert.ok(hidden.rows[0].original < top);
    assert.ok(!hidden.issues.some(i => i.code === 'depth'));
    const custom = priceGrid(hosts,{...spec,original:1300},{...defaultPricing,mode,origMult:3});
    assert.deepEqual(custom.rows.map(r => r.original),[1300,1300]);
    assert.ok(!custom.issues.some(i => i.code === 'depth'));
  }
});

test('composite Model options share Package choices, use quoted kit costs and exact network bundle photos', () => {
  const wifi = product('W','SC28 WiFi',58,1129,4.5);
  const main = product('G','SC28 4G',65,1199,4.5);
  const ups = product('U','UPS',8,189,5,true);
  const card = product('K','32GB 内存卡',10,209,0,true);
  const assets = ['4g+ups','wifi+ups','三镜头+UPS','4g+ups+32GB'].map(hash => ({
    group:'SKU 规格图' as const, kind:'bundle' as const, hash,source:'test',path:'sku/' + hash + '.jpg',
  }));
  for (const m of [main,wifi]) m.assets.push(...assets);
  const spec: GridInput = {mains:['W','G'],models:[
    {main:'G',parts:['U']},{main:'W',parts:['U'],name:'WiFi kit'},
  ],accessories:['K']};
  const grid = priceGrid([main,wifi,ups,card],spec,defaultPricing,[{ids:['G','U'],normal:1459,cost:70}]);
  assert.deepEqual(grid.tiers.map(t => [t.name,t.options.length]),[['Model',4],['Package',2]]);
  const kit = grid.rows.filter(r => r.options[0] === 'SC28 4G + UPS');
  assert.deepEqual(kit.map(r => [r.cost,r.packFee,r.image,r.parts,r.packageParts]),[
    [70,4.5,'4g+ups',['U'],[]],[80,4.5,'4g+ups',['U','K'],['K']],
  ]);
  const wifiKit = grid.rows.find(r => r.options[0] === 'WiFi kit')!;
  assert.deepEqual([wifiKit.cost,wifiKit.packFee,wifiKit.image],[66,4.5,'wifi+ups']);
  assert.equal(new Set(grid.rows.map(r => r.key)).size,8);
  assert.throws(() => priceGrid([main,{...ups,tags:['Q20']}],{mains:['G'],models:[{main:'G',parts:['U']}]}),/不适用/);
});

test('missing composite photo renders verified white components side by side without AI and supports a global original reset', async t => {
  const {Commerce} = await import('../src/cockpit-commerce');
  const previous = {dir:process.env.COCKPIT_COMMERCE_DIR,offline:process.env.COCKPIT_OFFLINE};
  const dir = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(),'model-image-'));
  process.env.COCKPIT_COMMERCE_DIR = dir;
  process.env.COCKPIT_OFFLINE = 'true';
  const service = new Commerce();
  t.after(async () => {
    service.onModuleDestroy();
    if (previous.dir === undefined) delete process.env.COCKPIT_COMMERCE_DIR; else process.env.COCKPIT_COMMERCE_DIR = previous.dir;
    if (previous.offline === undefined) delete process.env.COCKPIT_OFFLINE; else process.env.COCKPIT_OFFLINE = previous.offline;
    await rm(dir,{force:true,recursive:true});
  });
  const main = product('SC28','SC28 4G',20,459,1), part = product('U','UPS',8,149,9,true);
  for (const [p,color] of [[main,'#ff0000'],[part,'#0000ff']] as const) {
    const bytes = await sharp({create:{width:96,height:96,channels:3,background:color}}).png().toBuffer();
    p.assets[0] = {...p.assets[0],source:'phase-generated',hash:await service.saveImage(bytes)};
    service.catalog.putProduct(p);
  }
  const link = await service.links.create({mains:[main.code]});
  const view = await service.links.edit(link.id,{revision:link.revision,spec:{
    models:[{main:main.code,parts:[part.code]}],original:2000,
  }});
  const option = view.grid.tiers[0].options[1];
  assert.deepEqual(option.composition,[main.assets[0].hash,part.assets[0].hash]);
  service.requirePublishImages([option.image]);
  const bytes = await service.displayImage(option.image);
  const pixels = await sharp(bytes).raw().toBuffer({resolveWithObject:true});
  const rgb = (x:number) => [...pixels.data.subarray((400*800+x)*3,(400*800+x)*3+3)];
  assert.equal(pixels.info.width,800);
  assert.ok(rgb(200)[0] > 245 && rgb(600)[2] > 245);
  assert.deepEqual(view.summary.original,[2000]);
  const next = service.links.row(link.id,{action:'restoreAll',revision:view.revision});
  assert.notEqual(next.summary.original[0],2000);
  assert.equal(next.summary.original.length,1);
  assert.deepEqual(service.links.list({})[0].summary.original,next.summary.original);
});

test('manual products keep their fields as a matching scan adds directory materials', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const catalog = new PhaseCatalog(db, 'manual');
  const scope = {itemId:100, modelId:2, sku:'D1-PREM'};
  const confirm = (id:string) => confirmCreatedSkuProduct(db, catalog.shop, scope, id);
  const host = catalog.create({type:'主商品', name:'D1 除湿机 Premium', merchantCode:'D1-PREM',
    category:'除湿机', optionName:'Premium', cost:78, normal:799}, confirm);
  const mapping = skuMappingFor(savedSkuMap(db,catalog.shop), scope.sku, scope);
  assert.equal(mapping?.status, 'confirmed');
  assert.deepEqual(mapping?.ids, [host.id]);
  assert.equal(skuMappingFor(savedSkuMap(db,catalog.shop), scope.sku, {...scope, modelId:3}), undefined);
  assert.equal(host.code, 'D1-PREM');
  assert.equal(host.optionName, 'Premium');
  assert.equal(host.storePrices.normal, 799);
  assert.deepEqual(host.assets, []);
  assert.equal((catalog.product(host.id) as Product & {catalogSource?:string}).catalogSource, 'manual');
  assert.throws(() => catalog.create({
    type:'主商品', name:'重复商品', merchantCode:' d1-prem ', category:'除湿机',
  }), /这个商家编码已在商品库使用/);
  assert.throws(() => catalog.create({
    type:'主商品', name:'重复商品', merchantCode:'D1-TRANS', category:'除湿机',
  }, confirm), /规格对应已更新/);
  assert.equal(catalog.products().length, 1);
  const image = await sharp({create:{width:24,height:24,channels:3,background:'blue'}}).png().toBuffer();
  const scan = await catalog.scanBrowser({folder:'D1-PREM', files:[
    {path:'D1-PREM/主图.png', hash:digest(image), size:image.length,
      thumbnail:'data:image/png;base64,' + image.toString('base64')},
  ]});
  assert.equal(scan.products[0].id, host.id);
  assert.equal(scan.products[0].name, host.name);
  assert.equal(scan.products[0].category, '除湿机');
  assert.equal(scan.products[0].family, host.family);
  assert.equal(scan.products[0].cost, 78);
  assert.equal(scan.products[0].assets.length, 1);
  assert.equal(catalog.products().length, 1);
});

test('product uploads inspect only likely white images and recognition reuses provider results', async t => {
  const { simulationAi } = await import('../src/cockpit-phase-ai');
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const calls = {white:0, cut:0, parameters:0, copy:0};
  const catalog = new PhaseCatalog(db,'paid',undefined,undefined,{
    ...simulationAi,
    async checkWhite() { calls.white++; },
    async whiteBackground(image) { calls.cut++; return image; },
    async parameters() {
      calls.parameters++;
      return {product:{resolution:'2MP'},tables:[]};
    },
    async copy() {
      calls.copy++;
      if (calls.copy === 1) throw Error('卖点暂时未读到');
      return {heads:['Clear view'],tags:[]};
    },
  });
  const product = catalog.create({type:'主商品', name:'Q21', merchantCode:'Q21', category:'室内监控'});
  const {id} = product;
  const photo = async (background:string) => (await sharp({create:{width:48,height:56,channels:3,background}})
    .png().toBuffer()).toString('base64');
  const upload = async (background:string) => catalog.addImage(id, {
    version:catalog.detail(id).version, group:'产品图', data:await photo(background),
  });
  const original = await upload('blue');
  assert.equal(calls.white, 0);
  assert.equal(calls.cut, 1);
  assert.equal(original.photoSource?.group, '主图候选');
  assert.equal(original.assets.find(a => a.group === '白底图')?.whiteMethod,'cutout');
  const white = await upload('white');
  assert.equal(calls.white, 1);
  assert.equal(white.uploadNote, '这张已经是白底图，直接用了');
  assert.equal(white.assets.find(a => a.group === '白底图')?.whiteMethod,'upload');
  assert.equal(white.whiteHistory[0].whiteMethod,'cutout');
  await upload('white');
  assert.equal(calls.white, 1);
  const read = await catalog.recognize(id);
  assert.equal(read.recognitionCached, true);
  const again = await catalog.recognize(id);
  assert.deepEqual(again.proposedParams, read.proposedParams);
  assert.deepEqual(calls,{white:1,cut:1,parameters:1,copy:0});
  assert.deepEqual(catalog.startBatch({action:'recognize',ids:[id]}).items,[]);
  await catalog.addImage(id, {version:again.version, group:'详情图', name:'参数表.png', data:await photo('gray')});
  assert.equal(catalog.detail(id).recognitionCached,false);
  await catalog.recognize(id);
  assert.deepEqual(calls,{white:1,cut:1,parameters:2,copy:0});
});

test('配件无图仍能组合计价，涉及该配件的合成规格图需要补图',()=>{
  const main=product('H','摄像头',20,459,1), part=product('P','电源',8,149,0,true);
  part.assets=[];
  const grid=priceGrid([main,part],{mains:['H'],models:[{main:'H',parts:['P']}]});
  const kit=grid.rows.find(r=>r.parts.includes('P'))!;
  assert.equal(kit.cost,28);
  assert.equal(kit.image,'');
  assert.ok(grid.issues.some(i=>i.code==='image'&&i.keys.includes(kit.key)&&i.message.includes('电源')));
  const standalone=priceGrid([main,part],{mains:['H']});
  assert.ok(!standalone.issues.some(i=>i.code==='image'));
});

test('review separates rotating solar kits, preserves conflict evidence across reload and protects quotes', async t => {
  const db = new CommerceStore(':memory:');
  t.after(()=>db.close());
  const catalog = new PhaseCatalog(db,'review');
  catalog.putProduct(product('SC','SC28三镜头 4G',12,100,2));
  catalog.putProduct({...product('OFF','可旋转三镜头 4G',15,110,2),archived:true});
  await catalog.importSheet({name:'old.csv',data:Buffer.from('产品,产品变体,成本,闪购价格\n三镜头,三镜头-4G,12,100').toString('base64')});
  const before = catalog.quotes();
  assert.equal(before.length,1);
  const pending = ['可旋转三镜头-4G','可旋转三镜头太阳能-4G'].map((variant,i)=>({
    family:'三镜头',variant,reference:'表!'+(i+1),cost:20,normal:130,packFee:2,ids:[],
    parts:[{key:'host/旧值/conflict/'+i,label:'可旋转三镜头 4g',accessory:false,
      reason:'已有价格行对应这组商品',choices:[{id:'SC',code:'SC',name:'SC28'}]}]
  }));
  db.put('phase-price-import/review','new.csv',{name:'new.csv',version:'v1',count:0,rows:pending,pending});
  const sheet = catalog.pendingPrices()[0];
  const [key, solar] = sheet.pending.map(r=>r.parts[0].key);
  assert.notEqual(key,solar);
  for(const id of ['SC','OFF']) await assert.rejects(catalog.confirmPrices({...sheet,parts:{[key]:id}}));
  const result = await catalog.confirmPrices({...sheet,parts:{[key]:null}});
  assert.equal(result.added,1);
  await assert.rejects(catalog.confirmPrices({...sheet,parts:{[solar]:null}}));
  const remaining = catalog.pendingPrices()[0].pending;
  assert.equal(remaining.length,1);
  assert.equal(remaining[0].parts[0].key,solar);
  assert.equal(Reflect.get(remaining[0].parts[0],'conflicts')[0].id,'SC');
  assert.deepEqual(catalog.quotes().find(q=>q.ids.includes('SC')),before[0]);
});

test('legacy commission-free multiplier never discounts a missing quote and bundle images require all parts', () => {
  const rule = {...defaultPricing,mode:'no_comm' as const,noCommFactor:0.85};
  const cable = product('L','Cable',4,30,0,true);
  const spec = {mains:['A'],accessories:['L']};
  const grid = priceGrid([host,cable],spec,rule);
  assert.equal(grid.rows[0].promo,539);
  assert.deepEqual(grid.tiers[0].options[1].composition,['image-A','image-L']);
  const missing = priceGrid([host,{...cable,assets:[]}],spec,rule);
  assert.ok(missing.issues.some(i=>i.code==='image' && i.keys.includes(missing.rows[1].key)));
});

test('补编码不确认参数、不覆盖其他规格，版本冲突整批回滚',t=>{
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  const cat=new PhaseCatalog(db,'batch');
  for(const code of ['A','B'])cat.putProduct({...host,code,merchantCode:'',paramStatus:'ai',proposedParams:{color:'white'}});
  const items=['A','B'].map(id=>({id,version:cat.detail(id).version,params:{},codeOnly:true,merchantCode:'SKU-'+id}));
  assert.throws(()=>cat.confirm({items:[items[0],{...items[1],version:'old'}]}),/刷新/);
  assert.equal(cat.detail('A').code,'');
  cat.confirm({items:[items[0]]});
  assert.equal(cat.detail('A').code,'SKU-A');
  assert.equal(cat.detail('A').paramStatus,'ai');
  assert.equal(cat.detail('A').proposedParams.color,'white');
  assert.equal(cat.detail('B').code,'');
});

function gapAsset(path: string, kind: 'bundle' | 'selling' | 'parameters' | 'single', group: Product['assets'][number]['group'] = '详情图') {
  return { path, hash: path, kind, group, classification: 'planner' as const, confidence: 98, source: 'browser' };
}

test('old SKU and named selling covers are ready while collateral is excluded', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const { simulationAi } = await import('../src/cockpit-phase-ai');
  const catalog = new PhaseCatalog(db, 'gap-covers', undefined, undefined, { ...simulationAi,
    async chooseSource(_product, candidates) { return candidates[0].hash; },
    async whiteBackground(image) { return image; },
  });
  const solar = {...host, code: 'solar', name: '双摄太阳能 4G', family: '双摄太阳能', scanVariant: '4G', assets: [
    gapAsset('双摄太阳能/4G.jpg', 'bundle', 'SKU 规格图'),
    gapAsset('双摄太阳能/SKU图/wifi-32.jpg', 'bundle', 'SKU 规格图'),
  ]};
  catalog.putProduct(solar);
  assert.equal(catalog.detail(solar.code).visualReady, true);
  assert.deepEqual(photoSources(solar).map(v => v.asset.path), ['双摄太阳能/4G.jpg']);
  const lock = {...host, code: 'lock', name: '智能门锁T21', family: '智能门锁T21', assets: [
    ...['门锁主图（灰门）.jpg', 'SKU/指纹锁 2.jpg', 'SKU图/指纹锁 3.jpg'].map(path => gapAsset('智能门锁T21/' + path, 'selling')),
    ...['SKU/包装.png', 'SKU/详情.jpg', 'SKU图/尺寸.jpg', 'SKU图/wifi-32.jpg', '详情/6.jpg', 'SKU/XZ88参数.png',
      'SKU/主机+UPS.png'].map(path => gapAsset('智能门锁T21/' + path, 'selling')),
  ]};
  catalog.putProduct(lock);
  assert.equal(catalog.detail(lock.code).visualReady, true);
  assert.ok(catalog.detail(lock.code).thumbnail);
  assert.deepEqual(photoSources(lock).map(v => v.asset.path).sort(), lock.assets.slice(0, 3).map(a => a.path).sort());
  assert.equal(photoSources({...lock, assets: [...lock.assets, gapAsset('智能门锁T21/正面.jpg', 'single')]}).length, 1);
  const original = await sharp({create: {width: 100, height: 100, channels: 3, background: 'gray'}}).jpeg().toBuffer();
  for (const asset of lock.assets.slice(0, 3)) db.put('phase-original/gap-covers', asset.hash, original.toString('base64'));
  const white = await catalog.white(lock.code);
  assert.equal(white.thumbnail?.whiteMethod, 'cutout');
  assert.equal(catalog.detail(lock.code).thumbnail?.hash, white.thumbnail?.hash);
});

test('a confident parameter image corroborates partial product evidence and respects identity', t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const catalog = new PhaseCatalog(db, 'gap-parameters');
  function review(name: string, key: string, value: string, observed?: string, cover = true) {
    const p: Product = {...product(name, name, 20, 130, 2), paramStatus: 'ai',
      assets: [gapAsset(name + '/参数.png', 'parameters'), ...(cover ? [gapAsset(name + '/主图.jpg', 'selling')] : [])],
      proposedParams: {[key]: value}, proposedParameterSources: {[key]: '参数图'},
      parameterEvidence: {[key]: [{source: '参数图', value}, ...(observed ? [{source: '产品图' as const, value: observed}] : [])]},
    };
    catalog.putProduct(p);
    return catalog.detail(p.code);
  }
  const color = review('Q7', 'color', 'White / Black', 'Black');
  assert.equal(color.reviewReason, '');
  assert.equal(color.params.color, 'White / Black');
  assert.equal(review('Q7', 'color', 'White / Black', 'Red').reviewReason, '请核对参数来源');
  assert.equal(review('枪球联动', 'model', 'V10').params.model, 'V10');
  assert.equal(review('枪球联动SC28', 'model', 'V10').reviewReason, '请核对型号');
  assert.equal(review('枪球联动1080P', 'resolution', '4K').reviewReason, '请核对分辨率');
  assert.equal(review('枪球联动4G', 'network', 'WiFi').reviewReason, '请核对联网方式');
  assert.equal(review('智能门锁T21', 'voltage', '5V').params.voltage, '5V');
  assert.equal(review('XZ88', 'voltage', '5V', undefined, false).reviewReason, '请核对参数图中的数值');
});

test('pending price reasons are defined and cross-sheet backfill only adopts agreeing rows', t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const catalog = new PhaseCatalog(db, 'gap-prices');
  const imports = 'phase-price-import/gap-prices';
  const previews = 'phase-price-previews/gap-prices';
  for (const model of ['SC28', 'SC29', 'SC30']) catalog.putProduct({...host,
    code: model, name: '摄像头' + model, supplierModel: model, cost: null, price: null, packFee: undefined});
  function row(model: string, cost: number, reason?: string) {
    return {name: '摄像头' + model, family: '摄像头', variant: model, reference: model, ids: [], category: '',
      accessory: false, cost, normal: 130, no_comm: 140, packFee: 2, figures: {},
      parts: [{key: 'host/' + model, label: '摄像头' + model, accessory: false, reason, choices: []}]};
  }
  const first = [row('SC28', 20, '存在多个候选'), row('SC29', 30, '存在多个候选'), row('SC30', 40, '存在多个候选'), row('missing', 50)];
  const second = [row('SC28', 20, '存在多个候选'), row('SC29', 31, '存在多个候选')];
  for (const [name, rows] of [['first', first], ['second', second]] as const) {
    db.put(imports, name, {name, version: 'old', count: 0, rows, pending: rows});
    db.put(previews, name, ['old']);
  }
  const archived = [row('SC29', 100), row('SC30', 100, '存在多个候选')];
  db.put(imports, 'archived', {name: 'archived', archived: true, version: 'old', count: 0, rows: archived, pending: archived});
  assert.equal(catalog.pendingPrices(true).find(sheet => sheet.archived)?.pending[0]?.parts[0].reason, '候选型号尚未确定');
  const review = catalog.pendingPrices().find(sheet => sheet.name === 'first')!;
  assert.equal(review.outside[0].parts[0].reason, '目录中没有对应商品');
  assert.ok([...review.pending, ...review.outside].every(row => row.reason && !row.reason.includes('undefined')));
  catalog['resolveModelPrices'](['SC28', 'SC29', 'SC30']);
  assert.equal(catalog.detail('SC28').cost, 20);
  assert.equal(catalog.detail('SC29').cost, null);
  assert.equal(catalog.detail('SC30').cost, 40);
  assert.deepEqual(catalog.pendingPrices().map(sheet => [sheet.name, sheet.count]).sort(), [['first', 2], ['second', 1]]);
  for (const name of ['first', 'second']) {
    assert.notEqual(db.get<{version: string}>(imports, name)?.version, 'old');
    assert.deepEqual(db.get(previews, name), []);
  }
});
