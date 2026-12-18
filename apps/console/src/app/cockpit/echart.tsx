'use client';
import {useEffect,useRef,useState} from 'react';
import type {EChartsOption,ECharts} from 'echarts';
export function EChart({option,label,onPointClick,axis}:{axis?:'x'|'y';option:EChartsOption;label:string;onPointClick?:(index:number)=>void}){
 const host=useRef<HTMLDivElement>(null),instance=useRef<ECharts|null>(null),latest=useRef({option,onPointClick,axis});latest.current={option,onPointClick,axis};
 const [failed,setFailed]=useState(false);
 useEffect(()=>{let active=true,observer:ResizeObserver|undefined;
  void import('./chart-runtime').then(({init})=>{if(!active||!host.current)return;const chart=init(host.current,undefined,{renderer:'svg'});instance.current=chart;
   chart.setOption({...latest.current.option,animation:!matchMedia('(prefers-reduced-motion: reduce)').matches},true);
   chart.on('click',(event:any)=>{if(!latest.current.axis&&event.componentType==='series'&&Number.isInteger(event.dataIndex))latest.current.onPointClick?.(event.dataIndex);});
   chart.getZr().on('click',event=>{
    const {axis,onPointClick}=latest.current;if(!axis||!onPointClick)return;
    const category=axis==='x'?0:1;
    const point=[event.offsetX,event.offsetY];
    const span=(chart.convertToPixel({gridIndex:0},[0,0]) as number[]);if(!span)return;
    // Include the category label and zero-length bars as click targets.
    if(!chart.containPixel({gridIndex:0},point)){
     if(axis==='x'||point[0]>span[0])return;
     point[0]=span[0]+1;if(!chart.containPixel({gridIndex:0},point))return;
    }
    const index=(chart.convertFromPixel({gridIndex:0},point) as number[])[category];
    if(Number.isInteger(index))onPointClick(index);
   });
   observer=new ResizeObserver(()=>chart.resize());observer.observe(host.current);
  }).catch(()=>{if(active)setFailed(true);});
  return()=>{active=false;observer?.disconnect();instance.current?.dispose();instance.current=null;};
 },[]);
 useEffect(()=>{instance.current?.setOption({...option,animation:!matchMedia('(prefers-reduced-motion: reduce)').matches},true);},[option]);
 return <>{failed&&<p role="status" className="muted">图表加载失败，请刷新重试。</p>}<div ref={host} role="img" aria-label={label} data-chart="echarts" style={{height:280,width:'100%',minWidth:0}}/></>;
}
