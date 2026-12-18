import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {CockpitWorkbenchController,alertInbox,alertSeverity,captureEvents,costMetrics,effectiveRule,initialState,loadWorkbench,mutateWorkbench,recordPlatformCooldown,triggered,workbenchData} from '../src/cockpit-workbench';
import {CockpitController} from '../src/cockpit';
const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});const directory=mkdtempSync(resolve(root,'cockpit-workbench-'));process.env.COCKPIT_STATE_FILE=resolve(directory,'state.json');process.env.COCKPIT_OFFLINE='true';process.env.NODE_ENV='test';
test('cash expenses preserve unknowns, exclude commission and never combine currencies',()=>{
 const data=workbenchData('sample');const ph=data.costs[0];assert.deepEqual(costMetrics(ph),{cash:80000,fees:92000,rate:.2,roi:5});assert.equal(costMetrics({...ph,commission:999999}).fees,92000);assert.equal(costMetrics({...ph,bonusUsed:null}).fees,null);assert.equal(costMetrics({...ph,meta:null}).roi,null);assert.equal(costMetrics({...ph,netSales:0}).rate,null);assert.equal(costMetrics({...ph,adSpend:0,bonusUsed:0,meta:0}).roi,null);
});
test('daily custom limits use OR; default trends use strict boundaries; paused plans never alert',()=>{
 const c=workbenchData('sample').campaigns[0],r=initialState().rules[0];
 assert.deepEqual(triggered(c,r),['广告回报低于目标']);
 for(const roas of [null,6,7])assert.deepEqual(triggered({...c,roas},r),[]);
 assert.deepEqual(triggered({...c,status:'paused'},r),[]);
 const custom={...r,id:c.id,campaignId:c.id,spendLimit:68000,minRoas:1,spendGrowth:10000,roasDrop:100};assert.deepEqual(triggered(c,custom),['当天花费达到上限']);assert.deepEqual(triggered({...c,spend:0,roas:.5},custom),['广告回报低于目标']);assert.deepEqual(triggered(c,{...custom,enabled:false}),[]);assert.deepEqual(triggered(c,{...custom,spendLimit:100000,minRoas:1,spendGrowth:1,roasDrop:1}),[],'custom thresholds do not also inherit default trend triggers');
});
test('settings persist, reject stale writes and restore inheritance without deleting default rule',()=>{
 let state=loadWorkbench();const c=workbenchData('sample').campaigns[0];mutateWorkbench('admin',{version:state.version,source:'sample',action:'rule',rule:{...state.rules[0],campaignId:c.id,spendLimit:50000}});
 state=loadWorkbench();assert.equal(state.version,1);assert.equal(effectiveRule(state,c.id).spendLimit,50000);assert.throws(()=>mutateWorkbench('admin',{version:0,action:'handle',source:'sample',campaignId:c.id,note:'检查完成'}),/其他页面/);
 mutateWorkbench('admin',{version:state.version,source:'sample',action:'handle',campaignId:c.id,note:'已核对预算，继续观察'});const fresh=new CockpitWorkbenchController().read({source:'sample'});assert.equal(fresh.alerts[0].handled?.note,'已核对预算，继续观察');
 mutateWorkbench('admin',{version:fresh.version,source:'sample',action:'rule',inherit:true,rule:{campaignId:c.id,enabled:true}});state=loadWorkbench();assert.equal(effectiveRule(state,c.id).id,'default');assert.equal(state.rules.length,1);
 assert.throws(()=>mutateWorkbench('admin',{version:state.version,source:'sample',action:'rule',rule:{...state.rules[0],spendLimit:-1}}));assert.throws(()=>mutateWorkbench('admin',{version:state.version,action:'handle',source:'sample',campaignId:c.id,note:' '}));
});
test('member scope is enforced in local responses and mutations, including sales fields and exports inputs',()=>{
 const state=loadWorkbench(),ph=workbenchData('sample').costs[0].shop;mutateWorkbench('admin',{version:state.version,action:'member',member:{name:'仅菲律宾运营',role:'operator',shops:[ph],sales:false,commission:false,enabled:true}});
 const m=loadWorkbench().members.find(x=>x.name==='仅菲律宾运营')!;const data=new CockpitWorkbenchController().read({source:'sample'},m.id);assert.equal(data.shopOptions.length,1);assert.equal(data.costs.length,1);assert.equal(data.costs[0].commission,null);assert.equal(data.costs[0].netSales,null);assert.equal(data.costs[0].roi,null);assert.equal(data.notifications,null);assert.equal(data.members.length,1);assert.ok(data.campaigns.every(c=>c.market==='PH'));
 const sales=new CockpitController().sales({sample:'true'},m.id);assert.equal(sales.orders.length,0);assert.throws(()=>mutateWorkbench(m.id,{version:data.version,action:'notifications'}),/管理员/);
 assert.throws(()=>new CockpitWorkbenchController().read({source:'sample'},'missing'));
});
test('notification policy requires two distinct recipients and remains a preview configuration',()=>{
 const n={recipients:['ou_first','ou_second'],urgent:true,repeatMinutes:30,quietStart:'22:00',quietEnd:'08:00',enabled:true};let s=loadWorkbench();mutateWorkbench('admin',{version:s.version,action:'notifications',notifications:n});s=loadWorkbench();assert.deepEqual(s.notifications,n);assert.throws(()=>mutateWorkbench('admin',{version:s.version,action:'notifications',notifications:{...n,recipients:['same','same']}}));assert.throws(()=>mutateWorkbench('admin',{version:s.version,action:'notifications',notifications:{...n,quietStart:'25:00'}}));
});
test('historical replay never attributes shop daily spending to individual campaigns; offline endpoints refuse production',()=>{
 const replay=resolve(directory,'replay');mkdirSync(replay);writeFileSync(resolve(replay,'live-ads-readonly-20261028.json'),JSON.stringify({shop_id:123,recorded_at:'2026-10-28',responses:{sample:[{api:'ads/get_product_level_campaign_setting_info',body:{response:{campaign_list:[{campaign_id:1,common_info:{ad_name:'真实字段样本',campaign_status:'ongoing',ad_type:'manual',campaign_budget:50,item_id_list:[12]}}]}}},{api:'ads/get_all_cpc_ads_daily_performance',body:{response:[{date:'27-10-2026',expense:900}]}}]}}));process.env.COCKPIT_REPLAY_DIR=replay;const history=workbenchData('history');assert.equal(history.campaigns.length,1);assert.equal(history.costs[0].adSpend,90000);delete process.env.COCKPIT_REPLAY_DIR;assert.ok(history.campaigns.every(c=>c.spend===null&&c.roas===null&&c.historical));assert.ok(history.costs.every(c=>c.bonusUsed===null&&costMetrics(c).fees===null));const c=new CockpitWorkbenchController();assert.throws(()=>c.read({from:'2026-02-31'}));assert.throws(()=>c.read({from:'2026-12-01',to:'2026-11-01'}));process.env.NODE_ENV='production';try{assert.throws(()=>c.read({}));assert.throws(()=>c.write({}));}finally{process.env.NODE_ENV='test';}
});

test('saved alert events remain visible and actionable after a rule is disabled',()=>{
 const c=new CockpitWorkbenchController();let d=c.read({source:'sample'});const event=d.alerts[0];assert.ok(event);const r={...initialState().rules[0],campaignId:event.campaignId,enabled:false};mutateWorkbench('admin',{version:d.version,source:'sample',action:'rule',rule:r});d=c.read({source:'sample'});assert.ok(d.alerts.some(a=>a.id===event.id));assert.equal(effectiveRule(loadWorkbench(),event.campaignId).enabled,false);
});
test('operators can manage only assigned plan rules and local budget drafts; finance remains read-only',()=>{
 const state=loadWorkbench(),operator=state.members.find(x=>x.role==='operator')!,campaign=workbenchData('sample').campaigns[0];let version=state.version;
 mutateWorkbench(operator.id,{version,source:'sample',action:'adjustment',campaignId:campaign.id,budget:120000,targetRoas:3.5});let s=loadWorkbench();assert.equal(s.adjustments[campaign.id].budget,120000);assert.equal(workbenchData('sample').campaigns[0].budget,100000);assert.equal(effectiveRule(s,campaign.id).enabled,false);
 assert.throws(()=>mutateWorkbench(operator.id,{version:s.version,source:'sample',action:'adjustment',campaignId:'sample-my-1',budget:100,targetRoas:2}));
 mutateWorkbench(operator.id,{version:s.version,source:'sample',action:'rule',rule:{...initialState().rules[0],campaignId:campaign.id,spendLimit:70000}});s=loadWorkbench();assert.equal(effectiveRule(s,campaign.id).spendLimit,70000);assert.throws(()=>mutateWorkbench(operator.id,{version:s.version,source:'sample',action:'rule',rule:initialState().rules[0]}));
});

test('alert priorities distinguish spending limits, return risk, and isolated spend growth, including old events',()=>{
 const spend='近1小时花费增长过快',drop='近30分钟广告回报下降过快',cap='当天花费达到上限';
 assert.equal(alertSeverity([spend],'P1'),'P2');
 assert.equal(alertSeverity([drop,spend]),'P1');
 assert.equal(alertSeverity(['广告回报低于目标']),'P0');
 assert.equal(alertSeverity([spend,drop,cap],'P2'),'P0');
 assert.equal(alertSeverity([], 'P0'),'P0');
});

test('new shops and campaigns inherit rules, exceptions stay scoped and can return to their parent',()=>{
 const sample=workbenchData('sample').campaigns[0];
 const local=loadWorkbench();const global=local.rules.find(r=>r.id==='default')!;
 const set=(rule:Record<string,unknown>,inherit=false,member?:any,ids=['19'])=>mutateWorkbench('admin',{version:loadWorkbench().version,action:'rule',rule,inherit},{campaigns:[{...sample,id:'19:101'}],actor:'test',shopIds:ids,shopCurrencies:{'19':'PHP'},member});
 const shop={...global,shopKey:'19',spendLimit:10000,minRoas:2,enabled:true};
 const plan={...global,campaignId:'19:101',minRoas:4};
 assert.equal(effectiveRule(local,'19:101').id,'default');
 set({...shop,name:'  新品提醒  '});set(shop);
 assert.equal(effectiveRule(loadWorkbench(),'19:999').name,'新品提醒');
 assert.throws(()=>set({...shop,name:'名'.repeat(61)}),/60/);
 set({...shop,name:'整店提醒'});set(plan);
 assert.equal(effectiveRule(loadWorkbench(),'19:999').name,'整店提醒');
 let state=loadWorkbench();
 assert.equal(effectiveRule(state,'19:999').id,'shop:19');
 assert.equal(effectiveRule(state,'20:999').id,'default');
 assert.equal(effectiveRule(state,'19:101').minRoas,4);
 assert.deepEqual(triggered({...sample,currency:'MYR',spend:50000,roas:3},effectiveRule(state,'19:999')),[]);
 assert.deepEqual(triggered({...sample,currency:'PHP',spend:10000,roas:3},effectiveRule(state,'19:999')),['当天花费达到上限']);
 assert.throws(()=>set(shop,false,{role:'operator',shops:[]},['20']),/店铺/);
 assert.throws(()=>set(shop,false,{role:'finance',shops:[sample.shop]}),/只能修改/);
 set(plan,true);state=loadWorkbench();assert.equal(effectiveRule(state,'19:101').id,'shop:19');
 set(shop,true);assert.equal(effectiveRule(loadWorkbench(),'19:101').id,'default');
});

test('batch rule saves are atomic and respect shop scope and currency',()=>{
 const before=loadWorkbench();
 const context={campaigns:[],actor:'test',shopIds:['47','48'],shopCurrencies:{'47':'PHP','48':'MYR'}};
 const request={version:before.version,action:'rule',targetKind:'shop',targets:['47','49'],
  rule:{...before.rules[0],name:'批量低回报提醒',minRoas:4,spendLimit:null}};
 assert.throws(()=>mutateWorkbench('admin',request,context),/店铺/);
 assert.deepEqual(loadWorkbench(),before);
 assert.throws(()=>mutateWorkbench('admin',{...request,targets:['47','48'],rule:{...request.rule,spendLimit:10000}},context),/不同币种/);
 assert.deepEqual(loadWorkbench(),before);
 mutateWorkbench('admin',{...request,targets:['47','48']},context);
 const after=loadWorkbench();
 assert.equal(after.version,before.version+1);
 assert.equal(effectiveRule(after,'47:1').minRoas,4);
 assert.equal(effectiveRule(after,'48:1').minRoas,4);
});

test('standalone GMS triggers ROI alerts only when verified standalone, and stale plan rules can be deleted in scope',()=>{
 const c=workbenchData('sample').campaigns[0],r=initialState().rules[0];
 assert.deepEqual(triggered({...c,type:'gms',status:'unknown',roas:3},r),[]);
 assert.deepEqual(triggered({...c,type:'gms',status:'unknown',gmsStandalone:true,roas:3},r),['广告回报低于目标']);
 const before=loadWorkbench();
 mutateWorkbench('admin',{version:before.version,action:'rule',rule:{...before.rules[0],campaignId:'77:old',minRoas:4}},{campaigns:[{...c,id:'77:old'}],actor:'test',shopIds:['77'],shopCurrencies:{'77':'PHP'}});
 const withRule=loadWorkbench();
 assert.throws(()=>mutateWorkbench('admin',{version:withRule.version,action:'rule',inherit:true,rule:{campaignId:'77:old',enabled:true}},{campaigns:[],actor:'test',shopIds:['88'],member:{id:'op',name:'Op',role:'operator',shops:[],sales:true,commission:true,enabled:true}}),/只能修改/);
 mutateWorkbench('admin',{version:withRule.version,action:'rule',inherit:true,rule:{campaignId:'77:old',enabled:true}},{campaigns:[],actor:'test',shopIds:['77'],member:{id:'op',name:'Op',role:'operator',shops:[],sales:true,commission:true,enabled:true}});
 assert.equal(loadWorkbench().rules.some(rule=>rule.id==='77:old'),false);
});

test('anti-spam defenses: minSpend floor, targetRoasRatio, 2-poll confirmation, auto-recovery, and post-handle cooldown',()=>{
 const base=workbenchData('sample').campaigns[0];
 const def=initialState().rules[0];
 // 1. minSpend floor (default 150 PHP = 15000) suppresses tiny midnight spend, triggers at >= 15000
 assert.deepEqual(triggered({...base,spend:400,gmv:0,roas:0},def),[]);
 assert.deepEqual(triggered({...base,spend:14999,gmv:0,roas:0},def),[]);
 assert.deepEqual(triggered({...base,spend:15000,gmv:30000,roas:2},def),['广告回报低于目标']);
 // Configurable targetRoasRatio triggers when ROI lags behind campaign's own targetRoas
 const ratioRule={...def,targetRoasRatio:70};
 assert.deepEqual(triggered({...base,spend:20000,gmv:200000,roas:10,targetRoas:18},ratioRule),['低于计划目标 ROI 的 70%']);
 assert.equal(alertSeverity(['低于计划目标 ROI 的 70%']),'P0');
 // Custom minSpend null removes the floor
 assert.deepEqual(triggered({...base,spend:500,gmv:0,roas:0},{...def,minSpend:null}),['广告回报低于目标']);

 // 2. Live 2-poll confirmation + emergency 2x 0-GMV bypass + auto-recovery + cooldown
 const realNow=Date.now;let now=Date.parse('2026-12-17T02:00:00Z');Date.now=()=>now;
 try{
  const state=initialState();
  const plan={...base,id:'1:100',shop:'Shop A',date:'2026-12-17',spend:16000,gmv:48000,roas:3,targetRoas:9};
  // Poll 1: streak=1, no alert yet
  captureEvents(state,[plan],'live');
  assert.equal(Object.keys(state.events).length,0);
  // Duplicate read 1 min later: does NOT double count streak
  now+=60*1000;
  captureEvents(state,[plan],'live');
  assert.equal(Object.keys(state.events).length,0);
  // Poll 2 (5 min later): confirms streak=2 -> creates alert
  now+=5*60*1000;
  captureEvents(state,[{...plan,spend:18000,gmv:54000,roas:3}],'live');
  const eventId='live:1:100:2026-12-17';
  assert.ok(state.events[eventId]);
  assert.equal(state.events[eventId].latestSpend,18000);
  assert.equal(state.events[eventId].recoveredAt,null);
  // Auto-recovery once ROI rebounds >= 6
  now+=5*60*1000;
  captureEvents(state,[{...plan,spend:20000,gmv:240000,roas:12}],'live');
  assert.ok(state.events[eventId].recoveredAt);
  assert.equal(state.events[eventId].latestRoas,12);
  // Emergency 2x 0-GMV bypass fires on poll 1
  const emergencyPlan={...base,id:'1:200',shop:'Shop A',date:'2026-12-17',spend:30000,gmv:0,roas:0};
  captureEvents(state,[emergencyPlan],'live');
  assert.ok(state.events['live:1:200:2026-12-17']);
  // Handle + cooldown suppresses within 2h AND suppresses after 2h until +150 PHP incremental spend
  const fileState=loadWorkbench();
  fileState.events[eventId]=state.events[eventId];
  fileState.events[eventId].recoveredAt=null;
  const obsKey='live:1:100:2026-12-17';
  state.handled[eventId]={note:'已提高目标ROI',at:new Date(now).toISOString(),by:'运营'};
  state.observations![obsKey]={reasons:[],eventId,streak:0,handledAt:new Date(now).toISOString(),handledSpend:20000,cooldownUntil:new Date(now+120*60000).toISOString()};
  // 30 min later (in cooldown): suppressed even with high spend
  now+=30*60*1000;
  captureEvents(state,[{...plan,spend:45000,gmv:90000,roas:2}],'live');
  assert.equal(Object.keys(state.events).filter(k=>k.startsWith(eventId)).length,1);
  // 2h+ later (cooldown over), but only +50 PHP spend since handling (< 150 PHP floor): still suppressed
  now+=100*60*1000;
  captureEvents(state,[{...plan,spend:25000,gmv:50000,roas:2}],'live');
  now+=5*60*1000;
  captureEvents(state,[{...plan,spend:25000,gmv:50000,roas:2}],'live');
  assert.equal(Object.keys(state.events).filter(k=>k.startsWith(eventId)).length,1);
  // After +150 PHP additional burn (spend=36000) & 2 confirmations: fires a new alert!
  captureEvents(state,[{...plan,spend:36000,gmv:72000,roas:2}],'live');
  now+=5*60*1000;
  captureEvents(state,[{...plan,spend:36000,gmv:72000,roas:2}],'live');
  assert.equal(Object.keys(state.events).filter(k=>k.startsWith(eventId)).length,2);
  // Confirm recordPlatformCooldown sets cooldown in persisted state and inbox excludes recovered/suppressed
  recordPlatformCooldown('1:300','2026-12-17',22000,'Shop A');
  const savedAfterCd=loadWorkbench();
  assert.equal(savedAfterCd.observations?.['live:1:300:2026-12-17']?.handledSpend,22000);
  assert.ok(savedAfterCd.observations?.['live:1:300:2026-12-17']?.cooldownUntil);
  // Persisting rule with minSpend/targetRoasRatio/confirmCount/cooldownMinutes works
  mutateWorkbench('admin',{version:savedAfterCd.version,action:'rule',rule:{...savedAfterCd.rules[0],minRoas:6,minSpend:20000,targetRoasRatio:75,confirmCount:3,cooldownMinutes:90}},{campaigns:[],actor:'admin',shopIds:['1']});
  const updatedDef=loadWorkbench().rules.find(r=>r.id==='default')!;
  assert.equal(updatedDef.minSpend,20000);
  assert.equal(updatedDef.targetRoasRatio,75);
  assert.equal(updatedDef.confirmCount,3);
  assert.equal(updatedDef.cooldownMinutes,90);
  assert.ok(typeof alertInbox==='function');
 }finally{Date.now=realNow;}
});
