'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {api,errorMessage} from '@/lib/api';
import {Button} from '@/components/ui/button';
import type {Alert,Campaign} from './workbench';
import {money} from './prototype-ui';
import {alertTime,priorityLabel} from './alert-priority';
import styles from './alert-review.module.css';

type PendingEdit={id:string;campaignId:string;connectionId:string;status:string};
const types:Record<string,string>={manual:'手动广告',auto:'自动广告',gms:'全店推广'};
type GmsItem={id:number;name:string;image:string|null;spend?:number|null;gmv?:number|null;orders?:number|null};
export function CampaignIdentity({alert,href}:{alert:Alert;href:string}){
 const [broken,setBroken]=useState(false);
 const platformId=alert.campaignId.split(':').at(-1)||alert.campaignId;
 const ids=alert.productIds||[];
 return <div className={styles.identity}>
  {alert.productImage&&!broken&&<img className={styles.photo} src={alert.productImage} alt="" width={46} height={46} loading="lazy" onError={()=>setBroken(true)}/>}
  <div><Link href={href} className={styles.campaign}>{alert.campaignName||'广告计划 '+platformId}</Link>
   <div className={styles.meta}><span>{alert.shop}</span>{alert.campaignType&&types[alert.campaignType]&&<span>{types[alert.campaignType]}</span>}</div>
   <div className={styles.ids}>计划 {platformId}{ids.length>0&&<span> · 商品 {ids[0]}{ids.length>1?' 等 '+ids.length+' 件':''}</span>}</div>
  </div>
 </div>;
}

export function AlertReview({alert,href,canManage,canAdjust,adjustNote,busy,feedback,draft,onDraft,onHandle,onClose,onPlatform,onReconcile}:{
 alert:Alert;href:string;canManage:boolean;canAdjust:boolean;adjustNote?:string;busy:boolean;feedback?:string;draft:string;
 onDraft:(note:string)=>void;onHandle:(note:string)=>void;onClose:()=>void;onPlatform:(c:Campaign,field:string,value:number,requestId:string)=>Promise<{ok:boolean;summary?:string}>;onReconcile:(e:PendingEdit)=>void;
}){
 const [note,setNote]=useState(draft);
 const [reading,setReading]=useState(false),[platformHint,setPlatformHint]=useState(''),[pending,setPending]=useState<PendingEdit>();
 const [editing,setEditing]=useState<Campaign>();
 const [requestId,setRequestId]=useState('');
 const [gmsItems,setGmsItems]=useState<GmsItem[]|null>(null);
 const [gmsLoading,setGmsLoading]=useState(false);
 const [gmsError,setGmsError]=useState('');
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 useEffect(()=>{
  if(alert.campaignType!=='gms'||!alert.connectionId)return;
  const platformId=alert.campaignId.split(':').at(-1)||alert.campaignId;
  if(!/^\d{1,15}$/.test(platformId))return;
  const controller=new AbortController();
  setGmsLoading(true);setGmsError('');
  const q=new URLSearchParams({connection:alert.connectionId,from:alert.date,to:alert.date});
  void api<Campaign>(`/cockpit/campaigns/${platformId}?${q}`,{signal:controller.signal}).then(detail=>{
   if(controller.signal.aborted)return;
   const products=(detail.products||[]).filter(p=>(p.spend??0)>0);
   products.sort((a,b)=>{
    const aRoi=a.spend&&a.gmv!=null?a.gmv/a.spend:0;
    const bRoi=b.spend&&b.gmv!=null?b.gmv/b.spend:0;
    const aLow=aRoi<6?1:0,bLow=bRoi<6?1:0;
    if(aLow!==bLow)return bLow-aLow;
    return (b.spend??0)-(a.spend??0);
   });
   setGmsItems(products.slice(0,3));
  }).catch(e=>{
   if(!controller.signal.aborted)setGmsError(errorMessage(e));
  }).finally(()=>{
   if(!controller.signal.aborted)setGmsLoading(false);
  });
  return ()=>controller.abort();
 },[alert.campaignId,alert.campaignType,alert.connectionId,alert.date]);
 async function choosePlatform(){
  const controller=new AbortController();request.current=controller;setReading(true);setPlatformHint('');
  try{
   const q=new URLSearchParams({shop:alert.shop,currency:alert.currency,period:'today'});
   const data=await api<{campaigns:Campaign[];edits?:PendingEdit[]}>('/cockpit/workbench?'+q,{signal:controller.signal});
   if(controller.signal.aborted)return;
   const c=data.campaigns.find(row=>row.id===alert.campaignId);
   const outstanding=c&&data.edits?.find(e=>e.connectionId===c.connectionId&&e.campaignId===c.platformId&&['PENDING','UNKNOWN'].includes(e.status));
   if(outstanding){setPending(outstanding);setPlatformHint('上次修改尚待平台确认。');}
   else if(c?.type==='manual'&&(c.budget!=null||c.biddingMethod==='auto'&&c.targetRoas!=null)&&c.status==='ongoing'){setEditing(c);setRequestId(crypto.randomUUID());}
   else setPlatformHint('该计划暂时无法调整，请检查投放状态和出价方式。');
  }catch(e){if(!controller.signal.aborted)setPlatformHint(errorMessage(e));}
  finally{if(!controller.signal.aborted)setReading(false);}
 }
 const history=alert.history||[],trigger=history[0];
 const currentSpend=alert.latestSpend??alert.spend;
 const currentRoas=alert.latestRoas??alert.roas;
 const currentTarget=alert.targetRoas??trigger?.targetRoas??null;
 const changedSinceTrigger=currentSpend!==alert.spend||currentRoas!==alert.roas;
 const week=alert.weekSummary;
 const diagnosis=week?.roas!=null&&currentRoas!=null
  ?(alert.recoveredAt?{tone:'good',text:`当前 ROI 已回升至 ${currentRoas.toFixed(2)}，已自动恢复正常。`}:week.roas>=6&&currentRoas<6?{tone:'good',text:`近 7 天 ROI 表现正常（${week.roas.toFixed(2)}），今日短时偏低，可先微调或继续观察。`}:week.roas<6?{tone:'warn',text:`近 7 天 ROI 也持续偏低（${week.roas.toFixed(2)}），建议及时提高目标 ROI、控预算或排查商品。`}:null)
  :alert.recoveredAt?{tone:'good',text:`该计划后续 ROI 已恢复正常（${new Date(alert.recoveredAt).toLocaleString('zh-CN',{hour12:false})} 自动消警）。`}:null;
 return <div className={styles.review}>
  <CampaignIdentity alert={alert} href={href}/>
  <section className={styles.signal}>
   <div className={styles.signalHead}><h3>触发原因与实时表现</h3><span>{alert.recoveredAt?'已自动恢复':alert.suppressed?'已归档':`${priorityLabel(alert.severity)}优先级`}</span></div>
   <ul>{(alert.reasons.length?alert.reasons:history[0]?.reasons||[]).map(reason=><li key={reason}>{reason}</li>)}</ul>
   <div className={styles.metrics}>
    <div><span>当前花费</span><strong>{money(currentSpend,alert.currency)}</strong></div>
    <div><span>当前广告 ROI</span><strong>{currentRoas?.toFixed(2)??'—'}</strong></div>
    {currentTarget!=null&&<div><span>计划目标 ROI</span><strong>{currentTarget.toFixed(2)}</strong></div>}
    {trigger?.minRoas!=null&&<div><span>最低 ROI 预警线</span><strong>{trigger.minRoas}</strong></div>}
    {trigger?.minSpend!=null&&<div><span>起报最低花费</span><strong>{money(trigger.minSpend,alert.currency)}</strong></div>}
    {trigger?.spendLimit!=null&&<div><span>花费提醒上限</span><strong>{money(trigger.spendLimit,alert.currency)}</strong></div>}
    <div><span>触发时间</span><time>{alertTime(alert)}</time></div>
   </div>
   {changedSinceTrigger&&<p className={styles.initialLine}>首次触发时：花费 {money(alert.spend,alert.currency)} · ROI {alert.roas?.toFixed(2)??'—'}</p>}
   {week&&(week.spend!=null||week.roas!=null)&&<div className={styles.weekBox}>
    <div className={styles.weekHead}><strong>近 7 天基准对照</strong><span>{week.from} 至 {week.to}</span></div>
    <div className={styles.metrics} style={{borderTop:0,paddingTop:0}}>
     <div><span>7 天总花费</span><strong>{money(week.spend,alert.currency)}</strong></div>
     <div><span>7 天归因成交</span><strong>{money(week.gmv,alert.currency)}</strong></div>
     <div><span>7 天广告 ROI</span><strong>{week.roas?.toFixed(2)??'—'}</strong></div>
     {week.orders!=null&&<div><span>7 天归因订单</span><strong>{week.orders}</strong></div>}
    </div>
   </div>}
   {diagnosis&&<p className={`${styles.diagnosis} ${diagnosis.tone==='warn'?styles.diagnosisWarn:styles.diagnosisGood}`}>{diagnosis.text}</p>}
   {history.length>1&&<details className={styles.history}><summary>查看后续变化（{history.length-1}）</summary><ol>{history.slice(1).map((h,i)=><li key={i}><time>{new Date(h.at).toLocaleString('zh-CN',{hour12:false})}</time> {h.reasons.join('、')||'触发条件已恢复'}{h.roas!=null&&<> · ROI {h.roas.toFixed(2)}</>}{h.minRoas!=null&&<> · 最低 ROI {h.minRoas}</>}{h.spend!=null&&<> · 花费 {money(h.spend,alert.currency)}</>}</li>)}</ol></details>}
  </section>
  {alert.campaignType==='gms'&&<section className={styles.burnSection}>
   <div className={styles.signalHead}><h3>全店消耗偏高商品（Top 3）</h3><span>按低 ROI 与花费排序</span></div>
   {gmsLoading&&<p className="muted" role="status">正在读取全店推广商品明细…</p>}
   {!gmsLoading&&gmsError&&<p className="muted">暂未读取到商品明细：{gmsError}</p>}
   {!gmsLoading&&!gmsError&&gmsItems&&gmsItems.length===0&&<p className="muted">当日暂无有消耗的单品明细。</p>}
   {!gmsLoading&&gmsItems&&gmsItems.length>0&&<div className={styles.burnList}>
    {gmsItems.map(item=>{
     const itemRoas=item.spend&&item.gmv!=null?item.gmv/item.spend:null;
     return <div key={item.id} className={styles.burnRow}>
      {item.image?<img className={styles.burnThumb} src={item.image} alt="" width={40} height={40} loading="lazy"/>:<span className={styles.burnThumbEmpty}>无图</span>}
      <div style={{minWidth:0}}>
       <div className={styles.burnName} title={item.name}>{item.name}</div>
       <div className={styles.burnSub}>商品 {item.id}{item.orders!=null?` · ${item.orders} 单`:''}</div>
      </div>
      <div className={styles.burnMetrics}>
       <span>花费 <strong>{money(item.spend,alert.currency)}</strong></span>
       <span className={itemRoas==null||itemRoas<6?styles.burnBad:undefined}>ROI {itemRoas==null?'—':itemRoas.toFixed(2)}</span>
      </div>
     </div>;
    })}
   </div>}
   <p className="muted">全店推广暂不支持接口单独踢品，可前往虾皮卖家中心 → Shop GMV Max 移除上述低效商品。</p>
  </section>}
  {!alert.handled&&canManage&&!canAdjust&&<p>{adjustNote}</p>}
  {!alert.handled&&canManage&&canAdjust&&<section className={styles.resolve}>
   {editing&&<h3>虾皮投放设置</h3>}
   {!editing&&<div className={styles.platform}><button type="button" className={styles.textButton} disabled={reading||busy} onClick={pending?()=>onReconcile(pending):choosePlatform}>{pending?'核对上次平台修改':reading?'正在读取平台设置…':'调整目标 ROI 或预算'}</button>{platformHint&&<span role="status">{platformHint}</span>}</div>}
   {editing&&<form className={styles.resolve} onSubmit={async e=>{
    e.preventDefault();const fields=new FormData(e.currentTarget);
    const result=await onPlatform(editing,String(fields.get('field')),Number(fields.get('value')),requestId);
    if(result.ok){
     setEditing(undefined);
     if(result.summary){
      setNote(prev=>{
       const trimmed=prev.trim();
       const next=!trimmed?result.summary!:trimmed.includes(result.summary!)?prev:`${trimmed}；${result.summary!}`;
       onDraft(next);
       return next;
      });
     }
    }
   }}>
    <label>修改项目<select name="field" defaultValue={editing.biddingMethod==='auto'&&editing.targetRoas!=null?'targetRoas':'budget'}>
     {editing.biddingMethod==='auto'&&editing.targetRoas!=null&&<option value="targetRoas">目标 ROI</option>}
     {editing.budget!=null&&<option value="budget">预算（{editing.currency}）</option>}
    </select></label>
    <p>当前目标 ROI {editing.targetRoas??'—'} · 当前预算 {editing.budget===0?'不限额':money(editing.budget,editing.currency)}</p>
    <label>新的数值<input name="value" type="number" step="0.01" min="0" required/></label>
    <label><input type="checkbox" required/>已核对店铺和计划，确认同步到虾皮（预算填 0 表示不限额）</label>
    <div className={styles.footer}><Button type="button" variant="outline" disabled={busy} onClick={()=>setEditing(undefined)}>取消调整</Button><Button disabled={busy} type="submit">保存投放设置</Button></div>
   </form>}
  </section>}
  {alert.handled?<section className={styles.result}><h3>处理结果</h3><p>{alert.handled.note}</p><small>{alert.handled.by} · {new Date(alert.handled.at).toLocaleString('zh-CN',{hour12:false})}</small></section>:canManage&&<form className={styles.resolve} onSubmit={e=>{e.preventDefault();if(note.trim())onHandle(note.trim());}}>
   <label htmlFor="alert-resolution">处理结果</label>
   <textarea id="alert-resolution" name="note" value={note} rows={3} maxLength={500} required placeholder="例如：已提高目标 ROI 至 10，继续观察 2 小时" onChange={e=>{setNote(e.target.value);onDraft(e.target.value);}}/>
   <p className="muted">标记已处理或调整投放设置后，将自动进入冷却观察期，避免短时间内重复刷屏。</p>

   {feedback&&<p role="status">{feedback}</p>}
   <div className={styles.footer}><Button type="button" variant="outline" onClick={onClose} disabled={busy}>取消</Button><Button type="submit" disabled={busy||!note.trim()}>标记已处理</Button></div>
  </form>}
 </div>;
}
