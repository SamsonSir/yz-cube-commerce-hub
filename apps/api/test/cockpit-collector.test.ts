import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {resolve} from 'node:path';
import {CockpitCollector} from '../src/cockpit-collector';
import {localDate,platformDate} from '../src/cockpit-metrics';
const setup=()=>{const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});const dir=mkdtempSync(resolve(root,'collector-'));process.env.COCKPIT_DATA_FILE=resolve(dir,'data.json');process.env.COCKPIT_STATE_FILE=resolve(dir,'workbench.json');return dir;};
const shop={id:'shop-conn',appId:'erp',shopId:'1',shopName:'Test shop',region:'PH'};
test('collector reads beyond 300 orders with bounded detail batches, deduplicates requests, persists across restart',async()=>{
 setup();const date=localDate(Date.now(),'PH'),time=Math.floor(Date.now()/1000);let calls=0,escrow=0;
 const upstream={read:async(_id:string,_actor:string,path:string,q:any)=>{calls++;if(path.endsWith('get_order_list')){const offset=Number(q.cursor||0),size=Math.min(100,301-offset);return {order_list:Array.from({length:size},(_,i)=>({order_sn:'ORDER'+String(offset+i).padStart(6,'0')})),more:offset+size<301,next_cursor:String(offset+size)};}
 if(path.endsWith('get_return_list'))return {return:[],more:false};
 if(path.endsWith('get_order_detail'))return {order_list:q.order_sn_list.split(',').map((id:string)=>({order_sn:id,order_status:'COMPLETED',currency:'PHP',create_time:time}))};
 if(path.endsWith('get_escrow_detail')){escrow++;return {order_income:{original_cost_of_goods_sold:10,cost_of_goods_sold:10},return_order_sn_list:[]};}throw Error(path);}};
 const c=new CockpitCollector(upstream as any),[a,b]=await Promise.all([c.sales(shop,date,date),c.sales(shop,date,date)]);
 assert.equal(a.orders.length,301);assert.equal(b.orders.length,301);assert.equal(escrow,301);assert.equal(a.complete,true);const before=calls;
 assert.equal((await new CockpitCollector(upstream as any).sales(shop,date,date)).orders.length,301);assert.equal(calls,before);
});
test('pagination loops fail explicitly instead of returning a seemingly complete partial list',async()=>{
 setup();const c=new CockpitCollector({read:async()=>({order_list:[{order_sn:'ORDER1'}],more:true,next_cursor:'same'})} as any);const date=localDate(Date.now(),'PH');await assert.rejects(()=>c.sales(shop,date,date),/游标/);
});
test('ads use actual campaign-level metrics, fetch products via the ERP connection, and preserve a 30-minute baseline',async()=>{
 setup();const realNow=Date.now;let now=realNow();Date.now=()=>now;const date=localDate(now,'PH'),pd=platformDate(date);const readConnections:string[]=[];
 const upstream={read:async(id:string,_actor:string,path:string)=>{if(path.endsWith('get_product_level_campaign_id_list'))return {campaign_list:[{campaign_id:1}],has_next_page:false};
 if(path.endsWith('get_product_level_campaign_setting_info'))return {campaign_list:[{campaign_id:1,common_info:{ad_name:'A',campaign_status:'ongoing',ad_type:'manual',campaign_budget:100,item_id_list:[123]}}]};
 if(path.endsWith('get_product_campaign_daily_performance'))return {campaign_list:[{campaign_id:1,metrics_list:[{date:pd,expense:10,broad_gmv:100}]}]};
 if(path.endsWith('get_product_campaign_hourly_performance'))return {campaign_list:[{campaign_id:1,metrics_list:[]}]};
 if(path.endsWith('get_item_base_info')){readConnections.push(id);return {item_list:[{item_id:123,item_name:'Product'}]};}throw Error(path);}};
 try{const c=new CockpitCollector(upstream as any),first=await c.ads({...shop,commerceId:'erp-conn'});assert.equal(first.campaigns[0].spend,1000);assert.equal(first.campaigns[0].roas,10);assert.equal(first.campaigns[0].previousRoas,null);assert.deepEqual(readConnections,['erp-conn']);now+=30*60000;const next=await c.ads({...shop,commerceId:'erp-conn'});assert.equal(next.campaigns[0].previousRoas,10);assert.equal(next.campaigns[0].products[0].name,'Product');}finally{Date.now=realNow;}
});
test('order detail preserves pending return applications discovered by the list before escrow exposes their IDs',async()=>{
 setup();const date=localDate(Date.now(),'PH'),time=Math.floor(Date.now()/1000),raw={order_sn:'ORDER123',order_status:'COMPLETED',currency:'PHP',create_time:time};let details=0;
 const upstream={read:async(_id:string,_actor:string,path:string)=>{
  if(path.endsWith('get_order_list'))return {order_list:[{order_sn:raw.order_sn}],more:false};
  if(path.endsWith('get_order_detail'))return {order_list:[raw]};
  if(path.endsWith('get_escrow_detail'))return {order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:100},return_order_sn_list:[]};
  if(path.endsWith('get_return_list'))return {return:[{return_sn:'RETURN123',order_sn:raw.order_sn,status:'REQUESTED',return_solution:0}],more:false};
  if(path.endsWith('get_return_detail')){details++;return {return_sn:'RETURN123',order_sn:raw.order_sn,status:'JUDGING',return_solution:0};}throw Error(path);
 }};
 const c=new CockpitCollector(upstream as any);await c.sales(shop,date,date);const result=await c.detail(shop,raw.order_sn);assert.equal(details,1);assert.equal(result.rawReturns?.[0].status,'JUDGING');assert.equal(result.refund,0);assert.equal(result.returnsComplete,true);
});
test('a five-minute collection cadence tolerates deployment jitter without losing an existing half-hour baseline',async()=>{
 setup();const realNow=Date.now;let now=Date.parse('2026-11-30T08:00:00Z');Date.now=()=>now;const pd='30-11-2026';
 const upstream={read:async(_id:string,_actor:string,path:string)=>{
  if(path.endsWith('get_product_level_campaign_id_list'))return {campaign_list:[{campaign_id:1}],has_next_page:false};
  if(path.endsWith('get_product_level_campaign_setting_info'))return {campaign_list:[{campaign_id:1,common_info:{ad_name:'A',campaign_status:'ongoing',ad_type:'manual',campaign_budget:100,item_id_list:[]}}]};
  if(path.endsWith('get_product_campaign_daily_performance'))return {campaign_list:[{campaign_id:1,metrics_list:[{date:pd,expense:10,broad_gmv:100}]}]};
  if(path.endsWith('get_product_campaign_hourly_performance'))return {campaign_list:[{campaign_id:1,metrics_list:[]}]};throw Error(path);
 }};
 try{const c=new CockpitCollector(upstream as any);await c.ads(shop);now+=33*60000+1000;
  assert.equal((await c.ads(shop)).campaigns[0].previousRoas,10);
  now+=5*60000+1000;assert.equal((await c.ads(shop)).campaigns[0].previousRoas,null,'an actually stale comparison must not remain active');
 }finally{Date.now=realNow;}
});
test('return pagination begins at zero; starting at one would silently skip every refund in a small cohort',async()=>{
 setup();const date=localDate(Date.now(),'PH'),time=Math.floor(Date.now()/1000),pages:string[]=[];
 const raw={order_sn:'ORDERPAGEZERO',order_status:'COMPLETED',currency:'PHP',create_time:time};
 const upstream={read:async(_id:string,_actor:string,path:string,q:any)=>{
  if(path.endsWith('get_order_list'))return {order_list:[{order_sn:raw.order_sn}],more:false};
  if(path.endsWith('get_order_detail'))return {order_list:[raw]};
  if(path.endsWith('get_escrow_detail'))return {order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:50},return_order_sn_list:[]};
  if(path.endsWith('get_return_detail'))return {return_sn:'RETURNA',order_sn:raw.order_sn,status:'ACCEPTED',return_solution:1};
  if(path.endsWith('get_return_list')){pages.push(q.page_no);return {return:q.page_no==='0'?[{return_sn:'RETURNA',order_sn:raw.order_sn,status:'ACCEPTED',return_solution:1},{return_sn:'RETURNB',order_sn:raw.order_sn,status:'CANCELLED',return_solution:1}]:[],more:false};}throw Error(path);
 }};
 const r=await new CockpitCollector(upstream as any).sales(shop,date,date);assert.deepEqual(pages,['0']);assert.equal(r.orders[0].rawReturns?.length,2);assert.equal(r.orders[0].refund,5000);assert.equal(r.returnsComplete,true);
});
test('unchanged orders reuse saved raw finance after a bounded update-time scan instead of rereading every escrow',async()=>{
 setup();const realNow=Date.now;let now=Date.parse('2026-11-30T08:00:00Z');Date.now=()=>now;let escrowReads=0,changeQueries=0;
 const date='2026-11-30',raw={order_sn:'ORDERUNCHANGED',order_status:'COMPLETED',currency:'PHP',create_time:Math.floor(now/1000)};
 const upstream={read:async(_id:string,_actor:string,path:string,q:any)=>{
  if(path.endsWith('get_order_list')){if(q.time_range_field==='update_time'){changeQueries++;return {order_list:[],more:false};}return {order_list:[{order_sn:raw.order_sn}],more:false};}
  if(path.endsWith('get_return_list'))return {return:[],more:false};
  if(path.endsWith('get_order_detail'))return {order_list:[raw]};
  if(path.endsWith('get_escrow_detail')){escrowReads++;return {order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:100},return_order_sn_list:[]};}throw Error(path);
 }};
 try{const c=new CockpitCollector(upstream as any);await c.sales(shop,date,date);now+=6*60000;const next=await c.sales(shop,date,date);assert.equal(next.orders[0].net,10000);assert.equal(changeQueries,1);assert.equal(escrowReads,1);assert.equal(next.orders[0].sourceReadAt,now);}finally{Date.now=realNow;}
});
test('a cold browser request returns synchronization progress while the server job continues',async()=>{
 setup();let release!:()=>void;const gate=new Promise<void>(r=>release=r),date=localDate(Date.now(),'PH');
 const upstream={read:async(_id:string,_actor:string,path:string)=>{if(path.endsWith('get_order_list')){await gate;return {order_list:[],more:false};}if(path.endsWith('get_return_list'))return {return:[],more:false};throw Error(path);}};
 const c=new CockpitCollector(upstream as any),view=await c.salesView(shop,date,date);assert.equal(view.syncing,true);assert.equal(view.complete,false);assert.equal(view.orders.length,0);release();await c.sales(shop,date,date);assert.equal((await c.salesView(shop,date,date)).syncing,false);
});
test('background read failure becomes an explicit API issue, never a successful empty shop',async()=>{
 setup();const date=localDate(Date.now(),'PH'),c=new CockpitCollector({read:async()=>{throw Error('test platform unavailable');}} as any);await c.salesView(shop,date,date);await new Promise(r=>setImmediate(r));const v=await c.salesView(shop,date,date);assert.equal(v.syncing,false);assert.equal(v.complete,false);assert.match(v.issues[0].message,/unavailable/);
});
test('scheduled order backfill cannot hold the advertising scheduler while a platform read is waiting',async()=>{
 setup();const prior={mode:process.env.NODE_ENV,app:process.env.COCKPIT_ORDER_APP_ID};process.env.NODE_ENV='production';process.env.COCKPIT_ORDER_APP_ID='erp';let release!:()=>void;const gate=new Promise<void>(r=>release=r);
 const c=new CockpitCollector({list:async()=>[shop],read:async(_id:string,_actor:string,path:string)=>{if(path.endsWith('get_order_list')){await gate;return {order_list:[],more:false};}if(path.endsWith('get_return_list'))return {return:[],more:false};throw Error(path);}} as any);
 try{const outcome=await Promise.race([c.tick().then(()=>'returned'),new Promise<string>(r=>setTimeout(()=>r('blocked'),100))]);assert.equal(outcome,'returned');}
 finally{release();await c.sales(shop,localDate(Date.now(),'PH').slice(0,8)+'01',localDate(Date.now(),'PH'));if(prior.mode===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prior.mode;if(prior.app===undefined)delete process.env.COCKPIT_ORDER_APP_ID;else process.env.COCKPIT_ORDER_APP_ID=prior.app;}
});

test('historical ad periods query correct bounds, sum campaign days, and never seed live alert events',async()=>{
 setup();const seen:any[]=[];
 const upstream={read:async(_id:string,_actor:string,path:string,q:any)=>{
  if(path.endsWith('get_product_level_campaign_id_list'))return {campaign_list:[{campaign_id:1}],has_next_page:false};
  if(path.endsWith('get_product_level_campaign_setting_info'))return {campaign_list:[{campaign_id:1,common_info:{ad_name:'A',campaign_status:'ongoing',ad_type:'manual',campaign_budget:100,item_id_list:[]}}]};
  if(path.endsWith('get_product_campaign_daily_performance')){seen.push(q);return {campaign_list:[{campaign_id:1,metrics_list:[{date:'01-11-2026',expense:10,broad_gmv:100},{date:'02-11-2026',expense:20,broad_gmv:40}]}]};}
  if(path.endsWith('get_product_campaign_hourly_performance'))return {campaign_list:[{campaign_id:1,metrics_list:[]}]};throw Error(path);
 }};
 const r=await new CockpitCollector(upstream as any).ads(shop,'2026-11-01','2026-11-02'),c=r.campaigns[0];assert.equal(seen[0].start_date,'01-11-2026');assert.equal(seen[0].end_date,'02-11-2026');assert.equal(c.spend,3000);assert.equal(c.gmv,14000);assert.equal(c.roas,140/30);assert.equal(c.periodHistorical,true);assert.equal(c.daily?.length,2);assert.equal(c.previousRoas,null);
 const {loadWorkbench}=await import('../src/cockpit-workbench');assert.equal(Object.keys(loadWorkbench().events).length,0);
});

test('GMV report uses bounded read-only POST bodies and completes every item page',async()=>{
 setup();const pages:number[]=[];const upstream={read:async(_id:string,_actor:string,path:string,q:any,body:any)=>{
 if(path.endsWith('get_product_campaign_daily_performance'))return {campaign_list:[{campaign_id:99,metrics_list:[{date:'01-11-2026',expense:5.01,broad_gmv:40},{date:'02-11-2026',expense:5,broad_gmv:20}]}]};
 if(path.endsWith('get_product_campaign_hourly_performance'))return {campaign_list:[{campaign_id:99,ad_name:'GMV',metrics_list:[{date:'02-11-2026',hour:1,expense:1,broad_gmv:4}]}]};assert.deepEqual(q,{});assert.equal(body.start_date,'01-11-2026');
 if(path.endsWith('get_gms_campaign_performance'))return {campaign_id:99,report:{expense:10,broad_gmv:60,broad_roi:6}};
 if(path.endsWith('get_gms_item_performance')){pages.push(body.offset);return {campaign_id:99,result_list:[{item_id:body.offset+1,report:{expense:5}}],has_next_page:body.offset===0};}throw Error(path);
 }};const r=await new CockpitCollector(upstream as any).shopPerformance(shop,'2026-11-01','2026-11-02');assert.ok(r.campaignId);assert.equal(r.spend,1000);assert.equal(r.gmv,6000);assert.equal(r.items.length,2);assert.deepEqual(r.daily?.map(d=>d.spend),[501,500]);assert.equal(r.periodHistorical,true);assert.equal(r.hourSpend,null);assert.deepEqual(pages,[0,100]);assert.equal(r.complete,true);
});
test('explicit platform GMS campaign not-found is an absent campaign, not zero performance or a permission error',async()=>{
 setup();const c=new CockpitCollector({read:async()=>{throw {diagnostic:{upstreamCode:'ads_error_product_gms_campaign_not_found'}};}} as any);const r=await c.shopPerformance(shop,'2026-11-01','2026-11-02');assert.equal(r.available,false);assert.equal(r.complete,true);assert.equal('spend' in r,false);
});

test('missing GMV items, hours or daily rows preserve the independently verified period report',async()=>{
 setup();
 const upstream={read:async(_id:string,_actor:string,path:string)=>{
  if(path.endsWith('get_gms_campaign_performance'))return {campaign_id:99,report:{expense:0,broad_gmv:0,broad_roi:0}};
  if(path.endsWith('get_product_campaign_daily_performance'))return {campaign_list:[{campaign_id:99,metrics_list:[{date:'02-11-2026',expense:0,broad_gmv:0}]}]};
  throw Error('读取失败');
 }};
 const r=await new CockpitCollector(upstream as any).shopPerformance(shop,'2026-11-01','2026-11-02');
 assert.ok(r.campaignId);assert.equal(r.spend,0);assert.equal(r.available,true);assert.equal(r.itemsComplete,false);assert.equal(r.complete,false);
 assert.equal(r.issues.length,3);assert.deepEqual(r.daily?.map(d=>d.spend),[null,0]);
});

test('scheduled GMV collection keeps the authorised shop and current-day comparison even if regular ads fail',async()=>{
 setup();
 const previous={mode:process.env.NODE_ENV,ads:process.env.COCKPIT_ADS_APP_ID,orders:process.env.COCKPIT_ORDER_APP_ID},realNow=Date.now;
 let now=Date.parse('2026-12-07T04:04:00Z');Date.now=()=>now;
 process.env.NODE_ENV='development';process.env.COCKPIT_ADS_APP_ID=shop.appId;process.env.COCKPIT_ORDER_APP_ID='other';
 let reports=0;
 const upstream={list:async()=>[shop],read:async(id:string,_actor:string,path:string)=>{
  assert.equal(id,shop.id);
  if(path.endsWith('get_product_level_campaign_id_list'))throw Error('普通计划读取失败');
  if(path.endsWith('get_gms_campaign_performance')){reports++;return {campaign_id:99,report:{expense:10,broad_gmv:40,broad_roi:4}};}
  if(path.endsWith('get_gms_item_performance'))return {result_list:[],has_next_page:false};
  if(path.endsWith('get_product_campaign_hourly_performance'))return {campaign_list:[{campaign_id:99,metrics_list:[{date:'07-12-2026',hour:10,expense:1},{date:'07-12-2026',hour:11,expense:2}]}]};
  throw Error(path);
 }};
 try{
  const collector=new CockpitCollector(upstream as any);await collector.tick();now+=31*60000;await collector.tick();
  const r=await collector.shopPerformance(shop,'2026-12-07','2026-12-07');
  assert.ok(r.campaignId);assert.equal(reports,2);assert.equal(r.previousRoas,4);assert.equal(r.previousHourSpend,100);assert.equal(r.hourSpend,200);
  assert.equal(collector.status()?.issues[0].message,'普通计划读取失败');
 }finally{
  Date.now=realNow;
  for(const [key,v] of Object.entries({NODE_ENV:previous.mode,COCKPIT_ADS_APP_ID:previous.ads,COCKPIT_ORDER_APP_ID:previous.orders})){if(v===undefined)delete process.env[key];else process.env[key]=v;}
 }
});

test('live campaign detail retains GMV daily data when ordinary ads fail and counts an overlapping plan only once',async()=>{
 setup();
 const {CockpitLiveController}=await import('../src/cockpit-live');
 const savedAds=process.env.COCKPIT_ADS_APP_ID;process.env.COCKPIT_ADS_APP_ID=shop.appId;
 let overlap=false;
 const collector={
  ads:async()=>{if(!overlap)throw Error('普通计划读取失败');return {campaigns:[{id:'1:99',platformId:'99',status:'paused',budget:2000}],issues:[],complete:true,at:'2026-12-07'};},
  shopPerformance:async()=>({shop:shop.shopName,campaignId:'99',name:'全店 GMV Max',from:'2026-12-01',to:'2026-12-06',currency:'PHP',spend:20585,gmv:123100,available:true,complete:false,at:'2026-12-07',daily:[{date:'2026-12-06',spend:100,gmv:300}],items:[],itemsComplete:false,periodHistorical:true,issues:['商品明细未读全']}),
  status:()=>null,
 };
 const client={shops:async()=>[shop],me:async()=>({id:'admin',email:'admin@example.com'})};
 const live=new CockpitLiveController(client as any,collector as any,{list:()=>[]} as any),req={sessionId:'test'} as any;
 try{
  const query={connection:shop.id,from:'2026-12-01',to:'2026-12-06'};
  const detail=await live.campaignDetail(req,'99',query);
  assert.equal(detail.spend,20585);assert.equal(detail.daily.length,1);assert.equal(detail.status,'unknown');assert.equal(detail.budget,null);assert.equal(detail.itemsComplete,false);
  overlap=true;const result=await live.workbench(req,query);
  assert.equal(result.campaigns.length,1);assert.equal(result.campaigns[0].type,'gms');assert.equal(result.campaigns[0].spend,20585);
  assert.equal(result.campaigns[0].status,'paused');assert.equal(result.campaigns[0].budget,2000);assert.equal(result.performancePending,true);
 }finally{if(savedAds===undefined)delete process.env.COCKPIT_ADS_APP_ID;else process.env.COCKPIT_ADS_APP_ID=savedAds;}
});
