'use client';
import {useMemo,useState} from 'react';
import {Dialog} from '@/components/dialog';
import {Button} from '@/components/ui/button';
import type {Campaign} from './workbench';
import {money} from './prototype-ui';
import styles from './campaign-picker.module.css';

const adTypeNames:Record<string,string>={manual:'手动广告',auto:'自动广告',gms:'全店推广'};
export function adTypeLabel(type?:string){
 return (type&&adTypeNames[type])||'商品广告';
}
export function isActiveCampaign(c:Pick<Campaign,'status'|'type'|'gmsStandalone'>){
 return c.status==='ongoing'||(c.type==='gms'&&c.status==='unknown'&&c.gmsStandalone===true);
}
export function campaignThumbnail(c:Pick<Campaign,'type'|'products'|'productIds'|'productImage'>){
 const isGms=c.type==='gms';
 const fromProducts=c.products?.find(p=>typeof p?.image==='string'&&/^https:\/\//i.test(p.image))?.image||null;
 const fromPlan=typeof c.productImage==='string'&&/^https:\/\//i.test(c.productImage)?c.productImage:null;
 const image=fromProducts||fromPlan;
 const extraCount=!isGms&&Array.isArray(c.productIds)&&c.productIds.length>1?c.productIds.length-1:0;
 return {isGms,image,extraCount};
}

export function CampaignThumb({campaign,size=46}:{campaign:Pick<Campaign,'name'|'type'|'products'|'productIds'|'productImage'>;size?:number}){
 const [failed,setFailed]=useState(false);
 const {isGms,image,extraCount}=campaignThumbnail(campaign);
 const boxStyle={width:size,height:size};
 if(isGms){
  return <span className={`${styles.thumb} ${styles.thumbGms}`} style={boxStyle} aria-hidden="true">
   <strong>全店</strong>
   {size>=40&&<small>GMV</small>}
  </span>;
 }
 if(image&&!failed){
  return <span className={styles.thumb} style={boxStyle}>
   <img src={image} alt="" width={size} height={size} loading="lazy" onError={()=>setFailed(true)}/>
   {extraCount>0&&<span className={styles.thumbBadge}>+{extraCount}</span>}
  </span>;
 }
 return <span className={`${styles.thumb} ${styles.thumbFallback}`} style={boxStyle} aria-hidden="true">
  {size>=40?'暂无图':'商品'}
  {extraCount>0&&<span className={styles.thumbBadge}>+{extraCount}</span>}
 </span>;
}

export type RuleBadge={label:string;kind:'plan'|'shop'|'default'};

export function CampaignPickerDialog({
 title,
 mode,
 campaigns,
 selectedIds,
 onClose,
 onConfirm,
 shopMultiSelect=false,
 initialShops=[],
 initialShop='',
 context='monitor',
 ruleStatusFor,
 max,
 confirmLabel,
 allowEmpty=false,
}:{
 title:string;
 mode:'single'|'multiple';
 campaigns:Campaign[];
 selectedIds:string[];
 onClose:()=>void;
 onConfirm:(ids:string[],shops?:string[])=>void;
 shopMultiSelect?:boolean;
 initialShops?:string[];
 initialShop?:string;
 context?:'monitor'|'rules';
 ruleStatusFor?:(c:Campaign)=>RuleBadge;
 max?:number;
 confirmLabel?:string;
 allowEmpty?:boolean;
}){
 const shops=useMemo(()=>[...new Set(campaigns.map(c=>c.shop).filter(Boolean))].sort(),[campaigns]);
 const [draftIds,setDraftIds]=useState<string[]>(()=>[...new Set(selectedIds)]);
 const [draftShops,setDraftShops]=useState<string[]>(()=>initialShops.filter(s=>shops.includes(s)));
 const [shopFilter,setShopFilter]=useState(()=>initialShop&&shops.includes(initialShop)?initialShop:'');
 const [typeFilter,setTypeFilter]=useState('');
 const [onlyRisk,setOnlyRisk]=useState(false);
 const [onlySelected,setOnlySelected]=useState(false);
 const [query,setQuery]=useState('');

 const selectedSet=useMemo(()=>new Set(draftIds),[draftIds]);
 const multiCurrency=useMemo(()=>new Set(campaigns.map(c=>c.currency).filter(Boolean)).size>1,[campaigns]);
 const riskCount=useMemo(()=>campaigns.filter(c=>!!c.riskReasons?.length).length,[campaigns]);
 const needle=query.trim().toLowerCase();

 const visible=useMemo(()=>{
  return campaigns.filter(c=>{
   if(shopMultiSelect){
    if(draftShops.length&&!draftShops.includes(c.shop))return false;
   }else if(shopFilter&&c.shop!==shopFilter){
    return false;
   }
   if(typeFilter&&c.type!==typeFilter)return false;
   if(onlyRisk&&!c.riskReasons?.length)return false;
   if(onlySelected&&!selectedSet.has(c.id))return false;
   if(!needle)return true;
   const fields=[
    c.name,
    c.shop,
    c.platformId||c.id,
    c.id,
    ...(c.productIds||[]).map(String),
    ...(c.products||[]).map(p=>p.name),
   ];
   return fields.some(v=>v?.toLowerCase().includes(needle));
  });
 },[campaigns,shopMultiSelect,draftShops,shopFilter,typeFilter,onlyRisk,onlySelected,selectedSet,needle]);

 const visibleIds=useMemo(()=>new Set(visible.map(c=>c.id)),[visible]);
 const hiddenSelectedCount=draftIds.filter(id=>!visibleIds.has(id)).length;
 const ratio=(v:number|null|undefined)=>v==null?'—':v.toFixed(2);

 function toggleId(id:string){
  setDraftIds(prev=>{
   if(prev.includes(id))return prev.filter(item=>item!==id);
   if(max&&prev.length>=max)return prev;
   return [...prev,id];
  });
 }

 function toggleShopChip(shop:string){
  setDraftShops(prev=>prev.includes(shop)?prev.filter(s=>s!==shop):[...prev,shop]);
 }

 function selectVisible(){
  setDraftIds(prev=>{
   const next=new Set(prev);
   for(const c of visible){
    if(max&&next.size>=max)break;
    next.add(c.id);
   }
   return [...next];
  });
 }

 const allVisibleSelected=visible.length>0&&visible.every(c=>selectedSet.has(c.id));

 return <Dialog title={title} onClose={onClose} className={styles.pickerDialog}>
  <div className={styles.shell}>
   <div className={styles.controls}>
    {shopMultiSelect&&shops.length>0&&<div className={styles.shopChips} role="group" aria-label="按店铺筛选">
     <span className={styles.chipLabel}>店铺</span>
     <button type="button" className={styles.chip} aria-pressed={draftShops.length===0} onClick={()=>setDraftShops([])}>全部店铺</button>
     {shops.map(s=><button key={s} type="button" className={styles.chip} aria-pressed={draftShops.includes(s)} onClick={()=>toggleShopChip(s)}>{s}</button>)}
    </div>}
    <div className={styles.filterRow}>
     {!shopMultiSelect&&shops.length>1&&<select aria-label="按店铺筛选计划" value={shopFilter} onChange={e=>setShopFilter(e.target.value)}>
      <option value="">全部店铺（{shops.length}）</option>
      {shops.map(s=><option key={s} value={s}>{s}</option>)}
     </select>}
     <select aria-label="按广告类型筛选计划" value={typeFilter} onChange={e=>setTypeFilter(e.target.value)}>
      <option value="">全部类型</option>
      <option value="manual">手动广告</option>
      <option value="auto">自动广告</option>
      <option value="gms">全店推广</option>
     </select>
     {context==='monitor'&&riskCount>0&&<button type="button" className={styles.chip} aria-pressed={onlyRisk} onClick={()=>setOnlyRisk(v=>!v)}>仅看异常（{riskCount}）</button>}
     {mode==='multiple'&&draftIds.length>0&&<button type="button" className={styles.chip} aria-pressed={onlySelected} onClick={()=>setOnlySelected(v=>!v)}>仅看已选（{draftIds.length}）</button>}
     <div className={styles.searchWrap}>
      <input type="search" aria-label="搜索广告计划" placeholder="搜索计划名、商品名、计划 ID 或商品 ID" value={query} onChange={e=>setQuery(e.target.value)}/>
      {query&&<button type="button" className={styles.clearSearch} aria-label="清空搜索" onClick={()=>setQuery('')}>×</button>}
     </div>
    </div>
   </div>

   <div className={styles.list} role={mode==='single'?'listbox':'group'} aria-label="广告计划列表">
    {visible.length===0&&<div className={styles.empty}>
     <p>没有匹配的广告计划</p>
     {(query||typeFilter||onlyRisk||onlySelected||shopFilter||draftShops.length>0)&&<button type="button" className={styles.textAction} onClick={()=>{setQuery('');setTypeFilter('');setOnlyRisk(false);setOnlySelected(false);setShopFilter('');setDraftShops([]);}}>清除弹窗内筛选</button>}
    </div>}
    {visible.map(c=>{
     const isSelected=selectedSet.has(c.id);
     const disabled=mode==='multiple'&&!isSelected&&!!max&&draftIds.length>=max;
     const badge=context==='rules'&&ruleStatusFor?ruleStatusFor(c):null;
     const primaryProduct=c.type!=='gms'?c.products?.find(p=>p.name&&p.name!==c.name&&p.name!=='商品 '+p.id):null;
     const content=<>
      <CampaignThumb campaign={c} size={48}/>
      <div className={styles.body}>
       <div className={styles.titleRow}><span className={styles.planName} title={c.name}>{c.name}</span></div>
       <div className={styles.meta}>
        <span className={styles.tag}>{c.shop}</span>
        <span className={`${styles.tag} ${c.type==='gms'?styles.tagGms:''}`}>{adTypeLabel(c.type)}</span>
        {multiCurrency&&c.currency&&<span className={styles.tag}>{c.currency}</span>}
        <span>计划 {c.platformId||c.id}</span>
        {c.type!=='gms'&&c.productIds.length>1&&<span>· {c.productIds.length} 件商品</span>}
       </div>
       {primaryProduct&&<div className={styles.subProduct} title={primaryProduct.name}>关联商品：{primaryProduct.name}</div>}
      </div>
      <div className={styles.aside}>
       {context==='rules'&&badge&&<span className={`${styles.rulePill} ${badge.kind==='plan'?styles.rulePlan:badge.kind==='shop'?styles.ruleShop:styles.ruleDefault}`}>{badge.label}</span>}
       {context==='monitor'&&mode==='single'&&isSelected&&<span className={styles.currentTag}>当前查看</span>}
       {(c.spend!=null||c.roas!=null)&&<>
        <span className={styles.metricLine}>花费 <span className={styles.metricStrong}>{money(c.spend,c.currency)}</span></span>
        <span className={styles.metricLine}>ROI <span className={c.riskReasons?.length?styles.metricRisk:styles.metricStrong}>{ratio(c.roas)}</span></span>
       </>}
       {context==='monitor'&&!!c.riskReasons?.length&&<span className={`${styles.rulePill} ${styles.rulePlan}`}>需要关注</span>}
      </div>
     </>;

     if(mode==='single'){
      return <button key={c.id} type="button" role="option" aria-selected={isSelected} className={`${styles.card} ${styles.cardSingle} ${isSelected?styles.cardSelected:''}`} onClick={()=>onConfirm([c.id])}>{content}</button>;
     }
     return <label key={c.id} className={`${styles.card} ${isSelected?styles.cardSelected:''} ${disabled?styles.cardDisabled:''}`}>
      <input className={styles.checkbox} type="checkbox" checked={isSelected} disabled={disabled} onChange={()=>toggleId(c.id)}/>
      {content}
     </label>;
    })}
   </div>

   <div className={styles.footer}>
    <div className={styles.footerMeta}>
     {mode==='single'
      ?<span>显示 {visible.length} / {campaigns.length} 条计划</span>
      :<>
       <span>{draftIds.length>0
        ?<>已选 <strong>{draftIds.length}</strong>{max?` / ${max}`:''} 条计划{hiddenSelectedCount>0?`（含其他筛选下 ${hiddenSelectedCount} 条）`:''}</>
        :shopMultiSelect&&draftShops.length>0
         ?<>已选 <strong>{draftShops.length}</strong> 家店铺（共 {visible.length} 条计划）</>
         :<>未选定计划（显示 {visible.length} 条）</>}</span>
       {visible.length>0&&!allVisibleSelected&&<button type="button" className={styles.textAction} disabled={!!max&&draftIds.length>=max} onClick={selectVisible}>全选当前结果</button>}
       {(draftIds.length>0||(shopMultiSelect&&draftShops.length>0))&&<button type="button" className={styles.textAction} onClick={()=>{setDraftIds([]);if(shopMultiSelect)setDraftShops([]);setOnlySelected(false);}}>清空已选</button>}
      </>}
    </div>
    <div className={styles.footerActions}>
     <Button type="button" variant="outline" onClick={onClose}>{mode==='single'?'关闭':'取消'}</Button>
     {mode==='multiple'&&<Button type="button" disabled={!allowEmpty&&draftIds.length===0} onClick={()=>onConfirm(draftIds,shopMultiSelect?draftShops:undefined)}>{confirmLabel||'确认选择'}</Button>}
    </div>
   </div>
  </div>
 </Dialog>;
}
