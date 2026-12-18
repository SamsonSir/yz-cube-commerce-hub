import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { heroBackground, styles, subjectPixels } from '../src/cockpit-template';
import { fallbackHeroCopy, heroCopyFacts } from '../src/cockpit-hero-copy';
import {
  applyContent,
  buildEnglishDescription,
  emptyContent,
  prepareHostContent,
  reviewContent,
  type ContentContext,
} from '../src/cockpit-phase-content';
import { defaultPricing, englishOptionLabel, priceGrid } from '../src/cockpit-phase-price';
import { formatVariantSku } from '../src/cockpit-shop-catalog';
import { productUnfoldedDimensions, resolvePackageDimensions } from '../src/cockpit-catalog-parameters';
import { simulationAi } from '../src/cockpit-phase-ai';
import type { Product } from '../src/cockpit-commerce-types';

function makeProduct(overrides: Partial<Product>): Product {
  return {
    code: 'P1',
    name: 'Test Product',
    category: '石英表',
    role: '主商品',
    family: '',
    cost: null,
    price: null,
    weight: null,
    dimensions: '',
    tags: [],
    points: [],
    params: {},
    packing: [],
    assets: [],
    removed: [],
    edited: [],
    paramStatus: 'confirmed',
    ...overrides,
  };
}

test('v3 light theme stays bright in auto mode while dark theme uses dark stage', async () => {
  const darkObj = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#ffffff' } })
    .composite([
      { input: await sharp({ create: { width: 80, height: 140, channels: 3, background: '#222222' } }).png().toBuffer(), left: 60, top: 30 },
    ])
    .png()
    .toBuffer();
  const subj = await subjectPixels(darkObj);
  assert.equal(heroBackground(styles[0], 'auto', subj).dark, false);
  assert.equal(heroBackground(styles[1], 'auto', subj).dark, true);
  assert.equal(heroBackground(styles[1], 'auto', subj).halo, true);
});

test('non-CCTV and storage products never fall back to literal PRODUCT in hero copy or layout covers', async () => {
  const watch = makeProduct({
    code: 'pending-watch',
    name: '石英表',
    category: '石英表',
    params: {
      displayType: 'Analog',
      caseShape: 'Oval',
      caseColor: 'Gold-tone',
      dialColor: 'White',
      embellishments: 'Clear stones on the bezel and bracelet',
    },
  });
  const watchCopy = fallbackHeroCopy(heroCopyFacts(watch));
  assert.notEqual(watchCopy.headline, 'PRODUCT');
  assert.equal(watchCopy.name, 'Quartz Watch');

  const lock = makeProduct({
    code: 'pending-lock',
    name: '智能门锁T21',
    category: '智能门锁',
    params: { unlock: 'Fingerprint + Tuya APP', port: 'Type-C' },
  });
  const lockCopy = fallbackHeroCopy(heroCopyFacts(lock));
  assert.notEqual(lockCopy.headline, 'PRODUCT');
  assert.equal(lockCopy.name, 'Smart Door Lock');

  const rack = makeProduct({
    code: 'Y4ST0090305BK',
    merchantCode: 'Y4ST0090305BK',
    name: '水桶架',
    category: '水桶架',
    businessLine: '收纳家居',
    params: { material: 'Thickened Carbon Steel' },
  });
  const rackCopy = fallbackHeroCopy(heroCopyFacts(rack));
  assert.notEqual(rackCopy.headline, 'PRODUCT');
  assert.equal(rackCopy.name, 'Water Gallon Rack');
});

test('hero.fromDetail promotes detail image to cover with 0 AI cost, deduplicates images, and survives copy.set', async () => {
  const whiteBytes = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#ffffff' } })
    .composite([{ input: await sharp({ create: { width: 120, height: 220, channels: 3, background: '#c9a45c' } }).png().toBuffer(), left: 140, top: 90 }])
    .jpeg()
    .toBuffer();
  const watch = makeProduct({
    code: 'pending-watch',
    name: '石英表',
    category: '石英表',
    assets: [{ source: 'test', hash: 'w1', group: '白底图', path: 'white.jpg' }],
  });
  const ctx: ContentContext = {
    hosts: [watch],
    style: { theme: 'v3', layout: 'list' },
    learned: {},
    image: async () => whiteBytes,
    raw: async () => whiteBytes,
    saveImage: async () => 'saved-img',
    ai: simulationAi,
    plannerReady: false,
  };
  let content = emptyContent();
  content.title = 'FortCamHub Analog Quartz Watch Gold-Tone Oval Case White Dial';
  content.details = [
    { id: 'd1', image: 'detail-img-1', purpose: '核心卖点', enabled: true, warning: '' },
    { id: 'd2', image: 'detail-img-2', purpose: '使用场景', enabled: true, warning: '' },
  ];
  content = await applyContent(content, 'hero.fromDetail', { id: 'd1' }, ctx);
  const r1 = reviewContent(content, ctx);
  assert.equal(r1.hero?.method, 'detail');
  assert.equal(r1.hero?.image, 'detail-img-1');
  assert.deepEqual(r1.images, ['detail-img-1', 'detail-img-2']);

  // Editing point/tags must NOT invalidate a detail-promoted cover.
  content = await applyContent(content, 'copy.set', { point: 'Elegant Oval Dial', tags: ['Quartz'] }, ctx);
  const r2 = reviewContent(content, ctx);
  assert.equal(r2.hero?.image, 'detail-img-1');
  assert.equal(r2.issues.some((i) => i.key === 'hero'), false);
});

test('buildEnglishDescription handles Quartz Watch English params + packing and Storage highlights without CCTV boilerplate', () => {
  const watch = makeProduct({
    code: 'pending-watch',
    name: '石英表+表盒+调表器',
    category: '石英表',
    params: {
      displayType: 'Analog',
      caseShape: 'Oval',
      caseColor: 'Gold-tone',
      bandColor: 'Gold-tone',
      dialColor: 'White',
      embellishments: 'Clear stones on the bezel and bracelet',
    },
    packing: ['石英表', '表盒', '调表器'],
  });
  const desc = buildEnglishDescription('FortCamHub Women Fashion Quartz Watch', [watch], { heads: ['Elegant Oval Case'], tags: [] });
  assert.match(desc, /Display: Analog/);
  assert.match(desc, /Case Shape: Oval/);
  assert.match(desc, /Watch Box/);
  assert.match(desc, /Strap Adjuster Tool/);
  assert.doesNotMatch(desc, /setup or compatibility/i);
  assert.doesNotMatch(desc, /[\u3400-\u9fff]/);

  const storage = makeProduct({
    code: 'Y4ST0090305BK',
    merchantCode: 'Y4ST0090305BK',
    name: '水桶架',
    category: '水桶架',
    businessLine: '收纳家居',
    dimensions: '24×32×70cm',
    weight: 2.1,
    params: { 材质: '碳钢', 颜色: '黑色' },
    packing: ['螺丝包', '说明书'],
  });
  const storageDesc = buildEnglishDescription('HSM Water Gallon Rack Heavy Duty Organizer', [storage], undefined, 'HomeSortMart');
  assert.match(storageDesc, /Welcome to HomeSortMart/);
  assert.match(storageDesc, /Product Highlights:/);
  assert.match(storageDesc, /Carbon Steel/);
  assert.match(storageDesc, /1–3 cm measurement tolerance/);
  assert.doesNotMatch(storageDesc, /setup or compatibility/i);
  assert.doesNotMatch(storageDesc, /[\u3400-\u9fff]/);
});

test('description.generate calls AI text description with caching and zero image calls', async () => {
  let descCalls = 0;
  let imgCalls = 0;
  const cache = new Map<string, unknown>();
  const watch = makeProduct({
    code: 'pending-watch',
    name: '石英表',
    category: '石英表',
    assets: [{ source: 'test', hash: 'r1', group: '主图候选', kind: 'single', path: 'watch.jpg' }],
  });
  const ctx: ContentContext = {
    hosts: [watch],
    style: { theme: 'v3', layout: 'list' },
    heroBrand: 'FortCamHub',
    learned: {},
    image: async () => Buffer.alloc(0),
    raw: async () => Buffer.alloc(0),
    saveImage: async () => 'x',
    cachedAi: async <T>(key: string, fn: () => Promise<T>) => {
      if (cache.has(key)) return cache.get(key) as T;
      const v = await fn();
      cache.set(key, v);
      return v;
    },
    ai: {
      ...simulationAi,
      describeListing: async () => {
        descCalls++;
        return '✅ Retro Oval Quartz Watch\nClassic gold-tone finish with sparkling bezel stones.';
      },
      backgrounds: async () => {
        imgCalls++;
        return [];
      },
    },
  };
  let content = emptyContent();
  content.title = 'FortCamHub Women Fashion Diamond Quartz Watch Gold-Tone Oval Dial';
  content = await applyContent(content, 'description.generate', { force: false }, ctx);
  content = await applyContent(content, 'description.generate', { force: false }, ctx);
  assert.equal(descCalls, 1);
  assert.equal(imgCalls, 0);
  const review = reviewContent(content, ctx);
  assert.equal(review.descriptionSource, 'ai');
  assert.match(review.description, /Retro Oval Quartz Watch/);
});

test('Chinese 3C and storage option names and SKUs normalize to clean English without CJK', () => {
  const watch = makeProduct({
    code: 'pending-watch',
    name: '石英表',
    category: '石英表',
    cost: 12,
    price: 289,
    params: { caseColor: 'Gold-tone' },
    assets: [{ source: 'test', hash: 'img1', group: '主图候选', path: 'watch.jpg' }],
  });
  const lock = makeProduct({
    code: 'pending-lock',
    name: '智能门锁T21',
    category: '智能门锁',
    cost: 68,
    price: 1359,
    assets: [{ source: 'test', hash: 'img2', group: '主图候选', path: 'lock.jpg' }],
  });
  const rack = makeProduct({
    code: 'Y4ST0090305BK',
    merchantCode: 'Y4ST0090305BK',
    name: '水桶架',
    optionName: '水桶架2432-黑色',
    category: '水桶架',
    businessLine: '收纳家居',
    cost: 27.34,
    price: 575,
    assets: [{ source: 'test', hash: 'img3', group: 'SKU 规格图', path: 'rack.jpg' }],
  });

  assert.equal(englishOptionLabel(watch), 'Gold');
  assert.equal(englishOptionLabel(lock), 'T21');
  assert.equal(englishOptionLabel(rack), '2432 Black');
  assert.doesNotMatch(formatVariantSku(watch, []), /[\u3400-\u9fff]/);
  assert.doesNotMatch(formatVariantSku(lock, []), /[\u3400-\u9fff]/);
  assert.equal(formatVariantSku(rack, []), 'Y4ST0090305BK');

  const grid = priceGrid([watch], { mains: [watch.code] }, defaultPricing, []);
  assert.equal(grid.tiers[0].options[0].name, 'Gold');
  assert.equal(grid.rows[0].sku, 'Quartz-Watch');
});

test('product unfolded dimensions take priority over shipping carton box dimensions', () => {
  const desk = makeProduct({
    code: 'Y4ST0170423BW',
    merchantCode: 'Y4ST0170423BW',
    name: '折叠桌 80*50*75cm 胡桃木',
    optionName: '折叠桌80*50*75cm-胡桃木',
    category: '折叠桌',
    businessLine: '收纳家居',
    dimensions: '105×53×5cm', // carton box from Excel
    weight: 5.9,
    logisticsReference: { 外盒尺寸: '105x53x5cm', 毛重: '5.9kg' },
  });
  assert.deepEqual(productUnfoldedDimensions(desk), { package_length: 80, package_width: 50, package_height: 75 });
  const resolved = resolvePackageDimensions([desk]);
  assert.deepEqual(resolved?.dimension, { package_length: 80, package_width: 50, package_height: 75 });
  assert.equal(resolved?.label, '产品尺寸');
});

test('storage prepareHostContent prefers ready finished cover over CCTV cutout layout', async () => {
  const dummy = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#eeeeee' } }).jpeg().toBuffer();
  const rack = makeProduct({
    code: 'Y4ST0090305BK',
    merchantCode: 'Y4ST0090305BK',
    name: '水桶架',
    optionName: '水桶架2432-黑色',
    category: '水桶架',
    businessLine: '收纳家居',
    assets: [
      { source: 'test', hash: 'white-h', group: '白底图', path: 'w.jpg' },
      { source: 'test', hash: 'ready-h', group: '主图候选', kind: 'single', path: 'cover.jpg' },
    ],
  });
  const ctx: ContentContext = {
    hosts: [rack],
    style: { theme: 'v3', layout: 'list' },
    learned: {},
    image: async () => dummy,
    raw: async () => dummy,
    saveImage: async () => 'layout-img',
    ai: simulationAi,
    plannerReady: false,
  };
  const next = await prepareHostContent(emptyContent(), ctx, { refresh: true, hosts: [rack.code] });
  const review = reviewContent(next, ctx);
  assert.equal(review.hero?.method, 'ready');
  assert.equal(review.hero?.image, 'ready-h');
});
