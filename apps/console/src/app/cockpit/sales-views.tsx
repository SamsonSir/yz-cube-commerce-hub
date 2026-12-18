'use client';
import {useSortedTable} from './sortable';
import type {Column} from './table-sort';
import type {Data} from './report-types';
import {MarketingOverview} from './marketing-overview';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import Link from 'next/link';
import {Metric,Panel,ViewSwitch,Composition,money,percent} from './prototype-ui';
import {TrendChart} from './trend-chart';
import styles from './cockpit.module.css';
export type FinanceRow={market?:string;adOrders?:number|null;adGmv?:number|null;adRoas?:number|null;sync?:{state:string;at:string;firstMissing?:string|null}|null;adReportAt?:string|null;adReportRefreshing?:boolean;adReportError?:string|null;shop:string;currency:string;from?:string;to?:string;netSales:number|null;adSpend:number|null;bonusUsed:number|null;cash:number|null;meta:number|null;fees:number|null;commission:number|null;rate:number|null;roi:number|null;source?:string|null;missing?:string[];commissionBasis?:string;costCollectedAt?:string|null;bonusGranted?:number|null;giftIssue?:string|null;giftBasis?:string|null;giftCollectedAt?:string|null};
type ShopRow=Data['shops'][number]&{finance?:FinanceRow};
export function ReportViews({page,data,finance,financeLoading,view,setView,orderLink}:{page:'overview'|'sales';data:any;finance:FinanceRow[];financeLoading:boolean;view:string;setView:(v:string)=>void;orderLink:(shop?:string,status?:string)=>string}){
 const showCommission=useCockpitIdentity()?.commission??false;
 const overview=page==='overview';
 const costsByShop=new Map(finance.map(f=>[JSON.stringify([f.shop,f.currency]),f]));
 const shops:ShopRow[]=data.shops.map((s:Data['shops'][number])=>({...s,finance:costsByShop.get(JSON.stringify([s.shop,s.currency]))}));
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
 const multiple=data.groups.length>1;
 const amount=(key:string)=>data.complete===false?'—':single?money(single[key],currency):multiple?'按店铺查看':(data.orderCounts?.total??data.orders.length)===0?'0.00':'—';
 const feeLink=(shop:string,currency:string,metric:string)=>{
  const query=new URLSearchParams(orderLink(shop).split('?')[1]);
  query.set('currency',currency);query.set('metric',metric);
  return '/cockpit/marketing?'+query;
 };
 const metric=(title:string,key:string,hint:string,status?:string,main=false)=><Metric key={title} title={title} value={amount(key)} hint={hint} formula={key==='net'?`实际销售额＝原始销售额（${amount("gross")}）－取消（${amount("cancelled")}）－退款（${amount("refund")}）。`:key==='gross'?`所选期间原始销售额 ${amount('gross')}，按下单日期汇总商品原额，含已取消订单，待付款计 0。`:key==='cancelled'?'按下单日期统计已取消订单的商品金额。':'退款计入原订单的下单日期，每笔退款只算一次。'} href={overview && ['net','gross'].includes(key) ? orderLink().replace('/cockpit/orders?','/cockpit/sales?')+'&metric='+key : orderLink(undefined,status)} main={main}/>;
 const sales=page==='overview'?[
  metric('实际销售额','net','已扣取消和退款',undefined,true),metric('原始销售额','gross','包含取消订单'),metric('取消金额','cancelled','已取消订单的商品金额','已取消'),metric('退款金额','refund','按原订单日期统计','退款'),
  <Metric key="总单" title="下单总数" value={data.complete===false||data.orderCounts?.total==null?'—':data.orderCounts.total+' 单'} hint="含待付款、取消和退款订单" formula="按下单时间统计全店订单，每笔只计一次。广告归因订单单独在广告监控查看。" href={orderLink()}/>,
  <Metric key="均价" title="有效订单客单价" value={data.complete===false||!data.validSales?.length?'—':data.validSales.map((r:NonNullable<Data['validSales']>[number])=><span key={r.currency} style={{display:'block'}}>{r.average==null?(multiple?r.currency+' —':'—'):money(r.average,r.currency)}</span>)} hint="仅计算已完成且未退款订单" formula={data.complete===false?'订单尚未取全':data.validSales?.map((r:NonNullable<Data['validSales']>[number])=>r.net==null?r.currency+' 结算或退款待核对':!r.count?r.currency+' 暂无有效订单':money(r.net,r.currency)+' ÷ '+r.count+' 单').join('；')||'有效订单销售额 ÷ 有效订单数'} href={orderLink(undefined,'有效订单')}/>,
  <Metric key="有效订单" title="已完成有效订单" value={data.complete===false||data.orderCounts?.valid==null?'—':`${data.orderCounts.valid} 单`} formula="按下单日期筛选，统计已完成且未发生退款的订单笔数。" hint="本期下单、已完成且未退款" href={orderLink(undefined,'有效订单')}/>,
  <Metric key="异常" title="取消退款退货比例" value={percent(data.rates?.exceptionRate)} formula={data.rates?.exceptionRate==null?'暂无可计算的已发货订单':`已确认发货后发生取消、退款或退货的订单共 ${data.rates.shippedExceptions} 笔 ÷ 本期 ${data.rates.shippedCount} 笔已核实发货订单。同一单只计一次。缺少发货记录的取消单暂未计入。`} hint="仅统计发货后，每单计一次" href={orderLink(undefined,'异常')}/>,
 ]:[metric('实际销售额','net','原始销售额减取消和退款',undefined,true),metric('原始销售额','gross','点击查看订单'),metric('取消金额','cancelled','点击查看订单','已取消'),metric('退款金额','refund','点击查看订单','退款')];
 return <>
 {multiple&&<p className={styles.note}>不同币种不直接合计，可选择币种或查看分店金额。</p>}
 <div className={styles.sectionHead}><h2 className={styles.sectionTitle}>{view==='cards'?'销售表现':'经营趋势'}</h2><ViewSwitch view={view} onChange={setView}/></div>
 {view==='cards'?<>
  <div className={styles.metrics}>{sales}</div>
  {page==='overview'&&<MarketingOverview shops={data.shops} groups={data.groups} finance={finance} loading={financeLoading} query={orderLink().split('?')[1]}/>}
 </>:page==='overview'?<div className={styles.charts}>
  <Panel title="销售走势">{data.daily?.map((g:any)=><TrendChart key={g.currency} points={g.points.map((p:any)=>({date:p.date,value:p.net,secondary:p.gross}))} label={`实际销售额（${g.currency}）`} secondaryLabel="原始销售额" format={n=>money(n,g.currency)} href={day=>{const q=new URLSearchParams(orderLink().split('?')[1]);q.set('currency',g.currency);q.set('period','custom');q.set('from',day);q.set('to',day);return '/cockpit/orders?'+q;}}/>)}</Panel>
  <MarketingOverview chart shops={data.shops} groups={data.groups} finance={finance} loading={financeLoading} query={orderLink().split('?')[1]}/>
 </div>:<Panel title="销售额构成">{data.groups.map((g:any)=><div key={g.currency}><h3>{g.currency}</h3><Composition items={[["原始销售额",g.gross],["取消金额",g.cancelled],["退款金额",g.refund],["实际销售额",g.net]]} currency={g.currency}/></div>)}</Panel>}
 <Panel title={page==='overview'?'店铺经营对比':'店铺销售明细'}><div className="table-scroll"><table className={styles.table}><thead><tr>{table.header}</tr></thead><tbody>{table.sorted.map(s=>{const f=s.finance;return <tr key={s.shop}><td><Link href={page==='overview'?`/cockpit/sales?${new URLSearchParams(orderLink(s.shop).split('?')[1])}`:orderLink(s.shop)} className={styles.link}>{s.shop}</Link><small>{s.market} · {s.currency}</small></td>{page==='overview'?<>{[s.gross,s.cancelled,s.refund].map((v,i)=><td key={i}>{money(v,s.currency)}</td>)}<td className={styles.emphasis}>{money(s.net,s.currency)}</td><td>{money(f?.adSpend,s.currency)}</td>{(['bonusUsed','cash','meta'] as const).map(key=><td key={key}><Link className={styles.link} href={feeLink(s.shop,s.currency,key)}>{f?.[key]==null?'待核对':money(f[key],s.currency)}</Link></td>)}{showCommission&&<td>{money(f?.commission,s.currency)}</td>}<td><Link className={styles.link} href={feeLink(s.shop,s.currency,'fees')}>{f?.fees==null?'待核对':money(f.fees,s.currency)}</Link></td><td>{percent(f?.rate)}</td><td>{f?.roi==null?'—':f.roi.toFixed(2)}</td><td>{percent(s.exceptionRate)}</td></>:[s.gross,s.cancelled,s.refund,s.net].map((n,i)=><td key={i} className={i===3?styles.emphasis:''}>{money(n,s.currency)}</td>)}<td className="actions-column"><Link className="btn btn-outline" href={orderLink(s.shop).replace('/cockpit/orders?','/cockpit/sales?')}>分析店铺</Link></td></tr>;})}</tbody></table></div></Panel>
 </>;
}
