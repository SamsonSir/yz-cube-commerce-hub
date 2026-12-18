import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cockpitReadQuery} from '../src/cockpit-bridge';
import {liveOrder} from '../src/cockpit-live';
test('bridge accepts bounded reads only, cannot become a URL or write proxy',()=>{
 const q=cockpitReadQuery('get_order_list',{time_range_field:'create_time',time_from:'100',time_to:'200',page_size:'100'});assert.equal(q.path,'/api/v2/order/get_order_list');assert.throws(()=>cockpitReadQuery('update_budget',{}));assert.throws(()=>cockpitReadQuery('get_order_detail',{order_sn_list:'ABC123',url:'https://attacker.invalid'}));assert.throws(()=>cockpitReadQuery('get_order_list',{time_range_field:'create_time',time_from:'1',time_to:'9999999'}));assert.throws(()=>cockpitReadQuery('get_order_detail',{order_sn_list:'../token'}));assert.throws(()=>cockpitReadQuery('get_escrow_detail',{}));
});
test('live orders preserve actual dates and unknown finance; buyer-paid is never net revenue',()=>{
 const raw={order_sn:'REAL12345',create_time:1793448000,currency:'PHP',order_status:'COMPLETED',total_amount:123.4,item_list:[]},shop={shopName:'Real shop',region:'PH',shopId:'123'};const o=liveOrder(raw,shop);assert.equal(o.buyerPaid,12340);assert.equal(o.gross,null);assert.equal(o.refund,null);assert.equal(o.net,null);assert.equal(o.rawEscrow,null);assert.ok(o.date.startsWith('2026-'));
 const detail=liveOrder(raw,shop,{order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:80,seller_return_refund:-20}});assert.equal(detail.gross,10000);assert.equal(detail.refund,2000);assert.equal(detail.net,8000);
});
test('order lists omit raw customer and financial payloads; detail stays a separate authenticated read',async()=>{
 const {listOrder}=await import('../src/cockpit-live');const raw={order_sn:'LEAN12345',order_status:'COMPLETED',create_time:1793448000,total_amount:100,item_list:[]};
 const row=listOrder(liveOrder(raw,{id:'conn',shopId:'1',shopName:'S',region:'PH'},{order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:100}},[],true));assert.equal(row.net,10000);assert.equal('rawOrder' in row,false);assert.equal('rawEscrow' in row,false);assert.equal('rawReturns' in row,false);
});

test('campaign list is lean while authenticated detail retains hourly and product data',async()=>{
 const {CockpitLiveController}=await import('../src/cockpit-live');const {mkdirSync,mkdtempSync}=await import('node:fs');const {resolve}=await import('node:path');const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});process.env.COCKPIT_STATE_FILE=resolve(mkdtempSync(resolve(root,'lean-campaign-')),'state.json');
 const oldAds=process.env.COCKPIT_ADS_APP_ID,oldErp=process.env.COCKPIT_ORDER_APP_ID;process.env.COCKPIT_ADS_APP_ID='ads';process.env.COCKPIT_ORDER_APP_ID='erp';
 const shops=[{id:'ads-connection',appId:'ads',shopId:'1',shopName:'S',region:'PH'},{id:'erp-connection',appId:'erp',shopId:'1',shopName:'S',region:'PH'}],campaign={id:'1:123',platformId:'123',connectionId:'ads-connection',periodHistorical:true,date:'2026-11-20',name:'A',shop:'S',market:'PH',currency:'PHP',status:'ongoing',type:'manual',budget:10000,productIds:[1],spend:100,gmv:200,roas:2,previousHourSpend:null,hourSpend:null,previousRoas:null,historical:false,hours:[{hour:1,spend:100}],products:[{id:1,name:'Product'}]};
 const c=new CockpitLiveController({shops:async()=>shops,me:async()=>({id:'admin',email:'admin@example.com'})} as any,{ads:async()=>({campaigns:[campaign,{...campaign,id:'1:456',platformId:'456',status:'paused'},{...campaign,id:'1:789',platformId:'789',status:'unknown'}],issues:[],complete:true,at:'2026-11-20'}),status:()=>null} as any,{list:()=>[]} as any),req={sessionId:'s'} as any;
 try{const list=await c.workbench(req,{});assert.equal(list.campaigns.length,1);assert.equal(list.trendWarming,false);assert.equal('hours' in list.campaigns[0],false);assert.deepEqual(list.campaigns[0].products,[{id:1,name:'Product',image:undefined}]);const d=await c.campaignDetail(req,'123',{connection:'ads-connection',from:'2026-11-20',to:'2026-11-20'});assert.equal(d.hours?.length,1);assert.equal(d.products?.length,1);await assert.rejects(()=>c.campaignDetail(req,'123',{connection:'not-owned'}),/已授权/);}finally{if(oldAds===undefined)delete process.env.COCKPIT_ADS_APP_ID;else process.env.COCKPIT_ADS_APP_ID=oldAds;if(oldErp===undefined)delete process.env.COCKPIT_ORDER_APP_ID;else process.env.COCKPIT_ORDER_APP_ID=oldErp;}
});

test('order thumbnail projection keeps real image and SKU, excludes buyer payload, and never invents missing images',async()=>{
 const {listOrder}=await import('../src/cockpit-live');const raw={order_sn:'IMG12345',create_time:1793448000,currency:'PHP',order_status:'COMPLETED',buyer_username:'private',item_list:[{item_id:1,model_id:2,item_name:'Camera',model_sku:'SKU-A',model_quantity_purchased:2,image_info:{image_url:'https://cf.shopee.ph/file/real_tn'}},{item_id:3,item_name:'No image'},{item_id:4,image_info:{image_url:'javascript:bad'}}]};
 const row=listOrder(liveOrder(raw,{shopName:'S',region:'PH',shopId:'1'}));assert.equal(row.items.length,3);assert.equal(row.items[0].image,'https://cf.shopee.ph/file/real_tn');assert.equal(row.items[0].quantity,2);assert.equal(row.items[0].sku,'SKU-A');assert.equal(row.items[1].image,null);assert.equal(row.items[2].image,null);assert.equal(JSON.stringify(row).includes('buyer_username'),false);
});

test('saved rules and alerts load without platform reports and respect the authorized shop and date',async()=>{
 const {CockpitLiveController}=await import('../src/cockpit-live');
 const {initialState}=await import('../src/cockpit-workbench');
 const {mkdirSync,mkdtempSync,writeFileSync}=await import('node:fs');
 const {resolve}=await import('node:path');
 const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});
 const previous=process.env.COCKPIT_STATE_FILE;
 process.env.COCKPIT_STATE_FILE=resolve(mkdtempSync(resolve(root,'saved-lists-')),'state.json');
 try{
  const state=initialState(),shop={id:'ads-A',shopId:'1',shopName:'A',region:'PH',appId:process.env.COCKPIT_ADS_APP_ID};
  for(const [id,shopId,date] of [['mine','1','2026-12-08'],['old','1','2026-12-07'],['other','11','2026-12-08']]){
   state.rules.push({...state.rules[0],id,campaignId:shopId+':'+id});
   state.events[id]={id,source:'live',campaignId:shopId+':'+id,campaignName:id,shop:shopId,currency:'PHP',date,reasons:['记录']};
  }
  writeFileSync(process.env.COCKPIT_STATE_FILE,JSON.stringify(state));
  const controller=new CockpitLiveController({shops:async()=>[shop],me:async()=>({id:'operator'})} as any,{campaignDirectory:()=>[{id:'1:mine',type:'manual',productIds:[123],productImage:'https://example.com/product.jpg'}]} as any,{} as any);
  for(const section of ['rules','alerts']){
   const result=await controller.workbench({sessionId:'s',cockpitScope:{role:'operator'}} as any,{section,from:'2026-12-08',to:'2026-12-08'});
   assert.deepEqual(result.alerts.map(e=>e.id),section==='rules'?[]:['mine']);
   if(section==='alerts'){
    assert.equal(result.alerts[0].campaignType,'manual');
    assert.deepEqual(result.alerts[0].productIds,[123]);
    assert.equal(result.alerts[0].productImage,'https://example.com/product.jpg');
   }
   assert.deepEqual(result.rules.map(r=>r.id),['default','mine','old']);
   assert.equal(result.performancePending,false);
  }
  const req={sessionId:'s',cockpitScope:{role:'operator',name:'运营'}} as any;
  await assert.rejects(()=>controller.write(req,{action:'handle',version:0,alertId:'other',note:'越权'}),/不能处理/);
  assert.equal((await controller.write(req,{action:'handle',version:0,alertId:'old',note:'已核对'})).ok,true);
 }finally{if(previous===undefined)delete process.env.COCKPIT_STATE_FILE;else process.env.COCKPIT_STATE_FILE=previous;}
});

test('finance plan comparison reads only the selected shop, retains partial spend, and enforces scope',async()=>{
 const {CockpitLiveController}=await import('../src/cockpit-live');
 const stores=['A','B'].flatMap(shop=>[
  {id:'erp-'+shop,shopId:shop,shopName:shop,appId:process.env.COCKPIT_ORDER_APP_ID,region:'PH'},
  {id:'ads-'+shop,shopId:shop,shopName:shop,appId:process.env.COCKPIT_ADS_APP_ID,region:'PH'}]);
 const read:string[]=[];
 const controller=new CockpitLiveController({shops:async()=>stores} as any,{
  ads:async(shop:any)=>{read.push(shop.shopId);return {campaigns:[{spend:854788,currency:'PHP'},{spend:null,currency:'PHP'}],issues:[],complete:false,at:'2026-12-08'};},
  shopPerformance:async()=>({at:'2026-12-08',issues:[],complete:true,available:false})} as any,{} as any);
 const q={detail:'plan-spend',shop:'A',currency:'PHP',from:'2026-12-08',to:'2026-12-08'};
 // No app-id configuration is a valid single-connection test environment.
 const unique=stores.filter((s,i)=>process.env.COCKPIT_ORDER_APP_ID||i%2===0);
 Object.assign(controller,{client:{shops:async()=>unique}});
 const response=await controller.finance({} as any,q);
 assert.deepEqual(response.rows[0],{shop:'A',currency:'PHP',planSpend:854788,known:1,total:2,complete:false});
 assert.deepEqual(read,['A']);
 for(const query of [{...q,shop:''},{...q,shop:'unassigned'}]) await assert.rejects(()=>controller.finance({} as any,query),/单个店铺/);
 await assert.rejects(()=>controller.finance({cockpitScope:{sales:false}} as any,q),/单个店铺/);
});

test('campaign reads limit shared store concurrency, isolate failures, and skip unrelated currencies', async () => {
 const {CockpitLiveController}=await import('../src/cockpit-live');
 const shops=Array.from({length:20},(_,i)=>({shopId:String(i),id:'ads-'+i,shopName:'Shop '+i,region:i%2?'PH':'MY',appId:process.env.COCKPIT_ADS_APP_ID}));
 const visited:string[]=[];
 let active=0,peak=0;
 const controller=new CockpitLiveController({shops:async()=>shops,me:async()=>({id:'operator'})} as any,{
  async ads(shop:typeof shops[number]){
   active++;peak=Math.max(peak,active);visited.push(shop.id);
   await new Promise(resolve=>setTimeout(resolve,2));
   active--;
   if(shop.shopId==='3')throw Error('fixture read failed');
   return {campaigns:[{id:shop.shopId+':1',status:'ongoing',periodHistorical:true}],issues:[],complete:true,at:'2026-12-08'};
  },
  shopPerformance:async()=>({at:'2026-12-08',issues:[],complete:true,available:false})
 } as any,{list:()=>[]} as any);
 const req={cockpitScope:{role:'operator'}} as any,q={from:'2026-12-08',to:'2026-12-08',currency:'PHP'};
 const results=await Promise.all([controller.workbench(req,q),controller.workbench(req,q)]);
 assert.equal(peak,4);
 assert.equal(visited.length,20);
 assert.equal(visited.includes('ads-0'),false);
 for(const result of results){
  assert.deepEqual(result.currencies.sort(),['MYR','PHP']);
  assert.deepEqual(result.campaigns.map(c=>c.id),shops.filter(s=>s.region==='PH'&&s.shopId!=='3').map(s=>s.shopId+':1'));
  assert.equal(result.performancePending,true);
  assert.ok(result.issues.some(i=>i.shop==='Shop 3'));
 }
});

test('overview and analysis retain order totals without transferring individual orders',async()=>{
 const {CockpitLiveController}=await import('../src/cockpit-live');
 const day='2025-10-01',shops=['A','B'].map(id=>({id,shopId:id,shopName:id,region:'PH',appId:process.env.COCKPIT_ORDER_APP_ID}));
 const ctrl=new CockpitLiveController({shops:async()=>shops} as any,{salesView:async(s:typeof shops[number])=>({
  at:day,complete:true,returnsComplete:true,issues:[],orders:[{id:s.id+'001',shop:s.shopName,market:'PH',date:day,currency:'PHP',gross:10000,cancelled:0,refund:20,net:9980,status:'已完成',rawOrder:{item_list:[{item_id:123,item_name:'test'}]}}]
 })} as any,{} as any);
 const q={from:day,to:day},detailed=await ctrl.sales({} as any,q);
 assert.ok('orders' in detailed&&detailed.orders?.length===2);
 for(const view of ['overview','analysis']){
  const summary=await ctrl.sales({} as any,{...q,view});
  assert.ok('orders' in summary);assert.deepEqual(summary.orders,[]);
  for(const key of ['daily','orderCounts','rates','groups','shops'] as const)assert.deepEqual(summary[key],detailed[key]);
  assert.deepEqual(summary.products,[]);
 }
});

test('alerts and inbox follow Policy B: keep ongoing plans historical alerts, hide paused/ended/deleted plans, and allow deleting stale rules',async()=>{
 const {CockpitLiveController}=await import('../src/cockpit-live');
 const {initialState,loadWorkbench}=await import('../src/cockpit-workbench');
 const {mkdirSync,mkdtempSync,writeFileSync}=await import('node:fs');
 const {resolve}=await import('node:path');
 const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});
 const previous=process.env.COCKPIT_STATE_FILE;
 process.env.COCKPIT_STATE_FILE=resolve(mkdtempSync(resolve(root,'policy-b-')),'state.json');
 try{
  const state=initialState(),shop={id:'ads-1',shopId:'1',shopName:'Shop A',region:'PH',appId:process.env.COCKPIT_ADS_APP_ID};
  state.rules.push({...state.rules[0],id:'1:gone',campaignId:'1:gone',minRoas:5});
  state.rules.push({...state.rules[0],id:'2:other',campaignId:'2:other',minRoas:5});
  state.events['live:1:active:2026-12-16']={id:'live:1:active:2026-12-16',source:'live',campaignType:'manual',campaignId:'1:active',campaignName:'Active Plan',shop:'Shop A',currency:'PHP',date:'2026-12-16',reasons:['广告回报低于目标'],severity:'P0'};
  state.events['live:1:paused:2026-12-16']={id:'live:1:paused:2026-12-16',source:'live',campaignType:'manual',campaignId:'1:paused',campaignName:'Paused Plan',shop:'Shop A',currency:'PHP',date:'2026-12-16',reasons:['广告回报低于目标'],severity:'P0'};
  state.events['live:1:gone:2026-12-15']={id:'live:1:gone:2026-12-15',source:'live',campaignType:'manual',campaignId:'1:gone',campaignName:'Deleted Plan',shop:'Shop A',currency:'PHP',date:'2026-12-15',reasons:['广告回报低于目标'],severity:'P0'};
  writeFileSync(process.env.COCKPIT_STATE_FILE,JSON.stringify(state));
  const statuses:Record<string,string>={'1:active':'ongoing','1:paused':'paused'};
  const collector={
   campaignDirectory:()=>[{id:'1:active',platformId:'active',name:'Active Plan',shop:'Shop A',currency:'PHP',status:'ongoing',type:'manual',productIds:[10],products:[{id:10,name:'Cam',image:'https://example.com/cam.jpg'}],productImage:'https://example.com/cam.jpg'}],
   campaignStatus:(_shop:any,id:string)=>({status:statuses[id]??null,knownComplete:true,gmsActive:false,gmsChecked:true}),
  };
  const controller=new CockpitLiveController({shops:async()=>[shop],me:async()=>({id:'op1',email:'op@example.com'})} as any,collector as any,{} as any);
  const req={sessionId:'s',cockpitScope:{role:'operator',name:'运营'}} as any;
  const alertsRes=await controller.workbench(req,{section:'alerts',from:'2026-12-15',to:'2026-12-16'});
  const byId=new Map(alertsRes.alerts.map(a=>[a.id,a]));
  assert.equal(byId.get('live:1:active:2026-12-16')?.planInactive,false);
  assert.equal(byId.get('live:1:active:2026-12-16')?.productImage,'https://example.com/cam.jpg');
  assert.equal(byId.get('live:1:paused:2026-12-16')?.planInactive,true);
  assert.equal(byId.get('live:1:paused:2026-12-16')?.campaignStatus,'paused');
  assert.equal(byId.get('live:1:gone:2026-12-15')?.planInactive,true);
  assert.equal(byId.get('live:1:gone:2026-12-15')?.campaignStatus,'deleted');
  const inbox=await controller.inbox(req);
  assert.deepEqual(inbox.items.map(i=>i.id),['live:1:active:2026-12-16']);
  const rulesRes=await controller.workbench(req,{section:'rules'});
  assert.equal((rulesRes.campaigns[0] as any).productImage,'https://example.com/cam.jpg');
  assert.equal(rulesRes.campaigns[0].products?.[0].image,'https://example.com/cam.jpg');
  await assert.rejects(()=>controller.write(req,{action:'rule',inherit:true,version:0,rule:{campaignId:'2:other',enabled:true}}),/只能修改/);
  const deleted=await controller.write(req,{action:'rule',inherit:true,version:0,rule:{campaignId:'1:gone',enabled:true}});
  assert.equal(deleted.ok,true);
  assert.equal(loadWorkbench().rules.some(r=>r.id==='1:gone'),false);
 }finally{if(previous===undefined)delete process.env.COCKPIT_STATE_FILE;else process.env.COCKPIT_STATE_FILE=previous;}
});

test('alerts response attaches latest metrics, 7-day benchmark summary, shop name normalization, and excludes recovered/suppressed from inbox',async()=>{
 const {CockpitLiveController}=await import('../src/cockpit-live');
 const {initialState}=await import('../src/cockpit-workbench');
 const {mkdirSync,mkdtempSync,writeFileSync}=await import('node:fs');
 const {resolve}=await import('node:path');
 const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});
 const previous=process.env.COCKPIT_STATE_FILE;
 process.env.COCKPIT_STATE_FILE=resolve(mkdtempSync(resolve(root,'alert-enrich-')),'state.json');
 try{
  const today='2026-12-17';
  const state=initialState(),shop={id:'ads-1',shopId:'1',shopName:'HomeSortMart',region:'PH',appId:process.env.COCKPIT_ADS_APP_ID};
  state.events['live:1:a:'+today]={id:'live:1:a:'+today,source:'live',campaignType:'manual',campaignId:'1:a',campaignName:'Plan A',shop:'1',currency:'PHP',date:today,spend:16000,roas:2,reasons:['广告回报低于目标'],severity:'P0',latestSpend:25000,latestRoas:2.5};
  state.events['live:1:b:'+today]={id:'live:1:b:'+today,source:'live',campaignType:'manual',campaignId:'1:b',campaignName:'Plan B',shop:'HomeSortMart',currency:'PHP',date:today,spend:16000,roas:2,reasons:['广告回报低于目标'],severity:'P0',recoveredAt:'2026-12-17T06:00:00Z'};
  state.events['live:1:c:'+today]={id:'live:1:c:'+today,source:'live',campaignType:'manual',campaignId:'1:c',campaignName:'Plan C',shop:'HomeSortMart',currency:'PHP',date:today,spend:50,roas:0,reasons:['广告回报低于目标'],severity:'P0',suppressed:true,suppressedReason:'低于起报花费'};
  writeFileSync(process.env.COCKPIT_STATE_FILE,JSON.stringify(state));
  const collector={
   campaignDirectory:()=>[{id:'1:a',type:'manual',spend:32000,roas:3.1,targetRoas:16,productIds:[10],productImage:'https://example.com/a.jpg'}],
   campaignWeekSummary:()=>new Map([['1:a',{from:'2026-12-11',to:today,spend:150000,gmv:900000,roas:6,orders:12}]]),
   campaignStatus:()=>({status:'ongoing',knownComplete:true,gmsActive:false,gmsChecked:true}),
  };
  const controller=new CockpitLiveController({shops:async()=>[shop],me:async()=>({id:'op1',email:'op@example.com'})} as any,collector as any,{} as any);
  const req={sessionId:'s',cockpitScope:{role:'operator',name:'运营'}} as any;
  const res=await controller.workbench(req,{section:'alerts',from:today,to:today});
  const alertA=res.alerts.find(a=>a.id==='live:1:a:'+today)!;
  assert.equal(alertA.shop,'HomeSortMart');
  assert.equal(alertA.connectionId,'ads-1');
  assert.equal(alertA.targetRoas,16);
  assert.equal(alertA.weekSummary?.roas,6);
  assert.equal(alertA.weekSummary?.orders,12);
  const inbox=await controller.inbox(req);
  assert.deepEqual(inbox.items.map(i=>i.id),['live:1:a:'+today]);
 }finally{if(previous===undefined)delete process.env.COCKPIT_STATE_FILE;else process.env.COCKPIT_STATE_FILE=previous;}
});

test('campaignDisplayName resolves single-item product title while preserving multi-item ad group names and GMS',async()=>{
 const {campaignDisplayName,performanceCampaign}=await import('../src/cockpit-metrics');
 const shop={id:'ads-1',shopId:'618217104',shopName:'Home Monitor_PH',region:'PH'};
 const single=performanceCampaign({campaign_id:1001,common_info:{ad_name:'Single Link Raw',ad_type:'manual',campaign_status:'ongoing',bidding_method:'auto',campaign_budget:0,item_id_list:[5001]}},shop,'2026-12-18');
 const multi=performanceCampaign({campaign_id:1002,common_info:{ad_name:'安防组合广告组A',ad_type:'manual',campaign_status:'ongoing',bidding_method:'auto',campaign_budget:500,item_id_list:[5001,5002,5003]}},shop,'2026-12-18');
 const gms={type:'gms',name:'全店 GMV Max',productIds:[5001,5002]};
 const products=[
  {id:5001,name:'V380 Pro 16MP Solar CCTV Camera'},
  {id:5002,name:'Wosee CCTV Bulb Camera'},
  {id:5003,name:'3MP Smart Robot Camera'},
 ];
 assert.equal(campaignDisplayName(single,products),'V380 Pro 16MP Solar CCTV Camera');
 assert.equal(campaignDisplayName(single,[{id:5001,name:'商品 5001'}]),'Single Link Raw');
 assert.equal(campaignDisplayName(multi,products),'安防组合广告组A');
 assert.equal(campaignDisplayName(gms,products),'全店 GMV Max');
});
