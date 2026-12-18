import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,renameSync} from 'node:fs';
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
 setup();const realNow=Date.now;let now=Date.parse('2026-12-07T04:00:00Z');Date.now=()=>now;const date=localDate(now,'PH'),pd=platformDate(date);const readConnections:string[]=[];
 const upstream={read:async(id:string,_actor:string,path:string)=>{if(path.endsWith('get_product_level_campaign_id_list'))return {campaign_list:[{campaign_id:1}],has_next_page:false};
 if(path.endsWith('get_product_level_campaign_setting_info'))return {campaign_list:[{campaign_id:1,common_info:{ad_name:'A',campaign_status:'ongoing',ad_type:'manual',campaign_budget:100,item_id_list:[123]}}]};
 if(path.endsWith('get_product_campaign_daily_performance'))return {campaign_list:[{campaign_id:1,metrics_list:[{date:pd,expense:10,broad_gmv:100}]}]};
 if(path.endsWith('get_product_campaign_hourly_performance'))return {campaign_list:[{campaign_id:1,metrics_list:[]}]};
 if(path.endsWith('get_item_base_info')){readConnections.push(id);return {item_list:[{item_id:123,item_name:'Product'}]};}throw Error(path);}};
 try{const c=new CockpitCollector(upstream as any),first=await c.ads({...shop,commerceId:'erp-conn'});assert.equal(first.campaigns[0].spend,1000);assert.equal(first.campaigns[0].roas,10);assert.equal(first.campaigns[0].previousRoas,null);assert.deepEqual(readConnections,['erp-conn']);now+=30*60000;const next=await c.ads({...shop,commerceId:'erp-conn'});assert.equal(next.campaigns[0].previousRoas,10);assert.equal(next.campaigns[0].products?.[0].name,'Product');}finally{Date.now=realNow;}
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
 setup();const seen:any[]=[],operations:string[]=[];
 const upstream={read:async(_id:string,_actor:string,path:string,q:any)=>{
  operations.push(path);if(path.endsWith('get_product_level_campaign_id_list'))return {campaign_list:[{campaign_id:1}],has_next_page:false};
  if(path.endsWith('get_product_level_campaign_setting_info'))return {campaign_list:[{campaign_id:1,common_info:{ad_name:'A',campaign_status:'ongoing',ad_type:'manual',campaign_budget:100,item_id_list:[123]}}]};
  if(path.endsWith('get_product_campaign_daily_performance')){seen.push(q);return {campaign_list:[{campaign_id:1,metrics_list:[{date:'01-11-2026',expense:10,broad_gmv:100},{date:'02-11-2026',expense:20,broad_gmv:40}]}]};}
  if(path.endsWith('get_product_campaign_hourly_performance'))return {campaign_list:[{campaign_id:1,metrics_list:[]}]};throw Error(path);
 }};
 const r=await new CockpitCollector(upstream as any).ads(shop,'2026-11-01','2026-11-02'),c=r.campaigns[0];assert.equal(seen[0].start_date,'01-11-2026');assert.equal(seen[0].end_date,'02-11-2026');assert.equal(c.spend,3000);assert.equal(c.gmv,14000);assert.equal(c.roas,140/30);assert.equal(c.periodHistorical,true);assert.equal(c.daily?.length,2);assert.equal(c.previousRoas,null);assert.ok(!operations.some(p=>/hourly_performance|get_item_base_info/.test(p)));assert.deepEqual(c.productIds,[123]);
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
 let overlap=false,status='paused';
 const collector={
  ads:async()=>{if(!overlap)throw Error('普通计划读取失败');return {campaigns:[{id:'1:99',platformId:'99',status,budget:2000}],issues:[],complete:true,at:'2026-12-07'};},
  shopPerformance:async()=>({shop:shop.shopName,campaignId:'99',name:'全店 GMV Max',from:'2026-12-01',to:'2026-12-06',currency:'PHP',spend:20585,gmv:123100,available:true,complete:false,at:'2026-12-07',daily:[{date:'2026-12-06',spend:100,gmv:300}],items:[],itemsComplete:false,periodHistorical:true,issues:['商品明细未读全']}),
  status:()=>null,
 };
 const client={shops:async()=>[shop],me:async()=>({id:'admin',email:'admin@example.com'})};
 const live=new CockpitLiveController(client as any,collector as any,{list:()=>[]} as any),req={sessionId:'test'} as any;
 try{
  const query={connection:shop.id,from:'2026-12-01',to:'2026-12-06'};
  const detail=await live.campaignDetail(req,'99',query);
  assert.equal(detail.spend,20585);assert.equal(detail.daily.length,1);assert.equal(detail.status,'unknown');assert.equal(detail.budget,null);assert.equal(detail.itemsComplete,false);
  assert.equal((await live.workbench(req,query)).campaigns.length,0);
  overlap=true;assert.equal((await live.workbench(req,query)).campaigns.length,0);
  status='ongoing';const result=await live.workbench(req,query);
  assert.equal(result.campaigns.length,1);assert.equal(result.campaigns[0].type,'gms');assert.equal(result.campaigns[0].spend,20585);
  assert.equal(result.campaigns[0].status,'ongoing');assert.equal(result.campaigns[0].budget,2000);assert.equal(result.performancePending,true);
 }finally{if(savedAds===undefined)delete process.env.COCKPIT_ADS_APP_ID;else process.env.COCKPIT_ADS_APP_ID=savedAds;}
});

test('item diagnostics sum identifiable campaigns once and flag only the products in unattributable campaigns', async () => {
  setup();
  const date = '02-11-2026',
    raw = { impression: 80, clicks: 4, broad_order: 1, expense: 8, broad_gmv: 50 };
  const read = async (_id: string, _actor: string, path: string, q: Record<string, string>) => {
    if (path.endsWith('get_gms_campaign_performance'))
      return { campaign_id: 99, report: { ...raw, broad_roi: 6.25 } };
    if (path.endsWith('get_gms_item_performance'))
      return { result_list: [{ item_id: 400, report: raw }], has_next_page: false };
    if (path.endsWith('get_product_level_campaign_id_list'))
      return { campaign_list: [99, 42, 44].map((campaign_id) => ({ campaign_id })) };
    if (path.endsWith('get_product_level_campaign_setting_info'))
      return {
        campaign_list: [
          { campaign_id: 99, common_info: {} },
          { campaign_id: 42, common_info: { item_id_list: [400] } },
          { campaign_id: 44, common_info: { item_id_list: [401, 402] } },
        ],
      };
    if (path.endsWith('get_product_campaign_hourly_performance'))
      return { campaign_list: [{ campaign_id: 99, metrics_list: [] }] };
    if (path.endsWith('get_product_campaign_daily_performance'))
      return {
        campaign_list: q.campaign_id_list
          .split(',')
          .map((id) => ({ campaign_id: +id, metrics_list: [{ ...raw, date }] })),
      };
    throw Error(path);
  };
  const points = await new CockpitCollector({ read } as any).productAdDay(shop, '2026-11-02');
  assert.deepEqual(
    points.map((x) => [x.id, x.report?.expense ?? null]),
    [
      [400, 8],
      [400, 8],
      [401, null],
      [402, null],
    ],
  );
});

test('daily drilldown uses the newest complete covering report for the same shop',async()=>{
 setup();
 const collector=new CockpitCollector({} as any);
 const entries=collector['state'].entries,at=Date.now();
 const report=(date:string,refund:number)=>({date,refund});
 function save(store:typeof shop,from:string,to:string,ts:number,orders:unknown[],complete=true){
  entries[collector['key'](store,'sales',from,to)]={at:ts,value:{orders,complete,returnsComplete:true,issues:[]}};
 }
 const day='2026-12-07';
 save(shop,day,day,at-30000,[report(day,0)]);
 save(shop,'2026-12-03','2026-12-09',at-20000,[report(day,205900),report('2026-12-08',0)]);
 save(shop,'2026-12-01','2026-12-09',at-10000,[report(day,0)],false);
 save({...shop,id:'another'},day,day,at,[report(day,999)]);
 const view=await collector.salesView(shop,day,day);
 assert.deepEqual(view.orders,[report(day,205900)]);
 assert.equal(view.syncing,false);
});

test('historical GMV list reads only period totals and keeps deferred items distinct from zero',async()=>{
 setup();
 const operations:string[]=[];
 const collector=new CockpitCollector({read:async(_id:string,_actor:string,path:string)=>{
  operations.push(path.split('/').at(-1)!);
  if(path.endsWith('get_gms_campaign_performance'))return {campaign_id:8,report:{expense:10,broad_gmv:50,broad_roi:5}};
  if(path.endsWith('get_gms_item_performance'))return {result_list:[{item_id:9}],has_next_page:false};
  if(path.endsWith('hourly_performance'))return {campaign_list:[{campaign_id:8,metrics_list:[]}]};
  return {campaign_list:[{campaign_id:8,metrics_list:[{date:'01-11-2026',expense:10,broad_gmv:50}]}]};
 }} as any);
 const first=await collector.shopPerformance(shop,'2026-11-01','2026-11-01',true);
 const repeat=await collector.shopPerformance(shop,'2026-11-01','2026-11-01',true);
 assert.deepEqual(operations,['get_gms_campaign_performance']);
 assert.ok(first.campaignId);assert.equal(first.spend,1000);assert.equal(first.gmv,5000);assert.equal(first.itemsDeferred,true);assert.equal(first.complete,true);assert.deepEqual(repeat,first);
 const detail=await collector.shopPerformance(shop,'2026-11-01','2026-11-01');
 assert.ok(detail.campaignId);assert.equal(detail.spend,first.spend);assert.equal(detail.gmv,first.gmv);assert.equal(detail.items.length,1);
 assert.deepEqual(operations.slice(1),['get_gms_item_performance','get_product_campaign_hourly_performance','get_product_campaign_daily_performance']);
});

test('cold queries from multiple views share shop refreshes and keep upstream concurrency bounded',async()=>{
 setup();
 const date=localDate(Date.now(),'PH'),shops=Array.from({length:20},(_,i)=>({...shop,id:'parallel-shop-'+i}));
 const started:string[]=[];
 let active=0,peak=0,release!:()=>void,done!:()=>void;
 const gate=new Promise<void>(resolve=>release=resolve),finished=new Promise<void>(resolve=>done=resolve);
 const c=new CockpitCollector({read:async(id:string,_actor:string,path:string)=>{
  if(path.endsWith('get_order_list')){
   started.push(id);peak=Math.max(peak,++active);await gate;active--;
   return {order_list:[],more:false};
  }
  if(path.endsWith('get_return_list')){if(started.length===shops.length)done();return {return:[],more:false};}
  throw Error(path);
 }} as any);
 for(let pass=0;pass<2;pass++){
  const results=await Promise.all(shops.map(s=>c.salesView(s,date,date)));
  assert.ok(results.every(view=>view.syncing));
  assert.equal(started.length,3);
 }
 release();await finished;await new Promise(resolve=>setImmediate(resolve));
 assert.equal(peak,3);assert.equal(new Set(started).size,20);
 assert.ok((await Promise.all(shops.map(s=>c.salesView(s,date,date)))).every(view=>view.complete&&!view.syncing));
});

test('collector persists incremental updates and evictions across restarts and accepts a newer rollback snapshot', async()=>{
 const file=resolve(setup(),'data.json'),old=JSON.stringify({entries:{legacy:{at:1,value:'before'}},points:{}});
 writeFileSync(file,old);
 const c=new CockpitCollector({} as any),key=c['key'](shop,'ads',localDate(Date.now(),'PH'),localDate(Date.now(),'PH'));
 await c['cached'](key,1000,async()=>({campaigns:[]}));
 assert.equal(readFileSync(file,'utf8'),old);
 const second=new CockpitCollector({} as any);
 assert.deepEqual(second['state'].entries[key].value,{campaigns:[]});
 second.invalidateAds(shop);
 const third=new CockpitCollector({} as any);
 assert.equal(third['state'].entries[key],undefined);
 const restored={entries:{[key]:{at:2,value:'restored'}},points:{}};
 writeFileSync(file+'.restore',JSON.stringify(restored));renameSync(file+'.restore',file);
 const fourth=new CockpitCollector({} as any);
 assert.deepEqual(fourth['state'].entries[key],restored.entries[key]);
 [c,second,third,fourth].forEach(item=>item.onModuleDestroy());
});

test('fee view bounds the age of a prior report, coalesces refreshes and exposes failures',async()=>{
 setup();let reject!:()=>void,calls=0;
 const c=new CockpitCollector({read:async()=>{calls++;return new Promise((_,r)=>{reject=()=>r(Error('费用平台不可用'));});}} as any);
 const date='2026-12-01',key=c['key'](shop,'ad-costs',date,date),at=Date.now()-6*60000;
 c['state'].entries[key]={at,value:{adSpend:351,daily:[],complete:true}};
 const views=await Promise.all([c.adCostView(shop,date,date),c.adCostView(shop,date,date)]);
 assert.equal(calls,1);
 assert.ok(views.every(v=>v.adSpend===351&&v.adReportRefreshing&&v.adReportAt===new Date(at).toISOString()));
 reject();await new Promise(r=>setImmediate(r));
 const failed=await c.adCostView(shop,date,date);assert.equal(failed.adReportError,'费用平台不可用');assert.equal(failed.adReportRefreshing,false);
 c['state'].entries[key].at-=31*60000;
 const cold=c.adCostView(shop,date,date);assert.equal(calls,2);reject();await assert.rejects(cold,/费用平台不可用/);
});

test('default fee report is ready before the first reader and isolated to connected live ad shops',async()=>{
 setup();
 const original=process.env.COCKPIT_ADS_APP_ID;
 process.env.COCKPIT_ADS_APP_ID=shop.appId;
 let reads=0;
 const connected={...shop,status:'CONNECTED',environment:'live'};
 const today=localDate(Date.now(),'PH');
 const days=Array.from({length:7},(_,i)=>new Date(Date.parse(today)-(6-i)*86400000).toISOString().slice(0,10));
 const c=new CockpitCollector({list:async()=>[connected,{...connected,id:'other',environment:'sandbox'}],read:async(id:string,_actor:string,path:string,q:any)=>{
  assert.equal(id,shop.id);
  if(path.endsWith('get_all_cpc_ads_daily_performance')){
   reads++;const start=Date.parse(q.start_date.split('-').reverse().join('-'));
   const end=Date.parse(q.end_date.split('-').reverse().join('-'));
   return Array.from({length:1+(end-start)/86400000},(_,i)=>({date:platformDate(new Date(start+i*86400000).toISOString().slice(0,10)),expense:1}));
  }
  if(path.endsWith('get_product_level_campaign_id_list'))return {campaign_list:[]};
  return {};
 }} as any);
 try{
  await c.prepareDefaultReports();
  await c.prepareSalesHistory();
  const prepared=reads;
  const result=await c.adCostView(shop,days[0],today);
  assert.equal(result.adSpend,700);assert.equal(reads,prepared);
 }finally{c.onModuleDestroy();if(original===undefined)delete process.env.COCKPIT_ADS_APP_ID;else process.env.COCKPIT_ADS_APP_ID=original;}
});

test('default sales comparison prepares one cohort for both seven-day periods before either interactive request',async()=>{
 setup();
 const previously=process.env.COCKPIT_ORDER_APP_ID;process.env.COCKPIT_ORDER_APP_ID=shop.appId;
 const connected={...shop,status:'CONNECTED',environment:'live'};
 let lists=0;
 const collector=new CockpitCollector({list:async()=>[connected],read:async(_id:string,_actor:string,path:string)=>{
  if(path.endsWith('get_order_list')){lists++;return {order_list:[],more:false};}
  if(path.endsWith('get_return_list'))return {return:[],more:false};
  throw Error(path);
 }} as any);
 try{
  await collector.prepareDefaultReports();assert.equal(lists,1);
  const today=localDate(Date.now(),shop.region);
  const back=(n:number)=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10);
  for(const [from,to] of [[back(6),today],[back(13),back(7)]]){
   const result=await collector.salesView(shop,from,to,true);assert.equal(result.syncing,false);assert.equal(result.complete,true);
  }
  assert.equal(lists,1);
 }finally{collector.onModuleDestroy();if(previously===undefined)delete process.env.COCKPIT_ORDER_APP_ID;else process.env.COCKPIT_ORDER_APP_ID=previously;}
});

test('a custom range stitches adjoining snapshots by date using newest coverage and never doubles an order or fabricates a missing day',async()=>{
 setup();
 const c=new CockpitCollector({read:async()=>{throw Error('missing source');}} as any);
 const dates=['2026-11-29','2026-11-30','2026-12-01'],now=Date.now();
 for(const [start,end,at,price] of [[0,1,now-2000,5],[1,2,now-1000,10]] as const){
  const slice=dates.slice(start,end+1);
  for(const kind of ['ad-costs','sales']){
   const key=c['key'](shop,kind,dates[start],dates[end]);
   c['state'].entries[key]={at,value:kind==='sales'?{orders:slice.map(date=>({date,id:date,net:price})),returnsComplete:true,complete:true,issues:[]}:{daily:slice.map(date=>({date,expense:price})),complete:true,adSpend:price*2}};
  }
 }
 try{
  const sales=await c.salesView(shop,dates[0],dates[2],true);
  assert.equal(sales.syncing,false);
  assert.deepEqual(sales.orders.map((o:any)=>o.net),[5,10,10]);
  const ads=await c.adCostView(shop,dates[0],dates[2]);
  assert.equal(ads.adSpend,25);assert.equal(ads.adReportAt,new Date(now-2000).toISOString());
  await assert.rejects(c.adCostView(shop,'2026-11-28',dates[2]),/missing source/);
 }finally{c.onModuleDestroy();}
});

test('order drawer obtains the purchased items’ current package sizes within the order shop',async()=>{
 setup();
 const item_list=[{item_id:7,item_name:'Camera'},{item_id:7},{item_id:8,item_name:'Mount'}];
 const c=new CockpitCollector({read:async(id:string,_actor:string,path:string,q:any)=>{
  assert.equal(id,shop.id);
  if(path.endsWith('get_order_detail')){
   assert.match(q.response_optional_fields,/actual_shipping_fee_confirmed/);
   return {order_list:[{order_sn:'ORDER0001',create_time:1787887672,currency:'PHP',order_status:'COMPLETED',item_list,
    estimated_shipping_fee:20,actual_shipping_fee:21,actual_shipping_fee_confirmed:true,order_chargeable_weight_gram:500}]};
  }
  if(path.endsWith('get_item_base_info')){
   assert.equal(q.item_id_list,'7,8');return {item_list:[{item_id:7,item_name:'Camera',dimension:{package_length:10,package_width:8,package_height:5}}]};
  }
  if(path.endsWith('get_escrow_detail'))return {order_income:{}};
  throw Error(path);
 }} as any);
 const detail=await c.detail(shop,'ORDER0001');
 assert.deepEqual(detail.currentPackageSizes.map(s=>s.cm),[[10,8,5],null]);
 assert.equal(detail.rawOrder?.actual_shipping_fee_confirmed,true);
});

test('updated order with failed settlement read does not reuse stale sales and recovers on retry',async()=>{
 setup();
 const date=localDate(Date.now(),'PH');
 const order={order_sn:'ORDER123',order_status:'COMPLETED',currency:'PHP',create_time:Math.floor(Date.now()/1000)};
 let reads=0;
 const collector=new CockpitCollector({read:async(_id:string,_actor:string,path:string)=>{
  if(path.endsWith('get_order_list')||path.endsWith('get_order_detail'))return {order_list:[order],more:false};
  if(path.endsWith('get_return_list'))return {return:[],more:false};
  if(path.endsWith('get_escrow_detail')){
   reads++;
   if(reads===2)throw Error('settlement unavailable');
   return {order_income:{original_cost_of_goods_sold:10,cost_of_goods_sold:reads===1?10:8}};
  }
  throw Error(path);
 }} as any);
 const read=()=>collector.sales(shop,date,date,300000);
 assert.equal((await read()).orders[0].net,1000);
 const failed=await read();
 assert.equal(failed.orders[0].net,null);
 assert.equal(failed.orders[0].rawEscrow,null);
 assert.equal((await read()).orders[0].net,800);
});

test('persistent item catalog keeps titles and thumbnails across restarts, historical windows, and rule directory without extra item reads',async()=>{
 setup();
 const realNow=Date.now;let now=Date.parse('2026-12-16T04:00:00Z');Date.now=()=>now;
 let itemReads=0;
 const upstream={read:async(_id:string,_actor:string,path:string)=>{
  if(path.endsWith('get_product_level_campaign_id_list'))return {campaign_list:[{campaign_id:10}],has_next_page:false};
  if(path.endsWith('get_product_level_campaign_setting_info'))return {campaign_list:[{campaign_id:10,common_info:{ad_name:'Raw Ad 10',campaign_status:'ongoing',ad_type:'manual',campaign_budget:50,item_id_list:[501]}}]};
  if(path.endsWith('get_product_campaign_daily_performance'))return {campaign_list:[{campaign_id:10,metrics_list:[{date:'16-12-2026',expense:5,broad_gmv:40},{date:'15-12-2026',expense:6,broad_gmv:48}]}]};
  if(path.endsWith('get_product_campaign_hourly_performance'))return {campaign_list:[{campaign_id:10,ad_name:'Single Random Item Title',metrics_list:[{date:'16-12-2026',hour:10,expense:2,broad_gmv:16}]},{campaign_id:900,ad_name:'Single Random Item Title',metrics_list:[{date:'16-12-2026',hour:10,expense:2,broad_gmv:16}]}]};
  if(path.endsWith('get_item_base_info')){itemReads++;return {item_list:[{item_id:501,item_name:'Solar CCTV Camera',image:{image_url_list:['https://cf.shopee.ph/file/cam501']}}]};}
  if(path.endsWith('get_gms_campaign_performance'))return {campaign_id:900,report:{expense:12,broad_gmv:72,broad_roi:6}};
  if(path.endsWith('get_gms_item_performance'))return {result_list:[],has_next_page:false};
  throw Error(path);
 }};
 try{
  const first=new CockpitCollector(upstream as any);
  const todayRes=await first.ads(shop);
  assert.equal(todayRes.campaigns[0].name,'Solar CCTV Camera');
  assert.equal(todayRes.campaigns[0].products?.[0].image,'https://cf.shopee.ph/file/cam501');
  const gmsRes=await first.shopPerformance(shop,'2026-12-16','2026-12-16',true);
  assert.ok(gmsRes.campaignId);
  assert.equal(gmsRes.name,'全店 GMV Max','hourly single-item ad_name must not overwrite Shop GMV Max label');
  first.onModuleDestroy();
  now=Date.parse('2026-12-17T04:00:00Z');
  const restarted=new CockpitCollector(upstream as any);
  const hist=await restarted.ads(shop,'2026-12-15','2026-12-16');
  assert.equal(itemReads,1,'historical read must reuse persistent item catalog without extra get_item_base_info calls');
  assert.equal(hist.campaigns[0].name,'Solar CCTV Camera');
  assert.equal((hist.campaigns[0] as any).productLabels?.[0].image,'https://cf.shopee.ph/file/cam501');
  const dir=restarted.campaignDirectory(shop);
  assert.equal(dir[0].name,'Solar CCTV Camera');
  assert.equal(dir[0].productImage,'https://cf.shopee.ph/file/cam501');
  assert.equal(dir[0].products?.[0].image,'https://cf.shopee.ph/file/cam501');
  restarted.onModuleDestroy();
 }finally{Date.now=realNow;}
});

test('standalone Shop GMV Max stays visible when ads read succeeds, while paused GMS in setting list remains excluded',async()=>{
 setup();
 const {CockpitLiveController}=await import('../src/cockpit-live');
 const savedAds=process.env.COCKPIT_ADS_APP_ID;process.env.COCKPIT_ADS_APP_ID=shop.appId;
 let gmsPausedInSettings=false,gmsExpense=25;
 const upstream={read:async(_id:string,_actor:string,path:string)=>{
  if(path.endsWith('get_product_level_campaign_id_list'))return {campaign_list:gmsPausedInSettings?[{campaign_id:1},{campaign_id:99}]:[{campaign_id:1}],has_next_page:false};
  if(path.endsWith('get_product_level_campaign_setting_info'))return {campaign_list:[{campaign_id:1,common_info:{ad_name:'Paused Manual',campaign_status:'paused',ad_type:'manual',campaign_budget:10,item_id_list:[]}},...(gmsPausedInSettings?[{campaign_id:99,common_info:{ad_name:'Paused GMS',campaign_status:'paused',ad_type:'gms',campaign_budget:0,item_id_list:[]}}]:[])]};
  if(path.endsWith('get_gms_campaign_performance'))return {campaign_id:99,report:{expense:gmsExpense,broad_gmv:gmsExpense*4,broad_roi:4}};
  if(path.endsWith('get_product_campaign_hourly_performance'))return {campaign_list:[{campaign_id:99,ad_name:'Random Item',metrics_list:[{date:platformDate(localDate(Date.now(),'PH')),hour:10,expense:5,broad_gmv:20}]}]};
  throw Error(path);
 }};
 const collector=new CockpitCollector(upstream as any);
 const live=new CockpitLiveController({shops:async()=>[shop],me:async()=>({id:'admin',email:'admin@example.com'})} as any,collector,{list:()=>[]} as any);
 const req={sessionId:'s'} as any;
 try{
  const today=localDate(Date.now(),'PH');
  const lowSpend=await live.workbench(req,{from:today,to:today});
  assert.equal(lowSpend.campaigns.length,1);
  assert.equal(lowSpend.campaigns[0].type,'gms');
  assert.equal(lowSpend.campaigns[0].gmsStandalone,true);
  assert.equal(lowSpend.campaigns[0].name,'全店 GMV Max');
  assert.deepEqual(lowSpend.campaigns[0].riskReasons,[],'spend below default 150 PHP floor must not trigger false ROI alert');
  gmsExpense=200;
  collector['state'].entries={};
  const active=await live.workbench(req,{from:today,to:today});
  assert.deepEqual(active.campaigns[0].riskReasons,['广告回报低于目标']);
  gmsPausedInSettings=true;
  collector.invalidateAds(shop);
  const paused=await live.workbench(req,{from:today,to:today});
  assert.equal(paused.campaigns.length,0,'GMS explicitly marked paused in campaign settings must remain filtered out');
 }finally{collector.onModuleDestroy();if(savedAds===undefined)delete process.env.COCKPIT_ADS_APP_ID;else process.env.COCKPIT_ADS_APP_ID=savedAds;}
});
