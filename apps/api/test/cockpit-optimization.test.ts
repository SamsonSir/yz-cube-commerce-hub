import {ShopSettings} from '../src/cockpit-phase-settings';
import 'reflect-metadata';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { Commerce } from '../src/cockpit-commerce';
import { SimulatedCommerce } from '../src/cockpit-publish-simulation';
import { simulationAi } from '../src/cockpit-phase-ai';
import { Optimization } from '../src/cockpit-optimization';
import { saveSkuMapping } from '../src/cockpit-sku-map';
import { loadReport, adDay, oneItem } from '../src/cockpit-optimization-source';
import {
  cooldown,
  criteria,
  dayMs,
  emptyTotals,
  evaluateOpt,
  optimizationDefaults,
  ratios,
} from '../src/cockpit-optimization-rules';
import type { Shops } from '../src/shops';
import type { CockpitCollector } from '../src/cockpit-collector';
import type { Platform } from '../src/cockpit-publish-platform';
import { allowsCommerceRoute } from '../src/cockpit-members';

const rule = optimizationDefaults;
const metrics = { imp: 2000, clk: 60, orders: 0, spend: 100, gmv: 0 };
test('optimization distinguishes low exposure, low CTR, poor conversion, waiting, review and normal', () => {
  const judge = (m = metrics, days = 14, peer: number | null = 2, profit: number | null = 50) =>
    evaluateOpt(m, days, peer, profit, rule);
  assert.equal(judge({ ...metrics, imp: 400 }).issue, 'lowimp');
  assert.equal(judge({ ...metrics, imp: 400 }, 8).status, 'wait');
  assert.equal(judge(metrics, 6).status, 'wait');
  assert.equal(judge(metrics, 14, 5).issue, 'ctr');
  assert.equal(judge().issue, 'cvr');
  assert.equal(judge({ ...metrics, clk: 20 }, 14, null, 30).issue, 'cvr');
  assert.equal(judge({ ...metrics, clk: 20 }, 14, null, null).status, 'ok');
  assert.equal(judge({ ...metrics, orders: 1 }).status, 'ok');
  assert.equal(evaluateOpt(metrics, 14, 5, null, rule, undefined, true).status, 'wait');
  assert.deepEqual(ratios(emptyTotals()), { ctr: null, cpc: null, cvr: null, roas: null });
  const baseline = { ...metrics, imp: 1000, clk: 40 };
  const compare = (after: typeof metrics, days: number) =>
    evaluateOpt(metrics, 14, 5, null, rule, { before: baseline, after, days, from: '', through: '' });
  assert.equal(compare({ ...metrics, imp: 30 }, 4).status, 'watch');
  assert.equal(compare({ ...metrics, imp: 1000, clk: 34 }, 1).verdict, 'worse');
  assert.equal(compare({ ...metrics, imp: 1000, clk: 50 }, 8).verdict, 'better');
  assert.equal(compare({ ...metrics, imp: 300, clk: 12 }, 7).verdict, 'same');
  assert.equal(cooldown([{ what: 'title', at: 0 }], 'hero', rule, 6 * dayMs), 1);
  assert.equal(cooldown([{ what: 'title', at: 0 }], 'title', rule, 6 * dayMs), 8);
  assert.equal(cooldown([{ what: 'title', at: 0 }], 'title', { ...rule, titleGap: 3 }, 2 * dayMs), 5);
  assert.throws(() => criteria({ ...rule, minDays: 15 }), /范围/);
});
function setup(t: TestContext) {
  const db = new CommerceStore(':memory:'),
    shop = '8291';
  t.after(() => db.close());
  for (const [id, title] of [
    [1000, 'Premium Camera'],
    [1001, 'Indoor Camera'],
    [1002, 'Camera Set'],
  ] as const)
    db.put('simulation/' + shop + '/item', String(id), {
      item_id: id,
      item_status: 'NORMAL',
      category_id: 100,
      item_name: title,
      image: { image_id_list: ['main', 'detail'] },
      price_info: [{ current_price: 900 }],
    });
  const transport = new SimulatedCommerce(db, shop);
  const s = {
    shop,
    db,
    simulated: true,
    links: { liveDetails: () => [] },
    catalog: { products: () => [] },
    ai: simulationAi,
    settings: new ShopSettings(db, shop, transport),
    platform: () => transport as Platform,
    assertLiveWrite: () => {},
  } as unknown as Commerce;
  return { s, transport, opt: new Optimization(s) };
}

test('manual listings use the leading confirmed or exact host, while workbench links take precedence', async (t) => {
  const { s, opt } = setup(t);
  const itemId = 1002; // The simulation gives this item low click-through with enough exposure.
  const kind = 'simulation/' + s.shop + '/item';
  s.db.put(kind, String(itemId), {
    ...s.db.get<Record<string, unknown>>(kind, String(itemId)), has_model: true,
    models: [
      { model_id: 1, model_sku: 'Other manual SKU' },
      { model_id: 2, model_sku: 'Camera manual SKU' },
      { model_id: 3, model_sku: 'merchant-camera' },
      { model_id: 4, model_sku: 'Suggested only' },
    ],
  });
  const camera = {
    code: 'camera-id', merchantCode: 'merchant-camera', name: '主摄像头', role: '主商品',
    category: '室内监控', params: { 分辨率: '2K' }, assets: [{ group: '白底图', hash: 'camera-white' }],
  };
  const other = {
    ...camera, code: 'other-id', merchantCode: 'merchant-other', name: '另一款',
    params: { 分辨率: '1080P' }, assets: [{ group: '白底图', hash: 'other-white' }],
  };
  Object.defineProperty(s, 'catalog', { configurable: true, value: {
    products: () => [camera, other],
    detail: (id: string) => id === camera.code ? camera : other,
    requireOriginals: () => {},
  } });
  for (const [modelId, sku, code, status] of [
    [1, 'Other manual SKU', other.code, 'confirmed'],
    [2, 'Camera manual SKU', camera.code, 'confirmed'],
    [4, 'Suggested only', other.code, 'suggested'],
    [0, 'Only a suggestion', other.code, 'suggested'],
  ] as const) {
    saveSkuMapping(s.db, s.shop, sku, { ids: [code], status, source: 'rule', at: 0 },
      { itemId: modelId ? itemId : 1001, modelId });
  }
  s.db.put(kind, '1001', {
    ...s.db.get<Record<string, unknown>>(kind, '1001'), has_model: false, item_sku: 'Only a suggestion',
  });
  s.asset = async key => Buffer.from(key);
  const analyze = t.mock.fn(simulationAi.analyzeOptimization);
  const whiteBackground = t.mock.fn(async () => { throw new Error('白底图已存在'); });
  Object.defineProperty(s, 'ai', { value: { ...simulationAi, analyzeOptimization: analyze, whiteBackground } });
  const covers = t.mock.fn(async (_white: Buffer) => ['first', 'second']);
  s.optimizeCovers = covers;

  const rows = (await opt.list()).rows;
  const manual = rows.find(row => row.id === itemId)!;
  assert.deepEqual(
    [manual.productId, manual.productName, manual.via, manual.mappedModels, manual.modelCount],
    [camera.code, camera.name, 'sku', 3, 4],
  );
  const suggested = rows.find(row => row.id === 1001)!;
  assert.deepEqual([suggested.productId, suggested.via, suggested.mappedModels, suggested.modelCount], [null, null, 0, 1]);
  await opt.analyze(1001, { what: 'title' });
  assert.equal(analyze.mock.calls[0].arguments[0].params?.分辨率, undefined);

  const plan = await opt.analyze(itemId, { what: 'hero' });
  assert.equal(plan.variable, 'hero');
  assert.equal(analyze.mock.calls[1].arguments[0].category, camera.category);
  assert.equal(analyze.mock.calls[1].arguments[0].params?.分辨率, '2K');
  assert.equal(analyze.mock.calls[1].arguments[0].params?.规格数, '4');
  assert.equal(covers.mock.calls[0].arguments[0].toString(), 'camera-white');
  assert.equal(whiteBackground.mock.callCount(), 0);

  const link = {
    id: 'workbench', itemId, name: '工作台链接', spec: { mains: [other.code] },
    grid: { rows: [] }, summary: { count: 2, promo: [900, 900] }, content: { tags: [] },
  };
  Object.defineProperty(s, 'links', { value: { liveDetails: () => [link], detail: () => link } });
  const linked = (await opt.list()).rows.find(row => row.id === itemId)!;
  assert.deepEqual([linked.linkId, linked.via, linked.productId], [link.id, 'link', other.code]);
  await opt.analyze(itemId, { what: 'hero' });
  assert.equal(analyze.mock.calls[2].arguments[0].params?.分辨率, '1080P');
  assert.equal(analyze.mock.calls[2].arguments[0].params?.规格数, '2');
  assert.equal(covers.mock.calls[1].arguments[0].toString(), 'other-white');
  assert.equal(whiteBackground.mock.callCount(), 0);
});
test('live ad adapter isolates the PH advertising connection, combines reports per item and reuses completed days', async (t) => {
  const { s } = setup(t);
  Object.defineProperty(s, 'simulated', { value: false });
  const prior = process.env.COCKPIT_ADS_APP_ID;
  process.env.COCKPIT_ADS_APP_ID = 'ads';
  t.after(() => {
    if (prior === undefined) delete process.env.COCKPIT_ADS_APP_ID;
    else process.env.COCKPIT_ADS_APP_ID = prior;
  });
  const connection = {
    shopId: s.shop,
    appId: 'ads',
    id: 'target',
    environment: 'live',
    status: 'CONNECTED',
    region: 'PH',
  };
  const shops = {
    list: async () => [
      connection,
      { ...connection, shopId: '123' },
      { ...connection, region: 'MY' },
      { ...connection, appId: 'orders' },
    ],
  } as unknown as Shops;
  let calls = 0;
  const collector = {
    productAdDay: async (c: typeof connection) => {
      assert.equal(c.id, 'target');
      calls++;
      return [
        ...[0, 1].map(() => ({
          id: 1001,
          report: { impression: 30, clicks: 2, broad_order: 1, expense: 5, broad_gmv: 100 },
        })),
        { id: 1002, report: null },
      ];
    },
  } as unknown as CockpitCollector;
  const r = await loadReport(s, '2026-12-06', shops, collector);
  assert.equal(calls, 14);
  assert.equal(r.days[1001][0].date, '2026-11-23');
  assert.equal(r.days[1001][13].imp, 60);
  assert.equal(r.days[1001][13].gmv, 200);
  assert.equal(r.days[1000][0].advertised, false);
  assert.equal(r.days[1002][0].incomplete, true);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-07T06:00:00Z') });
  const service = new Optimization(s, shops, collector);
  const row = (await service.list()).rows.find((v) => v.id === 1002)!;
  assert.equal(row.metrics.spend, null);
  assert.equal(row.judgment.status, 'wait');
  await loadReport(s, '2026-12-06', shops, collector);
  assert.equal(calls, 14);
  await loadReport(s, '2026-12-07', shops, collector);
  assert.equal(calls, 28);
  assert.throws(() => adDay({ impression: 100 }, '2026-12-07'), /缺少/);
  assert.equal(allowsCommerceRoute('finance', 'POST', '/api/v1/cockpit/commerce/optimize/1001/apply'), false);
  assert.equal(
    allowsCommerceRoute('operator', 'POST', '/api/v1/cockpit/commerce/config/optimization'),
    false,
  );
});
test('optimization reads before and after update, records exactly one version after lost receipts, reviews and rolls back with title cooldown', async (t) => {
  const { s, transport, opt } = setup(t);
  const now = Date.parse('2026-12-01T08:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const id = 1001;
  const before = await opt.list();
  assert.deepEqual(
    before.rows.map((r) => r.id),
    [1002, 1000, 1001],
  );
  assert.ok(before.rows[0].categoryAverage! > 0);
  assert.equal(opt.badgeCount(), before.count);
  const oldPlan = await opt.analyze(id, {});
  // The shop name became known (Commerce.shopIdentity records it), so titles now open with it.
  s.db.put('shop-identity', s.shop, { name: 'FortCamHub' });
  await assert.rejects(opt.act(id, 'apply', {index:0, token: oldPlan.token}, 'operator'), /重新生成/);
  const plan = await opt.analyze(id, {});
  assert.ok(plan.options.every(v => v.text.startsWith('FortCamHub ')));
  assert.equal(plan.variable, 'title');
  assert.equal(plan.options.length, 3);
  await assert.rejects(opt.act(id, 'apply', { index: 0, token: 'expired' }, 'operator'), /方案/);
  const body = { token: plan.token, index: 1 };
  s.assertLiveWrite = () => {
    throw new Error('真实上架未开启');
  };
  await assert.rejects(opt.act(id, 'apply', body, 'operator'), /真实上架未开启/);
  assert.equal((await oneItem(transport, id)).title, 'Indoor Camera');
  s.assertLiveWrite = () => {};
  const post = transport.post.bind(transport);
  let sends = 0;
  transport.post = async (path, input) => {
    sends++;
    const reply = await post(path, input);
    if (sends === 1) throw Error('回执丢失');
    return reply;
  };
  await assert.rejects(opt.act(id, 'apply', body, 'operator'), /回执丢失/);
  assert.equal((await opt.list()).rows.find((r) => r.id === id)?.pending, 'apply');
  assert.equal((await opt.act(id, 'apply', {}, 'operator')).version, 2);
  assert.equal(sends, 1);
  let row = (await opt.list()).rows.find((r) => r.id === id)!;
  assert.equal(row.judgment.status, 'watch');
  assert.equal(row.title, plan.options[1].text);
  assert.equal(row.history.length, 1);
  const version = { version: 2, changedAt: now };
  await assert.rejects(opt.act(id, 'keep', version, 'operator'), /复盘时间/);
  await assert.rejects(opt.analyze(id, { what: 'hero' }), /无需分析/);
  t.mock.timers.setTime(now + 8 * dayMs);
  row = (await opt.list()).rows.find((r) => r.id === id)!;
  assert.equal(row.judgment.status, 'review');
  assert.equal(row.review?.before.imp, row.review?.after.imp);
  await assert.rejects(opt.act(id, 'rollback', version, 'operator'), /间隔/);
  await assert.rejects(opt.act(id, 'keep', { version: 1 }, 'operator'), /复盘/);
  t.mock.timers.setTime(now + 14 * dayMs);
  assert.equal((await opt.act(id, 'rollback', version, 'operator')).version, 3);
  row = (await opt.list()).rows.find((r) => r.id === id)!;
  assert.equal(row.title, 'Indoor Camera');
  assert.deepEqual((await oneItem(transport, id)).images, ['main', 'detail']);
  assert.equal(row.history[0].decision, 'reverted');
  assert.equal(row.titleGap, 14);
  assert.equal(sends, 2);
});
test('changed platform title invalidates proposals, and a saved threshold uses the previewed revision', async (t) => {
  const { opt, transport } = setup(t);
  const p = await opt.analyze(1001, { what: 'title' });
  await transport.post('product/update_item', { item_id: 1001, item_name: 'Updated on Shopee' });
  await assert.rejects(opt.act(1001, 'apply', { token: p.token, index: 0 }, 'operator'), /已变化/);
  const preview = await opt.standards({ rule: { ...rule, minImp: 1200 } }, false);
  assert.equal(preview.revision, 0);
  await opt.standards({ rule: { ...rule, minImp: 1200 }, revision: 0 }, true);
  await assert.rejects(opt.standards({ rule, revision: 0 }, true), /已更新/);
  await opt.act(1001, 'snooze', {}, 'operator');
  assert.equal((await opt.list()).rows.find((r) => r.id === 1001)?.judgment.status, 'wait');
});
test('main image candidates use the current shop style, write just the first image, preserve the gallery and allow keeping a reviewed version', async (t) => {
  const { opt, s, transport } = setup(t),
    now = Date.parse('2026-12-01T08:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const link = {
    id: 'local',
    itemId: 1002,
    status: 'live',
    name: 'Camera Set',
    spec: { mains: ['camera'] },
    content: { point: 'Night Vision', tags: ['WiFi'] },
    grid: { rows: [] },
    style: { id: 'circle', color: '#112233' },
    summary: { count: 1, promo: [499, 499], thumbnail: 'a'.repeat(64) },
  };
  Object.defineProperty(s, 'links', { value: { liveDetails: () => [link], detail: () => link } });
  Object.defineProperty(s, 'catalog', {
    value: {
      products: () => [],
      detail: () => ({ category: 'Camera', assets: [{ group: '白底图', hash: 'white' }], params: {} }),
      requireOriginals: (keys: string[]) => assert.deepEqual(keys, [link.summary.thumbnail, 'white']),
    },
  });
  s.asset = async (key) => Buffer.from(key);
  s.optimizeCovers = async (white, style, _product, _point, _tags, current) => {
    assert.equal(white.toString(), 'white');
    assert.deepEqual(style, s.settings.read().style);
    assert.equal(current?.toString(), link.summary.thumbnail);
    return ['b'.repeat(64), 'c'.repeat(64)];
  };
  let uploads = 0;
  s.upload = async (_shop, actor, key, _data, purpose) => {
    uploads++;
    assert.equal(actor, 'operator');
    assert.equal(purpose, 'optimize');
    return 'image-' + key;
  };
  const plan = await opt.analyze(1002, { what: 'hero' });
  assert.equal(plan.variable, 'hero');
  assert.equal(plan.options.length, 2);
  assert.equal(uploads, 0);
  await opt.act(1002, 'apply', { token: plan.token, index: 0 }, 'operator');
  assert.equal(uploads, 1);
  const live = await oneItem(transport, 1002);
  assert.equal(live.title, link.name);
  assert.deepEqual(live.images, ['image-' + 'b'.repeat(64), 'detail']);
  t.mock.timers.setTime(now + 8 * dayMs);
  await opt.act(1002, 'keep', { version: 2, changedAt: now }, 'operator');
  const row = (await opt.list()).rows.find((r) => r.id === 1002)!;
  assert.equal(row.history[0].decision, 'kept');
  assert.equal(row.review, undefined);
});

test('no-order spend threshold includes the exact peso amount and falls back to one-order profit when cleared', () => {
  const m = { ...metrics, clk: 20, spend: 49.99 };
  const configured = criteria({ ...rule, noOrderSpend: 50 });
  assert.equal(evaluateOpt(m, 14, null, 2, configured).status, 'ok');
  assert.equal(evaluateOpt({...m, spend: 50}, 14, null, null, configured).issue, 'cvr');
  assert.equal(evaluateOpt({...m, orders: 1, spend: 500}, 14, null, 2, configured).status, 'ok');
  assert.equal(evaluateOpt(m, 14, null, 2, criteria({...rule, noOrderSpend: null})).issue, 'cvr');
  assert.throws(() => criteria({...rule, noOrderSpend: -1}));
});

test('scenario CTR uses three exposed links, excludes self and aggregates ad totals by current group', async t => {
  const {s,opt} = setup(t);
  const groupByItem = new Map([[1000,'default'],[1001,'default'],[1002,'default']]);
  t.mock.method(s.links, 'liveDetails', () => [...groupByItem].map(([id,groupId]) => ({
    id:String(id), itemId:id, groupId, grid:{rows:[]}, summary:{},
  })));
  const together = await opt.list();
  const g = together.groupTotals.find(g => g.id === 'default')!;
  const metric = (key: 'imp'|'clk'|'gmv'|'spend'|'orders') =>
    together.rows.reduce((sum,r) => sum + (r.metrics[key] ?? 0), 0);
  for (const key of ['imp','clk','gmv','spend','orders'] as const) assert.equal(g[key], metric(key));
  assert.equal(g.ctr, metric('clk')/metric('imp')*100);
  const r = together.rows[0];
  assert.equal(r.peerSource,'同组');
  assert.equal(r.categoryAverage, (g.clk-r.metrics.clk!)*100/(g.imp-r.metrics.imp!));
  groupByItem.delete(1002);
  // An item listed by hand joins a group too; a title without a known category goes to 默认组.
  const placed = await opt.list();
  assert.equal(placed.rows.find(r => r.id === 1002)?.groupId,'default');
  assert.ok(placed.rows.every(r => r.peerSource === '同组'));
  const config = s.settings.read(), set = 'set';
  config.groups.push({id:set,name:'套装'});
  s.settings.save(config);
  const moved = await opt.moveItems({itemIds:[1002],groupId:set});
  assert.equal(moved.find(i => i.itemId === 1002)?.groupId,set);
  const apart = await opt.list();
  assert.ok(apart.rows.every(r => r.peerSource === '同品类'));
  assert.equal(apart.groupTotals.find(g => g.id === set)?.count,1);
  await assert.rejects(opt.moveItems({itemIds:[999],groupId:set}),/在售商品已变化/);
});

test('live items listed by hand are grouped by category once, then keep the operator\'s choice', t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const settings = new ShopSettings(db,'8291',{} as Platform);
  const items = [
    {id:1,title:'fortcamhub 4.3 Inch Mirror Dash Cam Front 1080P',category:'102526'},
    {id:2,title:'3 Camera Dashcam HD Night Vision',category:'102526'},
    {id:3,title:'fortcamhub Solar CCTV Camera WiFi 4G Options 355° PTZ',category:'101100'},
    {id:4,title:'fortcamhub Dual Lens WiFi Bulb CCTV Camera E27 355° PTZ',category:'101100'},
    {id:5,title:'fortcamhub 8MP AI Smart Glasses with Camera',category:'100273'},
    {id:6,title:'fortcamhub 1.5L Portable Dehumidifier for Home',category:'100459'},
    {id:7,title:'fortcamhub Q7 2.5K Pocket Camera 180° Rotating Lens',category:'101094'},
    {id:8,title:'Gift Box',category:'1'},
  ];
  const placed = settings.liveGroups(items);
  const name = (id:number) => settings.read().groups.find(g => g.id === placed.get(id))?.name;
  assert.deepEqual(items.map(i => name(i.id)),['行车记录仪','行车记录仪','户外监控','室内监控','智能眼镜','家居小电','运动相机','默认组']);
  const revision = settings.read().revision;
  settings.moveLive([3],'default');
  assert.equal(settings.liveGroups(items).get(3),'default');
  assert.equal(settings.read().revision,revision);
  assert.throws(() => settings.moveLive([3],'missing'),/商品组别不存在/);
  const base = '/api/v1/cockpit/commerce';
  assert.ok(allowsCommerceRoute('operator','POST',base+'/groups/items/move'));
  assert.ok(allowsCommerceRoute('viewer','GET',base+'/groups/items'));
  assert.ok(!allowsCommerceRoute('viewer','POST',base+'/groups/items/move'));
});

test('shop detail themes preserve order, allow clearing and reject duplicates or stale saves', t => {
  const {s,transport} = setup(t);
  const defaults = [{name:'核心卖点',count:2},{name:'使用场景',count:2},
    {name:'参数对比',count:1},{name:'尺寸',count:1},{name:'包装清单',count:1}];
  assert.deepEqual(s.settings.read().requiredThemes,defaults);
  const other = new ShopSettings(s.db,'other',transport);
  const saved = s.settings.setRequiredThemes({revision:0, requiredThemes:['安装','卖点']});
  assert.deepEqual(saved.requiredThemes,[{name:'安装',count:1},{name:'卖点',count:1}]);
  assert.deepEqual(other.read().requiredThemes,defaults);
  assert.throws(() => s.settings.setRequiredThemes({revision:saved.revision,requiredThemes:['卖点','卖点']}));
  assert.throws(() => s.settings.setRequiredThemes({revision:0,requiredThemes:[]}));
  assert.deepEqual(s.settings.setRequiredThemes({revision:saved.revision,requiredThemes:[]}).requiredThemes,[]);
});
