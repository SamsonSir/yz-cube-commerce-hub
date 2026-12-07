'use client';
import {useSortedTable} from './sortable';
import type {Column} from './table-sort';
import type {Data} from './report-types';
import {MarketingOverview} from './marketing-overview';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import Link from 'next/link';
import {Metric,Panel,ViewSwitch,Composition,MetricHelp,money,percent} from './prototype-ui';
import {TrendChart} from './trend-chart';
import styles from './cockpit.module.css';
export type FinanceRow={shop:string;currency:string;from?:string;to?:string;netSales:number|null;adSpend:number|null;bonusUsed:number|null;cash:number|null;meta:number|null;fees:number|null;commission:number|null;rate:number|null;roi:number|null;source?:string|null;missing?:string[];commissionBasis?:string;costCollectedAt?:string|null;bonusGranted?:number|null;giftIssue?:string|null;giftBasis?:string|null;giftCollectedAt?:string|null};
type ShopRow=Data['shops'][number]&{finance?:FinanceRow};
export function ReportViews({page,data,finance,financeLoading,view,setView,orderLink,onCost,pendingAlerts=0}:{page:'overview'|'sales';data:any;finance:FinanceRow[];financeLoading:boolean;view:string;setView:(v:string)=>void;orderLink:(shop?:string,status?:string)=>string;onCost:(rows:FinanceRow[],title:string)=>void;pendingAlerts?:number}){
 const showCommission=useCockpitIdentity()?.commission??false;
 const overview=page==='overview';
 const shops:ShopRow[]=data.shops.map((s:Data['shops'][number])=>({...s,finance:finance.find(f=>f.shop===s.shop&&f.currency===s.currency)}));
 const columns:Column<ShopRow>[]=[
  {label:overview?'店铺 / 站点币种':'店铺'},{label:'原始销售额',value:s=>s.gross},{label:'取消金额',value:s=>s.cancelled},
  {label:'退款金额',value:s=>s.refund},{label:'实际销售额',value:s=>s.net},
 ];
 if(overview){
  columns.push({label:'广告总消耗',value:s=>s.finance?.adSpend},{label:'实际使用赠金',value:s=>s.finance?.bonusUsed},
   {label:'现金广告费',value:s=>s.finance?.cash},{label:'站外 Meta',value:s=>s.finance?.meta});
  if(showCommission)columns.push({label:'达人佣金',value:s=>s.finance?.commission});
  columns.push({label:'营销费用',value:s=>s.finance?.fees},{label:'营销费用率',value:s=>s.finance?.rate},
   {label:'经营回报',value:s=>s.finance?.roi},{label:'取消退款退货比例',value:s=>s.exceptionRate});
 }
 columns.push({label:'操作'});
 const table=useSortedTable(shops,columns,{parameter:'sortShops'});
 const single=data.groups.length===1?data.groups[0]:null,currency=single?.currency||'PHP';
 const amount=(key:string)=>single?money(single[key],currency):'按店铺查看';
 const metric=(title:string,key:string,hint:string,status?:string,main=false)=><Metric key={title} title={title} value={amount(key)} hint={hint} href={orderLink(undefined,status)} main={main}/>;
 const sales=page==='overview'?[
  metric('实际销售额','net','已扣取消和退款',undefined,true),metric('原始销售额','gross','包含取消订单'),metric('取消金额','cancelled','订单取消影响','已取消'),metric('退款金额','refund','已确认退款影响','退款'),
  <Metric key="有效订单" title="已完成有效订单" value={data.orderCounts?.valid==null?'—':`${data.orderCounts.valid} 单`} hint="本期下单、已完成且未退款" href={orderLink(undefined,'有效订单')}/>,
  <Metric key="异常" title="取消退款退货比例" value={percent(data.rates?.exceptionRate)} hint="按订单去重" href={orderLink(undefined,'异常')}/>,
 ]:[metric('实际销售额','net','原始销售额减取消和退款',undefined,true),metric('原始销售额','gross','点击查看订单'),metric('取消金额','cancelled','点击查看订单','已取消'),metric('退款金额','refund','点击查看订单','退款')];
 return <>
 {page==='overview'&&pendingAlerts>0&&<div className={styles.alertStrip}><div><strong>{pendingAlerts} 条预警待处理</strong><span>先查看异常广告，避免持续花费。</span></div><Link className="btn" href={"/cockpit/alerts?"+orderLink().split("?")[1]}>去处理</Link></div>}
 {!single&&<p className={styles.note}>不同币种不直接合计，可选择币种或查看分店金额。</p>}
 <ViewSwitch view={view} onChange={setView}/>
 {view==='cards'?<>
  {page==='overview'&&<h2 className={styles.sectionTitle}>销售表现</h2>}<div className={page==='overview'?styles.metricsSix:styles.metrics}>{sales}</div>
  {page==='overview'&&<MarketingOverview shops={data.shops} groups={data.groups} finance={finance} loading={financeLoading} onCost={onCost}/>}
 </>:page==='overview'?<div className={styles.charts}>
  <Panel title="销售走势">{data.daily?.map((g:any)=><TrendChart key={g.currency} points={g.points.map((p:any)=>({date:p.date,value:p.net,secondary:p.gross}))} label={`实际销售额（${g.currency}）`} secondaryLabel="原始销售额" format={n=>money(n,g.currency)} href={day=>{const q=new URLSearchParams(orderLink().split('?')[1]);q.set('period','custom');q.set('from',day);q.set('to',day);return '/cockpit/orders?'+q;}}/>)}</Panel>
  <MarketingOverview chart shops={data.shops} groups={data.groups} finance={finance} loading={financeLoading} onCost={onCost}/>
 </div>:<Panel title="销售额构成">{data.groups.map((g:any)=><div key={g.currency}><h3>{g.currency}</h3><Composition items={[["原始销售额",g.gross],["取消金额",g.cancelled],["退款金额",g.refund],["实际销售额",g.net]]} currency={g.currency}/></div>)}</Panel>}
 <Panel title={page==='overview'?'店铺经营对比':'店铺销售明细'}><div className="table-scroll"><table className={styles.table}><thead><tr>{table.header}</tr></thead><tbody>{table.sorted.map(s=>{const f=s.finance;return <tr key={s.shop}><td><Link href={page==='overview'?`/cockpit/sales?${new URLSearchParams(orderLink(s.shop).split('?')[1])}`:orderLink(s.shop)} className={styles.link}>{s.shop}</Link><small>{s.market} · {s.currency}</small></td>{page==='overview'?<>{[s.gross,s.cancelled,s.refund].map((v,i)=><td key={i}>{money(v,s.currency)}</td>)}<td className={styles.emphasis}>{money(s.net,s.currency)}</td><td>{money(f?.adSpend,s.currency)}</td>{(['bonusUsed','cash','meta'] as const).map(key=><td key={key}><button className={styles.link} onClick={()=>onCost(f?[f]:[],'费用拆分')}>{f?.[key]==null?'待核清':money(f[key],s.currency)}</button></td>)}{showCommission&&<td>{money(f?.commission,s.currency)}</td>}<td><button className={styles.link} onClick={()=>onCost(f?[f]:[],'营销费用')}>{f?.fees==null?'待核清':money(f.fees,s.currency)}</button></td><td>{percent(f?.rate)}</td><td>{f?.roi==null?'—':f.roi.toFixed(2)}</td><td>{percent(s.exceptionRate)}</td></>:[s.gross,s.cancelled,s.refund,s.net].map((n,i)=><td key={i} className={i===3?styles.emphasis:''}>{money(n,s.currency)}</td>)}<td className="actions-column"><Link className="btn btn-outline" href={orderLink(s.shop)}>查看明细</Link></td></tr>;})}</tbody></table></div></Panel><MetricHelp/>
 </>;
}
