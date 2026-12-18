import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { ShopSettings } from '../src/cockpit-phase-settings';
import { SimulatedCommerce } from '../src/cockpit-publish-simulation';
import { afterVoucher } from '../src/cockpit-publish-matrix';
import { syncVoucher } from '../src/cockpit-publish-receipts';

test('active store vouchers include unlimited percentage and exclude exhausted, future and ended offers', async t => {
  const now = Date.UTC(2026, 11, 8);
  t.mock.timers.enable({ apis: ['Date'], now });
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const platform = new SimulatedCommerce(db, 'demo');
  const settings = new ShopSettings(db, 'demo', platform);
  const starts = now / 1000 + 1800;
  await platform.post('voucher/add_voucher', {
    voucher_name: '明天全店券', voucher_type: 1, reward_type: 1, discount_amount: 200, min_basket_price: 0,
    start_time: starts, end_time: starts + 3600, current_usage: 1, usage_quantity: 2,
  });
  const ended = await platform.post('voucher/add_voucher', {
    voucher_name: '结束的商品券', voucher_type: 2, reward_type: 1, discount_amount: 100, min_basket_price: 0,
    start_time: now/1000 - 3600, end_time: now/1000, current_usage: 1, usage_quantity: 2,
  });
  await settings.refreshVouchers();
  const c = settings.read();
  const price = () => Math.min(539, ...settings.terms(settings.read()).map(v => afterVoucher(539, v)));
  assert.equal(price(), 485);
  assert.equal(c.platformVouchers?.find(v => v.platformId === 2702)?.disabledReason, '已领完');
  assert.equal(c.platformVouchers?.find(v => v.platformId === ended.voucher_id)?.disabledReason, '已结束');
  assert.deepEqual(c.coupons.filter(v => v.scope === 'shop').map(v => v.name).sort(), ['新店-10%', '明天全店券'].sort());
  await assert.rejects(settings.promotion({kind:'voucher',revision:0,platformId:2702}), /已领完/);
  await assert.rejects(settings.promotion({kind:'voucher',revision:0,platformId:ended.voucher_id}), /已结束/);
  t.mock.timers.setTime(starts * 1000);
  assert.equal(price(), 339);
  t.mock.timers.setTime((starts + 3600) * 1000);
  assert.equal(price(), 485);
});

test('registration reuses an existing product voucher and preserves its other items during verified update', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const platform = new SimulatedCommerce(db, 'demo');
  const settings = new ShopSettings(db, 'demo', platform);
  const posts: string[] = [];
  const tracked = { get: platform.get.bind(platform), post: async (path:string, body:any) => {
    posts.push(path);
    return platform.post(path, body);
  } };
  const c = await settings.promotion({kind:'voucher',revision:0,platformId:2703});
  const configured = settings.setDefaultPromotion({revision:c.revision, mode:'auto', discountId:null, voucherId:2703});
  const terms = settings.terms(configured);
  assert.deepEqual(terms.map(v => v.id).sort(),[2701,2703]);
  assert.equal(Math.min(...terms.map(v => afterVoucher(539,v))),458);
  for (const v of terms) {
    const receipt = await syncVoucher(tracked,v.id,56789,true,{},()=>{});
    if (v.scope === 'group') assert.deepEqual(receipt.itemIds,[71,73,56789]);
    else assert.equal(receipt.itemIds,undefined);
  }
  assert.deepEqual(posts,['voucher/update_voucher']);
  assert.deepEqual((await settings.promotion({kind:'voucher',revision:configured.revision,platformId:2703})).revision,configured.revision);
  assert.deepEqual(db.get<any>('phase-config','demo').coupons.map((v:any)=>v.id),[2703]);

  const expiredAtWrite = await syncVoucher({
    ...tracked, get: async (path,q) => {
      const v = await platform.get(path,q);
      if (path === 'voucher/get_voucher') delete v.current_usage;
      return v;
    },
  },2702,56789,true,{},()=>{});
  assert.equal(expiredAtWrite.disabledReason,'已领完');
  assert.deepEqual(posts,['voucher/update_voucher']);
});

test('partial platform summaries hydrate missing fields; a read failure drops stale pricing until recovered', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const platform = new SimulatedCommerce(db, 'demo');
  let broken = false;
  const settings = new ShopSettings(db, 'demo', {
    post: platform.post.bind(platform),
    get: async (path, q) => {
      if (broken) throw Error('test read failed');
      const result = await platform.get(path,q);
      return path.endsWith('_list') ? {voucher_list:result.voucher_list.map((v:any)=>({voucher_id:v.voucher_id}))} : result;
    },
  });
  await settings.refreshVouchers();
  assert.equal(settings.terms(settings.read()).length,1);
  broken = true;
  await settings.refreshVouchers();
  assert.equal(settings.read().voucherReadError,'店铺优惠券读取失败，到手价未含店铺券');
  assert.deepEqual(settings.terms(settings.read()),[]);
  broken = false;
  await settings.refreshVouchers();
  assert.equal(settings.read().voucherReadError,undefined);
  const now = Math.floor(Date.now()/1000);
  const local = await settings.promotion({kind:'voucher',scope:'shop',name:'已有绑定的计划',revision:0,
    start:now-90,end:now+3600,quantity:100,voucher:{minimum:0,percent:0,amount:20,cap:0}});
  db.put('phase-voucher/demo',String(local.shopVoucherId),2701);
  assert.deepEqual(settings.terms(settings.read()).map(v=>[v.id,v.percent]),[[local.shopVoucherId,0.10]]);
});
