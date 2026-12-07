"use client";
import {useEffect,useRef,useState} from 'react';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import Link from 'next/link';
import {useDetailReturn} from './detail-return';
import {useWorkspaceFilters,workspaceIdentityKey,periodRange,periods,interactionActive} from './workspace-filters';
import {downloadExcel} from '@/lib/cockpit-excel';
import {useSortedTable} from './sortable';
import {Pagination,useTablePagination} from './pagination';
import {TrendChart} from './trend-chart';
import {Shell} from '@/components/shell';
import {Button} from '@/components/ui/button';
import {Dialog} from '@/components/dialog';
import {api,errorMessage} from '@/lib/api';
import styles from './cockpit.module.css';
import {cockpitMarkets} from './markets';
import type {Data,Order} from './report-types';
import {MarketingOverview} from './marketing-overview';
import {useMarketingFinance} from './use-marketing-finance';
import {ReportViews,type FinanceRow} from './sales-views';
import {Metric,Panel,MetricHelp} from './prototype-ui';
import {ProductImage} from './product-image';
import {ShopeeOrderDetail} from './shopee-order-detail';
const titles={overview:'经营概览',sales:'销售分析',orders:'订单与退款'};
const money=(amount:number|null|undefined,currency:string)=>amount==null?'—':new Intl.NumberFormat('zh-CN',{style:'currency',currency}).format(amount/100);
const percent=(n:number|null)=>n===null?'—':`${(n*100).toFixed(2)}%`;
const netOf=(o:Order)=>o.historical?null:'net' in o?o.net??null:o.gross===null||o.cancelled===null||o.refund===null?null:o.gross-o.cancelled-o.refund;
export default function SalesWorkspace({page}:{page:keyof typeof titles}){
 const identity=useCockpitIdentity();
 const showCommission=identity?.commission??false;
 const {filters,ready,update,choosePeriod}=useWorkspaceFilters('month');
 const {market,shop,currency,period,from,to}=filters,range={from,to};
 const setShop=(shop:string)=>update({shop});
 const inFlight=useRef(false);
 const initialReplay=useRef(false);
 const [modeKnown,setModeKnown]=useState(false),[live,setLive]=useState(false),[email,setEmail]=useState('');
 const [sample,setSample]=useState(true),[status,setStatus]=useState(''),[search,setSearch]=useState(''),[view,setView]=useState('cards'),[data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0),[dataSource,setDataSource]=useState('history'),[selected,setSelected]=useState<Order|null>(null),[profile,setProfile]=useState(0),[costDialog,setCostDialog]=useState<{rows:FinanceRow[];title:string}|null>(null),[pendingAlerts,setPendingAlerts]=useState(0),[searchInput,setSearchInput]=useState('');
 const [orderOpen,setOrderOpen]=useState(false),[orderIssue,setOrderIssue]=useState('');
 const orderRequest=useRef(0),orderEntry=useRef(''),restoreOrder=useRef<(()=>void)|undefined>(undefined),opener=useRef<{button:HTMLElement;root:HTMLElement|null;key:string;action:string;top:number;left:number}|null>(null);
 function dismissOrder(){++orderRequest.current;setOrderOpen(false);setOrderIssue('');setSelected(null);}
 function closeOrder(){dismissOrder();if(orderEntry.current&&history.state?.cockpitOrder===orderEntry.current)history.back();}
 function restoreOrderFocus(){
  const saved=opener.current,root=document.getElementById('main-content');if(!saved||!root||saved.root!==root)return;
  const replacement=Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-order-key]')).find(b=>b.dataset.orderKey===saved.key&&b.dataset.action===saved.action);
  const target=saved.button.isConnected?saved.button:replacement;const table=target?.closest('.table-scroll');if(table)table.scrollLeft=saved.left;
  (target||root).focus({preventScroll:true});root.scrollTop=saved.top;
 }
 function openOrder(o:Order,button:HTMLButtonElement){
  button.focus({preventScroll:true});
  opener.current={button,root:document.getElementById('main-content'),key:button.dataset.orderKey!,action:button.dataset.action!,top:document.getElementById('main-content')?.scrollTop||0,left:button.closest('.table-scroll')?.scrollLeft||0};
  orderEntry.current=crypto.randomUUID();
  history.pushState({...history.state,cockpitOrder:orderEntry.current},'');
  restoreOrder.current=()=>{
  const id=++orderRequest.current;setSelected(live?null:o);setOrderIssue('');setOrderOpen(true);
  if(live)void api<Order>(`/cockpit/orders/${encodeURIComponent(o.id)}?${new URLSearchParams({shop:o.shop,...(o.connectionId?{connection:o.connectionId}:{})})}`).then(row=>{if(id===orderRequest.current)setSelected(row);}).catch(e=>{if(id===orderRequest.current)setOrderIssue(errorMessage(e));});
  };
  restoreOrder.current();
 }
 useEffect(()=>{const pop=()=>{if(history.state?.cockpitOrder===orderEntry.current && restoreOrder.current)restoreOrder.current();else dismissOrder();};window.addEventListener('popstate',pop);return()=>{++orderRequest.current;window.removeEventListener('popstate',pop);};},[]);
 const pagination=useTablePagination(data?.orders.length||0,JSON.stringify([range.from,range.to,market,shop,currency,status,search,sample,dataSource]));const {page:current,setPage:setCurrent}=pagination;
 const financeQuery=modeKnown&&ready&&page==='overview'?new URLSearchParams({...range,market,shop,currency,source:sample?dataSource:'empty',sample:String(sample)}).toString():'';
 const {finance,financeError,financeLoading,refreshFinance}=useMarketingFinance(financeQuery,live,profile);
 const generation=useRef(0),salesScope=useRef('');
 useEffect(()=>{void api<{cockpitLive?:boolean;cockpitOffline?:boolean}>('/health').then(h=>{if(!h.cockpitLive&&!h.cockpitOffline){setError('当前服务尚未启用驾驶舱数据接口');return;}setModeKnown(true);if(!h.cockpitLive)setEmail('本地开发');if(h.cockpitLive){setLive(true);void api<{email:string}>('/auth/me').then(m=>setEmail(m.email)).catch(()=>window.location.replace('/login'));}}).catch(e=>setError(errorMessage(e)));},[]);
 useEffect(()=>{setDataSource(sessionStorage.getItem('cockpit-source')||'history');const refresh=()=>{setProfile(n=>n+1);setRevision(n=>n+1);restoreOrder.current=undefined;dismissOrder();};window.addEventListener('cockpit-profile',refresh);return()=>window.removeEventListener('cockpit-profile',refresh);},[]);
 useEffect(()=>{
  const params=new URLSearchParams(location.search);
  initialReplay.current=!params.has('from')&&!params.has('period')&&!sessionStorage.getItem(workspaceIdentityKey(identity));
  setSample(params.get('sample')!=='false');
  setStatus(params.get('status')||'');setSearch(params.get('search')||'');setSearchInput(params.get('search')||'');
 },[]);
 useEffect(()=>{
  if(!ready||!modeKnown||live||!initialReplay.current||dataSource!=='history')return;
  initialReplay.current=false;
  let active=true;void api<{from:string;to:string}>('/cockpit/replay').then(m=>{if(active&&m.from&&m.to)update({period:'custom',from:m.from,to:m.to});}).catch(()=>{});
  return()=>{active=false;};
 },[ready,modeKnown,live,dataSource,update]);
 useEffect(()=>{
  if(!ready||!modeKnown)return;
  const id=++generation.current,abort=new AbortController();
  const query=new URLSearchParams({...range,market,shop,currency,status,search,sample:String(sample),source:sample?dataSource:'empty'});
  const scope=JSON.stringify([query.toString(),profile]);
  if(salesScope.current!==scope){salesScope.current=scope;setData(null);restoreOrder.current=undefined;dismissOrder();setCostDialog(null);}
  inFlight.current=true;setLoading(true);setError('');
  void api<Data>('/cockpit/sales?'+query,{signal:abort.signal}).then(result=>{
   if(generation.current===id)setData(result);
  }).catch(e=>{if(generation.current===id){if(e.status===401||e.status===403)setData(null);setError(errorMessage(e));}})
  .finally(()=>{if(generation.current===id){inFlight.current=false;setLoading(false);}});
  return()=>{generation.current++;abort.abort();};
 },[ready,modeKnown,from,to,market,shop,currency,status,search,sample,dataSource,profile,revision]);
 useEffect(()=>setCurrent(1),[range.from,range.to,market,shop,currency,status,search,sample]);
 useEffect(()=>{if(!live||!data?.syncing)return;const timer=setInterval(()=>{if(!inFlight.current&&!interactionActive())setRevision(n=>n+1);},3000);return()=>clearInterval(timer);},[live,data?.syncing]);
 function exportRows(){
  if(!data?.orders.length)return;
  let rows:(string|number)[][];
  const value=(v:number|null|undefined)=>v==null?'':v/100;
  if(page==='orders')rows=[['订单编号','店铺','站点','币种','下单日期','状态','原始销售额','取消金额','退款金额','实际销售额'],...data.orders.map(o=>[o.id,o.shop,o.market,o.currency,o.date,o.status,value(o.gross),value(o.cancelled),value(o.refund),value(netOf(o))])];
  else if(page==='sales')rows=[['店铺','站点','币种','原始销售额','取消金额','退款金额','实际销售额'],...data.shops.map(s=>[s.shop,s.market,s.currency,value(s.gross),value(s.cancelled),value(s.refund),value(s.net)])];
  else rows=[['店铺','站点','币种','原始销售额','取消金额','退款金额','实际销售额','广告总消耗','实际使用赠金','现金广告费','站外 Meta',...(showCommission?['达人佣金']:[]),'营销费用','营销费用率','经营回报','取消退款退货比例'],...data.shops.map(s=>{const f=finance.find(r=>r.shop===s.shop&&r.currency===s.currency);return [s.shop,s.market,s.currency,value(s.gross),value(s.cancelled),value(s.refund),value(s.net),value(f?.adSpend),value(f?.bonusUsed),value(f?.cash),value(f?.meta),...(showCommission?[value(f?.commission)]:[]),value(f?.fees),f?.rate==null?'':percent(f.rate),f?.roi??'',s.exceptionRate==null?'':percent(s.exceptionRate)];})];
  downloadExcel(rows,`${!live&&sample?'历史回放-':''}${titles[page]}-${range.from}-${range.to}.xlsx`);
 }
 function resetFilters(){update({market:'',shop:'',currency:''});setStatus('');setSearch('');setSearchInput('');choosePeriod('month');if(!live&&dataSource==='history')void api<{from:string;to:string}>('/cockpit/replay').then(m=>{if(m.from&&m.to){update({from:m.from,to:m.to,period:'custom'});}});}
 useEffect(()=>{if(!live)return;const timer=setInterval(()=>{if(!inFlight.current&&!interactionActive())setRevision(n=>n+1);},60000);return()=>clearInterval(timer);},[live]);
 useEffect(()=>{if(!ready||!modeKnown||page!=='overview')return;let active=true;void api<{alerts:{handled:unknown;currency:string;date:string}[]}>('/cockpit/workbench?'+new URLSearchParams({market,shop,source:dataSource})).then(d=>{if(active)setPendingAlerts(d.alerts.filter(a=>!a.handled&&(!currency||a.currency===currency)&&a.date>=from&&a.date<=to).length);}).catch(()=>{});return()=>{active=false;};},[ready,modeKnown,page,from,to,market,shop,currency,sample,dataSource,revision]);
 const orders=data?.orders||[];
 const orderTable=useSortedTable(orders,[
  {label:'商品'},{label:'订单 / 下单时间',value:o=>o.createdAt??Date.parse(o.date)/1000},{label:'店铺'},{label:'状态'},
  {label:'原始金额',value:o=>o.gross},{label:'取消金额',value:o=>o.cancelled},{label:'退款金额',value:o=>o.refund},
  {label:'实际销售额',value:netOf},{label:'操作'}
 ],{parameter:'sortOrders',resetPage:()=>setCurrent(1)});
 const productTable=useSortedTable(data?.products||[],[
  {label:'商品 / 编号'},{label:'店铺'},{label:'订单数',value:p=>p.count},{label:'退款订单',value:p=>p.refundCount},
  {label:'退款率',value:p=>p.rate},{label:'前段',value:p=>p.before},{label:'后段',value:p=>p.after},{label:'变化（百分点）',value:p=>p.change},{label:'操作'}
 ],{parameter:'sortRefunds',initial:'变化（百分点）'});
 const detailReturn=useDetailReturn(page==='overview'?'/cockpit':'/cockpit/'+page,{page:current,pageSize:pagination.pageSize,search,status,view},modeKnown&&!loading&&!!data,s=>{setSearch(s.search);setSearchInput(s.search);setStatus(s.status);setView(s.view||'cards');},pagination);
 const orderLink=(name?:string,filter?:string)=>`/cockpit/orders?${new URLSearchParams({...detailReturn.params('orders'),...(live?{}:{sample:String(sample)}),...filters,shop:name||shop,...(filter?{status:filter}:{})})}`;
 if(!modeKnown||!ready)return <Shell cockpit email="" active={page}><section className={`card ${styles.panel}`}><h1>{titles[page]}</h1><p role="status">{error||"正在连接驾驶舱…"}</p></section></Shell>;
 return <Shell cockpit email={email} active={page} pageHeader={<section className={styles.pageHeader}><div className={styles.title}><div><h1>{titles[page]}</h1><p className="muted">{{overview:'查看销售、广告投入与待处理异常。',sales:'查看销售变化，定位取消和退款的影响。',orders:'按订单核对销售、退款和平台扣费。'}[page]}</p></div></div>
 {detailReturn.origin&&<Link className="btn btn-outline" replace href={detailReturn.backHref} onClick={detailReturn.goBack}>返回{detailReturn.origin.title}</Link>}
 <div className={styles.queryBar}><label>站点<select aria-label="站点" value={market} onChange={e=>{update({market:e.target.value,shop:''});}}><option value="">全部站点</option>{cockpitMarkets.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label><label>店铺<select aria-label="店铺" value={shop} onChange={e=>setShop(e.target.value)}><option value="">全部店铺</option>{[...new Set([...(data?.availableShops||[]),...(shop?[shop]:[])])].map(s=><option key={s}>{s}</option>)}</select></label><label>时间<select aria-label="时间范围" value={period} onChange={e=>choosePeriod(e.target.value)}>{periods.map(([value,label])=><option key={value} value={value}>{value==='month'?label+'（'+periodRange(value).from+' 至 '+periodRange(value).to+'）':label}</option>)}</select></label>{period==='custom'&&<><label>开始<input type="date" aria-label="开始日期" value={range.from} max={range.to} onChange={e=>update({from:e.target.value})}/></label><label>结束<input type="date" aria-label="结束日期" value={range.to} min={range.from} onChange={e=>update({to:e.target.value})}/></label></>}<label>币种<select aria-label="币种" value={currency} onChange={e=>update({currency:e.target.value})}><option value="">全部币种</option>{[...new Set([...(data?.currencies||data?.groups.map(g=>g.currency)||[]),...(currency?[currency]:[])])].map(c=><option key={c}>{c}</option>)}</select></label><div className={styles.actions}><Button variant="outline" onClick={resetFilters}>重置</Button><Button variant="outline" disabled={!orders.length||loading||data?.complete===false} onClick={exportRows}>导出 Excel</Button><Button disabled={loading} variant="outline" onClick={()=>{setRevision(n=>n+1);refreshFinance();}}>刷新</Button></div></div></section>} headerContext={!live?<label>数据<select aria-label="数据来源" value={dataSource} onChange={e=>{setDataSource(e.target.value);sessionStorage.setItem('cockpit-source',e.target.value);setSample(true);setShop('');}}><option value="history">历史回放</option><option value="sample">操作示例</option></select></label>:null}>

 {live&&data?.syncing&&<div className="message" role="status">{data.syncProgress?.map(p=><p key={p.shop}>{p.shop}：{p.phase}{p.total?` ${p.loaded} / ${p.total} 单`:"…"}</p>)}{orders.length>0&&<p>当前先显示已同步的数据，全部完成后自动更新。</p>}</div>}{error&&<div className="message error" role="alert">{error}</div>}{live&&data?.issues?.map((i,n)=><div key={n} className="message error" role="alert">{i.shop}：{i.message}</div>)}{live&&data?.financePending&&<p className="muted">{data.issues?.length?"真实订单读取尚未完成，请先处理接口读取问题。":orders.length?"当前列表来自真实订单。销售与退款扣除销售额尚需结算核对；查看明细可读取结算详情。":"当前查询尚无订单记录，未计算销售与退款扣除销售额。"}</p>}
 {live&&data?.collectedAt&&<p className="muted">更新于 {new Date(data.collectedAt).toLocaleString('zh-CN',{hour12:false})} · 待付款不计销售额；退款计入原订单日期，未完成订单金额可能变化。</p>}{loading&&!data&&<p role="status">正在加载…</p>}
 {!loading&&!error&&!data?.syncing&&!orders.length&&<section className={`card ${styles.empty}`}><h2>{data?.restricted?'当前成员没有销售数据查看权限':live&&data?.issues?.length?'订单读取未完成':live?'所选期间没有订单':sample?'没有符合条件的订单':'暂无经营数据'}</h2><p className="muted">{live&&data?.issues?.length?'请先处理上方接口读取问题，然后刷新。':live?'可调整店铺、时间或订单状态。':sample?'请调整店铺、时间或状态。':'本地历史文件未加载；恢复历史时间范围或检查文件是否存在。'}</p>{sample?<Button variant="outline" onClick={resetFilters}>重置筛选</Button>:<Button onClick={()=>setSample(true)}>加载历史数据</Button>}</section>}
 {page==='overview'&&!data&&finance.length>0&&<MarketingOverview shops={[]} groups={[]} finance={finance} loading={financeLoading} onCost={(rows,title)=>setCostDialog({rows,title})}/>}
 {page==='overview'&&financeError&&<p className="message error" role="alert">费用读取未完成：{financeError}</p>}
 {page!=='orders'&&data&&!data.restricted&&(orders.length>0||page==='overview')&&<ReportViews page={page} data={data} finance={finance} financeLoading={financeLoading} view={view} setView={setView} orderLink={orderLink} onCost={(rows,title)=>setCostDialog({rows,title})} pendingAlerts={pendingAlerts}/>}
 {page==='orders'&&data&&<><div className={styles.metrics}>{[['取消退款退货比例',data.rates.exceptionRate,'异常'],['取消率',data.rates.cancelRate,'已取消'],['退款率',data.rates.refundRate,'退款'],['退货率',data.rates.returnRate,'已退货']].map(([title,value,filter])=><Metric key={title as string} title={title as string} value={percent(typeof value==='number'?value:null)} hint="查看对应订单" onClick={()=>{setStatus(filter as string);setCurrent(1);}}/>)}</div><p className={styles.inlineNote}>共 {data.rates.count} 笔下单订单。取消、退款、退货可能重叠，总比例只计一次。</p><Panel><form className={styles.toolbar} onSubmit={e=>{e.preventDefault();setSearch(searchInput.trim());}}><label>订单状态<select aria-label="订单状态" value={status} onChange={e=>setStatus(e.target.value)}>{[['','全部'],['有效订单','已完成'],['已取消','已取消'],['退款','已退款'],['已退货','已退货'],['异常','取消 / 退款 / 退货'],['待付款','待付款'],['待发货','待发货'],['处理中','处理中'],['已发货','已发货'],['待收货','待收货'],['取消中','取消中']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><div className={styles.search}><input type="search" aria-label="搜索订单" placeholder="订单号、商品或店铺" value={searchInput} onChange={e=>setSearchInput(e.target.value)}/><Button type="submit" variant="outline">搜索</Button></div>{(status||search)&&<Button type="button" variant="outline" onClick={()=>{setStatus('');setSearch('');setSearchInput('');}}>重置</Button>}</form><div className="table-scroll"><table className={styles.table}><thead><tr>{orderTable.header}</tr></thead><tbody>{orderTable.sorted.slice(pagination.start,pagination.end).map(o=>{const key=(o.connectionId||o.shop)+':'+o.id;return <tr key={`${o.connectionId||o.shop}:${o.id}`}><td className={styles.orderProducts}>{o.items?.length?o.items.slice(0,2).map((item,i)=><div className={styles.productRow} key={`${item.itemId}:${item.modelId}:${i}`}><ProductImage src={item.image} name={item.name}/><div><span>{item.name}</span><small>{item.sku||'未提供 SKU'}{item.quantity!=null?` · ×${item.quantity}`:''}</small></div></div>):<span className="muted">暂无商品信息</span>}{(o.items?.length||0)>2&&<small>共 {o.items!.length} 款，详情查看全部</small>}</td><td><button className={styles.link} data-order-key={key} data-action="number" onClick={e=>openOrder(o,e.currentTarget)}>{o.id}</button><small>{o.createdAt?new Date(o.createdAt*1000).toLocaleString('zh-CN',{hour12:false}):o.date}</small></td><td>{o.shop}<small>{o.currency}</small></td><td><span className={'badge '+(o.status==='已完成'?'good':'')}>{o.status}</span>{o.returnCompleted&&<span className="badge">已退货</span>}</td>{[o.gross,o.cancelled,o.refund,netOf(o)].map((n,i)=><td key={i} className={i===3?styles.emphasis:styles.money}>{money(n,o.currency)}</td>)}<td className="actions-column"><button className="btn btn-outline" data-order-key={key} data-action="detail" onClick={e=>openOrder(o,e.currentTarget)}>订单详情</button></td></tr>;})}</tbody></table>{!orders.length&&<div className={styles.empty}>没有找到符合条件的订单</div>}</div><Pagination {...pagination} total={orders.length}/></Panel></>}
 {!!orders.length&&page==='orders'&&!!data?.products?.length&&<section className={`card ${styles.panel}`}><details><summary>商品退款率与变化</summary><p className="muted">按含该商品的订单去重，比较本次日期范围前后两段的退款率。前段截至 {data.comparison?.midpoint} 前一天；后段从该日开始。退款未能对应商品时不估算。</p><div className="table-scroll"><table className={styles.table}><thead><tr>{productTable.header}</tr></thead><tbody>{productTable.sorted.map(p=><tr key={p.shop+':'+p.id}><td className={styles.name}>{p.name}<small>{p.id}</small></td><td>{p.shop}</td><td>{p.count}</td><td>{p.refundCount??'—'}</td><td>{percent(p.rate)}</td><td>{percent(p.before)}</td><td>{percent(p.after)}</td><td>{p.change===null?'—':`${p.change>0?'+':''}${(p.change*100).toFixed(2)}`}</td><td className="actions-column"><a className={styles.link} href={orderLink(p.shop)+'&search='+encodeURIComponent(p.name)}>查看订单</a></td></tr>)}</tbody></table></div></details></section>}
 {page==='orders'&&<MetricHelp/>}
 {orderOpen&&<Dialog title="虾皮订单详情" onClose={closeOrder} restoreFocus={restoreOrderFocus}>{orderIssue?<p role="alert">{orderIssue}</p>:selected?<ShopeeOrderDetail order={selected}/>:<p role="status">正在读取订单详情…</p>}</Dialog>}
 {costDialog&&<Dialog title={costDialog.title} onClose={()=>setCostDialog(null)}>{!costDialog.rows.length?<p className="muted">尚未取得所选店铺和期间的费用记录。</p>:costDialog.rows.map(r=><section className={styles.orderCard} key={r.shop}><h3>{r.shop} · {r.currency}</h3><p className="muted">{r.from} 至 {r.to}</p>{r.costCollectedAt&&<p className={styles.inlineNote}>Meta 报表更新于 {new Date(r.costCollectedAt).toLocaleString('zh-CN',{hour12:false})}</p>}<dl className={styles.details}>{[['广告总消耗',r.adSpend],['期间赠金到账（非使用额）',r.bonusGranted??null],['实际使用赠金',r.bonusUsed],['站内现金花费',r.cash],['站外 Meta',r.meta],['营销费用',r.fees],...(showCommission?[['订单结算达人佣金',r.commission]]:[])].map(([k,v])=><div key={k as string} style={{display:'contents'}}><dt>{k}</dt><dd>{money(typeof v==='number'?v:null,r.currency)}</dd></div>)}</dl>{r.giftBasis&&<p className={styles.inlineNote}>赠金核对依据：{r.giftBasis}。仅确认所选期间总额，不代表逐日分摊。</p>}{r.giftIssue&&<p className={styles.inlineNote}>{r.giftIssue}</p>}{r.missing?.length?<p className={styles.inlineNote}>尚缺：{r.missing.join('、')}。已取得的金额保留，费用齐全后计算费用率与经营回报。</p>:null}<p className={styles.inlineNote}>现金花费＝广告总消耗－实际使用赠金；赠金到账不直接抵减费用。达人佣金独立列示。</p></section>)}</Dialog>}

 </Shell>;
}

