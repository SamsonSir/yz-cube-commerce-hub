'use client';
import Link from 'next/link';
import { Segmented } from '@/components/ui/segmented';
import { ProductCell, listingName } from './product-cell';
import {ModelSettings} from './ai-settings';
import { OptimizationStandards } from './optimize';
import { HeroStylesPanel } from './hero-styles';
import { StandalonePricingCalculator } from './pricing-simulator';
import { useCallback, useEffect, useState } from 'react';
import { Drawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { assetUrl, commerce, useCommerceRole } from './client';
import { Actions, Alert, Modal, useAction, useLoad } from './catalog-fields';

type Pricing = {
  mode: string;
  fx: number;
  floor: number;
  origMult: number;
  maxOff: number;
};
type Style = { id: string };
type Group = { id: string; name: string };
type SkuNamingConfig = {
  mode: 'generic' | 'shop' | 'custom';
  separator?: '-' | '+' | '_';
  parts?: ('code' | 'model' | 'version' | 'network' | 'color' | 'accessory' | 'capacity')[];
};
type DefaultPromotion = { mode: 'original' | 'auto'; discountId: number | null; voucherId: number | null };
type DiscountRow = { id: number; name: string; start: number; end: number };
type CouponRow = { id: number; name: string; scope: 'shop' | 'group'; end: number; disabledReason?: string };
type Config = {
  revision: number;
  titlePrefix: string;
  customTitlePrefix?: string;
  businessLines?: string[];
  availableBusinessLines?: string[];
  skuConfig?: SkuNamingConfig;
  autoSyncCatalogDrafts?: boolean;
  dismissedAutoCount?: number;
  detailSuggestions?: string[];
  requiredThemes: {name:string;count:number}[];
  pricing: Pricing;
  defaultPromotion?: DefaultPromotion;
  discounts?: DiscountRow[];
  coupons?: CouponRow[];
  style: Style;
  groups: Group[];
};
type LinkRow = {
  id: string;
  name: string;
  groupId: string;
  status: string;
  statusName: string;
  summary: { promo: number[]; thumbnail?: string; count: number };
};
type LiveItem = { itemId: number; title: string; image: string; linkId: string | null; groupId: string };
type PanelProps = { config: Config; update: (config: Config) => void; admin: boolean };
const peso = (v: number) => '₱' + v.toLocaleString('en-PH', { maximumFractionDigits: 2 });
const range = (values: number[]) =>
  !values?.length ? '—' : values[0] === values[1] ? peso(values[0]) : values.map(peso).join('–');
const fields: [keyof Omit<Pricing, 'mode'>, string, number][] = [
  ['fx', '汇率（人民币 → 比索）', 0.01],
  ['floor', '利润底线 %', 0.1],
  ['origMult', '原价 = 折扣价 × 几倍', 0.1],
  ['maxOff', '平台最多允许减价 %', 0.1],
];
type Impact = {
  links: number;
  specifications: number;
  belowFloor: number;
  loss: number;
  voucherLoss: number;
};
function PricingPanel({ config, admin, update }: PanelProps) {
  const [rule, setRule] = useState(config.pricing);
  const changed = JSON.stringify(rule) !== JSON.stringify(config.pricing),
    key = JSON.stringify(rule);
  const [previewKey, setPreviewKey] = useState(''),
    [preview, setPreview] = useState<{ token: string; before: Impact; after: Impact } | null>(null);
  const [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0);
  const action = useAction(() => setAttempt(v => v+1));
  useEffect(() => {
    setRule(config.pricing);
  }, [config.pricing]);
  useEffect(() => {
    setPreview(null);
    setPreviewKey('');
    setError('');
    if (!changed || !admin) return;
    let active = true;
    const timer = setTimeout(
      () =>
        commerce<{ token: string; before: Impact; after: Impact }>('/config/pricing-preview', 'POST', {
          rule,
        })
          .then((v) => {
            if (active) {
              setPreview(v);
              setPreviewKey(key);
            }
          })
          .catch((e) => {
            if (active) setError(e.message);
          }),
      230,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [rule, changed, key, admin, attempt]);
  return (
    <section data-testid="config-panel-pricing" className="co-card card co-rule">
      <h2>定价</h2>
      <fieldset disabled={!admin || action.busy}>
        <legend>店铺类型</legend>
        <Segmented label="店铺类型" value={rule.mode} onChange={mode => setRule({ ...rule, mode })}
          options={[
            { value: 'normal', label: '普通店' },
            { value: 'no_comm', label: '免佣店' },
          ]} />
      </fieldset>
      <p>优先使用价格表中的费率。免佣店未单独报价时沿用普通店价，优惠通过活动设置。</p>
      <div className="co-two-col">
        {fields.map(([name, label, step]) => (
          <label key={name}>
            {label}
            <input
              type="number"
              step={step}
              value={Number.isFinite(rule[name]) ? rule[name] : ''}
              disabled={!admin || action.busy}
              onChange={(e) => setRule({ ...rule, [name]: e.target.valueAsNumber })}
            />
          </label>
        ))}
      </div>
      {changed && (
        <div className="co-impact" aria-live="polite">
          {preview && previewKey === key ? (
            <>
              <strong>保存后的影响</strong>
              <p>
                {preview.after.links} 条未上架链接，{preview.after.specifications} 个规格
              </p>
              <div className="co-stat-row">
                {(
                  [
                    ['belowFloor', '低于底线'],
                    ['loss', '亏本'],
                    ['voucherLoss', '用券后亏本'],
                  ] as const
                ).map(([k, label]) => (
                  <span key={k}>
                    {label}{' '}
                    <b>
                      {preview.before[k]} → {preview.after[k]}
                    </b>
                  </span>
                ))}
              </div>
            </>
          ) : (
            !error && '正在预览价格影响…'
          )}
        </div>
      )}
      <Alert text={error || action.error} retry={error ? () => setAttempt((v) => v + 1) : undefined} />
      {admin && (
        <Actions>
          <Button
            variant="outline"
            disabled={!changed || action.busy}
            onClick={() => setRule(config.pricing)}
          >
            撤销改动
          </Button>
          <Button
            disabled={!changed || action.busy || !preview || previewKey !== key}
            onClick={() =>
              action.run(async () => {
                const res = await commerce<{ revision: number }>('/config/pricing', 'POST', {
                  rule,
                  token: preview?.token,
                });
                update({ ...config, revision: res.revision, pricing: { ...rule } });
              })
            }
          >
            保存并重算
          </Button>
        </Actions>
      )}
    </section>
  );
}

const detailDescriptions: Record<string,string> = {
  核心卖点:'每张突出一项已确认的功能', 卖点:'展示已确认的商品功能',
  使用场景:'每张展示一个不同的使用场景', 参数对比:'按型号展示已确认的参数',
  尺寸:'标出商品库记录的实物尺寸', 产品尺寸:'标出产品展开/长宽高实测尺寸',
  包装清单:'展示实际收到的物件', 承重实测:'展示置物/层板承重与稳固结构',
  材质细节:'展示加厚材质、工艺与边角细节', 容量对比:'对比不同层数/尺寸的收纳容量',
  安装方式:'展示安装位置和步骤', 夜视效果:'展示夜间画面', 手机远程查看:'展示手机上的查看画面',
  双向对讲:'展示手机和设备如何通话', 清晰度对比:'展示同一场景的不同清晰度', 规格怎么选:'并排展示在售规格',
};
const defaultDetailSuggestions = ['安装方式','夜视效果','手机远程查看','双向对讲','清晰度对比','规格怎么选'];

function DefaultPromotionPanel({ config, update, admin }: PanelProps) {
  const current: DefaultPromotion = config.defaultPromotion ?? { mode: 'original', discountId: null, voucherId: null };
  const [mode, setMode] = useState<'original' | 'auto'>(current.mode);
  const [discountId, setDiscountId] = useState<string>(current.discountId != null ? String(current.discountId) : '');
  const [voucherId, setVoucherId] = useState<string>(current.voucherId != null ? String(current.voucherId) : '');
  const [saved, setSaved] = useState(false);
  const action = useAction();
  useEffect(() => {
    setMode(current.mode);
    setDiscountId(current.discountId != null ? String(current.discountId) : '');
    setVoucherId(current.voucherId != null ? String(current.voucherId) : '');
  }, [current.mode, current.discountId, current.voucherId]);
  const now = Date.now() / 1000;
  const activeDiscounts = (config.discounts || []).filter((d) => d.end > now);
  const activeCoupons = (config.coupons || []).filter((v) => v.scope === 'group' && !v.disabledReason && v.end > now);
  const nextDiscount = mode === 'auto' && discountId ? Number(discountId) : null;
  const nextVoucher = mode === 'auto' && voucherId ? Number(voucherId) : null;
  const changed = mode !== current.mode || nextDiscount !== current.discountId || nextVoucher !== current.voucherId;
  return (
    <section className="co-card card co-rule" data-testid="config-panel-default-promotion">
      <div className="co-head">
        <h2>默认上架活动方式</h2>
        <Link className="btn btn-outline" href="/cockpit/campaigns">管理营销活动</Link>
      </div>
      <p className="co-muted">店铺统一决定新链接是先按原价上架，还是上架后自动加入折扣活动；单条草稿默认沿用这里，不再每次重复选。</p>
      <Segmented
        label="默认上架方式"
        value={mode}
        disabled={!admin || action.busy}
        onChange={(v) => { setMode(v as 'original' | 'auto'); setSaved(false); }}
        options={[
          { value: 'original', label: '先按原价上架（推荐，活动上架后再加）' },
          { value: 'auto', label: '上架后自动加入指定活动' },
        ]}
      />
      {mode === 'auto' && (
        <div className="co-two-col">
          <label>
            默认折扣活动
            <select value={discountId} disabled={!admin || action.busy} onChange={(e) => { setDiscountId(e.target.value); setSaved(false); }}>
              <option value="">不自动参加折扣</option>
              {activeDiscounts.map((d) => <option key={d.id} value={String(d.id)}>{d.name}</option>)}
            </select>
          </label>
          <label>
            默认商品券
            <select value={voucherId} disabled={!admin || action.busy} onChange={(e) => { setVoucherId(e.target.value); setSaved(false); }}>
              <option value="">不自动参加商品券</option>
              {activeCoupons.map((v) => <option key={v.id} value={String(v.id)}>{v.name}</option>)}
            </select>
          </label>
        </div>
      )}
      <Alert text={action.error} />
      {admin && (
        <Actions>
          <Button
            disabled={!changed || action.busy}
            onClick={() => action.run(async () => {
              setSaved(false);
              const next = await commerce<Config>('/config/default-promotion', 'POST', {
                revision: config.revision,
                mode,
                discountId: nextDiscount,
                voucherId: nextVoucher,
              });
              update(next);
              setSaved(true);
            })}
          >
            保存默认方式
          </Button>
          {saved && <span role="status" className="co-muted">已保存</span>}
        </Actions>
      )}
    </section>
  );
}

function DetailThemesPanel({config, update, admin, refresh}: PanelProps & {refresh: () => void}) {
  const detailSuggestions = config.detailSuggestions?.length ? config.detailSuggestions : defaultDetailSuggestions;
  const [themes, setThemes] = useState(config.requiredThemes);
  const [name, setName] = useState('');
  const [removing,setRemoving] = useState('');
  const action = useAction(refresh);
  useEffect(() => setThemes(config.requiredThemes), [config.requiredThemes]);
  const editable = admin && !action.busy;
  const total = themes.reduce((sum,theme)=>sum+theme.count,0);
  const canAdd = (value:string) => editable && total<8 && !!value && !themes.some(theme=>theme.name===value);
  const add = (value:string) => setThemes([...themes,{name:value,count:1}]);
  const move = (index: number, offset: number) => {
    const next = [...themes];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setThemes(next);
  };
  return <section className="card co-card"><h2>详情图必备</h2>
    <div className="co-inline">
      <p>在上架工作台打开链接，进入「详情图」，可按这份清单生成图片。</p>
      <Link className="btn btn-outline" href="/cockpit/publish">去上架工作台</Link>
    </div>
    <p role="status">详情图 {total} 张 · 加上主图共 {total+1} / 9 张</p>
    {!themes.length && <p>尚未设置必备图片</p>}
    <ul className="co-detail-checklist">{themes.map((theme, i) => <li key={theme.name}>
      <div><strong>{theme.name}</strong><small>{detailDescriptions[theme.name] || '按商品资料展示这个主题'}</small></div>
      <Actions>
        {admin && <Button variant="outline" aria-label={'减少'+theme.name+'张数'} disabled={!editable || theme.count===1}
          onClick={()=>setThemes(themes.map((t,j)=>j===i?{...t,count:t.count-1}:t))}>−</Button>}
        <span>{theme.count} 张</span>
        {admin && <>
          <Button variant="outline" aria-label={'增加'+theme.name+'张数'} disabled={!editable || total>=8}
            onClick={()=>setThemes(themes.map((t,j)=>j===i?{...t,count:t.count+1}:t))}>+</Button>
          <Button variant="outline" aria-label={'上移'+theme.name} disabled={!editable || !i} onClick={()=>move(i,-1)}>↑</Button>
          <Button variant="outline" aria-label={'下移'+theme.name} disabled={!editable || i===themes.length-1} onClick={()=>move(i,1)}>↓</Button>
          <Button variant="outline" aria-label={'移除'+theme.name} disabled={!editable} onClick={()=>setRemoving(theme.name)}>移除</Button>
        </>}
      </Actions></li>)}</ul>
    {admin && <>
      <Actions>{detailSuggestions.filter(value=>!themes.some(theme=>theme.name===value)).map(value=>
        <Button key={value} className="co-theme-suggestion" variant="outline" disabled={!canAdd(value)} onClick={()=>add(value)}>+ {value}</Button>)}</Actions>
      <label>自定义图片类型 <input maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label>
      <Actions><Button variant="outline" disabled={!canAdd(name.trim())}
        onClick={()=>{add(name.trim());setName('');}}>加入清单</Button>
        <Button disabled={!editable || JSON.stringify(themes)===JSON.stringify(config.requiredThemes)}
          onClick={()=>action.run(async()=>update(await commerce<Config>('/config/detail-themes','POST',{
            revision:config.revision,requiredThemes:themes,
          })))}>保存清单</Button></Actions>
    </>}
    <Alert text={action.error}/>
    {removing && <Modal title={'移除「'+removing+'」'} onClose={()=>setRemoving('')}>
      <p>保存后，新生成的图单将不再要求这类图片。已生成的图片会保留。</p>
      <Actions><Button variant="outline" onClick={()=>setRemoving('')}>取消</Button>
        <Button onClick={()=>{setThemes(themes.filter(theme=>theme.name!==removing));setRemoving('');}}>确认移除</Button></Actions>
    </Modal>}
  </section>;
}
function GroupPanel({config, update, admin}: PanelProps) {
  const { shopName } = useCommerceRole();
  const [selected, setSelected] = useState(() =>
    typeof window === 'undefined'
      ? 'default'
      : new URLSearchParams(window.location.search).get('group') || 'default',
  );
  const group = config.groups.find((v) => v.id === selected) || config.groups[0],
    groupId = group.id;
  const links = useLoad(useCallback(() => commerce<LinkRow[]>('/links'), []));
  // Live items listed by hand are grouped here too; the first read places new items by category.
  const items = useLoad(useCallback(() => commerce<LiveItem[]>('/groups/items'), []));
  useEffect(() => {
    if (items.data?.some((item) => !config.groups.some((g) => g.id === item.groupId)))
      void commerce<Config>('/config').then(update).catch(() => undefined);
  }, [items.data, config.groups, update]);
  const [dialog, setDialog] = useState(''),
    [newName, setNewName] = useState(''),
    [chosen, setChosen] = useState<string[]>([]),
    [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const action = useAction();
  const rows = (links.data || []).filter((l) => l.groupId === groupId),
    others = (links.data || []).filter(
      (l) =>
        l.groupId !== groupId &&
        ['todo', 'ready', 'live'].includes(l.status) &&
        l.name.toLowerCase().includes(search.toLowerCase()),
    );
  const shelf = (items.data || []).filter((item) => !item.linkId),
    shelfRows = shelf.filter((item) => item.groupId === groupId),
    shelfOthers = shelf.filter((item) => item.groupId !== groupId && item.title.toLowerCase().includes(search.toLowerCase()));
  const groupLabel = (id: string) => config.groups.find((g) => g.id === id)?.name || '组别';
  const moveItems = async (itemIds: number[], groupId: string) => {
    items.setData(await commerce<LiveItem[]>('/groups/items/move', 'POST', { itemIds, groupId }));
    setNote('已移入「' + groupLabel(groupId) + '」');
    setDialog('');
    links.refresh();
  };
  const moveLinks = async (ids: string[], groupId: string) => {
    await commerce('/batch/move', 'POST', {ids, groupId});
    setNote('已移入「' + groupLabel(groupId) + '」');
    setDialog('');
    links.refresh();
  };
  return (
    <div
      data-testid={
        links.data && !links.loading
          ? 'config-panel-groups'
          : undefined
      }
      className="co-group-view"
    >
      <section className="co-card card co-groups">
        <div className="co-head">
          <h2>商品组别</h2>
          {admin && (
            <Button
              variant="outline"
              onClick={() => {
                setNewName('');
                setDialog('newGroup');
              }}
            >
              新建组别
            </Button>
          )}
        </div>
        {config.groups.map((g) => (
          <button
            key={g.id}
            className="co-group"
            aria-pressed={g.id === groupId}
            onClick={() => {
              setSelected(g.id);
              setNote('');
            }}
          >
            <strong>{g.name}</strong>
            <small>
              {(links.data || []).filter((l) => l.groupId === g.id).length} 条链接
              {shelf.some((item) => item.groupId === g.id) && ' · ' + shelf.filter((item) => item.groupId === g.id).length + ' 个在售商品'}
            </small>
          </button>
        ))}
      </section>
      <div className="co-stack">
        <Alert
          text={links.error || items.error || action.error}
          retry={links.error ? links.refresh : items.error ? items.refresh : undefined}
        />
        {note && (
          <p className="co-impact" role="status">
            {note}
          </p>
        )}
        <section className="co-card card">
          <div className="co-head">
            <h2>{group.name}</h2>
            {admin && groupId !== 'default' && (
              <Button
                variant="outline"
                onClick={() => {
                  setNewName(group.name);
                  setDialog('rename');
                }}
              >
                改组名
              </Button>
            )}
            {admin && groupId!=='default' && <Button variant="outline"
              disabled={links.loading || items.loading || !!links.error || !!items.error}
              onClick={()=>setDialog('delete')}>删除组别</Button>}
          </div>
          <div className="co-head">
            <h3>组里的链接 · {rows.length} 条</h3>
            {admin && (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog('pick');
                  setChosen([]);
                  setSearch('');
                }}
              >
                添加链接
              </Button>
            )}
          </div>
          {links.loading ? (
            <p role="status">正在读取链接…</p>
          ) : !rows.length ? (
            <p className="co-empty">组里还没有链接</p>
          ) : (
            rows.map((l) => (
              <div className="co-linkrow" key={l.id}>
                {l.summary.thumbnail && <img src={assetUrl(l.summary.thumbnail)} alt="" />}
                <div>
                  <strong>{l.name}</strong>
                  <small>
                    {l.summary.count} 个规格 · {range(l.summary.promo)}
                  </small>
                </div>
                <span>{l.statusName}</span>
                {admin && groupId !== 'default' && (
                  <button
                    disabled={action.busy || ['running', 'failed'].includes(l.status)}
                    onClick={() => action.run(() => moveLinks([l.id], 'default'))}
                  >
                    移出
                  </button>
                )}
              </div>
            ))
          )}
        </section>
        <section className="co-card card" aria-label="店里在售的商品">
          <div className="co-head">
            <h3>店里在售的商品 · {shelfRows.length} 个</h3>
            {admin && (
              <Button
                variant="outline"
                disabled={!shelf.length}
                onClick={() => {
                  setDialog('pickItems');
                  setChosen([]);
                  setSearch('');
                }}
              >
                添加在售商品
              </Button>
            )}
          </div>
          <small className="co-muted">以前手工上架的商品，第一次出现时系统按品类先分好组，你可以再调整。</small>
          {items.loading && !items.data ? (
            <p role="status">正在读取在售商品…</p>
          ) : !shelfRows.length ? (
            <p className="co-empty">组里没有在售商品</p>
          ) : (
            shelfRows.map((item) => (
              <div className="co-linkrow" key={item.itemId}>
                <ProductCell image={item.image} title={listingName(item.title, shopName)} meta={'商品编号 ' + item.itemId} />
                <span>在售</span>
                {admin && groupId !== 'default' && (
                  <button disabled={action.busy} onClick={() => action.run(() => moveItems([item.itemId], 'default'))}>
                    移出
                  </button>
                )}
              </div>
            ))
          )}
        </section>
      </div>
      {(dialog === 'newGroup' || dialog === 'rename') && (
        <Modal
          title={dialog === 'rename' ? '改组名' : '新建组别'}
          onClose={() => setDialog('')}
          busy={action.busy}
        >
          <label>
            组别名称
            <input autoFocus value={newName} maxLength={100} onChange={(e) => setNewName(e.target.value)} />
          </label>
          <Alert text={action.error} />
          <Actions>
            <Button variant="outline" disabled={action.busy} onClick={() => setDialog('')}>
              取消
            </Button>
            <Button
              disabled={!newName.trim() || action.busy}
              onClick={() =>
                action.run(async () => {
                  const next = await commerce<Config>('/config/group', 'POST', {
                    revision: config.revision,
                    ...(dialog === 'rename' ? { id: groupId } : {}),
                    name: newName.trim(),
                  });
                  update(next);
                  setSelected(next.groups.find((g) => g.name === newName.trim())!.id);
                  setDialog('');
                })
              }
            >
              {dialog === 'rename' ? '确认修改' : '创建组别'}
            </Button>
          </Actions>
        </Modal>
      )}
      {dialog==='delete' && <Modal title={'删除「'+group.name+'」'} onClose={()=>setDialog('')} busy={action.busy}>
        <p>{rows.length} 条链接和 {shelfRows.length} 个单独分组的在售商品将移到默认组。</p>
        <Alert text={action.error}/>
        <Actions><Button variant="outline" disabled={action.busy} onClick={()=>setDialog('')}>取消</Button>
          <Button disabled={action.busy} onClick={()=>action.run(async()=>{
            update(await commerce<Config>('/config/group','POST',{id:groupId,action:'delete',revision:config.revision,links:rows.length}));
            setSelected('default');
            setDialog('');
            links.refresh();
            items.refresh();
            setNote('组别已删除，商品已移到默认组');
          })}>确认删除</Button></Actions>
      </Modal>}
      {dialog === 'pickItems' && (
        <Drawer size="md" title={'添加在售商品到「' + group.name + '」'} onClose={() => setDialog('')} busy={action.busy} footer={<Actions>
            <Button disabled={!chosen.length || action.busy}
              onClick={() => action.run(() => moveItems(chosen.map(Number), groupId))}>
              添加到组别
            </Button>
          </Actions>}>
          <input type="search" aria-label="搜索在售商品" value={search}
            onChange={(e) => setSearch(e.target.value)} placeholder="搜商品标题" />
          <div className="co-picklist">
            {shelfOthers.map((item) => (
              <label key={item.itemId}>
                <input
                  type="checkbox"
                  checked={chosen.includes(String(item.itemId))}
                  onChange={(e) =>
                    setChosen(e.target.checked ? [...chosen, String(item.itemId)] : chosen.filter((id) => id !== String(item.itemId)))
                  }
                />
                <ProductCell image={item.image} title={listingName(item.title, shopName)} meta={groupLabel(item.groupId)} />
              </label>
            ))}
            {!shelfOthers.length && <p>没有可移入的在售商品</p>}
          </div>
          <Alert text={action.error} />

        </Drawer>
      )}
      {dialog === 'pick' && (
        <Drawer size="md" title={'添加链接到「' + group.name + '」'} onClose={() => setDialog('')} busy={action.busy} footer={<Actions>
            <Button
              disabled={!chosen.length || action.busy}
              onClick={() => action.run(() => moveLinks(chosen, groupId))}
            >
              添加到组别
            </Button>
          </Actions>}>
          <input
            type="search"
            aria-label="搜索链接"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜链接名"
          />
          <div className="co-picklist">
            {others.map((l) => (
              <label key={l.id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(l.id)}
                  onChange={(e) =>
                    setChosen(e.target.checked ? [...chosen, l.id] : chosen.filter((id) => id !== l.id))
                  }
                />
                {l.name}
                <small>{groupLabel(l.groupId)}</small>
              </label>
            ))}
            {!others.length && <p>没有可移入的链接</p>}
          </div>
          <Alert text={action.error} />

        </Drawer>
      )}
    </div>
  );
}
const skuPartOptions: [NonNullable<SkuNamingConfig['parts']>[number], string][] = [
  ['model', '型号'], ['code', '编码'], ['version', '版本'], ['network', '网络'],
  ['color', '颜色'], ['accessory', '配件'], ['capacity', '容量'],
];
const defaultSkuParts: NonNullable<SkuNamingConfig['parts']> = ['model', 'version', 'network', 'accessory', 'capacity'];

function ShopScopePanel({ config, update, admin }: { config: Config; update: (config: Config) => void; admin: boolean }) {
  const { shopName, shopInventory } = useCommerceRole();
  const [prefix, setPrefix] = useState(config.customTitlePrefix ?? '');
  const [selectedLines, setSelectedLines] = useState<string[]>(config.businessLines ?? []);
  const [customLine, setCustomLine] = useState('');
  const [skuMode, setSkuMode] = useState<SkuNamingConfig['mode']>(config.skuConfig?.mode ?? 'generic');
  const [skuSep, setSkuSep] = useState<'-' | '+' | '_'>(config.skuConfig?.separator ?? '-');
  const [skuParts, setSkuParts] = useState<NonNullable<SkuNamingConfig['parts']>>(
    config.skuConfig?.parts?.length ? config.skuConfig.parts : defaultSkuParts,
  );
  const [autoSync, setAutoSync] = useState(Boolean(config.autoSyncCatalogDrafts));
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const shopStyle = shopInventory?.skuStyle;
  const knownLines = [...new Set([...(config.availableBusinessLines?.length ? config.availableBusinessLines : ['3C安防', '收纳家居']), ...selectedLines])];
  const toggleLine = (line: string, checked: boolean) => {
    setSaved(false);
    setSelectedLines((prev) => checked ? [...new Set([...prev, line])] : prev.filter((item) => item !== line));
  };
  const addCustomLine = () => {
    const next = customLine.trim();
    if (!next) return;
    setSaved(false);
    setSelectedLines((prev) => [...new Set([...prev, next])]);
    setCustomLine('');
  };
  return <section className="co-card card co-rule">
    <h2>经营品类、标题前缀与默认货号规则</h2>
    <p className="co-muted">当前生效标题前缀：{config.titlePrefix || '未设置'} · 店铺级规则会直接作为商品库默认筛选和新建链接的默认值。</p>
    <form className="co-form" onSubmit={e => {
    e.preventDefault();
    setSaved(false);
    void action.run(async () => {
      const skuConfig: SkuNamingConfig = skuMode === 'custom'
        ? { mode: 'custom', separator: skuSep, parts: skuParts }
        : { mode: skuMode };
      const pendingCustom = customLine.trim();
      const nextLines = pendingCustom ? [...new Set([...selectedLines, pendingCustom])] : selectedLines;
      const nextConfig = await commerce<Config>('/config/shop-scope', 'PATCH', {
        revision: config.revision,
        customTitlePrefix: prefix,
        businessLines: nextLines,
        skuConfig,
        autoSyncCatalogDrafts: autoSync,
      });
      setSelectedLines(nextConfig.businessLines ?? []);
      setCustomLine('');
      update(nextConfig);
      window.dispatchEvent(new CustomEvent('commerce-scope-updated', { detail: nextConfig }));
      setSaved(true);
    });
  }}>
    <label>标题前缀<input value={prefix} onChange={e => setPrefix(e.target.value)} maxLength={40} placeholder="留空使用店铺名称" disabled={!admin} /></label>
    <div className="co-box">
      <strong>本店经营品类</strong>
      <small className="co-muted">勾选后，切到「{shopName}」时商品库与上架选品会默认只展示对应品类；全不勾选则显示全部商品。</small>
      <div className="co-inline" style={{ flexWrap: 'wrap', gap: 12 }}>
        {knownLines.map((line) => (
          <label key={line} style={{ display: 'inline-flex', flexDirection: 'row', alignItems: 'center', gap: 6, fontSize: 13, cursor: admin ? 'pointer' : 'default' }}>
            <input
              type="checkbox"
              disabled={!admin || action.busy}
              checked={selectedLines.includes(line)}
              style={{ width: 15, height: 15, flexShrink: 0, margin: 0 }}
              onChange={(e) => toggleLine(line, e.target.checked)}
            />
            <span>{line}</span>
          </label>
        ))}
      </div>
      {admin && (
        <div className="co-inline" style={{ marginTop: 4 }}>
          <input
            value={customLine}
            maxLength={40}
            disabled={action.busy}
            placeholder="新增其他品类（可选，例如 宠物用品）"
            onChange={(e) => setCustomLine(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustomLine();
              }
            }}
            style={{ maxWidth: 260 }}
          />
          <Button type="button" variant="outline" disabled={action.busy || !customLine.trim()} onClick={addCustomLine}>
            添加品类
          </Button>
        </div>
      )}
    </div>
    <div className="co-box">
      <strong>本店默认规格货号规则</strong>
      <small className="co-muted">新建上架链接时默认按此规则生成规格货号，无需每条草稿重复选择。</small>
      <div className="co-inline">
        <select
          aria-label="店铺默认货号规则"
          disabled={!admin || action.busy}
          value={skuMode}
          onChange={e => setSkuMode(e.target.value as SkuNamingConfig['mode'])}
        >
          <option value="generic">通用格式（默认）</option>
          <option value="shop">沿用 {shopName} 已有格式{shopStyle?.hasHistory ? '' : '（同步在售后自动识别）'}</option>
          <option value="custom">自定义组合</option>
        </select>
        {skuMode === 'shop' && !!shopStyle?.examples?.length && (
          <small className="co-muted">本店示例：{shopStyle.examples.slice(0, 3).join('、')}</small>
        )}
        {skuMode === 'custom' && (
          <select aria-label="货号分隔符" disabled={!admin || action.busy} value={skuSep}
            onChange={e => setSkuSep(e.target.value as '-' | '+' | '_')}>
            <option value="-">分隔符 -</option>
            <option value="+">分隔符 +</option>
            <option value="_">分隔符 _</option>
          </select>
        )}
      </div>
      {skuMode === 'custom' && (
        <div className="co-inline">
          {skuPartOptions.map(([k, lbl]) => (
            <label key={k} style={{ display: 'inline-flex', flexDirection: 'row', alignItems: 'center', gap: 5, fontSize: 13 }}>
              <input
                type="checkbox"
                disabled={!admin || action.busy}
                checked={skuParts.includes(k)}
                style={{ width: 15, height: 15, flexShrink: 0, margin: 0 }}
                onChange={e => {
                  const next = e.target.checked ? [...skuParts, k] : skuParts.filter(x => x !== k);
                  if (next.length) setSkuParts(next);
                }}
              />
              {lbl}
            </label>
          ))}
        </div>
      )}
    </div>
    <div className="co-box">
      <strong>商品库自动匹配建草稿（零生图消耗）</strong>
      <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8, fontSize: 13, color: '#292524', cursor: 'pointer' }}>
        <input
          type="checkbox"
          disabled={!admin || action.busy}
          checked={autoSync}
          onChange={e => setAutoSync(e.target.checked)}
          style={{ width: 16, height: 16, flexShrink: 0, margin: 0 }}
        />
        <span>商品库资料齐备且本店未在售时，自动在「上架工作台」生成待上架草稿</span>
      </label>
      <small className="co-muted">
        自动同步仅使用商品库现成图、跨店已生成图和本地排版，绝不在后台调用 AI 生图；手动删除的草稿也不会反复复活。
      </small>
    </div>
    <Alert text={action.error} />
    <Actions>
      <Button type="submit" disabled={!admin || action.busy}>保存配置</Button>
      {saved && <span role="status" className="co-muted">店铺配置已保存</span>}
    </Actions>
    </form>
  </section>;
}
export function SettingsView() {
  const { admin, shopId } = useCommerceRole(),
    settings = useLoad(useCallback(() => commerce<Config>('/config'), []));
  const [tab, setTab] = useState('pricing');
  useEffect(() => {
    const v = new URLSearchParams(location.search).get('tab');
    if (v && ['pricing', 'scope', 'details', 'groups', 'opt', 'style', ...(admin?['ai']:[])].includes(v)) setTab(v);
  }, []);
  const choose = (value: string) => {
    setTab(value);
    const u = new URL(location.href);
    u.searchParams.set('tab', value);
    window.history.replaceState(null, '', u.pathname + u.search);
  };
  return (
    <div className="co-management">
      <h1>店铺配置</h1>
      <Segmented label="店铺配置" value={tab} onChange={choose}
        options={[
          { value: 'pricing', label: '定价与活动默认' },
          { value: 'scope', label: '品类与货号' },
          { value: 'style', label: '主图风格' },
          { value: 'details', label: '详情图必备' },
          { value: 'opt', label: '优化标准' },
          ...(admin ? [{ value: 'ai', label: 'AI 模型' }] : []),
          { value: 'groups', label: '旧版分组' },
        ]} />
      <Alert text={settings.error} retry={settings.refresh} />
      {settings.loading && !settings.data && (
        <p className="co-empty" role="status">
          正在读取店铺配置…
        </p>
      )}
      {settings.data && (
        <>
          {tab === 'ai' && admin ? <ModelSettings/> : tab === 'opt' ? <OptimizationStandards/> : tab === 'pricing' ? (
            <div className="co-stack">
              <PricingPanel config={settings.data} update={settings.setData} admin={admin} />
              <DefaultPromotionPanel config={settings.data} update={settings.setData} admin={admin} />
              <StandalonePricingCalculator defaultFx={settings.data.pricing.fx} defaultFloor={settings.data.pricing.floor} />
            </div>
          ) : tab === 'scope' ? (
            <ShopScopePanel key={shopId} config={settings.data} update={settings.setData} admin={admin} />
          ) : tab === 'details' ? (
            <DetailThemesPanel config={settings.data} update={settings.setData} admin={admin} refresh={settings.refresh}/>
          ) : tab === 'groups' ? (
            <GroupPanel config={settings.data} update={settings.setData} admin={admin} />
          ) : (
            <HeroStylesPanel onChange={settings.refresh} />
          )}
        </>
      )}
    </div>
  );
}
