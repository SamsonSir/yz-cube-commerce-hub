'use client';
import Link from 'next/link';
import {useMemo,useRef} from 'react';
import {useRouter} from 'next/navigation';
import type {EChartsOption} from 'echarts';
import {EChart} from './echart';
import styles from './cockpit.module.css';
type Point={date:string;value:number|null;secondary?:number|null};
export function TrendChart({points,label,secondaryLabel,format,href}:{points:Point[];label:string;secondaryLabel?:string;format:(n:number|null)=>string;href?:(date:string)=>string}){
 const router=useRouter(),chart=useRef<HTMLDivElement>(null);
 const option=useMemo<EChartsOption>(()=>({
  color:['#7e242c','#8e8982'],aria:{enabled:true,label:{description:label+'趋势，可在下方每日数据表查看金额'}},legend:{type:'scroll',top:0,textStyle:{fontSize:12,color:'#625d57'}},
  grid:{left:12,right:20,top:52,bottom:18,containLabel:true},
  tooltip:{trigger:'axis',renderMode:'richText',confine:true,valueFormatter:(v:any)=>typeof v==='number'?format(v):'暂缺数据'},
  xAxis:{type:'category',data:points.map(p=>p.date),boundaryGap:points.length===1,axisTick:{show:false},axisLine:{lineStyle:{color:'#ded8cf'}},axisLabel:{fontSize:12,hideOverlap:true,formatter:(s:string)=>s.length===10?s.slice(5):s}},
  yAxis:{type:'value',splitNumber:4,axisLabel:{fontSize:12,formatter:(v:number)=>new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1}).format(v/100)},splitLine:{lineStyle:{color:'#eeeae3',type:'dashed'}}},
  series:[{name:label,type:'line',data:points.map(p=>p.value),connectNulls:false,symbol:'circle',symbolSize:points.length===1?10:6,lineStyle:{width:3},areaStyle:{opacity:.06},emphasis:{focus:'series'}},...(secondaryLabel?[{name:secondaryLabel,type:'line' as const,data:points.map(p=>p.secondary??null),connectNulls:false,symbol:'emptyCircle',symbolSize:6,lineStyle:{width:2,type:'dashed' as const},emphasis:{focus:'series' as const}}]:[])],
 }),[points,label,secondaryLabel,format]);
 return <div ref={chart} className={styles.trend}>{points.length?<EChart option={option} label={`${label}趋势${secondaryLabel?'，对比'+secondaryLabel:''}`} onPointClick={href?i=>{if(points[i]){const url=href(points[i].date);if(chart.current)window.dispatchEvent(new CustomEvent('cockpit-chart-detail',{detail:{href:url,target:chart.current}}));router.push(url);}}:undefined}/>:<p className="muted">所选期间暂无趋势数据。</p>}
 <details><summary>查看每日数据{href?' / 按日期查看订单':''}</summary><div className="table-scroll"><table className={styles.table}><thead><tr><th>日期</th><th>{label}</th>{secondaryLabel&&<th>{secondaryLabel}</th>}</tr></thead><tbody>{points.map(p=><tr key={p.date}><td>{href?<Link className={styles.link} href={href(p.date)}>{p.date}</Link>:p.date}</td><td>{format(p.value)}</td>{secondaryLabel&&<td>{format(p.secondary??null)}</td>}</tr>)}</tbody></table></div></details></div>;
}
