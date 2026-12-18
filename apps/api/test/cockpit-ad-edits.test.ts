import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {CockpitAdEdits} from '../src/cockpit-ad-edits';
import {PlatformWriteError} from '../src/shopee-client';
function setup(){const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});const dir=mkdtempSync(resolve(root,'ad-edits-'));process.env.COCKPIT_STATE_FILE=resolve(dir,'workbench.json');}
const request=()=>({requestId:randomUUID(),field:'budget',value:20,expected:10});
test('platform settings are confirmed by fresh read-back and same submission never writes twice',async()=>{
 setup();let budget=10,writes=0;const upstream={read:async()=>({campaign_list:[{campaign_id:1,common_info:{ad_type:'manual',campaign_budget:budget}}]}),write:async(_id:string,_actor:string,_path:string,b:any)=>{writes++;budget=b.budget;return {};}};
 const c=new CockpitAdEdits(upstream as any),q=request();assert.equal((await c.apply('conn','1','user',q)).status,'CONFIRMED');assert.equal((await c.apply('conn','1','user',q)).status,'CONFIRMED');assert.equal(writes,1);assert.equal(budget,20);
});
test('stale expected value and unsupported bidding target never reach platform writes',async()=>{
 setup();let writes=0;const c=new CockpitAdEdits({read:async()=>({campaign_list:[{campaign_id:1,common_info:{ad_type:'manual',campaign_budget:11}}]}),write:async()=>{writes++;}} as any);
 await assert.rejects(()=>c.apply('conn','1','user',request()),/变化/);await assert.rejects(()=>c.apply('conn','1','user',{...request(),field:'targetRoas'}),/自动出价/);assert.equal(writes,0);
});
test('uncertain write outcome stays blocked across restart until read-back proves the requested result',async()=>{
 setup();let budget=10,writes=0;const upstream={read:async()=>({campaign_list:[{campaign_id:1,common_info:{ad_type:'manual',campaign_budget:budget}}]}),write:async()=>{writes++;throw new PlatformWriteError(true,'timeout');}};
 const c=new CockpitAdEdits(upstream as any),q=request(),r=await c.apply('conn','1','user',q);assert.equal(r.status,'UNKNOWN');
 const restarted=new CockpitAdEdits(upstream as any);await assert.rejects(()=>restarted.apply('conn','1','user',request()),/核对/);assert.equal(writes,1);budget=20;assert.equal((await restarted.reconcile('conn','user',q.requestId)).status,'CONFIRMED');
});
test('definitive platform rejection never becomes successful because an existing field happens to match',async()=>{
 setup();const c=new CockpitAdEdits({read:async()=>({campaign_list:[{campaign_id:1,common_info:{ad_type:'manual',campaign_budget:10}}]}),write:async()=>{throw new PlatformWriteError(false,'no permission');}} as any);assert.equal((await c.apply('conn','1','user',request())).status,'REJECTED');
});
test('concurrent duplicate submissions claim one durable operation before writing',async()=>{
 setup();let budget=10,writes=0;const upstream={read:async()=>{await new Promise(r=>setTimeout(r,2));return {campaign_list:[{campaign_id:1,common_info:{ad_type:'manual',campaign_budget:budget}}]};},write:async(_id:string,_actor:string,_path:string,b:any)=>{writes++;await new Promise(r=>setTimeout(r,10));budget=b.budget;return {};}};
 const c=new CockpitAdEdits(upstream as any),q=request();await Promise.all([c.apply('conn','1','user',q),c.apply('conn','1','user',q)]);assert.equal(writes,1);
});
test('platform budget zero is a supported unlimited value, not rejected as missing money',async()=>{
 setup();let budget=10;const c=new CockpitAdEdits({read:async()=>({campaign_list:[{campaign_id:1,common_info:{ad_type:'manual',campaign_budget:budget}}]}),write:async(_id:string,_actor:string,_path:string,b:any)=>{budget=b.budget;return {};}} as any);
 assert.equal((await c.apply('conn','1','user',{...request(),value:0})).status,'CONFIRMED');assert.equal(budget,0);
});
test('auto bidding target changes are sent to the manual campaign endpoint and confirmed by target read-back',async()=>{
 setup();
 let target=3;
 const upstream={
  read:async()=>({campaign_list:[{campaign_id:1,common_info:{ad_type:'manual',bidding_method:'auto',campaign_budget:10},auto_bidding_info:{roas_target:target}}]}),
  write:async(_id:string,_actor:string,path:string,body:any)=>{
   assert.equal(path,'/api/v2/ads/edit_manual_product_ads');
   assert.equal(body.edit_action,'change_roas_target');
   assert.equal(body.budget,undefined);
   target=body.roas_target;
  }
 };
 const edits=new CockpitAdEdits(upstream as any);
 assert.equal((await edits.apply('conn','1','user',{...request(),field:'targetRoas',expected:3,value:3.5})).status,'CONFIRMED');
 assert.equal(target,3.5);
});
