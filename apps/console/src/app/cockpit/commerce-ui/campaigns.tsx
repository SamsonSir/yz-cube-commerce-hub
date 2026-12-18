'use client';
import {Fragment,useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Drawer} from '@/components/ui/drawer';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {ChoiceCards} from '@/components/ui/choice-cards';
import {Segmented} from '@/components/ui/segmented';
import {Steps} from '@/components/ui/steps';
import {Switch} from '@/components/ui/switch';
import {commerce,useCommerceRole} from './client';
import {Actions,Alert,message,useAction,useLoad} from './catalog-fields';
import {SkuMapPanel} from './campaigns-sku';
import {ProductCell,listingName} from './product-cell';
import {
  CampaignFields,DealEditFields,dealChanged,VoucherEditFields,campaignStatus,emptyPlan,kindLabels,money,percent,shortDate,termsText,timeLeft,voucherChanged,
  type Campaign,type DealChange,type CampaignKind,type Effect,type Estimate,type MarketingPlan,type SubItem,type VoucherChange,
} from './campaign-fields';

type LiveModel = {sku:string;name:string;modelId:number;original:number;promo:number;costKnown?:boolean;cost?:number|null};
type LiveLink = {id:string;name:string;itemId:number;groupId:string;groupName:string;category:string;models:LiveModel[];image?:string};
type Catalog = {revision:number;campaigns:Campaign[];links:LiveLink[];accessories:SubItem[];
  plannedDefaults:{kind:CampaignKind;name?:string;start?:number;end?:number}[];effectNote?:string};
type Purpose = 'join'|'remove'|'end'|'edit';
type Step = string | {name?:string;label?:string;state?:string;status?:string;message?:string;error?:string};
type Receipt = {status:'done'|'failed';steps:Step[];error?:string;campaignId?:number};
type Setup = {initialIds?:string[];campaign?:Campaign;action?:Purpose;batch?:boolean};
const statuses = ['进行中','未开始','已结束'];
const kinds = Object.keys(kindLabels) as CampaignKind[];
const displayResult = (s:string|undefined) => ({done:'完成',pending:'待处理',running:'处理中',failed:'失败',skipped:'已跳过'}[s||''] || s || '');
type Period = NonNullable<Effect['during']>;
// A margin worked out from a small share of sales with known cost would mislead, so it is only shown when most sales have cost.
function marginText(v:Period) {
  if (v.margin == null) return v.orders ? '利润率缺成本' : '';
  if (v.coverage != null && v.coverage < 0.8) return '利润率：成本不全';
  return '利润率 '+percent(v.margin);
}
const coverageNote = (v:Period) => v.margin != null && v.coverage != null && v.coverage < 0.995
  ? '只有 '+Math.round(v.coverage*100)+'% 的销售额能对上成本' : undefined;
function EffectCell({effect}:{effect?:Effect|null}) {
  const v = effect?.during, before = effect?.before;
  if (!v) return <span className="co-muted">活动开始后显示</span>;
  return <div className="cm-effect" title={coverageNote(v)}>
    <strong>{money(v.gmv)}</strong><span> · {v.orders} 单</span>
    {marginText(v) && <small>{marginText(v)}</small>}
    {before && <small>活动前同样天数 {money(before.gmv)} · {before.orders} 单</small>}
  </div>;
}
function EffectTiles({effect}:{effect:Effect}) {
  return <div className="cm-tiles two">{([['活动期',effect.during],['活动前同样天数',effect.before]] as const).map(([label,v])=>
    <div key={label} className="cm-tile"><span>{label}{v && <em>{periodDate(v.from)} ～ {periodDate(v.to)}</em>}</span>
      {v ? <><strong>{money(v.gmv)}</strong><small>{v.orders} 单{marginText(v) ? ' · '+marginText(v) : ''}</small>
        {coverageNote(v) && <small>{coverageNote(v)}</small>}
        {!!v.missingCosts?.length && <small>缺成本的规格：{v.missingCosts.join('、')}</small>}</>
        : <small>暂无完整数据</small>}
    </div>)}</div>;
}
function periodDate(value:string|number) {
  return typeof value === 'string' ? value : shortDate(value > 1e12 ? value/1000 : value);
}
const modelKey = (link:LiveLink, model:LiveModel) => link.itemId+'/'+model.modelId;
const priceRange = (models:LiveModel[]) => {
  const prices = models.map(m=>m.promo).filter(n=>n>0);
  if (!prices.length) return '—';
  const low = Math.min(...prices), high = Math.max(...prices);
  return low===high ? money(low) : money(low)+' – '+money(high);
};
function ProductChooser({links,ids,setIds,disabled,all,setAll,prices,setPrices,estimate}:{links:LiveLink[];ids:string[];setIds:(next:string[])=>void;
  disabled:boolean;all:boolean;setAll?:(b:boolean)=>void;prices:Record<string,number>;setPrices?:(prices:Record<string,number>)=>void;estimate?:Estimate}) {
  const {shopName} = useCommerceRole();
  const [group,setGroup] = useState(''),[search,setSearch] = useState('');
  const visible = links.filter(l=>(!group || l.groupId===group)
    && (l.name+' '+l.itemId+' '+l.models.map(m=>m.sku).join(' ')).toLowerCase().includes(search.trim().toLowerCase()));
  const count = all ? links.length : ids.length;
  const [expanded,setExpanded] = useState<string[]>([]);
  const warnings = (rows:Estimate['rows']) => <>
    {rows.some(r=>r.belowFloor) && <Badge tone="warn">低于底线</Badge>}
    {rows.some(r=>r.loss) && <Badge tone="danger">亏本</Badge>}
    {rows.some(r=>r.marginGift==null) && <Badge>缺成本</Badge>}
  </>;
  function price(link:LiveLink, models:LiveModel[], value:string) {
    const next = {...prices};
    for (const model of models) {
      if (value === '') delete next[modelKey(link,model)];
      else next[modelKey(link,model)] = Number(value);
    }
    setPrices?.(next);
  }
  return <fieldset className="cm-picker">
    <legend>选商品</legend>
    <div className="cm-picker-bar">
      {setAll ? <Switch label="全店商品" checked={all} onChange={on=>{setAll(on);setIds(on ? links.map(l=>l.id) : []);}}>全店商品</Switch>
        : <span className="co-muted">{disabled ? '全店券对所有商品生效' : ''}</span>}
      <select aria-label="按组别筛选" value={group} onChange={e=>setGroup(e.target.value)}>
        <option value="">全部组别</option>{[...new Map(links.map(l=>[l.groupId,l.groupName])).entries()].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
      <input type="search" aria-label="搜索在售商品" placeholder="搜商品名或规格编码" value={search} onChange={e=>setSearch(e.target.value)}/>
      <span className="cm-picked">已选 <b>{count}</b> / {links.length}</span>
    </div>
    {setPrices && <p className="co-muted">填整条链接统一的折扣价，或展开按规格填。</p>}
    <table className="cm-table cm-sticky-table"><thead><tr><th>选择</th><th>商品</th><th>组别</th><th>规格</th><th>当前售价</th>{setPrices && <th>折扣价（₱）</th>}</tr></thead>
      <tbody>{visible.map(l=>{
        const checked = all || ids.includes(l.id), open = expanded.includes(l.id);
        const rows = estimate?.rows.filter(r=>r.linkId===l.id) ?? [];
        const title = listingName(l.name,shopName);
        const value = l.models[0] && prices[modelKey(l,l.models[0])];
        return <Fragment key={l.id}><tr>
          <td><input type="checkbox" checked={checked} disabled={all} aria-label={'选择 '+title}
            onChange={e=>setIds(e.target.checked?[...ids,l.id]:ids.filter(id=>id!==l.id))}/></td>
          <td><ProductCell image={l.image} title={title}/>{!open && warnings(rows)}</td>
          <td>{l.groupName}</td>
          <td><button type="button" aria-expanded={open} aria-controls={'campaign-specs-'+l.id}
            onClick={()=>setExpanded(open ? expanded.filter(id=>id!==l.id) : [...expanded,l.id])}>{l.models.length} 个 {open?'▴':'▾'}</button></td>
          <td>{priceRange(l.models)}</td>
          {setPrices && <td><input type="number" min="0.01" step="0.01" aria-label={title+' 的统一折扣价'}
            placeholder="按规格" disabled={!checked} value={l.models.every(m=>prices[modelKey(l,m)]===value) ? value??'' : ''}
            onChange={e=>price(l,l.models,e.target.value)}/></td>}
        </tr><tr id={'campaign-specs-'+l.id} hidden={!open}><td colSpan={setPrices?6:5}>
          {open && <table className="cm-table"><thead><tr><th>规格 / 编码</th><th>原价</th><th>{setPrices ? '折扣价（₱）' : estimate ? '预计到手价' : '当前售价'}</th><th>成本</th><th>利润率</th></tr></thead>
            <tbody>{l.models.map(m=>{
              const estimate = rows.find(r=>r.modelId===m.modelId);
              return <tr key={m.modelId}><td>{m.name || m.sku}{m.name && m.name !== m.sku && <small>{m.sku}</small>}</td><td>{money(m.original)}</td>
                <td>{setPrices && checked ? <input type="number" min="0.01" max={m.original} step="0.01"
                  aria-label={(m.name || m.sku)+' 的折扣价'} value={prices[modelKey(l,m)] ?? ''} placeholder={String(estimate?.promo ?? m.promo)}
                  onChange={e=>price(l,[m],e.target.value)}/> : money(estimate?.final ?? m.promo)}</td>
                <td>{m.cost==null?'—':'¥'+m.cost.toFixed(2)}</td><td>{estimate ? <>{percent(estimate.marginGift ?? estimate.marginAfter ?? estimate.margin)} {warnings([estimate])}</> : '—'}</td></tr>;
            })}</tbody></table>}
        </td></tr></Fragment>;
      })}</tbody></table>
    {!visible.length && <p className="co-empty">没有符合条件的在售商品</p>}
  </fieldset>;
}
const kindChoices = (accessories:number) => ([
  {value:'discount',title:'折扣',description:'给每个规格设折扣价，买家在商品页直接看到降价。'},
  {value:'voucher',title:'优惠券',description:'满额减钱或打折，可以全店用，也可以只给部分商品。'},
  {value:'gift',title:'赠品',description:accessories ? '买满一定金额，送一件店里在售的配件。' : '店里还没有单独在售的配件，暂时用不了。',disabled:!accessories},
  {value:'addon',title:'加购',description:accessories ? '买商品时，可以加钱换购一件在售配件。' : '店里还没有单独在售的配件，暂时用不了。',disabled:!accessories},
] as {value:CampaignKind;title:string;description:string;disabled?:boolean}[]);
function CampaignSummary({campaign}:{campaign:Campaign}) {
  return <div className="cm-summary">
    <Badge tone="wine">{kindLabels[campaign.kind]}</Badge>
    <strong>{campaign.name}</strong>
    <span>{termsText(campaign)}</span>
    <span className="co-muted">{shortDate(campaign.start)} – {shortDate(campaign.end)} · {timeLeft(campaign)}</span>
  </div>;
}
function Wizard({data,setup,close,refresh}:{data:Catalog;setup:Setup;close:()=>void;refresh:()=>void}) {
  const {simulated,liveWrite,canOperate,shopId,shopName} = useCommerceRole();
  const action=setup.action ?? 'join', existing=setup.campaign;
  const [stage,setStage] = useState(setup.batch || existing ? 2 : 1);
  const [plan,setPlan] = useState<MarketingPlan>(() => existing ? {kind:existing.kind,id:existing.id} : emptyPlan('discount'));
  const [selected,setSelected] = useState(()=>(setup.initialIds ?? []).filter(id=>data.links.some(l=>l.id===id)));
  const [all,setAll] = useState(false);
  const [prices,setPrices] = useState<Record<string,number>>({});
  const [edit,setEdit] = useState<VoucherChange & DealChange>({});
  const [preview,setPreview] = useState<Estimate>(),[previewError,setPreviewError] = useState(''),[previewing,setPreviewing] = useState(false);
  const [tryPreview,setTryPreview] = useState(0);
  const [receipt,setReceipt] = useState<Receipt>();
  const [sending,setSending] = useState(false),[sendError,setSendError] = useState('');
  const sendLock = useRef(false), requestId = useRef('');
  const matched = data.campaigns.find(c=>c.kind===plan.kind && c.id===plan.id);
  const source = existing || matched;
  const candidates = data.links.filter(l=>action!=='remove' || source?.itemIds.includes(l.itemId));
  const isShopVoucher = plan.kind==='voucher' && (source || plan).scope==='shop';
  const fullShop = action==='join' && (all || isShopVoucher);
  const chosen = data.links.filter(l=>fullShop || selected.includes(l.id));
  const linkIds = action==='end' || action==='edit' ? [] : chosen.map(l=>l.id);
  const body = useMemo(()=>action==='edit' ? {plan,action,edit} : ({plan,action,fullShop,linkIds,discountPrices:
    Object.fromEntries(chosen.flatMap(l=>l.models.filter(m=>prices[modelKey(l,m)]!==undefined).map(m=>[modelKey(l,m),prices[modelKey(l,m)]])))}),
    [plan,action,fullShop,JSON.stringify(linkIds),prices,edit]);
  const bodyKey = JSON.stringify(body);
  const confirmedPreview = useRef('');
  const mayProceed = action==='end' || (action==='edit' ? !!existing && (existing.kind==='voucher' ? voucherChanged(existing,edit) : dealChanged(existing,edit)) : chosen.length>0 && (plan.id || (plan.name?.trim() && plan.start && plan.end && plan.end>plan.start
    && (!['gift','addon'].includes(plan.kind) || plan.sub))));
  const shouldPreview = stage===2 && !!mayProceed;
  const currentPreview = confirmedPreview.current===bodyKey ? preview : undefined;
  useEffect(()=>{
    if (!shouldPreview) return;
    let active=true;
    confirmedPreview.current=''; setPreview(undefined);setPreviewError('');setPreviewing(true);
    const t=setTimeout(()=>{commerce<Estimate>('/marketing/preview','POST',body).then(result=>{
      if(active){setPreview(result);confirmedPreview.current=bodyKey;}
    }).catch(e=>{if(active)setPreviewError(message(e));}).finally(()=>{if(active)setPreviewing(false);});},200);
    return ()=>{active=false;clearTimeout(t);};
  },[bodyKey,shouldPreview,tryPreview]);
  function change(p:MarketingPlan) { setPlan(p);setReceipt(undefined);setSendError(''); }
  function chooseKind(kind:CampaignKind) {change(emptyPlan(kind));setPrices({});setAll(false);}
  async function apply() {
    if(sendLock.current || !preview?.token || confirmedPreview.current!==bodyKey || !canOperate || !(simulated || liveWrite))return;
    sendLock.current=true; setSending(true);setSendError('');
    try {
      const response=await commerce<Receipt>('/marketing/apply','POST',{
        ...body,previewToken:preview.token,confirmed:true,requestId:requestId.current,
      });
      setReceipt(response);
      if(response.status==='done')refresh();
    } catch(e) {setSendError(message(e));}
    finally {sendLock.current=false;setSending(false);}
  }
  const title = action==='edit'?(plan.kind==='voucher'?'改券':'修改活动规则'):action==='end'?'提前结束活动':action==='remove'?'移出商品':existing?'加入活动':setup.batch?'加入活动':'新建活动';
  const editTerms = action==='join' && !plan.id;
  const footer = <Actions>
    {stage>1 && !sending && !receipt && !sendError && <Button variant="outline" onClick={()=>setStage(stage-1)}>上一步</Button>}
    {stage===1 && <Button onClick={()=>setStage(2)}>下一步</Button>}
    {stage===2 && <Button disabled={!mayProceed || !currentPreview?.token || !!currentPreview.conflicts.length || previewing}
      onClick={()=>{requestId.current=crypto.randomUUID();setStage(3);}}>下一步</Button>}
    {stage===3 && (receipt?.status==='done' ? <Button onClick={close}>完成</Button>
      : <Button disabled={sending || !canOperate || !(simulated || liveWrite)} onClick={()=>void apply()}>
        {receipt?.status==='failed'||sendError?'重试此步':action==='end'?'确认提前结束':'确定并同步'}</Button>)}
  </Actions>;
  return <Drawer size={action === 'end' ? 'sm' : action === 'edit' ? 'md' : 'lg'} title={title} onClose={close} busy={sending} footer={<>
    {stage===2 && <p className="cm-preview-summary" role="status">{currentPreview
      ? `商品 ${currentPreview.summary.links} · 规格 ${currentPreview.summary.models} · 低于底线 ${currentPreview.summary.belowFloor} · 亏本 ${currentPreview.summary.loss} · 缺成本 ${currentPreview.rows.filter(r=>r.marginGift==null).length}`
      : shouldPreview ? (previewError ? '测算未完成' : '正在测算…') : '填写活动内容后自动测算'}</p>}
    {footer}</>}><div className="cm-form">
    <Steps steps={['选类型',action==='edit'?'改活动内容':action==='end'?'确认范围':plan.kind==='discount'?'选商品和折扣价':'选商品','确定']} current={stage}/>
    {stage===1 && <ChoiceCards label="活动类型" options={kindChoices(data.accessories.length)} value={plan.kind} onChange={chooseKind}/>}
    {stage===2 && <>
      {setup.batch && !existing && <div className="co-two-col">
        <label>活动类型<select value={plan.kind} onChange={e=>chooseKind(e.target.value as CampaignKind)}>{kinds.map(k=><option key={k} value={k}>{kindLabels[k]}</option>)}</select></label>
        <label>参加的活动<select value={plan.id ?? ''} onChange={e=>change(e.target.value?{kind:plan.kind,id:Number(e.target.value)}:emptyPlan(plan.kind))}>
          <option value="">新建{kindLabels[plan.kind]}活动</option>{data.campaigns.filter(c=>c.kind===plan.kind && !c.ended && c.end>Date.now()/1000 && !(c.kind==='voucher' && c.scope==='shop')).map(c=><option key={c.id} value={c.id} disabled={!!c.disabledReason}>{c.name}{c.disabledReason?' · '+c.disabledReason:''}</option>)}
        </select></label></div>}
      {source && <CampaignSummary campaign={source}/>}
      {action==='edit' && existing && (existing.kind==='voucher'
        ? <VoucherEditFields campaign={existing} edit={edit} onChange={setEdit}/>
        : <DealEditFields campaign={existing} edit={edit} onChange={setEdit}/>)}
      {editTerms && <CampaignFields draft={plan} onChange={change} subItems={data.accessories}/>}
      {action!=='end' && action!=='edit' && <ProductChooser links={candidates} ids={selected} setIds={setSelected} disabled={isShopVoucher} all={fullShop}
        setAll={action==='join' && !isShopVoucher?setAll:undefined} prices={prices} estimate={currentPreview}
        setPrices={plan.kind==='discount' && action==='join' ? setPrices : undefined}/>}
      {action==='end' && <p className="ui-notice">活动里的商品会一起结束活动，结束后不能恢复。</p>}
      <Alert text={shouldPreview ? previewError : ''} retry={()=>setTryPreview(v=>v+1)}/>
      {currentPreview?.conflicts.map((conflict,i)=><Alert key={i} text={conflict}/>)}
      {currentPreview?.addOns.map((row,i)=><p key={i}>{row.name} · 加购价 {money(row.price)} · 加购利润率 {percent(row.margin)}</p>)}
    </>}
    {stage===3 && <>
      <dl className="cm-facts">
        <div><dt>店铺</dt><dd>{shopName}（{shopId}）</dd></div>
        <div><dt>活动</dt><dd><Badge tone="wine">{kindLabels[plan.kind]}</Badge> {source?.name || plan.name}</dd></div>
        <div><dt>这次要做</dt><dd>{title}</dd></div>
        {preview && <div><dt>涉及</dt><dd>{preview.summary.links} 个商品 · {preview.summary.models} 个规格{preview.summary.loss ? <> · <Badge tone="danger">亏本 {preview.summary.loss} 个</Badge></> : ''}</dd></div>}
      </dl>
      {sending && <p role="status" className="co-muted">正在写入 Shopee 并回读核对…</p>}
      {!!receipt?.steps.length && <ul className="cm-receipt">{receipt.steps.map((step,i)=>{
        const text = typeof step==='string' ? step : step.name || step.label || '';
        const state = typeof step==='string' ? '' : step.state || step.status || '';
        return <li key={i}><span>{text}</span>{state && <Badge tone={state==='done'?'good':state==='failed'?'danger':'neutral'}>{displayResult(state)}</Badge>}
          {typeof step!=='string' && (step.error || step.message) && <small>{step.error || step.message}</small>}</li>;
      })}</ul>}
      {receipt?.status==='done' && <p role="status" className="ui-notice ok">活动已更新</p>}
      {!(simulated || liveWrite) && <p className="ui-notice">写入 Shopee 的开关还没打开，现在只能看测算，不能真的同步。</p>}
      <Alert text={sendError || receipt?.error || ''}/>
    </>}
  </div></Drawer>;
}

function Members({campaign,links}:{campaign:Campaign;links:LiveLink[]}) {
  const {shopName} = useCommerceRole();
  const link = (itemId:number) => links.find(l=>l.itemId===itemId);
  if (campaign.kind==='voucher' && campaign.scope==='shop') return <p className="co-muted">全店商品自动适用</p>;
  if (!campaign.members.length) return <p className="co-muted">活动里还没有商品</p>;
  return <div className="cm-scroll cm-table-wrap"><table className="cm-table"><thead><tr><th>商品</th><th>{campaign.kind==='discount'?'活动价':'规格'}</th></tr></thead>
    <tbody>{campaign.members.map(m=>{
      const l=link(m.itemId), prices=(m.models ?? []).map(x=>x.price);
      return <tr key={m.itemId}>
        <td><ProductCell image={l?.image} title={l ? listingName(l.name,shopName) : '商品 '+m.itemId} meta={l?.groupName}/></td>
        <td>{campaign.kind==='discount' && prices.length
          ? <>{Math.min(...prices)===Math.max(...prices) ? money(prices[0]) : money(Math.min(...prices))+' – '+money(Math.max(...prices))}<small>{prices.length} 个规格参加</small></>
          : l ? l.models.length+' 个规格' : '—'}</td>
      </tr>;})}</tbody></table></div>;
}
const statusTone = (c:Campaign) => ({进行中:'good',未开始:'info',已结束:'neutral'} as const)[campaignStatus(c)];
function Detail({campaign,data,close,open}:{campaign:Campaign;data:Catalog;close:()=>void;open:(s:Setup)=>void}) {
  const {canOperate} = useCommerceRole();
  const ended = campaignStatus(campaign)==='已结束';
  const shopWide = campaign.kind==='voucher' && campaign.scope==='shop';
  const subName = (s:{itemId:number;modelId:number}) => data.accessories.find(a=>a.itemId===s.itemId && a.modelId===s.modelId)?.name
    ?? data.links.find(l=>l.itemId===s.itemId)?.name ?? '商品 '+s.itemId;
  return <Drawer size="md" title={campaign.name} onClose={close} footer={canOperate && !ended && <Actions>
      {!shopWide && <Button variant="outline" onClick={()=>open({campaign,action:'join'})}>加商品</Button>}
      {!shopWide && !!campaign.itemIds.length && <Button variant="outline" onClick={()=>open({campaign,action:'remove'})}>移出商品</Button>}
      {campaign.kind==='voucher' && <Button variant="outline" onClick={()=>open({campaign,action:'edit'})}>改券</Button>}
      {['gift','addon'].includes(campaign.kind) && campaignStatus(campaign)==='未开始' &&
        <Button variant="outline" onClick={()=>open({campaign,action:'edit'})}>改活动规则</Button>}
      <Button variant="outline" onClick={()=>open({campaign,action:'end'})}>提前结束</Button>
    </Actions>}><div className="cm-form">
    <div className="cm-badges"><Badge tone="wine">{kindLabels[campaign.kind]}</Badge>
      <Badge tone={statusTone(campaign)}>{campaignStatus(campaign)}</Badge></div>
    <dl className="cm-facts">
      <div><dt>时间</dt><dd>{shortDate(campaign.start)} – {shortDate(campaign.end)}<small>{timeLeft(campaign)}</small></dd></div>
      <div><dt>{campaign.kind === 'discount' ? '折扣价' : campaign.kind === 'voucher' ? (shopWide ? '全店券规则' : '优惠券规则') : campaign.kind === 'addon' ? '加购价与限购' : '赠品门槛'}</dt><dd>{termsText(campaign)}</dd></div>
      {campaign.kind==='voucher' && campaign.quantity != null && <div><dt>张数</dt><dd>{campaign.quantity} 张{campaign.used != null ? '，已领 '+campaign.used+' 张' : ''}</dd></div>}
      {!!campaign.subs.length && <div><dt>副商品</dt><dd>{campaign.subs.map(s=>subName(s)+(campaign.kind==='addon'?' · 加购价 '+money(s.price):'')+' · 每单 '+s.limit+' 件').join('；')}</dd></div>}
    </dl>
    <h3>效果对比</h3>
    {campaign.effect ? <EffectTiles effect={campaign.effect}/> : <p className="co-muted">活动开始后显示</p>}
    {data.effectNote && <p className="co-muted">{data.effectNote}</p>}
    <h3>活动商品</h3>
    <Members campaign={campaign} links={data.links}/>

  </div></Drawer>;
}
export function CampaignsView() {
  const {canOperate} = useCommerceRole();
  const [fresh,setFresh] = useState(false);
  const load = useLoad(useCallback(() => commerce<Catalog>('/marketing'+(fresh?'?refresh=1':'')), [fresh]));
  const toggle = useAction(load.refresh);
  const [status,setStatus] = useState('进行中'), [kind,setKind] = useState<'all'|CampaignKind>('all');
  const [setup,setSetup] = useState<Setup|null>(null), [detailId,setDetailId] = useState<string>();
  const [mapping,setMapping] = useState(false);
  const batch = useRef(false);
  const data = load.data;
  useEffect(()=>{
    if (!data || batch.current) return;
    batch.current = true;
    const query = new URLSearchParams(window.location.search);
    if (query.get('tab') === 'sku-map') {
      setMapping(true);
      return;
    }
    const ids = query.get('links')?.split(',').filter(Boolean) ?? [];
    if (ids.length && canOperate) setSetup({initialIds:ids,batch:true});
  },[data,canOperate]);
  function closeMapping() {
    setMapping(false);
    const url = new URL(window.location.href);
    if (url.searchParams.get('tab') !== 'sku-map') return;
    url.searchParams.delete('tab');
    window.history.replaceState(null, '', url);
  }
  const heading = (actions?:ReactNode) => <div className="page-heading">
    <div><h1>营销活动</h1><p className="co-muted">店铺的折扣、优惠券、赠品和加购。利润率按价格表里的成本测算。</p></div>
    {actions && <div className="cm-actions">{actions}</div>}</div>;
  if (!data) return <section className="cm-page">{heading()}
    {load.loading && <p role="status" className="co-muted">正在读取店铺活动和在售商品…</p>}<Alert text={load.error} retry={load.refresh}/></section>;
  const matches = (c:Campaign) => kind==='all' || c.kind===kind;
  const shown = data.campaigns.filter(c=>campaignStatus(c)===status && matches(c));
  const detail = data.campaigns.find(c=>c.kind+c.id===detailId);
  const open = (s:Setup) => {setDetailId(undefined);setSetup(s);};
  const noCost = data.links.flatMap(l=>l.models).filter(m=>m.costKnown===false).length;
  async function autoJoin(c:Campaign, on:boolean) {
    await toggle.run(async()=>{load.setData(await commerce<Catalog>('/marketing/auto-join','POST',{kind:c.kind,id:c.id,on,revision:data!.revision}));});
  }
  return <section className="cm-page">
    {heading(<>
      <Button variant="outline" disabled={load.loading} onClick={()=>{if(fresh)load.refresh();else setFresh(true);}}>刷新</Button>
      {!noCost && <Button variant="outline" disabled={!data.links.length} onClick={()=>setMapping(true)}>规格对应商品库</Button>}
      {canOperate && <Button onClick={()=>setSetup({})} disabled={!data.links.length}>新建活动</Button>}
    </>)}
    {noCost > 0 && <div className="ui-notice"><span>有 {noCost} 个在售规格还没对上商品库，这些规格算不出利润率。</span>
      <Button variant="outline" onClick={()=>setMapping(true)}>去对应规格</Button></div>}
    {!!data.plannedDefaults.length && <p className="co-muted">第一条新链接上架时会自动创建：{data.plannedDefaults.map(p=>kindLabels[p.kind]+'「'+(p.name||'')+'」').join('、')}</p>}
    <Alert text={load.error || toggle.error} retry={load.error ? load.refresh : undefined}/>
    <div className="card cm-panel">
      <div className="cm-toolbar">
        <Segmented label="活动状态" value={status} onChange={setStatus}
          options={statuses.map(v=>({value:v,label:v,count:data.campaigns.filter(c=>campaignStatus(c)===v && matches(c)).length}))}/>
        <label>类型<select value={kind} onChange={e=>setKind(e.target.value as 'all'|CampaignKind)}>
          <option value="all">全部类型</option>{kinds.map(k=><option key={k} value={k}>{kindLabels[k]}</option>)}</select></label>
      </div>
      <div className="cm-scroll"><table className="cm-table"><thead><tr>{['活动','时间','商品','价格与规则','活动期效果','新上架自动加入',''].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{shown.map(c=>{
          const shopWide = c.kind==='voucher' && c.scope==='shop', ended = campaignStatus(c)==='已结束';
          const eligible = (c.kind==='discount' || (c.kind==='voucher' && !shopWide)) && !ended && !c.disabledReason;
          return <tr key={c.kind+c.id} data-testid={'campaign-'+c.kind+'-'+c.id}>
            <td><div className="cm-name"><strong>{c.name}</strong><span><Badge tone="wine">{kindLabels[c.kind]}</Badge></span>
              {c.disabledReason && <small>{c.disabledReason}</small>}</div></td>
            <td className="cm-nowrap">{shortDate(c.start)} – {shortDate(c.end)}<small>{timeLeft(c)}</small></td>
            <td>{shopWide ? '全店' : c.itemIds.length+' 个'}</td>
            <td>{termsText(c)}</td>
            <td><EffectCell effect={c.effect}/></td>
            <td>{shopWide ? <span className="co-muted">全店自动生效</span> : eligible || c.autoJoin
              ? <Switch label={'新上架自动加入 '+c.name} checked={c.autoJoin} disabled={!canOperate || toggle.busy || (!eligible && !c.autoJoin)}
                onChange={on=>void autoJoin(c,on)}>{c.autoJoin?'自动加入':'不加入'}</Switch> : <span className="co-muted">—</span>}</td>
            <td><div className="cm-row-actions"><Button variant="outline" onClick={()=>setDetailId(c.kind+c.id)}>详情</Button>
              {canOperate && !ended && !shopWide && <Button variant="outline" onClick={()=>open({campaign:c,action:'join'})}>加商品</Button>}</div></td>
          </tr>;})}
        </tbody></table>
        {!shown.length && <div className="co-empty cm-empty">没有{status}的{kind==='all'?'':kindLabels[kind]}活动</div>}
      </div>
    </div>
    {detail && <Detail campaign={detail} data={data} close={()=>setDetailId(undefined)} open={open}/>}
    {setup && <Wizard data={data} setup={setup} close={()=>setSetup(null)} refresh={load.refresh}/>}
    {mapping && <SkuMapPanel close={closeMapping} changed={load.refresh}/>}
  </section>;
}
