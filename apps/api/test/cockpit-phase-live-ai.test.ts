import { styles } from '../src/cockpit-hero-style';
import {titleRules} from '../src/cockpit-phase-title';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { CommerceModels } from '../src/cockpit-phase-models';
import { LiveCommerceAi } from '../src/cockpit-phase-live-ai';
import { Commerce, CommerceController } from '../src/cockpit-commerce';
import { detailPlan, simulationAi } from '../src/cockpit-phase-ai';
import { encrypt } from '../src/crypto';
import type { Product } from '../src/cockpit-commerce-types';
import type { ModelConfig } from '../src/listing-engine';
const model = () => ({
  baseUrl: 'https://provider.invalid/v1',
  model: 'fixture',
  apiKey: randomBytes(16).toString('hex'),
});
const subject: Product = {
  name: 'USB Camera',
  code: 'EXAMPLE',
  role: '主商品',
  family: 'sample',
  category: '网络摄像头',
  tags: [],
  cost: null,
  price: null,
  weight: null,
  dimensions: '',
  params: { resolution: '1080P' },
  points: ['Wide Angle'],
  packing: [],
  assets: [],
  removed: [],
  edited: [],
};
const pixels = () =>
  sharp({ create: { width: 30, height: 60, channels: 3, background: '#de9760' } })
    .jpeg()
    .toBuffer();
test('live model configuration is admin-only, encrypted at rest, masked and scoped; the shared listing store wins', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const dir = mkdtempSync(join(tmpdir(), 'commerce-model-')),
    key = randomBytes(32);
  const settings = new CommerceModels(db, 'A', false, dir, key, async (s) => s);
  assert.equal(settings.status().configured, false);
  assert.throws(() => settings.require('planner'), /AI 未配置/);
  const planner = model(),
    image = model(),
    payload = { planner, image };
  const partial = await settings.save({ planner });
  assert.equal(partial.planner, true);
  assert.equal(partial.image, false);
  assert.equal(partial.cutout, false);
  const response = await settings.save(payload);
  assert.deepEqual(response, {
    mode: 'live',
    source: 'cockpit',
    planner: true,
    image: true,
    cutout: true,
    configured: true,
  });
  assert(!JSON.stringify(response).includes(planner.apiKey));
  assert(!db.get<string>('phase-models', 'A')!.includes(planner.apiKey));
  assert.equal(new CommerceModels(db, 'B', false, dir, key).status().configured, false);
  await settings.save({ planner: { ...planner, apiKey: '' }, image: { ...image, apiKey: '' } });
  assert.equal(settings.require('planner').apiKey, planner.apiKey);
  await assert.rejects(
    settings.save({ planner: { ...planner, baseUrl: 'https://other.invalid', apiKey: '' }, image }),
    /密钥/,
  );
  const sharedKey = randomBytes(32),
    shared = { planner: model(), image: model() };
  writeFileSync(join(dir, 'encryption.key'), sharedKey);
  writeFileSync(join(dir, 'config.enc'), encrypt(JSON.stringify(shared), sharedKey));
  assert.equal(settings.status().source, 'listing');
  assert.deepEqual(settings.require('image'), shared.image);
  await assert.rejects(settings.save(payload), /沿用/);
  writeFileSync(join(dir, 'config.enc'), 'invalid');
  assert.equal(settings.status().source, 'cockpit');
  assert.deepEqual(settings.require('image'), image);
  const other = new CommerceModels(db, 'B', false, dir, key, async (s) => s);
  assert.throws(() => other.require('image'), /AI 未配置/);
  assert.equal((await other.save({ planner })).planner, true);
  const mock = new CommerceController({ aiStatus: () => settings.status(), models: settings } as Commerce);
  const request = (role: string) => ({ cockpitScope: { role } }) as any;
  assert.throws(() => mock.aiSettings(request('operator')), /只有管理员/);
  assert.throws(() => mock.setAi(request('operator'), payload), /只有管理员/);
  assert.deepEqual(mock.aiSettings(request('admin')), settings.status());
  const offline = new CommerceModels(db, 'A', true, dir, key);
  assert.equal(offline.status().source, 'simulation');
  await assert.rejects(offline.save(payload), /离线/);
});
test('vision, grounded copy, title limits, PH leaf confidence, price candidates and optimization use the injected production transport', async () => {
  const config: ModelConfig = model();
  let ready = true;
  const models = {
    require: () => config,
    status: () => ({
      mode: 'live' as const,
      source: 'cockpit' as const,
      configured: ready,
      planner: ready,
      image: ready,
      cutout: ready,
    }),
  };
  let answer: unknown = {},
    checked = 0,
    generated = 0,
    verdict: 'pass' | 'needs_review' = 'pass';
  const requests: any[] = [];
  const plateReferences: string[][] = [];
  const bytes = await pixels();
  const cutout = await sharp(bytes)
    .extend({ top: 8, bottom: 8, left: 8, right: 8, background: 'white' })
    .jpeg()
    .toBuffer();
  const ai = new LiveCommerceAi(models, {
    complete: async (_cfg, _path, body) => {
      requests.push(JSON.parse(String(body)));
      return { choices: [{ message: { content: JSON.stringify(answer) } }] };
    },
    plan: async () => ({
      planVersion: 2,
      seoTitle: undefined,
      sellingPoints: ['Wide Angle', 'Desk View', 'USB Input'].map((text) => ({
        text,
        sourceId: 'notes',
        reason: '',
      })),
      verificationNotes: [],
      facts: [],
      slots: [],
      skipped: [],
      categoryProfile: '',
      visualIdentity: '',
      designSystem: '',
    }),
    generate: async (cfg, slot, ref, extras, context) => {
      assert.equal(cfg, config);
      assert(ref.data);
      assert(slot.prompt && context);
      if (slot.prompt.includes('plate')) plateReferences.push(extras.map(item => item.id));
      if (slot.prompt.includes('pure white')) {
        assert.doesNotMatch(slot.prompt, /SOUTH OCEAN/i);
        assert.match(slot.prompt, /printed face of a memory card/);
        assert.match(slot.prompt, /physically printed/);
      }
      generated++;
      return {
        bytes: slot.prompt.includes('pure white') ? cutout : bytes,
        mime: 'image/jpeg',
        output: { width: 800, height: 800, mime: 'image/jpeg', bytes: bytes.length },
      };
    },
    review: async () => {
      checked++;
      return { verdict, issues: verdict === 'pass' ? [] : ['镜头有差异'], checkedAt: '' };
    },
  });
  const candidates = [{ path: '6.jpg', hash: 'comparison', image: bytes }, { path: '2k.png', hash: 'device', image: cutout }];
  answer = { index: 1 };
  assert.equal(await ai.chooseSource(subject, candidates), 'device');
  const sources = requests.at(-1).messages[1].content;
  assert.deepEqual(JSON.parse(sources[0].text).candidates.map((v: { file: string }) => v.file), ['6.jpg','2k.png']);
  assert.equal(sources.filter((v: {type: string})=> v.type === 'image_url').length, 2);
  answer = { index: null };
  await assert.rejects(ai.chooseSource(subject, candidates), /源图不是产品单品图/);
  answer = { index: 4 };
  await assert.rejects(ai.chooseSource(subject, candidates), /不完整/);
  answer = { singleProduct: false, parameters: {low_light_technology: 'marketing caption'} };
  await assert.rejects(ai.parameters(subject, bytes), /源图不是产品单品图/);
  answer = { singleProduct: true, parameters: { resolution: '1080P' } };
  assert.deepEqual(await ai.parameters(subject, bytes), { product: { resolution: '1080P' }, tables: [] });
  answer = { singleProduct: true, parameters: { resolution: '1080P' }, tables: [{resolution: '4K'}] };
  const read = await ai.parameters(subject, bytes, [candidates[1]]);
  assert.equal(read.tables[0].resolution, '4K');
  assert.equal(requests.at(-1).messages[1].content.length, 3);
  answer = {singleProduct:true,parameters:{lensCount:2,antennaCount:0},tables:[{zoom:1.5}]};
  assert.deepEqual(await ai.parameters(subject,bytes,[candidates[1]]),{
    product:{lensCount:'2',antennaCount:'0'},tables:[{zoom:'1.5'}],
  });
  answer = {singleProduct:true,parameters:{lensCount:{number:2}}};
  await assert.rejects(ai.parameters(subject,bytes),/不完整/);
  const item = { source: 'browser', group: '白底图' as const, path: 'Q7/白底图/1.jpg', hash: 'q7' };
  answer = { kind: 'selling', hasOverlay:true, subject: '摄像头', specs: ['4G'], confidence: 98 };
  assert.deepEqual(await ai.classifyAsset(item, bytes, [subject]), answer);
  assert.match(requests.at(-1).messages[0].content,/dashcam and its included rear camera/);
  assert.match(requests.at(-1).messages[0].content,/FREE 4G SIM CARD alone does not show a second item/);
  answer = { kind: 'single', hasOverlay:true, specs:['4G'], subject:'摄像头', confidence:96 };
  assert.deepEqual(await ai.classifyAsset(item,bytes,[subject]),answer);
  answer = { kind: 'unknown', subject: '摄像头', specs: [], confidence: 98 };
  await assert.rejects(ai.classifyAsset(item, bytes, [subject]), /不完整/);
  assert.equal(requests.at(-1).messages[1].content[1].type, 'image_url');
  assert.equal((await ai.copy(subject, bytes)).heads.length, 3);
  answer = {
    titles: [
      'Wide Angle USB Webcam for Desktop',
      'Wide Angle Camera for Home Office',
      'USB Wide Angle Camera for Video Calls',
    ],
  };
  const hosts = ['1080P','2K','4K'].map(optionName => ({...subject, optionName}));
  const request = '以 fortcamhub 开头、写 1080P/2K/4K';
  assert.equal((await ai.titles(hosts, 'Wide Angle', request, 0, titleRules(hosts, 'fortcamhub', request))).length, 3);
  const messages = requests.at(-1).messages;
  const input = JSON.parse(messages[1].content[0].text);
  assert.equal(input.operatorRequest, request);
  assert.deepEqual(input.products.map((p: {model: string}) => p.model), ['1080P','2K','4K']);
  assert.equal(input.prefix, 'fortcamhub');
  assert.deepEqual(input.mustInclude, ['1080P/2K/4K']);
  assert.match(messages[0].content, /ALL supplied model options/);
  answer = {titles: ['one']};
  await assert.rejects(ai.titles(hosts, 'Wide Angle', request, 0, titleRules(hosts, '', request)), /不完整/);
  const leaves = [{ id: 283, path: 'Electronics > Cameras' }];
  answer = { candidates: [{ id: 283, confidence: 0.84 }] };
  assert.deepEqual(await ai.match(subject, leaves), [{ ...leaves[0], confidence: 84 }]);
  answer = { candidates: [{ id: 999, confidence: 0.99 }] };
  await assert.rejects(ai.match(subject, leaves), /不完整/);
  const price = { family: 'Cam', variant: '32G', candidates: [{ ids: ['C', '32'], label: 'Cam + 32G' }] };
  answer = { index: 0, confidence: 0.91 };
  assert.deepEqual(await ai.matchPriceRow(price), { ids: ['C', '32'], confidence: 0.91 });
  answer = { index: -1, confidence: 1 };
  await assert.rejects(ai.matchPriceRow(price), /不完整/);
  answer = {
    variable: 'title',
    summary: '曝光偏低',
    reason: '曝光数据',
    keep: '保留主图',
    titles: ['USB Camera for Desktop Calls', 'Camera with USB for Video Calls'],
  };
  const advice = await ai.analyzeOptimization({
    name: 'Camera',
    title: 'USB Camera',
    metrics: { impressions: 45 },
    variable: 'title',
    image: bytes,
  });
  assert(advice.titles.every((t) => t.changedWords.length));
  assert.equal(requests.at(-1).messages[1].content[1].type, 'image_url');
  const plan = detailPlan(subject.category, 'Wide Angle');
  answer = {
    rows: plan.map(([purpose], i) => ({
      purpose,
      scene: '清晰度展示',
      text: 'Resolution',
      basis: i ? 'Unsupported' : '1080P',
      missing: '',
    })),
  };
  const rows = await ai.outline(subject, 'Wide Angle', [subject]);
  assert.equal(rows[0].basis, '1080P');
  assert.ok(rows[1].missing);
  answer = { purpose: rows[0].purpose };
  assert.equal(
    await ai.identify(subject, { group: '详情图', source: 'demo', hash: '1', path: 'a' }, bytes, rows),
    rows[0].purpose,
  );
  answer = { scene: '从侧面拍', text: 'Side View', basis: 'USB Camera', missing: '' };
  assert.equal((await ai.describe(subject, '外观', bytes, 'Wide Angle', [subject])).scene, '从侧面拍');
  await ai.detail(bytes, styles[0], rows[0], 0);
  await assert.rejects(ai.detail(bytes, styles[0], rows[1], 0), /补齐/);
  assert.equal((await ai.backgrounds(bytes, bytes, styles[0], bytes)).length, 2);
  assert.equal(generated, 3);
  assert.equal((await ai.backgrounds(bytes, bytes, styles[0], undefined, 1)).length, 1);
  assert.equal(generated, 4);
  assert.deepEqual(plateReferences, [['layout', 'current-hero'], ['layout', 'current-hero'], ['layout']]);
  const cleanCutout = {sourceSingle: true, resultSingle: true, sameProduct: true, whiteBackground: true, marks: []};
  answer = cleanCutout;
  assert.deepEqual(await ai.whiteBackground(bytes), cutout);
  const inspection = requests.at(-1).messages;
  assert.deepEqual(JSON.parse(inspection[1].content[0].text).images, ['source', 'result']);
  assert.equal(inspection[1].content.length, 3);
  assert.match(inspection[0].content, /WBCAM or 4K FULL HD/);
  assert.match(inspection[0].content, /printed face of a memory card/);
  assert.doesNotMatch(inspection[0].content, /SOUTH OCEAN/i);
  // A physical item that reaches the margins must not fail a second,
  // border-colour heuristic after the planner has inspected the white field.
  answer={index:0,complete:true,sameVariant:false,clean:true};
  assert.equal(await ai.chooseCardSubject(subject,bytes,bytes,[cutout]),null);
  answer={index:0,complete:true,sameVariant:true,clean:true,...cleanCutout,marks:['overlay_text']};
  await assert.rejects(ai.chooseCardSubject(subject,bytes,bytes,[cutout]),/叠加文字/);
  answer=cleanCutout;
  const tight = await sharp(Buffer.from('<svg width="80" height="80"><rect width="80" height="80" fill="white"/><rect y="8" width="80" height="64" fill="#333"/><text x="2" y="40" fill="white">SOUTH OCEAN</text></svg>')).png().toBuffer();
  await ai.checkWhite(tight);
  assert.deepEqual(JSON.parse(requests.at(-1).messages[1].content[0].text).images,['result']);
  for (const [reply, reason] of [
    [{marks: ['foreign_brand']}, /抠图后仍有其他品牌标志/],
    [{marks: ['watermark', 'overlay_text']}, /水印.*叠加文字/],
    [{sourceSingle: false}, /源图不是产品单品图/],
    [{resultSingle: false}, /一个产品主体/],
    [{sameProduct: false}, /外观有差异/],
    [{marks: ['uncertain']}, /无法确认/],
    [{sourceSingle: undefined}, /不完整/],
  ] as const) {
    answer = {...cleanCutout, ...reply};
    await assert.rejects(ai.whiteBackground(bytes), reason);
  }
  verdict = 'needs_review';
  assert.equal(await ai.review(bytes, bytes), '镜头有差异');
  assert.equal(checked, 1);
  ready = false;
  await assert.rejects(ai.whiteBackground(bytes), /未配置抠图能力/);
});

test('offline cutout rejects a separate supplier banner and long scene sheets while preserving on-body markings', async () => {
  const image = (header: boolean) => sharp(Buffer.from('<svg width="160" height="160">' +
    '<rect width="160" height="160" fill="white"/><rect x="25" y="60" width="110" height="62" fill="#333"/>' +
    '<path d="M50 80h50v3H50z" fill="white"/>' +
    (header ? '<rect x="5" y="5" width="36" height="9" fill="#362"/>' : '') + '</svg>')).png().toBuffer();
  const device = await image(false), banner = await image(true);
  const scene = await sharp(device).resize(100, 400, {fit:'fill'}).png().toBuffer();
  const inputs = [
    {path:'webcam/6.jpg', hash:'detail', image:scene},
    {path:'webcam/1080-1.png', hash:'branded', image:banner},
    {path:'webcam/1080.jpg', hash:'clean', image:device},
  ];
  assert.equal(await simulationAi.chooseSource(subject, inputs), 'clean');
  await assert.rejects(simulationAi.whiteBackground(banner), /标志或水印/);
  await assert.rejects(simulationAi.whiteBackground(scene), /源图不是产品单品图/);
  await assert.doesNotReject(simulationAi.whiteBackground(device));
});

test('production link creation, spec changes, pricing and publishing existing media work without AI or an available category service during drafting', async (t) => {
  const { SimulatedCommerce } = await import('../src/cockpit-publish-simulation');
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const shop = '987654',
    wire = new SimulatedCommerce(db, shop);
  let categoriesOnline = false,
    modelCalls = 0;
  class LocalCommerce extends Commerce {
    override readonly simulated = false;
    override readonly shop = shop;
    override get db() {
      return db;
    }
    override get ai(): Commerce['ai'] {
      return new Proxy({} as Commerce['ai'], {
        get() {
          modelCalls++;
          throw Error('unexpected model invocation');
        },
      });
    }
    override aiStatus() {
      return {
        mode: 'live' as const,
        source: 'none' as const,
        configured: false,
        planner: false,
        image: false,
        cutout: false,
      };
    }
    override platform() {
      return {
        get: (path: string, query?: Record<string, unknown>) => {
          if (!categoriesOnline && path === 'product/get_category') throw Error('unavailable');
          return wire.get(path, query);
        },
        post: wire.post.bind(wire),
      };
    }
    override assertLiveWrite() {} // This service has only an in-memory platform transport.
  }
  const service = new LocalCommerce();
  const white = await service.saveImage(await pixels());
  const gallery = await service.saveImage(
    await sharp(await pixels())
      .modulate({ brightness: 0.85 })
      .png()
      .toBuffer(),
  );
  service.catalog.putProduct({
    ...subject,
    category: 'Action Cameras',
    merchantCode: 'MODEL-1',
    cost: 10,
    price: 799,
    packFee: 3,
    weight: 0.2,
    paramStatus: 'confirmed',
    assets: [
      { group: '白底图', hash: white, source: 'phase-generated', path: 'primary' },
      { group: '详情图', hash: gallery, source: 'phase-generated', path: 'details' },
    ],
  });
  let cfg = await service.settings.promotion({
    kind: 'discount',
    name: 'test',
    revision: 0,
    start: Math.floor(Date.now() / 1000) - 20,
    end: Math.floor(Date.now() / 1000) + 100000,
  });
  cfg.defaultPromotion = {mode:'auto', discountId:cfg.discounts[0].id, voucherId:null};
  service.settings.save(cfg);
  const drafts = service.links;
  let view = await drafts.create({ mains: [subject.code] });
  view = await drafts.edit(view.id, { revision: view.revision, spec: { stock: 7 } });
  assert.equal(view.grid.rows.length, 1);
  assert.equal(view.preparation?.state, 'pending');
  await drafts.waitForPreparation(view.id);
  view = drafts.detail(view.id);
  assert(view.issues.some((i) => i.key === 'categoryRefresh'));
  view = drafts.row(view.id, {
    action: 'edit',
    revision: view.revision,
    key: view.grid.rows[0].key,
    fields: { promo: 759 },
  });
  assert.equal(view.grid.rows[0].promo, 759);
  categoriesOnline = true;
  view = await drafts.content(view.id, 'category.refresh', { revision: view.revision });
  view = await drafts.content(view.id, 'title.compose', {
    revision: view.revision,
    words: ['Wide Angle', 'USB Camera for Desktop'],
  });
  view = await drafts.display(view.id);
  assert.deepEqual(view.issues, []);
  const images = [...view.review.images];
  view = await drafts.publish(view.id, { confirmed: true, revision: view.revision }, 'operator');
  await service.queue.run(view.id);
  view = drafts.detail(view.id);
  assert.equal(view.status, 'live', JSON.stringify(view.progress));
  assert.deepEqual(view.review.images, images);
  assert.equal(modelCalls, 0);
});

test('factory rear camera stays single; removable spec lettering is recorded and a physical memory card remains a bundle', async () => {
  const image = await sharp(Buffer.from('<svg width="160" height="160"><rect width="160" height="160" fill="white"/><rect x="5" y="5" width="36" height="9"/><rect x="25" y="65" width="110" height="62"/></svg>')).png().toBuffer();
  const product = {...subject,name:'D208 后视镜行车记录仪'};
  const shot = (name:string) => simulationAi.classifyAsset({group:'主图候选',source:'browser',hash:'x',path:'SKU/'+name},image,[product]);
  assert.equal((await shot('D208+后摄.png')).kind,'single');
  assert.equal((await shot('D208+后摄+内存卡.png')).kind,'bundle');
  const wifi = await shot('WIFI.png');
  assert.equal(wifi.kind,'single');
  assert.equal(wifi.hasOverlay,true);
  assert.deepEqual(wifi.specs,['WIFI']);
});
