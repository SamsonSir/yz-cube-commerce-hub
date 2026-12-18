'use client';
import {Fragment,useEffect,useState} from 'react';
import {ShopGroupFilter} from '../shop-group-filter';
import Link from 'next/link';
import {api} from '@/lib/api';
import {PeriodField} from '../period-field';
import {useReportOrigin} from '../detail-return';
import {Shell} from '@/components/shell';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import {useWorkspaceFilters} from '../workspace-filters';
import {ErrorToast} from '../error-toast';
import {useMarketingFinance} from '../use-marketing-finance';
import {marketingFields,marketingCoverage,type MarketingField} from '../marketing-totals';
import {money,percent,Panel} from '../prototype-ui';
import {cockpitMarkets} from '../markets';
import type {FinanceRow} from '../sales-views';
import styles from '../cockpit.module.css';
import evidence from './evidence.module.css';

const labels={...marketingFields,netSales:'实际销售额',rate:'营销费用率',roi:'经营回报（ROI）'};
type Field=keyof typeof labels;
const breakdown:Record<string,Field[]>={
  bonusUsed:['adSpend','bonusUsed','cash'],cash:['adSpend','bonusUsed','cash'],adSpend:['adSpend','bonusUsed','cash'],fees:['adSpend','bonusUsed','cash','meta','fees'],
  rate:['fees','netSales','rate'],roi:['netSales','fees','roi'],meta:['meta'],commission:['commission'],
};
const formulas:Record<string,string>={cash:'现金广告费＝站内广告总消耗－实际使用赠金',fees:'营销费用＝现金广告费＋站外 Meta＋达人佣金',rate:'营销费用率＝营销费用 ÷ 实际销售额',roi:'经营回报＝实际销售额 ÷ 营销费用',adSpend:'现金广告费＝站内广告总消耗－实际使用赠金'};
function format(field:Field,value:number|null,currency:string){
  if(value==null)return field==='rate'||field==='roi'?'—':'待核对';
  return field==='rate'?percent(value):field==='roi'?value.toFixed(2):money(value,currency);
}
type PlanSpend={currency:string;planSpend:number|null;known:number;total:number;complete:boolean};
function PlanEvidence({row,query}:{row:FinanceRow;query:string}){
  const [result,setResult]=useState<PlanSpend|null>(),[retry,setRetry]=useState(0);
  useEffect(()=>{
    const abort=new AbortController(),params=new URLSearchParams(query);
    params.set('detail','plan-spend');params.set('shop',row.shop);params.set('currency',row.currency);
    setResult(undefined);
    void api<{rows:PlanSpend[]}>('/cockpit/finance?'+params,{signal:abort.signal})
      .then(data=>{if(!abort.signal.aborted)setResult(data.rows[0]??null);})
      .catch(()=>{if(!abort.signal.aborted)setResult(null);});
    return ()=>abort.abort();
  },[row.shop,row.currency,query,retry]);
  if(result===undefined)return <p role="status">正在汇总各广告计划的花费…</p>;
  if(!result)return <p>暂时读不到各广告计划的花费。<button className="btn btn-outline" onClick={()=>setRetry(n=>n+1)}>重试</button></p>;
  const subtotal=result.planSpend,delta=row.adSpend==null||subtotal==null?null:row.adSpend-subtotal;
  if(subtotal==null)return <p>这段时间没有可比较的广告计划金额。</p>;
  return <div className={evidence.comparison}>
    <div><span>全店站内广告花费（本页采用）</span><strong>{format('adSpend',row.adSpend,row.currency)}</strong></div>
    <div><span>各广告计划花费合计</span><strong>{money(subtotal,row.currency)}</strong></div>
    <div><span>{result.complete?'计划合计比全店花费':'已读到的计划比全店花费'}</span><strong>{delta==null?'待核对':delta===0?'一致':(delta>0?'少 ':'多 ')+money(Math.abs(delta),row.currency)}</strong></div>
    {!result.complete&&<small>已统计 {result.known} / {result.total} 条计划。</small>}
  </div>;
}
export default function MarketingDetail({metric}:{metric?:string}){
  const origin=useReportOrigin();
  const [expanded,setExpanded]=useState('');
  const user=useCockpitIdentity();
  const {filters,ready,update,choosePeriod}=useWorkspaceFilters('7');
  const {shop,shopGroup,market,currency,from,to,period}=filters;
  const query=ready&&from&&to?new URLSearchParams({shop,shopGroup,market,currency,from,to,...(!user?.local?{snapshot:'1'}:{})}).toString():'';
  const {finance,availableShops,financeLoading,financeError,refreshFinance}=useMarketingFinance(query,!user?.local,0);
  if(!user)return null;
  const fields:Field[]=user.sales?['adSpend','bonusUsed','cash','meta',...(user.commission?['fees','rate','roi'] as const:[]),'netSales']:[];
  if(user.commission)fields.push('commission');
  const focus=metric&&Object.hasOwn(breakdown,metric)&&fields.includes(metric as Field)?metric:'';
  const columns=focus?breakdown[focus]:fields;
  const rows=finance.filter(r=>!shop||r.shop===shop);
  const groups=marketingCoverage([],rows,user.commission);
  const agg=(field:Field,items:FinanceRow[],group:typeof groups[number])=>{
    if(field==='rate'||field==='roi'||field==='netSales'){
      const sales=items.every(r=>r.netSales!=null)?items.reduce((a,r)=>a+r.netSales!,0):null;
      const fees=group.total('fees');
      if(field==='netSales')return format(field,sales,group.currency);
      if(financeError||fees.known!==fees.shops||fees.amount==null||sales==null)return '待核对';
      return format(field,field==='rate'?(sales>0?fees.amount/sales:null):(fees.amount>0&&sales>=0?sales/fees.amount:null),group.currency);
    }
    const total=group.total(field as MarketingField);
    return format(field,total.known===total.shops&&!financeError?total.amount:null,group.currency);
  };
  return <Shell cockpit active="marketing" email={user.email} pageHeader={<section className={styles.pageHeader}><div className={styles.title}><h1>营销费用</h1>{origin&&<Link className={styles.returnLink} href={origin.href}><span aria-hidden="true">←</span>返回{origin.title}</Link>}</div>
    <div className={`${styles.queryBar} ${styles.compactQueries}`}>
      <label>站点<select aria-label="站点" value={market} onChange={e=>update({market:e.target.value,shop:''})}><option value="">全部站点</option>{cockpitMarkets.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <ShopGroupFilter value={shopGroup} onChange={id=>update({shopGroup:id,shop:''})}/><label>店铺<select aria-label="店铺" value={shop} onChange={e=>update({shop:e.target.value})}><option value="">全部店铺</option>{[...new Set([...availableShops,...(shop?[shop]:[])])].map(name=><option key={name}>{name}</option>)}</select></label>
      <PeriodField filters={filters} choosePeriod={choosePeriod} />
      {period==='custom'&&<><label>开始日期<input type="date" value={from} max={to} onChange={e=>update({from:e.target.value})}/></label><label>结束日期<input type="date" value={to} min={from} onChange={e=>update({to:e.target.value})}/></label></>}
      <label>币种<select aria-label="币种" value={currency} onChange={e=>update({currency:e.target.value,shop:''})}><option value="">全部币种</option>{['PHP','MYR','SGD','THB','VND','IDR','TWD','BRL'].map(c=><option key={c}>{c}</option>)}</select></label>
      <div className={styles.actions}>
        <button className="btn btn-outline" onClick={()=>{setExpanded('');update({market:'',shopGroup:'',shop:'',currency:''});choosePeriod('7');}}>重置</button>
        <button className="btn" disabled={financeLoading} aria-busy={financeLoading} onClick={refreshFinance}>刷新</button>
      </div>
    </div></section>}>
    <ErrorToast message={financeError}/>
    {user.sales&&!user.local&&rows.length>0&&<>
      {rows.map(r=>{
        const state=r.sync?.state;
        const problem=({offline:'服务器上的紫鸟店铺窗口已断开',login:'请在服务器紫鸟窗口完成虾皮卖家验证',failed:'最近一次采集失败',partial:'最近一次采集只取得部分费用',stale:'超过 30 分钟未更新采集状态'} as Record<string,string>)[state||''];
        if(!problem)return null;
        return <p role="status" className={styles.inlineNote} key={r.shop+r.currency}>{r.shop} · {problem}（{new Date(r.sync!.at).toLocaleString('zh-CN')}） {user.role==='admin'&&state==='offline'?<a className={styles.link} href="/cockpit/shops/ziniao-login">查看自动恢复设置</a>:null}</p>;
      })}
    </>}
    <Panel title={focus?labels[focus as Field]+'明细':'店铺费用总览'} actions={focus&&<Link className="btn btn-outline" href={'/cockpit/marketing?'+new URLSearchParams(filters)}>查看全部费用</Link>}>
      {formulas[focus]&&<p>{formulas[focus]}</p>}
      {groups.map(g=>{const items=rows.filter(r=>r.currency===g.currency);return <div key={g.currency} className="table-scroll"><table className={styles.table}>{groups.length>1&&<caption>{g.currency}</caption>}
        <thead><tr><th>店铺</th>{columns.map(f=><th key={f}>{labels[f]}</th>)}<th className="actions-column">核对</th></tr></thead>
        <tbody>{items.map(r=>{
          const key=JSON.stringify([query,focus,r.shop,r.currency]),open=expanded===key;
          return <Fragment key={key}><tr><th>{r.shop}{(r.adReportRefreshing||r.adReportError)&&<small role="status" title={r.adReportError||undefined}>{r.adReportError?'全店广告花费更新失败':'全店广告花费更新中'}{r.adReportAt&&' · 显示 '+new Date(r.adReportAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})+' 数据'}</small>}</th>{columns.map(f=><td key={f}>{f==='adSpend'?<button type="button" className={styles.sortButton} aria-label={r.shop+'站内广告总消耗 '+format(f,r[f],r.currency)} aria-expanded={open} onClick={()=>setExpanded(open?'':key)}>{format(f,r[f],r.currency)}</button>:format(f,r[f],r.currency)}</td>)}<td className="actions-column"><button type="button" className="btn btn-outline" aria-expanded={open} aria-label={r.shop+'费用来源'} onClick={()=>setExpanded(open?'':key)}>{open?'收起':'查看来源'}</button></td></tr>
            {open&&<tr><td colSpan={columns.length+2}>
      {user.sales&&!user.local&&<div className={evidence.sources}><dl>
        <dt>全店广告归因订单</dt><dd>{r.adOrders==null?'待核对':r.adOrders+' 单'}</dd>
        <dt>广告归因销售额</dt><dd>{r.adGmv==null?'待核对':money(r.adGmv,r.currency)}</dd>
        <dt>广告 ROI</dt><dd>{r.adRoas?.toFixed(2)??'—'}<small>全店广告归因销售额 ÷ 站内广告总消耗，含期间内已停投的计划。</small></dd>
        {r.sync&&<><dt>今日费用采集</dt><dd>{r.sync.state==='saved'?'已写入，金额以所选期间核对结果为准':'尚未确认完整写入'} · {new Date(r.sync.at).toLocaleString('zh-CN')}{r.sync.firstMissing&&<small>最早待补核日期 {r.sync.firstMissing}，恢复连接后自动分批核对。</small>}</dd></>}
        {r.market&&r.market!=='PH'&&<><dt>站外与赠金</dt><dd>该站点暂未接入自动补采</dd></>}
      </dl></div>}
      {user.sales&&!user.local&&(!focus||['adSpend','fees','cash','bonusUsed','rate','roi'].includes(focus))&&<PlanEvidence row={r} query={query}/>}
      {user.sales&&r.bonusUsed==null&&r.cash==null&&<p>实际抵扣的赠金尚未核实，现金广告费和营销费用暂不能计算。</p>}
      {user.sales&&r.meta==null&&<p>同期 Meta 费用尚未取得，营销费用暂不能合计。</p>}
      <div className={evidence.sources}>
        <dl>
          {user.sales&&(!focus||['meta','fees','rate','roi'].includes(focus))&&<><dt>站外 Meta</dt><dd>Shopee 卖家后台的 Meta 广告报表{r.costCollectedAt&&<small>更新于 {new Date(r.costCollectedAt).toLocaleString('zh-CN')}</small>}</dd></>}
          {user.sales&&(!focus||['adSpend','bonusUsed','cash','fees','rate','roi'].includes(focus))&&<><dt>站内广告</dt><dd>Shopee 按天统计的全店广告花费{(r.giftBasis||r.giftIssue)&&<small>{r.giftBasis||r.giftIssue}</small>}</dd></>}
          {user.commission&&(!focus||focus==='commission')&&<><dt>达人佣金</dt><dd>{r.commissionBasis==='订单结算'||!r.commissionBasis?'来自订单结算记录':r.commissionBasis}</dd></>}
        </dl>
      </div>

            </td></tr>}</Fragment>;
        })}</tbody>
        {items.length>1&&<tfoot><tr><th>合计</th>{columns.map(f=><td key={f}>{agg(f,items,g)}</td>)}<td/></tr></tfoot>}</table></div>;})}
      {!rows.length&&<p role="status">{financeLoading?'正在读取费用…':'所选范围暂无费用记录。'}</p>}
    </Panel>
  </Shell>;
}
