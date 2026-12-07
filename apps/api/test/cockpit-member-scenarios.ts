import assert from 'node:assert/strict';
import type {INestApplication} from '@nestjs/common';
import {writeFileSync} from 'node:fs';
import {initialState} from '../src/cockpit-workbench';
import {Database} from '../src/database';
import {CockpitAdEdits} from '../src/cockpit-ad-edits';
import {CockpitCollector} from '../src/cockpit-collector';
import {mapLiveOrder} from '../src/cockpit-metrics';
import {CockpitProductionClient} from '../src/cockpit-production-client';
import {Shops} from '../src/shops';

// This runs in the standalone test's isolated, migrated local Postgres schema.
// Only the upstream Shopee responses are fixtures.
export async function verifyMemberAccess(app:INestApplication,url:string,admin:string) {
 const db=app.get(Database),collector=app.get(CockpitCollector);
 const date='2026-12-01',since=Math.floor(Date.parse(date+'T08:00:00Z')/1000);
 process.env.COCKPIT_ORDER_APP_ID='orders';process.env.COCKPIT_ADS_APP_ID='ads';
 const row=(shopId:string,appId:string,environment='live')=>({id:appId+shopId,shopId,appId,shopName:'同名测试店',partnerId:'test',region:'PH',environment,accessTokenCipher:'fixture',refreshTokenCipher:'fixture',accessExpiresAt:new Date(Date.now()+86400000)});
 await db.shopConnection.createMany({data:[row('11','orders'),row('11','ads'),row('22','orders'),row('22','ads'),row('11','sandbox','sandbox')]});
 const order=(s:any)=>mapLiveOrder({order_sn:'ORDER'+s.shopId,create_time:since,order_status:'COMPLETED',currency:'PHP',total_amount:99,item_list:[{item_id:1,item_name:'Sample',model_quantity_purchased:1}]},s,{order_income:{order_ams_commission_fee:4,extra_settlement_secret:'hidden',original_cost_of_goods_sold:99,cost_of_goods_sold:99,service_fee:1}},[],true);
 Object.assign(collector,{
  salesView:async(s:any)=>({orders:[order(s)],returnsComplete:true,complete:true,issues:[],at:date}),
  detail:async(s:any)=>order(s),
  ads:async()=>({campaigns:[],issues:[],complete:true,at:date}),
  shopPerformance:async()=>({available:false}),
  adCosts:async()=>({adSpend:0,daily:[]})
 });
 const request=(path:string,session:string,method='GET',body?:unknown)=>fetch(url+'/api/v1'+path,{method,headers:{Cookie:session,Origin:process.env.WEB_ORIGIN!,'Content-Type':'application/json','x-cockpit-member':'admin'},body:body===undefined?undefined:JSON.stringify(body)});
 const list=await(await request('/cockpit/members',admin)).json();
 assert.deepEqual(list.shops.map((s:any)=>s.shopId).sort(),['11','22']);
 const adminId=list.members.find((m:any)=>m.role==='admin').id;
 const email='ops@example.test',password='fixture-member-password';
 const profile={name:'测试运营',role:'operator',sales:true,commission:false,shops:['11'],enabled:true};
 assert.equal((await request('/cockpit/members',admin,'POST',{...profile,email,password,shops:['33']})).status,400);
 assert.equal((await request('/cockpit/members',admin,'POST',{...profile,email,password,role:'admin'})).status,400);
 const saved=await request('/cockpit/members',admin,'POST',{...profile,email,password});assert.equal(saved.status,201);
 const {id}=await saved.json();
 assert.equal((await request('/cockpit/members',admin,'POST',{...profile,email,password})).status,409);
 assert.equal((await request('/cockpit/members/'+adminId,admin,'PATCH',{...profile,revision:1})).status,403);
 const login=await request('/auth/login','','POST',{email,password});assert.equal(login.status,201);
 const member=login.headers.getSetCookie()[0].split(';')[0];
 let platformMutations=0;
 const platformEdits=app.get(CockpitAdEdits);
 Object.assign(platformEdits,{apply:async()=>{platformMutations++;return {status:'PENDING'};},reconcile:async()=>{platformMutations++;return {status:'PENDING'};}});
 const requestId='f54fb548-ee56-4f4a-8da8-124c8bd0c919';
 const edit={connectionId:'ads11',field:'budget',value:200,expected:100,requestId};
 for(const path of ['/cockpit/campaigns/123/settings','/cockpit/campaigns/'+requestId+'/reconcile']){
  assert.equal((await request(path,member,'POST',edit)).status,403);
  assert.equal(platformMutations,0);
 }
 assert.equal((await request('/cockpit/campaigns/123/settings',admin,'POST',edit)).status,201);
 assert.equal((await request('/cockpit/campaigns/'+requestId+'/reconcile',admin,'POST',edit)).status,201);
 assert.equal(platformMutations,2);
 const me=await(await request('/auth/me',member)).json();assert.deepEqual(me.cockpit.shops,['11']);assert.equal(me.cockpit.role,'operator');assert.equal(me.cockpit.commission,false);
 for(const path of ['/cockpit/members','/shops','/cockpit/diagnostics','/cockpit/audit','/cockpit/commerce/users','/cockpit/unknown'])assert.equal((await request(path,member)).status,403,path);
 assert.equal((await request('/cockpit/members/'+id,member,'PATCH',{...profile,revision:1})).status,403);
 const salesPath='/cockpit/sales?from='+date+'&to='+date;
 const sales=await(await request(salesPath,member)).json();assert.deepEqual(sales.orders.map((o:any)=>o.id),['ORDER11']);
 assert.equal((await(await request(salesPath+'&shop=orders22',member)).json()).orders.length,0);
 assert.equal((await request('/cockpit/orders/ORDER22?connection=orders22',member)).status,400);
 const detail=await(await request('/cockpit/orders/ORDER11?connection=orders11',member)).json();
 assert.equal(detail.rawOrder.item_list[0].item_name,'Sample');assert.equal(detail.rawEscrow.order_income.service_fee,1);
 assert.ok(!JSON.stringify(detail).includes('commission_fee'));assert.ok(!JSON.stringify(detail).includes('extra_settlement_secret'));
 const state=initialState();
 for(const shopId of ['11','22']){
  const event={id:'e'+shopId,campaignId:shopId+':123',source:'live',date,shop:'同名测试店',currency:'PHP',campaignName:'已归档计划',reasons:['投放超预算']};
  state.events[event.id]=event;
 }
 writeFileSync(process.env.COCKPIT_STATE_FILE!,JSON.stringify(state));
 const inbox=await(await request('/cockpit/inbox',member)).json();assert.equal(inbox.pending,1);
 const dashboard=await(await request('/cockpit/workbench',member)).json();assert.deepEqual(dashboard.alerts.map((a:any)=>a.id),['e11']);assert.equal(dashboard.collector,null);
 const handle={version:dashboard.version,action:'handle',note:'运营已核实'};
 assert.equal((await request('/cockpit/workbench',member,'POST',{...handle,alertId:'e22'})).status,403);
 assert.equal((await request('/cockpit/workbench',member,'POST',{...handle,alertId:'e11'})).status,201);
 assert.equal((await(await request('/cockpit/inbox',member)).json()).pending,0);
 const fees=await(await request('/cockpit/finance?from='+date+'&to='+date,member)).json();assert.equal(fees.rows.length,1);assert.equal(fees.rows[0].netSales,9900);assert.equal(fees.rows[0].commission,null);
 const client=app.get(CockpitProductionClient),session=await db.session.findFirstOrThrow({where:{userId:id}});
 const reads=app.get(Shops);let count=0;Object.assign(reads,{read:async()=>({count:++count})});
 assert.deepEqual((await client.shops(session.id)).map(s=>s.id).sort(),['ads11','orders11']);
 await assert.rejects(client.cockpitRead(session.id,'orders11','get_escrow_detail',{order_sn:'ORDER11'}),/不能读取完整订单/);
 assert.deepEqual(await client.cockpitRead(session.id,'ads11','get_all_cpc_ads_daily_performance',{start_date:'01-12-2026',end_date:'01-12-2026'}),{count:1});
 const finance={...profile,role:'finance',shops:['22'],sales:false,commission:true};
 assert.equal((await request('/cockpit/members/'+id,admin,'PATCH',{...finance,revision:1})).status,200);
 assert.equal((await request('/cockpit/members/'+id,admin,'PATCH',{...profile,revision:1})).status,409);
 await assert.rejects(client.cockpitRead(session.id,'ads11','get_all_cpc_ads_daily_performance',{start_date:'01-12-2026',end_date:'01-12-2026'}),/无该店铺权限/);assert.equal(count,1);
 assert.deepEqual((await client.shops(session.id)).map(s=>s.id).sort(),['ads22','orders22']);
 assert.equal((await request(salesPath,member)).status,403);
 assert.equal((await request('/cockpit/orders/ORDER22?connection=orders22',member)).status,403);
 assert.equal((await request('/cockpit/workbench',member,'POST',{action:'rule'})).status,403);
 for(const path of ['/cockpit/campaigns/123/settings','/cockpit/campaigns/'+requestId+'/reconcile']){
  assert.equal((await request(path,member,'POST',{...edit,connectionId:'ads22'})).status,403);
  assert.equal(platformMutations,2);
 }
 const changed=await(await request('/cockpit/finance?from='+date+'&to='+date,member)).json();assert.equal(changed.rows.length,1);assert.equal(changed.rows[0].netSales,null);assert.equal(changed.rows[0].commission,400);assert.equal(changed.rows[0].roi,null);
 const permissions=(await(await request('/cockpit/members',admin)).json()).members.find((m:any)=>m.id===id);
 assert.equal(permissions.revision,2);assert.ok(!JSON.stringify(permissions).toLowerCase().includes('password'));
 assert.equal((await request('/cockpit/members/'+id,admin,'PATCH',{...finance,shops:[],revision:2})).status,200);
 assert.deepEqual((await(await request('/cockpit/finance?from='+date+'&to='+date,member)).json()).rows,[]);
 assert.equal((await request('/cockpit/members/'+id,admin,'PATCH',{...finance,enabled:false,revision:3})).status,200);
 assert.equal((await request('/auth/me',member)).status,401);
 assert.equal((await request('/auth/login','','POST',{email,password})).status,401);
 assert.equal(await db.session.count({where:{userId:id}}),0);
 assert.equal(await db.auditLog.count({where:{target:id}}),4);
}
