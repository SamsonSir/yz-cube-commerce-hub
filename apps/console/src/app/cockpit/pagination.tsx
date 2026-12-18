'use client';
import {useEffect,useState} from 'react';
import styles from './cockpit.module.css';
export function useTablePagination(total:number,resetKey:string){
 const [requested,setPage]=useState(1),[pageSize,setSize]=useState(20);
 const pages=Math.max(1,Math.ceil(total/pageSize)),page=Math.min(Math.max(1,requested),pages);
 useEffect(()=>setPage(1),[resetKey]);
 useEffect(()=>{setPage(n=>Math.min(Math.max(1,n),pages));},[pages]);
 const setPageSize=(size:number)=>{if(![10,20,50,100].includes(size))return;setSize(size);setPage(1);};
 return {page,pages,pageSize,setPage,setPageSize,start:(page-1)*pageSize,end:page*pageSize};
}
export function Pagination({total,page,pageSize,setPage,setPageSize}:{total:number;page:number;pageSize:number;setPage:(page:number)=>void;setPageSize:(size:number)=>void}){
 const pages=Math.max(1,Math.ceil(total/pageSize)),[jump,setJump]=useState('');
 useEffect(()=>setJump(''),[page,pageSize,total]);
 if(total<=10)return null;
 const visible=Array.from({length:pages},(_,i)=>i+1).filter(n=>n===1||n===pages||Math.abs(n-page)<=2);
 return <div className={styles.pagination}><span className={styles.pageTotal}>共 {total} 条</span><div className={styles.pageControls}>
 <label>每页<select aria-label="每页条数" value={pageSize} onChange={e=>setPageSize(Number(e.target.value))}>{[10,20,50,100].map(n=><option key={n} value={n}>{n} 条</option>)}</select></label>
 {pages>1&&<nav aria-label="表格分页"><button type="button" aria-label="上一页" disabled={page<=1||!total} onClick={()=>setPage(page-1)}>‹</button>{visible.map((n,i)=><span key={n}>{i>0&&n-visible[i-1]>1&&<span className={styles.pageEllipsis}>…</span>}<button type="button" aria-label={`第 ${n} 页`} aria-current={n===page?'page':undefined} disabled={!total} onClick={()=>setPage(n)}>{n}</button></span>)}<button type="button" aria-label="下一页" disabled={page>=pages||!total} onClick={()=>setPage(page+1)}>›</button></nav>}
 {pages>7&&<form onSubmit={e=>{e.preventDefault();const n=Number(jump);if(Number.isInteger(n)&&n>=1&&n<=pages&&total)setPage(n);}}><label>前往<input aria-label="跳转页码" type="number" min={1} max={pages} step={1} value={jump} disabled={!total} placeholder={String(page)} onChange={e=>setJump(e.target.value)} required/>页</label><button type="submit" disabled={!total}>确定</button></form>}
 </div></div>;
}
