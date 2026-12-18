import {test} from 'node:test';import assert from 'node:assert/strict';
import {carryZeroBaseline,zeroBaselineFromWallet,proveGiftUsage,provenDailyGift} from '../src/cockpit-gift-proof';
const ts=(d:string)=>Date.parse(d)/1000-28800;
const base={shopId:'S',currency:'PHP',date:'2026-11-01',free:0,paidPriorityCap:0,basis:'verified snapshot'};
const grant=(d:string,amount=10000000)=>({transaction_id:'g_'+(ts(d)+1800),date:ts(d),transaction_group:'topup',transaction_type:'free_ads_credit',amount,paid_credit:0,free_credit:amount,topup:{expiry_date:ts('2026-12-31'),ads_credit_effective_type:'universal'}});
const spend=(d:string,amount=50000000)=>({transaction_id:'d_'+ts(d),date:ts(d),transaction_group:'deduction',transaction_type:'manual_product_deduction_roi_two_bidding',amount,paid_credit:0,free_credit:0});
const catalog=(r:ReturnType<typeof grant>)=>({total:1,entries:[{amount:r.amount,received_time:Number(r.transaction_id.split('_').at(-1)),valid_start_time:ts('2026-11-01'),valid_end_time:r.topup.expiry_date,ads_credit_effective_type:'universal',consumption_type:'one_to_one_with_paid'}]});
test('zero baseline carries only over complete no-inflow histories and cash conservation proves a new account zero opening',()=>{
 assert.equal(carryZeroBaseline(base,{total:1,rows:[spend('2026-11-01')]},'2026-11-02').free,0);
 assert.throws(()=>carryZeroBaseline(base,{total:1,rows:[grant('2026-11-01')]},'2026-11-02'));
 const row={...grant('2026-11-01'),amount:10000000,free_credit:0,paid_credit:10000000},ledger={total:2,rows:[row,spend('2026-11-02',4000000)]},wallet={code:0,data:{ads_credit:{total:6000000,free:0}}};
 assert.equal(zeroBaselineFromWallet('S','PHP','2026-11-01','2026-11-02',ledger,wallet,wallet).free,0);
 assert.throws(()=>zeroBaselineFromWallet('S','PHP','2026-11-01','2026-11-02',ledger,wallet,{code:0,data:{ads_credit:{total:7000000,free:0}}}));
});
test('1:1 gift is fully used only after enough post-grant eligible consumption, with matched scope, expiry and complete ledger',()=>{
 const r=grant('2026-11-02'),input={shopId:'S',currency:'PHP',from:'2026-11-01',to:'2026-11-30',baseline:base,ledger:{total:2,rows:[r,spend('2026-11-03')]},catalog:catalog(r),periodClosed:true};
 assert.equal(proveGiftUsage(input).bonusUsed,10000);
 assert.throws(()=>proveGiftUsage({...input,baseline:{...base,shopId:'other'}}));
 assert.throws(()=>proveGiftUsage({...input,ledger:{total:2,rows:[r,spend('2026-11-01')]}}),/足够/);
 assert.throws(()=>proveGiftUsage({...input,ledger:{total:2,rows:[r,spend('2026-11-03',1000000)]}}),/足够/);
 assert.throws(()=>proveGiftUsage({...input,catalog:{total:1,entries:[{...input.catalog.entries[0],consumption_type:'unknown'}]}}),/模式/);
 assert.throws(()=>proveGiftUsage({...input,ledger:{total:3,rows:input.ledger.rows}}),/分页/);
 assert.throws(()=>proveGiftUsage({...input,ledger:{total:3,rows:[...input.ledger.rows,{...spend('2026-11-04'),transaction_group:'refund'}]}}),/调整/);
 const expired={...r,topup:{...r.topup,expiry_date:ts('2026-11-03')-1}},ec=catalog(expired);assert.throws(()=>proveGiftUsage({...input,ledger:{total:2,rows:[expired,spend('2026-11-03')]},catalog:ec}),/足够/);
});
test('last-day proof excludes grant hour, entire ineligible daily spending and hourly rounding uncertainty',()=>{
 const r=grant('2026-11-30'),hours=Array.from({length:24},(_,hour)=>({date:'30-11-2026',hour,expense:30})),input={shopId:'S',currency:'PHP',from:'2026-11-01',to:'2026-11-30',baseline:base,ledger:{total:2,rows:[r,spend('2026-11-30',72000000)]},catalog:catalog(r),hours:{'2026-11-30':hours},periodClosed:true};
 assert.equal(proveGiftUsage(input).bonusUsed,10000);assert.throws(()=>proveGiftUsage({...input,periodClosed:false}),/足够/);
 assert.throws(()=>proveGiftUsage({...input,hours:{'2026-11-30':hours.slice(1)}}),/小时/);
 assert.throws(()=>proveGiftUsage({...input,hours:{'2026-11-30':hours.map(x=>({...x,expense:99}))}}),/不一致/);
});

test('priority balances, incomplete batch catalog and expiring paid credits cannot manufacture a proof',()=>{
 const r=grant('2026-11-02'),input={shopId:'S',currency:'PHP',from:'2026-11-01',to:'2026-11-30',baseline:base,ledger:{total:2,rows:[r,spend('2026-11-03')]},catalog:catalog(r),periodClosed:true};
 assert.throws(()=>proveGiftUsage({...input,baseline:{...base,paidPriorityCap:100000000}}),/足够/);
 assert.throws(()=>proveGiftUsage({...input,catalog:{total:0,entries:[]}}),/匹配/);
 const paid={...grant('2026-11-04'),free_credit:0,paid_credit:10000000};
 assert.throws(()=>proveGiftUsage({...input,ledger:{total:3,rows:[...input.ledger.rows,paid]}}),/付费额度/);
 const carried=carryZeroBaseline(base,{total:1,rows:[paid]},'2026-11-05');assert.equal(carried.paidPriorityCap,10000000);
});

test('same-day free balance verifies partial or full use only for the matching unexpired grant ledger',t=>{
 const d='2026-11-30',r=grant(d),from=base.date,at=(ts(d)+8*3600)*1000;
 const point={at,free:2000000,paid:10000000,total:12000000,frozen:0,overdue:0};
 const snapshots={shopId:'S',currency:'PHP',before:point,after:{...point,at:at+100}};
 const input={shopId:'S',currency:'PHP',from,to:d,baseline:base,ledger:{total:2,rows:[r,spend(d)]},catalog:catalog(r),periodClosed:false,snapshots};
 t.mock.timers.enable({apis:['Date'],now:at-6000});
 assert.equal(proveGiftUsage({...input,collectedAt:new Date(at+101).toISOString()}).bonusUsed,8000,'collector and API may differ by a few seconds');
 assert.throws(()=>proveGiftUsage({...input,collectedAt:new Date(at-1).toISOString()}),/足够/);
 t.mock.timers.reset();
 assert.equal(proveGiftUsage(input).bonusUsed,8000);
 for(const alt of [{...snapshots,shopId:'T'},{...snapshots,after:{...point,free:0}},{...snapshots,after:{...point,at:at+86400000}},{...snapshots,after:{...point,frozen:3}}])
  assert.throws(()=>proveGiftUsage({...input,snapshots:alt}),/足够/);
 const expired={...r,topup:{...r.topup,expiry_date:at/1000-1}};
 assert.throws(()=>proveGiftUsage({...input,catalog:catalog(expired),ledger:{total:2,rows:[expired,spend(d)]}}),/足够/);
 const zero={...point,free:0,total:point.paid};
 const proof=proveGiftUsage({...input,snapshots:{...snapshots,before:zero,after:zero}});
 assert.equal(proof.bonusUsed,10000);
 assert.equal(proveGiftUsage({...input,periodClosed:true,snapshots:undefined,previousWalletProof:proof.walletProof}).bonusUsed,10000);
 assert.throws(()=>proveGiftUsage({...input,periodClosed:true,snapshots:undefined,previousWalletProof:proveGiftUsage(input).walletProof}),/足够/);
});

test('daily gift usage requires adjacent proven closes, including independent settled prefixes',()=>{
 const r=grant('2026-11-02');
 const input={shopId:'S',currency:'PHP',from:'2026-11-01',to:'2026-11-04',baseline:base,ledger:{total:2,rows:[r,spend('2026-11-03')]},catalog:catalog(r),periodClosed:true};
 assert.deepEqual(provenDailyGift(input,()=>undefined),{'2026-11-01':0,'2026-11-04':0});
 assert.deepEqual(provenDailyGift(input,d=>d==='2026-11-02'?r.amount:undefined),{'2026-11-01':0,'2026-11-02':r.amount,'2026-11-03':0,'2026-11-04':0});
 assert.deepEqual(provenDailyGift({...input,periodClosed:false},()=>undefined),{});
});
