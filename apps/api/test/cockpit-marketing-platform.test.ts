import {test, type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {CommerceStore} from '../src/cockpit-catalog-store';
import {SimulatedCommerce} from '../src/cockpit-publish-simulation';
import {applyMarketing,discountConflicts,endMarketing,listMarketing,readMarketing,removeMarketing,
  validateMarketingPlan,type MarketingPlan,type MarketingKind} from '../src/cockpit-marketing-platform';
import {liveCommercePlatform} from '../src/cockpit-commerce-live';
import type {Platform,Data} from '../src/cockpit-publish-platform';
import type {Shops} from '../src/shops';
import {PlatformWriteError} from '../src/shopee-client';

function fixture(t:TestContext) {
  const db = new CommerceStore(':memory:');
  t.after(()=>db.close());
  const shop = '77', sim = new SimulatedCommerce(db,shop);
  const now = Math.floor(Date.now()/1000);
  const make = (kind:MarketingKind):MarketingPlan => {
    const plan = {kind,name:'synthetic '+kind,start:now-5,end:now+4000};
    if (kind === 'voucher') return {...plan,scope:'product',voucher:{minimum:100,amount:5,percent:0,cap:0},quantity:30};
    if (kind === 'gift' || kind === 'addon') return {...plan,minimum:500,giftCount:2,sub:{itemId:88,modelId:99,limit:2,price:kind==='gift'?0:29}};
    return plan;
  };
  const members = [{itemId:33,models:[{modelId:331,price:2199},{modelId:332,price:1999}]}];
  return {db,shop,sim,make,members,now};
}
for (const kind of ['discount','voucher','gift','addon'] as const) {
  test(kind + ' campaign reads created terms, model membership, removal and early end from the platform',async t => {
    const {db,shop,sim,make,members} = fixture(t);
    const created = await applyMarketing(db,shop,sim,make(kind),members,'op-a');
    assert.deepEqual(created.itemIds,[33]);
    if (kind === 'discount') assert.deepEqual(created.members,members);
    if (kind === 'gift' || kind === 'addon') assert.deepEqual(created.subs,[make(kind).sub]);
    // Repeating a confirmed operation adopts the platform record and its member list.
    assert.equal((await applyMarketing(db,shop,sim,make(kind),members,'op-a')).id,created.id);
    const listed = (await listMarketing(sim)).filter(a => a.kind===kind && a.name.startsWith('synthetic'));
    assert.equal(listed.length,1);
    assert.deepEqual(listed[0],created);
    const added = await applyMarketing(db,shop,sim,{kind,id:created.id},[{...members[0],itemId:34}],'op-b');
    assert.deepEqual(added.itemIds,[33,34]);
    const removed = await removeMarketing(sim,kind,created.id,[33]);
    assert.deepEqual(removed.itemIds,[34]);
    assert.equal((await endMarketing(sim,kind,created.id)).ended,true);
  });
}
test('discount collision uses overlapping dates and updates only the confirmed campaign model prices',async t => {
  const {db,shop,sim,make,members,now} = fixture(t);
  const d = await applyMarketing(db,shop,sim,make('discount'),members,'op-a');
  assert.deepEqual(await discountConflicts(sim,[33,44],now,now+2000),[{id:d.id,name:d.name,itemIds:[33]}]);
  assert.deepEqual(await discountConflicts(sim,[33],d.end,d.end+3000),[]);
  const different = [{itemId:33,models:[{modelId:332,price:1229},{modelId:331,price:1529}]}];
  assert.deepEqual((await applyMarketing(db,shop,sim,{kind:'discount',id:d.id},different,'op-b')).members,different);
  await assert.rejects(applyMarketing(db,shop,sim,make('discount'),members,'other'),/同时段/);
});
test('uncertain create receipt is recovered by its shop marker; wrong accessory terms stop before completion',async t => {
  const {db,shop,sim,make,members} = fixture(t);
  let lost = true, creates = 0;
  const transport:Platform = {get:sim.get.bind(sim),async post(path,body) {
    const response = await sim.post(path,body);
    if (path === 'add_on_deal/add_add_on_deal') {
      creates++;
      if (lost) { lost=false; throw new PlatformWriteError(true,'连接中断'); }
    }
    return response;
  }};
  await assert.rejects(applyMarketing(db,shop,transport,make('gift'),members,'stable'));
  const r = await applyMarketing(db,shop,transport,make('gift'),members,'stable');
  assert.equal(creates,1);
  assert.equal(r.subs[0].price,0);
  const wrong = {...make('gift'),id:r.id,sub:{...r.subs[0],limit:99}};
  await assert.rejects(applyMarketing(db,shop,sim,wrong,members,'wrong'),/不一致/);
  assert.throws(()=>validateMarketingPlan({...make('gift'),giftCount:0}));
});
test('marketing readback rejects partial item lists and detects loss of voucher members after uncertain update',async t => {
  const {db,shop,sim,members} = fixture(t);
  const p:Platform = {get:sim.get.bind(sim),async post(path,b) {
    if (path === 'voucher/update_voucher') {
      await sim.post(path,{...(b as Data),item_id_list:[33]});
      throw new PlatformWriteError(true,'更新结果待确认');
    }
    return sim.post(path,b);
  }};
  const plan:MarketingPlan = {kind:'voucher',id:2703};
  await assert.rejects(applyMarketing(db,shop,p,plan,members,'stable'));
  await assert.rejects(applyMarketing(db,shop,p,plan,members,'stable'),/原有商品/);
  const partial:Platform = {get:async () => ({add_on_deal_id:123,promotion_type:1}),post:sim.post.bind(sim)};
  await assert.rejects(readMarketing(partial,'gift',123),/回读不完整/);
});
test('live marketing purpose can read add-on detail with writes disabled and excludes product mutation',async t => {
  const env={COCKPIT_COMMERCE_SHOP_ID:'77',COCKPIT_ORDER_APP_ID:'app',COCKPIT_COMMERCE_LIVE_WRITE:'false'};
  for (const [k,v] of Object.entries(env)) {
    const old=process.env[k];
    t.after(()=>{ if(old===undefined) delete process.env[k]; else process.env[k]=old; });
    process.env[k]=v;
  }
  const calls:string[]=[];
  const shops={list:async()=>[{appId:'app',environment:'live',shopId:'77',region:'PH',status:'CONNECTED',id:'test'}],
    read:async(_id:string,_actor:string,path:string)=>{calls.push(path);return {};},
    write:async(_id:string,_actor:string,path:string)=>{calls.push(path);return {};}} as unknown as Shops;
  const platform=liveCommercePlatform(shops,'77','operator','marketing');
  await platform.get('add_on_deal/get_add_on_deal',{add_on_deal_id:12});
  await assert.rejects(platform.post('add_on_deal/end_add_on_deal',{}),e=>e instanceof PlatformWriteError && e.reason.includes('真实上架未开启'));
  process.env.COCKPIT_COMMERCE_LIVE_WRITE='true';
  await assert.rejects(platform.post('product/update_item',{}));
  await platform.post('add_on_deal/end_add_on_deal',{add_on_deal_id:12});
  assert.deepEqual(calls,['/api/v2/add_on_deal/get_add_on_deal','/api/v2/add_on_deal/end_add_on_deal']);
});
