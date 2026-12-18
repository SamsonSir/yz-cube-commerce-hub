import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Product } from '../src/cockpit-commerce-types';
import { Commerce } from '../src/cockpit-commerce';
import type { Shops } from '../src/shops';
import { autoAssembleSpec, priceGrid } from '../src/cockpit-phase-price';
import { preflight, variation } from '../src/cockpit-publish-matrix';
import { matchCatalogToShop, matchLinkToShop, saveShopInventory } from '../src/cockpit-shop-catalog';
import { allowsCommerceRoute } from '../src/cockpit-members';
import { CommerceStore } from '../src/cockpit-catalog-store';

function prod(overrides: Partial<Product> & Pick<Product, 'code' | 'name'>): Product {
  return {
    code: overrides.code,
    merchantCode: overrides.merchantCode ?? '',
    family: overrides.family ?? '',
    name: overrides.name,
    optionName: overrides.optionName,
    category: overrides.category ?? '户外监控',
    role: overrides.role ?? '主商品',
    cost: overrides.cost !== undefined ? overrides.cost : 100,
    packFee: overrides.packFee !== undefined ? overrides.packFee : 4,
    weight: overrides.weight !== undefined ? overrides.weight : 0.5,
    price: overrides.price !== undefined ? overrides.price : 1299,
    storePrices: overrides.storePrices,
    params: overrides.params ?? { resolution: '1080P' },
    paramStatus: overrides.paramStatus ?? 'confirmed',
    points: overrides.points ?? [],
    tags: overrides.tags ?? [],
    assets: overrides.assets ?? [],
    edited: overrides.edited ?? [],
    archived: overrides.archived ?? false,
    dimensions: overrides.dimensions ?? '',
    packing: overrides.packing ?? [],
    removed: overrides.removed ?? [],
  };
}

test('Phase 2: standalone accessory publishing passes autoAssemble, priceGrid, preflight, variation, and shop matching without false-matching camera bundles', async () => {
  const white = [{ source: 'phase-generated', path: 'sd.jpg', hash: 'h-sd', group: '白底图' as const }];
  const c16 = prod({ code: 'card-16', merchantCode: 'CARD-16GB', name: '16GB 内存卡', optionName: '16GB', role: '配件', category: '内存卡', cost: 14.29, packFee: 3, weight: 0.01, price: 399, assets: white });
  const c32 = prod({ code: 'card-32', merchantCode: 'CARD-32GB', name: '32GB 内存卡', optionName: '32GB', role: '配件', category: '内存卡', cost: 19.63, packFee: 3, weight: 0.01, price: 529, assets: white });
  const c64 = prod({ code: 'card-64', merchantCode: 'CARD-64GB', name: '64GB 内存卡', optionName: '64GB', role: '配件', category: '内存卡', cost: 27.91, packFee: 3, weight: 0.01, price: 649, assets: white });
  const c128 = prod({ code: 'card-128', merchantCode: 'CARD-128GB', name: '128GB 内存卡', optionName: '128GB', role: '配件', category: '内存卡', cost: 39.5, packFee: 3, weight: 0.01, price: 999, assets: white });
  const host = prod({ code: 'cam-1', name: 'SC28 4G', optionName: '4G', family: 'SC28', cost: 140, packFee: 5, weight: 0.8, price: 1799, assets: white });
  const all = [c16, c32, c64, c128, host];

  // Auto-assemble starting from a single card gathers all 4 cards sorted by capacity
  const spec = autoAssembleSpec(['card-64'], all, []);
  assert.deepEqual(spec.mains, ['card-16', 'card-32', 'card-64', 'card-128']);
  assert.deepEqual(spec.tierNames, ['Capacity']);

  const grid = priceGrid(all, spec);
  assert.equal(grid.issues.length, 0);
  assert.equal(grid.rows.length, 4);
  assert.equal(grid.tiers[0].name, 'Capacity');
  assert.deepEqual(grid.tiers[0].options.map((o) => o.name), ['16GB', '32GB', '64GB', '128GB']);

  const validRows = preflight(
    {
      shop: '1936610132',
      category: '内存卡',
      name: 'FortCamHub Micro SD Memory Card High Speed Class10 16GB 32GB 64GB 128GB',
      description: 'High speed micro SD memory card suitable for CCTV cameras and dashcams with reliable continuous loop recording.',
      categoryId: 100281,
      attributes: [],
      discount: null,
      vouchers: [],
      tierNames: ['Capacity'],
      rows: grid.rows,
    },
    { count: 50, titleMin: 20, titleMax: 120, descMin: 20, descMax: 3000, optionMax: 20, ratio: 5, required: [] },
  );
  assert.equal(validRows.length, 4);
  const v = variation(validRows, 90001, { 'h-sd': 'img-sd' }, ['Capacity']);
  assert.equal(v.standardise_tier_variation.length, 1);
  assert.equal(v.model.length, 4);

  // Rejects mixing main product and accessory in mains
  assert.throws(() => priceGrid(all, { mains: ['cam-1', 'card-16'] }), /混选主商品和配件/);
  // Rejects attaching secondary accessories onto standalone accessory mains
  assert.throws(() => priceGrid(all, { mains: ['card-16'], accessories: ['card-32'] }), /不需要再搭售其他配件/);

  // Shop matching: matches standalone SD card item, does NOT false-match camera listing bundling SD cards
  const db = new CommerceStore(':memory:');
  try {
    const snap = saveShopInventory(db, 'shop-home', 'Home Monitor_PH', [
      {
        id: 24720082337,
        title: 'Micro Card 100% Original SD Memory Card Class10 UHS-1 Flash Memory Card 32GB 64GB',
        category: '100281',
        images: [],
        urls: [],
        sku: '',
        weight: 0.5,
        price: 399,
        hasModel: true,
        models: [
          { id: 1, name: '16GB SD Card', sku: '16GB SD Card', price: 399, stock: 100 },
          { id: 2, name: '32GB SD Card', sku: '32GB SD Card', price: 529, stock: 100 },
          { id: 3, name: '64GB SD Card', sku: '64GB SD Card', price: 649, stock: 100 },
          { id: 4, name: '128GB SD Card', sku: '128GB SD Card', price: 999, stock: 100 },
        ],
      },
      {
        id: 23989595587,
        title: '12MP 4G Outdoor Solar CCTV Camera Wireless Waterproof Night Vision',
        category: '101100',
        images: [],
        urls: [],
        sku: '',
        weight: 3,
        price: 1799,
        hasModel: true,
        models: [
          { id: 10, name: '4G-Dual Lens,CCTV+64G Card', sku: '4G-Dual Lens+64GB', price: 2499, stock: 5000 },
          { id: 11, name: '4G-Dual Lens,CCTV+128G Card', sku: '4G-Dual Lens+128GB', price: 2799, stock: 5000 },
        ],
      },
    ]);
    const matches = matchCatalogToShop(all, snap, db, 'shop-home', 'Home Monitor_PH');
    assert.equal(matches['card-64'].status, 'on_sale');
    assert.deepEqual(matches['card-64'].matchedItems.map((m) => m.itemId), [24720082337]);
    const linkMatch = matchLinkToShop(grid.rows, all, snap, db, 'shop-home', 'Home Monitor_PH');
    assert.equal(linkMatch.listingAction, 'already_listed');
    assert.equal(linkMatch.matchedItemId, 24720082337);
    assert.equal(linkMatch.onSaleModelCount, 4);
  } finally {
    db.close();
  }
});

test('Phase 2: cross-family multi-host combos disambiguate colliding optionNames and blueprints reuse cleanly across shops', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'yz-p2-blueprints-'));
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
  const img = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 60, g: 90, b: 140 } } }).jpeg().toBuffer();
  const h = await service.saveImage(img);
  const w = [{ source: 'phase-generated', path: 'w.jpg', hash: h, group: '白底图' as const }];

  const s1_4g = prod({ code: 'solar-1-4g', merchantCode: 'YZ3CTY034g', family: '单摄太阳能', name: '单摄太阳能 4G', optionName: '4G', cost: 132.5, packFee: 5, weight: 1.5, price: 1799, assets: w });
  const s1_wi = prod({ code: 'solar-1-wi', merchantCode: 'YZ3CTY03WI', family: '单摄太阳能', name: '单摄太阳能 WiFi', optionName: 'WiFi', cost: 126, packFee: 5, weight: 1.5, price: 1899, assets: w });
  const s3_4g = prod({ code: 'solar-3-4g', merchantCode: 'YZ3CVTS02-4G', family: '三画面太阳能', name: '三画面太阳能 4G', optionName: '4G', cost: 158, packFee: 5, weight: 2.0, price: 2359, assets: w });
  const s3_wi = prod({ code: 'solar-3-wi', merchantCode: 'YZ3CVTS02-WIFI', family: '三画面太阳能', name: '三画面太阳能 WiFi', optionName: 'WiFi', cost: 161, packFee: 5, weight: 2.0, price: 2399, assets: w });
  const card32 = prod({ code: 'card-32', merchantCode: 'CARD-32GB', name: '32GB 内存卡', optionName: '32GB', role: '配件', category: '内存卡', cost: 20, packFee: 3, weight: 0.01, price: 529, assets: w });
  for (const p of [s1_4g, s1_wi, s3_4g, s3_wi, card32]) service.catalog.putProduct(p);

  // Cross-family combination where both families share optionName='4G' and 'WiFi' -> ZERO duplicate option issues!
  const crossGrid = priceGrid([s1_4g, s1_wi, s3_4g, s3_wi, card32], {
    mains: ['solar-1-4g', 'solar-1-wi', 'solar-3-4g', 'solar-3-wi'],
    accessories: ['card-32'],
  });
  assert.equal(crossGrid.issues.some((i) => i.code === 'option'), false);
  assert.equal(crossGrid.rows.length, 8);
  assert.deepEqual(
    crossGrid.tiers[0].options.map((o) => o.name),
    ['单摄太阳能 4G', '单摄太阳能 WiFi', '三画面太阳能 4G', '三画面太阳能 WiFi'],
  );

  // Create reusable cross-family blueprint AND a second blueprint reusing solar-1-4g (one atomic product in multiple blueprints!)
  const bpCombo = service.blueprints.create(
    {
      name: '太阳能单摄+三画面组合',
      mains: ['solar-1-4g', 'solar-1-wi', 'solar-3-4g', 'solar-3-wi'],
      accessories: ['card-32'],
    },
    'sim-ph',
  );
  assert.equal(bpCombo.isCrossFamily, true);
  assert.equal(bpCombo.families.length, 2);
  assert.equal(bpCombo.summary.specCount, 8);
  assert.equal(bpCombo.readiness, 'ready');

  const bpSolo = service.blueprints.create({ mains: ['solar-1-4g', 'solar-1-wi'] }, 'sim-ph');
  assert.equal(bpSolo.isCrossFamily, false);

  // Apply the SAME blueprint independently to two different shops
  const draftA = await service.blueprints.prepare(bpCombo.id, 'sim-ph');
  const draftB = await service.blueprints.prepare(bpCombo.id, 'sim-ph-2');
  assert.notEqual(draftA.id, draftB.id);
  assert.equal(draftA.targetShopId, 'sim-ph');
  assert.equal(draftB.targetShopId, 'sim-ph-2');
  assert.equal(draftA.grid.rows.length, 8);
  assert.equal(draftB.grid.rows.length, 8);

  // Save another blueprint directly from an existing draft link
  const bpFromLink = service.blueprints.create({ fromLinkId: draftA.id, name: '从草稿沉淀' }, 'sim-ph');
  assert.equal(bpFromLink.source, 'from_link');
  assert.equal(bpFromLink.summary.specCount, 8);

  // Delete blueprint does not delete drafts
  service.blueprints.remove(bpFromLink.id);
  assert.equal(service.links.detail(draftA.id, 'sim-ph').grid.rows.length, 8);

  // Catalog candidates include ready standalone accessory (card-32) alongside ready mains
  const cands = service.links.catalogCandidates({}, 'sim-ph');
  assert.ok(cands.some((c) => c.kind === 'accessory' && c.mains.includes('card-32')));
});

test('Phase 2: ShopTemplates parses mature shop live listings, flags catalog gaps & target-shop diff, and clones drafts + blueprints', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'yz-p2-templates-'));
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
  const img = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 20, g: 120, b: 100 } } }).jpeg().toBuffer();
  const h = await service.saveImage(img);
  const w = [{ source: 'phase-generated', path: 'w.jpg', hash: h, group: '白底图' as const }];

  // Catalog products
  const lc80 = prod({ code: 'p-lc80', family: '智能手表LC80+LC88', name: '智能手表LC80游泳', optionName: 'LC80', category: '智能手表', cost: 65, packFee: 4, weight: 0.06, price: 799, assets: w });
  const lc88 = prod({ code: 'p-lc88', family: '智能手表LC80+LC88', name: '智能手表LC88生活', optionName: 'LC88', category: '智能手表', cost: 55, packFee: 4, weight: 0.06, price: 599, assets: w });
  const q8 = prod({ code: 'p-q8', family: '网络摄像头', name: 'Q8 网络摄像头 1080P', optionName: '1080P', category: '网络摄像头', cost: 17, packFee: 3, weight: 0.35, price: 359, assets: w });
  const q20_1080 = prod({ code: 'p-q20-1080', family: '网络摄像头', name: 'Q20 网络摄像头 1080P', optionName: '1080P', category: '网络摄像头', cost: 17, packFee: 3, weight: 0.35, price: 359, assets: w });
  const q20_2k = prod({ code: 'p-q20-2k', family: '网络摄像头', name: 'Q20 网络摄像头 2K', optionName: '2K', category: '网络摄像头', cost: 31.5, packFee: 3, weight: 0.35, price: 659, assets: w });
  const s1_4g = prod({ code: 'p-s1-4g', merchantCode: 'YZ3CTY034g', family: '单摄太阳能', name: '单摄太阳能 4G', optionName: '4G', cost: 132.5, packFee: 5, weight: 1.5, price: 1799, assets: w });
  const s2_4g = prod({ code: 'p-s2-4g', merchantCode: 'YZ3CTJ364g', family: '双摄太阳能', name: '双摄太阳能 4G', optionName: '4G', cost: 156, packFee: 5, weight: 1.8, price: 2329, assets: [] }); // No source artwork.
  const card32 = prod({ code: 'p-c32', merchantCode: 'CARD-32GB', name: '32GB 内存卡', optionName: '32GB', role: '配件', category: '内存卡', cost: 20, packFee: 3, weight: 0.01, price: 529, assets: w });
  for (const p of [lc80, lc88, q8, q20_1080, q20_2k, s1_4g, s2_4g, card32]) service.catalog.putProduct(p);

  // Reference mature shop (sim-ph-2 = Home Monitor_PH) with 6 realistic items including 1 non-sales service item
  saveShopInventory(service.db, 'sim-ph-2', 'Home Monitor_PH', [
    {
      id: 56411909170,
      title: '1.83" HD Smart Watch Bluetooth Calls IP68 Swim Ready',
      category: '100270',
      images: [],
      urls: [],
      sku: '',
      weight: 2,
      price: 599,
      hasModel: true,
      models: [
        { id: 1, name: 'IP68 Swim Ready', sku: 'LC80-Black Swim Ready', price: 799, stock: 100 },
        { id: 2, name: 'IP66 Daily Use', sku: 'LC88-Black Daily Use', price: 599, stock: 100 },
      ],
    },
    {
      id: 55417568054,
      title: 'USB 4K Ultra HD Webcam Built-in Mic For PC Laptop',
      category: '101988',
      images: [],
      urls: [],
      sku: '',
      weight: 2,
      price: 359,
      hasModel: true,
      models: [
        { id: 11, name: 'W01,1080P', sku: 'Q8-1080P', price: 359, stock: 87 },
        { id: 12, name: 'W01,2K', sku: 'Q8-2K', price: 1599, stock: 0 },
        { id: 13, name: 'W02-Upgrade,1080P', sku: 'Q20-1080P', price: 359, stock: 51 },
        { id: 14, name: 'W02-Upgrade,2K', sku: 'Q20-2K', price: 659, stock: 96 },
      ],
    },
    {
      id: 23989595587,
      title: '12MP 4G Outdoor Solar CCTV Wireless Waterproof Night Vision',
      category: '101100',
      images: [],
      urls: [],
      sku: '',
      weight: 3,
      price: 1799,
      hasModel: true,
      models: [
        { id: 21, name: '4G-Single Lens,CCTV+No Card', sku: '4G-Single Lens+No Card', price: 1799, stock: 5000 },
        { id: 22, name: '4G-Single Lens,CCTV+32G Card', sku: '4G-Single Lens+32GB', price: 2199, stock: 5000 },
        { id: 23, name: '4G-Dual Lens,CCTV+No Card', sku: '4G-Dual Lens+No Card', price: 2329, stock: 5000 },
        { id: 24, name: '4G-Dual Lens,CCTV+32G Card', sku: '4G-Dual Lens+32GB', price: 2699, stock: 5000 },
      ],
    },
    {
      id: 57671796676,
      title: 'Rechargeable Dual Mist Humidifier 1L Tank Digital Display',
      category: '101129',
      images: [],
      urls: [],
      sku: '',
      weight: 3,
      price: 899,
      hasModel: true,
      models: [
        { id: 31, name: 'Beige', sku: 'Humidifier-Beige', price: 899, stock: 0 },
        { id: 32, name: 'White', sku: 'Humidifier-White', price: 899, stock: 492 },
      ],
    },
    {
      id: 47266761059,
      title: '2-in-1 Mini Fan Handheld Portable Desktop Phone Holder',
      category: '100277',
      images: [],
      urls: [],
      sku: '',
      weight: 2,
      price: 299,
      hasModel: true,
      models: [{ id: 41, name: 'Random Color', sku: 'Random Color Fan', price: 299, stock: 472 }],
    },
    {
      id: 29777560109,
      title: '(After Sales & Non-Sales) Return and exchange service',
      category: '100666',
      images: [],
      urls: [],
      sku: '',
      weight: 2,
      price: 100,
      hasModel: false,
      models: [],
    },
  ]);

  // Target shop (sim-ph = FortCamHub) already sells Humidifier (via SKU overlap even though missing from catalog!)
  saveShopInventory(service.db, 'sim-ph', 'FortCamHub', [
    {
      id: 42387080820,
      title: 'fortcamhub 1L Large Tank Humidifier Digital Display',
      category: '101129',
      images: [],
      urls: [],
      sku: '',
      weight: 3,
      price: 899,
      hasModel: true,
      models: [{ id: 901, name: 'White', sku: 'Humidifier-White', price: 899, stock: 500 }],
    },
  ]);

  const report = service.templates.report('sim-ph');
  assert.equal(report.sourceShopId, 'sim-ph-2');
  assert.equal(report.summary.totalSalesItems, 5);
  assert.equal(report.summary.nonSalesCount, 1);

  const watchTpl = report.items.find((i) => i.sourceItemId === 56411909170)!;
  assert.equal(watchTpl.catalogReadiness, 'ready');
  assert.equal(watchTpl.targetStatus, 'missing_in_target');
  assert.equal(watchTpl.canReuse, true);

  const webcamTpl = report.items.find((i) => i.sourceItemId === 55417568054)!;
  assert.equal(webcamTpl.catalogReadiness, 'ready'); // Q8-2K is stock=0 placeholder, so all in-stock models are covered!
  assert.equal(webcamTpl.structure.tierCount, 2);
  assert.equal(webcamTpl.structure.placeholderModels, 1);

  const solarTpl = report.items.find((i) => i.sourceItemId === 23989595587)!;
  assert.equal(solarTpl.catalogReadiness, 'partial'); // s2_4g is missing white image
  assert.equal(solarTpl.canReuse, true);
  assert.ok(solarTpl.matchedProducts.find((m) => m.id === 'p-s2-4g')!.gaps.includes('缺商品图'));

  const humTpl = report.items.find((i) => i.sourceItemId === 57671796676)!;
  assert.equal(humTpl.catalogReadiness, 'missing_catalog');
  assert.equal(humTpl.targetStatus, 'already_listed'); // Detected via live SKU overlap!
  assert.equal(humTpl.targetItemId, 42387080820);

  const fanTpl = report.items.find((i) => i.sourceItemId === 47266761059)!;
  assert.equal(fanTpl.catalogReadiness, 'missing_catalog');
  assert.equal(fanTpl.targetStatus, 'missing_in_target');
  assert.ok(report.catalogGaps.some((g) => g.sourceItemId === 47266761059 && g.kind === 'missing_catalog'));

  // One-click reuse Solar 3-in-1 (attaches 32GB card from catalog + disambiguates 4G option names + saves blueprint!)
  const cloned = await service.templates.createFromTemplate(
    { sourceShopId: 'sim-ph-2', sourceItemId: 23989595587, saveAsBlueprint: true },
    'sim-ph',
  );
  assert.equal(cloned.link.targetShopId, 'sim-ph');
  assert.equal(cloned.link.grid.rows.length, 4); // 2 solar hosts x (No Card + 32GB)
  assert.equal(cloned.link.grid.issues.some((i) => i.code === 'option'), false);
  assert.equal(cloned.blueprint?.source, 'from_shop_template');
  assert.equal(cloned.blueprint?.sourceItemId, 23989595587);

  // Subsequent report shows Solar item is now in_draft on target shop
  const reportAfter = service.templates.report('sim-ph');
  const solarAfter = reportAfter.items.find((i) => i.sourceItemId === 23989595587)!;
  assert.equal(solarAfter.targetStatus, 'in_draft');
  assert.equal(solarAfter.draftId, cloned.link.id);
});

test('Phase 2: all new blueprint & template routes pass live operator RBAC without touching cockpit-members.js', () => {
  assert.equal(allowsCommerceRoute('operator', 'GET', '/api/v1/cockpit/commerce/links/blueprints'), true);
  assert.equal(allowsCommerceRoute('operator', 'PATCH', '/api/v1/cockpit/commerce/links/blueprints'), true);
  assert.equal(allowsCommerceRoute('operator', 'DELETE', '/api/v1/cockpit/commerce/links/blueprints'), true);
  assert.equal(allowsCommerceRoute('operator', 'GET', '/api/v1/cockpit/commerce/links/templates'), true);
  assert.equal(allowsCommerceRoute('operator', 'GET', '/api/v1/cockpit/commerce/links/candidates'), true);
  assert.equal(allowsCommerceRoute('operator', 'POST', '/api/v1/cockpit/commerce/links'), true);
});
