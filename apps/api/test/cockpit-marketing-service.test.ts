process.env.COCKPIT_OFFLINE = 'true';
process.env.NODE_ENV = 'test';
delete process.env.COCKPIT_COMMERCE_SHOP_ID;
import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Commerce } from '../src/cockpit-commerce';
import { allowsCommerceRoute } from '../src/cockpit-members';
import { createExamples } from '../src/cockpit-phase-examples';
import { SimulatedCommerce } from '../src/cockpit-publish-simulation';
import { linkEstimate } from '../src/cockpit-link-campaigns';
import { campaignEffect, campaignPeriods, measureCampaign, type MarketingLink } from '../src/cockpit-marketing-metrics';
import type { MarketingPlan } from '../src/cockpit-marketing-platform';
import type { PhaseRow } from '../src/cockpit-phase-price';
import type { SalesOrder } from '../src/cockpit';

async function setup(t: { after(fn: () => Promise<void>): void }) {
  const dir = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'marketing-'));
  const old = process.env.COCKPIT_COMMERCE_DIR;
  process.env.COCKPIT_COMMERCE_DIR = dir;
  const s = new Commerce();
  t.after(async () => {
    s.onModuleDestroy();
    if (old === undefined) delete process.env.COCKPIT_COMMERCE_DIR;
    else process.env.COCKPIT_COMMERCE_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
  const { ids: [space, web] } = await createExamples(s);
  return { s, space, web };
}
async function publishSpace(s: Commerce, space: string) {
  let v = s.links.detail(space);
  v = await s.links.content(space, 'hero.generate', { revision: v.revision, method: 'ai' });
  v = await s.links.content(space, 'hero.select', { revision: v.revision, image: v.content.covers[1].image });
  v = await s.links.content(space, 'title.select', { revision: v.revision, kind: '卖点优先' });
  await s.links.publish(space, { revision: v.revision }, 'operator-test');
  await s.queue.run(space);
  assert.equal(s.links.detail(space).status, 'live');
  return s.links.detail(space);
}
async function readyWeb(s: Commerce, web: string) {
  const items = [];
  for (const id of s.links.detail(web).spec.mains) {
    const p = await s.catalog.recognize(id);
    items.push({ id, version: p.version, params: p.proposedParams, merchantCode: 'DEMO-' + id });
  }
  s.catalog.confirm({ items });
  let v = s.links.detail(web);
  v = await s.links.content(web, 'category.select', { id: 1103, revision: v.revision });
  v = await s.links.content(web, 'attribute.set', { key: 'iface', value: 'USB-A', revision: v.revision });
  assert.equal(v.status, 'ready', JSON.stringify(v.issues));
  return v;
}
const hour = () => Math.floor(Date.now() / 1000 / 60) * 60 + 3600;
const newDiscount = (name: string): MarketingPlan => ({ kind: 'discount', name, start: hour(), end: hour() + 7 * 86400 });
const confirm = () => crypto.randomUUID();

test('marketing lists only live links, flags same-time discounts, and applies a confirmed discount once with readback', async (t) => {
  const { s, space } = await setup(t);
  const live = await publishSpace(s, space);
  const page = await s.marketing.overview();
  assert.deepEqual(page.links.map(l => l.itemId), [live.itemId]);
  const daily = page.campaigns.find(c => c.kind === 'discount' && c.itemIds.includes(live.itemId!))!;
  assert.equal(daily.autoJoin, true, 'the default discount the listing joined is flagged for new listings');
  assert.deepEqual(page.plannedDefaults, []);

  const body = { plan: newDiscount('换季折扣'), action: 'join', linkIds: [live.id], discountPrices: {} };
  const blocked = await s.marketing.preview(body);
  assert.match(blocked.conflicts[0], /同时段的折扣活动/);
  assert.equal(blocked.token, undefined);

  const leave = { plan: { kind: 'discount', id: daily.id }, action: 'remove', linkIds: [live.id] };
  const leavePreview = await s.marketing.preview(leave);
  const left = await s.marketing.apply({ ...leave, previewToken: leavePreview.token, confirmed: true, requestId: confirm() }, 'op');
  assert.equal(left.status, 'done', left.error);

  const sku = page.links[0].models[0].sku;
  const join = { ...body, discountPrices: { [sku]: 999 } };
  const preview = await s.marketing.preview(join);
  assert.deepEqual(preview.conflicts, []);
  assert.equal(preview.rows.find(r => r.sku === sku)!.promo, 999);
  const requestId = confirm();
  await assert.rejects(s.marketing.apply({ ...join, discountPrices: { [sku]: 998 }, previewToken: preview.token, confirmed: true, requestId }, 'op'),
    /重新测算/);
  const done = await s.marketing.apply({ ...join, previewToken: preview.token, confirmed: true, requestId }, 'op');
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual(await s.marketing.apply({ ...join, previewToken: preview.token, confirmed: true, requestId }, 'op'), done);
  const after = await s.marketing.overview();
  const created = after.campaigns.find(c => c.id === done.campaignId)!;
  assert.equal(created.members[0].models!.find(m => m.modelId === page.links[0].models[0].modelId)!.price, 999);
  assert.equal(after.campaigns.filter(c => c.kind === 'discount' && c.name.startsWith('换季折扣')).length, 1);
  await assert.rejects(s.marketing.apply({ ...join, confirmed: false, requestId: confirm() }, 'op'), /确认/);
});

test('new listings join the auto campaigns chosen on the marketing page; ending one releases it', async (t) => {
  const { s, space, web } = await setup(t);
  const live = await publishSpace(s, space);
  let page = await s.marketing.overview();
  page = await s.marketing.setAutoJoin({ kind: 'voucher', id: 2703, on: true, revision: page.revision });
  assert.equal(page.campaigns.find(c => c.id === 2703)!.autoJoin, true);
  const draft = s.links.detail(web);
  assert.deepEqual(draft.campaignSelection!.map(p => [p.kind, p.id]).sort(), [['discount', page.campaigns.find(c => c.kind === 'discount' && c.autoJoin)!.id], ['voucher', 2703]]);
  await assert.rejects(s.marketing.setAutoJoin({ kind: 'voucher', id: 3000, on: true, revision: page.revision }), /全店券/);

  const daily = page.campaigns.find(c => c.kind === 'discount' && c.autoJoin)!;
  const end = { plan: { kind: 'discount', id: daily.id }, action: 'end' };
  const preview = await s.marketing.preview(end);
  assert.deepEqual(preview.rows.map(r => r.itemId), live.grid.rows.filter(r => r.enabled).map(() => live.itemId));
  const ended = await s.marketing.apply({ ...end, previewToken: preview.token, confirmed: true, requestId: confirm() }, 'op');
  assert.equal(ended.status, 'done', ended.error);
  page = await s.marketing.overview();
  assert.equal(page.campaigns.find(c => c.id === daily.id)!.ended, true);
  assert.equal(page.campaigns.some(c => c.kind === 'discount' && c.autoJoin), false);
  page = await s.marketing.setAutoJoin({ kind: 'voucher', id: 2703, on: false, revision: page.revision });
  assert.equal(s.settings.read().defaultPromotion.mode, 'original');
});

test('a listing joins discount, product voucher, gift and add-on right after NORMAL; a failed gift step retries alone', async (t) => {
  const { s, space, web } = await setup(t);
  const host = await publishSpace(s, space);
  const models = (await s.marketing.overview()).links[0].models;
  let v = await readyWeb(s, web);
  const plans: MarketingPlan[] = [
    newDiscount('上新折扣'),
    { kind: 'voucher', scope: 'product', name: '上新券', start: hour(), end: hour() + 86400, quantity: 50, voucher: { minimum: 0, percent: 0, amount: 30, cap: 0 } },
    { kind: 'gift', name: '满额赠', start: hour(), end: hour() + 86400, minimum: 100, giftCount: 1, sub: { itemId: host.itemId!, modelId: models[0].modelId, price: 0, limit: 1 } },
    { kind: 'addon', name: '加购', start: hour(), end: hour() + 86400, limit: 1, sub: { itemId: host.itemId!, modelId: models[1].modelId, price: 99, limit: 1 } },
  ];
  v = await s.links.edit(web, { revision: v.revision, campaignSelection: plans });
  assert.deepEqual(v.campaignSelection!.map(p => p.kind), ['discount', 'voucher', 'gift', 'addon']);
  assert.equal(v.steps.find(x => x.step === 'activity')!.ready, true);
  // The gift cost comes from the price table: it lowers margins and is reported per model.
  const est = v.activityEstimate;
  assert.equal(est.rows.length, v.grid.rows.filter(r => r.enabled).length);
  assert.ok(est.rows.every(r => r.marginGift !== null && r.marginAfter !== null && r.marginGift < r.marginAfter));
  assert.equal(est.addOns.length, 1);
  assert.equal(est.addOns[0].price, 99);

  new SimulatedCommerce(s.db, s.shop).failNext(4);
  await s.links.publish(web, { revision: v.revision }, 'operator-test');
  await s.queue.run(web);
  let d = s.links.detail(web);
  assert.equal(d.status, 'failed');
  assert.deepEqual(d.progress!.map(p => p.state), ['done', 'done', 'done', 'failed', 'pending']);
  const itemId = d.itemId;
  await s.links.retry(web, 'operator-test');
  d = s.links.detail(web);
  assert.equal(d.status, 'live', JSON.stringify(d.progress));
  assert.equal(d.itemId, itemId, 'the listing is not created twice');
  assert.deepEqual(d.progress!.map(p => p.name), ['上架', '设折扣', '加优惠券', '加赠品', '设加购']);
  assert.equal(d.receipts!.gift!.subs[0].itemId, host.itemId);
  assert.equal(d.receipts!.addon!.subs[0].price, 99);
  const page = await s.marketing.overview();
  for (const kind of ['discount', 'voucher', 'gift', 'addon'] as const)
    assert.equal(page.campaigns.filter(c => c.kind === kind && c.itemIds.includes(itemId!) && c.name.startsWith(plans.find(p => p.kind === kind)!.name!)).length, 1, kind);
  assert.equal(d.activities!.giftId, d.receipts!.gift!.id);
});

test('estimates recompute the price-table figures: CY03 normal flash 2199 after a 300 voucher is 1899 at 25.59%', () => {
  const cy03: MarketingLink = { id: 'cy03', name: 'CY03', itemId: 1, groupId: '', groupName: '', category: '智能眼镜',
    models: [{ sku: '6C035165MS-0', name: 'CY03', modelId: 0, original: 4399, promo: 2199, cost: 97, packFee: 4.5, fee: 0.231, fx: 9.6 }] };
  const plan: MarketingPlan = { kind: 'discount', id: 1, name: 'flash', start: 1, end: 2 };
  const r = measureCampaign([cy03], () => [plan], [cy03], [{ minimum: 0, percent: 0, amount: 300, cap: 0 }], 10).rows[0];
  assert.equal(r.promo, 2199);
  assert.equal(r.final, 1899);
  assert.ok(Math.abs(r.marginAfter! - 25.5887835703002) < 1e-9, String(r.marginAfter));
  // The editor step uses the same calculation over its price grid.
  const row = { enabled: true, sku: '6C035165MS-0', options: ['CY03'], original: 4399, promo: 2199, cost: 97, packFee: 4.5, fee: 0.231 } as PhaseRow;
  const editor = linkEstimate('CY03', [row], [plan], [{ minimum: 0, percent: 0, amount: 300, cap: 0 }],
    { mode: 'normal', fx: 9.6, floor: 10, origMult: 2, noCommFactor: 0.9, maxOff: 90 });
  assert.equal(editor.rows[0].marginAfter, r.marginAfter);
  // Without a discount the listing sells at the original price.
  assert.equal(measureCampaign([cy03], () => [], [cy03], [], 10).rows[0].promo, 4399);
});

test('effect compares the campaign period with the same length before it and flags models without cost', () => {
  const link: MarketingLink = { id: 'a', name: 'A', itemId: 5, groupId: '', groupName: '', category: '',
    models: [{ sku: 'A', name: 'A', modelId: 50, original: 200, promo: 100, cost: 2, packFee: 0.5, fee: 0.2, fx: 10 }] };
  const periods = campaignPeriods(1000, 5000, 3000)!;
  assert.deepEqual(periods, { during: { from: 1000, to: 3000 }, before: { from: -1000, to: 1000 } });
  assert.equal(campaignPeriods(4000, 5000, 3000), null);
  const order = (id: string, at: number, item: number, model: number, price: number, status = 'COMPLETED') => ({ id, status: '已完成',
    rawOrder: { create_time: at, order_status: status, item_list: [{ item_id: item, model_id: model, model_quantity_purchased: 2, model_discounted_price: price, model_sku: 'X' + model }] } }) as unknown as SalesOrder;
  const orders = [order('1', 1500, 5, 50, 100), order('2', 2500, 5, 50, 100, 'CANCELLED'), order('3', 500, 5, 50, 150), order('4', 1600, 6, 60, 80)];
  const during = campaignEffect(orders, [5], [link], periods.during);
  assert.deepEqual([during.gmv, during.orders], [200, 1]);
  assert.ok(Math.abs(during.margin! - 55) < 1e-9);
  const before = campaignEffect(orders, [5], [link], periods.before);
  assert.deepEqual([before.gmv, before.orders], [300, 1]);
  const shop = campaignEffect(orders, null, [link], periods.during);
  assert.deepEqual([shop.gmv, shop.missingCosts], [360, ['X60']]);
  assert.ok(Math.abs(shop.margin! - 55) < 1e-9 && Math.abs(shop.coverage! - 200 / 360) < 1e-9, 'margin covers only priced sales');
});

test('operators read and write campaigns; finance members cannot change them', () => {
  const base = '/api/v1/cockpit/commerce';
  for (const route of ['/marketing', '/marketing/options']) assert.equal(allowsCommerceRoute('finance', 'GET', base + route), true);
  for (const route of ['/marketing/preview', '/marketing/apply', '/marketing/auto-join']) {
    assert.equal(allowsCommerceRoute('operator', 'POST', base + route), true, route);
    assert.equal(allowsCommerceRoute('finance', 'POST', base + route), false, route);
  }
  assert.equal(allowsCommerceRoute('operator', 'POST', base + '/config/default-promotion'), false);
});

test('older listing SKUs map the host code and memory-card capacity to price-table parts; other options stay unknown', async () => {
  const { skuParts } = await import('../src/cockpit-marketing-inventory');
  const products = [
    { code: 'YZ7QJL02BK', role: '主商品', name: '三摄', cost: 49 },
    { code: 'YZ3CSO64SD-1', role: '配件', name: '64GB 内存卡', optionName: '64GB', cost: 25 },
    { code: 'YZ3CSO16SD-2', role: '配件', name: '16GB 内存卡', optionName: '16GB', cost: null },
    { code: 'YZ3CSO16SD', role: '配件', name: '16GB 内存卡', optionName: '16GB', cost: 14 },
  ] as any[];
  const bySku = new Map(products.map(p => [p.code, p]));
  const codes = (sku: string) => skuParts(sku, bySku, products).map(p => p.code);
  assert.deepEqual(codes('YZ7QJL02BK+Dash Cam+64GB SD'), ['YZ7QJL02BK', 'YZ3CSO64SD-1']);
  assert.deepEqual(codes('YZ7QJL02BK+Dash Cam+16GB SD'), ['YZ7QJL02BK', 'YZ3CSO16SD'], 'the priced card of that capacity');
  assert.deepEqual(codes('YZ7QJL02BK+Olny Dash Cam'), ['YZ7QJL02BK']);
  assert.deepEqual(codes('YZ7QJL02BK+Cord+64GB'), [], 'a cable without a price-table cost leaves the margin missing');
  assert.deepEqual(codes('Q7-Black Camera-16GB'), []);
  assert.deepEqual(codes('YZ7QJL02BK+YZ3CSO64SD-1'), ['YZ7QJL02BK', 'YZ3CSO64SD-1']);
});

test('改券 follows what Shopee allows: upcoming vouchers change terms and timing, ongoing ones only grow and extend', async (t) => {
  const { voucherEdit } = await import('../src/cockpit-marketing-platform');
  const at = 1_800_000_000;
  const voucher = { minimum: 500, amount: 50, percent: 0, cap: 0 };
  const base = { kind: 'voucher' as const, id: 7, name: '双十二券', ended: false, itemIds: [], members: [], subs: [], scope: 'product' as const, voucher, quantity: 100, used: 40 };
  const upcoming = { ...base, start: at + 86400, end: at + 7 * 86400 };
  const ongoing = { ...base, start: at - 86400, end: at + 7 * 86400 };
  assert.deepEqual(voucherEdit(upcoming, { start: at + 3600, end: at + 3 * 86400, quantity: 60, voucher: { ...voucher, minimum: 300, amount: 30 } }, at),
    { voucher_id: 7, start_time: at + 3600, end_time: at + 3 * 86400, usage_quantity: 60, min_basket_price: 300, discount_amount: 30 });
  assert.throws(() => voucherEdit(upcoming, { start: at + 2 * 86400 }, at), /只能把开始时间提前/);
  assert.throws(() => voucherEdit(upcoming, { voucher: { minimum: 300, amount: 0, percent: 0.1, cap: 50 } }, at), /不能互换/);
  assert.throws(() => voucherEdit(upcoming, { quantity: 30 }, at), /不能少于已领取的 40 张/);
  assert.deepEqual(voucherEdit(ongoing, { name: '双十二加码', end: at + 9 * 86400, quantity: 300 }, at),
    { voucher_id: 7, voucher_name: '双十二加码', end_time: at + 9 * 86400, usage_quantity: 300 });
  assert.throws(() => voucherEdit(ongoing, { voucher: { ...voucher, amount: 80 } }, at), /进行中的券不能改最低消费、减免金额或折扣/);
  assert.throws(() => voucherEdit(ongoing, { start: at - 3600 }, at), /不能改开始时间/);
  assert.throws(() => voucherEdit(ongoing, { end: at + 86400 }, at), /只能把结束时间延后/);
  assert.throws(() => voucherEdit(ongoing, { quantity: 90 }, at), /只能增加张数/);
  assert.throws(() => voucherEdit(ongoing, { name: '双十二券' }, at), /没有要改的内容/);
  assert.throws(() => voucherEdit({ ...ongoing, end: at - 1 }, { quantity: 300 }, at), /已结束/);

  const { s, space } = await setup(t);
  await publishSpace(s, space);
  const page = await s.marketing.overview();
  const coupon = page.campaigns.find(c => c.kind === 'voucher' && !c.ended && c.start < Date.now() / 1000)!;
  const edit = { plan: { kind: 'voucher', id: coupon.id }, action: 'edit', edit: { quantity: (coupon.quantity ?? 0) + 50, end: coupon.end + 86400 } };
  await assert.rejects(s.marketing.preview({ ...edit, edit: { voucher: { ...coupon.voucher!, minimum: coupon.voucher!.minimum + 1 } } }), /进行中的券不能改最低消费、减免金额或折扣/);
  const preview = await s.marketing.preview(edit);
  assert.ok(preview.token);
  const done = await s.marketing.apply({ ...edit, previewToken: preview.token, confirmed: true, requestId: confirm() }, 'op');
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.steps[0].name, '改券');
  const after = (await s.marketing.overview(true)).campaigns.find(c => c.kind === 'voucher' && c.id === coupon.id)!;
  assert.equal(after.quantity, (coupon.quantity ?? 0) + 50);
  assert.equal(after.end, coupon.end + 86400);
});

test('older listing SKUs are matched to the catalog by rules, and only an operator-confirmed match feeds costs', async (t) => {
  const { suggestSku, skuTokens } = await import('../src/cockpit-sku-map');
  const { skuParts } = await import('../src/cockpit-marketing-inventory');
  const host = (code: string, name: string, category: string, cost: number) => ({ code, name, optionName: name, family: 'YZ（WiFi、4G）', role: '主商品', category, cost });
  const products = [
    host('YZ3CTKRQ01-L', '太空人 2MP', '室内监控', 58), host('YZ3CQ01-L', '太空人 3MP', '室内监控', 58),
    host('YZ3CTJ36WI', '双摄太阳能 WiFi', '户外监控', 130.5), host('YZ3CTJ364g', '双摄太阳能 4G', '户外监控', 145.5),
    host('YZ3CTY03WI', '单摄太阳能 WiFi', '户外监控', 116.5), host('YZ7QD208-A43', '4.3英寸D208', '室内监控', 51),
    { code: '5C006112TC-0', name: '5米Type-C延长线：适用太空人', role: '配件', category: '配件', cost: null },
    { code: 'YZ3CSO32SD-2', name: '32GB 内存卡', optionName: '32GB', role: '配件', category: '内存卡', cost: 20 },
  ] as any[];
  assert.deepEqual(skuTokens("4.3' Inch Dashcam+32GB", "4.3'' Dashcam,Dash+32GB SD").options, ['32gb']);
  const robot = suggestSku('fortcamhub Astronaut Indoor CCTV Camera', '2MP Robot CCTV+Cord+32GB', '2MP Robot CCTV+Cord,🔥32GB', products);
  assert.deepEqual([robot.host?.code, ...robot.parts.map(p => p.code)], ['YZ3CTKRQ01-L', '5C006112TC-0', 'YZ3CSO32SD-2']);
  const solar = suggestSku('fortcamhub Solar Outdoor CCTV Camera 4G SIM or WiFi', 'Dual Lens 4G CCTV+32GB', '🔥Dual Lens 4G CCTV,32GB', products);
  assert.equal(solar.host?.code, 'YZ3CTJ364g', 'the folder name listing both versions does not blur WiFi and 4G');
  const plain = suggestSku('fortcamhub Solar Outdoor CCTV Camera 4G SIM or WiFi', 'WIFI Solar CCTV-CCTV+32GB', 'WIFI Solar CCTV,32GB', products);
  assert.equal(plain.host, undefined);
  assert.deepEqual(plain.hosts.map(h => h.code), ['YZ3CTJ36WI', 'YZ3CTY03WI'], 'ambiguous hosts go to AI as the only candidates');
  const outdoorRobot = suggestSku('fortcamhub 8MP Dual Lens WiFi CCTV Camera Outdoor', 'Robot-32GB-Cord', '2MP CCTV+Cord,CCTV+32GB', products);
  assert.deepEqual(outdoorRobot.hosts, [], 'an indoor host is never proposed for an outdoor listing');
  const bySku = new Map(products.map(p => [p.code, p]));
  const confirmed = (ids: string[], status: 'confirmed' | 'suggested' = 'confirmed') =>
    new Map([['2mp robot cctv+32gb', { ids, status, source: 'rule' as const, at: 0 }]]);
  assert.deepEqual(skuParts('2MP Robot CCTV+32GB', bySku, products, confirmed(['YZ3CTKRQ01-L', 'YZ3CSO32SD-2'], 'suggested')), []);
  assert.deepEqual(skuParts('2MP Robot CCTV+32GB', bySku, products, confirmed(['YZ3CTKRQ01-L', 'YZ3CSO32SD-2'])).map(p => p.code), ['YZ3CTKRQ01-L', 'YZ3CSO32SD-2']);
  assert.deepEqual(skuParts('2MP Robot CCTV+32GB', bySku, products, confirmed([])), [], 'confirmed as not in the catalog');

  const { s, space } = await setup(t);
  await publishSpace(s, space);
  const before = await s.marketing.skuMap();
  const row = before.rows[0];
  assert.equal(row.state, 'exact');
  const listing = (await s.marketing.overview()).links.find(link => link.itemId === row.itemId);
  assert.ok(listing?.image);
  assert.equal(row.image, listing.image);
  const accessory = before.products.find(p => p.role === '配件')!;
  await assert.rejects(async () => s.marketing.confirmSkuMap({ items: [{ sku: row.sku, ids: [accessory.code] }] }), /请先选主商品/);
  await assert.rejects(async () => s.marketing.confirmSkuMap({ items: [{ sku: row.sku, ids: ['missing'] }] }), /商品库里没有/);
  const after = s.marketing.confirmSkuMap({ items: [{ sku: row.sku, ids: [] }] });
  assert.equal((await after).rows.find(r => r.sku === row.sku)?.state, 'confirmed');
  const first = await s.marketing.suggestSkuMap();
  assert.equal(first.untried, 0);
  const base = '/api/v1/cockpit/commerce';
  assert.ok(allowsCommerceRoute('operator', 'POST', base + '/marketing/sku-map/confirm'));
  assert.ok(allowsCommerceRoute('finance', 'GET', base + '/marketing/sku-map'));
  assert.ok(!allowsCommerceRoute('finance', 'POST', base + '/marketing/sku-map/suggest'));
});

test('same option selection includes only unconfirmed siblings on the same listing', async () => {
  const {sameOptionSpecs} = await import('../src/cockpit-sku-map');
  const rows = [
    {itemId:1,modelId:1,name:'Black-16GB-Cord',state:'unmatched'},
    {itemId:1,modelId:2,name:'Black / No Card',state:'suggested'},
    {itemId:1,modelId:3,name:'Black-32GB',state:'confirmed'},
    {itemId:1,modelId:4,name:'Robot-16GB',state:'unmatched'},
    {itemId:2,modelId:5,name:'Black-32GB',state:'unmatched'},
  ];
  assert.deepEqual(sameOptionSpecs(rows[0],rows).map(row=>row.modelId),[2]);
});

test('same option confirmation keeps different accessories and leaves other listings alone', async t => {
  const {s} = await setup(t);
  const item = (id:number) => {
    const models = ['Black-16GB','Black-32GB','Robot-32GB'].map((model_name,i)=>({
      model_id:100+i, model_name, model_sku:model_name, original_price:1000, tier_index:[i],
    }));
    s.db.put('simulation/'+s.shop+'/item',String(id),{
      item_id:id,item_name:'Outdoor CCTV',item_status:'NORMAL',has_model:true,category_id:100,
      original_price:1000,models,
    });
  };
  item(501); item(502);
  const rows = (await s.marketing.confirmSkuMap({sameOption:{itemId:501,modelId:100,main:'robot3'}})).rows;
  assert.deepEqual(rows.find(r=>r.itemId===501 && r.modelId===100)?.ids,['robot3','card16']);
  assert.deepEqual(rows.find(r=>r.itemId===501 && r.modelId===101)?.ids,['robot3','card32']);
  assert.equal(rows.find(r=>r.itemId===501 && r.modelId===102)?.state,'unmatched');
  assert.equal(rows.find(r=>r.itemId===502 && r.modelId===100)?.state,'unmatched');
});

test('upcoming gift terms require confirmed preview and are read back through the simulator', async t => {
  const {s} = await setup(t);
  const platform = new SimulatedCommerce(s.db,s.shop);
  const start = hour(), end = start + 86400;
  const {add_on_deal_id:id} = await platform.post('add_on_deal/add_add_on_deal',{
    add_on_deal_name:'赠品模拟',start_time:start,end_time:end,promotion_type:1,
    purchase_min_spend:200,per_gift_num:1,promotion_purchase_limit:1,
  });
  const body = {action:'edit',plan:{kind:'gift',id},edit:{name:'调整赠品',minimum:350,end:end+3600}};
  const preview = await s.marketing.preview(body);
  await assert.rejects(s.marketing.apply({...body,requestId:confirm(),previewToken:preview.token},'op'),/确认/);
  const result = await s.marketing.apply({...body,requestId:confirm(),previewToken:preview.token,confirmed:true},'op');
  assert.equal(result.status,'done',result.error);
  const activity = (await s.marketing.overview(true)).campaigns.find(c=>c.kind==='gift' && c.id===id);
  assert.deepEqual([activity?.name,activity?.minimum,activity?.end],['调整赠品',350,end+3600]);
});
