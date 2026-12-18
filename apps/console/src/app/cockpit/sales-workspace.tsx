"use client";
import {useEffect,useMemo,useRef,useState} from 'react';
import {ShopGroupFilter} from './shop-group-filter';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import Link from 'next/link';
import {createReportCache} from './report-cache';
import {PeriodField,rangeLabel} from './period-field';
import {useDetailReturn} from './detail-return';
import {useWorkspaceFilters,workspaceIdentityKey,interactionActive} from './workspace-filters';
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
import {filterRefundProducts} from './refund-filter';
import {ProductRefundReport,productRefundReasons} from './product-refund-report';
import {MarketingOverview} from './marketing-overview';
import {ErrorToast} from './error-toast';
import {useMarketingFinance} from './use-marketing-finance';
import {ShopAnalysis,useSalesComparison} from './shop-analysis';
import {ReportViews} from './sales-views';
import {Metric,Panel} from './prototype-ui';
import {ProductImage} from './product-image';
import {ShopeeOrderDetail} from './shopee-order-detail';
const titles={overview:'经营概览',sales:'店铺经营分析',orders:'订单与退款'};
const money=(amount:number|null|undefined,currency:string)=>amount==null?'—':new Intl.NumberFormat('zh-CN',{style:'currency',currency}).format(amount/100);
const percent=(n:number|null)=>n===null?'—':`${(n*100).toFixed(2)}%`;
const netOf=(o:Order)=>o.historical?null:'net' in o?o.net??null:o.gross===null||o.cancelled===null||o.refund===null?null:o.gross-o.cancelled-o.refund;
export default function SalesWorkspace({page}:{page:keyof typeof titles}){
 const identity=useCockpitIdentity();
 const showCommission=identity?.commission??false;
 const {filters,ready,scope:owner,update,choosePeriod}=useWorkspaceFilters('7');
 const {market,shop,shopGroup,currency,period,from,to}=filters,range={from,to};
 const setShop=(shop:string)=>update({shop});
 const inFlight=useRef(false);
 const initialReplay=useRef(false);
 const modeKnown=!!identity,live=!!identity&&!identity.local,email=identity?.email||'';
 const [sample,setSample]=useState(true),[status,setStatus]=useState(''),[search,setSearch]=useState(''),[view,setView]=useState('cards'),[response,setResponse]=useState<{scope:string;data:Data}|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0),[dataSource,setDataSource]=useState('history'),[selected,setSelected]=useState<Order|null>(null),[profile,setProfile]=useState(0),[searchInput,setSearchInput]=useState('');
 const reports=useMemo(()=>createReportCache<Data>(page==='orders'?3:24),[owner,profile,page]);
 const productView=page==='orders'&&view==='products';
 const query=new URLSearchParams({...range,market,shop,shopGroup,currency,status:productView?'':status,search:productView?'':search,sample:String(sample),source:sample?dataSource:'empty'});
 if(productView)query.set('view','products');
 if(page!=='orders')query.set('view',page==='overview'?'overview':'analysis');
 const reportQuery=query.toString();
 const scope=JSON.stringify([owner,reportQuery,profile]);
 const data=ready&&modeKnown?(response?.scope===scope?response.data:reports.read(reportQuery)?.value??null):null;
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
 function openOrder(o:Pick<Order,'id'|'connectionId'|'shop'>,button:HTMLButtonElement){
  button.focus({preventScroll:true});
  opener.current={button,root:document.getElementById('main-content'),key:button.dataset.orderKey!,action:button.dataset.action!,top:document.getElementById('main-content')?.scrollTop||0,left:button.closest('.table-scroll')?.scrollLeft||0};
  orderEntry.current=crypto.randomUUID();
  history.pushState({...history.state,cockpitOrder:orderEntry.current},'');
  restoreOrder.current=()=>{
  const id=++orderRequest.current;
  const preview=!live?data?.orders.find(row=>row.id===o.id&&row.shop===o.shop&&(!o.connectionId||row.connectionId===o.connectionId)):undefined;
  setSelected(preview??null);setOrderIssue(!live&&!preview?'当前回放没有这笔订单的详细记录。':'');setOrderOpen(true);
  if(live)void api<Order>(`/cockpit/orders/${encodeURIComponent(o.id)}?${new URLSearchParams({shop:o.shop,...(o.connectionId?{connection:o.connectionId}:{})})}`).then(row=>{if(id===orderRequest.current)setSelected(row);}).catch(e=>{if(id===orderRequest.current)setOrderIssue(errorMessage(e));});
  };
  restoreOrder.current();
 }
 useEffect(()=>{const pop=()=>{if(history.state?.cockpitOrder===orderEntry.current && restoreOrder.current)restoreOrder.current();else dismissOrder();};window.addEventListener('popstate',pop);return()=>{++orderRequest.current;window.removeEventListener('popstate',pop);};},[]);
 const pagination=useTablePagination(data?.orders.length||0,JSON.stringify([range.from,range.to,market,shopGroup,shop,currency,status,search,sample,dataSource]));const {setPage:setCurrent}=pagination;
 const [reasonQuery,setReasonQuery]=useState('');
 const filteredProducts=filterRefundProducts(data?.products||[],reasonQuery);
 const productPagination=useTablePagination(filteredProducts.length,JSON.stringify([reasonQuery,range.from,range.to,market,shopGroup,shop,currency,sample,dataSource]));
 const listPagination=productView?productPagination:pagination;
 const financeQuery=modeKnown&&ready&&page!=='orders'?new URLSearchParams({...range,market,shop,shopGroup,currency,source:sample?dataSource:'empty',sample:String(sample),...(live?{snapshot:'1'}:{})}).toString():'';
 const {finance,financeError,financeLoading,refreshFinance}=useMarketingFinance(financeQuery,live,profile);
 const [salesPoll,setSalesPoll]=useState(0);
 const comparison=useSalesComparison(page==='sales'&&identity?.sales?financeQuery:'',profile,revision);
 const optionsScope=JSON.stringify([owner,profile,market,sample,dataSource]);
 const filterOptions=useRef<{key:string;shops:string[];currencies:string[]}|undefined>(undefined);
 const options=filterOptions.current?.key===optionsScope?filterOptions.current:undefined;
 const backgroundRefresh=useRef(false);
 const generation=useRef(0),salesScope=useRef('');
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
  const changed=salesScope.current!==scope;
  const cached=changed?reports.read(reportQuery):undefined;
  const silent=!!cached||(backgroundRefresh.current&&!changed);
  backgroundRefresh.current=false;
  if(changed){
   salesScope.current=scope;restoreOrder.current=undefined;dismissOrder();
   setResponse(cached?{scope,data:cached.value}:null);
  }
  setError('');
  if(cached?.fresh){inFlight.current=false;setLoading(false);return;}
  inFlight.current=true;setLoading(!silent);
  void api<Data>('/cockpit/sales?'+reportQuery,{signal:abort.signal}).then(result=>{
   if(generation.current!==id)return;
   if(!result.restricted&&result.complete!==false&&!result.issues?.length)reports.save(reportQuery,result,!!result.syncing);
   else if(result.restricted)reports.clear();
   else reports.remove(reportQuery);
   filterOptions.current={key:optionsScope,shops:result.availableShops||[],currencies:result.currencies||result.groups.map(g=>g.currency)};
   setResponse({scope,data:result});
  }).catch(e=>{if(generation.current===id){if(e.status===401||e.status===403){filterOptions.current=undefined;reports.clear();setResponse(null);}setError(errorMessage(e));}})
  .finally(()=>{if(generation.current===id){inFlight.current=false;setLoading(false);}});
  return()=>{generation.current++;abort.abort();};
 },[ready,modeKnown,scope,reportQuery,reports,optionsScope,revision,salesPoll]);
 useEffect(()=>setCurrent(1),[range.from,range.to,market,shopGroup,shop,currency,status,search,sample]);
 useEffect(()=>{if(!live||!data?.syncing)return;const timer=setInterval(()=>{if(!inFlight.current&&!document.hidden){backgroundRefresh.current=true;setSalesPoll(n=>n+1);}},3000);return()=>clearInterval(timer);},[live,data?.syncing]);
 function exportRows(){
  if(!data||!(productView?filteredProducts.length:orderCount))return;
  let rows:(string|number)[][];
  const value=(v:number|null|undefined)=>v==null?'':v/100;
  if(productView)rows=[['商品名称','商品编号','店铺','下单数','已确认退款单数','待核单数','退款原因','本期退款率','上期退款率','变化（百分点）'],...productTable.sorted.map(p=>[p.name,p.id,p.shop,p.count,p.refundCount??'',p.pendingCount??'',productRefundReasons(p),p.rate==null?'':percent(p.rate),p.priorRate==null?'':percent(p.priorRate),p.change==null?'':Number((p.change*100).toFixed(2))])];
  else if(page==='orders')rows=[['订单编号','店铺','站点','币种','下单日期','状态','原始销售额（含取消，待付款计 0）','取消金额','退款金额','实际销售额'],...data.orders.map(o=>[o.id,o.shop,o.market,o.currency,o.date,o.status,value(o.gross),value(o.cancelled),value(o.refund),value(netOf(o))])];
  else if(page==='sales')rows=[['店铺','站点','币种','原始销售额（含取消，待付款计 0）','取消金额','退款金额','实际销售额'],...data.shops.map(s=>[s.shop,s.market,s.currency,value(s.gross),value(s.cancelled),value(s.refund),value(s.net)])];
  else rows=[['店铺','站点','币种','原始销售额（含取消，待付款计 0）','取消金额','退款金额','实际销售额','广告总消耗','实际使用赠金','现金广告费','站外 Meta',...(showCommission?['达人佣金']:[]),'营销费用','营销费用率','经营回报','取消退款退货比例'],...data.shops.map(s=>{const f=finance.find(r=>r.shop===s.shop&&r.currency===s.currency);return [s.shop,s.market,s.currency,value(s.gross),value(s.cancelled),value(s.refund),value(s.net),value(f?.adSpend),value(f?.bonusUsed),value(f?.cash),value(f?.meta),...(showCommission?[value(f?.commission)]:[]),value(f?.fees),f?.rate==null?'':percent(f.rate),f?.roi??'',s.exceptionRate==null?'':percent(s.exceptionRate)];})];
  downloadExcel(rows,`${!live&&sample?'历史回放-':''}${productView?'商品退款分析':titles[page]}-${range.from}-${range.to}.xlsx`);
 }
 function resetFilters(){setReasonQuery('');update({market:'',shop:'',shopGroup:'',currency:''});setStatus('');setSearch('');setSearchInput('');choosePeriod('7');if(!live&&dataSource==='history')void api<{from:string;to:string}>('/cockpit/replay').then(m=>{if(m.from&&m.to){update({from:m.from,to:m.to,period:'custom'});}});}
 useEffect(()=>{if(!live)return;const timer=setInterval(()=>{if(!inFlight.current&&!interactionActive()){backgroundRefresh.current=true;setRevision(n=>n+1);}},60000);return()=>clearInterval(timer);},[live]);
 const orders=data?.orders||[];
 const orderCount=page==='orders'?orders.length:data?.orderCounts?.total??orders.length;
 const orderTable=useSortedTable(orders,[
  {label:'商品'},{label:'订单 / 下单时间',value:o=>o.createdAt??Date.parse(o.date)/1000},{label:'店铺'},{label:'状态'},
  {label:'原始金额',value:o=>o.gross},{label:'取消金额',value:o=>o.cancelled},{label:'退款金额',value:o=>o.refund},
  {label:'实际销售额',value:netOf},{label:'操作'}
 ],{parameter:'sortOrders',resetPage:()=>setCurrent(1)});
 const productTable=useSortedTable(filteredProducts,[
  {label:'商品 / 编号'},{label:'店铺'},{label:'下单数',value:p=>p.count},
  {label:'已确认退款单数',value:p=>p.refundCount},{label:'退款原因'},{label:'本期退款率',value:p=>p.rate},{label:'上期退款率',value:p=>p.priorRate??null},{label:'变化（百分点）',value:p=>p.change??null}
 ],{parameter:'sortRefunds',initial:'变化（百分点）',resetPage:()=>productPagination.setPage(1)});
 const detailReturn=useDetailReturn(page==='overview'?'/cockpit':'/cockpit/'+page,{page:listPagination.page,pageSize:listPagination.pageSize,search,status,view},modeKnown&&!loading&&!!data,s=>{setSearch(s.search);setSearchInput(s.search);setStatus(s.status);setView(s.view||'cards');},listPagination);
 const orderLink=(name?:string,filter?:string)=>`/cockpit/orders?${new URLSearchParams({...detailReturn.params('orders'),...(live?{}:{sample:String(sample)}),...filters,shop:name||shop,...(filter?{status:filter}:{})})}`;
 if(!modeKnown||!ready)return <Shell cockpit email="" active={page}><section className={`card ${styles.panel}`}><h1>{titles[page]}</h1><p role="status">{error||"正在连接驾驶舱…"}</p></section></Shell>;
 return <Shell cockpit email={email} active={page} pageHeader={<section className={styles.pageHeader}><div className={styles.title}><div><h1>{titles[page]}</h1>{page==='sales'&&comparison.period?<p aria-label="比较区间"><span>本期 </span><strong>{rangeLabel(from,to)}</strong>{'　'}<span>对比上期 </span><strong>{rangeLabel(comparison.period.from,comparison.period.to)}</strong></p>:null}</div>
 {detailReturn.origin&&<Link className={styles.returnLink} replace href={detailReturn.backHref} onClick={detailReturn.goBack}><span aria-hidden="true">←</span>返回{detailReturn.origin.title}</Link>}</div>
 <div className={`${styles.queryBar} ${styles.compactQueries}`}><label>站点<select aria-label="站点" value={market} onChange={e=>{update({market:e.target.value,shop:''});}}><option value="">全部站点</option>{cockpitMarkets.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label><ShopGroupFilter value={shopGroup} onChange={id=>update({shopGroup:id,shop:''})}/><label>店铺<select aria-label="店铺" value={shop} onChange={e=>setShop(e.target.value)}><option value="">全部店铺</option>{[...new Set([...(options?.shops||[]),...(shop?[shop]:[])])].map(s=><option key={s}>{s}</option>)}</select></label><PeriodField filters={filters} choosePeriod={choosePeriod} />{period==='custom'&&<><label>开始<input type="date" aria-label="开始日期" value={range.from} max={range.to} onChange={e=>update({from:e.target.value})}/></label><label>结束<input type="date" aria-label="结束日期" value={range.to} min={range.from} onChange={e=>update({to:e.target.value})}/></label></>}<label>币种<select aria-label="币种" value={currency} onChange={e=>update({currency:e.target.value})}><option value="">全部币种</option>{[...new Set([...(options?.currencies||[]),...(currency?[currency]:[])])].map(c=><option key={c}>{c}</option>)}</select></label>{productView&&<label>退款原因<input type="search" aria-label="退款原因" placeholder="原因或买家说明" value={reasonQuery} onChange={e=>setReasonQuery(e.target.value)}/></label>}{page==='orders'&&!productView&&<><label>订单状态<select aria-label="订单状态" value={status} onChange={e=>setStatus(e.target.value)}>{[['','全部'],['有效订单','已完成且未退款'],['已取消','已取消'],['退款','已退款'],['已退货','已退货'],['异常','发货后取消、退款或退货'],['待付款','待付款'],['待发货','待发货'],['处理中','处理中'],['已发货','已发货'],['待收货','待收货'],['取消中','取消中']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><form className={styles.search} onSubmit={e=>{e.preventDefault();setSearch(searchInput.trim());}}><input type="search" aria-label="搜索订单" placeholder="订单号、商品或店铺" value={searchInput} onChange={e=>{setSearchInput(e.target.value);if(!e.target.value)setSearch('');}}/><Button type="submit" variant="outline">搜索</Button></form></>}<div className={styles.actions}><Button variant="outline" onClick={resetFilters}>重置</Button><Button variant="outline" disabled={!(productView?filteredProducts.length:orderCount)||loading||data?.complete===false} onClick={exportRows}>导出 Excel</Button><Button title={live&&data?.collectedAt?'更新于 '+new Date(data.collectedAt).toLocaleString('zh-CN'):undefined} className={styles.refreshButton} disabled={loading} aria-busy={loading} variant="outline" onClick={()=>{setRevision(n=>n+1);refreshFinance();}}>{loading?'读取中…':'刷新'}</Button></div></div></section>} headerContext={!live?<label>数据<select aria-label="数据来源" value={dataSource} onChange={e=>{setDataSource(e.target.value);sessionStorage.setItem('cockpit-source',e.target.value);setSample(true);setShop('');}}><option value="history">历史回放</option><option value="sample">操作示例</option></select></label>:null}>

 <ErrorToast message={[error,...(live?data?.issues||[]:[]).map(i=>i.shop+'：'+i.message),page!=='orders'?financeError:''].filter(Boolean).join('；')}/>{live&&data?.financePending&&!data.issues?.length&&orderCount>0&&<p className="muted" role="status">部分订单的销售额和退款金额仍在核对。</p>}
 {loading&&!data&&(page==='sales'?<Panel title="销售变化"><span className="muted" role="status">正在比较…</span></Panel>:<p role="status">正在加载…</p>)}
 {!productView&&(page!=='orders'||!data||data.restricted)&&!loading&&!error&&!data?.syncing&&!orderCount&&<section className={`card ${styles.empty}`}><h2>{data?.restricted?'当前成员没有销售数据查看权限':live&&data?.issues?.length?'订单读取未完成':live?'所选期间没有订单':sample?'没有符合条件的订单':'暂无经营数据'}</h2><p className="muted">{live&&data?.issues?.length?'可稍后刷新重试。':live?'请调整店铺或日期范围。':sample?'请调整店铺、时间或状态。':'本地历史文件未加载；恢复历史时间范围或检查文件是否存在。'}</p>{!data?.restricted&&(live||sample?<Button variant="outline" onClick={resetFilters}>重置筛选</Button>:<Button onClick={()=>setSample(true)}>加载历史数据</Button>)}</section>}
 {page==='overview'&&!data&&finance.length>0&&<MarketingOverview shops={[]} groups={[]} finance={finance} loading={financeLoading} query={orderLink().split('?')[1]}/>}

 {page==='sales'&&data&&!data.restricted&&(orderCount>0||data.syncing||finance.length>0)&&<ShopAnalysis comparison={comparison} selectShop={(shop,currency)=>update({shop,currency})} data={data} finance={finance} query={financeQuery} orderLink={orderLink}/>}
 {page==='overview'&&data&&!data.restricted&&<ReportViews page={page} data={data} finance={finance} financeLoading={financeLoading} view={view} setView={setView} orderLink={orderLink}/>}
 {page==='orders'&&data&&!data.restricted&&<><div className={styles.metrics}>{[['取消退款退货比例',data.rates.exceptionRate,'异常'],['取消率',data.rates.cancelRate,'已取消'],['退款率',data.rates.refundRate,'退款'],['退货率',data.rates.returnRate,'已退货']].map(([title,value,filter])=><Metric key={title as string} title={title as string} value={percent(typeof value==='number'?value:null)} main={!productView&&status===filter} hint={!productView&&status===filter?'已筛选 · 点击取消':filter==='异常'?'只统计已发货订单':'查看对应订单'} onClick={()=>{setView('orders');setStatus(!productView&&status===filter?'':filter as string);setCurrent(1);}}/>)}</div><Panel title={productView?'共 '+productTable.sorted.length+' 款商品':'共 '+orders.length+' 笔订单'} actions={<div className={styles.switch} role="group" aria-label="订单列表视图"><button type="button" aria-pressed={!productView} onClick={()=>setView('orders')}>订单明细</button><button type="button" aria-pressed={productView} onClick={()=>setView('products')}>商品退款分析</button></div>}>{productView?<>{reasonQuery.trim()&&<p className={styles.inlineNote}>{filteredProducts.length?'已筛选含该原因的商品，退款率和导出明细仍包含该商品的全部退款。':'没有匹配的商品，请更换退款原因或清空搜索。'}</p>}<ProductRefundReport key={scope} products={productTable.sorted} visible={productTable.sorted.slice(productPagination.start,productPagination.end)} header={productTable.header} period={data.productPeriod} complete={data.complete!==false} restricted={!!data.restricted} openOrder={openOrder}/><Pagination {...productPagination} total={productTable.sorted.length}/></>:<><div className="table-scroll"><table className={styles.table}><thead><tr>{orderTable.header}</tr></thead><tbody>{orderTable.sorted.slice(pagination.start,pagination.end).map(o=>{const key=(o.connectionId||o.shop)+':'+o.id;return <tr key={`${o.connectionId||o.shop}:${o.id}`}><td className={styles.orderProducts}>{o.items?.length?o.items.slice(0,2).map((item,i)=><div className={styles.productRow} key={`${item.itemId}:${item.modelId}:${i}`}><ProductImage src={item.image} name={item.name}/><div><span>{item.name}</span><small>{item.sku||'未提供 SKU'}{item.quantity!=null?` · ×${item.quantity}`:''}</small></div></div>):<span className="muted">暂无商品信息</span>}{(o.items?.length||0)>2&&<small>共 {o.items!.length} 款，详情查看全部</small>}</td><td><button className={styles.link} data-order-key={key} data-action="number" onClick={e=>openOrder(o,e.currentTarget)}>{o.id}</button><small>{o.createdAt?new Date(o.createdAt*1000).toLocaleString('zh-CN',{hour12:false}):o.date}</small></td><td>{o.shop}<small>{o.currency}</small></td><td><span className={'badge '+(o.status==='已完成'?'good':'')}>{o.status}</span>{o.returnCompleted&&<span className="badge">已退货</span>}</td>{[o.gross,o.cancelled,o.refund,netOf(o)].map((n,i)=><td key={i} className={i===3?styles.emphasis:styles.money}>{money(n,o.currency)}</td>)}<td className="actions-column"><button className="btn btn-outline" data-order-key={key} data-action="detail" onClick={e=>openOrder(o,e.currentTarget)}>订单详情</button></td></tr>;})}</tbody></table>{!orders.length&&<div className={styles.empty}> {data.syncing?'正在同步订单…':data.issues?.length?'订单读取失败，请刷新重试':'没有符合条件的订单'} {!data.syncing&&!data.issues?.length&&<Button variant="outline" onClick={resetFilters}>重置筛选</Button>}</div>}</div><Pagination {...pagination} total={orders.length}/></>}</Panel></>}

 {orderOpen&&<Dialog className={styles.orderDrawer} title="虾皮订单详情" onClose={closeOrder} restoreFocus={restoreOrderFocus}><div className={styles.drawerBody}>{orderIssue?<p role="alert">{orderIssue}</p>:selected?<ShopeeOrderDetail order={selected}/>:<p role="status">正在读取订单详情…</p>}</div></Dialog>}

 </Shell>;
}

