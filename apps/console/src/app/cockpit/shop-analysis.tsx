'use client';
import Link from 'next/link';
import {DailySales} from './daily-sales';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import {workspaceIdentityKey,previousRange} from './workspace-filters';
import {Fragment,useEffect,useMemo,useRef,useState} from 'react';
import {createReportCache} from './report-cache';
import {api,errorMessage} from '@/lib/api';
import type {Data,Summary} from './report-types';
import type {FinanceRow} from './sales-views';
import {useMarketingFinance} from './use-marketing-finance';
import {Panel,money,percent} from './prototype-ui';
import styles from './cockpit.module.css';

const components=[['net','实际销售额变化'],['gross','原始销售额变化'],['cancelled','取消金额较上期'],['refund','退款金额较上期']] as const;

type ComparisonData=Pick<Data,'shops'|'availableShops'|'syncing'|'restricted'|'issues'|'complete'|'collectedAt'>;
export function useSalesComparison(query:string,profile:number,revision:number){
 const params=new URLSearchParams(query);
 const period=previousRange(params.get('from')||'',params.get('to')||'');
 if(period){params.set('from',period.from);params.set('to',period.to);}
 const financeKey=period?params.toString():'';
 params.delete('snapshot');
 const key=period?params.toString():'';
 const owner=workspaceIdentityKey(useCockpitIdentity());
 const scope=JSON.stringify([owner,key,profile]);
 const cache=useMemo(()=>createReportCache<ComparisonData>(),[owner,profile]);
 const lastKey=useRef('');
 const {finance:priorCosts}=useMarketingFinance(financeKey,false,profile,revision);
 const [previous,setPrevious]=useState<{scope:string;data?:ComparisonData;issue?:string}>();
 useEffect(()=>{
  if(!key)return;
  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>;
  async function load(){
   try{
    const result=await api<ComparisonData>('/cockpit/sales?'+key+'&view=comparison',{signal:controller.signal});
    if(controller.signal.aborted)return;
    if(!result.restricted&&result.complete!==false&&!result.issues?.length)cache.save(scope,result,!!result.syncing);
    else if(result.restricted)cache.clear();
    else cache.remove(scope);
    setPrevious({scope,data:result});
    if(result.syncing)timer=setTimeout(load,3000);
   }catch(e){if(!controller.signal.aborted){
    if([401,403].includes((e as {status:number}).status))cache.clear();
    setPrevious({scope,data:cache.read(scope)?.value,issue:errorMessage(e)});
   }}
  }
  const cached=cache.read(scope);
  if(cached)setPrevious({scope,data:cached.value});
  if(lastKey.current===scope||!cached?.fresh)void load();
  lastKey.current=scope;
  return()=>{controller.abort();clearTimeout(timer);};
 },[key,scope,revision,cache]);
 const cached=cache.read(scope);
 const prior=previous?.scope===scope?previous:cached?{scope,data:cached.value}:undefined;
 return {prior,period,priorCosts};
}
export function ShopAnalysis({data,finance,comparison,query,orderLink,selectShop}:{selectShop:(shop:string,currency:string)=>void;comparison:ReturnType<typeof useSalesComparison>;data:Data;finance:FinanceRow[];query:string;orderLink:(shop?:string,status?:string)=>string}){
 const params=new URLSearchParams(query);
 const {prior,period,priorCosts}=comparison;
 const [expanded,setExpanded]=useState('');
 const [focus,setFocus]=useState('');
 useEffect(()=>{setFocus(new URLSearchParams(location.search).get('metric')||'');},[]);
 const safe=(d:ComparisonData|undefined)=>d&&!d.restricted&&d.complete!==false&&!d.issues?.length&&
  (!d.syncing||(d.complete===true&&d.collectedAt&&Date.parse(d.collectedAt)<=Date.now()));
 const comparing=!prior||(data.syncing&&!safe(data))||(prior.data?.syncing&&!safe(prior.data));
 const refreshing=[data,prior?.data].filter(d=>d?.syncing&&safe(d)).map(d=>d!.collectedAt!).sort()[0];
 // Use both periods so a store with no current orders remains visible.
 const stores=new Map<string,{shop:string;currency:string}>();
 for(const row of [...data.shops,...prior?.data?.shops||[],...finance]){
  stores.set(JSON.stringify([row.shop,row.currency]),row);
 }
 const rows=Array.from(stores.values());
 const rowKey=(r:{shop:string;currency:string})=>JSON.stringify([r.shop,r.currency]);
 const indexRows=<T extends {shop:string;currency:string}>(values:T[])=>new Map(values.map(row=>[rowKey(row),row]));
 function salesIndex(report:ComparisonData|undefined){
  return {ready:safe(report),byStore:indexRows(report?.shops||[]),shops:new Set(report?.availableShops)};
 }
 const currentSales=salesIndex(data),priorSales=salesIndex(prior?.data);
 const costsByShop=indexRows(finance),priorCostsByShop=indexRows(priorCosts);
 function amount(index:ReturnType<typeof salesIndex>,store:{shop:string;currency:string},field:keyof Pick<Summary,'net'|'gross'|'cancelled'|'refund'>){
  if(!index.ready)return null;
  const row=index.byStore.get(rowKey(store));
  if(row)return row[field];
  return index.shops.has(store.shop)?0:null;
 }
 function impact(store:{shop:string;currency:string},field:typeof components[number][0]){
  const current=amount(currentSales,store,field),old=amount(priorSales,store,field);
  if(current==null||old==null)return '—';
  if(field==='cancelled'||field==='refund'){
   const amountChange=current-old;
   return amountChange===0?'持平':(amountChange>0?'增加 ':'减少 ')+money(Math.abs(amountChange),store.currency);
  }
  const change=current-old;
  return (change>0?'+':'')+money(change,store.currency);
 }
 function link(shop:string|undefined,path:string,extra:Record<string,string>={}){
  const q=new URLSearchParams(orderLink(shop).split('?')[1]);
  for(const [k,v] of Object.entries(extra))q.set(k,v);
  return path+'?'+q;
 }
 return <>
 {focus==='gross'&&<Panel title="各店原始销售额">{data.shops.map(s=><p key={s.shop+s.currency}>{s.shop} · {money(s.gross,s.currency)}</p>)}</Panel>}
 {focus==='net'&&<Panel title="实际销售额构成">{data.groups.map(g=><p key={g.currency}>{money(g.gross,g.currency)} 原始销售额 − {money(g.cancelled,g.currency)} 取消 − {money(g.refund,g.currency)} 退款 ＝ {money(g.net,g.currency)}</p>)}</Panel>}
 <Panel title="销售变化" actions={refreshing&&<small className="muted">{'更新中，最早核对 '+new Date(refreshing).toLocaleString('zh-CN',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</small>}>
 {(prior?.issue||prior?.data&&!safe(prior.data)&&!prior.data.syncing)&&<p>{prior.issue||'上期数据不完整，部分金额暂时无法比较。'}</p>}
 <div className="table-scroll"><table className={styles.table}><thead><tr><th>店铺</th>{components.map(([k,label])=><th key={k}>{label}</th>)}</tr></thead><tbody>
 {comparing&&!rows.length&&<tr><td colSpan={5} role="status">正在比较…</td></tr>}
 {rows.map(s=><tr key={s.shop+s.currency}><td>{params.get('shop')===s.shop?s.shop:<button className={styles.link} onClick={()=>selectShop(s.shop,s.currency)}>{s.shop}</button>}</td>{components.map(([k])=><td key={k}>{comparing?<span aria-label="正在比较">…</span>:impact(s,k)}</td>)}</tr>)}</tbody></table></div></Panel>
 <Panel title="投流花费与回报"><div className="table-scroll"><table className={styles.table}><thead><tr>{['店铺','实际销售额','营销费用','营销费用率','经营回报','广告计划'].map(l=><th key={l} className={l==='广告计划'?'actions-column':undefined}>{l}</th>)}</tr></thead><tbody>{rows.map(s=>{
  const f=costsByShop.get(rowKey(s)),old=priorCostsByShop.get(rowKey(s));
  const net=amount(currentSales,s,'net'),priorNet=amount(priorSales,s,'net');
  const rate=feeRate(f?.fees,net),oldRate=feeRate(old?.fees,priorNet);
  const delta=rate!=null&&oldRate!=null?Number(((rate-oldRate)*100).toFixed(2)):null;
  const id=JSON.stringify([query,s.shop,s.currency]),open=expanded===id;
  const salesChange=amountChange(net,priorNet,s.currency);
  const feeChange=amountChange(f?.fees,old?.fees,s.currency);
  return <Fragment key={id}><tr><td>{s.shop}</td><td>{money(net,s.currency)}{salesChange&&<small>{salesChange}</small>}</td>
   <td><Link href={link(s.shop,'/cockpit/marketing',{currency:s.currency,metric:'fees'})}>{money(f?.fees,s.currency)}</Link>{feeChange&&<small>{feeChange}</small>}</td>
   <td><button type="button" className={styles.link} aria-expanded={open} aria-label={s.shop+'每日费用率'} onClick={()=>setExpanded(open?'':id)}>{rate==null?'查看每日费用':percent(rate)} {open?'▴':'▾'}</button>
   <small>{delta==null?(rate==null?rateReason('本期',f,net):rateReason('上期',old,priorNet)):delta===0?'较上期持平':('较上期'+(delta>0?'上升 ':'下降 ')+Math.abs(delta).toFixed(2)+' 个百分点')}</small></td>
   <td>{f?.roi?.toFixed(2)??'—'}</td><td className="actions-column"><Link href={link(s.shop,'/cockpit/ads',{currency:s.currency})}>本期计划</Link><small><Link href={link(s.shop,'/cockpit/ads',{currency:s.currency,period:'today',from:'',to:'',status:'ongoing'})}>今日计划</Link></small></td></tr>
   {open&&<tr><td colSpan={6}><DailyFees query={query} shop={s.shop} currency={s.currency}/></td></tr>}</Fragment>;
 })}</tbody></table></div></Panel>
 <DailySales key={query} query={query} shops={data.shops} groups={data.daily||[]} orderHref={(currency,date,status,shop)=>link(shop,'/cockpit/orders',{currency,from:date,to:date,period:'custom',status})}/>
 </>;
}
function rateReason(period:string,fees:FinanceRow|undefined,sales:number|null){
 if(sales===0)return period+'销售额为 0，无法计算费用占比';
 if(sales==null)return period+'销售额尚未核实';
 if(sales<0)return period+'销售额为负，无法计算费用占比';
 if(!fees)return period+'营销费用尚未取得';
 if(fees.cash==null)return period+'现金广告费尚未核实';
 if(fees.meta==null)return period+'站外 Meta 费用尚未核实';
 return period+'营销费用尚未核实';
}
function feeRate(fees:number|null|undefined,net:number|null|undefined){return fees!=null&&net!=null&&net>0?fees/net:null;}
function amountChange(now:number|null|undefined,old:number|null|undefined,currency:string){
 if(now==null||old==null)return '';
 const diff=now-old;return diff===0?'较上期持平':'较上期'+(diff>0?'增加 ':'减少 ')+money(Math.abs(diff),currency);
}
type FeeDay={date:string;adSpend:number|null;bonusUsed:number|null;conflict:boolean;netSales:number|null;cash:number|null;meta:number|null;fees:number|null;rate:number|null};
function DailyFees({query,shop,currency}:{query:string;shop:string;currency:string}){
 const [days,setDays]=useState<FeeDay[]>(),[error,setError]=useState('');
 useEffect(()=>{
  const abort=new AbortController(),q=new URLSearchParams(query);
  q.set('shop',shop);q.set('currency',currency);q.set('trend','daily');
  void api<{rows:{shop:string;currency:string;trend?:FeeDay[]}[];issues?:{message:string}[]}>('/cockpit/finance?'+q,{signal:abort.signal})
   .then(r=>{if(!abort.signal.aborted){const row=r.rows.find(s=>s.shop===shop&&s.currency===currency);setDays(row?.trend||[]);if(!row)setError(r.issues?.[0]?.message||'所选日期没有每日费用记录。');}})
   .catch(e=>{if(!abort.signal.aborted)setError(errorMessage(e));});
  return ()=>abort.abort();
 },[query,shop,currency]);
 if(error||!days?.length)return <p role="status">{error||(days?'所选日期没有每日费用记录。':'正在读取每日费用率…')}</p>;
 const max=Math.max(0,...days.map(d=>d.rate??0));
 const missingGiftDays=days.filter(d=>d.adSpend!=null&&d.bonusUsed==null&&d.cash==null&&!d.conflict).length;
 const dailyMoney=(value:number|null)=>value==null?'—':money(value,currency);
 const cashReason=(d:FeeDay)=>d.conflict?'两份记录不一致':d.adSpend==null?'缺广告花费记录':'缺当天赠金抵扣记录';
 return <table className={styles.table}><caption>{shop} 每日投流花费明细{missingGiftDays>0&&<small style={{display:'block'}}>有 {missingGiftDays} 天缺少赠金记录，暂时无法计算当天的现金广告费和费用率。</small>}</caption><thead><tr>{['日期','实际销售额','站内广告总消耗','赠金抵扣','现金广告费','站外 Meta','营销费用','营销费用率'].map(label=><th key={label}>{label}</th>)}</tr></thead>
 <tbody>{days.toSorted((a,b)=>b.date.localeCompare(a.date)).map(d=><tr key={d.date}><th>{d.date}</th><td>{money(d.netSales,currency)}</td><td>{dailyMoney(d.adSpend)}</td><td>{dailyMoney(d.bonusUsed)}</td><td>{d.cash==null?<span title={cashReason(d)} aria-label={cashReason(d)}>—</span>:money(d.cash,currency)}</td><td>{dailyMoney(d.meta)}</td><td>{dailyMoney(d.fees)}</td><td>{percent(d.rate)}{d.rate!=null&&max>0&&<span aria-hidden="true" style={{display:'block',height:3,maxWidth:110,width:(d.rate/max*100)+'%',background:'currentColor',opacity:.5}}/>}</td></tr>)}</tbody></table>;
}
