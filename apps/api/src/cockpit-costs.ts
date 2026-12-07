import {existsSync,readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
type Balance={complete:boolean;opening:number;closing:number;granted:number;expired:number;revoked:number;other:number};
import type {WalletProof} from './cockpit-gift-proof';
export type CostEvidence={walletProof?:WalletProof|null;shopId:string;currency:string;from:string;to:string;bonusUsed?:number|null;giftBasis?:string|null;freeBalance?:Balance;cashSpend?:number|null;meta?:number;source?:string;collectedAt?:string;sourceComplete?:boolean;bonusGranted?:number;giftCollectedAt?:string;giftTransactions?:number;giftIssue?:string|null};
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
/** Server-owned evidence supplied by collection adapters; never browser-provided financial overrides. */
export const costEvidencePath=()=>process.env.COCKPIT_COST_EVIDENCE_FILE||resolve(dirname(process.env.COCKPIT_STATE_FILE||resolve(__dirname,'../../../.local/cockpit/workbench.json')),'cost-evidence.json');
export function costEvidence(shopId:string,currency:string,from:string,to:string):CostEvidence|undefined{
 const file=costEvidencePath();
 if(!existsSync(file))return undefined;
 const rows=JSON.parse(readFileSync(file,'utf8'));if(!Array.isArray(rows))throw Error('费用来源存档格式错误');
 const scoped:CostEvidence[]=rows.filter(r=>r.shopId===shopId&&r.currency===currency);
 const matches=scoped.filter(r=>r.shopId===shopId&&r.currency===currency&&r.from===from&&r.to===to);
 if(matches.length>1)throw Error('同一期间存在重复费用来源，尚未合并核对');const exact=matches[0] as CostEvidence|undefined;
 if(exact?.meta!==undefined)return exact;
 const daily=scoped.filter(r=>r.from===r.to&&r.from>=from&&r.to<=to&&r.meta!==undefined&&r.sourceComplete===true),days=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
 const unique=new Set(daily.map(r=>r.from));
 if(daily.length!==unique.size)throw Error('Meta逐日费用存在重复来源');
 if(unique.size!==days)return exact;
 return {...exact,shopId,currency,from,to,meta:daily.reduce((n,r)=>n+r.meta!,0),source:'Shopee卖家后台Meta逐日报表',collectedAt:daily.map(r=>r.collectedAt||'').sort()[0],sourceComplete:true};
}
