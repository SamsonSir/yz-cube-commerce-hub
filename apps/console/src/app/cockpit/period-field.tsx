'use client';
import {periodRange,periods,type WorkspaceFilters} from './workspace-filters';
import styles from './cockpit.module.css';

export function rangeLabel(from:string,to:string){
 const short=(value:string)=>value.slice(5).replace('-','/');
 if(from===to)return from;
 return from.slice(0,4)===to.slice(0,4)?from.slice(0,4)+'/'+short(from)+'–'+short(to):from+' 至 '+to;
}
export function PeriodField({filters,choosePeriod}:{filters:WorkspaceFilters;choosePeriod:(p:string)=>void}){
 const {period,from,to}=filters;
 return <div className={styles.periodField}><label>时间<select aria-label="时间范围" value={period} onChange={e=>choosePeriod(e.target.value)}>
 {periods.map(([id,label])=>{const dates=id===period?{from,to}:periodRange(id);
 return <option key={id} value={id}>{id==='custom'&&period!==id?label:label+'（'+rangeLabel(dates.from,dates.to)+'）'}</option>;})}</select></label>
 </div>;
}
