'use client';
import { Fragment, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { ProductCell, listingName } from './product-cell';
import './campaigns.css';

export const kindLabels = {discount:'折扣', voucher:'优惠券', gift:'赠品', addon:'加购'} as const;
export type CampaignKind = keyof typeof kindLabels;
export type SubItem = {code:string; name:string; itemId:number; modelId:number; cost:number|null};
type Voucher = {minimum:number; percent:number; amount:number; cap:number};
type SubDeal = {itemId:number; modelId:number; price:number; limit:number};
export type MarketingPlan = {
  kind:CampaignKind; id?:number; name?:string; start?:number; end?:number;
  voucher?:Voucher; scope?:'shop'|'product'; quantity?:number; minimum?:number; giftCount?:number; limit?:number; sub?:SubDeal;
};
type Period = {gmv:number;orders:number;margin:number|null;coverage?:number|null;missingCosts:string[];from:number|string;to:number|string};
export type Effect = {during:Period|null;before:Period|null};
export type Campaign = MarketingPlan & {
  id:number; name:string; start:number; end:number; ended:boolean; itemIds:number[]; used?:number;
  members:{itemId:number;models?:{modelId:number;price:number}[]}[]; subs:SubDeal[]; autoJoin:boolean;
  effect:Effect|null; disabledReason?:string;
};
export type Estimate = {
  rows:{linkId:string; modelId:number; name:string; sku:string; variant?:string; original:number; promo:number; final:number;
    margin:number|null; marginAfter:number|null; marginGift:number|null; belowFloor:boolean; loss:boolean}[];
  addOns:{name:string;price:number;margin:number|null}[];
  summary:{links:number;models:number;belowFloor:number;loss:number;averageConcession:number|null};
  conflicts:string[]; token?:string;
};
export const money = (n:number|null|undefined) => n == null ? '—' : '₱' + n.toLocaleString('en-PH',{maximumFractionDigits:2});
export const percent = (n:number|null|undefined) => n == null ? '缺成本' : n.toFixed(2)+'%';
const unitVoucher = ():Voucher => ({minimum:0, percent:0.1, amount:0, cap:100});
export function emptyPlan(kind:CampaignKind):MarketingPlan {
  const start = Math.floor(Date.now()/60000)*60+3600;
  const base = {kind,name:'',start,end:start+30*86400};
  if (kind === 'voucher') return {...base,scope:'product',quantity:100,voucher:unitVoucher()};
  if (kind === 'gift') return {...base,minimum:100,giftCount:1};
  if (kind === 'addon') return {...base,limit:1};
  return base;
}
function inputDate(seconds?:number) {
  return seconds ? new Date((seconds+8*3600)*1000).toISOString().slice(0,16) : '';
}
function parsedDate(input:string) {
  const ms = Date.parse(input + ':00+08:00');
  return Number.isFinite(ms) ? ms / 1000 : undefined;
}
export function dateTime(seconds:number) {
  return new Date(seconds*1000).toLocaleString('zh-CN',{timeZone:'Asia/Manila',month:'2-digit',day:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
}
/** 12/04 09:35, with the year only when it is not this year (Philippine time). */
export function shortDate(seconds:number) {
  const year = (v:number) => new Date(v*1000).toLocaleString('zh-CN',{timeZone:'Asia/Manila',year:'numeric'});
  return new Date(seconds*1000).toLocaleString('zh-CN',{timeZone:'Asia/Manila',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',
    ...(year(seconds)===year(Date.now()/1000) ? {} : {year:'numeric'})});
}
/** How far the campaign is from starting or ending, in whole days. */
export function timeLeft(c:{start:number;end:number;ended?:boolean}) {
  const now = Date.now()/1000, days = (v:number) => Math.max(1, Math.ceil(v/86400));
  if (c.ended || c.end <= now) return '已结束';
  if (c.start > now) return days(c.start-now)+' 天后开始';
  return '还剩 '+days(c.end-now)+' 天';
}
export function campaignStatus(c:Campaign) {
  const now = Date.now()/1000;
  return c.ended || c.end <= now ? '已结束' : c.start > now ? '未开始' : '进行中';
}
export function termsText(plan:MarketingPlan & {subs?:SubDeal[]}) {
  if (plan.kind === 'discount') return '每个规格单独定价';
  if (plan.kind === 'gift') return '满 '+money(plan.minimum)+' 送 '+(plan.giftCount ?? '—')+' 件';
  if (plan.kind === 'addon') return '加购价 '+money(plan.sub?.price ?? plan.subs?.[0]?.price)+' · 每单限 '+(plan.limit ?? plan.sub?.limit ?? '—')+' 件';
  const v = plan.voucher;
  if (!v) return '优惠券条款待核对';
  return (v.minimum ? '满 '+money(v.minimum) : '无门槛')+' · '+(v.percent ? '减 '+Number((100*v.percent).toFixed(2))+'% · '+(v.cap?'最多减 '+money(v.cap):'不封顶') : '减 '+money(v.amount));
}

function NumberField({label,value,onChange,min=0,step=0.01}:{label:string;value?:number;onChange:(v:number)=>void;min?:number;step?:number}) {
  return <label>{label}<input type="number" min={min} step={step} value={Number.isFinite(value) ? value : ''}
    onChange={e=>onChange(e.target.valueAsNumber)} /></label>;
}
export function CampaignFields({draft,onChange,subItems,disabled=false,productVoucherOnly=false}:{
  draft:MarketingPlan; onChange:(p:MarketingPlan)=>void; subItems:SubItem[]; disabled?:boolean; productVoucherOnly?:boolean;
}) {
  const patch = (next:Partial<MarketingPlan>) => onChange({...draft,...next});
  const voucher = draft.voucher || unitVoucher();
  const patchVoucher = (next:Partial<Voucher>) => patch({voucher:{...voucher,...next}});
  const [couponType,setCouponType] = useState<'amount'|'percent'>(voucher.amount ? 'amount':'percent');
  const sub = draft.sub;
  return <fieldset className="cm-fields co-two-col" disabled={disabled}>
    <label>活动名称<input value={draft.name ?? ''} maxLength={100} onChange={e=>patch({name:e.target.value})}/></label>
    <label>开始时间（菲律宾）<input type="datetime-local" value={inputDate(draft.start)} onChange={e=>patch({start:parsedDate(e.target.value)})}/></label>
    <label>结束时间（菲律宾）<input type="datetime-local" value={inputDate(draft.end)} onChange={e=>patch({end:parsedDate(e.target.value)})}/></label>
    {draft.kind === 'voucher' && <>
      {!productVoucherOnly && <label>券适用范围<select value={draft.scope ?? 'product'} onChange={e=>patch({scope:e.target.value as MarketingPlan['scope']})}>
        <option value="product">商品券</option><option value="shop">全店券</option></select></label>}
      <NumberField label="使用门槛（₱）" value={voucher.minimum} onChange={minimum=>patchVoucher({minimum})}/>
      <label>优惠方式<select value={couponType} onChange={e=>{
        const kind = e.target.value as 'amount'|'percent'; setCouponType(kind);
        patchVoucher(kind === 'percent' ? {percent:0.1,amount:0,cap:voucher.cap || 100} : {amount:10,percent:0,cap:0});
      }}><option value="percent">按比例减</option><option value="amount">满减金额</option></select></label>
      {couponType === 'percent' ? <>
        <NumberField label="减免比例（%）" value={Number((voucher.percent*100).toFixed(4))} onChange={n=>patchVoucher({percent:n/100})}/>
        <NumberField label="最多减（₱）" value={voucher.cap} onChange={cap=>patchVoucher({cap})}/>
      </> : <NumberField label="减免金额（₱）" value={voucher.amount} onChange={amount=>patchVoucher({amount})}/>}
      <NumberField label="发券张数" value={draft.quantity} min={1} step={1} onChange={quantity=>patch({quantity})}/>
    </>}
    {(draft.kind === 'gift' || draft.kind === 'addon') && <>
      <label>副商品规格<select value={sub ? sub.itemId+'/'+sub.modelId : ''} onChange={e=>{
        const selected = subItems.find(a => a.itemId+'/'+a.modelId === e.target.value);
        patch({sub:selected ? {itemId:selected.itemId,modelId:selected.modelId,price:draft.kind==='gift'?0:sub?.price ?? 1,limit:sub?.limit ?? 1} : undefined});
      }}><option value="">选择在售配件规格</option>{subItems.map(a=><option key={a.itemId+'/'+a.modelId} value={a.itemId+'/'+a.modelId}>{a.name} · {a.code}</option>)}</select>
        {!subItems.length && <small>店里还没有单独在售的配件；赠品和加购的副商品须是本店在售商品，先把要送或加购的配件上架</small>}</label>
      {draft.kind === 'gift' ? <>
        <NumberField label="满额赠门槛（₱）" value={draft.minimum} onChange={minimum=>patch({minimum})}/>
        <NumberField label="每单送几件" value={draft.giftCount} min={1} step={1} onChange={giftCount=>patch({giftCount,...(sub?{sub:{...sub,limit:giftCount}}:{})})}/>
      </> : <>
        {sub && <NumberField label="加购价（₱）" value={sub.price} onChange={price=>patch({sub:{...sub,price}})}/>}
        <NumberField label="每单限购" value={draft.limit} min={1} step={1} onChange={limit=>patch({limit,...(sub?{sub:{...sub,limit}}:{})})}/>
      </>}
    </>}
  </fieldset>;
}

export type DealChange = {name?:string;end?:number;minimum?:number;giftCount?:number;limit?:number};
export function dealChanged(campaign:Campaign, edit:DealChange) {
  return (['name','end','minimum','giftCount','limit'] as const).some(key=>edit[key]!==undefined && edit[key]!==campaign[key]);
}
export function DealEditFields({campaign,edit,onChange}:{campaign:Campaign;edit:DealChange;onChange:(edit:DealChange)=>void}) {
  return <fieldset className="cm-fields co-two-col">
    <label>活动名称<input maxLength={100} value={edit.name ?? campaign.name} onChange={e=>onChange({...edit,name:e.target.value})}/></label>
    <label>结束时间（菲律宾）<input type="datetime-local" value={inputDate(edit.end ?? campaign.end)}
      onChange={e=>onChange({...edit,end:parsedDate(e.target.value)})}/></label>
    {campaign.kind==='gift' ? <>
      <NumberField label="满额赠门槛（₱）" value={edit.minimum ?? campaign.minimum} onChange={minimum=>onChange({...edit,minimum})}/>
      <NumberField label="每单送几件" value={edit.giftCount ?? campaign.giftCount} min={1} step={1} onChange={giftCount=>onChange({...edit,giftCount})}/>
    </> : <NumberField label="每单限购" value={edit.limit ?? campaign.limit} min={1} step={1} onChange={limit=>onChange({...edit,limit})}/>}
  </fieldset>;
}
export type VoucherChange = {name?:string;start?:number;end?:number;quantity?:number;voucher?:Voucher};
/** Only the fields Shopee lets a seller change: an ongoing voucher keeps its terms and start. */
export function VoucherEditFields({campaign,edit,onChange}:{campaign:Campaign;edit:VoucherChange;onChange:(e:VoucherChange)=>void}) {
  const upcoming = campaign.start > Date.now()/1000;
  const before = campaign.voucher ?? unitVoucher(), voucher = edit.voucher ?? before;
  const patch = (next:Partial<VoucherChange>) => onChange({...edit,...next});
  const patchVoucher = (next:Partial<Voucher>) => patch({voucher:{...voucher,...next}});
  return <fieldset className="cm-fields co-two-col">
    <p className="cm-edit-rule">{upcoming
      ? '这张券还没开始：满多少、减多少、张数和结束时间都能改，开始时间只能提前。'
      : '这张券正在进行：Shopee 只允许改券名、增加张数、延后结束时间。满多少、减多少要变，可以提前结束后新建一张。'}</p>
    <label>券名<input value={edit.name ?? campaign.name} maxLength={100} onChange={e=>patch({name:e.target.value})}/></label>
    {upcoming && <label>开始时间（菲律宾，只能提前）<input type="datetime-local" max={inputDate(campaign.start)}
      value={inputDate(edit.start ?? campaign.start)} onChange={e=>patch({start:parsedDate(e.target.value)})}/></label>}
    <label>结束时间（菲律宾{upcoming ? '' : '，只能延后'}）<input type="datetime-local" min={upcoming ? undefined : inputDate(campaign.end)}
      value={inputDate(edit.end ?? campaign.end)} onChange={e=>patch({end:parsedDate(e.target.value)})}/></label>
    <NumberField label={'发券张数' + (campaign.used ? '（已领 ' + campaign.used + ' 张）' : '')} value={edit.quantity ?? campaign.quantity}
      min={upcoming ? Math.max(1, campaign.used ?? 0) : campaign.quantity ?? 1} step={1} onChange={quantity=>patch({quantity})}/>
    {upcoming && <>
      <NumberField label="使用门槛（₱）" value={voucher.minimum} onChange={minimum=>patchVoucher({minimum})}/>
      {before.percent > 0 ? <>
        <NumberField label="减免比例（%）" value={Number((voucher.percent*100).toFixed(4))} onChange={n=>patchVoucher({percent:n/100})}/>
        <NumberField label="最多减（₱）" value={voucher.cap} onChange={cap=>patchVoucher({cap})}/>
      </> : <NumberField label="减免金额（₱）" value={voucher.amount} onChange={amount=>patchVoucher({amount})}/>}
    </>}
  </fieldset>;
}
export function voucherChanged(campaign:Campaign, edit:VoucherChange) {
  const v = edit.voucher;
  return (edit.name !== undefined && edit.name.trim() !== campaign.name) || (edit.start !== undefined && edit.start !== campaign.start) ||
    (edit.end !== undefined && edit.end !== campaign.end) || (edit.quantity !== undefined && edit.quantity !== campaign.quantity) ||
    (!!v && (['minimum','amount','percent','cap'] as const).some(k => v[k] !== campaign.voucher?.[k]));
}
type EstimateLink = {id:string;name:string;image?:string};
/** The estimate grouped by product, so each listing is named once with its picture and its models below. */
export function CampaignEstimate({estimate,links=[],shop}:{estimate:Estimate;links?:EstimateLink[];shop?:string}) {
  const s = estimate.summary;
  const groups = [...estimate.rows.reduce((m,r)=>m.set(r.linkId,[...(m.get(r.linkId) ?? []),r]),new Map<string,Estimate['rows']>())];
  const tiles:[string,string|number,string?][] = [['商品',s.links],['规格',s.models],['低于利润底线',s.belowFloor,s.belowFloor?'warn':''],
    ['亏本',s.loss,s.loss?'danger':''],['平均每单比原价少收',money(s.averageConcession)]];
  return <section className="cm-estimate" aria-label="活动测算">
    <div className="cm-tiles">{tiles.map(([label,value,tone])=><div key={label} className={'cm-tile '+(tone||'')}><span>{label}</span><strong>{value}</strong></div>)}</div>
    {(estimate.conflicts ?? []).map((v,i)=><p key={i} className="co-alert" role="alert">{v}</p>)}
    <div className="cm-scroll cm-table-wrap"><table className="cm-table"><thead><tr>{['规格','原价','折扣价','券后到手价','只折扣利润率','叠券利润率','计赠品利润率',''].map(k=><th key={k}>{k}</th>)}</tr></thead>
    <tbody>{groups.map(([linkId,rows])=>{
      const link = links.find(l=>l.id===linkId);
      return <Fragment key={linkId}>
        <tr className="cm-group-row"><td colSpan={8}><ProductCell image={link?.image} title={listingName(link?.name ?? rows[0].name, shop)} meta={rows.length+' 个规格'} size={36}/></td></tr>
        {rows.map(r=><tr key={linkId+'/'+r.sku}>
          <td>{r.variant || r.sku}{r.variant && <small>{r.sku}</small>}</td><td>{money(r.original)}</td><td>{money(r.promo)}</td><td>{money(r.final)}</td>
          <td>{percent(r.margin)}</td><td>{percent(r.marginAfter)}</td><td>{percent(r.marginGift)}</td>
          <td>{r.loss ? <Badge tone="danger">亏本</Badge> : r.belowFloor ? <Badge tone="warn">低于底线</Badge> : null}</td>
        </tr>)}
      </Fragment>;
    })}</tbody></table></div>
    {estimate.addOns.map((r,i)=><p key={i}>{r.name} · 加购价 {money(r.price)} · 加购利润率 {percent(r.margin)}</p>)}
  </section>;
}
