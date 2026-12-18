"use client";
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {workspaceIdentityKey} from '../app/cockpit/workspace-filters';
import {canOpenWorkspace,useCockpitIdentity} from '@/lib/cockpit-access';
import {api} from '@/lib/api';
import {AlertBell} from './alert-bell';
import {MessageCenter} from './message-center';
type IconKind='dashboard'|'trend'|'receipt'|'shop'|'products'|'selection'|'listing'|'localization'|'video'|'ai'|'audit'|'chevron'|'wallet'|'megaphone'|'bell'|'sliders'|'users'|'send';
function Icon({kind}:{kind:IconKind}){
 const shapes:Record<IconKind,React.ReactNode>={
  dashboard:<><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></>,
  trend:<><path d="m3 17 6-6 4 4 8-10M15 5h6v6"/></>,
  receipt:<><path d="M4 3v18l3-2 3 2 3-2 3 2 4-2V3l-4 2-3-2-3 2-3-2-3 2ZM8 9h8M8 13h8"/></>,
  shop:<><path d="M3 10h18l-2-6H5l-2 6Z"/><path d="M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 13v8h14v-8M9 21v-6h6v6"/></>,
  products:<><path d="m12 3 9 5v8l-9 5-9-5V8l9-5Z"/><path d="m3 8 9 5 9-5M12 13v8M7.5 5.5l9 5"/></>,
  selection:<><path d="M4 19V5m0 14h16M8 15v-3m4 3V9m4 6V6m4 9v-5"/></>,
  listing:<><rect x="3" y="5" width="16" height="16" rx="2"/><path d="M7 2h14v14M3 17l5-5 4 4 3-3 4 4"/><circle cx="8" cy="10" r="1"/></>,
  localization:<><circle cx="10" cy="12" r="8"/><path d="M2 12h16M10 4c-4 4-4 12 0 16M10 4c2 2 3 5 3 8M17 17h6m-3-3 3 3-3 3"/></>,
  video:<><rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/></>,
  ai:<><path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3ZM20 2v4m-2-2h4"/></>,
  audit:<><path d="M14 3H5v18h14V8l-5-5ZM14 3v5h5M8 12h8M8 16h5"/></>,
  wallet:<><rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18M16 13h5M16 3v2"/><circle cx="16" cy="15" r="1"/></>,
  megaphone:<><path d="m4 10 15-6v16L4 14v-4ZM7 15l2 6h4l-2-5M3 10H1v4h3"/></>,
  bell:<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></>,
  sliders:<><path d="M4 3v6m0 4v8M12 3v10m0 4v4M20 3v2m0 4v12M1 9h6m2 8h6m2-12h6"/></>,
  users:<><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a6 6 0 0 1 12 0v2M17 4a4 4 0 0 1 0 8M18 15a5 5 0 0 1 4 5v1"/></>,
  send:<><path d="m22 2-7 20-4-9-9-4 20-7ZM11 13 22 2"/></>,
  chevron:<path d="m9 18 6-6-6-6"/>,
 };
 return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes[kind]}</svg>;
}
export function Shell({email,active,filters,children,cockpit=false,pageHeader,headerContext}:{email:string;active:'campaigns'|'optimize'|'publish'|'products'|'store-config'|'shops'|'audit'|'developer'|'selection'|'listing'|'localization'|'video'|'ai'|'publishing'|'requests'|'overview'|'sales'|'orders'|'marketing'|'ads'|'alerts'|'rules'|'users'|'notifications';cockpit?:boolean;filters?:React.ReactNode;pageHeader?:React.ReactNode;headerContext?:React.ReactNode;children:React.ReactNode}){
 const identity=useCockpitIdentity();
 const [sharedQuery,setSharedQuery]=useState('');
 useEffect(()=>{
  if(!cockpit||!identity)return;
  const sync=()=>setSharedQuery(sessionStorage.getItem(workspaceIdentityKey(identity))||'');
  sync();window.addEventListener('cockpit-filters',sync);window.addEventListener('cockpit-profile',sync);
  return()=>{window.removeEventListener('cockpit-filters',sync);window.removeEventListener('cockpit-profile',sync);};
 },[cockpit,identity]);
 const [sessionExpired,setSessionExpired]=useState(false);
 const [collapsed,setCollapsed]=useState(false),[logoutError,setLogoutError]=useState(''),[loggingOut,setLoggingOut]=useState(false),[groups,setGroups]=useState<Record<string,boolean>>({});
 useEffect(()=>{const media=window.matchMedia('(max-width:700px)');const update=()=>setCollapsed(media.matches);update();media.addEventListener('change',update);return()=>media.removeEventListener('change',update);},[]);
 useEffect(()=>{const close=(e:KeyboardEvent)=>{if(e.key==='Escape'&&window.matchMedia('(max-width:700px)').matches)setCollapsed(true);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[]);
 useEffect(()=>{const expired=()=>setSessionExpired(true),restored=()=>setSessionExpired(false);window.addEventListener('session-expired',expired);window.addEventListener('session-restored',restored);return()=>{window.removeEventListener('session-expired',expired);window.removeEventListener('session-restored',restored);};},[]);
 async function logout(){if(loggingOut)return;setLoggingOut(true);setLogoutError('');try{await api('/auth/logout',{method:'POST'});sessionStorage.removeItem('cockpit-profile');window.location.assign('/login');}catch{setLogoutError('退出未完成，请重试。');setLoggingOut(false);}}
 const items:{id:'shops'|'audit'|'developer'|'selection'|'listing'|'localization'|'video'|'ai'|'publishing'|'requests';group:string;title:string;href:string;icon:Exclude<IconKind,'chevron'>}[]=[{id:'developer',group:'商品管理',title:'店铺商品',href:'/developer',icon:'products'},{id:'requests',group:'商品工具',title:'一键上架',href:'/tools/publishing',icon:'products'},{id:'selection',group:'商品工具',title:'市场调研',href:'/tools/selection',icon:'selection'},{id:'listing',group:'商品工具',title:'商品组图',href:'/tools/listing',icon:'listing'},{id:'localization',group:'商品工具',title:'商品本地化',href:'/tools/localization',icon:'localization'},{id:'publishing',group:'商品管理',title:'发布记录',href:'/tools/localization/publishing',icon:'audit'},{id:'video',group:'商品工具',title:'商品短视频',href:'/tools/short-video',icon:'video'},{id:'shops',group:'系统设置',title:'店铺管理',href:'/channels/shops',icon:'shop'},{id:'ai',group:'系统设置',title:'AI 设置',href:'/settings/ai',icon:'ai'},{id:'audit',group:'系统设置',title:'授权操作记录',href:'/settings/audit',icon:'audit'}];
 const menu=cockpit?[{id:'overview',group:'工作台',title:'经营概览',href:'/cockpit',icon:'dashboard' as const},{id:'sales',group:'经营分析',title:'店铺经营分析',href:'/cockpit/sales',icon:'trend' as const},{id:'orders',group:'经营分析',title:'订单与退款',href:'/cockpit/orders',icon:'receipt' as const},...([{id:'marketing',group:'经营分析',title:'营销费用',href:'/cockpit/marketing',icon:'wallet'},{id:'publish',group:'商品与促销',title:'上架工作台',href:'/cockpit/publish',icon:'selection'},{id:'products',group:'商品与促销',title:'商品库',href:'/cockpit/products',icon:'products'},{id:'campaigns',group:'商品与促销',title:'营销活动',href:'/cockpit/campaigns',icon:'megaphone'},{id:'optimize',group:'商品与促销',title:'链接优化',href:'/cockpit/optimize',icon:'trend'},{id:'store-config',group:'商品与促销',title:'店铺配置',href:'/cockpit/store-config',icon:'sliders'},{id:'ads',group:'广告中心',title:'广告监控',href:'/cockpit/ads',icon:'megaphone'},{id:'alerts',group:'广告中心',title:'预警中心',href:'/cockpit/alerts',icon:'bell'},{id:'rules',group:'广告中心',title:'预警规则',href:'/cockpit/rules',icon:'sliders'},{id:'users',group:'系统设置',title:'用户管理',href:'/cockpit/users',icon:'users'},{id:'notifications',group:'系统设置',title:'飞书通知',href:'/cockpit/notifications',icon:'send'}] as {id:string;group:string;title:string;href:string;icon:Exclude<IconKind,'chevron'>}[]),...items.filter(item=>item.id==='shops').map(item=>({...item,group:'平台与店铺',href:'/cockpit/shops'}))]:items;
 // Temporarily hide these cockpit entries while preserving their pages and data.
 const order=['overview','sales','orders','marketing','publish','products','campaigns','optimize','store-config','ads','rules','alerts','shops','users'];const visibleMenu=cockpit?menu.filter(item=>item.id!=='notifications'&&canOpenWorkspace(identity,item.id)).sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id)):menu;
 const sections=Array.from(new Set(visibleMenu.map(item=>item.group))).map(group=>({group,items:visibleMenu.filter(item=>item.group===group)}));
 return <><a className="skip-link" href="#main-content">跳到页面内容</a><div className={'shell'+(collapsed?' sidebar-collapsed':'')} style={cockpit?{fontFamily:'Arial, \"PingFang SC\", \"Microsoft YaHei\", sans-serif'}:undefined}><aside><div className="brand"><img src="/brand/yz_cube_logo.png" alt="颜值立方 Logo"/><div className="brand-copy"><strong>顏值立方</strong><span>YZ E-COMMERCE</span><small><i/>跨境经营中台</small></div></div><button className="sidebar-toggle" onClick={()=>setCollapsed(!collapsed)} aria-label={collapsed?'展开菜单':'收起菜单'} title={collapsed?'展开菜单':'收起菜单'}><Icon kind="chevron"/></button><nav aria-label="主菜单">{sections.map(section=><div className="nav-section" key={section.group}><button className="nav-group" onClick={()=>setGroups(p=>({...p,[section.group]:p[section.group]===false}))} aria-expanded={groups[section.group]!==false}><span>{section.group}</span><span className={groups[section.group]!==false?'group-arrow open':'group-arrow'}>⌄</span></button>{(collapsed||groups[section.group]!==false)&&section.items.map(item=><Link key={item.id} aria-current={active===item.id?'page':undefined} className={active===item.id?'active':''} href={cockpit&&sharedQuery&&!['shops','users','notifications','rules'].includes(item.id)?item.href+'?'+sharedQuery:item.href} title={item.title}><Icon kind={item.icon}/><span>{item.title}</span>{item.id==='optimize'&&<OptimizationCount/>}</Link>)}</div>)}</nav><div className="aside-foot"><div><strong title={email}>{email||identity?.email||'当前账号'}</strong><small>运营工作台</small></div><span className="seal">YZ</span><p>跨境电商运营中台</p></div></aside>{!collapsed&&<button type="button" className="mobile-nav-dismiss" aria-label="关闭导航" onClick={()=>setCollapsed(true)}/>}<div className="workspace"><header><div className="header-row"><div className="breadcrumb"><span>{menu.find(item=>item.id===active)?.group}</span><span>/</span><strong>{cockpit?menu.find(item=>item.id===active)?.title:active==='shops'?'店铺管理':active==='requests'?'一键上架':active==='publishing'?'发布记录':active==='developer'?'店铺商品':active==='selection'?'市场调研':active==='listing'?'商品组图':active==='localization'?'商品本地化':active==='video'?'商品短视频':active==='ai'?'AI 设置':'授权操作记录'}</strong></div><div className="account">{headerContext}{cockpit&&<>{canOpenWorkspace(identity,'alerts')&&<AlertBell icon={<Icon kind="bell"/>}/>}{identity?.local&&<CockpitProfile/>}</>}{!cockpit&&<MessageCenter email={email}/>}{!cockpit&&<Link href="/cockpit/shops">经营驾驶舱</Link>}<span title={email}>{email}</span>{!(cockpit&&email==='本地开发')&&<button disabled={loggingOut} onClick={logout}>{loggingOut?'正在退出…':'退出登录'}</button>}</div></div>{pageHeader}{filters&&<div className="toolbar">{filters}</div>}</header><main id="main-content" tabIndex={-1} className="content">{sessionExpired&&<div role="alert" className="message error">登录已过期。<a href="/login" target="_blank" rel="noopener noreferrer">重新登录 ↗</a> 后返回此页面继续，未保存内容仍会保留。</div>}{logoutError&&<div role="alert" className="message error">{logoutError}</div>}{children}</main>{!cockpit&&<footer><span><span className="seal">顏值立方</span>颜值立方 (YZ GROUP) · 跨境电商经营运营平台</span><span>Shopee · 运营工作台</span></footer>}</div></div></>;
}

function CockpitProfile(){const [name,setName]=useState('');useEffect(()=>{const update=()=>{const id=sessionStorage.getItem('cockpit-profile');if(!id||id==='admin'){setName('');return;}void api<{member:{name:string}}>('/cockpit/workbench').then(d=>setName(d.member.name)).catch(()=>setName('预览成员'));};update();window.addEventListener('cockpit-profile',update);return()=>window.removeEventListener('cockpit-profile',update);},[]);return name?<><span>预览：{name}</span><button onClick={()=>{sessionStorage.removeItem('cockpit-profile');window.dispatchEvent(new Event('cockpit-profile'));}}>退出预览</button></>:null;}


function OptimizationCount(){
 const [count,setCount]=useState(0);
 useEffect(()=>{let active=true;
 const load=()=>{void api<{count:number}>('/cockpit/commerce/optimize/count').then(r=>{if(active)setCount(r.count);}).catch(()=>{if(active)setCount(0);});};
 load();window.addEventListener('commerce-opt-updated',load);window.addEventListener('cockpit-profile',load);
 return()=>{active=false;window.removeEventListener('commerce-opt-updated',load);window.removeEventListener('cockpit-profile',load);};},[]);
 return count>0?<small className="badge warn" aria-label={count+' 条要处理'}>{count}</small>:null;
}
