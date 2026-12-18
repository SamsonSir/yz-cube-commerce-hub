'use client';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useMemo} from 'react';
import type {EChartsOption} from 'echarts';
import {EChart} from './echart';
import styles from './cockpit.module.css';
export function AmountChart({items,currency,href}:{href?:(index:number)=>string;items:[string,number|null][];currency:string}){
 const router=useRouter();
 const format=(v:number|null)=>v===null?'待核对':new Intl.NumberFormat('zh-CN',{style:'currency',currency}).format(v/100);
 const option=useMemo<EChartsOption>(()=>({color:['#7e242c'],aria:{enabled:true,label:{description:items.map(([name,v])=>name+' '+format(v)).join('；')}},grid:{left:4,right:110,top:12,bottom:24,containLabel:true},
  tooltip:{trigger:'item',renderMode:'richText',confine:true,valueFormatter:(v:any)=>format(typeof v==='number'?v:null)},
  xAxis:{type:'value',show:false},yAxis:{type:'category',inverse:true,data:items.map(([name])=>name),axisLine:{show:false},axisTick:{show:false},axisLabel:{fontSize:13,color:'#34312e'}},
  series:[{type:'bar',barMaxWidth:24,data:items.map(([,v])=>v),itemStyle:{borderRadius:[0,4,4,0]},label:{show:true,position:'right',fontSize:12,color:'#34312e',formatter:(p:any)=>format(typeof p.value==='number'?p.value:null)}}],
 }),[items,currency]);
 return <><EChart option={option} label={`${currency}金额对比`} axis={href?'y':undefined} onPointClick={href?i=>{if(items[i])router.push(href(i));}:undefined}/>{items.some(([,v])=>v===null)&&<p className={styles.inlineNote}>{items.filter(([,v])=>v===null).map(([name])=>name).join('、')}待核对</p>}{href&&<div className={styles.chartLinks}>{items.map(([name,v],i)=><Link key={name} href={href(i)}>{name} · {format(v)}</Link>)}</div>}{!href&&<details className={styles.help}><summary>查看金额</summary><dl className={styles.details}>{items.map(([name,v])=><div key={name} style={{display:'contents'}}><dt>{name}</dt><dd>{format(v)}</dd></div>)}</dl></details>}</>;
}
