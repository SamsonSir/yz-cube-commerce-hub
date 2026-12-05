'use client';
import {useEffect,useRef,useState} from 'react';
import type {EChartsOption,ECharts} from 'echarts';
export function EChart({option,label,onPointClick}:{option:EChartsOption;label:string;onPointClick?:(index:number)=>void}){
 const host=useRef<HTMLDivElement>(null),instance=useRef<ECharts|null>(null),latest=useRef({option,onPointClick});latest.current={option,onPointClick};
 const [failed,setFailed]=useState(false);
 useEffect(()=>{let active=true,observer:ResizeObserver|undefined;
  void import('./chart-runtime').then(({init})=>{if(!active||!host.current)return;const chart=init(host.current,undefined,{renderer:'svg'});instance.current=chart;
   chart.setOption({...latest.current.option,animation:!matchMedia('(prefers-reduced-motion: reduce)').matches},true);
   chart.on('click',(event:any)=>{if(event.componentType==='series'&&Number.isInteger(event.dataIndex))latest.current.onPointClick?.(event.dataIndex);});
   observer=new ResizeObserver(()=>chart.resize());observer.observe(host.current);
  }).catch(()=>{if(active)setFailed(true);});
  return()=>{active=false;observer?.disconnect();instance.current?.dispose();instance.current=null;};
 },[]);
 useEffect(()=>{instance.current?.setOption({...option,animation:!matchMedia('(prefers-reduced-motion: reduce)').matches},true);},[option]);
 return <>{failed&&<p role="status" className="muted">图表加载失败，可查看下方数据。</p>}<div ref={host} role="img" aria-label={label} data-chart="echarts" style={{height:280,width:'100%',minWidth:0}}/></>;
}
