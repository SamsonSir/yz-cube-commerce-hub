'use client';
import Link from 'next/link';
import {useMemo,useRef} from 'react';
import {useRouter} from 'next/navigation';
import type {EChartsOption} from 'echarts';
import {EChart} from './echart';
import styles from './cockpit.module.css';
type Point={date:string;value:number|null;secondary?:number|null};
export function TrendChart({points,label,secondaryLabel,format,axisFormat,href,onDateSelect,showData=true}:{showData?:boolean;points:Point[];label:string;secondaryLabel?:string;format:(n:number|null)=>string;axisFormat?:(n:number)=>string;href?:(date:string)=>string;onDateSelect?:(date:string)=>void}){
 const router=useRouter(),chart=useRef<HTMLDivElement>(null);
 const option=useMemo<EChartsOption>(()=>({
  color:['#7e242c','#8e8982'],aria:{enabled:true,label:{description:label+'趋势'}},legend:{type:'scroll',top:0,textStyle:{fontSize:12,color:'#625d57'}},
  grid:{left:12,right:20,top:52,bottom:18,containLabel:true},
  tooltip:{trigger:'axis',renderMode:'richText',confine:true,valueFormatter:(v:any)=>typeof v==='number'?format(v):'暂缺数据'},
  xAxis:{type:'category',data:points.map(p=>p.date),boundaryGap:points.length===1,axisTick:{show:false},axisLine:{lineStyle:{color:'#ded8cf'}},axisLabel:{fontSize:12,hideOverlap:true,formatter:(s:string)=>s.length===10?s.slice(5):s}},
  yAxis:{type:'value',splitNumber:4,axisLabel:{fontSize:12,formatter:axisFormat??((v:number)=>new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1}).format(v/100))},splitLine:{lineStyle:{color:'#eeeae3',type:'dashed'}}},
  series:[{name:label,type:'line',data:points.map(p=>p.value),connectNulls:false,symbol:'circle',symbolSize:points.length===1?10:6,lineStyle:{width:3},areaStyle:{opacity:.06},emphasis:{focus:'series'}},...(secondaryLabel?[{name:secondaryLabel,type:'line' as const,data:points.map(p=>p.secondary??null),connectNulls:false,symbol:'emptyCircle',symbolSize:6,lineStyle:{width:2,type:'dashed' as const},emphasis:{focus:'series' as const}}]:[])],
 }),[points,label,secondaryLabel,format,axisFormat]);
 return <div ref={chart} className={styles.trend}>{points.length?<EChart option={option} label={`${label}趋势${secondaryLabel?'，对比'+secondaryLabel:''}`} axis={href?'x':undefined} onPointClick={href?i=>{if(points[i]){if(onDateSelect){onDateSelect(points[i].date);return;}const url=href(points[i].date);if(chart.current)window.dispatchEvent(new CustomEvent('cockpit-chart-detail',{detail:{href:url,target:chart.current}}));router.push(url);}}:undefined}/>:<p className="muted">所选期间暂无趋势数据。</p>}
 {href&&<div className={styles.chartLinks}>{points.map(p=>onDateSelect?<button key={p.date} onClick={()=>onDateSelect(p.date)}>{p.date} · {format(p.value)} · 查看各店明细</button>:<Link key={p.date} href={href(p.date)}>{p.date} · {format(p.value)} · 查看订单</Link>)}</div>}
 {showData&&!href&&<details><summary>查看每日数据</summary><div className="table-scroll"><table className={styles.table}><thead><tr><th>日期</th><th>{label}</th>{secondaryLabel&&<th>{secondaryLabel}</th>}</tr></thead><tbody>{points.map(p=><tr key={p.date}><td>{p.date}</td><td>{format(p.value)}</td>{secondaryLabel&&<td>{format(p.secondary??null)}</td>}</tr>)}</tbody></table></div></details>}</div>;
}
