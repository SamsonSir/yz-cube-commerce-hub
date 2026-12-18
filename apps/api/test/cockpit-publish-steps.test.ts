import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { CommerceStore } from '../src/cockpit-catalog-store';
import type { Listing } from '../src/cockpit-commerce-types';
import { PublishQueue, publishProgress } from '../src/cockpit-publish';
import type { Platform } from '../src/cockpit-publish-platform';
import { PlatformWriteError } from '../src/shopee-client';
import { SimulatedCommerce } from '../src/cockpit-publish-simulation';

async function setup(t: TestContext, count = 1, image = async (key: string) => 'upload-' + key) {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const sim = new SimulatedCommerce(db, 'sim-ph');
  const posts: string[] = [];
  const platform: Platform = {
    get: (path, q) => sim.get(path, q),
    post: (path, body) => { posts.push(path); return sim.post(path, body); },
  };
  const queue = new PublishQueue(db, { platform: () => platform, image: (_, key) => image(key) });
  const newDiscount = async () => Number((await sim.post('discount/add_discount', { discount_name: 'Activity' })).discount_id);
  const newVoucher = async (type: number, items: number[]) => Number((await sim.post('voucher/add_voucher', {
    voucher_type: type, item_id_list: items, discount_amount: 30,
  })).voucher_id);
  const discount = await newDiscount();
  const shopVoucher = await newVoucher(1, []);
  const productVoucher = await newVoucher(2, [61, 63]);
  const d: Listing = {
    shop: 'sim-ph', category: 'group-A', categoryId: 1001, logisticId: 7001,
    name: 'Indoor Home Security Camera', description: 'Camera and accessories',
    tierNames: ['Model', 'Package'],
    attributes: [{ attribute_id: 1, attribute_value_list: [{ value_id: 0, original_value_name: 'ABS' }] }],
    discount, vouchers: [shopVoucher, productVoucher],
    rows: Array.from({ length: count }, (_, i) => ({
      main: 'CAM-' + Math.floor(i / 20), parts: [], sku: 'SKU-' + i,
      options: ['Model ' + Math.floor(i / 20), 'Package ' + i % 20],
      enabled: true, stock: 50, limit: 0, cost: 25, weight: 0.5 + i / 100, base: 539 + i,
      original: 1079 + i * 2, promo: 539 + i, image: 'white-' + Math.floor(i / 20),
    })),
  };
  const enqueue = () => queue.enqueue('step-retry-test-001', 'tester', d, 'cover', ['detail1'], ['detail1']);
  const countPosts = (path: string) => posts.filter((p) => p === path).length;
  return { db, sim, platform, queue, posts, d, enqueue, newDiscount, newVoucher, discount, shopVoucher, productVoucher, countPosts };
}
test('publish automatically rereads stale models after initializing variations', async (t) => {
  const f = await setup(t);
  f.d.keepUnlisted = true;
  const get = f.platform.get;
  let readsAfterInit = 0;
  f.platform.get = (path, query) => {
    if (path === 'product/get_model_list' && f.countPosts('product/init_tier_variation')) {
      readsAfterInit++;
      if (readsAfterInit === 1) return Promise.resolve({ model: [], standardise_tier_variation: [] });
    }
    return get(path, query);
  };

  const done = await f.queue.run(f.enqueue().id);
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.receipts?.status, 'UNLIST');
  assert.equal(done.receipts?.models?.length, 1);
  assert.equal(f.countPosts('product/init_tier_variation'), 1);
  assert.equal(readsAfterInit, 2);
});

test('create retry refreshes logistics and stale image IDs in the Shopee PH payload', async (t) => {
  let retry = false;
  const refreshed: string[] = [];
  const f = await setup(t, 1, async (key) => {
    if (retry) refreshed.push(key);
    return retry && key === 'detail1' ? 'corrected-detail1' : 'upload-' + key;
  });
  const get = f.platform.get;
  const post = f.platform.post;
  const requests: Exclude<Parameters<Platform['post']>[1], FormData>[] = [];
  let logisticsReads = 0;
  f.platform.get = (path, query) => {
    if (path !== 'logistics/get_channel_list') return get(path, query);
    logisticsReads++;
    const child = { logistics_channel_id: 40066, mask_channel_id: 4000, enabled: true };
    return Promise.resolve({ logistics_channel_list: logisticsReads === 1 ? [child] : [
      { logistics_channel_id: 40029, mask_channel_id: 0, enabled: true },
      { logistics_channel_id: 4000, mask_channel_id: '0', enabled: true },
      child,
      { logistics_channel_id: 40088, mask_channel_id: 0, enabled: false },
    ] });
  };
  f.platform.post = async (path, body) => {
    if (path === 'product/add_item') {
      assert.ok(!(body instanceof FormData));
      requests.push(body);
      if (requests.length === 1) throw new PlatformWriteError(false, 'invalid logistics');
    }
    return post(path, body);
  };
  const id = f.enqueue().id;
  const failed = await f.queue.run(id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.step, 'create');
  assert.equal(logisticsReads, 1);
  assert.deepEqual(requests[0].logistic_info, [{ logistic_id: 40066, enabled: true }]);

  assert.equal(failed.images.detail1, 'upload-detail1');
  retry = true;
  let done = await f.queue.run(id);
  if (done.status === 'waiting') done = await f.queue.run(id);
  assert.equal(done.status, 'done', done.error);
  assert.equal(logisticsReads, 2);
  assert.equal(requests.length, 2);
  assert.deepEqual(refreshed, ['cover', 'detail1', 'white-0']);
  assert.equal(done.images.detail1, 'corrected-detail1');
  const payload = requests[1];
  assert.deepEqual(payload.logistic_info, [
    { logistic_id: 40029, enabled: true }, { logistic_id: 4000, enabled: true },
  ]);
  assert.deepEqual(payload.brand, { brand_id: 0, original_brand_name: 'NoBrand' });
  assert.equal(payload.condition, 'NEW');
  assert.equal(payload.item_status, 'UNLIST');
  assert.equal(payload.description_type, 'extended');
  assert.deepEqual(payload.description_info.extended_description.field_list, [
    { field_type: 'text', text: f.d.description },
    { field_type: 'image', image_info: { image_id: 'corrected-detail1' } },
  ]);
  assert.deepEqual(done.receipts?.logistics, [40029, 4000]);
});

for (const step of [1, 2, 3] as const) {
  test('publish step ' + step + ' restarts at failed checkpoint with immutable verified receipts', async (t) => {
    const f = await setup(t, 40);
    f.sim.failNext(step);
    const id = f.enqueue().id;
    let failed = await f.queue.run(id);
    if (failed.status === 'waiting') failed = await f.queue.run(id);
    assert.equal(failed.status, 'failed');
    const progress = publishProgress(failed);
    assert.equal(progress[step - 1].state, 'failed');
    assert.match(progress[step - 1].message, /失败 · .*超时/);
    assert.ok(progress.slice(0, step - 1).every((s) => s.state === 'done'));
    const checkpoint = failed.item;
    let done = await f.queue.run(id);
    if (done.status === 'waiting') done = await f.queue.run(id);
    assert.equal(done.status, 'done', done.error);
    assert.equal(done.item, checkpoint);
    assert.equal(f.countPosts('product/add_item'), 1);
    assert.equal(f.countPosts('product/unlist_item'), 1);
    assert.equal(f.countPosts('discount/add_discount_item'), step === 2 ? 2 : 1);
    assert.equal(f.countPosts('voucher/update_voucher'), step === 3 ? 2 : 1);
    assert.deepEqual(done.receipts?.logistics, [7001, 7002]);
    const base = (await f.sim.get('product/get_item_base_info', { item_id_list: done.item })).item_list[0];
    assert.deepEqual(base.logistic_info.map((l: any) => l.logistic_id), [7001, 7002]);
    assert.equal(base.brand.brand_id, 0);
    assert.equal(base.weight, 0.89);
    assert.ok(!('days_to_ship' in base));
    assert.deepEqual(base.image.image_id_list, ['upload-cover','upload-detail1']);
    const tiers = base.standardise_tier_variation;
    assert.deepEqual(tiers.map((v: any) => v.variation_name), ['Model','Package']);
    assert.deepEqual(tiers[0].variation_option_list.map((v: any) => v.image_id), ['upload-white-0', 'upload-white-1']);
    assert.ok(tiers[1].variation_option_list.every((v: any) => !v.image_id));
    assert.equal(done.receipts?.models?.length, 40);
    assert.equal(done.receipts?.discount?.models.length, 40);
    assert.deepEqual(done.receipts?.discount?.models.map((r) => r.promo), f.d.rows.map((r) => r.promo));
    assert.deepEqual(Object.values(done.estimated!), f.d.rows.map((r) => r.promo - 30));
    assert.deepEqual(done.receipts?.vouchers?.[1].itemIds, [61,63,done.item]);
  });
}

test('original-only publishing verifies original models and skips both promotion steps without platform writes', async t => {
  const f = await setup(t);
  f.d.promotionMode = 'original';
  f.d.discount = null;
  f.d.vouchers = [];
  const id = f.enqueue().id;
  await f.queue.run(id);
  const done = await f.queue.run(id);
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual(done.receipts?.skipped, {discount:'不参加活动', voucher:'不参加活动', gift:'不参加活动', addon:'不参加活动'});
  assert.equal(done.receipts?.models?.[0].original, f.d.rows[0].original);
  assert.deepEqual(done.estimated, {'SKU-0':f.d.rows[0].original});
  assert.equal(f.posts.filter(path => /^(discount|voucher)\//.test(path)).length, 0);
  assert.deepEqual(publishProgress(done).map(s => s.name), ['上架','不参加活动','不参加活动','不参加活动','不参加活动']);
});

test('automatic coupon without a discount skips step two and applies voucher terms to the original price', async t => {
  const f = await setup(t);
  f.d.promotionMode = 'auto';
  f.d.discount = null;
  const id = f.enqueue().id;
  await f.queue.run(id);
  const done = await f.queue.run(id);
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual(done.receipts?.skipped, {discount:'不参加活动', gift:'不参加活动', addon:'不参加活动'});
  assert.equal(f.countPosts('discount/add_discount_item'), 0);
  assert.equal(f.countPosts('voucher/update_voucher'), 1);
  assert.equal(done.estimated?.['SKU-0'], f.d.rows[0].original - 30);
});

test('a voucher that drops an unrelated item cannot be marked successful on a repeated read', async (t) => {
  const f = await setup(t);
  const id = f.enqueue().id;
  const save = f.platform.post;
  f.platform.post = (p, b) => p === 'voucher/update_voucher'
    ? save(p, {...b, item_id_list: [1000, 63]}) : save(p, b);
  await f.queue.run(id);
  const result = await f.queue.run(id);
  assert.equal(result.status, 'failed');
  assert.equal(result.step, 'voucher');
  assert.match(result.error, /回读/);
  assert.equal((await f.queue.run(id)).status, 'failed');
  assert.equal(f.countPosts('discount/add_discount_item'), 1);
});

test('all-shop voucher completes without writing membership and enqueue freezes in one transaction', async (t) => {
  const f = await setup(t);
  f.d.vouchers = [f.shopVoucher];
  const id = 'rollback-freeze-01';
  assert.throws(() => f.queue.enqueue(id, 'tester', f.d, 'cover', [], [], () => { throw Error('failed freeze'); }));
  assert.equal(f.db.get('job', id), undefined);
  f.queue.enqueue(id, 'tester', f.d, 'cover', [], [], () => f.db.put('snapshot', id, true));
  assert.equal(f.db.get('snapshot', id), true);
  await f.queue.run(id);
  const done = await f.queue.run(id);
  assert.equal(done.status, 'done', done.error);
  assert.equal(f.countPosts('voucher/update_voucher'), 0);
  assert.equal(done.receipts?.vouchers?.[0].type, 1);
});

test('step ③ rereads shop offers after review and retries list/scope errors without editing the shop voucher', async t => {
  const now = Date.UTC(2026, 11, 8);
  t.mock.timers.enable({ apis: ['Date'], now });
  const f = await setup(t);
  const { ShopSettings } = await import('../src/cockpit-phase-settings');
  const settings = new ShopSettings(f.db, f.d.shop, f.platform);
  const starts = now / 1000 + 60;
  const { voucher_id: upcoming } = await f.sim.post('voucher/add_voucher', {
    voucher_name: '新全店券', voucher_type: 1, discount_amount: 95, start_time: starts, end_time: starts + 3600,
  });
  await settings.refreshVouchers();
  const offerIds = () => settings.terms(settings.read()).map(v => v.id);
  assert.ok(!offerIds().includes(upcoming));
  f.d.vouchers = [2701];
  f.d.voucherTypes = {2701: 1};
  const queue = new PublishQueue(f.db, {
    platform: () => f.platform, image: async () => 'image',
    activeShopVouchers: async () => {
      await settings.refreshVouchers();
      if (settings.read().voucherReadError) throw Error(settings.read().voucherReadError);
      return offerIds();
    },
  });
  const id = queue.enqueue('time-coupon-offers', 'tester', f.d, 'cover', [], []).id;
  assert.equal((await queue.run(id)).status, 'waiting');
  t.mock.timers.setTime((starts + 1) * 1000);
  await f.sim.post('voucher/update_voucher', {voucher_id:2701, current_usage:1000});
  await f.sim.post('voucher/update_voucher', {voucher_id:f.shopVoucher, current_usage:100});
  const get = f.platform.get;
  let brokenList = true, wrongType = true;
  f.platform.get = async (path,q) => {
    if (brokenList && path === 'voucher/get_voucher_list') throw Error('模拟列表读取失败');
    const result = await get(path,q);
    return wrongType && path === 'voucher/get_voucher' && q?.voucher_id === upcoming
      ? {...result,voucher_type:2,item_id_list:[]} : result;
  };
  const failed = await queue.run(id);
  assert.equal(failed.step,'voucher');
  assert.match(failed.error,/店铺优惠券读取失败/);
  brokenList = false;
  assert.match((await queue.run(id)).error,/适用范围回读不一致/);
  wrongType = false;
  const done = await queue.run(id);
  assert.equal(done.status,'done',done.error);
  assert.deepEqual(done.receipts?.vouchers?.map(v => [v.id,v.type]),[[upcoming,1]]);
  assert.deepEqual(done.estimated,{'SKU-0':444});
  assert.equal(f.countPosts('voucher/update_voucher'),0);
  assert.equal(f.countPosts('product/add_item'),1);
});

test('discount created only after NORMAL, found after lost receipt, and reused by subsequent links', async (t) => {
  const f = await setup(t);
  const { ShopSettings } = await import('../src/cockpit-phase-settings');
  const settings = new ShopSettings(f.db, 'sim-ph', f.platform);
  const now = Math.floor(Date.now()/1000);
  const config = await settings.promotion({
    revision: 0, kind: 'discount', name: 'Camera activity', start: now - 60, end: now + 86400,
  });
  const planned = config.discounts[0];
  assert.equal(planned.platformId, null);
  assert.ok(planned.id < 0);
  assert.equal(f.countPosts('discount/add_discount'), 0);
  f.d.discount = planned.id;
  f.d.discountPlan = planned.plan;
  const first = f.enqueue();
  assert.equal((await f.queue.run(first.id)).status, 'waiting');
  assert.equal(f.countPosts('discount/add_discount'), 0);
  const post = f.platform.post;
  let lose = true;
  f.platform.post = async (path, body) => {
    const response = await post(path, body);
    if (path === 'discount/add_discount' && lose) { lose = false; throw Error('模拟活动创建回执丢失'); }
    return response;
  };
  const failed = await f.queue.run(first.id);
  assert.equal(failed.step, 'discount');
  assert.equal(failed.status, 'failed');
  const restored = new PublishQueue(f.db,{platform:()=>f.platform,image:async()=>'image'});
  const done = await restored.run(first.id);
  assert.equal(done.status, 'done', done.error);
  assert.equal(f.countPosts('discount/add_discount'), 1);
  assert.equal(settings.read().discounts[0].platformId, done.discountId);
  assert.ok((await settings.availableDiscounts()).some(d=>d.platformId===done.discountId && d.name==='Camera activity'));
  const second = restored.enqueue('reuse-activity-in-group','tester',{...f.d,linkId:'second-link'},'cover',[],[]);
  await restored.run(second.id);
  assert.equal((await restored.run(second.id)).discountId, done.discountId);
  assert.equal(f.countPosts('discount/add_discount'), 1);
  const existing = await f.sim.post('discount/add_discount',{discount_name:'Other', start_time:now-60, end_time:now+86400});
  const more = await settings.promotion({revision:config.revision,kind:'discount',platformId:existing.discount_id});
  assert.equal(more.discounts.at(-1)?.id, existing.discount_id);
  assert.equal(f.countPosts('discount/add_discount'), 1);
});

test('review step retries short read-back lag when Shopee briefly reports stale UNLIST right after unlist_item(false)', async (t) => {
  const f = await setup(t);
  let unlistSent = false;
  let staleReads = 0;
  const origPost = f.platform.post;
  const origGet = f.platform.get;
  f.platform.post = async (path, body) => {
    const res = await origPost(path, body);
    if (path === 'product/unlist_item') unlistSent = true;
    return res;
  };
  f.platform.get = async (path, query) => {
    const res = await origGet(path, query);
    if (unlistSent && path === 'product/get_item_base_info' && staleReads < 2) {
      staleReads++;
      return {
        ...res,
        item_list: (res.item_list || []).map((it: any) => ({ ...it, item_status: 'UNLIST' })),
      };
    }
    return res;
  };
  const job = f.enqueue();
  let state = await f.queue.run(job.id);
  if (state.status === 'waiting') state = await f.queue.run(job.id);
  assert.equal(state.status, 'done', state.error);
  assert.equal(staleReads, 2);
  assert.equal(f.countPosts('product/unlist_item'), 1);
  assert.equal(f.countPosts('product/add_item'), 1);
});
