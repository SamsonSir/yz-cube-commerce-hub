'use client';
import {useState} from 'react';
import Link from 'next/link';
import type {Campaign,Rule} from './workbench';
import {Metric,Panel,money} from './prototype-ui';
import {TrendChart} from './trend-chart';
import {CampaignPickerDialog,CampaignThumb,adTypeLabel,isActiveCampaign} from './campaign-picker';
import pickerStyles from './campaign-picker.module.css';
import styles from './cockpit.module.css';
export function campaignStatusLabel(status:Campaign['status']){
 return ({ongoing:'投放中',paused:'已暂停',closed:'已结束',ended:'已结束',deleted:'已删除',scheduled:'待开始',unknown:'状态未返回'} as Record<string,string>)[status]||'状态未识别';
}
function riskLabel(c:Campaign){
 if(!isActiveCampaign(c))return campaignStatusLabel(c.status);
 return c.riskReasons?.length?'需要关注':c.spend===null||c.roas===null&&c.spend!==0?'等待数据':'正常';
}
export function AdDetailView({backHref,backTitle,onBack,campaign,options,rule,onSelect,onRule,onEdit,canEditPlatform,canManage}: {backHref:string;backTitle:string;onBack:(e:React.MouseEvent<HTMLAnchorElement>)=>void;campaign:Campaign;options:Campaign[];rule?:Rule;onSelect:(id:string)=>void;onRule:()=>void;onEdit:(field?:string)=>void;canEditPlatform:boolean;canManage:boolean}){
 const [view,setView]=useState('chart');
 const [pickerOpen,setPickerOpen]=useState(false);
 const c=campaign,ratio=(v:number|null|undefined)=>v==null?'—':v.toFixed(2);
 const points=c.periodHistorical?(c.daily||[]).map(d=>({...d,time:d.date,roas:d.spend&&d.gmv!=null?d.gmv/d.spend:null})):(c.hours||[]).map(h=>({...h,time:String(h.hour).padStart(2,'0')+':00'}));
 const hasProductOrders=c.products?.some(p=>p.orders!=null);
 const targetAvailable=c.type==='manual'&&c.biddingMethod==='auto'&&c.targetRoas!=null;
 const pickerOptions=options.some(o=>o.id===c.id)?options:[c,...options];
 return <><div className={styles.planToolbar}><Link className="btn btn-outline" href={backHref} onClick={onBack} replace>返回{backTitle}</Link><button type="button" className={pickerStyles.planTrigger} aria-label="切换广告计划" title={c.name} onClick={()=>setPickerOpen(true)}><CampaignThumb campaign={c} size={36}/><span className={pickerStyles.planTriggerBody}><span className={pickerStyles.planTriggerName}>{c.name}</span><span className={pickerStyles.planTriggerMeta}>{c.shop} · {adTypeLabel(c.type)} · 计划 {c.platformId||c.id}</span></span><span className={pickerStyles.planTriggerAction}>切换计划 ({pickerOptions.length}) ▾</span></button><div className={styles.actions}>{canManage&&<>{!c.periodHistorical&&<button className="btn" onClick={onRule}>设置提醒</button>}{(!canEditPlatform||c.type!=='gms')&&<button className="btn btn-outline" disabled={canEditPlatform&&(c.type!=='manual'||c.budget===null)} title={canEditPlatform&&c.budget===null?'暂未取得该计划的平台投放设置':undefined} onClick={()=>onEdit('budget')}>{canEditPlatform?'调整预算':'编辑投放草稿'}</button>}{canEditPlatform&&targetAvailable&&<button className={'btn '+styles.primaryAction} onClick={()=>onEdit('targetRoas')}>调整目标 ROI</button>}</>}</div></div>
 {pickerOpen&&<CampaignPickerDialog title="切换广告计划" mode="single" context="monitor" campaigns={pickerOptions} selectedIds={[c.id]} onClose={()=>setPickerOpen(false)} onConfirm={ids=>{setPickerOpen(false);if(ids[0]&&ids[0]!==c.id)onSelect(ids[0]);}}/>}
 {c.type==='gms'&&<p className={styles.inlineNote}>调整预算或目标 ROI 请前往卖家中心 → 营销中心 → Shopee Ads → Shop GMV Max。{c.market==='PH'&&<> <a href="https://ads.shopee.ph/learn/faq/577/2291" target="_blank" rel="noopener noreferrer">查看 Shopee 菲律宾站说明</a></>}</p>}
 {canEditPlatform&&c.type==='manual'&&!targetAvailable&&<p className={styles.inlineNote}>{c.biddingMethod==='auto'?'目标 ROI 待更新，暂时无法修改。':'该出价方式不支持调整目标 ROI。'}</p>}
 {c.reportIssues?.map(issue=><p className={styles.inlineNote} key={issue}>{issue.replace('PLATFORM_UNAVAILABLE','平台暂未返回数据')}</p>)}
 <div className={c.periodHistorical?styles.metricsThree:styles.metrics}><Metric title={c.periodHistorical?'期间花费':'今天花费'} value={money(c.spend,c.currency)} hint={c.type==='gms'&&c.periodHistorical?'Shopee 期间汇总，与逐日金额相加可能有尾差':c.shop} main/><Metric title="广告 ROI" formula={'平台归因销售额 '+money(c.gmv,c.currency)+' ÷ 计划花费 '+money(c.spend,c.currency)+' = '+ratio(c.roas)} value={ratio(c.roas)} hint="广告销售额 ÷ 花费"/><Metric title={c.periodHistorical?'当前平台预算':'平台预算'} value={c.type==='gms'&&c.budget==null?'—':c.budget===0?'不限额':money(c.budget,c.currency)} hint={c.type==='gms'&&c.budget==null?'全店推广报表未提供预算':'虾皮当前设置'}/>{!c.periodHistorical&&<Metric title="提醒状态" value={riskLabel(c)} hint={c.riskReasons?.join('；')||`当前采用${rule?.campaignId?'计划规则':rule?.shopKey?'店铺规则':'默认规则'}`}/>}</div>
 <Panel title={c.periodHistorical?'每日表现':'今天的分时表现'} actions={<div className={styles.actions}>{c.periodHistorical&&<span className="muted">{c.from||c.date} 至 {c.to||c.date}</span>}<div className={styles.switch}>{[['chart','趋势图'],['table','表格']].map(([key,label])=><button key={key} aria-pressed={view===key} onClick={()=>setView(key)}>{label}</button>)}</div></div>}>
 {view==='chart'?<TrendChart showData={false} label="花费" secondaryLabel="归因销售额" points={points.map(p=>({date:p.time,value:p.spend,secondary:p.gmv}))} format={n=>money(n,c.currency)}/>:<div className="table-scroll"><table className={styles.table}><thead><tr><th>{c.periodHistorical?'日期':'时间'}</th><th>花费</th><th>归因销售额</th><th>广告 ROI</th></tr></thead><tbody>{points.map(p=><tr key={p.time}><td>{p.time}</td><td>{money(p.spend,c.currency)}</td><td>{money(p.gmv,c.currency)}</td><td>{ratio(p.roas)}</td></tr>)}</tbody></table>{!points.length&&<p className={styles.empty}>所选时段暂无表现数据</p>}</div>}</Panel>
 <Panel title="关联商品"><div className="table-scroll"><table className={styles.table}><thead><tr><th>商品</th><th>花费</th><th>归因销售额</th>{hasProductOrders&&<th>归因订单数</th>}</tr></thead><tbody>{c.products?.map(p=><tr key={p.id}><td className={styles.name}><div className={styles.productRow}>{p.image&&<img src={p.image} alt="" width={48} height={48}/>}<div>{p.name}<small>{p.sku||p.id}</small></div></div></td><td>{money(p.spend??(c.type!=='gms'&&c.productIds.length===1?c.spend:null),c.currency)}</td><td>{money(p.gmv??(c.type!=='gms'&&c.productIds.length===1?c.gmv:null),c.currency)}</td>{hasProductOrders&&<td>{p.orders??'平台未提供'}</td>}</tr>)}</tbody></table>{!c.products?.length&&<p className={styles.inlineNote}>{c.itemsComplete===false?'关联商品明细暂未取得。':'暂无关联商品。'}</p>}</div></Panel>
</>;
}
