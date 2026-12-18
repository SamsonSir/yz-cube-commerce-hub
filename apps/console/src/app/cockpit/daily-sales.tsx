'use client';
import Link from 'next/link';
import {api,errorMessage} from '@/lib/api';
import {useEffect,useState} from 'react';
import {Panel,money,percent} from './prototype-ui';
import type {Data} from './report-types';
import {TrendChart} from './trend-chart';
import styles from './cockpit.module.css';

const metrics=[
 {field:'net',label:'销售额',status:''},
 {field:'cancelled',label:'取消金额',status:'已取消'},
 {field:'refund',label:'退款金额',status:'退款'},
 {field:'count',label:'下单数',status:''},
 {field:'exceptionRate',label:'异常比例',status:'异常'},
] as const;
type DailyGroups=NonNullable<Data['daily']>;
type Day=DailyGroups[number]['points'][number];
type OrderHref=(currency:string,date:string,status:string,shop?:string)=>string;
const count=(n:number|null)=>n==null?'—':n+' 单';
const percentAxis=(n:number)=>Math.round(n*10000)/100+'%';

export function DailySales({groups,orderHref,query,shops}:{groups:DailyGroups;orderHref:OrderHref;query:string;shops:Data['shops']}){
 const [view,setView]=useState('chart'),[field,setField]=useState('net');
 useEffect(()=>{
  const restore=()=>{
   const q=new URLSearchParams(location.search);
   setView(q.get('dailyView')==='table'?'table':'chart');
   setField(metrics.find(m=>m.field===q.get('dailyMetric'))?.field||'net');
  };
  restore();window.addEventListener('popstate',restore);
  return ()=>window.removeEventListener('popstate',restore);
 },[]);
 function change(key:'dailyView'|'dailyMetric',value:string){
  const url=new URL(location.href);
  if(value==='chart'||value==='net')url.searchParams.delete(key);else url.searchParams.set(key,value);
  window.history.replaceState(window.history.state,'',url);
  if(key==='dailyView')setView(value);else setField(value);
 }
 const metric=metrics.find(m=>m.field===field)||metrics[0];
 const selectedShop=new URLSearchParams(query).get('shop');
 const scope=selectedShop||'所选店铺合计';
 const [selectedDate,setSelectedDate]=useState<{date:string;currency:string}>();
 const controls=<>{view==='chart'&&<select aria-label="每日趋势指标" value={field} onChange={e=>change('dailyMetric',e.target.value)}>{metrics.map(m=><option key={m.field} value={m.field}>{m.label}</option>)}</select>}
  <div className={styles.switch} role="group" aria-label="每日数据展示方式">{[['chart','趋势图'],['table','表格']].map(([key,label])=><button key={key} type="button" aria-pressed={key===view} onClick={()=>change('dailyView',key)}>{label}</button>)}</div></>;
 function amountCell(p:Day,currency:string,key:'net'|'gross'|'cancelled'|'refund'){
  const status=key==='cancelled'?'已取消':key==='refund'?'退款':'';
  return <td key={key}>{p[key]?<Link href={orderHref(currency,p.date,status)}>{money(p[key],currency)}</Link>:money(p[key],currency)}</td>;
 }
 return <Panel title="每日销售与异常订单" actions={controls}>
  {groups.every(g=>!g.points.length)?<p className="muted">所选期间暂无每日数据。</p>:view==='chart'?groups.map(g=>{
   const unit=field==='exceptionRate'?'%':field==='count'?'单':g.currency;
   return <div key={g.currency}>{groups.length>1&&<h3>{g.currency}</h3>}<TrendChart
    label={scope+' · '+(field==='net'?'实际销售额':metric.label)+'（'+unit+'）'} secondaryLabel={field==='net'?scope+' · 原始销售额':undefined}
    format={field==='exceptionRate'?percent:field==='count'?count:n=>money(n,g.currency)}
    axisFormat={field==='exceptionRate'?percentAxis:field==='count'?n=>String(n):undefined}
    points={g.points.map(p=>({date:p.date,value:p[metric.field],secondary:field==='net'?p.gross:undefined}))}
    href={date=>orderHref(g.currency,date,metric.status)}
    onDateSelect={selectedShop?undefined:date=>setSelectedDate({date,currency:g.currency})}/>
    {!selectedShop&&selectedDate?.currency===g.currency&&<DailyStoreDetails key={selectedDate.date} date={selectedDate.date} currency={g.currency} query={query} metric={metric} shops={shops} orderHref={orderHref} close={()=>setSelectedDate(undefined)}/>}</div>;
  }):<div className="table-scroll"><table className={styles.table}><thead><tr>{['日期','实际销售额','原始销售额','取消金额','退款金额','下单数','异常比例'].map(label=><th key={label}>{label}</th>)}</tr></thead>
  <tbody>{groups.flatMap(g=>g.points.map(p=><tr key={g.currency+p.date}><td>{p.date} · {g.currency}</td>{(['net','gross','cancelled','refund'] as const).map(key=>amountCell(p,g.currency,key))}
   <td>{p.count?<Link href={orderHref(g.currency,p.date,'')}>{p.count}</Link>:p.count}</td>
   <td>{p.exceptionRate?<Link href={orderHref(g.currency,p.date,'异常')}>{percent(p.exceptionRate)}</Link>:percent(p.exceptionRate)}</td></tr>))}</tbody></table></div>}
 </Panel>;
}

function DailyStoreDetails({date,currency,query,metric,shops,orderHref,close}:{
 date:string;currency:string;query:string;metric:typeof metrics[number];shops:Data['shops'];orderHref:OrderHref;close:()=>void;
}){
 const [result,setResult]=useState<Pick<Data,'shops'|'complete'|'issues'|'restricted'>>();
 const [error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  const params=new URLSearchParams(query);
  params.set('from',date);params.set('to',date);params.set('currency',currency);params.set('view','comparison');params.delete('snapshot');
  api<Data>('/cockpit/sales?'+params,{signal:controller.signal}).then(data=>{
   if(!controller.signal.aborted)setResult(data);
  }).catch(e=>{if(!controller.signal.aborted)setError(errorMessage(e));});
  return ()=>controller.abort();
 },[query,date,currency]);
 const rows=result?.shops||[];
 const names=[...new Set([...shops,...rows].filter(r=>r.currency===currency).map(r=>r.shop))];
 const format=(value:number|null)=>metric.field==='count'?count(value):metric.field==='exceptionRate'?percent(value):money(value,currency);
 return <section aria-label={date+' 各店明细'}><div className={styles.sectionHead}><h3>{date} · 各店{metric.label}</h3><button type="button" className={styles.link} onClick={close}>收起</button></div>
 {error||result?.restricted?<p role="status">{error||'无权查看'}</p>:!result?<p role="status">正在读取各店数据…</p>:<div className="table-scroll"><table className={styles.table}>
 <thead><tr><th>店铺</th><th>{metric.field==='net'?'实际销售额':metric.label}</th>{metric.field==='net'&&<th>原始销售额</th>}</tr></thead>
 <tbody>{names.map(shop=>{
  const row=rows.find(r=>r.currency===currency&&r.shop===shop);
  const missing=result.complete===false||result.issues?.some(issue=>issue.shop===shop);
  const value=row?row[metric.field]:missing||metric.field==='exceptionRate'?null:0;
  return <tr key={shop}><th><Link href={orderHref(currency,date,metric.status,shop)}>{shop}</Link></th><td>{format(value)}</td>{metric.field==='net'&&<td>{money(row?row.gross:missing?null:0,currency)}</td>}</tr>;
 })}</tbody></table></div>}
 </section>;
}
