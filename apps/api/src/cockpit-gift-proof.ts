import {BadRequestException} from '@nestjs/common';
type Row={transaction_id:string;date:number;transaction_group:string;transaction_type:string;amount:number;paid_credit:number;free_credit:number;topup?:{expiry_date:number;ads_credit_effective_type:string}|null};
export type PasLedger={total:number;rows:Row[]};
export type GiftBaseline={shopId:string;currency:string;date:string;free:number;paidPriorityCap:number;basis:string};
type WalletPoint={at:number;free:number;paid:number;total:number;frozen:number;overdue:number};
export type WalletSnapshots={shopId:string;currency:string;before:WalletPoint;after:WalletPoint};
export type WalletProof={snapshots:WalletSnapshots;grantsKey:string};
type Credit={amount:number;received_time:number;valid_start_time:number;valid_end_time:number;ads_credit_effective_type:string;consumption_type:string};
type Hour={date:string;hour:number;expense:number};
const day=(ts:number)=>new Date((ts+28800)*1000).toISOString().slice(0,10);
const boundary=(d:string)=>Date.parse(d)/1000-28800;
const safe=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const error=(message:string):never=>{throw new BadRequestException(message);};
const eligible=new Set(['manual_product_deduction_roi_two_bidding']);
export function validateGiftLedger(ledger:PasLedger,from:string,to:string){
 if(!ledger||!safe(ledger.total)||!Array.isArray(ledger.rows)||ledger.rows.length!==ledger.total)error('赠金核对流水分页不完整');
 const seen=new Set<string>();
 for(const r of ledger.rows){
  if(typeof r.transaction_id!=='string'||seen.has(r.transaction_id)||!safe(r.date)||![r.amount,r.paid_credit,r.free_credit].every(safe))error('赠金核对流水重复或金额无效');
  if(r.date<boundary(from)||r.date>=boundary(to)+86400)error('赠金核对流水超出期间');seen.add(r.transaction_id);
  if(!['topup','deduction'].includes(r.transaction_group))error('存在尚未识别的赠金调整/退款，不能自动推算');
  if(r.transaction_group==='topup'&&r.paid_credit+r.free_credit!==r.amount)error('充值记录的现金和赠金不能与总额对账');
 }
}
/** A zero free balance stays zero until a positive free-credit movement occurs. */
export function carryZeroBaseline(baseline:GiftBaseline,ledger:PasLedger,to:string):GiftBaseline{
 if(baseline.free!==0||!safe(baseline.paidPriorityCap)||baseline.date>to)error('没有可用的零赠金期初证据');
 validateGiftLedger(ledger,baseline.date,to);
 if(ledger.rows.some(r=>r.free_credit!==0))error('期间有赠金变动，不能直接延用零余额');
 const cap=baseline.paidPriorityCap+ledger.rows.filter(r=>r.transaction_group==='topup'&&r.paid_credit>0&&r.topup?.expiry_date!==0).reduce((n,r)=>n+r.paid_credit,0);if(!safe(cap))error('付费额度上界超出范围');
 return {...baseline,paidPriorityCap:cap,date:to,basis:baseline.basis+'；完整流水无赠金增加'};
}
/** Independently reconstruct the initial total from a stable before/after wallet snapshot. */
export function zeroBaselineFromWallet(shopId:string,currency:string,from:string,to:string,ledger:PasLedger,before:any,after:any):GiftBaseline{
 validateGiftLedger(ledger,from,to);const a=before?.data?.ads_credit,b=after?.data?.ads_credit;
 if(before?.code!==0||after?.code!==0||!a||!b||!safe(a.total)||a.total!==b.total||a.free!==0||b.free!==0)error('余额读取期间发生变化或免费余额非零');
 const paid=ledger.rows.filter(r=>r.transaction_group==='topup').reduce((n,r)=>n+r.paid_credit,0),spend=ledger.rows.filter(r=>r.transaction_group==='deduction').reduce((n,r)=>n+r.amount,0);
 if(ledger.rows.some(r=>r.free_credit!==0)||a.total-paid+spend!==0)error('无法证明期间期初广告余额为零');
 return {shopId,currency,date:from,free:0,paidPriorityCap:0,basis:'稳定钱包总余额＋完整充值/扣款流水反推期初总余额精确为0'};
}
/** Conservatively prove full use before expiry; never estimate the hour or daily allocation of usage. */
export function proveGiftUsage(input:{shopId:string;currency:string;from:string;to:string;baseline:GiftBaseline;ledger:PasLedger;catalog:{total:number;entries:Credit[]};hours?:Record<string,Hour[]>;periodClosed:boolean;collectedAt?:string;snapshots?:WalletSnapshots;previousWalletProof?:WalletProof}){
 const {shopId,currency,from,to,baseline,ledger,catalog}=input;
 if(baseline.shopId!==shopId||baseline.currency!==currency||baseline.date!==from||baseline.free!==0||!safe(baseline.paidPriorityCap))error('赠金期初证据与店铺、币种、日期不一致');
 validateGiftLedger(ledger,from,to);
 if(!catalog||!safe(catalog.total)||!Array.isArray(catalog.entries)||catalog.total!==catalog.entries.length)error('免费额度批次分页不完整');
 const groups=new Map<string,{amount:number;scope:string;latest:number;expiry:number}>();let total=0;
 const grants=ledger.rows.filter(r=>r.transaction_group==='topup'&&r.free_credit>0);
 const relevant=catalog.entries.filter(c=>c.received_time>=boundary(from)&&c.received_time<boundary(to)+86400);if(relevant.length!==grants.length)error('免费额度批次与到账流水不完整匹配');
 for(const r of grants){
  const received=Number(r.transaction_id.split('_').at(-1));if(!safe(received)||day(received)!==day(r.date))error('赠金到账时间未能核对');
  const matches=catalog.entries.filter(c=>c.received_time===received&&c.amount===r.free_credit);
  if(matches.length!==1)error('赠金到账与额度批次不能唯一对应');const c=matches[0];
  if(c.consumption_type!=='one_to_one_with_paid'||!['universal','product__roi_two'].includes(c.ads_credit_effective_type)||c.valid_start_time>received||c.valid_end_time<received||c.ads_credit_effective_type!==r.topup?.ads_credit_effective_type||c.valid_end_time!==r.topup?.expiry_date)error('赠金使用模式、有效期或适用范围未确认');
  const d=day(received),g=groups.get(d);if(g&&g.scope!==c.ads_credit_effective_type)error('同日不同范围赠金需另行逐笔核对');
  groups.set(d,{amount:(g?.amount||0)+r.free_credit,scope:c.ads_credit_effective_type,latest:Math.max(g?.latest||0,received),expiry:Math.min(g?.expiry||Infinity,c.valid_end_time)});total+=r.free_credit;
  if(!safe(total))error('赠金金额超出范围');
 }
 // Two matching live balances bracket the complete period ledger and grant catalog.
 // Retain an exhausted batch as historical evidence only while its exact grant list still matches.
 const grantsKey=JSON.stringify(relevant.map(c=>[c.received_time,c.amount,c.valid_end_time,c.ads_credit_effective_type]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
 const past=input.previousWalletProof;
 const prior=past?.grantsKey===grantsKey&&past.snapshots.after.free===0?past.snapshots:undefined;
 const snapshots=input.snapshots??prior;
 if(total>0&&snapshots?.shopId===shopId&&snapshots.currency===currency){
  const {before,after}=snapshots;
  const coherent=(p:WalletPoint)=>p&&[p.at,p.free,p.paid,p.total].every(safe)&&p.free+p.paid===p.total&&p.frozen===0&&p.overdue===0&&day(p.at/1000)===to;
  if(coherent(before)&&coherent(after)&&after.at>=before.at&&after.at-before.at<=300000&&after.at<=Math.min(Date.now()+60000,input.collectedAt?Date.parse(input.collectedAt):Date.now())&&
   before.free===after.free&&before.total===after.total&&after.free<=total&&
   (!input.periodClosed||after.free===0)&&
   relevant.every(c=>c.received_time*1000<=before.at&&c.valid_end_time*1000>after.at)&&
   new Set(grants.map(r=>r.transaction_id.split('_').at(-1))).size===grants.length&&
   ledger.rows.every(r=>r.transaction_group==='deduction'?['gms_product_deduction','manual_product_deduction_roi_two_bidding'].includes(r.transaction_type):
    (r.free_credit===0||['auto_rebate_free_credit','free_ads_credit'].includes(r.transaction_type)))){
   const used=total-after.free;
   const deductions=ledger.rows.filter(r=>r.transaction_group==='deduction');
   if(deductions.reduce((n,r)=>n+r.free_credit,0)<=used&&used<=deductions.reduce((n,r)=>n+r.amount,0)){
    return {rawUsed:used,bonusUsed:Math.round(used/1000),basis:'零赠金期初＋完整到账流水及未过期批次－同期核实的钱包赠金余额',proofs:[],walletProof:{snapshots,grantsKey}};
   }
  }
 }
 if(ledger.rows.some(r=>r.transaction_group==='topup'&&r.paid_credit>0&&r.topup?.expiry_date!==0))error('有带到期日的付费额度，不能假设赠金优先');
 if(ledger.rows.filter(r=>r.transaction_group==='deduction').reduce((n,r)=>n+r.free_credit,0)>total)error('赠金扣款与期初及到账矛盾');
 const ordered=[...groups.entries()].sort(([a],[b])=>a.localeCompare(b)),proofs:any[]=[];
 for(let i=0;i<ordered.length;i++){
  const [date,g]=ordered[i],next=ordered[i+1]?.[0],end=Math.min(next?boundary(next):boundary(to)+(input.periodClosed?86400:0),g.expiry+1);
  let lower=0;
  for(const r of ledger.rows.filter(r=>r.transaction_group==='deduction'&&(g.scope==='universal'||eligible.has(r.transaction_type)))){
   // Entire days strictly after the grant day and before the next grant/expiry only.
   if(r.date>=boundary(date)+86400&&r.date+86400<=end)lower+=r.amount;
  }
  if(lower<2*g.amount+baseline.paidPriorityCap&&input.periodClosed){
   const hours=input.hours?.[date];
   if(hours){
    if(hours.length!==24||new Set(hours.map(h=>h.hour)).size!==24||hours.some(h=>h.date!==date.split('-').reverse().join('-')||!Number.isInteger(h.hour)||h.hour<0||h.hour>23||typeof h.expense!=='number'||!Number.isFinite(h.expense)||h.expense<0))error('赠金核对小时报表不完整');
    const deductions=ledger.rows.filter(r=>r.transaction_group==='deduction'&&day(r.date)===date),daily=deductions.reduce((n,r)=>n+r.amount,0),hourTotal=hours.reduce((n,h)=>n+Math.round(h.expense*100000),0);
    // Hourly reports round each hour to cents. Bound all 24 rounding errors conservatively.
    const rounding=24*500+1;
    if(Math.abs(hourTotal-daily)>rounding)error('小时合计与钱包当日消耗不一致');
    const excluded=deductions.filter(r=>g.scope!=='universal'&&!eligible.has(r.transaction_type)).reduce((n,r)=>n+r.amount,0);
    const afterGrant=hours.filter(h=>{const start=boundary(date)+h.hour*3600;return start>=g.latest&&start+3600<=end;}).reduce((n,h)=>n+Math.round(h.expense*100000),0);
    // Remove the WHOLE day's ineligible spending, making this a lower bound.
    lower+=Math.max(0,afterGrant-excluded-rounding);
   }
  }
  if(!safe(lower)||lower<2*g.amount+baseline.paidPriorityCap)error('没有足够的有效期内合资格消耗证明赠金已用完');
  proofs.push({date,granted:g.amount,eligibleSpendLowerBound:lower,requiredSpend:2*g.amount+baseline.paidPriorityCap,scope:g.scope});
 }
 return {rawUsed:total,bonusUsed:Math.round(total/1000),basis:'零赠金期初＋完整到账批次＋官方1:1扣用规则＋到期前合资格消耗下界核对',proofs};
}

// A closed prefix measures cumulative use, not the day on which a batch was granted.
// Subtract only consecutive proven closes, in raw wallet units, before rounding.
export function provenDailyGift(input:Parameters<typeof proveGiftUsage>[0],closedPrefix:(to:string)=>number|undefined){
 const result:Record<string,number>={};
 if(!input.periodClosed||input.from>=input.to)return result;
 validateGiftLedger(input.ledger,input.from,input.to);
 let previous:number|undefined=0;
 for(let at=boundary(input.from);at<=boundary(input.to);at+=86400){
  const date=day(at),rows=input.ledger.rows.filter(r=>r.date<at+86400);
  const granted=rows.filter(r=>r.transaction_group==='topup').reduce((sum,r)=>sum+r.free_credit,0);
  let current:number|undefined;
  try{
   current=proveGiftUsage({...input,to:date,ledger:{total:rows.length,rows},snapshots:undefined,previousWalletProof:undefined}).rawUsed;
  }catch{
   // An independently verified full-use prefix also establishes this boundary.
   const anchor=closedPrefix(date);
   if(anchor===granted)current=granted;
  }
  if(safe(previous)&&safe(current)&&current>=previous)result[date]=current-previous;
  previous=current;
 }
 return result;
}
