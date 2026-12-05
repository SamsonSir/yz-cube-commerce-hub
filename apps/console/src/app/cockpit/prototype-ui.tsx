'use client';
import Link from 'next/link';
import {AmountChart} from './amount-chart';
import type {ReactNode} from 'react';
import styles from './cockpit.module.css';
export const money=(v:number|null|undefined,currency='PHP')=>v==null?'暂缺数据':new Intl.NumberFormat('zh-CN',{style:'currency',currency}).format(v/100);
export const percent=(v:number|null|undefined)=>v==null?'—':`${(v*100).toFixed(2)}%`;
export function Metric({title,value,hint,href,onClick,main=false}:{title:string;value:ReactNode;hint:string;href?:string;onClick?:()=>void;main?:boolean}){
 const body=<><span>{title}</span><strong>{value}</strong><small>{hint}</small></>,className=`${styles.metric} ${main?styles.metricMain:''}`;
 return href?<Link className={className} href={href}>{body}</Link>:<button type="button" className={className} onClick={onClick} disabled={!onClick}>{body}</button>;
}
export function Panel({title,actions,children}:{title?:string;actions?:ReactNode;children:ReactNode}){return <section className={`card ${styles.panel}`}>{title&&<div className={styles.sectionHead}><h2>{title}</h2><div className={styles.actions}>{actions}</div></div>}{children}</section>;}
export function ViewSwitch({view,onChange}:{view:string;onChange:(v:string)=>void}){return <div className={styles.switch} role="group" aria-label="展示方式"><button aria-pressed={view==='cards'} onClick={()=>onChange('cards')}>卡片</button><button aria-pressed={view==='chart'} onClick={()=>onChange('chart')}>图表</button></div>;}
export function MetricHelp(){return <details className={styles.help}><summary>指标怎么算？</summary><p>实际销售额＝原始销售额－取消金额－退款金额。同一笔金额不重复扣减；待付款不计销售额。</p><p>营销费用＝站内广告现金花费＋站外 Meta 费用，不包含达人佣金。现金花费已扣除当期实际使用的广告赠金。</p><p>营销费用率＝营销费用÷实际销售额；经营回报＝实际销售额÷营销费用。广告回报使用平台归因销售额，两者不同。</p><p>取消、退款、退货的总比例按订单去重；分项可能重叠。退货以平台返回的退货物流完成记录为准；有效订单为已完成且未退款。</p><p>必要来源未齐时金额显示“暂缺数据”，零销售或零费用时不计算比率。</p></details>;}
export function Composition({items,currency}:{items:[string,number|null][];currency:string}){return <AmountChart items={items} currency={currency}/>;}
