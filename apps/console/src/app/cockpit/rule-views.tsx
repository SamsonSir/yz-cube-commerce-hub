'use client';
import {useMemo,useState} from 'react';
import {Dialog} from '@/components/dialog';
import {Button} from '@/components/ui/button';
import {Pagination,useTablePagination} from './pagination';
import {ShopGroupFilter} from './shop-group-filter';
import {CampaignPickerDialog,CampaignThumb,adTypeLabel,isActiveCampaign} from './campaign-picker';
import pickerStyles from './campaign-picker.module.css';
import type {Campaign,Rule,RuleShop} from './workbench';
import {Panel,money} from './prototype-ui';
import styles from './cockpit.module.css';

const DEFAULT_MIN_SPEND=15000;
export function ruleMinSpend(rule:Rule){
 return rule.id==='default'?(rule.minSpend===undefined?DEFAULT_MIN_SPEND:rule.minSpend):(rule.minSpend??null);
}
export function ruleConditions(rule:Rule,currency?:string){
 const minSpend=ruleMinSpend(rule);
 const fmt=(v:number)=>currency?money(v,rule.currency||currency):(v/100)+'（计划原币）';
 const spendPrefix=minSpend!=null?`花费满 ${fmt(minSpend)} 且`:'';
 const roiParts=[
  (rule.id==='default'||rule.minRoas!=null)&&`广告 ROI 低于 ${rule.minRoas??6}`,
  rule.targetRoasRatio!=null&&`低于计划目标 ROI 的 ${rule.targetRoasRatio}%`,
 ].filter(Boolean);
 const parts=[
  rule.id!=='default'&&rule.spendLimit!=null&&`当天花费达到 ${fmt(rule.spendLimit)}`,
  roiParts.length&&`${spendPrefix}${roiParts.join('或')}`,
 ].filter(Boolean);
 return parts.join('，或')||'未设置条件';
}
export function ruleAntiNoiseSummary(rule:Rule){
 const confirm=rule.confirmCount??2,cooldown=rule.cooldownMinutes??120;
 const cdText=cooldown===0?'不冷却':cooldown%60===0?`${cooldown/60} 小时`:`${cooldown} 分钟`;
 return `连续 ${confirm} 次确认 · 处理后冷却 ${cdText}`;
}

export function RuleListView({rules,campaigns,shops,shopGroup,onShopGroupChange,canManage,admin,onEdit,onOverrideDefault,onToggle,onDelete,onAdd,busy}:{rules:Rule[];campaigns:Campaign[];shops:RuleShop[];shopGroup:string;onShopGroupChange:(id:string)=>void;canManage:boolean;admin:boolean;onEdit:(r:Rule)=>void;onOverrideDefault?:()=>void;onToggle:(r:Rule)=>void;onDelete:(r:Rule)=>void;onAdd:(shop:string)=>void;busy:boolean}){
 const [shop,setShop]=useState(''),[search,setSearch]=useState(''),[pendingDelete,setPendingDelete]=useState<Rule|null>(null);
 const query=search.trim().toLowerCase(),byId=new Map(campaigns.map(c=>[c.id,c])),byShop=new Map(shops.map(s=>[s.key,s]));
 const defaults=rules.find(r=>r.id==='default');
 const exceptions=rules.filter(r=>{
  if(r.id==='default')return false;
  const campaign=r.campaignId?byId.get(r.campaignId):undefined;
  const name=r.shopKey?byShop.get(r.shopKey)?.name:campaign?.shop;
  return (!shop||(r.shopKey?r.shopKey===shop:r.campaignId?.includes(':')?r.campaignId.split(':')[0]===shop:name===byShop.get(shop)?.name))&&[r.name,name,r.id,campaign?.name,campaign?.platformId].some(v=>v?.toLowerCase().includes(query));
 });
 const pagination=useTablePagination(exceptions.length,JSON.stringify([shopGroup,shop,query]));
 const actions=(r:Rule)=><div className="row-actions"><button className="btn btn-outline" disabled={busy} onClick={()=>onEdit(r)}>编辑</button><button className="btn btn-outline" disabled={busy} onClick={()=>onToggle(r)}>{r.enabled?'停用':'启用'}</button>{r.id!=='default'&&<button className="btn btn-outline" disabled={busy} onClick={()=>setPendingDelete(r)}>删除</button>}</div>;
 const deleteTarget=pendingDelete?(pendingDelete.shopKey?byShop.get(pendingDelete.shopKey)?.name||pendingDelete.shopKey:byId.get(pendingDelete.campaignId||'')?.name||pendingDelete.campaignId||pendingDelete.id):'';
 return <>
  {defaults&&<Panel title={defaults.name||"默认预警规则"} actions={admin?actions(defaults):(canManage&&shops.length>0&&onOverrideDefault?<button className="btn btn-outline" disabled={busy} onClick={onOverrideDefault}>覆盖所管店铺默认</button>:undefined)}>
   <p><span className={'badge '+(defaults.enabled?'good':'')}>{defaults.enabled?'已启用':'已停用'}</span> {ruleConditions(defaults)}</p>
   <p className="muted">{ruleAntiNoiseSummary(defaults)} · 优先使用计划规则，其次是店铺规则，其他计划使用默认规则。{!admin&&canManage&&shops.length>0?'（全局默认由全公司超管维护，可点右上角一键覆盖你负责店铺的默认线。）':''}</p>
  </Panel>}
  <Panel title="店铺与计划规则" actions={canManage&&<Button disabled={busy} onClick={()=>onAdd(shop)}>新增预警规则</Button>}>
   <div className={styles.ruleFilters}>
    <ShopGroupFilter value={shopGroup} onChange={id=>{setShop('');onShopGroupChange(id);}}/>
    <label>店铺 <select aria-label="规则所属店铺" value={shop} onChange={e=>setShop(e.target.value)}><option value="">全部店铺</option>{shops.map(s=><option key={s.key} value={s.key}>{s.name}</option>)}</select></label>
    <input type="search" aria-label="搜索预警规则" placeholder="规则、店铺、计划名称或编号" value={search} onChange={e=>setSearch(e.target.value)}/>
   </div>
   {exceptions.length?<><div className="table-scroll"><table className={styles.table}><thead><tr><th>规则 / 适用范围</th><th>提醒条件</th><th>状态</th>{canManage&&<th className="actions-column">操作</th>}</tr></thead><tbody>{exceptions.slice(pagination.start,pagination.end).map(r=>{
    const c=r.campaignId?byId.get(r.campaignId):undefined,s=r.shopKey?byShop.get(r.shopKey):undefined;
    return <tr key={r.id}><td className={styles.name}><div className={pickerStyles.ruleScopeCell}>{c&&<CampaignThumb campaign={c} size={34}/>}<div className={pickerStyles.ruleScopeText}><strong>{r.name||s?.name||c?.name||r.campaignId||r.shopKey}</strong><small>{r.name&&(s?.name||c?.name||r.campaignId||r.shopKey)}{r.name&&" · "}{r.shopKey?'全店计划':c?.shop}</small></div></div></td><td>{ruleConditions(r,s?.currency||c?.currency)}<small>{ruleAntiNoiseSummary(r)}</small></td><td>{r.enabled?'已启用':'已停用'}</td>{canManage&&<td className="actions-column">{actions(r)}</td>}</tr>;
   })}</tbody></table></div><Pagination {...pagination} total={exceptions.length}/></>:<p className={styles.empty}>{shop||shopGroup||query?'没有匹配的规则':'暂无单独设置的规则'}</p>}
  </Panel>
  {pendingDelete&&<Dialog title="删除预警规则" onClose={()=>{if(!busy)setPendingDelete(null);}}>
   <div className={styles.form}>
    <p>确认删除「<strong>{pendingDelete.name||deleteTarget}</strong>」吗？</p>
    <p className="muted">删除后，{pendingDelete.shopKey?'该店铺下的计划将恢复跟随默认规则。':'该广告计划将恢复跟随所属店铺规则或默认规则。'}</p>
    <div className={styles.actions}><Button type="button" variant="outline" disabled={busy} onClick={()=>setPendingDelete(null)}>取消</Button><Button type="button" disabled={busy} onClick={()=>{const target=pendingDelete;setPendingDelete(null);onDelete(target);}}>确认删除</Button></div>
   </div>
  </Dialog>}
 </>;
}

export function RuleEditor({initial,campaigns,shops,rules,onSave,onCancel,busy,newPlan=false,initialShop='',initialTargets}:{newPlan?:boolean;initialShop?:string;initialTargets?:string[];initial:Rule;campaigns:Campaign[];shops:RuleShop[];rules:Rule[];onSave:(b:Record<string,unknown>)=>void;onCancel:()=>void;busy:boolean}){
 const global=!newPlan&&initial.campaignId===null&&!initial.shopKey;
 const existingShop=!initial.campaignId&&initial.shopKey;
 const [kind,setKind]=useState<'shop'|'plan'>(existingShop||newPlan?'shop':'plan');
 const [shop]=useState(existingShop||initialShop||''),[selection,setSelection]=useState(initial.campaignId||'');
 const [targets,setTargets]=useState<string[]>(()=>{
  if(!newPlan)return [];
  if(initialTargets?.length)return initialTargets.filter(id=>shops.some(s=>s.key===id)).slice(0,100);
  return shops.some(s=>s.key===initialShop)?[initialShop]:[];
 });
 const [targetQuery,setTargetQuery]=useState('');
 const [pickerOpen,setPickerOpen]=useState(false);
 const activePlans=useMemo(()=>campaigns.filter(c=>isActiveCampaign(c)),[campaigns]);
 const shopRuleSet=useMemo(()=>new Set(rules.filter(r=>r.shopKey).map(r=>r.shopKey!)),[rules]);
 const planRuleSet=useMemo(()=>new Set(rules.filter(r=>r.campaignId).map(r=>r.campaignId!)),[rules]);
 const shopKeyByName=useMemo(()=>new Map(shops.map(s=>[s.name,s.key])),[shops]);
 const choices=kind==='shop'
  ?shops.map(s=>({id:s.key,label:s.name,currency:s.currency}))
  :activePlans.map(c=>({id:c.id,label:[c.name,c.shop,c.platformId||c.id].join(' · '),currency:c.currency}));
 const visibleChoices=choices.filter(o=>o.label.toLowerCase().includes(targetQuery.trim().toLowerCase()));
 const selectedIds=new Set(targets);
 const selectedChoices=choices.filter(o=>selectedIds.has(o.id));
 const selectedPlans=activePlans.filter(c=>selectedIds.has(c.id));
 const currencies=new Set(selectedChoices.map(o=>o.currency));
 const replacing=rules.filter(r=>selectedIds.has((kind==='shop'?r.shopKey:r.campaignId)||'')).length;
 const [mode,setMode]=useState(!newPlan&&!global&&!existingShop&&!rules.some(r=>r.campaignId===initial.campaignId)?'inherit':'custom');
 const [error,setError]=useState('');
 const selectedShop=shops.find(s=>s.key===shop);
 const initialShopName=shops.find(s=>s.key===initialShop)?.name||'';
 const campaign=campaigns.find(c=>c.id===selection),currency=newPlan?(currencies.size===1?selectedChoices[0]?.currency:undefined):kind==='shop'?selectedShop?.currency:campaign?.currency;
 const planShop=campaign?.id.includes(':')?campaign.id.split(':')[0]:shops.find(s=>s.name===campaign?.shop)?.key;
 const defaults=rules.find(r=>r.id==='default')!;
 const parent=kind==='plan'&&rules.find(r=>r.shopKey===planShop)||defaults;
 const current=newPlan?undefined:global?defaults:kind==='shop'?rules.find(r=>r.shopKey===shop&&!!shop):rules.find(r=>r.campaignId===selection);
 const active=current||parent;
 const defaultMinSpendVal=active.minSpend!==undefined?active.minSpend:ruleMinSpend(defaults);
 const ruleStatusFor=(c:Campaign)=>{
  if(planRuleSet.has(c.id))return {label:'已有计划规则',kind:'plan' as const};
  const key=c.id.includes(':')?c.id.split(':')[0]:shopKeyByName.get(c.shop)||'';
  if(key&&shopRuleSet.has(key))return {label:'跟随店铺规则',kind:'shop' as const};
  return {label:'跟随默认规则',kind:'default' as const};
 };
 const save=(e:React.FormEvent<HTMLFormElement>)=>{
  e.preventDefault();
  const f=new FormData(e.currentTarget),num=(k:string)=>f.get(k)==null||f.get(k)===''?null:Number(f.get(k));
  if(newPlan&&selectedChoices.length!==targets.length){setError('部分店铺或计划已不可用，请重新选择。');return;}
  if(newPlan&&num('spend')!==null&&!currency){setError('请按币种分别设置花费上限，跨币种可统一设置最低广告 ROI。');return;}
  const minSpendNum=num('minSpend'),targetRatioNum=num('targetRoasRatio'),confirmNum=num('confirmCount'),cooldownNum=num('cooldownMinutes');
  if(!global&&mode==='custom'&&f.has('enabled')&&num('spend')===null&&num('roas')===null&&targetRatioNum===null){setError('请设置每日花费上限、最低广告 ROI 或目标 ROI 比例。');return;}
  onSave({action:'rule',...(newPlan?{targets,targetKind:kind}:{}),inherit:mode==='inherit',rule:{name:f.get('name')||'',campaignId:kind==='plan'&&!global?selection:null,...(!global&&kind==='shop'?{shopKey:shop}:{}),enabled:f.has('enabled'),spendLimit:num('spend')===null?null:Math.round(num('spend')!*100),minRoas:num('roas'),minSpend:minSpendNum===null||minSpendNum<=0?null:Math.round(minSpendNum*100),targetRoasRatio:targetRatioNum,confirmCount:confirmNum===null?null:Math.round(confirmNum),cooldownMinutes:cooldownNum===null?null:Math.round(cooldownNum),spendGrowth:num('growth')??defaults.spendGrowth,roasDrop:num('drop')??defaults.roasDrop}});
 };
 return <><form className={styles.form} onSubmit={save}>
 {newPlan&&<label>适用范围<select value={kind} onChange={e=>{setKind(e.target.value as 'shop'|'plan');setTargets([]);setTargetQuery('');setSelection('');setError('');}}><option value="shop">店铺</option><option value="plan">广告计划</option></select></label>}
 {newPlan&&kind==='shop'&&<fieldset><legend>选择店铺（已选 {targets.length}）</legend>
 <div className={pickerStyles.selectedBar}>
  <input type="search" aria-label="筛选适用范围" placeholder="搜索店铺" value={targetQuery} onChange={e=>setTargetQuery(e.target.value)} style={{flex:1}}/>
  {visibleChoices.length>0&&<button type="button" className={pickerStyles.textAction} onClick={()=>{setTargets([...new Set([...targets,...visibleChoices.map(o=>o.id)])].slice(0,100));setError('');}}>全选</button>}
  {targets.length>0&&<button type="button" className={pickerStyles.textAction} onClick={()=>{setTargets([]);setError('');}}>清空</button>}
 </div>
 <div style={{maxHeight:200,overflowY:'auto',display:'grid',gap:8}}>
 {visibleChoices.length===0&&<p className="muted">没有匹配的店铺</p>}
 {visibleChoices.map(o=><label key={o.id} style={{justifyContent:'space-between'}}>
  <span style={{display:'inline-flex',alignItems:'center',gap:8,color:'var(--ink)',fontSize:13}}>
   <input className={pickerStyles.checkbox} type="checkbox" checked={selectedIds.has(o.id)} disabled={!selectedIds.has(o.id)&&targets.length>=100}
    onChange={e=>{setTargets(e.currentTarget.checked?[...targets,o.id]:targets.filter(id=>id!==o.id));setError('');}}/>
   {o.label}{o.currency&&<small className="muted">（{o.currency}）</small>}
  </span>
  <span className={`${pickerStyles.rulePill} ${shopRuleSet.has(o.id)?pickerStyles.ruleShop:pickerStyles.ruleDefault}`}>{shopRuleSet.has(o.id)?'已有店铺规则':'跟随默认'}</span>
 </label>)}
 {targets.length>=100&&<p>每次最多选择 100 项</p>}
 </div></fieldset>}
 {newPlan&&kind==='plan'&&<fieldset><legend>选择广告计划（已选 {targets.length} / 100）</legend>
  <div className={pickerStyles.selectedBox}>
   <div className={pickerStyles.selectedBar}>
    <span className="muted">{targets.length?`已选择 ${targets.length} 条投放中计划`:'点击右侧按钮在带图弹窗中按店铺筛选并勾选计划'}</span>
    <div style={{display:'flex',alignItems:'center',gap:8}}>
     {targets.length>0&&<button type="button" className={pickerStyles.textAction} onClick={()=>{setTargets([]);setError('');}}>清空</button>}
     <Button type="button" variant="outline" onClick={()=>setPickerOpen(true)}>{targets.length?'修改已选计划':'选择广告计划'}</Button>
    </div>
   </div>
   {selectedPlans.length>0&&<div className={pickerStyles.selectedList}>
    {selectedPlans.map(c=><div key={c.id} className={pickerStyles.selectedItem}>
     <CampaignThumb campaign={c} size={34}/>
     <div style={{minWidth:0}}>
      <div className={pickerStyles.selectedItemName} title={c.name}>{c.name}</div>
      <div className={pickerStyles.selectedItemMeta}>{c.shop} · {adTypeLabel(c.type)} · 计划 {c.platformId||c.id}</div>
     </div>
     <button type="button" className={pickerStyles.removeChip} aria-label={`移除 ${c.name}`} onClick={()=>{setTargets(prev=>prev.filter(id=>id!==c.id));setError('');}}>×</button>
    </div>)}
   </div>}
  </div>
 </fieldset>}
 {!newPlan&&existingShop&&<p>{selectedShop?.name||shop}</p>}
 {!newPlan&&!global&&kind==='plan'&&<div className={pickerStyles.ruleScopeCell}>{campaign&&<CampaignThumb campaign={campaign} size={38}/>}<div className={pickerStyles.ruleScopeText}><strong>{campaign?.name||selection}</strong>{campaign&&<p className="muted">{campaign.shop} · 计划 {campaign.platformId||campaign.id}</p>}</div></div>}
 {!global&&!newPlan&&<label>提醒方式<select aria-label="提醒方式" value={mode} onChange={e=>setMode(e.target.value)}><option value="inherit">{parent.shopKey?'跟随店铺规则':'跟随默认规则'}</option><option value="custom">单独设置</option></select></label>}
 {newPlan&&replacing>0&&<p className={styles.inlineNote}>保存后将更新 {replacing} 项已有规则。</p>}
 {error&&<p className="message error" role="alert">{error}</p>}
 {mode==='inherit'?<p>{parent.enabled?ruleConditions(parent,currency):'所跟随的规则已停用'}</p>:<fieldset key={[kind,shop,selection,mode].join(':')} className={styles.form}>
 <legend>{global?'默认提醒条件':'满足任一条件即提醒'}</legend>
 <label>规则名称<input name="name" maxLength={60} defaultValue={current?.name||''} placeholder="选填，例如：新品投放提醒"/></label>
 <label><input name="enabled" type="checkbox" defaultChecked={current?.enabled??true}/>启用提醒</label>
 {!global&&<>
 <label>每日花费上限{currency?'（'+currency+'）':''}<input name="spend" type="number" min="0.01" step="0.01" defaultValue={active.spendLimit==null?'':active.spendLimit/100}/></label>
 </>}
 <label>最低广告 ROI<input name="roas" type="number" min="0.01" max="10000" step="0.01" required={global} defaultValue={active.minRoas??(global?6:'')}/></label>
 <label>起报最低花费{currency?'（'+currency+'）':'（计划原币）'}<input name="minSpend" type="number" min="0" step="0.01" placeholder="填 0 或留空表示不限制" defaultValue={defaultMinSpendVal==null?'':defaultMinSpendVal/100}/></label>
 <p className="muted" style={{marginTop:-10}}>当天花费达到该金额后再判断低 ROI，避免凌晨刚花几毛钱未出单时误报。</p>
 <label>低于计划目标 ROI 比例（%）<input name="targetRoasRatio" type="number" min="10" max="100" step="1" placeholder="选填，例如填 70 表示低于目标 ROI 的 70%" defaultValue={active.targetRoasRatio??''}/></label>
 <details className={styles.ruleHint}>
  <summary>防高频提醒设置（连续 {active.confirmCount??defaults.confirmCount??2} 次确认 · 冷却 {active.cooldownMinutes??defaults.cooldownMinutes??120} 分钟）</summary>
  <div className={styles.form} style={{marginTop:10}}>
   <label>连续确认次数<input name="confirmCount" type="number" min="1" max="10" step="1" defaultValue={active.confirmCount??defaults.confirmCount??2}/></label>
   <p className="muted" style={{marginTop:-10}}>连续多次采集都满足条件才预警，过滤虾皮成交归因延迟（填 1 为立即提醒）。</p>
   <label>处理或调参后冷却（分钟）<input name="cooldownMinutes" type="number" min="0" max="1440" step="5" defaultValue={active.cooldownMinutes??defaults.cooldownMinutes??120}/></label>
   <p className="muted" style={{marginTop:-10}}>冷却期内不重复提醒；结束后新增花费再次达到起报金额且仍低 ROI 才再次提醒。</p>
  </div>
 </details>
 </fieldset>}
 <div className={styles.actions}><button type="button" className="btn btn-outline" disabled={busy} onClick={onCancel}>取消</button><Button disabled={busy||(newPlan?!targets.length:!global&&(kind==='shop'?!selectedShop:!campaign))}>保存提醒</Button></div></form>
 {pickerOpen&&<CampaignPickerDialog title="选择广告计划" mode="multiple" context="rules" max={100} campaigns={activePlans} selectedIds={targets} initialShop={initialShopName} ruleStatusFor={ruleStatusFor} confirmLabel="确认已选计划" onClose={()=>setPickerOpen(false)} onConfirm={ids=>{setTargets(ids);setError('');setPickerOpen(false);}}/>}
 </>;
}
