'use client';
import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import {workspaceIdentityKey} from './workspace-filters';

type ListState={page:number;pageSize:number;search:string;status:string;type?:string;view?:string};
type Position={top:number;left:number;href:string;text:string;index:number;details:string[];chartLabel?:string};
type Origin={id:string;owner:string;url:string;title:string;state:ListState;position:Position};
const routes:Record<string,string>={'/cockpit':'经营概览','/cockpit/sales':'店铺经营分析','/cockpit/orders':'订单与退款','/cockpit/ads':'广告监控','/cockpit/alerts':'预警中心','/cockpit/rules':'预警规则'};
const storageKey=(owner:string)=>'cockpit-list-return:'+owner;
function records(owner:string):Origin[]{
 try {const result=JSON.parse(sessionStorage.getItem(storageKey(owner))||'[]');return Array.isArray(result)?result:[];}catch{return [];}
}
function read(owner:string,id:string|null) {
 if(!owner||!id)return;
 return records(owner).find(r=>r?.id===id && r.owner===owner && typeof r.url==='string' && r.url.startsWith('/') && !r.url.startsWith('//') && Object.hasOwn(routes,r.url.split('?')[0]));
}
function save(owner:string,origin:Origin) {
 try{sessionStorage.setItem(storageKey(owner),JSON.stringify([origin,...records(owner).filter(r=>r.id!==origin.id)].slice(0,15)));}catch{/* Storage may be unavailable in private mode. */}
}
function fingerprint(href:string) {
 const url=new URL(href,location.href);url.searchParams.delete('origin');url.searchParams.delete('restore');url.searchParams.sort();
 return url.pathname+'?'+url.searchParams;
}
function links(root:HTMLElement,href:string) {
 return [...root.querySelectorAll<HTMLAnchorElement>('a[href]')].filter(a=>fingerprint(a.href)===href);
}
function position(el:HTMLElement,href:string):Position {
 const root=document.getElementById('main-content')!,key=fingerprint(href),details:string[]=[];
 for(let parent=el.closest('details');parent;parent=parent.parentElement?.closest('details')||null) details.push(parent.querySelector('summary')?.textContent||'');
 return {top:root.scrollTop,left:el.closest('.table-scroll')?.scrollLeft||0,href:key,text:el.textContent?.trim()||'',index:Math.max(0,links(root,key).indexOf(el as HTMLAnchorElement)),details,chartLabel:el.matches('a')?undefined:el.querySelector('[data-chart]')?.getAttribute('aria-label')||undefined};
}
function restorePosition(record:Position) {
 const root=document.getElementById('main-content');if(!root)return;
 for(const details of root.querySelectorAll('details'))if(record.details.includes(details.querySelector('summary')?.textContent||''))details.open=true;
 const matches=links(root,record.href),anchor=matches[record.index]?.textContent?.trim()===record.text?matches[record.index]:matches.find(a=>a.textContent?.trim()===record.text)||matches[0];
 const scroller=anchor?.closest('.table-scroll');if(scroller)scroller.scrollLeft=record.left;
 const chart=record.chartLabel?[...root.querySelectorAll<HTMLElement>('[data-chart]')].find(el=>el.getAttribute('aria-label')===record.chartLabel):undefined;
 if(chart)chart.tabIndex=-1;
 (chart||anchor||root).focus({preventScroll:true});root.scrollTop=record.top;
}
export function useDetailReturn(path:string, state:ListState, ready:boolean, restoreFields:(s:ListState)=>void, pagination:{page:number;pageSize:number;pages:number;setPage:(page:number)=>void;setPageSize:(size:number)=>void}) {
 const owner=workspaceIdentityKey(useCockpitIdentity()),router=useRouter();
 const [token,setToken]=useState(''),[origin,setOrigin]=useState<Origin>(),[pending,setPending]=useState<Origin>();
 const latest=useRef({state,restoreFields});latest.current={state,restoreFields};
 useEffect(()=>{
  let lastUrl='';
  function load(){
  if(lastUrl===location.href||location.pathname!==path)return;lastUrl=location.href;
  const query=new URLSearchParams(location.search),previous=read(owner,query.get('origin'));
  setOrigin(previous);setToken(crypto.randomUUID());
  const record=read(owner,query.get('restore')||history.state?.cockpitListReturn);
  if(record && record.url.split('?')[0]===path){latest.current.restoreFields(record.state);setPending(record);}else setPending(undefined);
  }
  load();window.addEventListener('popstate',load);return()=>window.removeEventListener('popstate',load);
 },[owner,path]);
 useEffect(()=>{
  if(!owner||!token||!routes[path])return;
  const capture=(target:HTMLElement,href:string)=>{
   if(new URL(href,location.href).searchParams.get('origin')!==token || !document.getElementById('main-content')?.contains(target))return;
   save(owner,{id:token,owner,url:location.pathname+location.search,title:routes[path],state:latest.current.state,position:position(target,href)});
   history.replaceState({...history.state,cockpitListReturn:token},'');
  };
  const click=(e:MouseEvent)=>{const a=e.target instanceof Element?e.target.closest<HTMLAnchorElement>('a[href]'):null;if(a && !e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey&&e.button===0)capture(a,a.href);};
  const chart=(e:Event)=>{const {target,href}=(e as CustomEvent<{target:HTMLElement;href:string}>).detail;capture(target,href);};
  document.addEventListener('click',click,true);window.addEventListener('cockpit-chart-detail',chart);
  return()=>{document.removeEventListener('click',click,true);window.removeEventListener('cockpit-chart-detail',chart);};
 },[owner,token,path]);
 useEffect(()=>{
  if(!pending||pending.owner!==owner||!ready)return;
  const target=Math.min(pending.state.page,pagination.pages);
  if(pagination.pageSize!==pending.state.pageSize){pagination.setPageSize(pending.state.pageSize);return;}
  if(pagination.page!==target){pagination.setPage(target);return;}
  const frame=requestAnimationFrame(()=>{restorePosition(pending.position);setPending(undefined);});
  return()=>cancelAnimationFrame(frame);
 },[pending,owner,ready,pagination.pageSize,pagination.page,pagination.pages]);
 const currentId=path==='/cockpit/ads/detail'?origin?.id:token;
 const params=(destination:string):Record<string,string>=>currentId && ['ads/detail','orders','sales','alerts'].includes(destination)?{origin:currentId}:{};
 function goBack(e:React.MouseEvent<HTMLAnchorElement>){
  if(!origin||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;
  const nav=(window as Window&{navigation?:{currentEntry?:{index:number};entries:()=>{url:string}[]}}).navigation;
  const previous=nav?.entries()[(nav.currentEntry?.index??0)-1];
  if(previous?.url===location.origin+origin.url){e.preventDefault();router.back();}
  else if(location.pathname===new URL(origin.url,location.origin).pathname){e.preventDefault();location.replace(backHref);}
 }
 let backHref='/cockpit/ads';
 if(origin){const url=new URL(origin.url,location.origin);url.searchParams.set('restore',origin.id);backHref=url.pathname+url.search;}
 return {params,origin,backHref,goBack};
}

export function useReportOrigin(){
 const owner=workspaceIdentityKey(useCockpitIdentity());
 const [origin,setOrigin]=useState<Origin>();
 useEffect(()=>{setOrigin(read(owner,new URLSearchParams(location.search).get('origin')));},[owner]);
 if(!origin||origin.owner!==owner)return null;
 const url=new URL(origin.url,location.origin);
 url.searchParams.set('restore',origin.id);
 return {href:url.pathname+url.search,title:origin.title};
}
