'use client';
import {useState} from 'react';
import {ProductImage} from './product-image';
import Link from 'next/link';
import {useSortedTable} from './sortable';
import {Pagination} from './pagination';
import type {Campaign,Rule,Alert} from './workbench';
import {Metric,Panel,money} from './prototype-ui';
import {priorityLabel,priorityGuide,alertTime} from './alert-priority';
import {CampaignIdentity} from './alert-review';
import {campaignStatusLabel} from './ad-detail-view';
import {isActiveCampaign} from './campaign-picker';
import styles from './cockpit.module.css';
const ratio=(n:number|null|undefined)=>n==null?'—':n.toFixed(2);
type PendingEdit={id:string;campaignId:string;connectionId:string;field:string;value:number;status:string;message?:string};
type Common={pageSize:number;setPageSize:(n:number)=>void;page:number;pages:number;setPage:(n:number)=>void;link:(s:string,id?:string,overrides?:Record<string,string>)=>string};
export const adStatusOptions=(historical:boolean)=>[['','投放中'],...(historical?[['spent','有花费'],['attributed','有成交']]:[['abnormal','有异常'],['delayed','数据待更新']])];
function PlanProducts({plan}:{plan:Campaign}){
 const [pinned,setPinned]=useState(false);
 const [hover,setHover]=useState(false);
 if(plan.type==='gms')return <span className="muted">全店推广</span>;
 const products=plan.productIds.map(id=>plan.products?.find(item=>item.id===id)||{id,name:'商品 '+id,image:null});
 if(!products.length)return <small>暂无商品信息</small>;
 const preview=products.slice(0,2),rest=products.slice(2);
 return <div className={styles.productPreview}>{preview.map(item=><div className={styles.previewItem} key={item.id}>
 <ProductImage src={item.image} name={item.name} size={30}/><span title={item.name+' · 商品编号 '+item.id}>{item.name}</span></div>)}
 {rest.length>0&&<div className={styles.moreProducts} onMouseEnter={()=>setHover(true)} onMouseLeave={()=>setHover(false)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)){setPinned(false);setHover(false)}}} onKeyDown={e=>{if(e.key==='Escape'){setPinned(false);setHover(false)}}}>
 <button aria-label={'查看其余 '+rest.length+' 个商品'} aria-expanded={pinned||hover} onClick={()=>setPinned(!pinned)}>+{rest.length}</button>
 {(hover||pinned)&&<ul tabIndex={0}>{rest.map(item=><li key={item.id}>{item.name}<small>商品编号 {item.id}</small></li>)}</ul>}</div>}</div>;
}
export function AdMonitorView({all,campaigns,ruleFor,onRule,onEditPlatform,pendingEditFor,onReconcile,canManage,canEditPlatform,historical,pending,alerts,...p}:Common&{historical:boolean;pending:boolean;alerts:number;all:Campaign[];campaigns:Campaign[];status:string;setStatus:(s:string)=>void;ruleFor:(id:string)=>Rule|undefined;onRule:(c:Campaign)=>void;onEditPlatform:(c:Campaign)=>void;pendingEditFor:(c:Campaign)=>PendingEdit|undefined;onReconcile:(e:PendingEdit)=>void;canManage:boolean;canEditPlatform:boolean}){
 const ongoing=all.filter(c=>isActiveCampaign(c));
 const toggle=(value:string)=>p.setStatus(p.status===value?'':value);
 const currencies=[...new Set(all.map(c=>c.currency))];
 const total=(rows:Campaign[],field:'spend'|'gmv')=>{
  const known=rows.filter(c=>c[field]!=null);
  return {value:known.length?known.reduce((sum,c)=>sum+c[field]!,0):null,count:known.length};
 };
 const totals=currencies.map(currency=>{
  const rows=all.filter(c=>c.currency===currency);
  const paired=rows.filter(c=>c.spend!=null&&c.gmv!=null);
  const spend=total(paired,'spend').value,gmv=total(paired,'gmv').value;
  return {currency,pairedSpend:spend,pairedGmv:gmv,count:rows.length,spend:total(rows,'spend'),gmv:total(rows,'gmv'),paired:paired.length,roas:spend!=null&&spend>0&&gmv!=null?gmv/spend:null};
 });
 const amount=(field:'spend'|'gmv')=>totals.length?totals.map(row=> <span key={row.currency} style={{display:'block'}}>{money(row[field].value,row.currency)}</span>):'—';
 const coverage=(field:'spend'|'gmv'|'roas',fallback:string)=>{
  const notes=totals.flatMap(row=>{
   const count=field==='roas'?row.paired:row[field].count;
   return count<row.count?[row.currency+' '+count+'/'+row.count+' 个计划'+(field==='roas'?'可计算':'有数据')]:[];
  });
  if(pending)notes.push('部分数据待更新');
  return notes.length?notes.join(' · '):fallback;
 };
 const returns=totals.length?totals.map(row=><span key={row.currency} style={{display:'block'}}>{totals.length>1?row.currency+' ':''}{ratio(row.roas)}</span>):'—';
 const showSpendAlert=campaigns.some(c=>ruleFor(c.id)?.spendLimit!=null);
 const table=useSortedTable(campaigns,[
  {label:'广告计划'},{label:'店铺'},{label:'关联商品'},{label:historical?'当前状态':'状态'},{key:'spend',label:historical?'期间花费':'今天花费',value:c=>c.spend},
  {label:'归因订单',value:c=>c.attributedOrders??null},{label:'归因销售额',value:c=>c.gmv},{key:'广告回报',label:'广告 ROI',value:c=>c.roas},{label:historical?'当前平台预算':'平台预算',value:c=>c.budget},
  ...(showSpendAlert?[{label:'花费预警线',value:(c:Campaign)=>ruleFor(c.id)?.spendLimit}]:[]),{label:'操作'},
 ],{parameter:'sortAds',initial:'spend',resetPage:()=>p.setPage(1)});
 const adjustTooltip=(c:Campaign)=>{
  if(!canEditPlatform)return '编辑投放草稿';
  if(c.type==='gms')return '全店推广暂不支持接口直调，请前往虾皮卖家中心修改';
  if(c.type==='auto')return '自动广告暂不支持接口直调，请前往虾皮卖家中心修改';
  if(c.budget===null&&!(c.biddingMethod==='auto'&&c.targetRoas!=null))return '暂未取得该计划的平台投放设置';
  return '直接调整预算或目标 ROI';
 };
 return <>{historical?<div className={styles.metrics}><Metric title="广告花费" value={amount('spend')} hint={coverage('spend','查看有花费的计划')} main onClick={()=>toggle('spent')}/><Metric title="广告带来的销售额" value={amount('gmv')} hint={coverage('gmv','查看有成交的计划')} onClick={()=>toggle('attributed')}/><Metric title="广告 ROI" formula={totals.map(r=>'归因销售额 '+money(r.pairedGmv,r.currency)+' ÷ 计划花费 '+money(r.pairedSpend,r.currency)+' = '+ratio(r.roas)).join('；')} value={returns} hint={coverage('roas','广告销售额 ÷ 花费')}/><Metric title="预警记录" value={alerts+' 条'} hint="查看触发记录和处理结果" href={p.link('alerts',undefined,{status:'all'})}/></div>:<div className={styles.metricsThree}><Metric title="正在投放" value={`${ongoing.length} 条`} hint="查看投放中的计划" onClick={()=>toggle('ongoing')}/><Metric title="需要关注" value={`${ongoing.filter(c=>!!c.riskReasons?.length).length} 条`} hint="查看异常计划" main onClick={()=>p.setStatus(p.status==='abnormal'?'':'abnormal')}/><Metric title="数据延迟" value={`${ongoing.filter(c=>c.spend===null||c.gmv===null).length} 条`} hint="查看数据待更新的计划" onClick={()=>toggle('delayed')}/></div>}
 <p className={styles.inlineNote}>仅列投放中的计划。归因订单可能在多个计划中重复，广告 ROI 按归因销售额与广告花费计算。</p><Panel title="广告计划" actions={historical&&<Link className={styles.link} href={p.link('marketing',undefined,{metric:'adSpend'})}>查看店铺广告总消耗</Link>}>
 <div className="table-scroll"><table className={styles.table}><thead><tr>{table.header}</tr></thead><tbody>{table.sorted.slice((p.page-1)*p.pageSize,p.page*p.pageSize).map(c=>{
  const pendingEdit=canEditPlatform?pendingEditFor(c):undefined;
  const editable=!canEditPlatform||(c.type==='manual'&&(c.budget!==null||(c.biddingMethod==='auto'&&c.targetRoas!=null)));
  return <tr key={c.id}><td className={styles.name}><Link className={styles.link} href={p.link('ads/detail',c.id)}>{c.name}</Link><small>{c.platformId||c.id}{!c.itemsDeferred&&<> · {c.itemsComplete===false?'商品明细未齐':c.productIds.length+' 个商品'}</>}</small></td><td>{c.shop}</td><td className={styles.name}><PlanProducts key={[c.id,c.from,c.to,c.date].join('|')} plan={c}/></td><td><span title={c.type==='gms'&&c.status==='unknown'?'全店推广报表未提供启停状态':undefined} className={'badge '+(c.riskReasons?.length?'bad':isActiveCampaign(c)?'good':'')}>{c.type==='gms'&&c.status==='unknown'&&c.gmsStandalone?'全店投放':campaignStatusLabel(c.status)}</span>{!!c.riskReasons?.length&&<small>{c.riskReasons.join('；')}</small>}</td><td>{money(c.spend,c.currency)}</td><td title="平台归给该计划的订单，跨计划可能重复。缺少日报时显示横线。">{c.attributedOrders??'—'}</td><td>{money(c.gmv,c.currency)}</td><td>{ratio(c.roas)}{c.targetRoas!=null&&<small>目标 ROI {ratio(c.targetRoas)}</small>}</td><td title={c.type==='gms'&&c.budget==null?'全店推广报表未提供预算，无法判断是否限额':undefined}>{c.type==='gms'&&c.budget==null?'—':c.budget===0?'不限额':money(c.budget,c.currency)}</td>{showSpendAlert&&<td>{ruleFor(c.id)?.spendLimit==null?'—':money(ruleFor(c.id)?.spendLimit,c.currency)}<small>{ruleFor(c.id)?.campaignId?'计划规则':ruleFor(c.id)?.shopKey?'店铺规则':'默认规则'}</small></td>}<td className="actions-column"><div className="row-actions"><Link className="btn btn-outline" href={p.link('ads/detail',c.id)}>详情</Link>{canManage&&(pendingEdit?<button className="btn btn-outline" onClick={e=>{e.currentTarget.focus();onReconcile(pendingEdit);}}>核对修改</button>:<button className="btn btn-outline" disabled={!editable} title={adjustTooltip(c)} onClick={e=>{e.currentTarget.focus();onEditPlatform(c);}}>调预算/ROI</button>)}{canManage&&<button className="btn btn-outline" onClick={e=>{e.currentTarget.focus();onRule(c);}}>设置提醒</button>}</div></td></tr>;
 })}</tbody></table>{!campaigns.length&&<p className={styles.empty}>没有符合条件的广告</p>}</div><Pagination {...p} total={campaigns.length}/></Panel></>;
}
export function AlertListView({alerts,onHandle,canManage,...p}:Common&{alerts:Alert[];status:string;onHandle:(a:Alert)=>void;canManage:boolean}){
 const emptyText=p.status==='inactive'?'暂无已停投计划的未处理预警':p.status==='recovered'?'暂无已自动恢复或归档记录':p.status?'暂无预警记录':'暂无待处理预警';
 return <><Panel>
 <div className="table-scroll"><table className={styles.table}><thead><tr>
  <th>广告计划 / 店铺</th><th>触发原因 / 当前表现</th><th className={styles.fitColumn}>触发时间</th>
  <th className={styles.fitColumn} title={priorityGuide}>优先级</th><th className={styles.fitColumn}>处理状态</th><th className="actions-column">操作</th>
 </tr></thead><tbody>{alerts.slice((p.page-1)*p.pageSize,p.page*p.pageSize).map(a=>{
  const curSpend=a.latestSpend??a.spend,curRoas=a.latestRoas??a.roas;
  const changed=curSpend!==a.spend||curRoas!==a.roas;
  const isPending=!a.handled&&!a.planInactive&&!a.recoveredAt&&!a.suppressed;
  return <tr key={a.id}>
  <td className={styles.name}><CampaignIdentity alert={a} href={p.link('ads/detail',a.campaignId,{shop:a.shop,currency:a.currency,period:'custom',from:a.date,to:a.date})}/></td>
  <td className={styles.name}><strong>{(a.reasons.length?a.reasons:a.history?.[0]?.reasons||[]).join('；')}</strong><small>当前花费 {money(curSpend,a.currency)} · 当前 ROI {ratio(curRoas)}{a.targetRoas!=null?`（目标 ${ratio(a.targetRoas)}）`:''}{a.weekSummary?.roas!=null?` · 近7天 ROI ${ratio(a.weekSummary.roas)}`:''}</small>{changed&&<small>首次触发 · 花费 {money(a.spend,a.currency)} · ROI {ratio(a.roas)}</small>}</td>
  <td>{alertTime(a)}</td>
  <td><span title={priorityGuide} className={'badge '+(a.severity==='P0'?'bad':a.severity==='P1'?'warn':'')}>{priorityLabel(a.severity)}</span></td>
  <td>{a.handled?<><span className="badge good">已处理</span><small className={styles.alertNote}>{a.handled.note}</small></>:a.planInactive?<><span className="badge">计划已停投</span><small>{campaignStatusLabel(a.campaignStatus||'paused')}</small></>:a.recoveredAt?<><span className="badge good">已自动恢复</span><small>{new Date(a.recoveredAt).toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit'})} 回升</small></>:a.suppressed?<><span className="badge">已归档</span><small>{a.suppressedReason||'低于起报花费'}</small></>:<span className="badge warn">待处理</span>}</td>
  <td className="actions-column"><button className={'btn '+(isPending&&canManage?'':'btn-outline')} onClick={e=>{e.currentTarget.focus();onHandle(a);}}>{a.handled?'处理记录':isPending&&canManage?'处理':'查看'}</button></td>
 </tr>;
 })}</tbody></table>{!alerts.length&&<p className={styles.empty}>{emptyText}</p>}</div><Pagination {...p} total={alerts.length}/></Panel></>;
}
