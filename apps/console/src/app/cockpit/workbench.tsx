'use client';
import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {ShopGroupFilter} from './shop-group-filter';
import Link from 'next/link';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import {useDetailReturn} from './detail-return';
import {useWorkspaceFilters,periods,interactionActive} from './workspace-filters';
import {AdMonitorView,AlertListView,adStatusOptions} from './monitor-views';
import {AdDetailView} from './ad-detail-view';
import {RuleListView,RuleEditor} from './rule-views';
import {CampaignPickerDialog,CampaignThumb,isActiveCampaign} from './campaign-picker';
import pickerStyles from './campaign-picker.module.css';
import {downloadExcel} from '@/lib/cockpit-excel';
import {Pagination,useTablePagination} from './pagination';
import {TrendChart} from './trend-chart';
import {Shell} from '@/components/shell';
import {AlertReview} from './alert-review';
import alertStyles from './alert-review.module.css';
import {priorityLabel,alertTime} from './alert-priority';
import {ErrorToast} from './error-toast';
import {Dialog} from '@/components/dialog';
import {Button} from '@/components/ui/button';
import {api,errorMessage} from '@/lib/api';
import styles from './cockpit.module.css';
import {cockpitMarkets} from './markets';
export type RuleShop={key:string;name:string;currency?:string};
export type Rule={name?:string;shopKey?:string;currency?:string;id:string;campaignId:string|null;enabled:boolean;spendLimit:number|null;minRoas:number|null;minSpend?:number|null;targetRoasRatio?:number|null;confirmCount?:number|null;cooldownMinutes?:number|null;spendGrowth:number;roasDrop:number};
type Member={id:string;name:string;role:string;shops:string[];sales:boolean;commission:boolean;enabled:boolean};
export type Campaign={attributedOrders?:number|null;gmsStandalone?:boolean;productImage?:string|null;itemsDeferred?:boolean;reportIssues?:string[];itemsComplete?:boolean;periodHistorical?:boolean;from?:string;to?:string;riskReasons?:string[];daily?:{date:string;spend:number|null;gmv:number|null}[];id:string;platformId?:string;connectionId?:string;targetRoas?:number|null;biddingMethod?:string;observedAt?:string;hours?:{hour:number;spend:number|null;gmv:number|null;roas:number|null}[];products?:{id:number;name:string;image:string|null;sku?:string;spend?:number|null;gmv?:number|null;orders?:number|null}[];name:string;shop:string;market:string;currency:string;status:string;type:string;budget:number|null;productIds:number[];spend:number|null;gmv:number|null;roas:number|null;historical:boolean;date:string;previousHourSpend:number|null;hourSpend:number|null;previousRoas:number|null};
type Cost={id:string;shop:string;market:string;currency:string;date:string;adSpend:number|null;bonusUsed:number|null;cash:number|null;meta:number|null;commission:number|null;netSales:number|null;fees:number|null;rate:number|null;roi:number|null;historical:boolean};
export type Alert={connectionId?:string;shopToday?:string;campaignType?:string;campaignStatus?:string;planInactive?:boolean;productIds?:number[];productImage?:string;spend?:number|null;roas?:number|null;latestSpend?:number|null;latestRoas?:number|null;targetRoas?:number|null;latestAt?:string;recoveredAt?:string|null;suppressed?:boolean;suppressedReason?:string;weekSummary?:{from:string;to:string;spend:number|null;gmv:number|null;roas:number|null;orders:number|null}|null;triggeredAt?:string;severity?:string;history?:{at:string;reasons:string[];minRoas?:number|null;minSpend?:number|null;targetRoas?:number|null;targetRoasRatio?:number|null;spendLimit?:number|null;spend?:number|null;roas?:number|null}[];id:string;campaignId:string;campaignName:string;shop:string;currency:string;date:string;reasons:string[];handled:{note:string;at:string;by:string}|null};
type Notifications={recipients:string[];urgent:boolean;repeatMinutes:number;quietStart:string;quietEnd:string;enabled:boolean};
type Data={ruleShops?:RuleShop[];currencies?:string[];edits?:{id:string;campaignId:string;connectionId:string;field:string;value:number;status:string;message?:string}[];mode?:string;collectedAt?:string;trendWarming?:boolean;issues?:{shop:string;message:string}[];performancePending?:boolean;adjustments:Record<string,{budget:number;targetRoas:number;at:string}>;version:number;member:Member;members:Member[];shopOptions:string[];campaigns:Campaign[];costs:Cost[];alerts:Alert[];rules:Rule[];notifications:Notifications|null;recordedAt:string|null;today:string};
export const sections={marketing:'营销费用',ads:'广告监控',alerts:'预警中心',rules:'预警规则',users:'用户管理',notifications:'飞书通知'};
const money=(v:number|null|undefined,c:string)=>v==null?'—':new Intl.NumberFormat('zh-CN',{style:'currency',currency:c}).format(v/100);
const ratio=(v:number|null|undefined)=>v==null?'—':v.toFixed(2);
const statusName:Record<string,string>={ongoing:'投放中',paused:'已暂停',closed:'已结束',scheduled:'未开始',deleted:'已删除'};
const isSection=(s:string):s is keyof typeof sections=>s in sections;
export default function Workbench({section,detail=false}:{section:string;detail?:boolean}){
 const {filters,ready,scope,update,choosePeriod}=useWorkspaceFilters(['ads','alerts','marketing'].includes(section)?'7':'all',section!=='ads',!['rules','users','notifications'].includes(section));
 const {shop,shopGroup,market,currency,period,from,to}=filters;
 const backgroundRefresh=useRef(false);
 const inFlight=useRef(false),scopeKey=useRef(''),detailKey=useRef('');
 const identity=useCockpitIdentity(),modeKnown=!!identity,live=!!identity&&!identity.local,email=identity?.email||'';
 const [detailCampaign,setDetailCampaign]=useState<Campaign|null>(null),[detailLoading,setDetailLoading]=useState(false);
 const [shopReport,setShopReport]=useState<{rows:any[];issues:{shop:string;message:string}[];complete:boolean}|null>(null);
 const [data,setData]=useState<Data|null>(null),[source,setSource]=useState('history'),[search,setSearch]=useState(''),[status,setStatus]=useState(''),[type,setType]=useState(''),[view,setView]=useState('cards'),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[dialog,setDialog]=useState<{kind:string;value?:any;version?:number;origin?:Alert;feedback?:string}|null>(null),[revision,setRevision]=useState(0);const generation=useRef(0);
 const manualRefresh=useRef(false);
 const refreshPage=()=>{manualRefresh.current=true;setRevision(n=>n+1);};
 const [adShops,setAdShops]=useState<string[]>([]),[adPlans,setAdPlans]=useState<string[]>([]);
 const clearAdSelection=()=>{setAdShops([]);setAdPlans([]);};
 const optionsScope=JSON.stringify([scope,market,source]);
 const filterOptions=useRef<{key:string;shops:string[];currencies:string[]}|undefined>(undefined);
 const options=filterOptions.current?.key===optionsScope?filterOptions.current:undefined;
 const openedNotification=useRef('');
 useEffect(()=>{
  if(section!=='alerts'||!data)return;
  const id=new URLSearchParams(location.search).get('notification');
  const event=id&&data.alerts.find(a=>a.id===id);
  if(event&&openedNotification.current!==id){
   openedNotification.current=id;setDialog({kind:'alert',value:event,version:data.version});
  }
 },[section,data]);
 useEffect(()=>{const params=new URLSearchParams(location.search);setSource(params.get('source')||sessionStorage.getItem('cockpit-source')||'history');setSearch(params.get('campaign')||'');const rawStatus=params.get('status')||'';setStatus(section==='alerts'&&['all','done','inactive','recovered'].includes(rawStatus)?rawStatus:section==='ads'&&rawStatus==='ongoing'?'ongoing':'');setType('');setPage(1);},[section]);
 useEffect(()=>{const refresh=()=>{setData(null);filterOptions.current=undefined;setRevision(n=>n+1);setDialog(null);};window.addEventListener('cockpit-profile',refresh);return()=>window.removeEventListener('cockpit-profile',refresh);},[]);
 const noteDraft=useRef({id:'',text:''});
 const readingSavedAlerts=section==='alerts';
 const savedSection=live&&(section==='rules'||readingSavedAlerts)?section:'';
 useEffect(()=>{
  if(!ready||!modeKnown)return;
  const id=++generation.current,abort=new AbortController();
  const includeDates=['ads','alerts','marketing'].includes(section);
  const q=new URLSearchParams({source,...(live&&['ads','alerts'].includes(section)?{currency}:{}),...(savedSection?{section:savedSection}:{}),...(section==='ads'?{period}:{}),...(['users','notifications'].includes(section)?{}:section==='rules'?{shopGroup}:{shop,market,shopGroup}),...(includeDates?{from,to}:{})});
  const key=JSON.stringify([scope,section,q.toString()]);
  if(manualRefresh.current&&section==='ads')q.set('refresh','1');
  manualRefresh.current=false;
  const silent=backgroundRefresh.current&&scopeKey.current===key;
  backgroundRefresh.current=false;
  if(scopeKey.current!==key){scopeKey.current=key;setData(null);setDetailCampaign(null);}
  inFlight.current=true;if(!silent)setLoading(true);setError('');
  void api<Data>('/cockpit/workbench?'+q,{signal:abort.signal}).then(result=>{
   if(generation.current!==id)return;
   filterOptions.current={key:optionsScope,shops:result.shopOptions||[],currencies:[...new Set([...(result.currencies||[]),...result.campaigns.map(r=>r.currency),...result.alerts.map(r=>r.currency),...result.costs.map(r=>r.currency)])]};
   setData(result);
  }).catch(e=>{if(generation.current===id){if(e.status===401||e.status===403){filterOptions.current=undefined;setData(null);}setError(errorMessage(e));}})
  .finally(()=>{if(generation.current===id){setLoading(false);inFlight.current=false;}});
  return()=>{generation.current++;abort.abort();};
 },[scope,ready,modeKnown,source,shop,shopGroup,market,currency,from,to,period,revision,section,savedSection]);

 useEffect(()=>{if(!live)return;const timer=setInterval(()=>{if(!inFlight.current&&!interactionActive()){backgroundRefresh.current=true;setRevision(n=>n+1);}},60000);return()=>clearInterval(timer);},[live]);
 useEffect(()=>setPage(1),[source,shop,market,from,to,currency,search,status,type,section]);
 useEffect(()=>{if(!detail||!data?.campaigns.length){setDetailCampaign(null);return;}const id=new URLSearchParams(location.search).get('campaign'),matches=data.campaigns.filter(c=>!currency||c.currency===currency),selected=id?matches.find(c=>c.id===id||c.platformId===id):matches[0];if(!selected){setDetailCampaign(null);return;}const key=[selected.id,from,to].join('|');if(detailKey.current!==key){detailKey.current=key;setDetailCampaign(null);}let active=true;if(!live){setDetailCampaign(selected);return;}setDetailLoading(true);void api<Campaign>(`/cockpit/campaigns/${selected.platformId}?${new URLSearchParams({connection:selected.connectionId||'',from:selected.from||selected.date,to:selected.to||selected.date})}`).then(d=>{if(active)setDetailCampaign({...selected,...d});}).catch(e=>{if(active)setError(errorMessage(e));}).finally(()=>{if(active)setDetailLoading(false);});return()=>{active=false;};},[detail,data,live,currency,from,to]);
 const admin=data?.member.role==='admin',canManageAds=admin||data?.member.role==='operator',canEditAds=!!canManageAds&&live&&(admin||!identity?.hiddenMenus?.includes('ads')),query=search.toLowerCase(),match=(...v:string[])=>v.join(' ').toLowerCase().includes(query);
 const scopedCampaigns=(data?.campaigns||[]).filter(c=>section==='rules'||!currency||c.currency===currency);
 const scopedAlerts=(data?.alerts||[]).filter(a=>(!currency||a.currency===currency)&&(!from||a.date>=from)&&(!to||a.date<=to));
 const historical=scopedCampaigns.some(c=>c.periodHistorical)||!!(from&&to&&(from!==to||to!==data?.today));
 const matchesStatus=(c:Campaign)=>{
  if(status==='abnormal')return isActiveCampaign(c)&&!!c.riskReasons?.length;
  if(status==='delayed')return isActiveCampaign(c)&&(c.spend==null||c.gmv==null);
  if(status==='spent')return (c.spend??0)>0;
  if(status==='attributed')return (c.gmv??0)>0;
  if(status==='ongoing')return isActiveCampaign(c);
  return !status||c.status===status;
 };
 const activeScopedAds=scopedCampaigns.filter(c=>isActiveCampaign(c));
 const selectedAds=adPlans.length?activeScopedAds.filter(c=>adPlans.includes(c.id)):adShops.length?activeScopedAds.filter(c=>adShops.includes(c.shop)):activeScopedAds;
 const campaigns=selectedAds.filter(c=>isActiveCampaign(c)&&matchesStatus(c)&&(!type||c.type===type)&&match(c.name,c.id,c.shop,c.platformId||'',...c.productIds.map(String),...(c.products||[]).map(p=>p.name)));
 const matchingAlerts=scopedAlerts.filter(a=>match(a.campaignName,a.campaignId,a.shop,...(a.productIds||[]).map(String)));
 const alertMatchesStatus=(a:Alert,value:string)=>value==='all'?true:value==='done'?!!a.handled:value==='inactive'?!a.handled&&!!a.planInactive:value==='recovered'?!a.handled&&!a.planInactive&&(!!a.recoveredAt||!!a.suppressed):!a.handled&&!a.planInactive&&!a.recoveredAt&&!a.suppressed;
 const alerts=matchingAlerts.filter(a=>alertMatchesStatus(a,status)).sort((a,b)=>{
  if(status===''){
   const spendDiff=(b.latestSpend??b.spend??-1)-(a.latestSpend??a.spend??-1);
   if(spendDiff!==0)return spendDiff;
   const roiDiff=(a.latestRoas??a.roas??999)-(b.latestRoas??b.roas??999);
   if(roiDiff!==0)return roiDiff;
  }
  return (b.triggeredAt||b.date).localeCompare(a.triggeredAt||a.date);
 });
 const costs=(data?.costs||[]).filter(c=>(!currency||c.currency===currency)&&match(c.shop,c.date));
 const rulesByCampaign=useMemo(()=>{
  const index=new Map<string,Rule>();
  const byId=new Map(data?.rules.map(r=>[r.id,r]));
  const byShop=new Map(data?.ruleShops?.map(s=>[s.name,s.key]));
  for(const c of data?.campaigns||[]){
   const key=c.id.includes(':')?c.id.split(':')[0]:byShop.get(c.shop)||c.shop;
   const rule=byId.get(c.id)||byId.get('shop:'+key);
   if(rule)index.set(c.id,rule);
  }
  return index;
 },[data]);
 const rules=data?.rules||[];
 const rows=section==='ads'?campaigns:section==='alerts'?alerts:section==='marketing'?costs:section==='rules'?rules:section==='users'?data?.members||[]:[];
 const pagination=useTablePagination(rows.length,JSON.stringify([source,shop,market,from,to,currency,search,status,type,section]));const {page,pages,setPage,pageSize,setPageSize}=pagination;
 const detailReturn=useDetailReturn('/cockpit/'+section+(detail?'/detail':''),{page,pageSize,search,status,type,view},modeKnown&&!loading&&!!data,s=>{setSearch(s.search);setStatus(s.status);setType(s.type||'');setView(s.view||'cards');},pagination);
 if(!modeKnown||!ready)return <Shell cockpit email="" active="overview"><section className={`card ${styles.panel}`}><p role="status">{error||'正在连接驾驶舱…'}</p></section></Shell>;
 if(!isSection(section))return <Shell cockpit email="本地开发" active="overview"><section className="card"><h1>页面不存在</h1><Link href="/cockpit">返回经营概览</Link></section></Shell>;

 const link=(s:string,campaign?:string,overrides:Record<string,string>={})=>`/cockpit/${s}?${new URLSearchParams({...detailReturn.params(s),...(live?{}:{source}),...(campaign?{campaign}:{}),...filters,...overrides})}`;
 function openDialog(value:{kind:string;value?:any}){
  setError('');setDialog({...value,version:data?.version,origin:dialog?.kind==='alert'&&['platform-edit','rule'].includes(value.kind)?dialog.value:undefined});
 }
 function returnToAlert(feedback?:string){
  if(dialog?.origin)setDialog({kind:'alert',value:dialog.origin,feedback});
  else {setDialog(null);if(feedback)setNotice(feedback);}
 }
 async function openCampaign(c:Campaign){if(!live){openDialog({kind:'campaign',value:c});return;}if(busy)return;setBusy(true);setError('');const current=generation.current;try{const d=await api<Campaign>(`/cockpit/campaigns/${c.platformId}?${new URLSearchParams({connection:c.connectionId||'',from:c.from||c.date,to:c.to||c.date})}`);if(generation.current===current)openDialog({kind:'campaign',value:d});}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 async function save(body:Record<string,unknown>){if(busy||!data)return;setBusy(true);setError('');try{await api('/cockpit/workbench',{method:'POST',body:JSON.stringify({...body,version:dialog?.version??data.version,source})});returnToAlert(body.action==='rule'?'提醒阈值已保存。':'已保存。');if(body.action==='handle')noteDraft.current={id:'',text:''};window.dispatchEvent(new Event('cockpit-alerts-updated'));setRevision(n=>n+1);}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 async function savePlatform(c:Campaign,field:string,amount:number,requestId:string):Promise<{ok:boolean;summary?:string}>{
  if(!canEditAds||busy||!dialog)return {ok:false};
  setBusy(true);setError('');
  try{
   const result=await api<{status:string;message?:string}>(`/cockpit/campaigns/${c.platformId}/settings`,{method:'POST',body:JSON.stringify({connectionId:c.connectionId,requestId,field,value:amount,expected:field==='budget'?(c.budget??0)/100:c.targetRoas})});
   const shown=field==='budget'?(amount===0?'不限额':money(Math.round(amount*100),c.currency)):amount.toFixed(2);
   const summary=result.status==='CONFIRMED'?(field==='budget'?'已调整预算为 '+shown:'已调整目标 ROI 为 '+shown):undefined;
   const message=result.status==='CONFIRMED'?'虾皮已核实'+(field==='budget'?'预算':'目标 ROI')+'为 '+shown+'。':result.message||'平台结果尚未确认。';
   if(dialog.kind==='alert')setDialog({...dialog,feedback:message});else returnToAlert(message);
   setRevision(n=>n+1);return {ok:true,summary};
  }catch(e){setError(errorMessage(e));return {ok:false};}finally{setBusy(false);}
 }
 function editPlatform(e:FormEvent<HTMLFormElement>){
  const f=form(e);if(dialog)void savePlatform(dialog.value,String(f.get('field')),Number(f.get('value')),dialog.value.requestId);
 }
 async function reconcileEdit(edit:{id:string;connectionId:string}){if(!canEditAds||busy)return;setBusy(true);setError('');try{const r=await api<{status:string;message?:string}>(`/cockpit/campaigns/${edit.id}/reconcile`,{method:'POST',body:JSON.stringify({connectionId:edit.connectionId})});const message=r.status==='CONFIRMED'?'平台结果已确认。':'平台尚未确认，暂不重复提交。';if(dialog?.kind==='alert')setDialog({...dialog,feedback:message});else setNotice(message);setRevision(n=>n+1);}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 function form(e:FormEvent<HTMLFormElement>){e.preventDefault();return new FormData(e.currentTarget);}
 function csv(){let header:string[]=[],values:unknown[][]=[];if(section==='marketing'){header=['日期','店铺','币种','站内总消耗','实际使用赠金','现金广告费','Meta费用','营销费用',...(data?.member.commission?['达人佣金']:[]),...(data?.member.sales?['实际销售额','费用率','经营ROI']:[])];values=costs.map(c=>[c.date,c.shop,c.currency,...[c.adSpend,c.bonusUsed,c.cash,c.meta,c.fees,...(data?.member.commission?[c.commission]:[]),...(data?.member.sales?[c.netSales]:[])].map(v=>v===null?'':v/100),...(data?.member.sales?[c.rate===null?'':(c.rate*100).toFixed(2)+'%',c.roi??'']:[])]);}else if(section==='ads'){header=['计划ID','计划名称','店铺','币种','状态','预算','期间花费','归因订单','广告归因销售额','广告归因回报'];values=campaigns.map(c=>[c.platformId||c.id,c.name,c.shop,c.currency,statusName[c.status]||c.status,c.budget===null?'':c.budget/100,c.spend===null?'':c.spend/100,c.attributedOrders??'',c.gmv===null?'':c.gmv/100,c.roas??'']);}else{header=['广告计划','店铺','币种','触发原因','当前花费','当前ROI','近7天ROI','触发时间','优先级','处理状态','处理结果'];values=alerts.map(a=>[a.campaignName,a.shop,a.currency,a.reasons.join('；'),(a.latestSpend??a.spend)==null?'':(a.latestSpend??a.spend)!/100,(a.latestRoas??a.roas)??'',a.weekSummary?.roas??'',alertTime(a),priorityLabel(a.severity),a.handled?'已处理':a.planInactive?'计划已停投':a.recoveredAt?'已自动恢复':a.suppressed?'已归档':'待处理',a.handled?.note||'']);}downloadExcel([header,...values] as (string|number|null|undefined)[][],`${sections[section as keyof typeof sections]}-${live?'店铺数据':source}.xlsx`);}
 const defaultRule=data?.rules.find(r=>r.id==='default');
 const ruleFor=(id:string)=>rulesByCampaign.get(id)||defaultRule;
 const pendingEditFor=(c:Campaign)=>data?.edits?.find(e=>e.connectionId===c.connectionId&&e.campaignId===c.platformId&&['PENDING','UNKNOWN'].includes(e.status));
 const adFilterLabel=adPlans.length>0?`筛选计划（${adPlans.length}）`:adShops.length>0?`筛选计划（${adShops.length} 店）`:'筛选计划';
 return <Shell cockpit email={email} active={section} pageHeader={<section className={styles.pageHeader}><div className={styles.title}><div><h1>{detail?'广告详情':section==='ads'&&shop&&period==='today'&&status==='ongoing'?shop+' · 今天 · 投放中':sections[section]}</h1>{live&&section!=='rules'&&data?.collectedAt&&<small className="muted">更新于 {new Date(data.collectedAt).toLocaleString('zh-CN',{hour12:false})}</small>}</div>{detail&&<div className={styles.actions}>{['marketing','ads','alerts'].includes(section)&&<Button variant="outline" disabled={!rows.length||loading||data?.performancePending} onClick={csv}>导出 Excel</Button>}{section==='users'&&admin&&<Button onClick={e=>{e.currentTarget.focus();openDialog({kind:'member'});}}>新增成员</Button>}<Button className={styles.refreshButton} variant="outline" disabled={loading||busy} aria-busy={loading} onClick={refreshPage}>{loading?'读取中…':'刷新'}</Button></div>}</div>
 {!detail&&!['users','notifications','rules'].includes(section)&&<div className={`${styles.queryBar} ${styles.compactQueries}`}><label>站点<select aria-label="站点" value={market} onChange={e=>{clearAdSelection();update({market:e.target.value,shop:''});}}><option value="">全部站点</option>{cockpitMarkets.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label><ShopGroupFilter value={shopGroup} onChange={id=>{clearAdSelection();update({shopGroup:id,shop:''});}}/><label>店铺<select aria-label="店铺" value={shop} onChange={e=>{clearAdSelection();update({shop:e.target.value});}}><option value="">全部店铺</option>{[...new Set([...(options?.shops||[]),...(shop?[shop]:[])])].map(s=><option key={s}>{s}</option>)}</select></label>{['ads','marketing','alerts'].includes(section)&&<><label>时间<select aria-label="时间范围" value={period} onChange={e=>choosePeriod(e.target.value)}>{section!=='ads'&&<option value="all">全部日期</option>}{periods.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>{period==='custom'&&<><label>开始<input aria-label="开始日期" type="date" value={from} max={to||undefined} onChange={e=>update({from:e.target.value})}/></label><label>结束<input aria-label="结束日期" type="date" value={to} min={from||undefined} onChange={e=>update({to:e.target.value})}/></label></>}</>}<label>币种<select aria-label="币种" value={currency} onChange={e=>update({currency:e.target.value})}><option value="">全部币种</option>{[...new Set([...(options?.currencies||[]),...(currency?[currency]:[])])].map(c=><option key={c}>{c}</option>)}</select></label>{section==='ads'&&<>
 <label>状态<select aria-label="广告状态" value={status==='ongoing'?'':status} onChange={e=>setStatus(e.target.value)}>{adStatusOptions(historical).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
 <button type="button" className="btn btn-outline" onClick={()=>openDialog({kind:'ad-filters'})}>{adFilterLabel}</button>
 <label>类型<select aria-label="广告类型" value={type} onChange={e=>setType(e.target.value)}>{[['','全部类型'],['manual','手动广告'],['auto','自动广告'],['gms','全店推广']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label></>}
 {section==='alerts'&&<label>状态<select aria-label="预警状态" value={status} onChange={e=>setStatus(e.target.value)}>
  {[['','待处理'],['done','已处理'],['recovered','已自动恢复'],['inactive','已停投'],['all','全部记录']].map(([value,label])=><option key={value} value={value}>{label}{data?'（'+matchingAlerts.filter(a=>alertMatchesStatus(a,value)).length+'）':''}</option>)}
 </select></label>}
 {(section==='ads'||section==='alerts')&&<label>搜索<input type="search" aria-label={section==='ads'?'搜索广告':'搜索预警'} placeholder="计划、店铺或商品编号" value={search} onChange={e=>setSearch(e.target.value)}/></label>}
 <div className={styles.actions}><button className="btn btn-outline" onClick={()=>{clearAdSelection();update({shop:'',shopGroup:'',market:'',currency:''});choosePeriod(['ads','alerts','marketing'].includes(section)?'7':'all');setSearch('');setStatus('');setType('');}}>重置</button>{['marketing','ads','alerts'].includes(section)&&<Button variant="outline" disabled={!rows.length||loading||data?.performancePending} onClick={csv}>导出 Excel</Button>}{section==='users'&&admin&&<Button onClick={e=>{e.currentTarget.focus();openDialog({kind:'member'});}}>新增成员</Button>}<Button className={styles.refreshButton} variant="outline" disabled={loading||busy} aria-busy={loading} onClick={refreshPage}>{loading?'读取中…':'刷新'}</Button></div></div>}</section>} headerContext={!live?<label>数据<select aria-label="数据来源" value={source} onChange={e=>{setSource(e.target.value);sessionStorage.setItem('cockpit-source',e.target.value);update({shop:''});}}><option value="history">历史回放</option><option value="sample">操作示例</option></select></label>:null}>

 {(detail&&!detailCampaign||!detail&&detailReturn.origin)&&<div><Link className="btn btn-outline" replace href={detailReturn.origin?detailReturn.backHref:link('ads')} onClick={detailReturn.goBack}>返回{detailReturn.origin?.title||'广告监控'}</Link></div>}
 <ErrorToast message={error}/>{live&&data?.issues?.map((i,n)=><div className="message error" role="alert" key={n}>{i.shop}：{i.message}</div>)}{live&&data?.performancePending&&<p className="muted">{data.issues?.length?'部分广告数据读取失败，请刷新重试。':'部分计划还在更新，数据补齐后再检查预警。'}</p>}{notice&&<div className="message" role="status">{notice}<button onClick={()=>setNotice('')} aria-label="关闭提示">×</button></div>}
 {section==='marketing'&&costs.length>0&&<><div className={styles.title}><span className="muted">按原币分别显示</span><div className={styles.switch}><button aria-pressed={view==='cards'} onClick={()=>setView('cards')}>卡片</button><button aria-pressed={view==='chart'} onClick={()=>setView('chart')}>图表</button></div></div>{[...new Set(costs.map(c=>c.currency))].map(currency=>{const group=costs.filter(c=>c.currency===currency);const sum=(key:keyof Cost)=>group.some(c=>c[key]===null)?null:group.reduce((n,c)=>n+Number(c[key]),0);const metrics:[string,number|null][]=[['现金广告费',sum('cash')],['Meta费用',sum('meta')],['营销费用',sum('fees')],...(data?.member.commission?[['达人佣金（单列）',sum('commission')] as [string,number|null]]:[])];const max=Math.max(1,...metrics.map(([,v])=>v||0));return <section key={currency} className={styles.currencyGroup}><h2>{currency}</h2>{view==='cards'?<div className={styles.metrics}>{metrics.map(([name,v])=><button key={name} className={styles.metric} onClick={e=>{e.currentTarget.focus();openDialog({kind:'cost-summary',value:{currency,group,name}});}}><span>{name}</span><strong>{money(v,currency)}</strong><small>查看明细 →</small></button>)}</div>:<section className={`card ${styles.panel}`}><h2>营销费用构成</h2>{metrics.map(([name,v])=><div className={styles.barRow} key={name}><span>{name}</span><div className={styles.bar}><i style={{width:`${(v||0)/max*100}%`}}/></div><span>{money(v,currency)}</span></div>)}</section>}</section>;})}<details className={`card ${styles.panel}`}><summary>费用怎么算</summary><p>现金广告费＝总消耗－当期实际使用赠金；营销费用＝现金广告费＋Meta费用。达人佣金独立列示，不计入费用率和经营ROI。缺少必要数据时显示“—”，不按零计算。</p></details></>}
 {data&&section==='notifications'&&(admin?<section className={`card ${styles.panel}`}><h2>通知配置</h2><p className="muted">当前只保存配置和预览消息，不发送飞书通知。</p><form key={data.version} className={styles.form} onSubmit={e=>{const f=form(e);void save({action:'notifications',notifications:{recipients:[f.get('first'),f.get('second')],urgent:f.get('urgent')==='on',enabled:f.get('enabled')==='on',repeatMinutes:Number(f.get('repeat')),quietStart:f.get('start'),quietEnd:f.get('end')}});}}><label>负责人一<input name="first" aria-label="负责人一" required maxLength={100} defaultValue={data.notifications?.recipients[0]||''} placeholder="飞书用户标识（open_id）"/></label><label>负责人二<input name="second" aria-label="负责人二" required maxLength={100} defaultValue={data.notifications?.recipients[1]||''} placeholder="飞书用户标识（open_id）"/></label><label>重复间隔<input name="repeat" type="number" min={5} max={1440} defaultValue={data.notifications?.repeatMinutes||60}/>分钟</label><label>免打扰开始<input name="start" type="time" required defaultValue={data.notifications?.quietStart||'22:00'}/></label><label>免打扰结束<input name="end" type="time" required defaultValue={data.notifications?.quietEnd||'08:00'}/></label><p className="muted">按店铺当地时间；开始晚于结束时，免打扰跨天。</p><label><input type="checkbox" name="urgent" defaultChecked={data.notifications?.urgent}/>加急提醒</label><label><input type="checkbox" name="enabled" defaultChecked={data.notifications?.enabled}/>启用通知策略（本地不发送）</label><div className={styles.actions}><Button type="button" variant="outline" onClick={e=>{e.currentTarget.focus();openDialog({kind:'notification-preview'});}}>预览已保存的消息</Button><Button type="submit" disabled={busy}>保存配置</Button></div></form></section>:<p className="message">仅管理员可以查看通知配置。</p>)}
 {data&&detail&&(detailLoading&&!detailCampaign?<p role="status">正在读取计划表现…</p>:detailCampaign&&<AdDetailView backHref={detailReturn.origin?detailReturn.backHref:link('ads')} backTitle={detailReturn.origin?.title||'广告监控'} onBack={detailReturn.goBack} campaign={detailCampaign} options={activeScopedAds.length?activeScopedAds:scopedCampaigns} rule={ruleFor(detailCampaign.id)} canManage={!!canManageAds} canEditPlatform={canEditAds} onSelect={id=>{window.location.replace(link('ads/detail',id));}} onRule={()=>openDialog({kind:'rule',value:{...ruleFor(detailCampaign.id),campaignId:detailCampaign.id}})} onEdit={field=>openDialog({kind:canEditAds?'platform-edit':'adjustment',value:{...detailCampaign,field,requestId:crypto.randomUUID()}})}/>)}
 {data&&!detail&&section==='ads'&&<AdMonitorView historical={historical} pending={!!data.performancePending} alerts={scopedAlerts.length} all={selectedAds} campaigns={campaigns} page={page} pages={pages} setPage={setPage} pageSize={pageSize} setPageSize={setPageSize} status={status} setStatus={setStatus} ruleFor={ruleFor} canManage={!!canManageAds} canEditPlatform={canEditAds} pendingEditFor={pendingEditFor} onReconcile={e=>void reconcileEdit(e)} onEditPlatform={c=>openDialog({kind:canEditAds?'platform-edit':'adjustment',value:{...c,field:c.biddingMethod==='auto'&&c.targetRoas!=null?'targetRoas':'budget',requestId:crypto.randomUUID()}})} link={link} onRule={c=>openDialog({kind:'rule',value:{...ruleFor(c.id),campaignId:c.id}})}/>}
 {data&&!detail&&section==='alerts'&&<AlertListView status={status} alerts={alerts} page={page} pages={pages} setPage={setPage} pageSize={pageSize} setPageSize={setPageSize} canManage={!!canManageAds} link={link} onHandle={a=>openDialog({kind:'alert',value:a})}/>}
 {data&&section==='rules'&&<RuleListView key={scope} rules={rules} campaigns={scopedCampaigns} shops={data.ruleShops||[]} shopGroup={shopGroup} onShopGroupChange={id=>update({shopGroup:id,shop:''})} canManage={!!canManageAds} admin={!!admin} busy={busy} onAdd={selectedShop=>openDialog({kind:'rule',value:{...defaultRule,newPlan:true,shop:selectedShop,campaignId:''}})} onOverrideDefault={()=>openDialog({kind:'rule',value:{...defaultRule,name:'所管店铺默认提醒',newPlan:true,initialTargets:(data.ruleShops||[]).map(s=>s.key),campaignId:''}})} onEdit={r=>openDialog({kind:'rule',value:r})} onToggle={r=>void save({action:'rule',rule:{...r,enabled:!r.enabled}})} onDelete={r=>void save({action:'rule',inherit:true,rule:{campaignId:r.campaignId,...(r.shopKey?{shopKey:r.shopKey}:{}),enabled:r.enabled}})}/>}
 {!detail&&data&&!['notifications','ads','alerts','rules'].includes(section)&&<section className={`card ${styles.panel}`}><div className="table-scroll"><table className={styles.table}><thead><tr>{(section==='marketing'?['日期 / 店铺','币种','站内总消耗','实际使用赠金','现金广告费','Meta费用','营销费用',...(data.member.commission?['达人佣金']:[]),...(data.member.sales?['实际销售额','费用率','经营ROI']:[]),'操作']:section==='ads'?['广告计划 / ID','店铺','状态','类型','计划预算','期间花费','归因订单','广告归因销售额','广告归因回报','提醒上限','最低回报','当前风险','操作']:section==='alerts'?['广告计划','店铺','异常原因','发生日期','状态','操作']:section==='rules'?['规则','适用范围','状态','当天花费上限','最低广告回报','趋势提醒','操作']:['成员','角色','可见店铺','销售数据','佣金数据','状态','操作']).map(h=><th key={h} className={h==='操作'?'actions-column':''}>{h}</th>)}</tr></thead><tbody>
 {section==='marketing'&&costs.slice(pagination.start,pagination.end).map(c=><tr key={c.id}><td>{c.date}<small>{c.shop}</small></td><td>{c.currency}</td>{[c.adSpend,c.bonusUsed,c.cash,c.meta,c.fees,...(data.member.commission?[c.commission]:[]),...(data.member.sales?[c.netSales]:[])].map((v,i)=><td key={i} className={styles.money}>{money(v,c.currency)}</td>)}{data.member.sales&&<><td>{c.rate===null?'—':(c.rate*100).toFixed(2)+'%'}</td><td>{ratio(c.roi)}</td></>}<td className="actions-column"><button onClick={e=>{e.currentTarget.focus();openDialog({kind:'cost',value:c});}}>查看明细</button></td></tr>)}
 {section==='ads'&&campaigns.slice(pagination.start,pagination.end).map(c=><tr key={c.id}><td className={styles.name}>{c.name}<small>{c.platformId||c.id}</small></td><td>{c.shop}</td><td><span className={'badge '+(c.status==='ongoing'?'good':'')}>{statusName[c.status]||c.status}</span></td><td>{c.type==='manual'?'手动广告':c.type==='auto'?'自动广告':c.type}</td><td>{c.budget===0?'不限额':money(c.budget,c.currency)}</td><td>{money(c.spend,c.currency)}</td><td>{money(c.gmv,c.currency)}</td><td>{ratio(c.roas)}</td><td>{money(ruleFor(c.id)?.spendLimit??null,c.currency)}</td><td>{ratio(ruleFor(c.id)?.minRoas??null)}</td><td className={styles.name}>{c.periodHistorical?'历史报表':c.riskReasons?.length?c.riskReasons.join('；'):'—'}</td><td className="actions-column"><div className="row-actions"><button onClick={e=>{e.currentTarget.focus();void openCampaign(c);}}>查看计划</button>{canManageAds&&<button onClick={e=>{e.currentTarget.focus();openDialog({kind:'rule',value:{...ruleFor(c.id),campaignId:c.id}});}}>提醒设置</button>}</div></td></tr>)}
 {section==='alerts'&&alerts.slice(pagination.start,pagination.end).map(a=><tr key={a.id}><td className={styles.name}><Link href={link('ads/detail',a.campaignId)}>{a.campaignName}</Link></td><td>{a.shop}</td><td>{a.reasons.join('；')}</td><td>{a.date}</td><td>{a.handled?'已处理':'待处理'}</td><td className="actions-column"><button onClick={e=>{e.currentTarget.focus();openDialog({kind:'alert',value:a});}}>{a.handled?'处理记录':canManageAds?'记录处理':'查看预警'}</button></td></tr>)}
 {section==='rules'&&rules.slice(pagination.start,pagination.end).map(r=><tr key={r.id}><td>{r.campaignId?'自定义提醒':'默认提醒'}</td><td className={styles.name}>{r.campaignId?data.campaigns.find(c=>c.id===r.campaignId)?.name||r.campaignId:'所有未单独设置的计划'}</td><td>{r.enabled?'已启用':'已停用'}</td><td>{r.spendLimit===null?'未设置':(r.spendLimit/100).toFixed(2)+'（计划原币）'}</td><td>{r.minRoas??'未设置'}</td><td>1小时花费增长 &gt;{r.spendGrowth}%<small>30分钟回报下降 &gt;{r.roasDrop}%</small></td><td className="actions-column">{(admin||canManageAds&&r.campaignId!==null)?<button onClick={e=>{e.currentTarget.focus();openDialog({kind:'rule',value:r});}}>编辑规则</button>:'只读'}</td></tr>)}
 {section==='users'&&(data.members||[]).slice(pagination.start,pagination.end).map(m=><tr key={m.id}><td>{m.name}</td><td>{m.role==='admin'?'管理员':m.role==='operator'?'运营':'财务'}</td><td className={styles.name}>{m.role==='admin'?'全部店铺':m.shops.join('、')||'未分配'}</td><td>{m.sales?'可见':'隐藏'}</td><td>{m.commission?'可见':'隐藏'}</td><td>{m.enabled?'正常':'已停用'}</td><td className="actions-column">{admin&&m.id!=='admin'&&<div className="row-actions"><button onClick={e=>{e.currentTarget.focus();openDialog({kind:'member',value:m});}}>编辑</button>{m.enabled&&<button onClick={()=>{sessionStorage.setItem('cockpit-profile',m.id);window.dispatchEvent(new Event('cockpit-profile'));}}>预览视角</button>}</div>}</td></tr>)}
 </tbody></table></div>{!rows.length&&<div className={styles.empty}><h2>{section==='alerts'?'当前没有符合条件的预警':'没有符合条件的数据'}</h2><p className="muted">{live?'请先查看上方接口读取结果，或调整筛选条件。':source==='history'?'历史文件只展示已采集字段；可切换操作联调示例验证完整流程。':'调整筛选条件后重试。'}</p></div>}<Pagination {...pagination} total={rows.length}/></section>}
 {live&&data?.edits?.some(e=>['PENDING','UNKNOWN'].includes(e.status))&&<section className={`card ${styles.panel}`}><h2>待核对的投放修改</h2>{data.edits.filter(e=>['PENDING','UNKNOWN'].includes(e.status)).map(e=><div key={e.id}><span>计划 {e.campaignId} · {e.field==='budget'?'预算':'目标回报'}：{e.value} · {e.message||'等待核对'}</span>{canEditAds&&<Button variant="outline" disabled={busy} onClick={()=>void reconcileEdit(e)}>核对平台结果</Button>}</div>)}</section>}
 {dialog?.kind==='ad-filters'&&<CampaignPickerDialog title="筛选店铺和广告计划" mode="multiple" shopMultiSelect context="monitor" campaigns={activeScopedAds} selectedIds={adPlans} initialShops={adShops} allowEmpty confirmLabel="应用筛选" onClose={()=>setDialog(null)} onConfirm={(plans,shops)=>{setAdPlans(plans);setAdShops(shops||[]);setPage(1);setDialog(null);}}/>}
 {dialog&&dialog.kind!=='ad-filters'&&<Dialog className={dialog.kind==='alert'?alertStyles.drawer:undefined} title={dialog.kind==='rule'?(dialog.value?.newPlan?'新增预警规则':'编辑预警规则'):dialog.kind==='member'?'成员设置':dialog.kind==='campaign'?'广告计划':dialog.kind==='alert'?(dialog.value.handled?'预警处理记录':'处理预警'):dialog.kind==='platform-edit'?'修改虾皮投放设置':dialog.kind==='adjustment'?'编辑投放草稿':dialog.kind==='notification-preview'?'通知预览':'费用明细'} onClose={()=>{if(!busy)returnToAlert();}}>
 {error&&<p className="message error" role="alert">{error}</p>}
 {dialog.kind==='campaign'&&<><dl className={styles.details}>{[['计划名称',dialog.value.name],['店铺',dialog.value.shop],['状态',statusName[dialog.value.status]||dialog.value.status],['统计日期',dialog.value.date],['计划预算',money(dialog.value.budget,dialog.value.currency)],['当天花费',money(dialog.value.spend,dialog.value.currency)],['广告归因销售额',money(dialog.value.gmv,dialog.value.currency)],['广告归因回报',ratio(dialog.value.roas)],['上一个完整小时花费',money(dialog.value.previousHourSpend,dialog.value.currency)],['最近完整小时花费',money(dialog.value.hourSpend,dialog.value.currency)],['30分钟前采集回报',ratio(dialog.value.previousRoas)],['关联商品编号',dialog.value.productIds.join('、')||'—']].map(([k,v])=><div key={k} style={{display:'contents'}}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><p className="muted">{dialog.value.historical?'历史设置已回放。当前没有按计划关联的分时表现，不把店铺汇总数据分摊到计划。':`查询期间 ${dialog.value.from||dialog.value.date} 至 ${dialog.value.to||dialog.value.date}；预算和投放状态为当前设置。`}</p>{live&&<><h3>关联商品</h3>
{dialog.value.products?.length?dialog.value.products.map((p:any)=><div key={p.id} className={styles.productRow}>
{p.image&&<img src={p.image} alt="" width={56} height={56}/>}
<div><strong>{p.name}</strong><p className="muted">商品编号 {p.id}{p.sku?' · SKU '+p.sku:''}</p></div>
</div>):<p className="muted">暂无关联商品。</p>}
<h3>当天分时表现</h3><div className="table-scroll"><table className={styles.table}>
<thead><tr><th>店铺当地时间</th><th>花费</th><th>广告归因销售额</th><th>广告归因回报</th></tr></thead>
<tbody>{dialog.value.hours?.map((h:any)=><tr key={h.hour}>
<td>{String(h.hour).padStart(2,'0')}:00—{String(h.hour+1).padStart(2,'0')}:00</td>
<td>{money(h.spend,dialog.value.currency)}</td><td>{money(h.gmv,dialog.value.currency)}</td><td>{ratio(h.roas)}</td>
</tr>)}</tbody></table>{!dialog.value.hours?.length&&<p className="muted">平台暂未返回分时数据。</p>}</div>
<p className="muted">预算为平台返回值，0 表示不限额。小时趋势比较最近两个完整小时，30分钟趋势比较采集值，平台报表可能延迟。</p></>}
<div className={styles.actions}><Link className="btn btn-outline" href={link('alerts',dialog.value.id)}>查看预警</Link>{canManageAds&&(canEditAds?dialog.value.type==='manual'&&<Button variant="outline" onClick={e=>{e.currentTarget.focus();openDialog({kind:'platform-edit',value:{...dialog.value,requestId:crypto.randomUUID()}});}}>修改平台设置</Button>:<Button variant="outline" onClick={e=>{e.currentTarget.focus();openDialog({kind:'adjustment',value:dialog.value});}}>编辑投放草稿</Button>)}{canManageAds&&<Button onClick={e=>{e.currentTarget.focus();openDialog({kind:'rule',value:{...ruleFor(dialog.value.id),campaignId:dialog.value.id}});}}>设置提醒</Button>}</div></>}
 {dialog.kind==='platform-edit'&&canEditAds&&<form className={styles.form} onSubmit={editPlatform}>
<div className={pickerStyles.ruleScopeCell}><CampaignThumb campaign={dialog.value} size={42}/><div className={pickerStyles.ruleScopeText}><strong>{dialog.value.name}</strong><p className="muted">{dialog.value.shop} · 计划 {dialog.value.platformId}</p></div></div>
<p className="muted">保存后将直接修改虾皮上的投放设置。</p>
<label>修改项目<select name="field" defaultValue={dialog.value.field||(dialog.value.budget!=null?'budget':'targetRoas')}>{dialog.value.budget!=null&&<option value="budget">计划预算（{dialog.value.currency}）</option>}{dialog.value.targetRoas!=null&&dialog.value.biddingMethod==='auto'&&<option value="targetRoas">目标 ROI</option>}</select></label>
<label>新的数值<input name="value" type="number" step="0.01" min="0" required/></label>
<p className="muted">当前预算 {dialog.value.budget===0?'不限额':money(dialog.value.budget,dialog.value.currency)}；当前目标 ROI {ratio(dialog.value.targetRoas)}。</p>
<p className="muted">预算填写0表示不限额。</p><label><input type="checkbox" required/>已核对店铺、计划和新的数值</label>
<div className={styles.actions}><Button type="button" variant="outline" disabled={busy} onClick={()=>returnToAlert()}>取消</Button><Button type="submit" disabled={busy}>确认修改虾皮设置</Button></div></form>}
 {dialog.kind==='adjustment'&&<form className={styles.form} onSubmit={e=>{const f=form(e);void save({action:'adjustment',campaignId:dialog.value.id,budget:Math.round(Number(f.get('budget'))*100),targetRoas:Number(f.get('target'))});}}><strong>{dialog.value.name}</strong><p className="muted">草稿保存在中台，供管理员核对。</p><label>计划预算（{dialog.value.currency}）<input name="budget" type="number" min="0.01" step="0.01" required defaultValue={(data?.adjustments[dialog.value.id]?.budget??dialog.value.budget??0)/100}/></label><label>目标 ROI<input name="target" type="number" min="0.01" step="0.01" required defaultValue={data?.adjustments[dialog.value.id]?.targetRoas??dialog.value.targetRoas??''}/></label><label><input type="checkbox" required/>已核对店铺与计划</label><div className={styles.actions}><Button variant="outline" type="button" onClick={()=>setDialog(null)}>取消</Button><Button type="submit" disabled={busy}>保存本地草稿</Button></div></form>}
 {dialog.kind==='rule'&&loading&&<p role="status">正在读取可选广告计划…</p>}
 {dialog.kind==='rule'&&!loading&&data&&<RuleEditor shops={data.ruleShops||[]} initialShop={dialog.value.shop} initialTargets={dialog.value.initialTargets} newPlan={!!dialog.value.newPlan} initial={dialog.value.campaignId===undefined?{...dialog.value,campaignId:scopedCampaigns[0]?.id??''}:dialog.value} campaigns={dialog.origin?scopedCampaigns.filter(c=>c.id===dialog.origin?.campaignId):scopedCampaigns} rules={data.rules} onSave={b=>void save(b)} onCancel={()=>returnToAlert()} busy={busy}/>}
 {dialog.kind==='member'&&<form className={styles.form} onSubmit={e=>{const f=form(e);void save({action:'member',member:{id:dialog.value?.id,name:f.get('name'),role:f.get('role'),shops:f.getAll('shops'),sales:f.get('sales')==='on',commission:f.get('commission')==='on',enabled:f.get('enabled')==='on'}});}}><p className="muted">本地成员用于权限范围联调，不会创建生产登录账号。</p><label>姓名<input name="name" required maxLength={60} defaultValue={dialog.value?.name||''}/></label><label>角色<select name="role" defaultValue={dialog.value?.role||'operator'}><option value="operator">运营</option><option value="finance">财务</option></select></label><fieldset><legend>可见店铺</legend>{[...new Set([...(options?.shops||[]),...(shop?[shop]:[])])].map(s=><label key={s}><input type="checkbox" name="shops" value={s} defaultChecked={dialog.value?.shops.includes(s)}/>{s}</label>)}</fieldset><label><input type="checkbox" name="sales" defaultChecked={dialog.value?.sales??true}/>查看销售数据</label><label><input type="checkbox" name="commission" defaultChecked={dialog.value?.commission??true}/>查看达人佣金</label><label><input type="checkbox" name="enabled" defaultChecked={dialog.value?.enabled??true}/>启用成员</label><div className={styles.actions}><Button type="button" variant="outline" onClick={()=>setDialog(null)}>取消</Button><Button type="submit" disabled={busy}>保存成员</Button></div></form>}
 {dialog.kind==='alert'&&<AlertReview key={dialog.value.id} alert={dialog.value} href={link('ads/detail',dialog.value.campaignId,{shop:dialog.value.shop,currency:dialog.value.currency,period:'custom',from:dialog.value.date,to:dialog.value.date})}
  canManage={!!canManageAds} canAdjust={canEditAds&&dialog.value.date===(dialog.value.shopToday??data?.today)} adjustNote={!live?"示例数据无法修改真实投放。":!canEditAds?"没有广告监控权限，请联系管理员。":"历史预警仅供复盘，请在当天投放计划中调整预算。"} busy={busy} feedback={dialog.feedback}
  draft={noteDraft.current.id===dialog.value.id?noteDraft.current.text:''} onDraft={text=>{noteDraft.current={id:dialog.value.id,text};}}
  onClose={()=>setDialog(null)} onHandle={note=>void save({action:'handle',campaignId:dialog.value.campaignId,alertId:dialog.value.id,note})}
  onPlatform={savePlatform} onReconcile={e=>void reconcileEdit(e)}/>}
 {dialog.kind==='cost'&&<><dl className={styles.details}>{[['店铺',dialog.value.shop],['日期',dialog.value.date],['站内总消耗',money(dialog.value.adSpend,dialog.value.currency)],['实际使用赠金',money(dialog.value.bonusUsed,dialog.value.currency)],['现金广告费',money(dialog.value.cash,dialog.value.currency)],['Meta费用',money(dialog.value.meta,dialog.value.currency)],['营销费用',money(dialog.value.fees,dialog.value.currency)],...(data?.member.commission?[['达人佣金（已计入营销费用）',money(dialog.value.commission,dialog.value.currency)]]:[])].map(([k,v])=><div key={k} style={{display:'contents'}}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><p className="muted">{dialog.value.historical?'数据来自已保存的虾皮店铺广告日报。未采集的赠金扣用、Meta和佣金不按零计算。':'用于核算流程联调的示例，未调用真实资金接口。'}</p></>}
 {dialog.kind==='cost-summary'&&<><h3>{dialog.value.name}</h3>{dialog.value.group.map((c:Cost)=><p key={c.id}>{c.date} · {c.shop} · <button onClick={e=>{e.currentTarget.focus();openDialog({kind:'cost',value:c});}}>查看明细</button></p>)}</>}
 {dialog.kind==='notification-preview'&&<section className={styles.preview}><h3>广告异常提醒</h3><p>{data?.alerts[0]?.campaignName||'广告计划名称'}</p><p>{data?.alerts[0]?.reasons.join('；')||'当天花费达到提醒上限，请进入预警中心查看。'}</p><p>接收人：{data?.notifications?.recipients.join('、')||'请先保存两位负责人'}</p><p>重复间隔：{data?.notifications?.repeatMinutes}分钟；免打扰 {data?.notifications?.quietStart}—{data?.notifications?.quietEnd}（店铺当地时间）</p><p className="muted">仅预览已保存配置，没有发送。</p></section>}
 </Dialog>}
 </Shell>;
}
