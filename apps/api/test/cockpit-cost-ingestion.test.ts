import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {currencyMinor,metaObservations,saveCostObservations,pasObservations} from '../src/cockpit-cost-ingestion';
import {costEvidence,reconcileCosts} from '../src/cockpit-costs';
import {CockpitLiveController} from '../src/cockpit-live';
const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});const dir=mkdtempSync(resolve(root,'seller-cost-'));process.env.COCKPIT_COST_EVIDENCE_FILE=resolve(dir,'costs.json');
const at='2026-11-04T00:00:00Z';
const report=(total='3.30',rows=[{date:'01/11/2026 00:00:00',expense_local:'1.10'},{date:'02/11/2026 00:00:00',expense_local:'2.20'}])=>({code:0,data:{expense_local:total,adv_list:rows}});
test('successful seller report reconciles in exact minor units, stores per day, and serves independent date ranges',()=>{
 assert.equal(currencyMinor('0.29'),29);assert.throws(()=>currencyMinor('0.001'));assert.throws(()=>currencyMinor(-1));
 const rows=metaObservations('10','PHP','2026-11-01','2026-11-02',report(),at);assert.equal(rows.length,2);saveCostObservations(rows);
 assert.equal(costEvidence('10','PHP','2026-11-01','2026-11-02')?.meta,330);
 assert.equal(costEvidence('10','PHP','2026-11-02','2026-11-02')?.meta,220);
 assert.equal(costEvidence('11','PHP','2026-11-01','2026-11-02'),undefined);
 assert.equal(costEvidence('10','MYR','2026-11-01','2026-11-02'),undefined);
 assert.equal(costEvidence('10','PHP','2026-11-01','2026-11-03'),undefined,'missing dates are not invented as zero');
 const costs=reconcileCosts(1000,10000,costEvidence('10','PHP','2026-11-01','2026-11-02'));assert.equal(costs.meta,330);assert.equal(costs.cash,null);assert.equal(costs.fees,null);
});
test('failed, malformed, duplicate, out of period and unbalanced reports cannot overwrite saved evidence',()=>{
 const before=readFileSync(process.env.COCKPIT_COST_EVIDENCE_FILE!,'utf8');
 for(const b of [{code:5},report('4.00'),report('2.20',[{date:'01/11/2026 00:00:00',expense_local:'1.10'},{date:'01/11/2026 00:00:00',expense_local:'1.10'}]),report('1.00',[{date:'03/11/2026 00:00:00',expense_local:'1.00'}])])assert.throws(()=>metaObservations('10','PHP','2026-11-01','2026-11-02',b,at));
 assert.equal(readFileSync(process.env.COCKPIT_COST_EVIDENCE_FILE!,'utf8'),before);
 assert.throws(()=>saveCostObservations(metaObservations('10','PHP','2026-11-01','2026-11-02',report(),'2026-11-03T00:00:00Z')),/早于/);
});
test('empty successful report proves only the exact requested period, not missing individual daily rows',()=>{
 saveCostObservations(metaObservations('20','PHP','2026-11-01','2026-11-02',report('0.00',[]),at));
 assert.equal(costEvidence('20','PHP','2026-11-01','2026-11-02')?.meta,0);
 assert.equal(costEvidence('20','PHP','2026-11-01','2026-11-01'),undefined);
});
test('authenticated ingestion verifies connected shop and supported currency before writing, and preserves existing evidence fields',async()=>{
 const c=new CockpitLiveController({shops:async()=>[{shopId:'30',shopName:'Shop',region:'PH'}]} as any,{} as any,{} as any),req={sessionId:'session'} as any;
 const body={shopId:'30',identity:{code:0,data:{shop_id:30,shop_region:'PH'}},currency:'PHP',from:'2026-11-01',to:'2026-11-02',report:report(),collectedAt:at};
 await assert.rejects(()=>c.collectCosts(req,{...body,shopId:'other'}),/已授权/);
 await assert.rejects(()=>c.collectCosts(req,{...body,currency:'MYR'}),/站点/);
 await assert.rejects(()=>c.collectCosts(req,{...body,from:undefined}),/信息/);
 saveCostObservations([{shopId:'30',currency:'PHP',from:'2026-11-01',to:'2026-11-01',bonusUsed:100,source:'verified gift ledger',collectedAt:'2026-11-02T00:00:00Z'}]);
 const saved=await c.collectCosts(req,body);assert.equal(saved.saved,2);assert.equal(costEvidence('30','PHP','2026-11-01','2026-11-01')?.bonusUsed,100);
});

test('complete PAS ledger distinguishes grants from usage and refuses zero split placeholders',async()=>{
 const {pasObservations}=await import('../src/cockpit-cost-ingestion');const date=Date.parse('2026-11-01')/1000-8*3600;
 const grant={date,transaction_id:'G',transaction_group:'topup',amount:100000000,paid_credit:0,free_credit:100000000};
 const spend={date,transaction_id:'S',transaction_group:'deduction',amount:50000000,paid_credit:0,free_credit:0};
 const unknown=pasObservations('S','PHP','2026-11-01','2026-11-01',{total:2,rows:[grant,spend]},at);
 assert.equal(unknown.bonusGranted,100000);assert.equal(unknown.bonusUsed,null);assert.equal(unknown.cashSpend,null);assert.ok(unknown.giftIssue);
 assert.throws(()=>pasObservations('S','PHP','2026-11-01','2026-11-01',{total:3,rows:[grant,spend]},at));
 assert.throws(()=>pasObservations('S','PHP','2026-11-01','2026-11-01',{total:2,rows:[grant,grant]},at));
 const split=pasObservations('S','PHP','2026-11-01','2026-11-01',{total:2,rows:[grant,{...spend,paid_credit:30000000,free_credit:20000000}]},at);
 assert.equal(split.bonusUsed,20000);assert.equal(split.cashSpend,30000);assert.equal(split.giftIssue,null);
});

test('uncovered finance date ranges enqueue once and stay pending until both independent sources are verified',async()=>{
 const {requestCostRange,pendingCostQueries}=await import('../src/cockpit-cost-ingestion');
 requestCostRange('QUEUED','PHP','2026-11-01','2026-11-02');requestCostRange('QUEUED','PHP','2026-11-01','2026-11-02');
 assert.equal(pendingCostQueries().filter(r=>r.shopId==='QUEUED').length,1);
 saveCostObservations(metaObservations('QUEUED','PHP','2026-11-01','2026-11-02',report(),at));
 assert.equal(pendingCostQueries().filter(r=>r.shopId==='QUEUED').length,1,'a complete Meta report does not establish gift use');
 saveCostObservations([{shopId:'QUEUED',currency:'PHP',from:'2026-11-01',to:'2026-11-02',bonusUsed:0,giftCollectedAt:at}]);
 assert.equal(pendingCostQueries().filter(r=>r.shopId==='QUEUED').length,0);
 requestCostRange('GIFT_FIRST','PHP','2026-11-01','2026-11-02');
 saveCostObservations([{shopId:'GIFT_FIRST',currency:'PHP',from:'2026-11-01',to:'2026-11-02',bonusUsed:0,giftCollectedAt:at}]);
 assert.ok(pendingCostQueries().some(r=>r.shopId==='GIFT_FIRST'),'a known zero gift does not establish Meta');
});

test('verified period proof survives a normal ingestion, while missing catalog clears stale usage rather than retaining certainty',async()=>{
 const {pasObservations}=await import('../src/cockpit-cost-ingestion');
 writeFileSync(resolve(dir,'gift-proof-inputs.json'),JSON.stringify({baselines:[{shopId:'PROOF',currency:'PHP',date:'2026-11-01',free:0,paidPriorityCap:0,basis:'verified zero'}],hours:{}}));
 const ledger={total:1,rows:[{date:Date.parse('2026-11-02')/1000-28800,transaction_id:'deduct',transaction_group:'deduction',transaction_type:'manual_product_deduction_roi_two_bidding',amount:500000,paid_credit:0,free_credit:0}]};
 const row=pasObservations('PROOF','PHP','2026-11-01','2026-11-30',ledger,at,{total:0,entries:[]});assert.equal(row.bonusUsed,0);assert.equal(row.giftIssue,null);saveCostObservations([row]);
 assert.equal(reconcileCosts(500,1000,costEvidence('PROOF','PHP','2026-11-01','2026-11-30')).cash,500);
 const failed=pasObservations('PROOF','PHP','2026-11-01','2026-11-30',ledger,at);saveCostObservations([failed]);
 assert.equal(costEvidence('PROOF','PHP','2026-11-01','2026-11-30')?.bonusUsed,null);assert.equal(reconcileCosts(500,1000,costEvidence('PROOF','PHP','2026-11-01','2026-11-30')).cash,null);
 assert.equal(pasObservations('PROOF','PHP','2026-11-02','2026-11-30',ledger,at,{total:0,entries:[]}).bonusUsed,null);
});

test('a grant on the final day is verified against its same-day wallet and survives rereading the closed period',()=>{
 const d='2026-11-30',from='2026-11-01',shopId='CLOSING',currency='PHP',start=Date.parse(d)/1000-28800;
 const time=(start+3600)*1000,at=new Date(time).toISOString(),amount=18005000,expiry=start+86400*30;
 const baseline={shopId,currency,date:from,free:0,paidPriorityCap:0,basis:'verified opening'};
 writeFileSync(resolve(dir,'gift-proof-inputs.json'),JSON.stringify({baselines:[baseline],hours:{}}));
 const ledger={total:2,rows:[
  {date:start,transaction_id:'gift_'+(start+10),transaction_group:'topup',transaction_type:'auto_rebate_free_credit',amount,paid_credit:0,free_credit:amount,topup:{ads_credit_effective_type:'product__roi_two',expiry_date:expiry}},
  {date:start,transaction_id:'debit',transaction_group:'deduction',transaction_type:'manual_product_deduction_roi_two_bidding',amount:3*amount,paid_credit:0,free_credit:0},
 ]};
 const catalog={total:1,entries:[{received_time:start+10,valid_start_time:start+10,valid_end_time:expiry,consumption_type:'one_to_one_with_paid',ads_credit_effective_type:'product__roi_two',amount}]};
 const point={at:time,free:0,paid:10000,total:10000,overdue:0,frozen:0};
 const first=pasObservations(shopId,currency,from,d,ledger,at,catalog,{shopId,currency,before:point,after:point});
 assert.equal(first.bonusUsed,18005);saveCostObservations([first]);
 assert.equal(pasObservations(shopId,currency,from,d,ledger,at,catalog).bonusUsed,18005);
 assert.equal(pasObservations(shopId,currency,from,'2026-11-29',{total:0,rows:[]},at,{total:0,entries:[]}).bonusUsed,0);
});

test('verified zero and dated grants identify only the provable subranges',()=>{
 const shopId='RANGES',currency='PHP',from='2026-11-01',to='2026-11-03',at='2026-11-04T01:00:00Z';
 const point={at:Date.parse('2026-11-03T12:00:00+08:00'),free:0,paid:800,total:800,frozen:0,overdue:0};
 const grant=Date.parse('2026-11-02T15:00:00+08:00')/1000;
 const walletProof={snapshots:{shopId,currency,before:point,after:point},grantsKey:JSON.stringify([[grant,20926706,grant+864000,'product__roi_two']])};
 saveCostObservations([{shopId,currency,from,to,giftCollectedAt:at,bonusUsed:20927,bonusGranted:20927,walletProof,giftBasis:'零赠金期初＋完整到账流水及未过期批次－同期核实的钱包赠金余额'}]);
 assert.equal(costEvidence(shopId,currency,from,from)?.bonusUsed,0);
 assert.equal(costEvidence(shopId,currency,'2026-11-02',to)?.bonusUsed,20927);
 assert.equal(costEvidence(shopId,currency,'2026-11-02','2026-11-02')?.bonusUsed,undefined);
 assert.equal(costEvidence(shopId,currency,to,to)?.bonusUsed,undefined);
 assert.equal(costEvidence('OTHER',currency,from,from)?.bonusUsed,undefined);
 saveCostObservations([{shopId,currency,from,to,giftCollectedAt:at,bonusUsed:null,giftIssue:'批次核对失败'}]);
 assert.equal(costEvidence(shopId,currency,from,from)?.bonusUsed,undefined);
});

test('a new shop acquires a next-day opening only after a closed ledger confirms its zero snapshot',()=>{
 const shopId='NEW',currency='PHP',d='2026-11-10',next='2026-11-11';
 const start=Date.parse(d+'T00:00:00+08:00'),point={at:start+3600000,free:0,paid:40000,total:40000,frozen:0,overdue:0};
 const debit=(at:number)=>({date:at/1000,transaction_id:'debit',transaction_group:'deduction',transaction_type:'manual_product_deduction_roi_two_bidding',amount:1000,paid_credit:0,free_credit:0});
 const ledger={total:1,rows:[debit(start)]},catalog={total:0,entries:[]};
 const first=pasObservations(shopId,currency,d,d,ledger,new Date(point.at+100).toISOString(),catalog,{shopId,currency,before:point,after:point});
 assert.equal(first.nextGiftBaseline,null);saveCostObservations([first]);
 const closed=pasObservations(shopId,currency,d,d,ledger,new Date(start+86500000).toISOString(),catalog);
 assert.equal(closed.nextGiftBaseline?.date,next);saveCostObservations([closed]);
 assert.equal(pasObservations(shopId,currency,next,next,{total:1,rows:[debit(start+86400000)]},'2026-11-12T00:00:00Z',catalog).bonusUsed,0);
 const late=pasObservations(shopId,currency,d,d,ledger,'2026-11-12T01:00:00Z',{total:1,entries:[{received_time:(point.at+3600000)/1000}]});
 assert.equal(late.nextGiftBaseline,null);
});

test('sum complete daily raw units before rounding or leave a period unresolved',()=>{
 const mk=(d:string)=>({shopId:'DAILY',currency:'PHP',from:d,to:d,bonusUsed:1,giftUsedUnits:501,giftCollectedAt:'2026-11-05T01:00:00Z'});
 saveCostObservations([mk('2026-11-01'),mk('2026-11-02')]);
 assert.equal(costEvidence('DAILY','PHP','2026-11-01','2026-11-02')?.bonusUsed,1);
 assert.equal(costEvidence('DAILY','PHP','2026-11-01','2026-11-03')?.bonusUsed,undefined);
});

test('bridge a requested day to a verified month opening only with a complete reconciled previous ledger',()=>{
 const shopId='BRIDGE',currency='PHP',from='2026-11-05',month='2026-11-01';
 writeFileSync(resolve(dir,'gift-proof-inputs.json'),JSON.stringify({baselines:[{shopId,currency,date:month,free:0,paidPriorityCap:0,basis:'verified zero'}]}));
 const timestamp=(d:string)=>Date.parse(d+'T00:00:00+08:00')/1000;
 const debit=(d:string)=>({transaction_id:d,transaction_group:'deduction',transaction_type:'manual_product_deduction_roi_two_bidding',date:timestamp(d),amount:100000,free_credit:0,paid_credit:0});
 const current={total:1,rows:[debit(from)]},prior={total:1,rows:[debit(month)]},catalog={total:0,entries:[]};
 const run=(bridge:any)=>pasObservations(shopId,currency,from,from,current,'2026-11-06T01:00:00Z',catalog,undefined,bridge);
 assert.equal(run(undefined).bonusUsed,null);assert.equal(run(prior).bonusUsed,0);
 assert.equal(run({...prior,total:2}).bonusUsed,null);
 assert.equal(run({total:1,rows:[debit(from)]}).bonusUsed,null);
});
test('cross-month wallet usage requires complete same-shop segments and rounds only the final units',()=>{
 const row=(from:string,to:string,units:number)=>({shopId:'CROSS',currency:'PHP',from,to,giftUsedUnits:units,bonusUsed:Math.round(units/1000),giftCollectedAt:'2026-12-02T00:00:00Z'});
 saveCostObservations([row('2026-10-01','2026-10-31',2499),row('2026-11-01','2026-11-03',499)]);
 const query=()=>costEvidence('CROSS','PHP','2026-10-10','2026-11-03')?.bonusUsed;
 assert.equal(query(),undefined);
 saveCostObservations([row('2026-10-01','2026-10-09',501)]);
 assert.equal(query(),2);
 assert.equal(costEvidence('CROSS','PHP','2026-10-10','2026-11-04')?.bonusUsed,undefined);
});
