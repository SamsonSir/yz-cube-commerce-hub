import {proveGiftUsage,provenDailyGift,validateGiftLedger,type GiftBaseline,type WalletSnapshots} from './cockpit-gift-proof';
import {BadRequestException} from '@nestjs/common';
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {costEvidence,costEvidencePath,bonusUsage,type CostEvidence} from './cockpit-costs';
const reject=(message:string):never=>{throw new BadRequestException(message);};
export function currencyMinor(value:unknown):number{
 const text=typeof value==='number'?String(value):value;
 if(typeof text!=='string'||!/^\d+(\.\d{1,2})?$/.test(text))return reject('费用金额不是有效的非负原币金额');
 const [whole,fraction='']=text.split('.'),result=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 if(!Number.isSafeInteger(result))return reject('费用金额超出范围');return result;
}
export function daysInRange(from:string,to:string){
 const valid=(v:string)=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
 if(!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>93*86400000)return reject('费用日期范围无效');
 const days:string[]=[];for(let at=Date.parse(from);at<=Date.parse(to);at+=86400000)days.push(new Date(at).toISOString().slice(0,10));return days;
}
/** Accept a successful platform report, not caller-invented normalized financial totals. */
export function metaObservations(shopId:string,currency:string,from:string,to:string,report:any,collectedAt:string):CostEvidence[]{
 const days=daysInRange(from,to);if(currency!=='PHP')return reject('当前卖家报表适配仅完成菲律宾站验证');
 if(!report||report.code!==0||!report.data||typeof report.data!=='object')return reject('Meta报表读取未成功，不覆盖已保存金额');
 if(!Number.isFinite(Date.parse(collectedAt))||Date.parse(collectedAt)>Date.now()+60000)return reject('采集时间无效');
 const total=currencyMinor(report.data.expense_local),rows=report.data.adv_list;
 if(!Array.isArray(rows))return reject('Meta报表缺少逐日核对记录');
 const seen=new Set<string>(),daily:CostEvidence[]=[];let sum=0;
 for(const row of rows){
  const match=typeof row.date==='string'&&/^(\d{2})\/(\d{2})\/(\d{4})(?: 00:00:00)?$/.exec(row.date);
  if(!match)return reject('Meta报表日期格式尚未识别');
  const date=`${match[3]}-${match[2]}-${match[1]}`;
  if(!days.includes(date)||seen.has(date))return reject('Meta报表存在重复日期或期间外记录');
  seen.add(date);const meta=currencyMinor(row.expense_local);sum+=meta;
  daily.push({shopId,currency,from:date,to:date,meta,collectedAt,source:'Shopee卖家后台Meta逐日报表',sourceComplete:true});
 }
 if(sum!==total)return reject('Meta逐日合计与账户总额不一致，未入账');
 // Sparse/empty reports prove only the explicitly requested aggregate, not individual missing days.
 if(seen.size!==days.length)return [{shopId,currency,from,to,meta:total,collectedAt,source:'Shopee卖家后台Meta期间报表',sourceComplete:true}];
 return daily;
}
export function saveCostObservations(rows:CostEvidence[]){
 const file=costEvidencePath(),existing:CostEvidence[]=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):[];
 if(!Array.isArray(existing))throw Error('费用存档格式错误');
 for(const row of rows){
  const matches=existing.map((r,i)=>r.shopId===row.shopId&&r.currency===row.currency&&r.from===row.from&&r.to===row.to?i:-1).filter(i=>i>=0);
  if(matches.length>1)throw Error('费用存档存在重复期间，请先核对');
  const index=matches[0],old=index===undefined?undefined:existing[index];
  if(old?.giftCollectedAt&&row.giftCollectedAt&&Date.parse(old.giftCollectedAt)>Date.parse(row.giftCollectedAt))return reject('赠金流水采集早于已有记录');
  if(old?.collectedAt&&row.collectedAt&&Date.parse(old.collectedAt)>Date.parse(row.collectedAt))return reject('采集结果早于已保存记录，未覆盖');
 }
 for(const row of rows){const index=existing.findIndex(r=>r.shopId===row.shopId&&r.currency===row.currency&&r.from===row.from&&r.to===row.to);if(index<0)existing.push(row);else existing[index]={...existing[index],...row};}
 mkdirSync(dirname(file),{recursive:true,mode:0o700});const temp=file+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(existing),{mode:0o600});renameSync(temp,file);
 return {saved:rows.length,from:rows[0]?.from,to:rows.at(-1)?.to};
}

/** PAS credits use 100,000 units per peso, verified against the same UI and CSV export. */
export function pasObservations(shopId:string,currency:string,from:string,to:string,ledger:any,collectedAt:string,catalog?:any,snapshots?:WalletSnapshots,priorLedger?:any):CostEvidence{
 const days=daysInRange(from,to);if(currency!=='PHP'||!ledger||!Number.isInteger(ledger.total)||ledger.total<0||!Array.isArray(ledger.rows)||ledger.rows.length!==ledger.total)return reject('广告钱包流水分页不完整');
 const seen=new Set<string>();let granted=0,used=0,paid=0,deductions=0,splitComplete=true;
 const groups=new Set(['topup','deduction']);
 for(const r of ledger.rows){
  if(typeof r.transaction_id!=='string'||seen.has(r.transaction_id)||!Number.isSafeInteger(r.date)||!Number.isSafeInteger(r.amount)||r.amount<0||![r.paid_credit,r.free_credit].every(n=>Number.isSafeInteger(n)&&n>=0))return reject('广告钱包流水重复或金额无效');
  if(r.date<Date.parse(from)/1000-8*3600||r.date>Date.parse(to)/1000-8*3600+86399)return reject('钱包流水包含查询期间之外的数据');
  seen.add(r.transaction_id);const date=new Date((r.date+8*3600)*1000).toISOString().slice(0,10);if(!days.includes(date))return reject('钱包流水包含查询期间之外的数据');
  if(!groups.has(r.transaction_group))splitComplete=false;
  if(r.transaction_group==='topup')granted+=r.free_credit;
  if(r.transaction_group==='deduction'){
   deductions++;if(r.paid_credit+r.free_credit!==r.amount)splitComplete=false;
   used+=r.free_credit;paid+=r.paid_credit;
  }
  if(![granted,used,paid].every(Number.isSafeInteger))return reject('广告流水金额超出可核算范围');
 }
 // Keep an observation of a zero wallet. Only a later, complete closed-day ledger
 // can promote this intraday observation to the following day's opening.
 const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
 const start=Date.parse(to+'T00:00:00+08:00'),end=start+86400000,observed=Date.parse(collectedAt);
 const coherent=(v:WalletSnapshots['after'])=>[v.at,v.total,v.paid].every(n=>Number.isSafeInteger(n)&&n>=0)&&v.free===0&&v.paid===v.total&&v.frozen===0&&v.overdue===0;
 const old=costEvidence(shopId,currency,from,to);
 let point=old?.giftZeroPoint??null;
 if(snapshots?.shopId===shopId&&snapshots.currency===currency&&coherent(snapshots.before)&&coherent(snapshots.after)&&
    snapshots.before.at>=start&&snapshots.after.at<end&&snapshots.after.at>=snapshots.before.at&&snapshots.after.at-snapshots.before.at<=300000&&
    snapshots.after.at<=observed&&observed<=Date.now()+60000&&snapshots.before.total===snapshots.after.total)point=snapshots.after;
 const next=new Date(Date.parse(to)+86400000).toISOString().slice(0,10);
 let nextGiftBaseline:GiftBaseline|null=null;
 if(point&&observed>=end&&to<today&&catalog&&Number.isSafeInteger(catalog.total)&&catalog.total===catalog.entries?.length){
  try{
   validateGiftLedger(ledger,from,to);
   const dayRows=ledger.rows.filter((r:any)=>r.date*1000>=start);
   const grants=dayRows.filter((r:any)=>r.free_credit>0&&r.transaction_group==='topup');
   const batches=catalog.entries.filter((e:any)=>e.received_time*1000>=start&&e.received_time*1000<end);
   const times=new Set<number>();
   const safe=grants.length===batches.length&&grants.every((r:any)=>{
    const t=Number(r.transaction_id.split('_').at(-1));
    if(!Number.isSafeInteger(t)||t*1000>=point!.at-1000||times.has(t))return false;
    times.add(t);return batches.some((e:any)=>e.received_time===t&&e.amount===r.free_credit);
   });
   const cap=point.paid+dayRows.filter((r:any)=>r.transaction_group==='topup').reduce((n:number,r:any)=>n+r.paid_credit,0);
   if(safe&&Number.isSafeInteger(cap))nextGiftBaseline={shopId,currency,date:next,free:0,paidPriorityCap:cap,basis:'日内实测赠金余额为零，完整日结流水与额度目录核实此后无赠金增加'};
  }catch{/* Unclassified adjustments preclude carrying a zero opening. */}
 }
 const base={shopId,currency,from,to,dailyGiftUnits:undefined,bonusGranted:Math.round(granted/1000),giftCollectedAt:collectedAt,giftTransactions:ledger.total,giftZeroPoint:point,nextGiftBaseline,giftUsedUnits:null,walletProof:null};
 if(splitComplete&&!deductions&&catalog&&observed>=end)return {...base,giftUsedUnits:0,bonusUsed:0,cashSpend:0,giftIssue:null,giftBasis:'完整流水无广告扣款'};
 // Zero-valued split fields on a positive deduction mean unavailable, never zero usage.
 if(!splitComplete||!deductions){
  const unknown:CostEvidence={...base,bonusUsed:null,cashSpend:null,giftBasis:null,giftIssue:'已取得完整交易流水，但扣款记录没有可核对的现金/赠金拆分'};
  const file=resolve(dirname(costEvidencePath()),'gift-proof-inputs.json');
  if(!catalog)return unknown;
  try{
   const context=(existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{baselines:[],hours:{}}) as {baselines:GiftBaseline[];hours:Record<string,Record<string,any[]>>};
   const yesterday=new Date(Date.parse(from)-86400000).toISOString().slice(0,10);
   let baseline=context.baselines.find(b=>b.shopId===shopId&&b.currency===currency&&b.date===from)??costEvidence(shopId,currency,yesterday,yesterday)?.nextGiftBaseline;
   if(!baseline&&priorLedger&&from.slice(-2)!=='01'){
    const month=from.slice(0,8)+'01',beforeMonth=new Date(Date.parse(month)-86400000).toISOString().slice(0,10);
    const initial=context.baselines.find(b=>b.shopId===shopId&&b.currency===currency&&b.date===month)??costEvidence(shopId,currency,beforeMonth,beforeMonth)?.nextGiftBaseline;
    if(initial){
     const previousWalletProof=costEvidence(shopId,currency,month,yesterday)?.walletProof??undefined;
     const previous=proveGiftUsage({shopId,currency,from:month,to:yesterday,baseline:initial,ledger:priorLedger,catalog,periodClosed:true,hours:context.hours?.[shopId],previousWalletProof,collectedAt});
     const grants=priorLedger.rows.filter((r:any)=>r.transaction_group==='topup');
     const credited=grants.reduce((n:number,r:any)=>n+r.free_credit,0);
     const cap=initial.paidPriorityCap+grants.filter((r:any)=>r.topup?.expiry_date!==0).reduce((n:number,r:any)=>n+r.paid_credit,0);
     if(previous.rawUsed===credited&&Number.isSafeInteger(cap))baseline={...initial,date:from,paidPriorityCap:cap,basis:'完整月初至前日流水证明期末赠金已归零'};
    }
   }
   if(!baseline)return unknown;
   const previousWalletProof=costEvidence(shopId,currency,from,to)?.walletProof??undefined;
   const input={shopId,currency,from,to,baseline,ledger,catalog,collectedAt,snapshots,previousWalletProof,hours:context.hours?.[shopId],periodClosed:to<today};
   const proof=proveGiftUsage(input);
   const dailyGiftUnits=provenDailyGift(input,date=>{
    const prefix=costEvidence(shopId,currency,from,date);
    if(!prefix||prefix.giftIssue||prefix.giftUsedUnits==null||prefix.bonusUsed!==Math.round(prefix.giftUsedUnits/1000)||!prefix.giftCollectedAt||
       !(Date.parse(prefix.giftCollectedAt)>=Date.parse(date+'T00:00:00+08:00')+86400000))return;
    return prefix.giftUsedUnits;
   });
   return {...base,dailyGiftUnits,giftUsedUnits:proof.rawUsed,bonusUsed:proof.bonusUsed,cashSpend:null,giftIssue:null,giftBasis:proof.basis,walletProof:proof.walletProof??null};
  }catch(e){return {...unknown,giftIssue:e instanceof Error?e.message:'赠金组合核对未通过'};}
 }
 return {...base,giftUsedUnits:used,bonusUsed:Math.round(used/1000),cashSpend:Math.round(paid/1000),giftIssue:null,giftBasis:'广告扣款流水直接拆分'};
}

export type CostQuery={shopId:string;currency:string;from:string;to:string;requestedAt:string};
const requestPath=()=>resolve(dirname(costEvidencePath()),'cost-requests.json');
export function requestCostRange(shopId:string,currency:string,from:string,to:string){
 daysInRange(from,to);const file=requestPath(),rows:CostQuery[]=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):[];
 if(!Array.isArray(rows))throw Error('费用采集任务存档格式错误');
 if(rows.some(r=>r.shopId===shopId&&r.currency===currency&&r.from===from&&r.to===to))return;
 rows.push({shopId,currency,from,to,requestedAt:new Date().toISOString()});
 mkdirSync(dirname(file),{recursive:true,mode:0o700});const temp=file+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(rows.slice(-100)),{mode:0o600});renameSync(temp,file);
}
export function needsCostEvidence(evidence?:CostEvidence){
 return evidence?.meta==null || (evidence.bonusUsed??bonusUsage(evidence.freeBalance))==null;
}
export function pendingCostQueries(){
 const file=requestPath();if(!existsSync(file))return [];const rows:CostQuery[]=JSON.parse(readFileSync(file,'utf8'));if(!Array.isArray(rows))throw Error('费用采集任务存档格式错误');
 return rows.filter(r=>{const evidence=costEvidence(r.shopId,r.currency,r.from,r.to);return r.currency==='PHP'&&needsCostEvidence(evidence);});
}
