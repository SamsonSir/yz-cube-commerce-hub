'use client';
import {useCallback,useEffect,useState} from 'react';
import {useCockpitIdentity,type CockpitIdentity} from '@/lib/cockpit-access';

export const periods=[['7','近7天'],['today','今天'],['yesterday','昨天'],['30','近30天'],['month','本月'],['lastMonth','上月'],['custom','自选日期']];
const day=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
export function periodRange(period:string,now=new Date()){
 if(period==='all')return {from:'',to:''};
 const start=new Date(now),end=new Date(now);
 if(period==='yesterday'){start.setDate(start.getDate()-1);end.setDate(end.getDate()-1);}
 if(period==='7'||period==='30')start.setDate(start.getDate()-Number(period)+1);
 if(period==='month')start.setDate(1);
 if(period==='lastMonth'){start.setDate(1);start.setMonth(start.getMonth()-1);end.setDate(0);}
 return {from:day(start),to:day(end)};
}
export type WorkspaceFilters={shopGroup:string;shop:string;market:string;currency:string;period:string;from:string;to:string};
const defaults=(period:string):WorkspaceFilters=>({shopGroup:'',shop:'',market:'',currency:'',period,...periodRange(period)});
export function workspaceIdentityKey(identity:CockpitIdentity|null,preview?:string|null){
 if(!identity)return '';
 const profile=identity.local?(preview===undefined&&typeof window!=='undefined'?sessionStorage.getItem('cockpit-profile'):preview):null;
 return 'cockpit-filters-v2:'+JSON.stringify([identity.email,identity.role,[...identity.shops].sort(),identity.sales,identity.commission,identity.local,profile||'',...(identity.hiddenMenus?.length?[[...identity.hiddenMenus].sort()]:[])]);
}
export function readWorkspaceFilters(defaultPeriod:string,saved:string|null,query:URLSearchParams){
 const filters=defaults(defaultPeriod),stored=new URLSearchParams(saved||'');
 for(const k of Object.keys(filters) as (keyof WorkspaceFilters)[])filters[k]=query.get(k)??stored.get(k)??filters[k];
 if(!query.has('period')&&(query.has('from')||query.has('to')))filters.period='custom';
 if(!periods.some(([k])=>k===filters.period)&&!(filters.period==='all'&&defaultPeriod==='all'))filters.period=defaultPeriod;
 if(filters.period!=='custom')Object.assign(filters,periodRange(filters.period));
 return filters;
}
const ownerKey='cockpit-filter-owner';
export function useWorkspaceFilters(defaultPeriod:string,allowAll=false,reportPage=true){
 const identity=useCockpitIdentity();
 const [profileRevision,setProfileRevision]=useState(0);
 const [state,setState]=useState<{scope:string;filters:WorkspaceFilters}|null>(null);
 const scope=workspaceIdentityKey(identity);
 useEffect(()=>{
  const profile=()=>setProfileRevision(n=>n+1);
  window.addEventListener('cockpit-profile',profile);return()=>window.removeEventListener('cockpit-profile',profile);
 },[]);
 useEffect(()=>{
  if(!scope)return;
  const restore=()=>{
   const url=new URL(location.href),owner=history.state?.cockpitFilterOwner||sessionStorage.getItem(ownerKey);
   if(owner&&owner!==scope)url.search='';
   if(!reportPage){
    for(const key of Object.keys(defaults(defaultPeriod)))url.searchParams.delete(key);
    if(location.href!==url.href)history.replaceState(history.state,'',url);
    setState({scope,filters:defaults(defaultPeriod)});
    return;
   }
   const query=new URLSearchParams(url.search);
   const reload=performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming|undefined;
   const freshOverview=defaultPeriod==='7'&&url.pathname==='/cockpit'&&reload?.type==='reload'&&history.state?.cockpitFilterOwner&&!history.state?.overviewDefaultApplied&&!query.has('origin')&&!query.has('restore');
   if(freshOverview){query.set('period','7');history.replaceState({...history.state,overviewDefaultApplied:true},'');}
   if(defaultPeriod==='7'&&!['period','from','to'].some(k=>query.has(k)))query.set('period','7');
   const filters=readWorkspaceFilters(allowAll&&query.get('period')==='all'?'all':defaultPeriod,sessionStorage.getItem(scope),query);
   history.replaceState({...history.state,cockpitFilterOwner:scope},'',url.href);
   sessionStorage.setItem(ownerKey,scope);
   setState({scope,filters});
  };
  restore();window.addEventListener('popstate',restore);return()=>window.removeEventListener('popstate',restore);
 },[scope,profileRevision,defaultPeriod,allowAll,reportPage]);
 const ready=!!state&&state.scope===scope;
 const update=useCallback((patch:Partial<WorkspaceFilters>)=>setState(current=>current?.scope===scope?{scope,filters:{...current.filters,...patch}}:current),[scope]);
 useEffect(()=>{
  if(!ready||!state||!reportPage)return;
  const url=new URL(location.href);
  const values=new URLSearchParams(state.filters);
  values.forEach((v,k)=>url.searchParams.set(k,v));
  if(url.href!==location.href)history.replaceState({...history.state,cockpitFilterOwner:scope,overviewDefaultApplied:false},'',url);
  sessionStorage.setItem(scope,values.toString());
  window.dispatchEvent(new Event('cockpit-filters'));
 },[state,ready,scope,reportPage]);
 const choosePeriod=(period:string)=>update(period==='custom'?{period}:{period,...periodRange(period)});
 return {filters:ready?state.filters:defaults(defaultPeriod),ready,scope,update,choosePeriod};
}
export function interactionActive(){
 return document.hidden||!!document.querySelector('dialog[open]')||!!document.activeElement?.matches('input,textarea,select,[contenteditable=true]');
}

export function previousRange(from:string,to:string){
 const start=Date.parse(from),end=Date.parse(to),day=86400000;
 if(!Number.isFinite(start+end)||end<start)return null;
 const date=(n:number)=>new Date(n).toISOString().slice(0,10);
 return {from:date(start-(end-start+day)),to:date(start-day)};
}
