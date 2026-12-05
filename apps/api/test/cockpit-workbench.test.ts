import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {CockpitWorkbenchController,costMetrics,effectiveRule,initialState,loadWorkbench,mutateWorkbench,triggered,workbenchData} from '../src/cockpit-workbench';
import {CockpitController} from '../src/cockpit';
const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});const directory=mkdtempSync(resolve(root,'cockpit-workbench-'));process.env.COCKPIT_STATE_FILE=resolve(directory,'state.json');process.env.COCKPIT_OFFLINE='true';process.env.NODE_ENV='test';
test('cash expenses preserve unknowns, exclude commission and never combine currencies',()=>{
 const data=workbenchData('sample');const ph=data.costs[0];assert.deepEqual(costMetrics(ph),{cash:80000,fees:92000,rate:.2,roi:5});assert.equal(costMetrics({...ph,commission:999999}).fees,92000);assert.equal(costMetrics({...ph,bonusUsed:null}).fees,null);assert.equal(costMetrics({...ph,meta:null}).roi,null);assert.equal(costMetrics({...ph,netSales:0}).rate,null);assert.equal(costMetrics({...ph,adSpend:0,bonusUsed:0,meta:0}).roi,null);
});
test('daily custom limits use OR; default trends use strict boundaries; paused plans never alert',()=>{
 const c=workbenchData('sample').campaigns[0],r=initialState().rules[0];assert.equal(triggered(c,r).length,2);assert.deepEqual(triggered({...c,status:'paused'},r),[]);assert.deepEqual(triggered({...c,previousHourSpend:0,previousRoas:0},r),[]);assert.deepEqual(triggered({...c,hourSpend:15000,roas:2.94},r),[]);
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
