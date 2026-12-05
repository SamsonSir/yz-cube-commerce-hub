import {test} from 'node:test';import assert from 'node:assert/strict';
import {collectSellerCosts,type SellerReader} from '../src/cockpit-seller-reports';
const identity={code:0,data:{shop_id:1,shop_region:'PH'}};
const report={code:0,data:{expense_local:'0.00',adv_list:[]}};
test('server collector verifies identity before requesting financial reports and supports empty complete gift batches',async()=>{
 const calls:string[]=[];const reader:SellerReader=async(path)=>{calls.push(path);return path.includes('shop_info')?identity:path.includes('account/list')?report:path.includes('list_free')?{code:0,data:{total:0,entry_list:null}}:{code:0,data:{total:0,translog_list:[]}};};
 const b=await collectSellerCosts(reader,'1','2026-11-01','2026-11-30');assert.deepEqual(b.wallet,{total:0,rows:[]});assert.deepEqual(b.catalog,{total:0,entries:[]});assert.equal(b.report,report);
 calls.length=0;await assert.rejects(()=>collectSellerCosts(reader,'2','2026-11-01','2026-11-30'),/身份/);assert.equal(calls.length,1);
});
test('failed wallet pagination does not discard a successful Meta report or fabricate a gift zero',async()=>{
 const reader:SellerReader=async path=>path.includes('shop_info')?identity:path.includes('account/list')?report:path.includes('list_free')?{code:0,data:{total:1,entry_list:[]}}:{code:5};
 const b=await collectSellerCosts(reader,'1','2026-11-01','2026-11-30');assert.equal(b.report,report);assert.equal(b.wallet,undefined);assert.equal(b.catalog,undefined);assert.ok(b.walletError);assert.ok(b.catalogError);
});
test('duplicate transactions and changing page totals are rejected rather than treated as a complete ledger',async()=>{
 let mode='duplicate';const reader:SellerReader=async(path,q)=>{if(path.includes('shop_info'))return identity;if(path.includes('account/list'))return report;if(path.includes('list_free'))return {code:0,data:{total:0,entry_list:[]}};return {code:0,data:{total:mode==='changing'&&q?.offset?3:2,translog_list:[{transaction_id:'same'}]}};};
 let b=await collectSellerCosts(reader,'1','2026-11-01','2026-11-30');assert.equal(b.wallet,undefined);assert.match(b.walletError!,/重复/);mode='changing';b=await collectSellerCosts(reader,'1','2026-11-01','2026-11-30');assert.equal(b.wallet,undefined);assert.match(b.walletError!,/变化/);
});
