'use client';
import Link from 'next/link';
import {Metric,Panel,ViewSwitch,Composition,MetricHelp,money,percent} from './prototype-ui';
import {TrendChart} from './trend-chart';
import styles from './cockpit.module.css';
export type FinanceRow={shop:string;currency:string;from?:string;to?:string;netSales:number|null;adSpend:number|null;bonusUsed:number|null;cash:number|null;meta:number|null;fees:number|null;commission:number|null;rate:number|null;roi:number|null;source?:string|null;missing?:string[];commissionBasis?:string;costCollectedAt?:string|null;bonusGranted?:number|null;giftIssue?:string|null;giftBasis?:string|null;giftCollectedAt?:string|null};
export function ReportViews({page,data,finance,view,setView,orderLink,onCost,pendingAlerts=0}:{page:'overview'|'sales';data:any;finance:FinanceRow[];view:string;setView:(v:string)=>void;orderLink:(shop?:string,status?:string)=>string;onCost:(rows:FinanceRow[],title:string)=>void;pendingAlerts?:number}){
 const single=data.groups.length===1?data.groups[0]:null,currency=single?.currency||'PHP';
 const amount=(key:string)=>single?money(single[key],currency):'按店铺查看';
 const sum=(key:keyof FinanceRow)=>!single||!finance.length||finance.some(r=>r.currency!==currency||r[key]==null)?null:finance.reduce((n,r)=>n+Number(r[key]),0);
 const fees=sum('fees'),net=single?.net,ratio=fees!==null&&fees>0&&net>0?fees/net:null,roi=fees!==null&&fees>0&&net>0?net/fees:null;
 const fm=(key:keyof FinanceRow)=>single?money(sum(key),currency):'按店铺查看';
 const metric=(title:string,key:string,hint:string,status?:string,main=false)=><Metric key={title} title={title} value={amount(key)} hint={hint} href={orderLink(undefined,status)} main={main}/>;
 const sales=page==='overview'?[
  metric('实际销售额','net','已扣取消和退款',undefined,true),metric('原始销售额','gross','包含取消订单'),metric('取消金额','cancelled','订单取消影响','已取消'),metric('退款金额','refund','已确认退款影响','退款'),
  <Metric key="有效订单" title="已完成有效订单" value={data.orderCounts?.valid==null?'—':`${data.orderCounts.valid} 单`} hint="本期下单、已完成且未退款" href={orderLink(undefined,'有效订单')}/>,
  <Metric key="异常" title="取消退款退货比例" value={percent(data.rates?.exceptionRate)} hint="按订单去重" href={orderLink(undefined,'异常')}/>,
 ]:[metric('实际销售额','net','原始销售额减取消和退款',undefined,true),metric('原始销售额','gross','点击查看订单'),metric('取消金额','cancelled','点击查看订单','已取消'),metric('退款金额','refund','点击查看订单','退款')];
 const missingSources=[...new Set(finance.flatMap(r=>[...(r.cash==null?['赠金实际使用明细']:[]),...(r.meta==null?['Meta账单']:[])]))];
 const expense=[['营销费用',sum('fees')==null?'待核清':fm('fees'),'现金广告费＋Meta，不含达人佣金'],['营销费用率',percent(ratio),'广告投入占实际销售额'],['经营回报（ROI）',roi==null?'—':roi.toFixed(2),'每 1 元广告费带来销售额'],['站内广告总消耗',fm('adSpend'),'平台广告报表，含赠金消耗'],['站外 Meta',sum('meta')==null?'待核清':fm('meta'),sum('meta')==null?'账单尚未同步':'卖家后台表现报表'],['达人佣金',fm('commission'),'订单结算费用，独立列示']] as const;
 return <>
 {page==='overview'&&pendingAlerts>0&&<div className={styles.alertStrip}><div><strong>{pendingAlerts} 条预警待处理</strong><span>先查看异常广告，避免持续花费。</span></div><Link className="btn" href="/cockpit/alerts">去处理</Link></div>}
 {!single&&<p className={styles.note}>不同币种不直接合计，可选择币种或查看分店金额。</p>}
 <ViewSwitch view={view} onChange={setView}/>
 {view==='cards'?<>
  {page==='overview'&&<h2 className={styles.sectionTitle}>销售表现</h2>}<div className={page==='overview'?styles.metricsSix:styles.metrics}>{sales}</div>
  {page==='overview'&&<><h2 className={styles.sectionTitle}>营销投入</h2><div className={styles.metricsSix}>{expense.map(([title,value,hint],i)=><Metric key={title} title={title} value={value} hint={hint} main={i===0} onClick={()=>onCost(finance,title)}/>)}</div>{finance.some(r=>r.cash==null||r.meta==null)&&<p className={styles.inlineNote}>尚缺：{missingSources.join('、')}。已取得的费用分别展示，现金营销费用及经营回报待完整核对后计算。</p>}</>}
 </>:page==='overview'?<div className={styles.charts}>
  <Panel title="销售走势">{data.daily?.map((g:any)=><TrendChart key={g.currency} points={g.points.map((p:any)=>({date:p.date,value:p.net,secondary:p.gross}))} label={`实际销售额（${g.currency}）`} secondaryLabel="原始销售额" format={n=>money(n,g.currency)} href={day=>{const q=new URLSearchParams(orderLink().split('?')[1]);q.set('from',day);q.set('to',day);return '/cockpit/orders?'+q;}}/>)}</Panel>
  <Panel title="广告消耗与费用"><Composition items={[["广告总消耗",sum('adSpend')],["现金广告费",sum('cash')],["站外 Meta",sum('meta')]]} currency={currency}/></Panel>
 </div>:<Panel title="销售额构成">{data.groups.map((g:any)=><div key={g.currency}><h3>{g.currency}</h3><Composition items={[["原始销售额",g.gross],["取消金额",g.cancelled],["退款金额",g.refund],["实际销售额",g.net]]} currency={g.currency}/></div>)}</Panel>}
 <Panel title={page==='overview'?'店铺经营对比':'店铺销售明细'}><div className="table-scroll"><table className={styles.table}><thead><tr>{(page==='overview'?['店铺 / 站点币种','原始销售额','取消金额','退款金额','实际销售额','广告总消耗','实际使用赠金','现金广告费','站外 Meta','达人佣金','营销费用','营销费用率','经营回报','取消退款退货比例','操作']:['店铺','原始销售额','取消金额','退款金额','实际销售额','操作']).map(h=><th key={h} className={h==='操作'?'actions-column':''}>{h}</th>)}</tr></thead><tbody>{data.shops.map((s:any)=>{const f=finance.find(r=>r.shop===s.shop&&r.currency===s.currency);return <tr key={s.shop}><td><Link href={page==='overview'?`/cockpit/sales?${new URLSearchParams(orderLink(s.shop).split('?')[1])}`:orderLink(s.shop)} className={styles.link}>{s.shop}</Link><small>{s.market} · {s.currency}</small></td>{page==='overview'?<>{[s.gross,s.cancelled,s.refund].map((v,i)=><td key={i}>{money(v,s.currency)}</td>)}<td className={styles.emphasis}>{money(s.net,s.currency)}</td><td>{money(f?.adSpend,s.currency)}</td>{(['bonusUsed','cash','meta'] as const).map(key=><td key={key}><button className={styles.link} onClick={()=>onCost(f?[f]:[],'费用拆分')}>{f?.[key]==null?'待核清':money(f[key],s.currency)}</button></td>)}<td>{money(f?.commission,s.currency)}</td><td><button className={styles.link} onClick={()=>onCost(f?[f]:[],'营销费用')}>{f?.fees==null?'待核清':money(f.fees,s.currency)}</button></td><td>{percent(f?.rate)}</td><td>{f?.roi==null?'—':f.roi.toFixed(2)}</td><td>{percent(s.exceptionRate)}</td></>:[s.gross,s.cancelled,s.refund,s.net].map((n,i)=><td key={i} className={i===3?styles.emphasis:''}>{money(n,s.currency)}</td>)}<td className="actions-column"><Link className="btn btn-outline" href={orderLink(s.shop)}>查看明细</Link></td></tr>;})}</tbody></table></div></Panel><MetricHelp/>
 </>;
}
