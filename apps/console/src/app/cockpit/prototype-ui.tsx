'use client';
import Link from 'next/link';
import {AmountChart} from './amount-chart';
import {useState,useRef,useEffect,useId,type ReactNode} from 'react';
import styles from './cockpit.module.css';
export const money=(v:number|null|undefined,currency='PHP')=>v==null?'暂缺数据':new Intl.NumberFormat('zh-CN',{style:'currency',currency}).format(v/100);
export const percent=(v:number|null|undefined)=>v==null?'—':`${(v*100).toFixed(2)}%`;
export function Metric({title,value,hint,href,onClick,formula,main=false}:{title:string;value:ReactNode;hint:string;formula?:string;href?:string;onClick?:()=>void;main?:boolean}){
 const [open,setOpen]=useState(false),[pinned,setPinned]=useState(false);
 const root=useRef<HTMLDivElement>(null),id=useId();
 const [alignLeft,setAlignLeft]=useState(false);
 const show=()=>{
  const bounds=root.current?.getBoundingClientRect();
  setAlignLeft(!!bounds&&bounds.right<Math.min(300,window.innerWidth*.7));
  setOpen(true);
 };
 const close=()=>{setOpen(false);setPinned(false);};
 useEffect(()=>{
  if(!open&&!pinned)return;
  const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))close();};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')close();};
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
  return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
 },[open,pinned]);
 const body=<><span onMouseEnter={show} onMouseLeave={()=>setOpen(false)}>{title}</span><strong>{value}</strong>{hint&&<small>{hint}</small>}</>;
 const className=`${styles.metric} ${main?styles.metricMain:''}`;
 const card=href?<Link className={className} href={href}>{body}</Link>:onClick?<button type="button" className={className} onClick={onClick}>{body}</button>:<div className={className}>{body}</div>;
 return formula?<div ref={root} className={styles.formulaCard}>{card}<span className={styles.formula} onMouseEnter={show} onMouseLeave={()=>setOpen(false)}><button type="button" aria-label={title+'计算说明'} aria-expanded={open||pinned} aria-describedby={open||pinned?id:undefined} onFocus={show} onBlur={close} onClick={()=>{if(pinned)close();else setPinned(true);}}>ⓘ</button>{(open||pinned)&&<span id={id} role="tooltip" className={alignLeft?styles.alignLeft:undefined}>{formula}</span>}</span></div>:card;
}
export function Panel({title,actions,children}:{title?:string;actions?:ReactNode;children:ReactNode}){return <section className={`card ${styles.panel}`}>{title&&<div className={styles.sectionHead}><h2>{title}</h2><div className={styles.actions}>{actions}</div></div>}{children}</section>;}
export function ViewSwitch({view,onChange}:{view:string;onChange:(v:string)=>void}){return <div className={styles.switch} role="group" aria-label="展示方式"><button aria-pressed={view==='cards'} onClick={()=>onChange('cards')}>卡片</button><button aria-pressed={view==='chart'} onClick={()=>onChange('chart')}>图表</button></div>;}
export function Composition({items,currency,href}:{href?:(index:number)=>string;items:[string,number|null][];currency:string}){return <AmountChart items={items} currency={currency} href={href}/>;}
