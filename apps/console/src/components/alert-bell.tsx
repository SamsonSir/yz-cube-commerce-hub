'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {api,errorMessage} from '@/lib/api';
import styles from './alert-bell.module.css';
type Notice={id:string;title:string;shop:string;date:string;source:string;read:boolean;reason:string;spend?:number|null;roas?:number|null;currency?:string};
type Inbox={collection?:{shop:string;state:string;at:string;message:string}[];unread:number;items:Notice[]};
export function AlertBell({icon}:{icon:React.ReactNode}){
 const router=useRouter();
 const [data,setData]=useState<Inbox|null>(null),[open,setOpen]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{
  let current=true,version=0;
  const load=async()=>{const request=++version;try{const next=await api<Inbox>('/cockpit/inbox');if(current&&request===version){setData(next);setError('');}}catch(e){if(current&&request===version){setData(null);setError(errorMessage(e));}}};
  const profile=()=>{setOpen(false);setData(null);void load();};
  void load();const timer=setInterval(load,60000);
  window.addEventListener('cockpit-profile',profile);window.addEventListener('cockpit-alerts-updated',load);window.addEventListener('focus',load);
  return()=>{current=false;clearInterval(timer);window.removeEventListener('cockpit-profile',profile);window.removeEventListener('cockpit-alerts-updated',load);window.removeEventListener('focus',load);};
 },[]);
 async function visit(n:Notice){
  if(busy)return;setBusy(true);
  try{
   await api('/cockpit/inbox/read',{method:'POST',body:JSON.stringify({id:n.id})});
   const q=new URLSearchParams({notification:n.id,shop:n.shop,from:n.date,to:n.date,period:'custom',market:'',currency:'',source:n.source});
   setOpen(false);window.dispatchEvent(new Event('cockpit-alerts-updated'));
   const href='/cockpit/alerts?'+q;
   if(location.pathname==='/cockpit/alerts')location.assign(href);
   else router.push(href);
  }catch(e){setError(errorMessage(e));setBusy(false);}
 }
 const problems=data?.collection??[];
 const count=(data?.unread??0)+problems.length;
 return <div className={styles.root} onMouseEnter={()=>setOpen(true)} onMouseLeave={()=>setOpen(false)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false);}} onKeyDown={e=>{if(e.key==='Escape'){setOpen(false);e.currentTarget.querySelector('button')?.focus();}}}>
  <button className={styles.bell} aria-label={'预警通知'+(data?'，'+data.unread+' 条未读，'+problems.length+' 家店铺费用异常':'')} aria-expanded={open} onClick={()=>setOpen(true)}>{icon}{!!count&&<span>{count}</span>}</button>
  {open&&<section className={styles.panel} aria-label="预警通知"><strong>预警通知</strong>
   {error&&<p role="alert">{error}</p>}
   {!error&&!data&&<p role="status">正在读取…</p>}{data&&!data.items.length&&!problems.length&&<p>暂无待处理预警</p>}
   <ul>{problems.map((p,i)=><li key={p.shop+i}><button onClick={()=>{setOpen(false);location.assign(p.state==='offline'?'/cockpit/shops/ziniao-login':'/cockpit/marketing?'+new URLSearchParams({shop:p.shop,period:'today'}));}}>
    <b>{p.shop} · 费用采集</b><small>{p.message} · {new Date(p.at).toLocaleString('zh-CN')}</small>
    <small>{p.state==='offline'?'查看自动恢复设置':p.state==='login'?'请在服务器紫鸟窗口完成虾皮验证':'查看费用明细'}</small>
   </button></li>)}{data?.items.map(n=><li key={n.id}><button disabled={busy} onClick={()=>void visit(n)}><b>{n.title}</b><small>{n.read?'已读':'未读'} · {n.shop} · {n.date}{n.spend!=null&&n.currency?` · 花费 ${n.currency} ${(n.spend/100).toFixed(2)}`:''}{n.roas!=null?` · ROI ${n.roas.toFixed(2)}`:''}</small><small>{n.reason}</small></button></li>)}</ul>
   <Link href="/cockpit/alerts" onClick={()=>setOpen(false)}>打开预警中心</Link></section>}
 </div>;
}
