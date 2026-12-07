'use client';
import {useEffect,useState} from 'react';
import {api,errorMessage} from '@/lib/api';
import styles from './cockpit.module.css';

type RecordRow={id:string;createdAt:string;target:string;action:string;result:string};
type Connection={id:string;shopId:string;shopName:string|null;appId:string};
const operations:Record<string,string>={AUTH_START:'发起授权',AUTH_COMPLETE:'保存授权',SHOP_VERIFY:'检查连接',TOKEN_REFRESH:'续期',COST_SOURCE_VERIFY:'核对费用连接'};
const results:Record<string,string>={SUCCESS:'成功',OK:'成功',PENDING:'等待平台确认',TOKEN_SAVED:'已保存',FAILED:'未通过'};
export function ShopAuthorizationLog({apps,connections}:{apps:{id:string;name:string}[];connections:Connection[]}){
 const [page,setPage]=useState(1),[revision,reload]=useState(0);
 const [rows,setRows]=useState<RecordRow[]|null>(null),[error,setError]=useState('');
 useEffect(()=>{
  let active=true;setRows(null);setError('');
  void api<RecordRow[]>('/audit-logs?scope=authorization&page='+page)
   .then(list=>{if(active)setRows(list);}).catch(e=>{if(active)setError(errorMessage(e));});
  return ()=>{active=false;};
 },[page,revision]);
 return <>
  <p className="muted">按时间从新到旧排列。发起授权时，店铺由店主在 Shopee 确认。</p>
  {error?<p role="alert">{error}</p>:rows===null?<p role="status">正在读取…</p>:rows.length===0?<p>本页没有授权记录。</p>:<div className="table-scroll"><table className={styles.table}>
   <thead><tr><th>时间</th><th>店铺 / 应用</th><th>操作</th><th>结果</th></tr></thead>
   <tbody>{rows.slice(0,25).map(r=>{
    const connection=connections.find(c=>r.action==='COST_SOURCE_VERIFY'?c.shopId===r.target:c.id===r.target);
    const app=apps.find(a=>a.id===(connection?.appId??r.target));
    return <tr key={r.id}><td>{new Date(r.createdAt).toLocaleString('zh-CN',{hour12:false})}</td><td>{connection?.shopName||connection?.shopId||app?.name||r.target}{connection&&app&&r.action!=='COST_SOURCE_VERIFY'&&<small>{app.name}</small>}</td><td>{operations[r.action]}</td><td>{results[r.result]||('未完成（'+r.result+'）')}</td></tr>;
   })}</tbody>
  </table></div>}
  <div className={styles.actions}><button className="btn btn-outline" disabled={page===1} onClick={()=>setPage(page-1)}>上一页</button><span>第 {page} 页</span><button className="btn btn-outline" disabled={!rows||rows.length<=25} onClick={()=>setPage(page+1)}>下一页</button><button className="btn btn-outline" onClick={()=>reload(n=>n+1)}>刷新记录</button></div>
 </>;
}
