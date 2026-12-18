import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { resolvePackageDimensions, resolveProductWeight } from '../src/cockpit-catalog-parameters';
import { PublishQueue } from '../src/cockpit-publish';
import { SimulatedCommerce } from '../src/cockpit-publish-simulation';
import {
  formatVariantSku,
  inferShopSkuStyle,
  matchCatalogToShop,
  matchLinkToShop,
  saveShopInventory,
} from '../src/cockpit-shop-catalog';
import { autoAssembleSpec, priceGrid } from '../src/cockpit-phase-price';
import { buildEnglishDescription } from '../src/cockpit-phase-content';
import { categoryAttributes, platformAttributes } from '../src/cockpit-phase-categories';
import { detectMixedSkuModels, isExcludedReferencePath, isNamedParameterImage } from '../src/cockpit-catalog-photos';
import { preflight, variation } from '../src/cockpit-publish-matrix';
import { priceParts } from '../src/cockpit-catalog-matching';
import { PhaseCatalog } from '../src/cockpit-phase-catalog';
import type { Product } from '../src/cockpit-commerce-types';
import type { Item } from '../src/cockpit-optimization-source';
import { Commerce } from '../src/cockpit-commerce';
import type { Shops } from '../src/shops';

function prod(overrides: Partial<Product> & Pick<Product, 'code' | 'name'>): Product {
  return {
    family: overrides.name,
    role: '主商品',
    category: '户外监控',
    tags: [],
    cost: 100,
    packFee: 5,
    price: 1999,
    weight: null,
    dimensions: '',
    params: { 分辨率: '1080P' },
    paramStatus: 'confirmed',
    points: [],
    packing: [],
    assets: [{ source: 'local', path: 'a.jpg', hash: 'a'.repeat(64), group: '白底图', whiteVerified: true }],
    removed: [],
    edited: [],
    ...overrides,
  };
}

test('4-tier weight resolution uses manual, parameter, same-series box, target-shop reference, and category estimate', () => {
  const sc28 = prod({
    code: 'sc28',
    merchantCode: 'YZ3CSC28-W',
    name: 'SC28三镜头WiFi',
    category: '户外监控',
    parameterSources: { 分辨率: '功能表' },
    logisticsReference: { '外盒尺寸/产品重量': '长：21cm；宽：15.5cm；高：21.5cm；重量：0.875kg' },
  });
  const solar3 = prod({
    code: 'solar3',
    merchantCode: 'YZ3CVTS02-WIFI',
    name: '三画面太阳能 WiFi',
    category: '户外监控',
    parameterSources: { 分辨率: '功能表' },
    logisticsReference: { '外盒尺寸/产品重量': '长:19.3cm；宽:17.8cm；高:26.2cm；重量:1.10kg；彩盒规格：纸盒+气柱袋' },
  });
  const solar2 = prod({
    code: 'solar2',
    merchantCode: 'YZ3CTJ36WI',
    name: '双摄太阳能 WiFi',
    category: '户外监控',
    parameterSources: { 分辨率: '功能表' },
    logisticsReference: { '外盒尺寸/产品重量': '长:19.3cm；宽:17.8cm；高:26.2cm；重量:待上线称重；彩盒规格：纸盒+气柱袋' },
  });
  const q9 = prod({
    code: 'q9',
    name: 'Q9',
    category: '运动相机',
    logisticsReference: { 外盒全套包装重量: '330g', 外盒尺寸: '159.5 × 95.5 × 53 mm' },
  });
  const q20 = prod({
    code: 'pending-q20-1080p',
    name: 'Q20 网络摄像头 1080P',
    category: '网络摄像头',
  });
  const manualProd = prod({
    code: 'manual-1',
    name: '智能眼镜AG32哑光',
    category: '智能眼镜',
    weight: 0.28,
    edited: ['weight'],
  });
  const all = [sc28, solar3, solar2, q9, q20, manualProd];

  const rManual = resolveProductWeight(manualProd, all);
  assert.deepEqual([rManual.value, rManual.source, rManual.estimated], [0.28, 'manual', false]);

  const rSc28 = resolveProductWeight(sc28, all);
  assert.deepEqual([rSc28.value, rSc28.source, rSc28.estimated], [0.875, 'parameter', false]);

  const rQ9 = resolveProductWeight(q9, all);
  assert.deepEqual([rQ9.value, rQ9.source, rQ9.estimated], [0.33, 'parameter', false]);

  // Same box dimensions (19.3x17.8x26.2cm) inherits 1.1 kg from solar3
  const rSolar2 = resolveProductWeight(solar2, all);
  assert.deepEqual([rSolar2.value, rSolar2.source, rSolar2.estimated], [1.1, 'series_reference', true]);

  // Q20 matched in Home Monitor_PH uses shop reference (2 kg)
  const rQ20Shop = resolveProductWeight(q20, all, { weight: 2, shopName: 'Home Monitor_PH', itemId: 55417568054 });
  assert.deepEqual([rQ20Shop.value, rQ20Shop.source, rQ20Shop.estimated], [2, 'shop_reference', true]);

  // Q20 in FortCamHub (unlisted) falls back to routine webcam category estimate (0.35 kg)
  const rQ20Est = resolveProductWeight(q20, all);
  assert.deepEqual([rQ20Est.value, rQ20Est.source, rQ20Est.estimated], [0.35, 'estimated', true]);
});

test('per-shop live matching isolates FortCamHub and Home Monitor_PH and matches Q20, Solar, SC28, AG19/AG32 accurately', (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());

  const homeItems: Item[] = [
    {
      id: 55417568054,
      title: 'USB 4K Ultra HD Webcam Built-in Mic',
      category: '101988',
      images: [],
      urls: [],
      sku: '',
      weight: 2,
      price: 359,
      hasModel: true,
      models: [
        { id: 371487952960, name: 'W02-Upgrade,1080P', sku: 'Q20-1080P', price: 359, stock: 51 },
        { id: 371487952961, name: 'W02-Upgrade,2K', sku: 'Q20-2K', price: 659, stock: 96 },
        { id: 371487952962, name: 'W02-Upgrade,4K', sku: 'Q20-4K', price: 759, stock: 85 },
        { id: 371487952957, name: 'W01,1080P', sku: 'Q8-1080P', price: 359, stock: 87 },
      ],
    },
    {
      id: 51100838809,
      title: 'V380 15MP Outdoor Solar CCTV Camera 4G WiFi Three Lens',
      category: '101100',
      images: [],
      urls: [],
      sku: '',
      weight: 3,
      price: 2399,
      hasModel: true,
      models: [
        { id: 360553242971, name: 'WiFi CCTV,CCTV+16GB', sku: 'SC28 WiFi-16GB', price: 2399, stock: 5000 },
        { id: 360553242972, name: 'WiFi CCTV,CCTV+32GB', sku: 'SC28 WiFi-32GB', price: 2549, stock: 5000 },
      ],
    },
    {
      id: 55563968572,
      title: 'Smart Door Lock Fingerprint Tuya APP',
      category: '101251',
      images: [],
      urls: [],
      sku: '',
      weight: 2,
      price: 1399,
      hasModel: true,
      models: [{ id: 386207291664, name: 'R10-Tuya', sku: 'SDL-T20-Tuya', price: 1399, stock: 4992 }],
    },
  ];

  const fortItems: Item[] = [
    {
      id: 53819757435,
      title: 'fortcamhub Solar Outdoor CCTV Camera 4G SIM or WiFi',
      category: '101100',
      images: [],
      urls: [],
      sku: '',
      weight: 2.5,
      price: 2399,
      hasModel: true,
      models: [
        { id: 406650546881, name: 'WiFi Solar CCTV-NEW,No Card', sku: 'WIFI-3Lens-CCTV+No Card', price: 2399, stock: 0 },
        { id: 406650546863, name: '4G Solar CCTV-NEW,32GB', sku: '4G-3Lens-CCTV+32GB', price: 2999, stock: 5000 },
        { id: 406650546883, name: '4G Solar CCTV,No Card', sku: '4G Solar CCTV-CCTV+No Card', price: 1899, stock: 0 },
      ],
    },
    {
      id: 51922233713,
      title: 'fortcamhub 8MP AI Smart Glasses',
      category: '100273',
      images: [],
      urls: [],
      sku: '',
      weight: 2.5,
      price: 2199,
      hasModel: true,
      models: [
        { id: 273117881886, name: 'Glossy surface', sku: 'AG19-Two Lenses', price: 2199, stock: 500 },
        { id: 273117881887, name: 'Matte', sku: 'AG32-Two Lenses', price: 2199, stock: 500 },
      ],
    },
  ];

  const homeSnap = saveShopInventory(db, '618217104', 'Home Monitor_PH', homeItems);
  const fortSnap = saveShopInventory(db, '1936610132', 'FortCamHub', fortItems);

  assert.equal(homeSnap.skuStyle.hasHistory, true);
  assert.equal(fortSnap.skuStyle.separator, '+');
  assert.equal(homeSnap.skuStyle.separator, '-');

  const q20_1080 = prod({ code: 'pending-q20-1080', name: 'Q20 网络摄像头 1080P', category: '网络摄像头' });
  const q20_2k = prod({ code: 'pending-q20-2k', name: 'Q20 网络摄像头 2K', category: '网络摄像头' });
  const q20_4k = prod({ code: 'pending-q20-4k', name: 'Q20 网络摄像头 4K', category: '网络摄像头' });
  const sc28 = prod({ code: 'pending-sc28', merchantCode: 'YZ3CSC28-W', name: 'SC28三镜头WiFi' });
  const t21 = prod({ code: 'pending-t21', name: '智能门锁T21', category: '门锁' });
  const solar3Wifi = prod({ code: 'pending-s3w', merchantCode: 'YZ3CVTS02-WIFI', name: '三画面太阳能 WiFi' });
  const solar3_4g = prod({ code: 'pending-s3g', merchantCode: 'YZ3CVTS02-4G', name: '三画面太阳能 4G' });
  const ag32 = prod({ code: 'pending-ag32', name: '智能眼镜AG32哑光', category: '智能眼镜' });
  const card32 = prod({ code: 'pending-card32', name: '32GB 内存卡', optionName: '32GB', role: '配件', category: '配件' });
  const products = [q20_1080, q20_2k, q20_4k, sc28, t21, solar3Wifi, solar3_4g, ag32, card32];

  const homeMatches = matchCatalogToShop(products, homeSnap, db, '618217104', 'Home Monitor_PH');
  const fortMatches = matchCatalogToShop(products, fortSnap, db, '1936610132', 'FortCamHub');

  // Home Monitor_PH: Q20 1080P/2K/4K matched individually with exact model_sku and weight=2
  assert.equal(homeMatches[q20_1080.code].status, 'on_sale');
  assert.deepEqual(homeMatches[q20_1080.code].matchedSkus, ['Q20-1080P']);
  assert.equal(homeMatches[q20_1080.code].referenceWeight, 2);
  assert.deepEqual(homeMatches[q20_2k.code].matchedSkus, ['Q20-2K']);
  assert.deepEqual(homeMatches[q20_4k.code].matchedSkus, ['Q20-4K']);
  // SC28 on sale in Home Monitor_PH, NOT on sale in FortCamHub
  assert.equal(homeMatches[sc28.code].status, 'on_sale');
  assert.equal(fortMatches[sc28.code].status, 'not_listed');
  // T21 must NOT falsely match T20
  assert.equal(homeMatches[t21.code].status, 'not_listed');
  // FortCamHub: Q20 NOT listed; Solar 3Lens WiFi/4G and AG32 ARE on sale
  assert.equal(fortMatches[q20_1080.code].status, 'not_listed');
  assert.equal(fortMatches[solar3Wifi.code].status, 'on_sale');
  assert.equal(fortMatches[solar3_4g.code].status, 'on_sale');
  assert.equal(fortMatches[ag32.code].status, 'on_sale');

  // Link-level match: Q20 link on Home Monitor_PH is already_listed; on FortCamHub is create_new!
  const q20GridHome = priceGrid(products, { mains: [q20_1080.code, q20_2k.code, q20_4k.code] });
  assert.deepEqual(
    q20GridHome.rows.map((r) => r.sku),
    ['Q20-1080P', 'Q20-2K', 'Q20-4K'],
  );
  const linkHome = matchLinkToShop(q20GridHome.rows, products, homeSnap, db, '618217104', 'Home Monitor_PH');
  assert.equal(linkHome.listingAction, 'already_listed');
  assert.equal(linkHome.matchedItemId, 55417568054);
  assert.equal(linkHome.onSaleModelCount, 3);
  assert.equal(linkHome.newModelCount, 0);

  const linkFort = matchLinkToShop(q20GridHome.rows, products, fortSnap, db, '1936610132', 'FortCamHub');
  assert.equal(linkFort.listingAction, 'create_new');
  assert.equal(linkFort.matchedItemId, null);
  assert.equal(linkFort.newModelCount, 3);

  // Append models scenario: Solar 3Lens WiFi (No Card already on sale + 32GB missing) on FortCamHub
  const solarGrid = priceGrid(products, { mains: [solar3Wifi.code], accessories: [card32.code] });
  const linkSolarFort = matchLinkToShop(solarGrid.rows, products, fortSnap, db, '1936610132', 'FortCamHub');
  assert.equal(linkSolarFort.listingAction, 'append_models');
  assert.equal(linkSolarFort.matchedItemId, 53819757435);
  assert.equal(linkSolarFort.onSaleModelCount, 1);
  assert.equal(linkSolarFort.newModelCount, 1);

  // SKU naming templates: generic, shop, custom
  const style = inferShopSkuStyle(fortSnap.items);
  assert.equal(formatVariantSku(q20_1080, [], { mode: 'generic' }), 'Q20-1080P');
  assert.equal(formatVariantSku(q20_1080, [card32], { mode: 'shop' }, style), 'Q20-1080P+32GB');
  assert.equal(
    formatVariantSku(q20_1080, [card32], { mode: 'custom', separator: '_', parts: ['model', 'version', 'capacity'] }),
    'Q20_1080P_32GB',
  );
});

test('multi-shop Commerce service binds drafts per targetShop and rejects cross-shop publish or unauthorized shop access', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'multishop-commerce-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const oldEnv = {
    COCKPIT_OFFLINE: process.env.COCKPIT_OFFLINE,
    COCKPIT_COMMERCE_DIR: process.env.COCKPIT_COMMERCE_DIR,
    COCKPIT_ORDER_APP_ID: process.env.COCKPIT_ORDER_APP_ID,
    COCKPIT_COMMERCE_SHOP_ID: process.env.COCKPIT_COMMERCE_SHOP_ID,
    COCKPIT_COMMERCE_LIVE_WRITE: process.env.COCKPIT_COMMERCE_LIVE_WRITE,
  };
  t.after(() => {
    for (const [k, v] of Object.entries(oldEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  process.env.COCKPIT_OFFLINE = 'true';
  process.env.COCKPIT_COMMERCE_DIR = dir;
  delete process.env.COCKPIT_COMMERCE_SHOP_ID;

  const service = new Commerce(undefined as unknown as Shops);
  t.after(() => service.onModuleDestroy());

  const shops = await service.availableShops();
  assert.deepEqual(
    shops.map((s) => s.id),
    ['sim-ph', 'sim-ph-2'],
  );

  // Create a catalog product without weight
  const created = service.catalog.create({
    merchantCode: 'Q20-1080P',
    name: 'Q20 网络摄像头 1080P',
    type: '主商品',
    category: '网络摄像头',
    cost: 17,
    packFee: 3,
    normal: 399,
  });
  assert.equal(created.weight, null);
  assert.equal(created.resolvedWeight.value, 0.35);
  assert.equal(created.resolvedWeight.source, 'estimated');

  // Create draft on sim-ph-2 (Home Monitor_PH)
  const draft2 = await service.links.create({ mains: [created.id], targetShopId: 'sim-ph-2' }, 'sim-ph-2');
  assert.equal(draft2.targetShopId, 'sim-ph-2');
  assert.equal(draft2.targetShopName, 'Home Monitor_PH');
  assert.equal(draft2.grid.rows[0].weight, 0.35);
  assert.equal(draft2.grid.rows[0].weightEstimated, true);

  // Draft does NOT leak into sim-ph list
  assert.equal(service.links.list({}, 'sim-ph').length, 0);
  assert.equal(service.links.list({}, 'sim-ph-2').length, 1);

  // Inline weight & SKU override works and clears estimated flag
  const edited = service.links.row(
    draft2.id,
    { revision: draft2.revision, action: 'edit', key: draft2.grid.rows[0].key, fields: { weight: 0.42, sku: 'Q20-1080P-NEW' } },
    'sim-ph-2',
  );
  assert.equal(edited.grid.rows[0].weight, 0.42);
  assert.equal(edited.grid.rows[0].weightSource, 'manual');
  assert.equal(edited.grid.rows[0].weightEstimated, false);
  assert.equal(edited.grid.rows[0].sku, 'Q20-1080P-NEW');

  // Cross-shop publish attempt is strictly rejected
  await assert.rejects(
    service.links.publish(draft2.id, { revision: edited.revision, targetShopId: 'sim-ph', confirmed: true }, 'op', 'sim-ph-2'),
    /目标店铺.*不一致/,
  );
  await assert.rejects(
    service.links.publish(draft2.id, { revision: edited.revision, confirmed: true }, 'op', 'sim-ph'),
    /链接不存在/,
  );

  // Default stock is 5000, multi-spec dimensions resolve cleanly, and keepUnlisted pushes UNLIST without forcing discount
  assert.equal(draft2.grid.rows[0].stock, 5000);
  const q20Dim = resolvePackageDimensions([
    prod({ code: 'q20-1', name: 'Q20 网络摄像头 1080P', category: '网络摄像头' }),
    prod({ code: 'q20-2', name: 'Q20 网络摄像头 4K', category: '网络摄像头' }),
  ]);
  assert.deepEqual(q20Dim?.dimension, { package_length: 15, package_width: 12, package_height: 8 });
  assert.equal(q20Dim?.estimated, true);

  const sc28Dim = resolvePackageDimensions([
    prod({
      code: 'sc28',
      name: 'SC28三镜头WiFi',
      parameterSources: { 分辨率: '功能表' },
      logisticsReference: { '外盒尺寸/产品重量': '长：21cm；宽：15.5cm；高：21.5cm；重量：0.875kg' },
    }),
  ]);
  assert.deepEqual(sc28Dim?.dimension, { package_length: 21, package_width: 15.5, package_height: 21.5 });
  assert.equal(sc28Dim?.estimated, false);

  const simDb = new CommerceStore(':memory:');
  t.after(() => simDb.close());
  const sim = new SimulatedCommerce(simDb, 'sim-ph');
  const queue = new PublishQueue(simDb, {
    shop: 'sim-ph',
    platform: () => sim,
    image: async () => 'img-1',
  });
  queue.enqueue(
    'unlist-check-1234',
    'op',
    {
      shop: 'sim-ph',
      category: 'default',
      categoryId: 1001,
      name: 'FortCamHub Q20 Webcam',
      description: 'Webcam',
      attributes: [{ attribute_id: 1, attribute_value_list: [{ value_id: 0, original_value_name: 'ABS' }] }],
      dimension: q20Dim!.dimension,
      rows: [
        {
          main: 'q20-1',
          parts: [],
          options: ['1080P'],
          sku: 'Q20-1080P',
          enabled: true,
          stock: 5000,
          limit: 0,
          cost: 17,
          weight: 0.35,
          base: 399,
          original: 1719,
          promo: 399,
          image: 'img-1',
        },
        {
          main: 'q20-2',
          parts: [],
          options: ['4K'],
          sku: 'Q20-4K',
          enabled: true,
          stock: 5000,
          limit: 0,
          cost: 40.5,
          weight: 0.35,
          base: 859,
          original: 1719,
          promo: 859,
          image: 'img-1',
        },
      ],
      discount: null,
      promotionMode: 'original',
      keepUnlisted: true,
      vouchers: [],
    },
    'img-1',
    [],
    [],
  );
  const res = await queue.run('unlist-check-1234');
  assert.equal(res.status, 'done', res.error);
  assert.equal(res.receipts?.status, 'UNLIST');
  assert.equal(res.receipts?.models?.length, 2);
  assert.deepEqual(
    res.receipts?.models?.map((m) => [m.sku, m.original, m.stock]),
    [
      ['Q20-1080P', 1719, 5000],
      ['Q20-4K', 1719, 5000],
    ],
  );
});

test('original price snaps to clean X999 tiers and SC28 WiFi+4G combines cleanly into 40 specs in one link', () => {
  const sc28Wifi = prod({
    code: 'sc28-w',
    merchantCode: 'YZ3CSC28-W',
    name: 'SC28三镜头WiFi',
    optionName: 'WiFi',
    family: 'SC28三镜头',
    cost: 133,
    packFee: 5,
    price: 1849,
    weight: 0.875,
    assets: [
      { group: '白底图', source: 'phase-generated', path: 'SC28三镜头/白底图.png', hash: 'w-sc28', whiteVerified: true },
      { group: 'SKU 规格图', source: 'browser', path: 'SC28三镜头/sku/wifi+ups.jpg', hash: 'b-w-ups', kind: 'bundle', specs: ['WiFi'] },
      { group: 'SKU 规格图', source: 'browser', path: 'SC28三镜头/sku/wifi+cord.png', hash: 'b-w-cord', kind: 'bundle', specs: ['WiFi'] },
      { group: 'SKU 规格图', source: 'browser', path: 'SC28三镜头/sku/wifi+ups+cord.png', hash: 'b-w-uc', kind: 'bundle', specs: ['WiFi'] },
    ],
  });
  const sc284g = prod({
    code: 'sc28-4g',
    merchantCode: 'YZ3CSC28-G',
    name: 'SC28三镜头4G',
    optionName: '4G',
    family: 'SC28三镜头',
    cost: 143,
    packFee: 5,
    price: 1799,
    weight: 0.875,
    assets: [
      { group: '白底图', source: 'phase-generated', path: 'SC28三镜头/白底图.png', hash: 'w-sc28', whiteVerified: true },
    ],
  });
  const ups = prod({
    code: 'acc-ups',
    merchantCode: 'ACC-UPS',
    name: 'UPS 备用电源',
    optionName: 'UPS',
    role: '配件',
    cost: 15.5,
    packFee: 0,
    price: 189,
    weight: 0.15,
    tags: ['通用'],
    assets: [{ group: '白底图', source: 'phase-generated', path: '配件/ups.png', hash: 'w-ups', whiteVerified: true }],
  });
  const cord = prod({
    code: 'acc-cord',
    merchantCode: 'ACC-CORD',
    name: '延长线',
    optionName: 'Cord',
    role: '配件',
    cost: 2,
    packFee: 0,
    price: 99,
    weight: 0.1,
    tags: ['枪球联动', '三镜头', '通用'],
    assets: [{ group: '白底图', source: 'phase-generated', path: '配件/cord.png', hash: 'w-cord', whiteVerified: true }],
  });
  const cards = [
    ['16GB', 13.59],
    ['32GB', 19.72],
    ['64GB', 24.93],
    ['128GB', 36.9],
  ].map(([cap, cost]) =>
    prod({
      code: `card-${cap}`,
      merchantCode: `CARD-${cap}`,
      name: `${cap} 内存卡`,
      optionName: String(cap),
      category: '内存卡',
      role: '配件',
      cost: Number(cost),
      packFee: 0,
      price: 299,
      weight: 0.01,
      tags: ['通用'],
    }),
  );

  // Bare SC28 WiFi (1849) -> 3999 instead of 3699
  const bare = priceGrid([sc28Wifi], { mains: ['sc28-w'] });
  assert.equal(bare.rows[0].original, 3999);

  // Combined SC28 WiFi + 4G with UPS/Cord models x 5 memory card options = 40 specs
  const all = [sc28Wifi, sc284g, ups, cord, ...cards];
  const quotes = [
    { ids: ['sc28-w'], cost: 133, packFee: 5, normal: 1849 },
    { ids: ['sc28-4g'], cost: 143, packFee: 5, normal: 1799 },
    { ids: ['sc28-4g', 'acc-ups', 'acc-cord', 'card-128GB'], cost: 197.4, packFee: 5, normal: 3499 },
  ];
  const full = priceGrid(
    all,
    {
      mains: ['sc28-w', 'sc28-4g'],
      models: [
        { main: 'sc28-w', parts: ['acc-ups'], name: 'WiFi+UPS' },
        { main: 'sc28-w', parts: ['acc-cord'], name: 'WiFi+Cord' },
        { main: 'sc28-w', parts: ['acc-ups', 'acc-cord'], name: 'WiFi+UPS+Cord' },
        { main: 'sc28-4g', parts: ['acc-ups'], name: '4G+UPS' },
        { main: 'sc28-4g', parts: ['acc-cord'], name: '4G+Cord' },
        { main: 'sc28-4g', parts: ['acc-ups', 'acc-cord'], name: '4G+UPS+Cord' },
      ],
      accessories: cards.map((c) => c.code),
      original: 5999,
    },
    undefined,
    quotes,
  );
  assert.equal(full.rows.length, 40);
  assert.deepEqual(
    full.tiers.map((t) => [t.name, t.options.length]),
    [
      ['Model', 8],
      ['Package', 5],
    ],
  );
  assert.equal(full.rows.every((r) => r.original === 5999 && r.stock === 5000 && !!r.image), true);
  assert.equal(full.issues.filter((i) => i.code === 'image' || i.code === 'depth').length, 0);
});

test('default product description generates clean English with version guide and specs', () => {
  const wifi = prod({
    code: 'sc28-w',
    merchantCode: 'YZ3CSC28-W',
    name: 'SC28三镜头WiFi',
    optionName: 'WiFi',
    weight: 0.875,
    dimensions: '21×15.5×21.5cm',
    params: {
      型号: 'SC28-W',
      像素: '3*200W',
      芯片: 'XM535D1',
      镜头大小: '3.6MM',
      是否含网口: '有',
      PTZ云台调整角度: '水平方向：350°垂直方向：90°',
      电源电压: '12V 2A',
      最大内存卡: '128G',
      语音对讲: '支持',
      移动侦测: '支持',
      配件: '防水四件套，螺丝套包，说明书，电源',
    },
  });
  const g4 = prod({
    code: 'sc28-g',
    merchantCode: 'YZ3CSC28-G',
    name: 'SC28三镜头4G',
    optionName: '4G',
    weight: 0.875,
    params: { 型号: 'SC28-G', 网络协议: 'LTE4G' },
  });
  const desc = buildEnglishDescription(
    'FortCamHub SC28 WiFi 4G Triple Lens Outdoor CCTV Camera',
    [wifi, g4],
    { heads: ['Three-Lens Outdoor Camera'], tags: ['Voice intercom is supported.'] },
  );
  assert.equal(/[\u3400-\u9fff]/.test(desc), false, 'description must be pure English: ' + desc);
  assert.match(desc, /Connection Modes:/);
  assert.match(desc, /4G SIM Card Version/);
  assert.match(desc, /2\.4GHz WiFi/);
  assert.match(desc, /RJ45/);
  assert.match(desc, /SC28-W \/ SC28-G/);
  assert.match(desc, /21 x 15\.5 x 21\.5 cm/);
  assert.match(desc, /0\.875 kg/);
  assert.match(desc, /Power Adapter/);
  assert.ok(desc.length > 200 && desc.length <= 3000);
});

test('autoAssembleSpec builds 40-spec SC28 with uniform SKUs, No Card, sheet non-loss trust, and optional Shopee attributes', () => {
  const sc28W = prod({
    code: 'pending-sc28-w',
    merchantCode: 'YZ3CSC28-W',
    name: 'SC28三镜头WiFi',
    optionName: 'WiFi',
    family: 'SC28三镜头',
    cost: 133,
    packFee: 5,
    price: 1849,
    weight: 0.875,
    params: { 语音对讲: '支持', 移动侦测: '支持', 红外夜视: '支持', 是否含网口: '有', 最大内存卡: '128G', 电池容量: '无' },
    assets: [
      { group: '白底图', source: 'phase-generated', path: 'SC28/白底图.png', hash: 'w1', whiteVerified: true },
    ],
  });
  const sc28G = prod({
    code: 'manual-sc28-g',
    merchantCode: 'YZ3CSC28-G',
    name: 'SC28三镜头4G',
    optionName: '4G',
    family: 'SC28三镜头',
    cost: 143,
    packFee: 5,
    price: 1799,
    weight: 0.875,
    assets: [
      { group: '白底图', source: 'phase-generated', path: 'SC28/4G白底图.png', hash: 'w1', whiteVerified: true },
    ],
  });
  const ups = prod({
    code: 'manual-ups',
    merchantCode: 'ACC-UPS',
    name: 'UPS 备用电源',
    optionName: 'UPS',
    role: '配件',
    cost: 15.5,
    packFee: 0,
    price: 399,
    weight: 0.15,
    tags: ['通用'],
    assets: [{ group: '白底图', source: 'phase-generated', path: '配件/ups.png', hash: 'w-ups', whiteVerified: true }],
  });
  const cord = prod({
    code: 'manual-cord',
    merchantCode: 'ACC-CORD',
    name: '延长线',
    optionName: 'Cord',
    role: '配件',
    cost: 2,
    packFee: 0,
    price: 199,
    weight: 0.1,
    tags: ['三镜头', '通用'],
    assets: [{ group: '白底图', source: 'phase-generated', path: '配件/cord.png', hash: 'w-cord', whiteVerified: true }],
  });
  const cards = ['16GB', '32GB', '64GB', '128GB'].map((cap) =>
    prod({
      code: `manual-card-${cap}`,
      merchantCode: `CARD-${cap}`,
      name: `${cap} 内存卡`,
      optionName: cap,
      category: '内存卡',
      role: '配件',
      cost: 20,
      packFee: 0,
      price: 399,
      weight: 0.01,
      tags: ['通用'],
    }),
  );
  const all = [sc28W, sc28G, ups, cord, ...cards];
  const quotes = [
    { ids: [sc28W.code], cost: 133, packFee: 5, normal: 1849, figures: { normal: { reference: 'R84', flash: 1849, margin: 7.6 } } },
    { ids: [sc28G.code], cost: 143, packFee: 5, normal: 1799, figures: { normal: { reference: 'R64', flash: 1799, margin: 0.55 } } },
    { ids: [sc28W.code, ups.code], cost: 148.5, packFee: 5, normal: 2399 },
    { ids: [sc28W.code, cord.code], cost: 135, packFee: 5, normal: 2099 },
    { ids: [sc28W.code, ups.code, cord.code], cost: 150.5, packFee: 5, normal: 2499 },
    { ids: [sc28G.code, ups.code], cost: 158.5, packFee: 5, normal: 2399 },
    { ids: [sc28G.code, cord.code], cost: 145, packFee: 5, normal: 2099 },
    { ids: [sc28G.code, ups.code, cord.code], cost: 160.5, packFee: 5, normal: 2499 },
    ...cards.map((c, i) => ({ ids: [sc28W.code, c.code], cost: 150 + i * 5, packFee: 5, normal: 2399 + i * 150 })),
    { ids: [sc28G.code, ups.code, cord.code, cards[3].code], cost: 197.4, packFee: 5, normal: 3499 },
  ];

  // Selecting ONLY sc28W auto-assembles sc28W + sc28G + 6 kits x 5 card options = 40 specs!
  const spec = autoAssembleSpec([sc28W.code], all, quotes);
  const grid = priceGrid(all, spec, undefined, quotes);
  assert.equal(grid.rows.length, 40);
  assert.deepEqual(grid.tiers.map((t) => [t.name, t.options.length]), [['Model', 8], ['Memory Card', 5]]);
  assert.equal(grid.tiers[1].options[0].name, 'No Card');
  assert.equal(grid.rows[0].original, 5999);
  assert.equal(grid.issues.filter((i) => i.code === 'loss' || i.code === 'depth' || i.code === 'image').length, 0);
  // Uniform SKU style across both pending- (WiFi) and manual- (4G) hosts
  const wUps = grid.rows.find((r) => r.options[0] === 'WiFi+UPS' && r.options[1] === '16GB')!;
  const gUps = grid.rows.find((r) => r.options[0] === '4G+UPS' && r.options[1] === '16GB')!;
  assert.equal(wUps.sku, 'YZ3CSC28-W+UPS+16GB');
  assert.equal(gUps.sku, 'YZ3CSC28-G+UPS+16GB');

  // Optional Shopee attributes auto-prefilled with official value_ids
  const parsedTree = platformAttributes({
    list: [{
      category_id: 101100,
      attribute_tree: [
        { attribute_id: 100413, mandatory: false, name: 'Condition', attribute_value_list: [{ value_id: 2497, name: 'New' }] },
        { attribute_id: 100477, mandatory: false, name: 'Memory Card Type', attribute_value_list: [{ value_id: 2956, name: 'Micro SD' }] },
        { attribute_id: 100391, mandatory: false, name: 'Bundle Set', attribute_value_list: [{ value_id: 2495, name: 'Yes' }, { value_id: 2527, name: 'No' }] },
        { attribute_id: 100570, mandatory: false, name: 'Security Camera Features', attribute_info: { max_value_count: 5 }, attribute_value_list: [{ value_id: 3118, name: 'App Support' }, { value_id: 3146, name: 'Infrared Night Vision' }, { value_id: 3175, name: 'Motion Detection' }, { value_id: 3206, name: 'Audio' }] },
      ],
    }],
  }, 101100);
  const resolved = categoryAttributes(101100, [sc28W, sc28G], {}, parsedTree, true);
  assert.equal(resolved.length, 4);
  assert.equal(resolved.every((a) => a.mandatory === false && a.valueId > 0), true);
  const featuresAttr = resolved.find((a) => a.id === 100570)!;
  assert.deepEqual(featuresAttr.valueIdsList, [3118, 3146, 3175, 3206]);
});

test('filename-flagged parameter images act strictly as fallback when parameter files are absent and ignore reference folders', () => {
  assert.equal(isNamedParameterImage('HY300投影仪/参数.jpg'), true);
  assert.equal(isNamedParameterImage('智能眼镜AG19亮面+AG32哑光/SKU图/尺寸.jpg'), true);
  assert.equal(isNamedParameterImage('灯泡监控/V380/SKU/详情与配置.jpg'), true);
  assert.equal(isNamedParameterImage('HY320mini投影仪/电源大小.jpg'), true);
  assert.equal(isExcludedReferencePath('智能门锁T21/T20-参考/图片1_1尺寸制作.png'), true);
  assert.equal(isNamedParameterImage('智能门锁T21/T20-参考/图片1_1尺寸制作.png'), false);
  assert.equal(isExcludedReferencePath('枪球联动/旧主图/偷图/1.jpg'), true);

  const db = new CommerceStore(':memory:');
  try {
    const catalog = new PhaseCatalog(db, 'param-fallback');
    const missingFileProd = prod({
      code: 'hy300',
      name: 'HY300投影仪',
      params: {},
      paramStatus: 'pending',
      dimensions: '',
      weight: null,
      assets: [
        { source: 'browser', path: 'HY300投影仪/参数.jpg', hash: 'h-param', group: '详情图', kind: 'selling' },
        { source: 'browser', path: 'HY300投影仪/T20-参考/尺寸.jpg', hash: 'h-ref', group: '详情图', kind: 'selling' },
      ],
    });
    const fileBackedProd = prod({
      code: 'sc28',
      name: 'SC28三镜头WiFi',
      params: { 像素: '3*200W' },
      parameterSources: { 像素: '规格文件' },
      paramStatus: 'confirmed',
      dimensions: '21×15.5×21.5cm',
      weight: 0.875,
      assets: [
        { source: 'browser', path: 'SC28三镜头WiFi/sku/尺寸.png', hash: 'h-dim', group: '详情图', kind: 'selling' },
      ],
    });
    const paramImages = (catalog as any).parameterImages.bind(catalog) as (p: Product) => { hash: string }[];
    // Missing parameter file -> picks up 参数.jpg (even though AI tagged it selling), excludes *-参考 folder
    assert.deepEqual(paramImages(missingFileProd).map((a) => a.hash), ['h-param']);
    // Complete parameter file already present -> skips image fallback completely
    assert.deepEqual(paramImages(fileBackedProd).map((a) => a.hash), []);
    // Partial parameter file (missing dimensions) -> only picks up dimension-named image as fallback
    assert.deepEqual(paramImages({ ...fileBackedProd, dimensions: '' }).map((a) => a.hash), ['h-dim']);
  } finally {
    db.close();
  }
});

test('priceParts matches LC80/LC88 watches, quartz watch kit, and astronaut cord cleanly', () => {
  const lc80 = prod({ code: 'w-lc80', name: '智能手表LC80游泳', optionName: 'LC80' });
  const lc88 = prod({ code: 'w-lc88', name: '智能手表LC88生活', optionName: 'LC88' });
  const quartz = prod({ code: 'q-watch', name: '石英表' });
  const astro = prod({ code: 'astro-3mp', name: '太空人 3MP', optionName: '3MP' });
  const cord = prod({ code: 'acc-cord', name: '延长线', optionName: 'Cord', role: '配件', tags: ['枪球联动', '三镜头', '通用'] });
  const all = [lc80, lc88, quartz, astro, cord];
  const row = (family: string, variant: string) => ({
    reference: 'r',
    family,
    variant,
    ids: [],
    name: family,
    category: '',
    accessory: false,
    cost: 10,
    normal: 100,
    figures: {},
  });
  assert.deepEqual(priceParts(row('手表', 'LC80手表（可以游泳）'), all, {}).map((p) => p.selected), ['w-lc80']);
  assert.deepEqual(priceParts(row('手表', 'LC88手表'), all, {}).map((p) => p.selected), ['w-lc88']);
  assert.deepEqual(priceParts(row('石英表', 'X1507+表盒+调表器'), all, {}).map((p) => p.selected), ['q-watch']);
  assert.deepEqual(priceParts(row('太空人', '3mp+线'), all, {}).map((p) => p.selected), ['astro-3mp', 'acc-cord']);
});

test('optional merchantCode: blank-code products auto-generate distinct SKUs with zero code blockers and allow blank create', () => {
  const db = new CommerceStore(':memory:');
  try {
    const catalog = new PhaseCatalog(db, 'test-shop');
    const created = catalog.create({
      type: '主商品',
      name: '石英表',
      category: '石英表',
      cost: 12,
      packFee: 3,
      weight: 0.15,
      normal: 399,
    });
    assert.equal(created.code, '');

    const white = [{ source: 'phase-generated', path: 'w.jpg', hash: 'h-w', group: '白底图' as const }];
    const q20 = [
      prod({ code: 'pending-q20-1', merchantCode: '', name: 'Q20 网络摄像头 1080P', optionName: '1080P', cost: 17, packFee: 3, weight: 0.35, price: 399, assets: white }),
      prod({ code: 'pending-q20-2', merchantCode: '', name: 'Q20 网络摄像头 2K', optionName: '2K', cost: 31.5, packFee: 3, weight: 0.35, price: 599, assets: white }),
      prod({ code: 'pending-q20-3', merchantCode: '', name: 'Q20 网络摄像头 4K', optionName: '4K', cost: 36, packFee: 3, weight: 0.35, price: 699, assets: white }),
    ];
    const q20Grid = priceGrid(q20, { mains: q20.map((p) => p.code) });
    assert.deepEqual(q20Grid.rows.map((r) => r.sku), ['Q20-1080P', 'Q20-2K', 'Q20-4K']);
    assert.equal(q20Grid.issues.some((i) => i.code === 'code'), false);

    const watches = [
      prod({ code: 'pending-lc80', merchantCode: '', name: '智能手表LC80游泳', optionName: 'LC80', cost: 65, packFee: 4, weight: 0.059, price: 1199, assets: white }),
      prod({ code: 'pending-lc88', merchantCode: '', name: '智能手表LC88生活', optionName: 'LC88', cost: 55, packFee: 4, weight: 0.059, price: 1099, assets: white }),
    ];
    const watchGrid = priceGrid(watches, { mains: watches.map((p) => p.code) });
    assert.deepEqual(watchGrid.rows.map((r) => r.sku), ['LC80', 'LC88']);
    assert.equal(watchGrid.issues.some((i) => i.code === 'code'), false);

    const glasses = [
      prod({ code: 'pending-ag32-m', merchantCode: '', name: '智能眼镜AG32哑光', optionName: 'Matte', cost: 97, packFee: 4, weight: 0.25, price: 1899, assets: white }),
      prod({ code: 'pending-ag32-g', merchantCode: '', name: '智能眼镜AG32亮面', optionName: 'Glossy', cost: 97, packFee: 4, weight: 0.25, price: 1899, assets: white }),
    ];
    const glassGrid = priceGrid(glasses, { mains: glasses.map((p) => p.code) });
    assert.deepEqual(glassGrid.rows.map((r) => r.sku), ['AG32-Matte', 'AG32-Glossy']);
    assert.equal(glassGrid.issues.some((i) => i.code === 'code'), false);
  } finally {
    db.close();
  }
});

test('catalogCandidates links ready catalog families per shop and disappears once draft is prepared', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'yz-candidates-'));
  const oldEnv = {
    COCKPIT_OFFLINE: process.env.COCKPIT_OFFLINE,
    COCKPIT_COMMERCE_DIR: process.env.COCKPIT_COMMERCE_DIR,
    COCKPIT_COMMERCE_SHOP_ID: process.env.COCKPIT_COMMERCE_SHOP_ID,
  };
  t.after(async () => {
    for (const [k, v] of Object.entries(oldEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  });
  process.env.COCKPIT_OFFLINE = 'true';
  process.env.COCKPIT_COMMERCE_DIR = dir;
  delete process.env.COCKPIT_COMMERCE_SHOP_ID;

  const service = new Commerce(undefined as unknown as Shops);
  t.after(() => service.onModuleDestroy());

  const white = [{ source: 'phase-generated', path: 'w.jpg', hash: 'h-w', group: '白底图' as const }];
  service.catalog.putProduct(
    prod({
      code: 'q20-1080',
      merchantCode: '',
      family: 'Q20',
      name: 'Q20 网络摄像头 1080P',
      optionName: '1080P',
      category: '网络摄像头',
      cost: 17,
      packFee: 3,
      weight: 0.35,
      price: 359,
      params: { resolution: '1080P' },
      paramStatus: 'confirmed',
      assets: white,
    }),
  );
  service.catalog.putProduct(
    prod({
      code: 'q20-2k',
      merchantCode: '',
      family: 'Q20',
      name: 'Q20 网络摄像头 2K',
      optionName: '2K',
      category: '网络摄像头',
      cost: 31.5,
      packFee: 3,
      weight: 0.35,
      price: 659,
      params: { resolution: '2K' },
      paramStatus: 'confirmed',
      assets: white,
    }),
  );
  // Incomplete product (no white image, no cost) must NOT appear as candidate
  service.catalog.putProduct(
    prod({
      code: 'incomplete-1',
      merchantCode: '',
      family: '未齐商品',
      name: '未齐商品',
      category: '室内监控',
      cost: null,
      packFee: undefined,
      weight: 0.5,
      price: null,
      params: {},
      paramStatus: 'pending',
      assets: [],
    }),
  );

  // Mark Q20 as already listed in sim-ph-2, unlisted in sim-ph
  saveShopInventory(service.db, 'sim-ph', 'FortCamHub', []);
  saveShopInventory(service.db, 'sim-ph-2', 'Home Monitor_PH', [
    {
      id: 55417568054,
      title: 'Q20 Webcam 1080P 2K',
      category: '101100',
      images: [],
      urls: [],
      sku: '',
      weight: 2,
      price: 359,
      hasModel: true,
      models: [
        { id: 1, name: '1080P', sku: 'Q20-1080P', price: 359, stock: 100 },
        { id: 2, name: '2K', sku: 'Q20-2K', price: 659, stock: 100 },
      ],
    },
  ]);

  const c1 = service.links.catalogCandidates({}, 'sim-ph');
  assert.equal(c1.length, 1);
  assert.equal(c1[0].name, 'Q20 网络摄像头');
  assert.deepEqual(c1[0].mains, ['q20-1080', 'q20-2k']);
  assert.equal(c1[0].summary.count, 2);
  assert.equal(c1[0].shopMatch.listingAction, 'create_new');

  const c2 = service.links.catalogCandidates({}, 'sim-ph-2');
  assert.equal(c2.length, 1);
  assert.equal(c2[0].shopMatch.listingAction, 'already_listed');

  // Once prepared into a draft on sim-ph, Q20 disappears from sim-ph candidates (remains in sim-ph-2)
  await service.links.create({ mains: c1[0].mains, targetShopId: 'sim-ph', autoAssemble: true }, 'sim-ph');
  assert.equal(service.links.catalogCandidates({}, 'sim-ph').length, 0);
  assert.equal(service.links.catalogCandidates({}, 'sim-ph-2').length, 1);
});

test('2-tier Model x Resolution matrix with stock=0 placeholders passes priceGrid, preflight, and variation', () => {
  const q8White = [{ source: 'phase-generated', path: 'q8.jpg', hash: 'h-q8', group: '白底图' as const }];
  const q20White = [{ source: 'phase-generated', path: 'q20.png', hash: 'h-q20', group: '白底图' as const }];
  const q8_1080 = prod({
    code: 'q8-1080',
    merchantCode: '',
    family: '网络摄像头',
    name: 'Q8 网络摄像头 1080P',
    optionName: '1080P',
    category: '网络摄像头',
    cost: 17,
    packFee: 3,
    weight: 0.35,
    price: 359,
    assets: q8White,
  });
  const q20_1080 = prod({
    code: 'q20-1080',
    merchantCode: '',
    family: '网络摄像头',
    name: 'Q20 网络摄像头 1080P',
    optionName: '1080P',
    category: '网络摄像头',
    cost: 17,
    packFee: 3,
    weight: 0.35,
    price: 359,
    assets: q20White,
  });
  const q20_2k = prod({
    code: 'q20-2k',
    merchantCode: '',
    family: '网络摄像头',
    name: 'Q20 网络摄像头 2K',
    optionName: '2K',
    category: '网络摄像头',
    cost: 31.5,
    packFee: 3,
    weight: 0.35,
    price: 659,
    assets: q20White,
  });
  const q20_4k = prod({
    code: 'q20-4k',
    merchantCode: '',
    family: '网络摄像头',
    name: 'Q20 网络摄像头 4K',
    optionName: '4K',
    category: '网络摄像头',
    cost: 36,
    packFee: 3,
    weight: 0.35,
    price: 759,
    assets: q20White,
  });
  const all = [q8_1080, q20_1080, q20_2k, q20_4k];

  // Auto-assembly produces 2x3 matrix with Q8-2K and Q8-4K as stock=0 placeholders
  const spec = autoAssembleSpec(all.map((p) => p.code), all, []);
  assert.ok(spec.matrix);
  assert.deepEqual(spec.matrix!.tierNames, ['Model', 'Resolution']);
  assert.equal(spec.matrix!.cells.length, 6);

  const g = priceGrid(all, spec);
  assert.equal(g.issues.length, 0, JSON.stringify(g.issues));
  assert.equal(g.tiers.length, 2);
  assert.deepEqual(g.tiers[0].options.map((o) => [o.name, o.image]), [
    ['Q8', 'h-q8'],
    ['Q20', 'h-q20'],
  ]);
  assert.deepEqual(g.tiers[1].options.map((o) => o.name), ['1080P', '2K', '4K']);
  assert.deepEqual(
    g.rows.map((r) => [r.sku, r.stock, !!r.placeholder]),
    [
      ['Q8-1080P', 5000, false],
      ['Q8-2K', 0, true],
      ['Q8-4K', 0, true],
      ['Q20-1080P', 5000, false],
      ['Q20-2K', 5000, false],
      ['Q20-4K', 5000, false],
    ],
  );

  // Preflight & variation builder accept stock=0 placeholder models cleanly
  const validRows = preflight(
    {
      shop: '1936610132',
      category: '网络摄像头',
      name: 'FortCamHub USB 4K Ultra HD Webcam Built-in Noise Cancelling Mic',
      description: 'Full HD 1080P 2K 4K USB Webcam with built-in microphone for PC and laptop video calls.',
      categoryId: 101988,
      attributes: [],
      discount: null,
      vouchers: [],
      tierNames: ['Model', 'Resolution'],
      rows: g.rows,
    },
    { count: 50, titleMin: 20, titleMax: 120, descMin: 20, descMax: 3000, optionMax: 20, ratio: 5, required: [] },
  );
  assert.equal(validRows.length, 6);
  const v = variation(validRows, 10001, { 'h-q8': 'img-q8', 'h-q20': 'img-q20' }, ['Model', 'Resolution']);
  assert.equal(v.standardise_tier_variation.length, 2);
  assert.equal(v.model.length, 6);
  assert.equal(v.model.find((m) => m.model_sku === 'Q8-2K')!.seller_stock[0].stock, 0);
  assert.equal(v.model.find((m) => m.model_sku === 'Q20-4K')!.seller_stock[0].stock, 5000);

  // Price-sheet matching never cross-matches Q8 and Q20
  const sheetRow = (family: string, variant: string) => ({
    reference: 'r',
    family,
    variant,
    ids: [],
    name: family,
    category: '',
    accessory: false,
    cost: 17,
    normal: 359,
    figures: {},
  });
  assert.deepEqual(priceParts(sheetRow('Q8', '1080'), all, {}).map((p) => p.selected), ['q8-1080']);
  assert.deepEqual(priceParts(sheetRow('Q20', '1080'), all, {}).map((p) => p.selected), ['q20-1080']);
  assert.deepEqual(priceParts(sheetRow('Q20', '2k'), all, {}).map((p) => p.selected), ['q20-2k']);

  // Mixed SKU appearance detection
  assert.ok(detectMixedSkuModels(['Q20/SKU/Q20.png', 'Q20/SKU/A13.png', 'Q20/SKU/1080.jpg'])?.includes('混放多款外观'));
  assert.ok(detectMixedSkuModels(['Q20/SKU/1080.jpg', 'Q20/SKU/1080-1.png', 'Q20/SKU/2k.png', 'Q20/SKU/2K-1.png']));
  assert.equal(detectMixedSkuModels(['Q20/SKU/1080.jpg', 'Q20/SKU/2k.png', 'Q20/SKU/4k.png']), null);
});

test('matrix links handle Model x Color, main add/remove sync without crashing, and accurate usage counts', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'yz-matrix-sync-'));
  const oldEnv = {
    COCKPIT_OFFLINE: process.env.COCKPIT_OFFLINE,
    COCKPIT_COMMERCE_DIR: process.env.COCKPIT_COMMERCE_DIR,
    COCKPIT_COMMERCE_SHOP_ID: process.env.COCKPIT_COMMERCE_SHOP_ID,
  };
  t.after(async () => {
    for (const [k, v] of Object.entries(oldEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  });
  process.env.COCKPIT_OFFLINE = 'true';
  process.env.COCKPIT_COMMERCE_DIR = dir;
  delete process.env.COCKPIT_COMMERCE_SHOP_ID;

  const service = new Commerce(undefined as unknown as Shops);
  t.after(() => service.onModuleDestroy());

  const sharp = (await import('sharp')).default;
  const img1 = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 30, g: 30, b: 30 } } }).jpeg().toBuffer();
  const img2 = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 220, g: 120, b: 20 } } }).jpeg().toBuffer();
  const h1 = await service.saveImage(img1);
  const h2 = await service.saveImage(img2);
  const w1 = [{ source: 'phase-generated', path: 'w1.jpg', hash: h1, group: '白底图' as const }];
  const w2 = [{ source: 'phase-generated', path: 'w2.jpg', hash: h2, group: '白底图' as const }];
  const q7b = prod({ code: 'q7-b', merchantCode: '', family: '运动相机', name: 'Q7 黑色', optionName: 'Black', category: '运动相机', cost: 85, packFee: 4, weight: 0.2, price: 1499, assets: w1 });
  const q9b = prod({ code: 'q9-b', merchantCode: '', family: '运动相机', name: 'Q9 黑色', optionName: 'Black', category: '运动相机', cost: 110, packFee: 4, weight: 0.2, price: 2199, assets: w2 });
  const q9o = prod({ code: 'q9-o', merchantCode: '', family: '运动相机', name: 'Q9 橙色', optionName: 'Orange', category: '运动相机', cost: 110, packFee: 4, weight: 0.2, price: 2199, assets: w2 });
  for (const p of [q7b, q9b, q9o]) service.catalog.putProduct(p);

  // 1. Auto-assemble detects Model x Color with Q7-Orange as stock=0 placeholder
  const colorSpec = autoAssembleSpec(['q7-b', 'q9-b', 'q9-o'], [q7b, q9b, q9o], []);
  assert.deepEqual(colorSpec.matrix?.tierNames, ['Model', 'Color']);
  assert.equal(colorSpec.matrix?.cells.length, 4);
  const phCell = colorSpec.matrix!.cells.find((c) => c.tier1 === 'Q7' && c.tier2 === 'Orange')!;
  assert.equal(phCell.placeholder, true);

  // 2. Create link, verify usage & draftUsage counts include matrix references
  const created = await service.links.create({ mains: ['q7-b', 'q9-b', 'q9-o'], targetShopId: 'sim-ph', autoAssemble: true }, 'sim-ph');
  assert.equal(created.grid.rows.length, 4);
  assert.equal(service.links.usage('q7-b'), 1);
  assert.equal(service.links.draftUsage('q7-b'), 1);

  // 3. Remove q7-b via edit(): matrix cleanly degrades instead of crashing on dangling imageMain/main
  const afterRemove = await service.links.edit(created.id, { revision: created.revision, spec: { mains: ['q9-b', 'q9-o'] } }, 'sim-ph');
  assert.equal(afterRemove.spec.matrix, undefined);
  assert.equal(afterRemove.grid.rows.length, 2);
  assert.equal(service.links.usage('q7-b'), 0);
  assert.equal(service.links.draftUsage('q7-b'), 0);

  // 4. Re-add q7-b + toggle placeholder on a row via row()
  const afterReadd = await service.links.edit(created.id, { revision: afterRemove.revision, spec: { mains: ['q7-b', 'q9-b', 'q9-o'], matrix: colorSpec.matrix } }, 'sim-ph');
  assert.equal(afterReadd.grid.rows.length, 4);
  const target = afterReadd.grid.rows.find((r) => r.sku === 'Q9-Orange')!;
  const toggled = service.links.row(created.id, { revision: afterReadd.revision, action: 'edit', key: target.key, fields: { placeholder: true, stock: 0 } }, 'sim-ph');
  const toggledRow = toggled.grid.rows.find((r) => r.key === target.key)!;
  assert.equal(toggledRow.placeholder, true);
  assert.equal(toggledRow.stock, 0);
  assert.equal(toggled.grid.issues.some((i) => i.code === 'stock'), false);
});

async function phase4Service(t: import('node:test').TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'commerce-phase4-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = process.env;
  process.env = { ...env, COCKPIT_OFFLINE: 'true', COCKPIT_COMMERCE_DIR: dir };
  delete process.env.COCKPIT_COMMERCE_SHOP_ID;
  t.after(() => { process.env = env; });
  const service = new Commerce(undefined as unknown as Shops);
  t.after(() => service.onModuleDestroy());
  return service;
}

test('partially listed drafts block single and batch publishing before product/add_item', async (t) => {
  const service = await phase4Service(t);
  const host = prod({ code: 'solar-wifi', merchantCode: 'YZ3CVTS02-WIFI', name: '三画面太阳能 WiFi' });
  const card = prod({ code: 'card32', name: '32GB 内存卡', optionName: '32GB', role: '配件', category: '配件' });
  service.catalog.putProduct(host);
  service.catalog.putProduct(card);
  saveShopInventory(service.db, service.shop, 'FortCamHub', [{
    id: 53819757435, title: 'Solar Outdoor CCTV Camera 4G SIM or WiFi', category: '101100',
    images: [], urls: [], sku: '', weight: 2.5, price: 2399, hasModel: true,
    models: [{ id: 406650546881, name: 'WiFi Solar CCTV-NEW,No Card', sku: 'WIFI-3Lens-CCTV+No Card', price: 2399, stock: 1 }],
  }]);
  const calls = t.mock.method(SimulatedCommerce.prototype, 'post');
  const enqueue = t.mock.method(service.queue, 'enqueue');
  const draft = await service.links.create({ mains: [host.code], accessories: [card.code] });
  assert.equal(draft.shopMatch?.listingAction, 'append_models');
  const issue = draft.issues.find(value => value.key === 'existingLinkAppend');
  assert.ok(issue);
  assert.notEqual(issue.blocking, false);
  assert.match(issue.message, /#53819757435（1 个规格已在售，1 个待补），当前仅支持新建链接，已阻止重复建品/);
  await assert.rejects(service.links.publish(draft.id, { revision: draft.revision, confirmed: true }, 'op'), /已阻止重复建品/);
  const batch = await service.links.batch({ ids: [draft.id], confirmed: true }, 'op');
  assert.deepEqual(batch.published, []);
  assert.equal(batch.skipped[0]?.id, draft.id);
  assert.equal(enqueue.mock.callCount(), 0);
  assert.equal(calls.mock.calls.filter(call => call.arguments[0] === 'product/add_item').length, 0);
});

test('shop SKU defaults apply to existing drafts and null clears a draft override', async (t) => {
  const service = await phase4Service(t);
  const host = prod({ code: 'q20', merchantCode: 'MERCHANT-Q20', name: 'Q20 网络摄像头 1080P' });
  const card = prod({ code: 'card32', name: '32GB 内存卡', optionName: '32GB', role: '配件', category: '配件' });
  service.catalog.putProduct(host);
  service.catalog.putProduct(card);
  const settings = service.settings;
  const config = settings.read();
  assert.deepEqual(config.skuConfig, { mode: 'generic' });
  const draft = await service.links.create({ mains: [host.code], accessories: [card.code] });
  const baseline = priceGrid([host, card], { mains: [host.code], accessories: [card.code] });
  assert.deepEqual(draft.grid.rows.map(row => row.sku), baseline.rows.map(row => row.sku));
  assert.throws(() => settings.setShopScope({ revision: config.revision, skuConfig: { mode: 'custom', parts: [] } }), /自定义货号字段/);
  const skuConfig = { mode: 'custom', separator: '_', parts: ['model', 'version', 'capacity'] };
  settings.setShopScope({ revision: config.revision, skuConfig });
  assert.deepEqual(settings.read().skuConfig, skuConfig);
  assert.deepEqual(service.settingsFor('sim-ph-2').read().skuConfig, { mode: 'generic' });
  const inherited = service.links.detail(draft.id);
  assert.deepEqual(inherited.grid.rows.map(row => row.sku), ['Q20_1080P', 'Q20_1080P_32GB']);
  const overridden = await service.links.edit(draft.id, { revision: inherited.revision, spec: { skuConfig: { mode: 'generic' } } });
  assert.notDeepEqual(overridden.grid.rows.map(row => row.sku), inherited.grid.rows.map(row => row.sku));
  const reset = await service.links.edit(draft.id, { revision: overridden.revision, spec: { skuConfig: null } });
  assert.equal(reset.spec.skuConfig, undefined);
  assert.deepEqual(reset.grid.rows.map(row => row.sku), inherited.grid.rows.map(row => row.sku));
});

test('catalog dimensions are editable, visible, and clear independently of other logistics', async (t) => {
  const service = await phase4Service(t);
  const host = prod({ code: 'q20', name: 'Q20', scanNotes: ['尺寸待补', '重量待补'], logisticsReference: { 重量: '350g' } });
  service.catalog.putProduct(host);
  const old = service.catalog.detail(host.code);
  for (const dimensions of [42, 'a'.repeat(81), '1\n2']) {
    assert.throws(() => service.catalog.edit(host.code, { version: old.version, fields: { dimensions } }), /请填写有效的尺寸/);
  }
  const changed = service.catalog.edit(host.code, { version: old.version, fields: { dimensions: ' 15 × 12 × 8 cm ' } });
  assert.equal(changed.dimensions, '15 × 12 × 8 cm');
  assert.equal(service.catalog.list().find(row => row.id === host.code)?.dimensions, changed.dimensions);
  assert.deepEqual(changed.logisticsReference, { 重量: '350g', 外盒尺寸: changed.dimensions });
  assert.deepEqual(changed.scanNotes, ['重量待补']);
  const cleared = service.catalog.edit(host.code, { version: changed.version, fields: { dimensions: '' } });
  assert.equal(cleared.dimensions, '');
  assert.deepEqual(cleared.logisticsReference, { 重量: '350g' });
  assert.ok(service.catalog.product(host.code).edited.includes('dimensions'));
});

test('shop detail suggestions follow business lines without persisting the derived field', async (t) => {
  const service = await phase4Service(t);
  const settings = service.settings;
  const security = ['安装方式', '夜视效果', '手机远程查看', '双向对讲', '清晰度对比', '规格怎么选'];
  const home = ['产品尺寸', '承重实测', '使用场景', '安装方式', '材质细节', '容量对比', '规格怎么选'];
  const initial = settings.read();
  assert.deepEqual(initial.detailSuggestions, security);
  const storage = settings.setShopScope({ revision: initial.revision, businessLines: ['厨房收纳'] });
  assert.deepEqual(storage.detailSuggestions, home);
  const mixed = settings.setShopScope({ revision: storage.revision, businessLines: ['厨房收纳', '安防3C'] });
  assert.deepEqual(mixed.detailSuggestions, [...new Set([...home, ...security])]);
  const securityOnly = settings.setShopScope({ revision: mixed.revision, businessLines: ['3C'] });
  assert.deepEqual(securityOnly.detailSuggestions, security);
  assert.equal(service.db.get<{ detailSuggestions?: string[] }>('phase-config', service.shop)?.detailSuggestions, undefined);
});
