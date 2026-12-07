'use client';
import {useCallback,useEffect,useState} from 'react';
import {useCockpitIdentity,type CockpitIdentity} from '@/lib/cockpit-access';

export const periods=[['today','今天'],['yesterday','昨天'],['7','近7天'],['30','近30天'],['month','本月'],['lastMonth','上月'],['custom','自选日期']];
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
export type WorkspaceFilters={shop:string;market:string;currency:string;period:string;from:string;to:string};
const defaults=(period:string):WorkspaceFilters=>({shop:'',market:'',currency:'',period,...periodRange(period)});
export function workspaceIdentityKey(identity:CockpitIdentity|null,preview?:string|null){
 if(!identity)return '';
 const profile=identity.local?(preview===undefined&&typeof window!=='undefined'?sessionStorage.getItem('cockpit-profile'):preview):null;
 return 'cockpit-filters-v2:'+JSON.stringify([identity.email,identity.role,[...identity.shops].sort(),identity.sales,identity.commission,identity.local,profile||'']);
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
export function useWorkspaceFilters(defaultPeriod:string){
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
   const filters=readWorkspaceFilters(defaultPeriod,sessionStorage.getItem(scope),url.searchParams);
   history.replaceState({...history.state,cockpitFilterOwner:scope},'',url.href);
   sessionStorage.setItem(ownerKey,scope);
   setState({scope,filters});
  };
  restore();window.addEventListener('popstate',restore);return()=>window.removeEventListener('popstate',restore);
 },[scope,profileRevision,defaultPeriod]);
 const ready=!!state&&state.scope===scope;
 const update=useCallback((patch:Partial<WorkspaceFilters>)=>setState(current=>current?.scope===scope?{scope,filters:{...current.filters,...patch}}:current),[scope]);
 useEffect(()=>{
  if(!ready||!state)return;
  const url=new URL(location.href);
  const values=new URLSearchParams(state.filters);
  values.forEach((v,k)=>url.searchParams.set(k,v));
  if(url.href!==location.href)history.replaceState({...history.state,cockpitFilterOwner:scope},'',url);
  sessionStorage.setItem(scope,values.toString());
  window.dispatchEvent(new Event('cockpit-filters'));
 },[state,ready,scope]);
 const choosePeriod=(period:string)=>update(period==='custom'?{period}:{period,...periodRange(period)});
 return {filters:ready?state.filters:defaults(defaultPeriod),ready,scope,update,choosePeriod};
}
export function interactionActive(){
 return document.hidden||!!document.querySelector('dialog[open]')||!!document.activeElement?.matches('input,textarea,select,[contenteditable=true]');
}
