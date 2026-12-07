import {existsSync,readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
type Balance={complete:boolean;opening:number;closing:number;granted:number;expired:number;revoked:number;other:number};
import type {GiftBaseline,WalletProof,WalletSnapshots} from './cockpit-gift-proof';
export type CostEvidence={giftUsedUnits?:number|null;giftZeroPoint?:WalletSnapshots['after']|null;nextGiftBaseline?:GiftBaseline|null;walletProof?:WalletProof|null;shopId:string;currency:string;from:string;to:string;bonusUsed?:number|null;giftBasis?:string|null;freeBalance?:Balance;cashSpend?:number|null;meta?:number;source?:string;collectedAt?:string;sourceComplete?:boolean;bonusGranted?:number;giftCollectedAt?:string;giftTransactions?:number;giftIssue?:string|null};
const amount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
export function bonusUsage(balance?:Balance):number|null{
 if(!balance?.complete||![balance.opening,balance.closing,balance.granted,balance.expired,balance.revoked].every(amount)||!Number.isSafeInteger(balance.other))return null;
 const value=balance.opening+balance.granted+balance.other-balance.expired-balance.revoked-balance.closing;
 return amount(value)?value:null;
}
export function reconcileCosts(adSpend:number|null,netSales:number|null,evidence?:Partial<CostEvidence>){
 const bonusUsed=amount(evidence?.bonusUsed)?evidence.bonusUsed:bonusUsage(evidence?.freeBalance);
 const inferred=adSpend!==null&&bonusUsed!==null&&adSpend>=bonusUsed?adSpend-bonusUsed:null;
 const direct=amount(evidence?.cashSpend)?evidence.cashSpend:null;
 const conflict=direct!==null&&inferred!==null&&direct!==inferred;
 const cash=conflict?null:direct??inferred,meta=amount(evidence?.meta)?evidence.meta:null;
 const fees=cash===null||meta===null?null:cash+meta;
 return {adSpend,bonusUsed,cash,meta,fees,rate:fees!==null&&fees>0&&netSales!==null&&netSales>0?fees/netSales:null,roi:fees!==null&&fees>0&&netSales!==null&&netSales>0?netSales/fees:null,conflict,source:evidence?.source||null};
}
// An inclusive interval with zero gross usage bounds every contained interval at zero.
// A positive amount can be placed only if the zero opening and grant times rule out
// all spending outside the requested interval (the end still refers to the same snapshot).
function inferGiftRange(rows:CostEvidence[],from:string,to:string,exact?:CostEvidence):Partial<CostEvidence>|undefined{
 if(exact?.giftIssue&&exact.giftIssue!=='已取得完整交易流水，但扣款记录没有可核对的现金/赠金拆分')return;
 if(exact?.bonusUsed!=null||exact?.cashSpend!=null||exact?.freeBalance||from>to)return;
 const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
 const endExclusive=Date.parse(to+'T00:00:00+08:00')+86400000;
 const candidates:{used:number;at:string;basis:string}[]=[];
 for(const parent of rows){
  if(parent.from>from||parent.to<to||parent.from===from&&parent.to===to||parent.giftIssue||!parent.giftCollectedAt||!amount(parent.bonusUsed))continue;
  const at=Date.parse(parent.giftCollectedAt);
  if(!Number.isFinite(at)||at<Date.parse(from+'T00:00:00+08:00')||(at<endExclusive&&to!==today))continue;
  let used:number;
  if(parent.bonusUsed===0&&['广告扣款流水直接拆分','完整流水无广告扣款','零赠金期初＋完整到账批次＋官方1:1扣用规则＋到期前合资格消耗下界核对','零赠金期初＋完整到账流水及未过期批次－同期核实的钱包赠金余额'].includes(parent.giftBasis??'')){
   used=0;
  }else{
   const proof=parent.walletProof;
   if(!proof||parent.giftBasis!=='零赠金期初＋完整到账流水及未过期批次－同期核实的钱包赠金余额'||proof.snapshots.shopId!==parent.shopId||proof.snapshots.currency!==parent.currency)continue;
   let grants:unknown;
   try{grants=JSON.parse(proof.grantsKey);}catch{continue;}
   if(!Array.isArray(grants)||!grants.length||grants.some(g=>!Array.isArray(g)||!amount(g[0])||!amount(g[1])))continue;
   const first=Math.min(...grants.map(g=>g[0]*1000));
   if(first>=endExclusive)used=0;
   else if(first>=Date.parse(from+'T00:00:00+08:00')&&to===parent.to)used=parent.bonusUsed;
   else continue;
   const received=grants.filter(g=>g[0]*1000>=Date.parse(from+'T00:00:00+08:00')&&g[0]*1000<endExclusive).reduce((sum,g)=>sum+g[1],0);
   if(exact?.bonusGranted!=null&&Math.round(received/1000)!==exact.bonusGranted)continue;
  }
  if(exact?.giftCollectedAt&&Date.parse(exact.giftCollectedAt)>at&&
     (to===today||exact.giftIssue!=='已取得完整交易流水，但扣款记录没有可核对的现金/赠金拆分'||exact.bonusGranted!==0))continue;
  if(rows.some(r=>r!==parent&&r.from>=from&&r.to<=to&&amount(r.bonusUsed)&&r.bonusUsed>used))continue;
  candidates.push({used,at:parent.giftCollectedAt,basis:parent.from+' 至 '+parent.to+' 已核实的'+(parent.bonusUsed===0?'零赠金使用额':'赠金到账时间与钱包余额')});
 }
 // Sum only raw wallet units, once per complete day; rounding days first can invent a cent.
 if(from<to){
  const days=rows.filter(r=>r.from===r.to&&r.from>=from&&r.to<=to&&amount(r.giftUsedUnits)&&
   amount(r.bonusUsed)&&r.bonusUsed===Math.round(r.giftUsedUnits/1000)&&!r.giftIssue&&r.giftCollectedAt&&
   (Date.parse(r.giftCollectedAt)>=Date.parse(r.to+'T00:00:00+08:00')+86400000||r.to===today&&Date.parse(r.giftCollectedAt)>=Date.parse(today+'T00:00:00+08:00')));
  const needed=1+(Date.parse(to)-Date.parse(from))/86400000;
  if(days.length===needed&&new Set(days.map(r=>r.from)).size===needed){
   const units=days.reduce((sum,r)=>sum+r.giftUsedUnits!,0);
   if(amount(units))candidates.push({used:Math.round(units/1000),at:days.map(r=>r.giftCollectedAt!).sort()[0],basis:'完整逐日赠金实耗按钱包原始单位汇总'});
  }
 }
 if(!candidates.length||candidates.some(c=>c.used!==candidates[0].used))return;
 const latest=candidates.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0];
 return {bonusUsed:latest.used,giftBasis:latest.basis,giftCollectedAt:latest.at,giftIssue:null};
}
/** Server-owned evidence supplied by collection adapters; never browser-provided financial overrides. */
export const costEvidencePath=()=>process.env.COCKPIT_COST_EVIDENCE_FILE||resolve(dirname(process.env.COCKPIT_STATE_FILE||resolve(__dirname,'../../../.local/cockpit/workbench.json')),'cost-evidence.json');
export function costEvidence(shopId:string,currency:string,from:string,to:string):CostEvidence|undefined{
 const file=costEvidencePath();
 if(!existsSync(file))return undefined;
 const rows=JSON.parse(readFileSync(file,'utf8'));if(!Array.isArray(rows))throw Error('费用来源存档格式错误');
 const scoped:CostEvidence[]=rows.filter(r=>r.shopId===shopId&&r.currency===currency);
 const matches=scoped.filter(r=>r.shopId===shopId&&r.currency===currency&&r.from===from&&r.to===to);
 if(matches.length>1)throw Error('同一期间存在重复费用来源，尚未合并核对');let exact=matches[0] as CostEvidence|undefined;
 const inferred=inferGiftRange(scoped,from,to,exact);
 if(inferred)exact={shopId,currency,from,to,...exact,...inferred};
 if(exact?.meta!==undefined)return exact;
 const daily=scoped.filter(r=>r.from===r.to&&r.from>=from&&r.to<=to&&r.meta!==undefined&&r.sourceComplete===true),days=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
 const unique=new Set(daily.map(r=>r.from));
 if(daily.length!==unique.size)throw Error('Meta逐日费用存在重复来源');
 if(unique.size!==days)return exact;
 return {...exact,shopId,currency,from,to,meta:daily.reduce((n,r)=>n+r.meta!,0),source:'Shopee卖家后台Meta逐日报表',collectedAt:daily.map(r=>r.collectedAt||'').sort()[0],sourceComplete:true};
}
