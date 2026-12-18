'use client';
import { Segmented } from '@/components/ui/segmented';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {Drawer} from '@/components/ui/drawer';
import { Dialog } from '@/components/dialog';
import { assetUrl, commerce, useCommerceRole } from './client';
import { ContentStep } from './content';
import { ActivityStep } from './activity-step';
import { ProductEdit, ProductReview } from './catalog';
import { BatchPriceDrawer } from './pricing-simulator';
import { matchesAccessory } from './catalog-operations';
import { buildSpecGroups, formatSpecRowTitle, isMatrixLink, productVariantLabel } from './spec-groups';
import phone from '@/app/tools/localization/workspace.module.css';
import './editor.css';

const stepNames = ['规格与价格', '主图与详情图', '标题、描述与类目', '确认上架'];
const lastStep = stepNames.length;
const issueToStep = (step?: string) => {
  switch (step) {
    case 'spec':
    case 'price':
      return 1;
    case 'hero':
    case 'detail':
      return 2;
    case 'title':
      return 3;
    default:
      return 4;
  }
};
import type {Product} from './catalog-fields';
import {catalogState,gaps} from './catalog-preparation';
type SpecRow = {
  key: string;
  main: string;
  parts: string[];
  packageParts?: string[];
  modelKey?: string;
  options: string[];
  sku: string;
  skuEdited?: boolean;
  weight: number | null;
  weightSource?: string;
  weightLabel?: string;
  weightEstimated?: boolean;
  weightDetail?: string;
  cost: number | null;
  promo: number;
  original: number;
  stock: number;
  enabled: boolean;
  placeholder?: boolean;
  margin: number | null;
  final: number;
  marginAfter: number | null;
  fee?: number;
  feeSource?: string;
  packFee?: number | null;
  fromTable: boolean;
  edited: boolean;
  lossConfirmed: boolean;
  lossSignature: string;
  image: string;
};
type StepProps = {
  d: any;
  products: Product[];
  readOnly: boolean;
  save: (path: string, method: string, body?: any, localError?: boolean) => Promise<any>;
};
const money = (value: number | null | undefined) =>
  value == null ? '—' : '₱' + value.toLocaleString('en-PH', { maximumFractionDigits: 2 });
const pct = (n: number | null) => (n == null ? '—' : n.toFixed(1) + '%');
const isCard = (p?: Product) =>
  !!p && /内存卡|memory card|micro sd/i.test([p.name, p.category, p.family].join(' '));
const productImage = (p?: Product) => p?.thumbnail?.hash;
const ignoreError = (result: Promise<unknown>) => {
  void result.catch(() => {});
};
const apiLink = (id: string) => '/links/' + encodeURIComponent(id);
const optionLabel = (p?: Product) => p?.optionName || p?.name || '待补';
function Thumb({ image, label }: { image?: string; label: string }) {
  return image ? (
    <img loading="lazy" src={assetUrl(image)} alt={label} />
  ) : (
    <span className="ed-no-image">缺图</span>
  );
}
function ValueInput({
  label,
  value,
  update,
  readOnly = false,
  min,
  number = false,
  integer = false,
}: {
  label: string;
  value: string | number;
  update: (next: string) => Promise<unknown>;
  readOnly?: boolean;
  min?: number;
  number?: boolean;
  integer?:boolean;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);
  function commit() {
    if (draft === String(value) || readOnly) return;
    if (
      !draft.trim() || (integer&&!Number.isSafeInteger(Number(draft))) ||
      (number && (!Number.isFinite(Number(draft)) || (min !== undefined && Number(draft) < min)))
    ) {
      setDraft(String(value));
      return;
    }
    ignoreError(
      update(draft).catch((error) => {
        setDraft(String(value));
        throw error;
      }),
    );
  }
  return (
    <input
      aria-label={label}
      type={number ? 'number' : 'text'}
      value={draft}
      readOnly={readOnly}
      min={min}
      step={integer?1:number ? 'any' : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

/** Two catalog items can share a name (e.g. two 16GB cards); the code tells them apart. */
const partLabel = (part: Product, all: Product[]) => {
  const label = part.optionName || part.name;
  return all.some(other => other.id !== part.id && (other.optionName || other.name) === label)
    ? label + ' · ' + (part.code || part.id) : label;
};
function Picker({
  initial,
  which,
  products,
  spec,
  save,
  close,
  allowAutoAssemble = false,
}: {
  initial?:string[];
  which: 'host' | 'acc';
  products: Product[];
  spec: any;
  save: (fields: any) => Promise<any>;
  close: () => void;
  allowAutoAssemble?: boolean;
}) {
  const [query, setQuery] = useState(''),
    [category, setCategory] = useState(''),
    [fits, setFits] = useState(true);
  const shop = useCommerceRole();
  const [selected, setSelected] = useState<string[]>(initial || []),
    [busy, setBusy] = useState(false);
  const [autoAssemble, setAutoAssemble] = useState(true);
  const ids: string[] = spec.mains,
    hosts = products.filter((p) => ids.includes(p.id));
  const hostMode = which === 'host';
  const lockedRole: '主商品' | '配件' | null =
    hostMode && hosts.length > 0 ? (hosts.every((h) => h.type === '配件') ? '配件' : '主商品') : null;
  const initialRole: '主商品' | '配件' =
    lockedRole ||
    (initial?.length && initial.every((id) => products.find((p) => p.id === id)?.type === '配件') ? '配件' : '主商品');
  const [hostRole, setHostRole] = useState<'主商品' | '配件'>(initialRole);
  const effectiveHostRole = lockedRole || hostRole;
  const [partsByHost, setPartsByHost] = useState<Record<string, string[]>>({});
  const [error, setError] = useState('');
  const fixedIds:string[]=(spec.models||[]).flatMap((m:{parts:string[]})=>m.parts);
  const sharedIds:string[]=[...(spec.accessories||[]),...(spec.bundles||[]).flat()];
  const overlaps=(p:Product,ids:string[])=>ids.includes(p.id)||(isCard(p)&&products.some(q=>ids.includes(q.id)&&isCard(q)));
  const compatible = (host:Product) => host.type==='配件' ? [] : products.filter(part=>!part.archived && part.type==='配件' && matchesAccessory(host,part)&&!overlaps(part,sharedIds));
  const [readyOnly,setReadyOnly]=useState(false);
  const [processing,setProcessing]=useState(new Set<string>());
  useEffect(()=>{
    if(!hostMode)return;
    let active=true;
    let timer:ReturnType<typeof setTimeout>;
    const read=async()=>{
      const jobs=await commerce<{processing?:string[]}[]>('/products/photo-scans').catch(()=>[]);
      if(!active)return;
      const ids=jobs.flatMap(j=>j.processing||[]);
      setProcessing(new Set(ids));
      if(ids.length)timer=setTimeout(read,3000);
    };
    void read();
    return ()=>{active=false;clearTimeout(timer)};
  },[hostMode]);
  const state=(p:Product)=>catalogState(p,processing.has(p.id));
  const matches = products.filter(p=>{
    if(hostMode && readyOnly && state(p)!=='可上架')return false;
    if (p.archived || p.type!==(hostMode?effectiveHostRole:'配件') || (category && category!==p.category)) return false;
    if (!hostMode && fits && !hosts.every(h=>matchesAccessory(h,p))) return false;
    return [p.name, p.family, p.code, p.optionName].some((v) =>
      String(v || '')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
  });
  if(hostMode)matches.sort((a,b)=>Number(state(b)==='可上架')-Number(state(a)==='可上架'));
  const chosen = selected.flatMap(id => products.find(p => p.id === id) ?? []),
    nonCards = chosen.filter((p) => !isCard(p)).map((p) => p.id);
  const models = selected.flatMap(main => {
    const parts = [...new Set(partsByHost[main]||[])];
    if (!parts?.length) return [];
    const duplicate = (spec.models ?? []).some((model: {main: string; parts: string[]}) =>
      model.main === main && model.parts.length === parts.length && parts.every(part => model.parts.includes(part)));
    return duplicate ? [] : [{main, parts}];
  });
  async function add(bundle: boolean, saveAsBlueprint = false) {
    setBusy(true);
    setError('');
    try {
      if (hostMode) await save({
        mains: [...new Set([...ids, ...selected])],
        ...(models.length ? {models: [...(spec.models || []), ...models]} : {}),
        ...(allowAutoAssemble && autoAssemble && !models.length ? { autoAssemble: true } : {}),
        ...(saveAsBlueprint ? { saveAsBlueprint: true } : {}),
      });
      else if (bundle)
        await save({
          bundles: [...(spec.bundles || []), nonCards],
          accessories: [
            ...new Set([...(spec.accessories || []), ...chosen.filter(isCard).map((p) => p.id)]),
          ],
        });
      else await save({ accessories: [...new Set([...(spec.accessories || []), ...selected])] });
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : '添加未完成，请重试');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Drawer size="lg" busy={busy} title={hostMode ? (effectiveHostRole === '配件' ? '从商品库选单卖配件' : '从商品库选商品（可跨系列）') : '从商品库选配件'} onClose={close} footer={<div className="ed-controls ed-justify">
          <span>
            已选 {selected.length} 款
            {hostMode && effectiveHostRole === '配件' ? ' · 配件单卖' : ''}
            {hostMode && chosen.some(p=>state(p)!=='可上架') ? ' · 含未齐资料，可先存草稿' : ''}
          </span>
          <div className="ed-controls">
            {allowAutoAssemble && hostMode && !models.length && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <input type="checkbox" checked={autoAssemble} onChange={(e) => setAutoAssemble(e.target.checked)} />
                自动组装规格与配件
              </label>
            )}
            {!hostMode && nonCards.length >= 2 && (
              <button className="btn btn-outline" disabled={busy} onClick={() => void add(true)}>
                把所选配件打包一起卖
              </button>
            )}
            {allowAutoAssemble && hostMode && (
              <Button
                variant="outline"
                disabled={busy || !selected.length || chosen.some(p=>processing.has(p.id)) || selected.some(id => partsByHost[id]?.length === 0)}
                onClick={() => void add(false, true)}
              >
                创建并存为蓝图
              </Button>
            )}
            <Button
              disabled={busy || !selected.length || (hostMode&&chosen.some(p=>processing.has(p.id))) || (hostMode && !models.length && selected.every(id=>ids.includes(id))) || (hostMode && selected.some(id => partsByHost[id]?.length === 0))}
              onClick={() => void add(false, false)}
            >
              {busy ? '正在添加…' : hostMode ? models.length ? '添加商品和套餐' : effectiveHostRole === '配件' ? '加入单卖配件' : '加入主商品' : '添加到所有型号'}
            </Button>
          </div>
        </div>
}>
      <div className="ed-picker">
        <div className="ops-target"><strong>目标店铺　{shop.shopName}</strong><span>Shopee · 菲律宾 · PHP</span><small>{shop.simulated?'模拟店铺':'当前绑定店铺'} · 创建后不会自动上架</small></div>
        {!hostMode&&<p>共用配件会给整条链接的所有型号增加搭配。只想调整一款，请返回选择「搭配配件」。</p>}
        {error && <p className="message error" role="alert">{error}</p>}
        <div className="ed-controls">
          {hostMode && !lockedRole && (
            <Segmented
              label="选品类型"
              value={effectiveHostRole}
              onChange={(next) => {
                const roleNext = next as '主商品' | '配件';
                if (roleNext !== effectiveHostRole) {
                  setHostRole(roleNext);
                  setSelected([]);
                  setPartsByHost({});
                  setCategory('');
                }
              }}
              options={[
                { value: '主商品', label: '主商品（可跨系列）' },
                { value: '配件', label: '单卖配件' },
              ]}
            />
          )}
          <select aria-label="商品品类" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">全部品类</option>
            {[...new Set(products.filter((p) => p.type===(hostMode?effectiveHostRole:'配件')).map((p) => p.category))]
              .filter(Boolean)
              .map((c) => (
                <option key={c}>{c}</option>
              ))}
          </select>
          <input
            type="search"
            aria-label="搜商品名或编码"
            placeholder="搜商品名 / 编码"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {hostMode&&<label><input type="checkbox" checked={readyOnly} onChange={e=>setReadyOnly(e.target.checked)}/>只看可上架</label>}
          {!hostMode && (
            <label>
              <input type="checkbox" checked={fits} onChange={(e) => setFits(e.target.checked)} />
              仅适用全部主商品
            </label>
          )}
        </div>
        <div className={hostMode?'ops-columns':''}>
        <section><h3>{hostMode?(effectiveHostRole === '配件' ? '可单卖配件' : '主商品'):'可选配件'} · {matches.length}</h3>
        <div className="ed-picker-grid">
          {matches.map((p) => {
            const checked = selected.includes(p.id),
              exists = !hostMode && sharedIds.includes(p.id), blocked=!hostMode&&overlaps(p,fixedIds);
            return (
              <button
                type="button"
                className="ed-picker-item"
                aria-pressed={checked}
                key={p.id}
                disabled={busy || (!hostMode && (exists || blocked || !hosts.every(h=>matchesAccessory(h,p))))}
                onClick={() => {
                  setSelected(checked ? selected.filter((id) => id !== p.id) : [...selected, p.id]);

                }}
              >
                <Thumb image={productImage(p)} label="" />
                <span>
                  <strong>{productVariantLabel(p)}</strong>
                  <small>
                    {p.code || '自动货号'} · {p.cost == null ? '成本待补' : '¥' + p.cost}
                  </small>
                  {hostMode&&<small className={state(p)==='可上架'?'sell-ready':'ops-risk'}>{state(p)==='缺少资料'?gaps(p).slice(0,2).join('、'):state(p)}</small>}
                  {hostMode && ids.includes(p.id) && <small>已加入主商品</small>}
                  {!hostMode && p.type === '配件' && (
                    <small>
                      {!hosts.every(h=>matchesAccessory(h,p))?'仅部分适用，请按主商品搭配':isCard(p) ? '内存卡选项' : '配件选项'}
                      {exists ? ' · 已加入' : blocked?' · 固定套餐已含此配件或内存卡':''}
                    </small>
                  )}
                </span>
              </button>
            );
          })}
        </div>
        {!matches.length && <p className="ed-empty">没有符合条件的商品</p>}
        </section>
        {hostMode && <section><h3>已选商品</h3>
          {!chosen.length && <p className="ed-empty">第一款商品用于生成主图和标题。</p>}
          {chosen.length > 0 && (
          <section className="ed-picker-hosts" aria-label="已选主商品" tabIndex={0}>
            {chosen.map(host => {
              const parts = partsByHost[host.id];
              const options = compatible(host);
              return (
                <div className="ed-picker-host" role="group" aria-label={productVariantLabel(host)} data-testid={'picker-host-' + host.id} key={host.id}>
                  <div className="ed-picker-host-head">
                    <Thumb image={productImage(host)} label="" />
                    <div><strong>{productVariantLabel(host)}</strong><small>单卖{parts ? ' + 加配件一起卖' : ''}</small></div>
                    {options.length>0&&<Switch label="加配件一起卖"  checked={!!parts} disabled={busy || !options.length}
                      onChange={checked => setPartsByHost(previous => {
                        const next = {...previous};
                        if (checked) next[host.id] = [];
                        else delete next[host.id];
                        return next;
                      })}>
                      加配件一起卖
                    </Switch>}
                    <button className="ops-pick" disabled={busy} aria-label={'取消选择第 '+(chosen.indexOf(host)+1)+' 款'} onClick={()=>setSelected(selected.filter(id=>id!==host.id))}>移除</button>
                  </div>
                  {parts?.length === 0 && <small>请选至少一件配件，或关闭一起卖。</small>}
                  {parts && <small>每个套餐限一张内存卡。</small>}
                  {parts && <div className="ed-controls ops-options">
                    {options.map(part => <label key={part.id}>
                      <input type="checkbox" disabled={busy || (isCard(part) && !parts.includes(part.id) && options.some(q=>isCard(q)&&parts.includes(q.id)))} checked={parts.includes(part.id)}
                        onChange={e => {
                          const checked = e.target.checked;
                          setPartsByHost(previous => ({
                            ...previous,
                            [host.id]: checked ? [...new Set([...previous[host.id], part.id])] : previous[host.id].filter(id => id !== part.id),
                          }));
                        }} />
                      <Thumb image={productImage(part)} label=""/>{partLabel(part, options)}
                    </label>)}
                  </div>}
                </div>
              );
            })}
          </section>
          )}
          {models.length>0 && <div className="ops-summary" aria-live="polite">
            <strong>本次选择 · {chosen.length} 款主商品，新增 {models.length} 个套餐</strong>
            {models.map(m=><div key={m.main}>{productVariantLabel(products.find(p=>p.id===m.main),m.main)} ＋ {m.parts.map(id=>partLabel(products.find(p=>p.id===id)!,products)).join(' ＋ ')}</div>)}
          </div>}
        </section>}
        </div>

      </div>
    </Drawer>
  );
}

function geometry(rows: SpecRow[], products: Product[]) {
  const lookup = new Map(products.map((p) => [p.id, p]));
  const cards = new Map<string, string>(),
    columns = new Map<string, string>();
  const at = new Map<string, SpecRow[]>(),
    bare = '[]';
  for (const row of rows) {
    const parts = row.packageParts ?? row.parts;
    const ids = parts.filter((id) => !isCard(lookup.get(id)));
    const card = parts.find((id) => isCard(lookup.get(id))) || '';
    const col = JSON.stringify([...ids].sort());
    cards.set(card, card ? optionLabel(lookup.get(card)) : '不带内存卡');
    columns.set(col, ids.length ? ids.map((id) => optionLabel(lookup.get(id))).join(' + ') : '不加配件');
    const k = JSON.stringify([card, col]);
    const slot = at.get(k) || [];
    slot.push(row);
    at.set(k, slot);
  }
  if (
    [...columns.keys()].every(
      (k) =>
        k === bare ||
        JSON.parse(k).every((id: string) => /线|cord|cable/i.test(lookup.get(id)?.name || '')),
    )
  )
    columns.set(bare, '不带线');
  return {
    cards: [...cards],
    columns: [...columns],
    at: (card: string, col: string) => at.get(JSON.stringify([card, col])) || [],
  };
}

function kitWarning(r:SpecRow, map:Map<string,Product>) {
  const parts = r.parts.map(id=>map.get(id)).filter((p):p is Product=>!!p);
  const main = map.get(r.main);
  const notes = [];
  if(new Set(r.parts).size!==r.parts.length || parts.filter(isCard).length>1) notes.push('重复配件或多张内存卡');
  if(main && parts.some(p=>!matchesAccessory(main,p))) notes.push('适用范围不符');
  if(main && /网络摄像头|webcam|眼镜/i.test(main.name) && parts.some(isCard)) notes.push('请确认支持外接存储卡');
  return notes.join(' · ');
}

function BuyerPreview({d,products,choice,setChoice}:{d:any;products:Product[];choice:string;setChoice:(key:string)=>void}) {
  const [open,setOpen]=useState(false), [image,setImage]=useState('');
  const [collapsed,setCollapsed]=useState(false);
  const rows:SpecRow[]=d.grid.rows.filter((r:SpecRow)=>r.enabled);
  const row=rows.find(r=>r.key===choice) || rows[0];
  const byId=new Map(products.map(p=>[p.id,p]));
  const [more,setMore]=useState(false);
  const [query,setQuery]=useState('');
  const moreRef=useRef<HTMLButtonElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  useEffect(()=>{setImage(choice?row?.image||'':'');scroll.current?.scrollTo({top:0})},[choice,row?.key,row?.image,d.review.images[0]]);
  if(choice.startsWith('off:')&&d.spec.mains.includes(choice.slice(4))&&!rows.some(r=>r.main===choice.slice(4)))return <div className="ops-live sell-note">勾选套餐后可预览。</div>;
  if(!row) return null;
  const staleCover: string =
    !d.review.hero && d.content?.selectedVersion
      ? d.content.versions?.find((v: any) => v.version === d.content.selectedVersion)?.image || ''
      : '';
  const pics: string[] = d.review.hero
    ? d.review.images
    : staleCover
      ? [staleCover, ...d.review.images.filter((pic: string) => pic !== staleCover)]
      : d.review.images.length
        ? d.review.images
        : [row.image].filter(Boolean);
  const current = image && image === row.image ? image : pics.includes(image) ? image : pics[0];
  const details = d.review.images.slice(d.review.hero ? 1 : 0);
  const closeMore=()=>{setMore(false);requestAnimationFrame(()=>moreRef.current?.focus())};
  const select=(next:SpecRow)=>{
    setChoice(next.key);setImage(next.image||'');
    scroll.current?.scrollTo({top:0});
  };
  const close=()=>{setOpen(false);setMore(false);setQuery('')};
  const price=d.summary.atOriginal?row.original:row.promo;
  const matches=rows.filter(r=>{
    const text=[...r.options,...[r.main,...r.parts].flatMap(id=>[byId.get(id)?.name,byId.get(id)?.code])].join(' ').toLowerCase();
    return query.trim().toLowerCase().split(/\s+/).every(word=>text.includes(word));
  });
  const content=(
      <div className="ops-buyer">
        <div className={phone.phone+' ops-phone'} role="complementary" aria-label="手机商品预览">
          <div className={phone.phoneSurface} inert={more}>
            <div className={phone.phoneTop}><button aria-label={open?'返回编辑':'收起手机预览'} onClick={()=>open?close():setCollapsed(true)}>‹</button><strong>Shopee</strong><span aria-hidden>♡</span></div>
            <div className={phone.phoneContent} ref={scroll}>
              <div className={phone.hero+' ops-main-picture'}><Thumb image={current} label="商品主图"/>
                {!d.review.hero && current === staleCover && staleCover && (
                  <span className="ops-hero-stale-tag">主图待刷新</span>
                )}
                {!d.review.hero && !staleCover && (
                  <span className="ops-hero-stale-tag">待选主图</span>
                )}
                {!!pics.length&&<span className={phone.imageCount}>{pics.includes(current)?(pics.indexOf(current)+1)+' / '+pics.length:'规格图'}</span>}
              </div>
              {pics.length>1&&<div className={phone.thumbnails}>{pics.map((pic,i)=>
                <button key={pic} aria-label={'预览第'+(i+1)+'张图片'} aria-pressed={current===pic} onClick={()=>setImage(pic)}>
                  <Thumb image={pic} label={'商品图片'+(i+1)}/>
                </button>)}</div>}
              <section className={phone.phoneSection}>
                <strong className={phone.price+' ops-amount'}>{price>0?money(price):'价格待补'}</strong>
                {row.original>price&&price>0&&<>　<del>{money(row.original)}</del></>}
                {row.final<price&&<p>预计券后 {money(row.final)}</p>}
                <h3>{d.review.title || d.name}</h3><small>{row.placeholder ? '0 库存占位（不可下单）' : '库存 ' + row.stock}</small>
              </section>
              <section className={phone.phoneSection}>
                {d.grid.tiers.map((tier:any,i:number)=><div className="ops-choice" key={i}>
                  <b>{tier.name}</b>
                  <div>{tier.options.map((o:any)=>{
                    const options=rows.filter(r=>r.options[i]===o.name);
                    const next=options.find(r=>r.options.every((v,j)=>i===j||row.options[j]===v)) || (i===0?options[0]:undefined);
                    return <button type="button" key={o.name} disabled={!next} aria-pressed={row.options[i]===o.name}
                      onClick={()=>next&&select(next)}>{o.name}</button>
                  })}</div>
                </div>)}
              </section>
              <button className={phone.moreDetails} ref={moreRef} onClick={()=>setMore(true)}>查看更多 <span aria-hidden>›</span></button>
              <section className={phone.phoneSection}><h4>商品详情</h4>
                {d.review.description ? (
                  <pre className="ops-phone-desc">{d.review.description}</pre>
                ) : (
                  <p>{d.review.title}</p>
                )}
                {details.map((pic:string,i:number)=><div key={i} className={phone.detailBlock}><Thumb image={pic} label={'详情图片 '+(i+1)}/></div>)}
              </section>
            </div>
            <div className={phone.phoneBottom}><span>聊天</span><span>加入购物车</span><strong>立即购买</strong></div>
          </div>
          {more&&<div className={phone.sheetOverlay} onClick={closeMore}>
            <section className={phone.infoSheet} role="dialog" aria-label="商品信息" onClick={e=>e.stopPropagation()}
              onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();closeMore()}}}>
              <h4>商品信息</h4>
              <dl className={phone.infoFacts}>
                {d.review.category?.path&&<div><dt>分类</dt><dd>{d.review.category.path}</dd></div>}
                {d.review.requiredAttributes?.map((a:any)=>a.value&&<div key={a.key}><dt>{a.label}</dt><dd>{a.value}</dd></div>)}
                {row.options.map((o,i)=><div key={i}><dt>{d.grid.tiers[i]?.name}</dt><dd>{o}</dd></div>)}
              </dl>
              <button autoFocus className={phone.sheetClose} onClick={closeMore}>好的</button>
            </section>
          </div>}
        </div>
        <div className="ed-kit">
          <b>运营核对 · {rows.length} 个可售组合</b>
          {rows.length>6&&<input type="search" placeholder="搜索规格、商品名或编码" aria-label="搜索可售组合" value={query} onChange={e=>setQuery(e.target.value)}/>}
          {rows.length>1&&<div className="ops-variants" role="group" aria-label="切换规格">
            {matches.map(r=><button key={r.key} aria-pressed={row.key===r.key} onClick={()=>select(r)}>
              <span>{r.options.join(' / ')}</span><strong>{r.placeholder ? '占位 ' + money(r.final) : money(r.final)}</strong>
            </button>)}
            {!matches.length&&<button onClick={()=>setQuery('')}>未找到组合，清空搜索</button>}
          </div>}
          <b>{row.options.join(' / ')}{row.placeholder ? '（0库存占位）' : ''}</b>
          <div aria-live="polite">
            {row.placeholder
              ? <>占位价 {money(row.final)} · 0 库存占位（买家不可下单）</>
              : <>预计到手 {money(row.final)} · 库存 {row.stock}<span className="ops-profit"> · 券后利润率 {pct(row.marginAfter)}</span></>}
          </div>
          <b>{row.placeholder ? '占位说明' : '套餐包含'}</b>
          {row.placeholder
            ? <div className="ed-kit-items"><span>用于撑起完整双层规格，当前库存 0，不参与出单和成本核算。</span></div>
            : <div className="ed-kit-items">{[row.main,...row.parts].map((id,i)=>{
                const p=byId.get(id);return <span key={id+i}><Thumb image={productImage(p)} label={p?.name||id}/>{p?.name||id}</span>
              })}</div>}
          {kitWarning(row,byId)&&<strong className="ed-problem">{kitWarning(row,byId)}</strong>}
          <small>手机内可滚动查看详情。首层规格共用图片，切换规格后显示对应图片。聊天、加购和购买仅作展示，实际页面和优惠以 Shopee 为准。</small>
        </div>
      </div>
  );
  return <div className={'ops-live'+(collapsed?' is-folded':'')}>
    <div className="ops-live-head">
      <b>买家视角</b>
      <button className="ops-fold" onClick={()=>setCollapsed(!collapsed)}>{collapsed?'显示预览':'收起'}</button>
      <Button variant="outline" data-testid="buyer-preview" onClick={()=>{setMore(false);setOpen(true)}}><span className="ops-wide">放大核对</span><span className="ops-small">买家视角预览</span></Button>
    </div>
    {open?<Drawer size="md" title="买家视角预览" onClose={close}>{content}</Drawer>:!collapsed&&content}
  </div>
}

type PreviewControl={choice:string;setChoice:(key:string)=>void};
function repeated(r:SpecRow,map:Map<string,Product>){
  return new Set(r.parts).size!==r.parts.length||r.parts.filter(id=>isCard(map.get(id))).length>1;
}

function SalesRows({d,products,readOnly,save,choice,setChoice,main,onMain,addHost}:StepProps & PreviewControl & {
  main:string; onMain:(id:string)=>void; addHost:()=>void
}) {
  const [tab,setTab]=useState('all'),[search,setSearch]=useState(''),[busy,setBusy]=useState(false);
  const [zoom,setZoom]=useState<SpecRow|null>(null);
  const [modal,setModal]=useState(''),[stock,setStock]=useState(''),[picked,setPicked]=useState<string[]>([]);
  const [error,setError]=useState('');
  const map=new Map(products.map(p=>[p.id,p]));
  const rows:SpecRow[]=d.grid.rows, hosts:string[]=d.spec.mains;
  const isMatrix=isMatrixLink(d);
  const specGroups=buildSpecGroups(d, products, productImage);
  const tier1Options:{name:string;image:string}[]=isMatrix?d.grid.tiers[0].options:[];
  const [tier1,setTier1]=useState('');
  useEffect(()=>{
    if(!isMatrix)return;
    const hit=rows.find(r=>r.key===choice)?.options[0];
    if(hit)setTier1(hit);
  },[isMatrix,choice,rows]);
  const activeTier1=isMatrix?(tier1Options.some(o=>o.name===tier1)?tier1:rows.find(r=>r.key===choice)?.options[0]||tier1Options[0]?.name||''):'';
  const host=map.get(main), name=isMatrix?activeTier1:productVariantLabel(host,main);
  const here=isMatrix?rows.filter(r=>r.options[0]===activeTier1):rows.filter(r=>r.main===main);
  const available=here.filter(r=>r.enabled);
  const duplicates=available.filter(r=>repeated(r,map));
  const check=available.filter(r=>!repeated(r,map)&&kitWarning(r,map));
  const solo=isMatrix?undefined:here.find(r=>!r.parts.length);
  const label=(r:SpecRow)=>isMatrix?(r.options[1]||r.options.join(' · ')):r.parts.length?r.parts.map(id=>map.get(id)?.name||id).join(' + '):r.options.length>1?r.options.join(' · '):'仅主商品';
  const names=new Map<string,number>();
  for(const r of here)names.set(label(r),(names.get(label(r))||0)+1);
  const options=isMatrix||host?.type==='配件'?[]:products.filter(p=>!p.archived&&p.type==='配件'&&host&&matchesAccessory(host,p));
  const key=JSON.stringify([...picked].sort());
  const same=here.filter(r=>JSON.stringify([...r.parts].sort())===key);
  const match=same.find(r=>r.enabled)||same[0];
  useEffect(()=>{if(tab==='on'&&!available.length||tab==='off'&&available.length===here.length||tab==='duplicates'&&!duplicates.length||tab==='check'&&!check.length)setTab('all')},[tab,available.length,here.length,duplicates.length,check.length]);
  const selected=available.find(r=>r.key===choice)||available[0];
  const shown=(tab==='duplicates'?duplicates:tab==='check'?check:tab==='on'?available:tab==='off'?here.filter(r=>!r.enabled):here)
    .filter(r=>[label(r),...r.options].join(' ').toLowerCase().includes(search.toLowerCase().trim()))
    .sort((a,b)=>a.parts.length-b.parts.length);
  const open=(v:string)=>{setError('');setStock('');setPicked([]);setModal(v)};
  const reset=()=>{setTab('all');setSearch('')};
  const change=(id:string)=>{setModal('');reset();onMain(id)};
  const changeTier1=(optName:string)=>{
    setModal('');reset();setTier1(optName);
    const firstRow=rows.find(r=>r.options[0]===optName&&r.enabled)||rows.find(r=>r.options[0]===optName);
    if(firstRow)setChoice(firstRow.key);
  };
  const affected=modal==='duplicates'?duplicates:available.filter(r=>r.parts.length);
  async function write(changes:{key:string;fields:{enabled?:boolean;stock?:number}}[],focus?:string){
    if(readOnly||busy||!changes.length)return;
    setBusy(true);setError('');
    try{
      const result=await save(apiLink(d.id)+'/row','POST',{revision:d.revision,action:'editMany',rows:changes},!!modal);
      const current:SpecRow[]=result.grid.rows.filter((r:SpecRow)=>r.main===main&&r.enabled);
      setChoice((current.find(r=>r.key===(focus||choice))||current[0])?.key||'off:'+main);
      if(modal){setModal('');if(modal!=='stock')reset()}
    }catch(e){if(modal)setError(e instanceof Error?e.message:'修改失败，请重试')}
    finally{setBusy(false)}
  }
  async function add(){
    if(!picked.length||busy||readOnly||match?.enabled)return;
    if(match)return write([{key:match.key,fields:{enabled:true}}],match.key);
    setBusy(true);setError('');
    try{
      const result=await save(apiLink(d.id),'PATCH',{standaloneAdditions:true,spec:{models:[...(d.spec.models||[]),{main,parts:picked}]}},true);
      const added=result.grid.rows.find((r:SpecRow)=>r.enabled&&r.main===main&&JSON.stringify([...r.parts].sort())===key);
      if(added)setChoice(added.key);
      setModal('');reset();
    }catch(e){setError(e instanceof Error?e.message:'添加失败，请重试')}
    finally{setBusy(false)}
  }
  const simple=!isMatrix && hosts.length===rows.length && rows.every(r=>r.enabled&&!r.parts.length) &&
    hosts.every(id=>rows.some(r=>r.main===id)) && !products.some(p=>p.type==='配件'&&!p.archived&&hosts.some(id=>map.has(id)&&matchesAccessory(map.get(id)!,p)));
  if(simple)return <section className="sell-plan" data-testid="simple-stock">
    <div className="sell-line"><h3>上架商品 · {rows.length} 款</h3>
      {!readOnly&&<Button variant="outline" disabled={busy} onClick={addHost}>+ 添加商品</Button>}
    </div>
    {rows.map(r=>{
      const item=map.get(r.main);
      const rm = d.shopMatch?.rows?.[r.key];
      return <div className="sell-direct" data-active={main===r.main} key={r.key}>
        <button className="sell-direct-name" aria-pressed={main===r.main} onClick={()=>change(r.main)}>
          <Thumb image={productImage(item)} label=""/>
          <span>
            <b>{productVariantLabel(item,r.main)}</b>
            <small>
              货号：{r.sku || item?.code || '待补'}
              {rm?.shopStatus === 'on_sale' ? ` · 已在售 (${rm.matchedModelSku})` : rm?.skuConflict ? ' · 货号冲突' : ''}
              {' · '}重量：{r.weight ? `${r.weight} kg` : '待补'}
              {r.weightLabel ? `（${r.weightLabel}）` : ''}
            </small>
          </span>
        </button>
        <label>货号<ValueInput label={(productVariantLabel(item,r.main))+' 货号'} value={r.sku||''} readOnly={readOnly||busy}
          update={v=>save(apiLink(d.id)+'/row','POST',{action:'edit',key:r.key,fields:{sku:v}})}/></label>
        <label>重量 kg<ValueInput label={(productVariantLabel(item,r.main))+' 重量'} value={r.weight??''} number min={0.001} readOnly={readOnly||busy}
          update={v=>save(apiLink(d.id)+'/row','POST',{action:'edit',key:r.key,fields:{weight:Number(v)}})}/></label>
        <label>库存<ValueInput label={(productVariantLabel(item,r.main))+' 库存'} value={r.stock} number min={0} integer readOnly={readOnly||busy}
          update={v=>save(apiLink(d.id)+'/row','POST',{action:'edit',key:r.key,fields:{stock:Number(v)}})}/></label>
        <div className="sell-direct-values">
          <span>成本<b>{r.cost==null?'待补':'¥'+r.cost.toFixed(2)}</b></span>
          <span>{d.summary.atOriginal?'原价':'折扣价'}<b>{money(d.summary.atOriginal?r.original:r.promo)}</b></span>
          <span>预计到手<b>{money(r.final)}</b></span>
          <span>券后利润率<b className={(r.marginAfter??0)<0?'ops-risk':''}>{pct(r.marginAfter)}</b></span>
        </div>
      </div>
    })}
  </section>;
  const next=hosts[(hosts.indexOf(main)+1)%hosts.length];
  const nextTier1=isMatrix&&tier1Options.length>1?tier1Options[(tier1Options.findIndex(o=>o.name===activeTier1)+1)%tier1Options.length].name:'';
  const validStock=stock.trim()!==''&&Number.isSafeInteger(Number(stock))&&Number(stock)>=0;
  return <div className="sell-plan">
    <div className="sell-line"><h3>{isMatrix?`选择款式（${d.grid.tiers[0].name}）`:hosts.length>1?'选择商品':'本次上架'}</h3>{!readOnly&&<Button variant="outline" onClick={addHost}>+ 添加商品</Button>}</div>
    {isMatrix && specGroups.length>1 && <div className="sell-hosts" role="group" aria-label="切换款式">
      {specGroups.map(g=>(
        <button key={g.id} disabled={busy} data-testid={'sell-tier1-'+g.id} aria-pressed={g.id===activeTier1} onClick={()=>changeTier1(g.id)}>
          <Thumb image={g.image} label=""/><span><b>{g.label}</b><small>已选 {g.enabledRows.length} 种{g.placeholderCount>0?`（含 ${g.placeholderCount} 占位）`:''}</small></span>
        </button>
      ))}
    </div>}
    {!isMatrix && hosts.length>1&&<div className="sell-hosts" role="group" aria-label="切换商品">
      {hosts.map(id=>{
        const p=map.get(id), enabled=rows.filter(r=>r.main===id&&r.enabled);
        const risk=enabled.filter(r=>kitWarning(r,map)).length;
        return <button key={id} disabled={busy} data-testid={'sell-host-'+id} aria-pressed={id===main} onClick={()=>change(id)}>
          <Thumb image={productImage(p)} label=""/><span><b>{productVariantLabel(p,id)}</b><small>已选 {enabled.length} 种{risk>0&&<em> · {risk} 待核对</em>}</small></span>
        </button>
      })}
    </div>}
    <div className="sell-line"><h3>{name} · {isMatrix?`${d.grid.tiers[1].name} 规格明细`:readOnly?'套餐明细':'勾选要卖的套餐'}</h3>
      {!readOnly&&<div className="ed-controls">
        {solo&&!(available.length===1&&solo.enabled)&&<Button variant="outline" disabled={busy} onClick={()=>open('solo')}>只卖主商品</Button>}
        {options.length>0&&<Button disabled={busy} data-testid="add-package" onClick={()=>open('add')}>+ 搭配配件</Button>}
      </div>}
    </div>
    {(here.length>6||tab!=='all'||duplicates.length>0||check.length>0||available.length>0&&available.length<here.length)&&<div className="sell-filters">
      {([['all','全部',here.length],['on','已选',available.length],['off','未选',here.length-available.length],['duplicates','重复配件',duplicates.length],['check','需确认兼容性',check.length]] as const)
        .map(([id,text,count])=>(id==='all'||tab===id||count>0&&(count<here.length||id==='duplicates'||id==='check'))&&<button key={id} aria-pressed={tab===id} onClick={()=>{setTab(id);setSearch('')}}>{text} {count}</button>)}
      {here.length>6&&<input type="search" aria-label="搜索本款套餐" placeholder="搜配件或规格" value={search} onChange={e=>setSearch(e.target.value)}/>}
    </div>}
    {tab==='duplicates'&&duplicates.length>0&&<div className="sell-line sell-note">配件重复或包含多张内存卡。{!readOnly&&<Button variant="outline" onClick={()=>open('duplicates')}>取消此款全部 {duplicates.length} 个重复套餐</Button>}</div>}
    <div className="ops-sales-list sell-list"><table><thead><tr><th>选用</th><th>套餐内容 / 货号</th><th>重量</th><th>到手价</th><th>券后利润率</th><th>库存</th></tr></thead><tbody>
      {shown.map(r=>{
        const warning=kitWarning(r,map);
        const rm = d.shopMatch?.rows?.[r.key];
        return <tr key={r.key} data-preview={r.key===selected?.key}>
          <td><input type="checkbox" aria-label={'销售 '+name+' '+label(r)} checked={r.enabled} disabled={readOnly||busy||modal==='stock'||!r.enabled&&repeated(r,map)}
            onChange={e=>void write([{key:r.key,fields:{enabled:e.target.checked}}],r.key)}/></td>
          <td><div className="sell-package">
            {r.image?<button className="sell-photo" aria-label={'放大规格图 '+label(r)} onClick={()=>setZoom(r)}><Thumb image={r.image} label=""/></button>:<span className="sell-no-photo">缺图</span>}
            <div><button className="ops-pick" disabled={!r.enabled} title={r.options.join(' / ')} aria-label={'预览 '+r.options.join(' / ')} onClick={()=>setChoice(r.key)}>{label(r)}</button>{r.placeholder&&<span className="badge warn" style={{ marginLeft: 4 }}>0库存占位</span>}{(names.get(label(r))||0)>1&&<small>{r.options.join(' / ')}</small>}
            <small>
              货号：{readOnly ? r.sku : <ValueInput label={'规格货号 '+label(r)} value={r.sku||''} readOnly={readOnly||busy}
                update={v=>save(apiLink(d.id)+'/row','POST',{action:'edit',key:r.key,fields:{sku:v}})}/>}
              {rm?.shopStatus === 'on_sale' && <span className="badge good" style={{ marginLeft: 4 }}>已在售 · {rm.matchedModelSku}</span>}
              {rm?.skuConflict && <span className="badge cw-bad" style={{ marginLeft: 4 }}>店铺货号冲突</span>}
            </small>
            {warning&&<small className="ops-risk">{warning}</small>}</div></div>
          </td>
          <td>
            <ValueInput label={'规格重量 '+label(r)} value={r.weight??''} number min={0.001} readOnly={readOnly||busy}
              update={v=>save(apiLink(d.id)+'/row','POST',{action:'edit',key:r.key,fields:{weight:Number(v)}})}/>
            {r.weightLabel && <small title={r.weightDetail}>{r.weightLabel}</small>}
          </td>
          <td>{r.final>0?money(r.final):'待补'}<small>{r.placeholder?'占位不计成本':r.cost==null?'成本 待补':'成本 ¥'+r.cost.toFixed(2)}</small></td>
          <td className={(r.marginAfter??0)<0?'ops-risk':''}>{r.placeholder?'占位':pct(r.marginAfter)}</td>
          <td>
            {r.placeholder ? '0（占位）' : r.stock}
            {!readOnly && r.enabled && (
              <button
                className="ops-pick"
                style={{ display: 'block', fontSize: 11 }}
                disabled={busy}
                onClick={() =>
                  void save(apiLink(d.id) + '/row', 'POST', {
                    action: 'edit',
                    key: r.key,
                    fields: r.placeholder ? { placeholder: false, stock: d.spec.stock ?? 5000 } : { placeholder: true, stock: 0 },
                  })
                }
              >
                {r.placeholder ? '恢复在售' : '设0库存占位'}
              </button>
            )}
          </td>
        </tr>
      })}
    </tbody></table>{!shown.length&&<p>没有符合条件的套餐。<button className="ops-pick" onClick={reset}>查看全部</button></p>}</div>
    <div className="sell-line">
      {!readOnly&&!!available.filter(r=>!r.placeholder).length&&(modal==='stock'?
        <form className="sell-stock" onSubmit={e=>{
          e.preventDefault();
          const sellable=available.filter(r=>!r.placeholder);
          if(validStock&&sellable.length)void write(sellable.map(r=>({key:r.key,fields:{stock:Number(stock)}})));
        }} onKeyDown={e=>{if(e.key==='Escape'&&!busy)setModal('')}}>
          <label>本款在售 {available.filter(r=>!r.placeholder).length} 个规格{available.some(r=>r.placeholder)?'（自动跳过占位格）':''}，每个
            <input autoFocus aria-label="每个套餐库存" type="number" inputMode="numeric" required min={0} step={1}
              placeholder={(() => { const s = available.filter(r=>!r.placeholder); return s.length && s.every(r=>r.stock===s[0].stock)?String(s[0].stock):'数量'; })()}
              disabled={busy} value={stock} onChange={e=>setStock(e.target.value)}/> 件
          </label>
          <button type="submit" className="btn" disabled={busy||!validStock}>{busy?'保存中…':'应用'}</button>
          <button type="button" className="ops-pick" disabled={busy} onClick={()=>setModal('')}>取消</button>
          {error&&<span role="alert">{error}</span>}
        </form>:<button disabled={busy} className="ops-pick" onClick={()=>open('stock')}>改库存</button>)}
      {isMatrix
        ? (nextTier1 && nextTier1!==tier1Options[0]?.name && <button className="ops-pick" disabled={busy} onClick={()=>changeTier1(nextTier1)}>下一款 · {nextTier1} →</button>)
        : (hosts.length>1&&next!==hosts[0]&&<button className="ops-pick" disabled={busy} onClick={()=>change(next)}>下一款 · {map.get(next)?.name||next} →</button>)}
    </div>
    {zoom&&<Dialog title={name+' · '+label(zoom)} onClose={()=>setZoom(null)}>
      <img className="ed-zoom" src={assetUrl(zoom.image)} alt={label(zoom)}/>
      {d.grid.tiers.length>1&&<p>同一型号的不同套餐共用这张图。</p>}
    </Dialog>}
    {modal&&modal!=='stock'&&<Drawer size="sm" title={modal==='add'?'给这款商品搭配配件':modal==='duplicates'?'取消重复套餐':'只卖主商品'} busy={busy} onClose={()=>setModal('')}
      footer={<div className="ed-controls"><Button variant="outline" disabled={busy} onClick={()=>setModal('')}>取消</Button>
        <Button disabled={busy||(modal==='add'?(!picked.length||!!match?.enabled):false)}
          onClick={()=>{
            if(modal==='add'){void add();return}
            const changes:{key:string;fields:{enabled?:boolean;stock?:number}}[]=affected.map(r=>({key:r.key,fields:{enabled:false}}));
            if(modal==='solo'&&solo&&!solo.enabled)changes.push({key:solo.key,fields:{enabled:true}});
            void write(changes)
          }}>{busy?'正在保存…':modal==='add'?(match?.enabled?'已选此套餐':match?'选用此套餐':'添加这个套餐'):modal==='solo'?'确认只卖主商品':'确认取消 '+affected.length+' 个套餐'}</Button></div>}>
      <strong>{name}</strong>
      {modal==='add'?<>
        <p>所选配件组成一个套餐。</p>
        <div className="sell-parts">{options.map(p=><label key={p.id}><input type="checkbox" checked={picked.includes(p.id)}
          disabled={busy||isCard(p)&&!picked.includes(p.id)&&picked.some(id=>isCard(map.get(id)))}
          onChange={e=>setPicked(e.target.checked?[...picked,p.id]:picked.filter(id=>id!==p.id))}/>
          <Thumb image={productImage(p)} label=""/><span>{p.name}<small>{p.code}</small></span></label>)}</div>
        {!options.length&&<p>商品库里暂无适用配件。</p>}
        <p className="sell-result">买家收到　{[name,...picked.map(id=>map.get(id)?.name)].join(' + ')}</p>
        {picked.some(id=>isCard(map.get(id)))&&/网络摄像头|webcam|眼镜/i.test(name)&&<p className="ops-risk">请先确认设备支持外接存储卡。</p>}
      </>:<>
        <p>{modal==='solo'?'保留主商品，取消 '+affected.length+' 个搭配套餐。':'保留其他套餐。'}</p>
        <details><summary>查看将取消的 {affected.length} 个套餐</summary>
          <ul>{affected.map(r=><li key={r.key}>{label(r)}{(names.get(label(r))||0)>1?' · '+r.options.join(' / '):''}</li>)}</ul>
        </details>
      </>}
      <small>只改当前商品的草稿。</small>
      {error&&<p role="alert">{error}</p>}
    </Drawer>}
  </div>
}

function SpecStep({
  choice,setChoice,d,
  products,
  save,
  readOnly,
  refresh,
  config,
}: StepProps & PreviewControl & { refresh: () => Promise<void>; config?: any }) {

  const firstOpen = useRef(false);
  const [reviewId, setReviewId] = useState('');
  const [editId, setEditId] = useState('');
  const [expanded,setExpanded]=useState(false);
  const [skuOverrideOpen, setSkuOverrideOpen] = useState(false);
  const [current,setCurrent]=useState('');
  useEffect(()=>{
    const preview=d.grid.rows.find((r:SpecRow)=>r.key===choice&&r.enabled);
    if(preview)setCurrent(preview.main);
  },[choice,d.grid.rows]);
  const [replaceFirst, setReplaceFirst] = useState(false);
  const [picker, setPicker] = useState<'host' | 'acc' | null>(null);
  const path = apiLink(d.id),
    spec = d.spec,
    rows: SpecRow[] = d.grid.rows;
  const focused=rows.find(r=>r.key===choice&&r.enabled)?.main;
  const main=spec.mains.includes(current)?current:focused||(choice.startsWith('off:')&&spec.mains.includes(choice.slice(4))?choice.slice(4):rows.find(r=>r.enabled)?.main||spec.mains[0]);
  const chooseMain=(id:string)=>{
    setCurrent(id);setChoice(rows.find(r=>r.main===id&&r.enabled)?.key||'off:'+id);
  };
  const patch = (fields: any) => save(path, 'PATCH', { spec: fields });
  const remove = (id: string, refreshHostContent = false) => {
    setReplaceFirst(false);
    ignoreError(save(path, 'PATCH', {
      spec: {
        mains: spec.mains.filter((i: string) => i !== id),
        models: (spec.models || []).filter((m: {main: string}) => m.main !== id),
      },
      refreshHostContent,
    }));
  };
  const byId = new Map(products.map((p) => [p.id, p]));


  const used = new Set(rows.filter((r) => r.enabled).flatMap((r) => [r.main, ...r.parts]));
  const pendingProducts = new Map<string, Product>();
  for (const p of products) {
    if(used.has(p.id)&&(gaps(p).length||p.reviewReason))pendingProducts.set(p.id,p);
  }
  useEffect(() => {
    if (!firstOpen.current && !readOnly && !spec.mains.length) {
      firstOpen.current = true;
      setPicker('host');
    }
  }, [spec.mains.length, readOnly]);
  const hasDraftSkuOverride = !!spec.skuConfig;
  const effectiveSku = spec.skuConfig ?? config?.skuConfig ?? { mode: 'generic' };
  const skuMode: 'generic' | 'shop' | 'custom' = effectiveSku.mode || 'generic';
  const skuParts: string[] = effectiveSku.parts || ['model', 'version', 'network', 'accessory', 'capacity'];
  const skuSep: '-' | '+' | '_' = effectiveSku.separator || '-';
  const skuModeLabel = skuMode === 'shop' ? `店铺已有格式（${d.targetShopName || '本店'}）` : skuMode === 'custom' ? `自定义（${skuSep}）` : '通用格式';
  const updateSkuConfig = (next: { mode: 'generic' | 'shop' | 'custom'; separator?: '-' | '+' | '_'; parts?: string[] } | null) =>
    ignoreError(patch({ skuConfig: next }));
  return (
    <div className="ed-blocks">
      {d.shopMatch?.matchedItemId && (
        <div
          className={'message ' + (d.shopMatch.listingAction === 'already_listed' || d.shopMatch.listingAction === 'append_models' ? 'error' : '')}
          role="status"
          style={{ marginBottom: 10 }}
        >
          <strong>
            {d.targetShopName || d.shopMatch.shopName} 已有对应商品链接 #{d.shopMatch.matchedItemId}
          </strong>
          （{d.shopMatch.onSaleModelCount} 个规格已在售，{d.shopMatch.newModelCount} 个待补）
          {d.shopMatch.listingAction === 'already_listed'
            ? '：所选规格均已在售，不会重复新建商品链接。'
            : '：当前仅支持新建链接，已阻止重复建品。'}
        </div>
      )}
      {!!spec.mains.length && (
        <div className="ed-sku-bar">
          <small>
            货号规则：{hasDraftSkuOverride ? `本条临时覆盖 · ${skuModeLabel}` : `跟随店铺默认 · ${skuModeLabel}`}
          </small>
          <div className="ed-controls">
            {!readOnly && hasDraftSkuOverride && (
              <button
                type="button"
                className="ops-pick"
                onClick={() => {
                  updateSkuConfig(null);
                  setSkuOverrideOpen(false);
                }}
              >
                恢复跟随店铺
              </button>
            )}
            {!readOnly && (
              <button type="button" className="ops-pick" onClick={() => setSkuOverrideOpen(!skuOverrideOpen)}>
                {skuOverrideOpen ? '收起货号覆盖' : '本条临时调整'}
              </button>
            )}
            <a className="ops-pick" href="/cockpit/store-config?tab=scope">
              改店铺默认 ↗
            </a>
          </div>
          {skuOverrideOpen && !readOnly && (
            <div className="ed-controls" style={{ width: '100%', paddingTop: 6 }}>
              <select
                aria-label="货号生成规则"
                value={skuMode}
                onChange={(e) => {
                  const mode = e.target.value as 'generic' | 'shop' | 'custom';
                  updateSkuConfig(mode === 'custom' ? { mode, separator: skuSep, parts: skuParts } : { mode });
                }}
              >
                <option value="generic">通用格式</option>
                {d.shopSkuStyle?.hasHistory && (
                  <option value="shop">店铺已有格式（{d.targetShopName}）</option>
                )}
                <option value="custom">自定义组合</option>
              </select>
              {skuMode === 'shop' && d.shopSkuStyle?.examples?.length > 0 && (
                <small>本店示例：{d.shopSkuStyle.examples.slice(0, 3).join('、')}</small>
              )}
              {skuMode === 'custom' && (
                <>
                  <select
                    aria-label="货号分隔符"
                    value={skuSep}
                    onChange={(e) => updateSkuConfig({ mode: 'custom', separator: e.target.value as '-' | '+' | '_', parts: skuParts })}
                  >
                    <option value="-">分隔符 -</option>
                    <option value="+">分隔符 +</option>
                    <option value="_">分隔符 _</option>
                  </select>
                  {([['model', '型号'], ['code', '编码'], ['version', '版本'], ['network', '网络'], ['color', '颜色'], ['accessory', '配件'], ['capacity', '容量']] as const).map(([k, lbl]) => (
                    <label key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={skuParts.includes(k)}
                        onChange={(e) => {
                          const nextParts = e.target.checked ? [...skuParts, k] : skuParts.filter((x) => x !== k);
                          if (nextParts.length) updateSkuConfig({ mode: 'custom', separator: skuSep, parts: nextParts });
                        }}
                      />
                      {lbl}
                    </label>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      )}
      {main?<SalesRows key={spec.matrix?'matrix':main} choice={choice} setChoice={setChoice} main={main} onMain={chooseMain}
        addHost={()=>setPicker('host')} d={d} products={products} readOnly={readOnly} save={save}/>:
        !readOnly&&<Button onClick={()=>setPicker('host')}>从商品库选商品</Button>}
      {(spec.mains.length>1||products.some(p=>p.type==='配件'&&!p.archived)||rows.some(r=>r.parts.length>0))&&!!spec.mains.length&&<div className="ed-controls">
        <button aria-expanded={expanded} className="ops-fold" onClick={()=>setExpanded(!expanded)}>{expanded?'收起管理':'管理全部商品和配件'}</button>
        {expanded&&!readOnly&&!spec.mains.every((id:string)=>byId.get(id)?.type==='配件')&&products.some(p=>p.type==='配件'&&!p.archived)&&<button className="btn btn-outline" onClick={()=>setPicker('acc')}>给全部商品加配件</button>}
      </div>}
      {expanded&&<div className="ed-section">
        <h4>主商品</h4>
        <div className="ed-controls">
          {spec.mains.map((id: string) => {
            const p = byId.get(id);
            return (
              <span className="ed-chip" key={id}>
                <Thumb image={productImage(p)} label="" />
                {productVariantLabel(p,id)}
                {!readOnly && (
                  <button
                    aria-label={'去掉' + productVariantLabel(p,id)}
                    onClick={() => id === spec.mains[0] && spec.mains.length > 1 ? setReplaceFirst(true) : remove(id)}
                  >
                    ×
                  </button>
                )}
              </span>
            );
          })}
          {(spec.models||[]).length>0&&<strong className="ops-fixed">固定套餐 · {spec.models.length} 款</strong>}
          {(spec.models || []).map((model: {main:string;parts:string[];name?:string}, i: number) => (
            <label className="ed-chip" key={JSON.stringify([model.main,...model.parts])}>
              <span>{byId.get(model.main)?.name} + {model.parts.map(id=>byId.get(id)?.name).join(' + ')}</span>
              <ValueInput label="套餐名称" readOnly={readOnly}
                value={model.name || [model.main,...model.parts].map(id => optionLabel(byId.get(id))).join(' + ')}
                update={name => patch({models:spec.models.map((m: typeof model,n: number) => i === n ? {...m,name} : m)})} />
              {!readOnly && <button aria-label="移除套餐"
                onClick={() => ignoreError(patch({models:spec.models.filter((_: unknown,n: number) => n !== i)}))}>×</button>}
            </label>
          ))}
        </div>
      </div>}
      {!readOnly && !!pendingProducts.size && <details className="ops-pending"><summary>{pendingProducts.size} 款资料待补全</summary>{Array.from(pendingProducts.values()).map((p) => (
          <div key={p.id} className="ed-controls ed-catalog-review">
            <span>
              {p.name} · {p.reviewReason||gaps(p).join('、')}
            </span>
            {p.type === '配件' ? (
              <button className="btn btn-outline" onClick={() => setEditId(p.id)}>改资料</button>
            ) : (
              <button className="btn btn-outline" data-testid="editor-review-product" onClick={() => setReviewId(p.id)}>
                打开资料卡
              </button>
            )}
          </div>
        ))}</details>}
      {editId && !readOnly && (
        <ProductEdit id={editId} onClose={() => setEditId('')} onConfirmed={() => {
          setEditId('');
          ignoreError(refresh());
        }} />
      )}
      {reviewId && !readOnly && (
        <ProductReview
          id={reviewId}
          onClose={() => setReviewId('')}
          onConfirmed={() => {
            setReviewId('');
            ignoreError(refresh());
          }}
        />
      )}
      {!!spec.mains.length && (
        <>
          {expanded&&!!(spec.accessories?.length||spec.bundles?.length)&&<div className="ed-section">
            <h4>所有型号可选的配件</h4>
            <div className="ed-controls">
              {(spec.accessories || []).map((id: string) => (
                <span key={id} className="ed-chip">
                  {byId.get(id)?.name || id}
                  {!readOnly && (
                    <button
                      aria-label={'去掉' + byId.get(id)?.name}
                      onClick={() =>
                        ignoreError(
                          patch({ accessories: spec.accessories.filter((a: string) => a !== id) }),
                        )
                      }
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
              {(spec.bundles || []).map((bundle: string[], i: number) => (
                <span className="ed-chip" key={JSON.stringify(bundle)}>
                  {bundle.map((id) => byId.get(id)?.name || id).join(' + ')}
                  {!readOnly && (
                    <button
                      aria-label="去掉这组配件"
                      onClick={() =>
                        ignoreError(
                          patch({ bundles: spec.bundles.filter((_: string[], n: number) => n !== i) }),
                        )
                      }
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
          </div>}

        </>
      )}
      {picker && (
        <Picker
          which={picker}
          spec={spec}
          products={products}
          save={async fields => {
            const result=await save(path,'PATCH',{spec:fields,...(picker==='host'?{standaloneAdditions:true}:{})},true);
            const next=result.grid.rows.find((r:SpecRow)=>r.enabled&&!rows.some(prev=>prev.key===r.key));
            if(next){setCurrent(next.main);setChoice(next.key)}
            return result;
          }}
          close={() => setPicker(null)}
        />
      )}
      {replaceFirst && (
        <Dialog title="更换第一款主商品" onClose={() => setReplaceFirst(false)}>
          <p>去掉「{byId.get(spec.mains[0])?.name}」后，「{byId.get(spec.mains[1])?.name}」会成为第一款。选择保留后，原主图仍在版本记录里，SEO 标题和主图文案继续使用。上架前需要选择匹配新商品的主图。</p>
          <div className="ed-controls">
            <Button variant="outline" onClick={() => remove(spec.mains[0])}>去掉商品，保留内容</Button>
            <Button onClick={() => remove(spec.mains[0], true)}>去掉商品，重做主图、主图文案和 SEO 标题</Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function PriceStep({
  review,choice,setChoice,d,
  products,
  readOnly,
  save,
  floor,
  admin,
}: { review:()=>void; floor?: number; admin: boolean } & StepProps & PreviewControl) {
  const [chosenMain, setMain] = useState(''),
    [selected, setSelected] = useState('');
  const rows: SpecRow[] = d.grid.rows;
  const byId = new Map(products.map((p) => [p.id, p])),
    path = apiLink(d.id);
  const models = [...new Set(rows.map(r => r.modelKey ?? r.main))];
  const focused=rows.find(r=>r.key===choice&&r.enabled);
  const host = models.includes(chosenMain) ? chosenMain : (focused?.modelKey??focused?.main??models[0]);
  const hasParts = rows.some(r => (r.packageParts ?? r.parts).length > 0);
  const hostTabs = hasParts && models.length > 1;
  const shown = hostTabs ? rows.filter(r => (r.modelKey ?? r.main) === host) : rows;
  const geom = geometry(shown, products),
    cell = shown.find((r) => r.key === selected);
  const isMatrix = isMatrixLink(d);
  const specGroups = buildSpecGroups(d, products, productImage);
  const active = rows.filter((r) => r.enabled),
    sellingActive = active.filter((r) => !r.placeholder),
    placeholderCount = active.length - sellingActive.length,
    fromTable = sellingActive.filter((r) => r.fromTable).length;
  const issueKeys = new Set<string>(
    d.grid.issues.filter((i: any) => i.step === 'price').flatMap((i: any) => i.keys),
  );
  const lowMarginKeys = new Set<string>(
    d.grid.warnings.filter((w: any) => w.code === 'low').flatMap((w: any) => w.keys),
  );
  const [showAll,setShowAll]=useState(false);
  const missingCosts=new Set<string>(d.grid.issues.filter((i:any)=>i.code==='cost').flatMap((i:any)=>i.keys));
  const pending = active.filter((r) => issueKeys.has(r.key)&&!missingCosts.has(r.key));
  const historicalRange = d.readOnly && d.summary.original.length > 1;
  const rowName = (r: SpecRow) => formatSpecRowTitle(r, byId, isMatrix);
  const status = (r: SpecRow) =>
    !r.enabled
      ? 'off'
      : r.margin !== null && r.margin < 0
        ? 'loss'
        : issueKeys.has(r.key)
          ? 'loss'
          : lowMarginKeys.has(r.key)
            ? 'low'
            : 'ok';
  const edit = (r: SpecRow, fields: Record<string, number | boolean>) =>
    save(path + '/row', 'POST', { action: 'edit', key: r.key, fields });
  const confirmLoss = (r: SpecRow) =>
    ignoreError(
      save(path + '/row', 'POST', { action: 'confirmLoss', key: r.key, signature: r.lossSignature }),
    );
  const input = (r: SpecRow, field: 'promo' | 'stock', label: string) => (
    <label className="ed-number" onFocus={()=>{if(r.enabled)setChoice(r.key)}}>
      {label}
      <ValueInput
        number
        min={field === 'stock' ? 0 : 0.01}
        readOnly={readOnly}
        label={label}
        value={r[field]}
        update={(v) => edit(r, { [field]: Number(v) })}
      />
    </label>
  );
  const gridCell = (r: SpecRow) => (
    <button
      type="button"
      className={'ed-price-cell ' + status(r)}
      data-testid="editor-price-cell"
      aria-label={rowName(r) + ' ' + money(r.promo)}
      aria-pressed={selected === r.key}
      onClick={() => {setSelected(r.key);if(r.enabled)setChoice(r.key)}}
    >
      <strong>{r.enabled ? money(r.promo) : '不卖'}</strong>
      {r.enabled && <small>{r.placeholder ? '占位 · 0件' : pct(r.margin)}</small>}
      {r.edited && <i>改</i>}
    </button>
  );
  if (!rows.length) return <p className="ed-empty">先在「规格」里选主商品</p>;
  return (
    <div className="ed-blocks">
      <div className="ed-controls ed-justify">
        <strong>
          {d.readOnly ? '上架时的定价' : '按店铺定价规则算好'}
          {floor != null && ' · 利润底线 ' + floor + '%'}
          {d.summary.atOriginal && ' · 按原价上架，折扣价仅供参考'}
        </strong>
        <div className="ed-controls">
          <BatchPriceDrawer d={d} readOnly={readOnly} save={save}/>
          {admin && !readOnly && (
            <a className="btn btn-outline" href="/cockpit/store-config?tab=pricing">
              定价规则与试算 ↗
            </a>
          )}
          {!readOnly && (
            <button
              className="btn btn-outline"
              disabled={d.spec.original === undefined && !rows.some((r) => r.edited)}
              onClick={() => ignoreError(save(path + '/row', 'POST', { action: 'restoreAll' }))}
            >
              恢复默认价
            </button>
          )}
        </div>
      </div>
      <div className="ed-controls ed-justify">
        <small>
          {fromTable} 个在售规格按价格表算好
          {sellingActive.length > fromTable ? '，' + (sellingActive.length - fromTable) + ' 个按商品成本相加后算' : ''}
          {placeholderCount > 0 ? ' · 另有 ' + placeholderCount + ' 个 0 库存占位' : ''}
        </small>
        {historicalRange ? <span>上架时原价 {d.summary.original.map(money).join(' ～ ')}</span> : (
          <label className="ed-number">
            原价（全部规格）
            <ValueInput number min={0.01} readOnly={readOnly} label="原价（全部规格）"
              value={d.spec.original ?? d.summary.original[0] ?? 0}
              update={v => save(path,'PATCH',{spec:{original:Number(v)}})} />
          </label>
        )}
        {active.length>1?<label className="ed-number">
          全部规格默认库存
          <ValueInput
            number
            min={0}
            readOnly={readOnly}
            label="全部规格默认库存" integer
            value={d.spec.stock ?? 5000}
            update={(v) => save(path, 'PATCH', { spec: { stock: Number(v) } })}
          />
        </label>:active.length===1&&<label className="ed-number">当前库存
          <ValueInput number integer min={0} readOnly={readOnly} label="当前库存" value={active[0].stock}
            update={v=>edit(active[0],{stock:Number(v)})}/>
        </label>}
      </div>
      {!!missingCosts.size&&<div className="ed-controls ed-catalog-review"><span>{missingCosts.size} 个规格需要先补成本或打包费</span>
        <button className="btn btn-outline" onClick={review}>查看待补商品</button></div>}
      {pending.length > 0 ? (
        <section className="ed-needs">
          <h4>待核价 · {pending.length} 个规格</h4>
          {(showAll?pending:pending.slice(0,3)).map((r) => (
            <div className="ed-need-row" key={r.key}>
              <div>
                <strong>{rowName(r)}</strong>
                <small>
                  {r.cost === null ? '成本待补' : '成本 ¥' + r.cost.toFixed(2)} ·{' '}
                  {r.fromTable ? '价格表' : '商品成本相加'}
                </small>
              </div>
              {!readOnly && <button className="btn btn-outline" onClick={() => ignoreError(edit(r,{enabled:false}))}>不卖这个规格</button>}
              {input(r, 'promo', d.summary.atOriginal?'建议折扣价':'折扣价')}
              <span className="ed-margin">
                {pct(r.margin)}
                <small>用券后 {pct(r.marginAfter)}</small>
              </span>
              {r.margin !== null && r.margin < 0 && !r.lossConfirmed && !readOnly ? (
                <button
                  className="btn ed-confirm"
                  data-testid="editor-confirm-loss"
                  onClick={() => confirmLoss(r)}
                >
                  确认照卖
                </button>
              ) : (
                <span>{d.grid.issues.find((i: any) => i.keys.includes(r.key))?.message}</span>
              )}
            </div>
          ))}
          {pending.length>3&&<button className="ops-pick" onClick={()=>setShowAll(!showAll)}>{showAll?'收起':'查看其余 '+(pending.length-3)+' 个规格'}</button>}
        </section>
      ) : missingCosts.size ? null : (
        <div className="ed-good">
          没有要你处理的规格
          {active.some((r) => r.lossConfirmed) && (
            <small> · {active.filter((r) => r.lossConfirmed).length} 个亏本规格已确认照卖</small>
          )}
        </div>
      )}
      {hostTabs && (
        <Segmented label="主商品" value={host} onChange={id => { setMain(id); setSelected('');const first=active.find(r=>(r.modelKey??r.main)===id);if(first)setChoice(first.key); }}
          options={models.map((id: string) => {
            const list = active.filter(r => (r.modelKey ?? r.main) === id);
            const values = list.map(r => r.promo);
            const name = byId.get(id)?.name || rows.find(r => r.modelKey === id)?.options[0] || id;
            const price = values.length ? money(Math.min(...values)) + '～' + money(Math.max(...values)) : '—';
            const pending = list.some(r => issueKeys.has(r.key)) ? ' · 待处理' : '';
            return { value: id, label: name + ' · ' + price + pending, count: list.length };
          })} />
      )}
      {hasParts ? (
        <div className="ed-grid-scroll">
          <table className="ed-prices" aria-label="规格价格">
            <thead>
              <tr>
                <th scope="col">{geom.cards.length > 1 ? '内存卡' : '规格'}</th>
                {geom.columns.map(([c, label]) => (
                  <th key={c} scope="col">
                    {geom.columns.length === 1 && geom.cards.length > 1 ? '价格' : label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {geom.cards.map(([r, label]) => (
                <tr key={r}>
                  <th scope="row">{geom.cards.length === 1 && r === '' ? '标准' : label}</th>
                  {geom.columns.map(([c]) => {
                    const x = geom.at(r, c)[0];
                    return <td key={c}>{x ? gridCell(x) : '—'}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : isMatrix ? (
        <div className="ed-grid-scroll">
          <table className="ed-prices" aria-label="双层规格价格矩阵">
            <thead>
              <tr>
                <th scope="col">{d.grid.tiers[0]?.name || 'Model'} \ {d.grid.tiers[1]?.name || 'Option'}</th>
                {(d.grid.tiers[1]?.options || []).map((opt: { name: string }) => (
                  <th key={opt.name} scope="col">{opt.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {specGroups.map((g) => (
                <tr key={g.id}>
                  <th scope="row">{g.label}</th>
                  {(d.grid.tiers[1]?.options || []).map((opt: { name: string }) => {
                    const x = g.rows.find((r) => r.options?.[1] === opt.name);
                    return <td key={opt.name}>{x ? gridCell(x) : '—'}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="ed-noparts">
          {shown.map((r) => (
            <div key={r.key}>
              <small style={{ display: 'block', marginBottom: 4 }}>{rowName(r)}</small>
              {gridCell(r)}
            </div>
          ))}
        </div>
      )}
      <div className="ed-legend">
        <span>亏本</span>
        <span>{floor == null ? '低于底线' : '低于 ' + floor + '%'}</span>
        <span>不卖</span>
        <small>{readOnly ? '点击价格查看规格' : '点击价格调整售价和库存'}</small>
      </div>
      {cell && (
        <section className="ed-cell-form">
          <div className="ed-controls ed-justify">
            <div>
              <h4>{rowName(cell)}</h4>
              <small>买家看到 {cell.options.join(' / ')}</small>
              {cell.fee!=null && <small>平台费率 {pct(cell.fee*100)} · {cell.feeSource||'上架记录'} · 打包费 {cell.packFee==null?'待补':'¥'+cell.packFee}{d.pricing?.fx ? ' · 汇率 1 元兑 '+d.pricing.fx+' 比索':''}</small>}
            </div>
            <button className="btn btn-outline" onClick={() => setSelected('')}>
              收起
            </button>
          </div>
          <div className="ed-fields">
            <div>
              <small>成本</small>
              <b>{cell.placeholder ? '占位不计成本' : cell.cost === null ? '待补' : '¥' + cell.cost.toFixed(2)}</b>
            </div>
            {historicalRange && <div><small>上架时原价</small><b>{money(cell.original)}</b></div>}
            {input(cell, 'promo', cell.placeholder ? '占位价' : d.summary.atOriginal ? '建议折扣价' : '折扣价')}
            {input(cell, 'stock', '库存')}
            <div>
              <small>{cell.placeholder ? '占位价' : '到手价'}</small>
              <b>{money(cell.final)}</b>
            </div>
            <div>
              <small>{cell.placeholder ? '状态' : d.summary.atOriginal ? '建议折扣利润率' : '利润率'}</small>
              <b>{cell.placeholder ? '0库存占位' : pct(cell.margin)}</b>
              {!cell.placeholder && <small>用券后 {pct(cell.marginAfter)}</small>}
            </div>
          </div>
          <div className="ed-controls">
            <label>
              <input
                type="checkbox"
                checked={cell.enabled}
                disabled={readOnly}
                onChange={(e) => ignoreError(edit(cell, { enabled: e.target.checked }))}
              />
              卖这个规格
            </label>
            <label>
              <input
                type="checkbox"
                checked={!!cell.placeholder}
                disabled={readOnly || !cell.enabled}
                onChange={(e) =>
                  ignoreError(
                    edit(cell, e.target.checked ? { placeholder: true, stock: 0 } : { placeholder: false, stock: d.spec.stock ?? 5000 }),
                  )
                }
              />
              0库存占位
            </label>
            {cell.enabled &&
            cell.margin !== null &&
            cell.margin < 0 &&
            !cell.lossConfirmed &&
            !readOnly ? (
              <button className="btn ed-confirm" onClick={() => confirmLoss(cell)}>
                确认照卖
              </button>
            ) : (
              <span className="badge">
                {cell.lossConfirmed
                  ? '已确认照卖'
                  : !cell.enabled
                    ? '不卖'
                    : issueKeys.has(cell.key)
                      ? '待处理'
                      : status(cell) === 'low'
                        ? '低于底线'
                        : '通过'}
              </span>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function parseInitialStep(param: string | null, hasMains: boolean) {
  if (!hasMains) return 1;
  if (!param || param === 'prepare') return 4;
  const n = Number(param);
  if (n >= 1 && n <= 4) return n;
  if (n === 5) return 3;
  return 4;
}

export function EditorView({ id }: { id: string }) {
  return id === 'new' ? <NewLink /> : <LinkEditor id={id} />;
}

/** A link is only saved once its first host is chosen, so backing out leaves nothing behind. */
function initialSelection(products:Product[]) {
  const query = new URLSearchParams(location.search);
  const active = new Map(products.filter(p=>!p.archived).map(p=>[p.id, p]));
  try {
    const ids = query.has('products') ? JSON.parse(query.get('products')!) : [query.get('product')];
    const valid = Array.isArray(ids) ? [...new Set<string>(ids.filter(id=>typeof id==='string'&&active.has(id)))] : [];
    if (!valid.length) return [];
    const firstType = active.get(valid[0])!.type;
    return valid.filter(id => active.get(id)!.type === firstType);
  } catch { return []; }
}
function NewLink() {
  const router = useRouter(),
    { canOperate, shopId } = useCommerceRole();
  const [products, setProducts] = useState<Product[]>(),
    [error, setError] = useState(''),
    [open, setOpen] = useState(true);
  const requestId = useRef('');
  useEffect(() => {
    commerce<Product[]>('/products').then(setProducts, (e) => setError(e instanceof Error ? e.message : '商品库读取失败'));
  }, []);
  async function create(fields: { mains: string[]; models?: unknown[]; autoAssemble?: boolean; saveAsBlueprint?: boolean }) {
    const { saveAsBlueprint, ...linkFields } = fields;
    requestId.current ||= crypto.randomUUID();
    const link = await commerce<{ id: string; name?: string }>('/links', 'POST', {
      ...linkFields,
      targetShopId: shopId,
      requestId: requestId.current,
    });
    if (saveAsBlueprint && link.id) {
      await commerce('/links/blueprints', 'PATCH', { fromLinkId: link.id, name: link.name, targetShopId: shopId }).catch(() => {});
    }
    router.replace('/cockpit/publish/' + encodeURIComponent(link.id) + '?step=1' + (shopId ? '&shop=' + encodeURIComponent(shopId) : ''));
  }
  return (
    <div className="ed-root">
      <section className="ed-section">
        <h2>新建链接</h2>
        <p>可跨任意系列选多个主商品组一条链接，也可选择内存卡等配件单独上架，选好后才会保存成草稿。</p>
        {error && <p className="message error" role="alert">{error}</p>}
        {!products && !error && <p role="status">正在读取商品库…</p>}
        <div className="ed-controls">
          <button className="btn btn-primary" disabled={!products || !canOperate} onClick={() => setOpen(true)}>从商品库选商品</button>
          <button className="btn btn-outline" onClick={() => router.push('/cockpit/publish' + (shopId ? '?shop=' + encodeURIComponent(shopId) : ''))}>返回上架工作台</button>
        </div>
      </section>
      {open && products && canOperate && (
        <Picker which="host" allowAutoAssemble products={products} initial={initialSelection(products)} spec={{ mains: [], models: [] }} save={create} close={() => setOpen(false)} />
      )}
    </div>
  );
}

function LinkEditor({ id }: { id: string }) {
  const router = useRouter(),
    role = useCommerceRole(),
    path = apiLink(id);
  const [detail, setDetail] = useState<any>(),
    [config, setConfig] = useState<any>(),
    [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState(''),
    [conflict, setConflict] = useState(false),
    [saving, setSaving] = useState(0);
  const [choice,setChoice]=useState('');
  const [step, setStep] = useState(lastStep),
    [refreshKey, setRefreshKey] = useState(0),
    [activityOpen, setActivityOpen] = useState(false);
  const latest = useRef<any>(null),
    blocked = useRef(false),
    epoch = useRef(0),
    writeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!bar) return;
    const box = bar.closest<HTMLElement>('.ed-root');
    if (!box) return;
    const measure = () => box.style.setProperty('--editor-bar-height', bar.offsetHeight + 'px');
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [bar]);
  const active = useRef(true),
    [saved, setSaved] = useState(false),
    [blueprintToast, setBlueprintToast] = useState('');
  const accept = useCallback((next: any) => {
    if (active.current) {
      latest.current = next;
      setDetail(next);
    }
  }, []);
  const sync = useCallback(async () => {
    const [d, c, p] = await Promise.all([
      commerce(path),
      commerce('/config'),
      commerce<Product[]>('/products?archived=all'),
    ]);
    if (active.current) {
      accept(d);
      setConfig(c);
      setProducts(p);
    }
  }, [path, accept]);
  const refresh = useCallback(async () => {
    try {
      await sync();
      if (active.current) {
        setError('');
        setConflict(false);
        blocked.current = false;
        setRefreshKey((k) => k + 1);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '刷新失败');
    }
  }, [sync]);
  useEffect(() => {
    active.current = true;
    let cancelled = false;
    blocked.current = false;
    latest.current = null;
    setDetail(undefined);
    setError('');
    setConflict(false);
    Promise.all([commerce(path), commerce('/config'), commerce<Product[]>('/products?archived=all')])
      .then(([d, c, p]) => {
        if (cancelled) return;
        accept(d);
        setConfig(c);
        setProducts(p);
        const param = new URLSearchParams(window.location.search).get('step');
        setStep(parseInitialStep(param, !!d.spec.mains.length));
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      active.current = false;
      cancelled = true;
    };
  }, [id, path, accept]);
  useEffect(() => {
    if (detail?.status !== 'running' && detail?.preparation?.state !== 'pending') return;
    let cancelled = false,
      pending = false;
    const timer = setInterval(async () => {
      if (pending) return;
      pending = true;
      const snapshot = latest.current;
      try {
        const d = await commerce(path);
        if (!cancelled && latest.current === snapshot) accept(d);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : '读取进度失败');
      } finally {
        pending = false;
      }
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [detail?.status, detail?.preparation?.state, path, accept]);
  useEffect(() => {
    if (step !== 2) return;
    let cancelled = false;
    const snapshot = latest.current;
    const checkLibrary = async () => {
      const before = latest.current;
      try {
        const next = await commerce(path);
        if (!cancelled && latest.current === before) accept(next);
      } catch (e) {
        if (!cancelled && latest.current === before)
          setError(e instanceof Error ? e.message : '详情图读取失败');
      }
    };
    if (snapshot && !snapshot.preparation) void checkLibrary();
    window.addEventListener('focus', checkLibrary);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', checkLibrary);
    };
  }, [step, path, accept]);
  const go = (next: number) => {
    if (!Number.isInteger(next) || next < 1 || next > lastStep) return;
    setStep(next);
    const u = new URL(window.location.href);
    u.searchParams.set('step', String(next));
    window.history.replaceState(window.history.state, '', u);
  };
  const save = useCallback(
    (where: string, method: string, body: any = {}, localError = false) => {
      const endpoint = where.startsWith('/') ? where : '/' + where;
      if (blocked.current) return Promise.reject(Error('请先刷新资料'));
      const startedAt = epoch.current;
      setSaving((n) => n + 1);
      setSaved(false);
      const task = writeQueue.current.then(async () => {
        if (blocked.current || startedAt !== epoch.current) throw Error('资料已更新，请重新输入');
        try {
          const isLink = endpoint === path || endpoint.startsWith(path + '/');
          const result = await commerce(
            endpoint,
            method,
            isLink ? { ...body, revision: body.action==='editMany' ? body.revision : latest.current.revision } : body,
          );
          if (result?.id === id && result?.grid) accept(result);
          else if (method !== 'GET') await sync();
          if (active.current) {
            setError('');
            setSaved(true);
          }
          return result;
        } catch (e) {
          if (active.current) {
            if ((e as { status?: number }).status === 409) {
              // Discard every edit queued against this revision, even if the refresh succeeds.
              ++epoch.current;
              blocked.current = true;
              setConflict(true);
              if (!localError) setError('资料版本已变化，正在刷新…');
              try {
                await sync();
                if (active.current) {
                  if (!localError) setRefreshKey((k) => k + 1);
                  setConflict(false);
                  blocked.current = false;
                  if (!localError) setError('资料版本已变化，已刷新。请核对最新内容后再修改。');
                }
              } catch {
                if (active.current) setError('资料版本已变化，刷新失败。请重试。');
              }
            } else if (!localError) setError(e instanceof Error ? e.message : '操作未完成');
          }
          throw e;
        }
      });
      writeQueue.current = task.catch(() => {});
      return task.finally(() => {
        if (active.current) setSaving((n) => n - 1);
      });
    },
    [id, path, accept, sync],
  );
  const notice = error && (
    <div className="message error ed-notice" role="alert">
      <span>{error}</span>
      <button
        type="button"
        className="btn btn-outline"
        onClick={() => {
          void refresh();
        }}
      >
        刷新资料
      </button>
    </div>
  );
  if (!detail || !config)
    return <div className="ed-root">{notice || <p aria-live="polite">正在读取链接…</p>}</div>;
  const readOnly = detail.readOnly || !role.canOperate || conflict;
  const shared = { d: detail, products, readOnly, save };
  const firstProblem = issueToStep(detail.firstIssue?.step);
  const topGroups = buildSpecGroups(detail, products, productImage);
  const topPlaceholders = (detail.grid?.rows || []).filter((r: SpecRow) => r.enabled && r.placeholder).length;
  const step1Ready = !!detail.steps?.[0]?.ready && !!detail.steps?.[1]?.ready;
  const step2Ready = !!detail.steps?.[2]?.ready && !!detail.steps?.[3]?.ready;
  const step3Ready = !!detail.steps?.[4]?.ready && !!detail.review?.category?.id && !(detail.review?.requiredAttributes || []).some((a: any) => !a.value);
  const step4Ready = !detail.firstIssue && !detail.preparation;
  const priceLabel = (detail.summary.atOriginal ? '原价 ' : '折扣价 ') + Array.from(new Set<number>(detail.summary.atOriginal ? detail.summary.original : detail.summary.promo)).map(money).join('～');
  const navSteps = [
    {
      name: '规格与价格',
      target: 1,
      note:
        detail.spec.mains.length
          ? `${topGroups.length} 款 · ${detail.summary.count} 规格${topPlaceholders ? `（${topPlaceholders} 占位）` : ''} · ${priceLabel}`
          : '先选主商品',
      ready: step1Ready,
    },
    {
      name: '主图与详情图',
      target: 2,
      note:
        detail.preparation?.state === 'pending'
          ? 'AI 准备图文中…'
          : `${detail.review.hero ? '主图 ✓' : '待选主图'} · 详情 ${Math.max(0, (detail.review.images?.length || 0) - (detail.review.hero ? 1 : 0))} 张`,
      ready: step2Ready,
    },
    {
      name: '标题、描述与类目',
      target: 3,
      note:
        detail.preparation?.state === 'pending' && detail.preparation.refresh
          ? 'AI 准备标题中…'
          : `${detail.review.titleLength || 0} 字 · ${detail.review.category?.id ? '类目 ✓' : '待选类目'}`,
      ready: step3Ready,
    },
    {
      name: '确认上架',
      target: 4,
      note: detail.issues.some((v: any) => v.blocking !== false)
        ? `${detail.issues.filter((v: any) => v.blocking !== false).length} 项待处理`
        : detail.issues.length
          ? '有提醒 · 可上架'
          : '检查通过',
      ready: step4Ready,
    },
  ];
  return (
    <div className="ed-root">
      <div className="card ed-header">
        <button className="btn btn-outline" disabled={saving>0} onClick={() => {
          const batch=new URLSearchParams(location.search).get('batch');
          router.push('/cockpit/publish'+(batch?'?batch='+encodeURIComponent(batch):''));
        }}>
          ← 上架工作台
        </button>

        <ValueInput
          label="链接名"
          value={detail.name}
          readOnly={readOnly}
          update={(v) => save(path, 'PATCH', { name: v })}
        />
        <span className="badge" title="草稿已锁定该目标店铺，核对上架时将二次校验">
          目标店铺：{detail.targetShopName || role.shopName}
        </span>
        {role.canOperate && detail.spec.mains.length > 0 && (
          <button
            className="btn btn-outline"
            disabled={saving > 0}
            title="将这条链接的跨系列/双层/配件结构沉淀成蓝图，切到其他店铺可一键复用"
            onClick={() => {
              setBlueprintToast('');
              void commerce('/links/blueprints', 'PATCH', {
                fromLinkId: detail.id,
                name: detail.name,
                targetShopId: detail.targetShopId || role.shopId,
              })
                .then(() => setBlueprintToast(`已将「${detail.name}」存入组合蓝图，可在任意店铺一键复用`))
                .catch((e) => setError(e instanceof Error ? e.message : '保存组合蓝图失败'));
            }}
          >
            存为蓝图
          </button>
        )}
      </div>
      {notice}
      {blueprintToast && <p className="message" role="status">{blueprintToast}</p>}
      <div className="ed-layout">
        <nav className="ed-steps" aria-label="上架步骤">
          {navSteps.map(({name,target,note,ready},i)=>(
            <button key={name} data-testid={'editor-step-'+target} onClick={()=>go(target)}
              aria-current={step===target?'step':undefined} className={ready?'ready':''}>
              <i>{ready?'✓':i+1}</i><span><b>{name}</b><small>{note}</small></span>
            </button>
          ))}
        </nav>
        <section className="card ed-panel" key={refreshKey + '-' + step}>
          {detail.readOnly && <div className="ed-readonly">{detail.statusName} · 这条链接只能查看</div>}
          {step === 1 ? (
            <div className="ed-blocks">
              <SpecStep choice={choice} setChoice={setChoice} {...shared} config={config} refresh={refresh} />
              {detail.spec.mains.length > 0 && (
                <section className="ed-price-block" aria-label="核价与库存">
                  <div className="ed-panel-title">
                    <h2>价格与库存</h2>
                    <span className={'badge ' + (detail.steps?.[1]?.ready ? 'good' : 'warn')}>
                      {detail.steps?.[1]?.ready ? '已就绪 ✓' : '待核价'}
                    </span>
                  </div>
                  <PriceStep review={() => go(4)} choice={choice} setChoice={setChoice} {...shared} floor={detail.pricing?.floor} admin={role.admin} />
                </section>
              )}
            </div>
          ) : (
            <ContentStep
              step={step}
              detail={detail}
              config={config}
              products={products}
              readOnly={readOnly}
              save={save}
              go={go}
              refresh={refresh}
              onOpenActivity={() => setActivityOpen(true)}
            />
          )}
        </section>
        <BuyerPreview d={detail} products={products} choice={step!==1&&choice.startsWith('off:')?'':choice} setChoice={setChoice}/>
      </div>
      {activityOpen && (
        <Drawer size="md" title="本条链接活动设置" onClose={() => setActivityOpen(false)}>
          <ActivityStep d={detail} readOnly={readOnly} save={save} />
        </Drawer>
      )}
      <div ref={setBar} className="card ed-bottom">
        <div
          className={
            detail.firstIssue || detail.status === 'failed' ? 'ed-first ed-problem' : 'ed-first'
          }
          data-testid="editor-first-issue"
          role="status"
        >
          {detail.status === 'failed'
            ? detail.progress.find((v: any) => v.state === 'failed')?.message
            : detail.status === 'running' || detail.status === 'live'
              ? detail.statusName + (detail.receipts?.status === 'UNLIST' ? ' · 已推送未上架区（UNLIST）' : detail.status === 'live' ? ' · 所选活动已生效' : '')
              : detail.preparation ? (detail.preparation.state==='pending'?'AI 正在自动准备图文…':<button className="ops-pick" onClick={()=>go(2)}>图文准备失败，查看原因</button>)
              : detail.firstIssue
                ? step===4 ? '处理完待办后可上架' : <button className="ops-pick" onClick={()=>go(firstProblem!==step?firstProblem:4)}>{firstProblem!==step?'去处理「'+stepNames[firstProblem-1]+'」':'查看上架待办'} →</button>
                : detail.summary.marginAfter?.[0]<0?<button className="ops-pick ops-risk" onClick={()=>go(1)}>有规格券后亏本，请核价</button>:'上架检查通过'}
        </div>
        <div className="ed-controls">
          {step > 1 && (
            <button className="btn btn-outline" disabled={saving > 0} onClick={() => go(step - 1)}>
              上一步：{stepNames[step - 2]}
            </button>
          )}
          {step < lastStep && (
            <button className="btn btn-primary" disabled={saving > 0 || !detail.spec.mains.length} onClick={() => go(step + 1)}>
              下一步：{stepNames[step]}
            </button>
          )}
          <small aria-live="polite">
            {conflict ? '请刷新资料' : saving ? '正在保存…' : saved ? '改动已保存' : '改动自动保存'}
          </small>
          {step !== lastStep ? null : detail.status === 'failed' && role.canOperate ? (
            <button
              className="btn btn-primary"
              data-testid="editor-retry"
              disabled={saving > 0 || conflict || (!role.simulated && !role.liveWrite)}
              onClick={() => ignoreError(save(path + '/retry', 'POST'))}
            >
              {detail.progress.find((v: any) => v.state === 'failed')?.retryLabel}
            </button>
          ) : (
            <>
              <button
                data-testid="editor-publish-unlist"
                className="btn btn-outline"
                disabled={readOnly || saving > 0 || !!detail.firstIssue || (!role.simulated && !role.liveWrite)}
                title={detail.firstIssue ? '请先完成上架待办' : '按原价推送到虾皮未上架区（UNLIST），可在卖家后台核对后再上架和加折扣'}
                onClick={() => ignoreError(save(path + '/publish', 'POST', {confirmed:true, keepUnlisted:true, targetShopId: detail.targetShopId || role.shopId}))}
              >
                仅推未上架
              </button>
              <button
                data-testid="editor-publish"
                className="btn btn-primary"
                disabled={readOnly || saving > 0 || !!detail.firstIssue || (!role.simulated && !role.liveWrite)}
                title={detail.firstIssue?'请先完成上架待办':undefined}
                onClick={() => ignoreError(save(path + '/publish', 'POST', {confirmed:true, targetShopId: detail.targetShopId || role.shopId}))}
              >
                {!role.simulated && !role.liveWrite ? '真实上架未开启' : '确认上架'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
