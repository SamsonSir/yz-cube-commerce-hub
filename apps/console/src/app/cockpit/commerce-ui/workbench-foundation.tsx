'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/dialog';
import { Drawer } from '@/components/ui/drawer';
import { ProductCell } from './product-cell';
import { assetUrl, commerce } from './client';
import type { Product } from './catalog-fields';
import { catalogState, gaps } from './catalog-preparation';

export type BlueprintProductSummary = {
  id: string;
  name: string;
  family: string;
  role: '主商品' | '配件';
  category: string;
  optionName?: string;
  archived: boolean;
  missing: boolean;
  ready: boolean;
  gaps: string[];
};

export type BlueprintView = {
  id: string;
  name: string;
  description?: string;
  source: 'manual' | 'from_link' | 'from_shop_template';
  sourceShopId?: string;
  sourceShopName?: string;
  sourceItemId?: number;
  createdAt: string;
  updatedAt: string;
  isCrossFamily: boolean;
  isStandaloneAccessory: boolean;
  isMatrix: boolean;
  families: string[];
  products: BlueprintProductSummary[];
  readiness: 'ready' | 'incomplete' | 'broken';
  readinessLabel: string;
  existingDraftId: string | null;
  existingDraftName: string | null;
  shopMatch: {
    listingAction: 'create_new' | 'append_models' | 'already_listed' | 'unsynced';
    actionLabel: string;
    matchedItemId: number | null;
  } | null;
  summary: {
    thumbnail: string | null;
    specCount: number;
    inStockCount: number;
    placeholderCount: number;
    tierNames: string[];
    original: number[];
    promo: number[];
    final: number[];
    marginAfter: number[];
  };
};

export type LiveTemplateMatchedProduct = {
  id: string;
  name: string;
  family: string;
  role: '主商品' | '配件';
  category: string;
  optionName?: string;
  archived: boolean;
  ready: boolean;
  gaps: string[];
  matchedModelCount: number;
  inStockModelCount: number;
  placeholderModelCount: number;
};

export type LiveShopTemplateItem = {
  sourceShopId: string;
  sourceShopName: string;
  sourceItemId: number;
  title: string;
  category: string;
  weight: number | null;
  nonSales: boolean;
  isStandaloneAccessory: boolean;
  structure: {
    tierCount: 0 | 1 | 2;
    tier1Options: string[];
    tier2Options: string[];
    totalModels: number;
    inStockModels: number;
    placeholderModels: number;
    hasCards: boolean;
    hasAccessories: boolean;
  };
  catalogReadiness: 'ready' | 'partial' | 'missing_catalog';
  catalogReadinessLabel: string;
  matchedProducts: LiveTemplateMatchedProduct[];
  unmatchedInStockModels: string[];
  unmatchedPlaceholderModels: string[];
  targetStatus: 'already_listed' | 'in_draft' | 'missing_in_target';
  targetStatusLabel: string;
  targetItemId: number | null;
  targetItemTitle: string | null;
  draftId: string | null;
  draftName: string | null;
  canReuse: boolean;
  reusableMains: string[];
  suggestedName: string;
};

export type ShopTemplatesReport = {
  targetShopId: string;
  targetShopName: string;
  sourceShopId: string | null;
  sourceShopName: string | null;
  availableSourceShops: { id: string; name: string; itemCount: number; syncedAt: string }[];
  summary: {
    totalSalesItems: number;
    nonSalesCount: number;
    alreadyInTargetCount: number;
    inDraftCount: number;
    missingInTargetCount: number;
    readyToReuseCount: number;
    partialCount: number;
    missingCatalogCount: number;
  };
  items: LiveShopTemplateItem[];
  catalogGaps: {
    sourceItemId: number;
    title: string;
    missingLabels: string[];
    kind: 'missing_catalog' | 'incomplete_catalog';
  }[];
};

function range(values: number[], percent = false) {
  if (!values?.length) return '—';
  const format = (n: number) => (percent ? n.toFixed(1) + '%' : '₱' + n.toLocaleString('en-PH'));
  return [...new Set(values)].map(format).join('–');
}

function BlueprintCreateDrawer({
  shopId,
  onClose,
  onCreated,
}: {
  shopId?: string;
  onClose: () => void;
  onCreated: (bp: BlueprintView) => void;
}) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [roleTab, setRoleTab] = useState<'主商品' | '配件'>('主商品');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [autoAssemble, setAutoAssemble] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void commerce<Product[]>('/products')
      .then((list) => {
        if (!active) return;
        setProducts(list.filter((p) => !p.archived));
        setLoading(false);
      })
      .catch((e) => {
        if (!active) return;
        setError(e instanceof Error ? e.message : '读取商品库失败');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const visible = useMemo(() => {
    if (!products) return [];
    const q = query.trim().toLowerCase();
    return products
      .filter((p) => p.type === roleTab && (!category || p.category === category))
      .filter(
        (p) =>
          !q ||
          [p.name, p.family, p.code, p.optionName, p.category].some((v) =>
            String(v || '').toLowerCase().includes(q),
          ),
      )
      .sort((a, b) => Number(catalogState(b) === '可上架') - Number(catalogState(a) === '可上架'));
  }, [products, roleTab, category, query]);

  const categories = useMemo(
    () => [...new Set((products || []).filter((p) => p.type === roleTab).map((p) => p.category).filter(Boolean))],
    [products, roleTab],
  );

  const chosenProducts = useMemo(
    () => selected.map((id) => products?.find((p) => p.id === id)).filter((p): p is Product => !!p),
    [selected, products],
  );

  const distinctFamilies = useMemo(
    () => [...new Set(chosenProducts.map((p) => (p.family || p.name).trim()).filter(Boolean))],
    [chosenProducts],
  );

  async function submit() {
    if (!selected.length) return;
    setSaving(true);
    setError('');
    try {
      const bp = await commerce<BlueprintView>('/links/blueprints', 'PATCH', {
        mains: selected,
        name: name.trim() || undefined,
        description: description.trim() || undefined,
        autoAssemble,
        targetShopId: shopId,
      });
      onCreated(bp);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存组合蓝图失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      size="lg"
      busy={saving}
      title="新建跨系列组合蓝图"
      onClose={onClose}
      footer={
        <div className="ed-controls ed-justify">
          <span>
            已选 {selected.length} 款
            {distinctFamilies.length >= 2 ? ` · 跨 ${distinctFamilies.length} 个系列` : ''}
            {roleTab === '配件' ? ' · 配件单卖蓝图' : ''}
          </span>
          <div className="ed-controls">
            <Button variant="outline" disabled={saving} onClick={onClose}>
              取消
            </Button>
            <Button disabled={saving || !selected.length} onClick={() => void submit()}>
              {saving ? '正在保存…' : '保存为可复用蓝图'}
            </Button>
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p className="cw-sub" style={{ margin: 0 }}>
          组合蓝图不受本地文件夹系列限制，可跨任意系列混选（如太阳能单/双/三镜、HY300+HY320mini、Q7+Q9），或选内存卡等配件单独上架。保存后可在任意店铺一键复用。
        </p>
        {error && (
          <p className="message error" role="alert">
            {error}
          </p>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
            蓝图名称（留空则自动按所选款式命名）
            <input
              type="text"
              placeholder="例如：太阳能单/双/三摄组合 或 内存卡单卖"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
            备注说明（可选）
            <input
              type="text"
              placeholder="例如：复刻成熟店爆款 30 规格结构"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', gap: 6 }}>
            <Button
              variant={roleTab === '主商品' ? 'default' : 'outline'}
              disabled={saving}
              onClick={() => {
                if (roleTab !== '主商品') {
                  setRoleTab('主商品');
                  setSelected([]);
                  setCategory('');
                }
              }}
            >
              主商品（可跨系列）
            </Button>
            <Button
              variant={roleTab === '配件' ? 'default' : 'outline'}
              disabled={saving}
              onClick={() => {
                if (roleTab !== '配件') {
                  setRoleTab('配件');
                  setSelected([]);
                  setCategory('');
                }
              }}
            >
              单卖配件
            </Button>
          </div>
          <select aria-label="品类筛选" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">全部品类</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            type="search"
            placeholder="搜商品名 / 系列 / 货号"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={autoAssemble}
              onChange={(e) => setAutoAssemble(e.target.checked)}
            />
            自动组装配件、内存卡与双层矩阵
          </label>
        </div>

        {loading ? (
          <p role="status">正在读取商品库…</p>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
              gap: 8,
              maxHeight: 380,
              overflowY: 'auto',
              padding: 2,
            }}
          >
            {visible.map((p) => {
              const checked = selected.includes(p.id);
              const st = catalogState(p);
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={checked}
                  onClick={() =>
                    setSelected((prev) =>
                      checked ? prev.filter((id) => id !== p.id) : [...prev, p.id],
                    )
                  }
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    textAlign: 'left',
                    padding: 8,
                    borderRadius: 8,
                    border: checked ? '2px solid var(--accent, #2563eb)' : '1px solid var(--border, #e5e7eb)',
                    background: checked ? 'rgba(37, 99, 235, 0.06)' : 'transparent',
                    cursor: 'pointer',
                  }}
                >
                  {p.thumbnail?.hash ? (
                    <img
                      src={assetUrl(p.thumbnail.hash)}
                      alt=""
                      style={{ width: 42, height: 42, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }}
                    />
                  ) : (
                    <span
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 6,
                        background: '#f3f4f6',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 11,
                        color: '#6b7280',
                        flexShrink: 0,
                      }}
                    >
                      缺图
                    </span>
                  )}
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                    <strong style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {p.name}
                    </strong>
                    <small style={{ fontSize: 11, color: '#6b7280' }}>
                      {p.family ? `系列：${p.family}` : p.category || p.type}
                      {p.cost != null ? ` · ¥${p.cost}` : ' · 缺成本'}
                    </small>
                    <small style={{ fontSize: 11, color: st === '可上架' ? '#15803d' : '#b45309' }}>
                      {st === '缺少资料' ? gaps(p).slice(0, 2).join('、') : st}
                    </small>
                  </span>
                </button>
              );
            })}
            {!visible.length && <p className="cw-sub">没有符合条件的商品</p>}
          </div>
        )}
      </div>
    </Drawer>
  );
}

export function BlueprintsPanel({
  blueprints,
  shopId,
  shopName,
  canOperate,
  busy,
  search,
  onPrepare,
  onDelete,
  onCreated,
}: {
  blueprints: BlueprintView[];
  shopId?: string;
  shopName: string;
  canOperate: boolean;
  busy: boolean;
  search: string;
  onPrepare: (bp: BlueprintView) => Promise<void>;
  onDelete: (bp: BlueprintView) => Promise<void>;
  onCreated: (bp: BlueprintView) => Promise<void>;
}) {
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<BlueprintView | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return blueprints;
    return blueprints.filter((bp) =>
      [bp.name, bp.description || '', ...bp.families, ...bp.products.map((p) => p.name)]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [blueprints, search]);

  const draftHref = (id: string) =>
    '/cockpit/publish/' + encodeURIComponent(id) + '?step=1' + (shopId ? '&shop=' + encodeURIComponent(shopId) : '');

  return (
    <>
      <div className="cw-bulk" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <span>
          <strong>跨系列组合蓝图（{blueprints.length} 个）</strong> · 所有店铺共享，同一个原子商品可自由复用到多条不同链接
        </span>
        {canOperate && (
          <Button disabled={busy} onClick={() => setCreating(true)}>
            + 新建跨系列组合蓝图
          </Button>
        )}
      </div>
      <div className="card cw-table">
        <table>
          <thead>
            <tr>
              <th>组合蓝图</th>
              <th style={{ width: '24%' }}>包含原子商品与资料检查</th>
              <th style={{ width: '11%' }}>规格结构</th>
              <th style={{ width: '13%' }}>原价 / 预估到手</th>
              <th style={{ width: '14%' }}>{shopName} 状态</th>
              <th style={{ width: canOperate ? 200 : 90 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((bp) => (
              <tr key={bp.id} data-testid={'blueprint-row-' + bp.id}>
                <td>
                  <ProductCell
                    image={bp.summary.thumbnail ?? undefined}
                    title={bp.name}
                    meta={
                      bp.description ||
                      (bp.source === 'from_shop_template' && bp.sourceShopName
                        ? `复用自 ${bp.sourceShopName}${bp.sourceItemId ? ' #' + bp.sourceItemId : ''}`
                        : bp.source === 'from_link' && bp.sourceShopName
                          ? `沉淀自 ${bp.sourceShopName} 草稿`
                          : '自定义组合蓝图')
                    }
                  />
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    {bp.isCrossFamily && <span className="badge good">跨 {bp.families.length} 个系列</span>}
                    {bp.isStandaloneAccessory && <span className="badge">配件单卖</span>}
                    {bp.isMatrix && <span className="badge">双层矩阵</span>}
                  </div>
                </td>
                <td>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                    {bp.products.map((p) => (
                      <div key={p.id}>
                        <span>{p.name}</span>
                        {p.gaps.length > 0 && (
                          <span className="cw-loss" style={{ marginLeft: 6 }}>
                            （{p.gaps.join('、')}）
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </td>
                <td>
                  <b>{bp.summary.specCount} 个</b>
                  <span className="cw-sub">
                    {bp.summary.placeholderCount > 0
                      ? `${bp.summary.inStockCount} 在售 + ${bp.summary.placeholderCount} 占位`
                      : bp.summary.tierNames.join(' × ') || '单层'}
                  </span>
                </td>
                <td>
                  <b>{range(bp.summary.original)}</b>
                  <span className="cw-sub">到手 {range(bp.summary.final)}</span>
                </td>
                <td>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                    <span
                      className={
                        'badge ' +
                        (bp.readiness === 'ready' ? 'good' : bp.readiness === 'incomplete' ? 'warn' : 'cw-bad')
                      }
                    >
                      {bp.readinessLabel}
                    </span>
                    {bp.existingDraftId && (
                      <Link href={draftHref(bp.existingDraftId)} className="cw-sub" style={{ textDecoration: 'underline' }}>
                        本店已有草稿：{bp.existingDraftName}
                      </Link>
                    )}
                    {bp.shopMatch && bp.shopMatch.listingAction !== 'unsynced' && (
                      <span
                        className={
                          'badge ' +
                          (bp.shopMatch.listingAction === 'already_listed'
                            ? 'cw-bad'
                            : bp.shopMatch.listingAction === 'append_models'
                              ? 'warn'
                              : 'good')
                        }
                      >
                        {bp.shopMatch.actionLabel}
                        {bp.shopMatch.matchedItemId ? ` #${bp.shopMatch.matchedItemId}` : ''}
                      </span>
                    )}
                  </div>
                </td>
                <td>
                  <div className="cw-actions">
                    {canOperate ? (
                      <>
                        <Button
                          disabled={busy || bp.readiness === 'broken'}
                          onClick={() => void onPrepare(bp)}
                        >
                          套用到本店
                        </Button>
                        <Button variant="outline" className="cw-remove" disabled={busy} onClick={() => setDeleting(bp)}>
                          删除
                        </Button>
                      </>
                    ) : (
                      <span className="cw-sub">仅查看</span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {!filtered.length && (
              <tr>
                <td className="empty" colSpan={6}>
                  还没有保存组合蓝图。点击上方「+ 新建跨系列组合蓝图」，或在任意草稿顶部点「存为蓝图」即可沉淀复用。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {creating && (
        <BlueprintCreateDrawer
          shopId={shopId}
          onClose={() => setCreating(false)}
          onCreated={(bp) => {
            setCreating(false);
            void onCreated(bp);
          }}
        />
      )}
      {deleting && (
        <Dialog title="删除组合蓝图" onClose={() => { if (!busy) setDeleting(null); }}>
          <p>删除组合蓝图「{deleting.name}」？已创建的店铺草稿和商品库商品不会受影响。</p>
          <div className="cw-actions">
            <Button variant="outline" disabled={busy} onClick={() => setDeleting(null)}>
              取消
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                const target = deleting;
                setDeleting(null);
                void onDelete(target);
              }}
            >
              确认删除
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function ShopTemplatesPanel({
  report,
  shopId,
  canOperate,
  busy,
  search,
  onSwitchSource,
  onReuse,
}: {
  report: ShopTemplatesReport;
  shopId?: string;
  canOperate: boolean;
  busy: boolean;
  search: string;
  onSwitchSource: (sourceShopId: string) => void;
  onReuse: (item: LiveShopTemplateItem, saveAsBlueprint: boolean) => Promise<void>;
}) {
  const [filter, setFilter] = useState<'missing_in_target' | 'ready' | 'partial' | 'missing_catalog' | 'all'>(
    'missing_in_target',
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return report.items.filter((item) => {
      if (filter === 'missing_in_target' && item.targetStatus === 'already_listed') return false;
      if (filter === 'ready' && item.catalogReadiness !== 'ready') return false;
      if (filter === 'partial' && item.catalogReadiness !== 'partial') return false;
      if (filter === 'missing_catalog' && item.catalogReadiness !== 'missing_catalog') return false;
      if (!q) return true;
      return [
        item.title,
        String(item.sourceItemId),
        item.suggestedName,
        ...item.matchedProducts.map((p) => p.name),
        ...item.unmatchedInStockModels,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [report.items, filter, search]);

  const s = report.summary;
  const draftHref = (id: string) =>
    '/cockpit/publish/' + encodeURIComponent(id) + '?step=1' + (shopId ? '&shop=' + encodeURIComponent(shopId) : '');
  const productsHref = '/cockpit/products' + (shopId ? '?shop=' + encodeURIComponent(shopId) : '');

  if (!report.sourceShopId) {
    return (
      <div className="card" style={{ padding: 20 }}>
        <p style={{ margin: 0 }}>
          尚未同步任何参考店铺的在售商品。请先切换至成熟店铺点击「同步店铺在售商品」，再回来一键复用和做缺款体检。
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="cw-bulk" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <span>
          <strong>参考店铺：{report.sourceShopName}</strong>（{s.totalSalesItems} 条在售
          {s.nonSalesCount > 0 ? `，已排除 ${s.nonSalesCount} 条非卖品` : ''}）· 本店已有 {s.alreadyInTargetCount} · 草稿中{' '}
          {s.inDraftCount} · <strong>本店未铺货 {s.missingInTargetCount}</strong>（可直接复用 {s.readyToReuseCount} · 待补资料{' '}
          {s.partialCount} · 商品库未建档 {s.missingCatalogCount}）
        </span>
        {report.availableSourceShops.length > 1 && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            切换参考店铺
            <select
              aria-label="选择参考店铺"
              value={report.sourceShopId}
              onChange={(e) => onSwitchSource(e.target.value)}
            >
              {report.availableSourceShops.map((sh) => (
                <option key={sh.id} value={sh.id}>
                  {sh.name}（{sh.itemCount} 条）
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        {(
          [
            ['missing_in_target', `本店未上架（${s.missingInTargetCount + s.inDraftCount}）`],
            ['ready', `可直接复用（${s.readyToReuseCount}）`],
            ['partial', `部分匹配/待补资料（${s.partialCount}）`],
            ['missing_catalog', `商品库未建档（${s.missingCatalogCount}）`],
            ['all', `全部在售（${s.totalSalesItems}）`],
          ] as const
        ).map(([k, label]) => (
          <Button
            key={k}
            variant={filter === k ? 'default' : 'outline'}
            onClick={() => setFilter(k)}
          >
            {label}
          </Button>
        ))}
      </div>

      <div className="card cw-table">
        <table>
          <thead>
            <tr>
              <th>参考店铺在售商品</th>
              <th style={{ width: '13%' }}>在售规格结构</th>
              <th style={{ width: '26%' }}>商品库匹配与缺款体检</th>
              <th style={{ width: '13%' }}>{report.targetShopName} 状态</th>
              <th style={{ width: canOperate ? 210 : 90 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((item) => (
              <tr key={item.sourceItemId} data-testid={'template-row-' + item.sourceItemId}>
                <td>
                  <div>
                    <strong style={{ fontSize: 13 }}>{item.suggestedName}</strong>
                    <div className="cw-sub" style={{ marginTop: 2 }}>
                      #{item.sourceItemId} · {item.title}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    {item.isStandaloneAccessory && <span className="badge">配件单卖</span>}
                    {item.matchedProducts.length > 1 &&
                      new Set(item.matchedProducts.map((m) => m.family || m.name)).size >= 2 && (
                        <span className="badge good">跨系列组合</span>
                      )}
                    {item.weight ? <span className="badge">{item.weight} kg</span> : null}
                  </div>
                </td>
                <td>
                  <b>
                    {item.structure.tierCount === 2 ? '双层' : item.structure.tierCount === 1 ? '单层' : '单规格'} ·{' '}
                    {item.structure.totalModels} 个
                  </b>
                  <span className="cw-sub">
                    {item.structure.placeholderModels > 0
                      ? `${item.structure.inStockModels} 在售 + ${item.structure.placeholderModels} 占位`
                      : `${item.structure.inStockModels} 在售`}
                    {item.structure.hasCards ? ' · 含内存卡' : ''}
                  </span>
                </td>
                <td>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                    <span
                      className={
                        'badge ' +
                        (item.catalogReadiness === 'ready'
                          ? 'good'
                          : item.catalogReadiness === 'partial'
                            ? 'warn'
                            : 'cw-bad')
                      }
                      style={{ alignSelf: 'flex-start' }}
                    >
                      {item.catalogReadinessLabel}
                    </span>
                    {item.matchedProducts.length > 0 && (
                      <div>
                        已匹配：
                        {item.matchedProducts.map((p, idx) => (
                          <span key={p.id}>
                            {idx > 0 ? '、' : ''}
                            {p.name}
                            {p.gaps.length > 0 && (
                              <span className="cw-loss">（{p.gaps.join('、')}）</span>
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                    {item.unmatchedInStockModels.length > 0 && (
                      <div className="cw-loss">
                        商品库缺在售款：{item.unmatchedInStockModels.slice(0, 4).join('、')}
                        {item.unmatchedInStockModels.length > 4
                          ? ` 等 ${item.unmatchedInStockModels.length} 项`
                          : ''}
                      </div>
                    )}
                    {item.unmatchedPlaceholderModels.length > 0 && (
                      <div className="cw-sub">
                        原店 0 库存占位：{item.unmatchedPlaceholderModels.slice(0, 3).join('、')}
                      </div>
                    )}
                  </div>
                </td>
                <td>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                    <span
                      className={
                        'badge ' +
                        (item.targetStatus === 'already_listed'
                          ? 'cw-bad'
                          : item.targetStatus === 'in_draft'
                            ? 'warn'
                            : 'good')
                      }
                    >
                      {item.targetStatusLabel}
                    </span>
                    {item.targetItemId && <span className="cw-sub">#{item.targetItemId}</span>}
                    {item.draftId && (
                      <Link href={draftHref(item.draftId)} className="cw-sub" style={{ textDecoration: 'underline' }}>
                        打开草稿：{item.draftName}
                      </Link>
                    )}
                  </div>
                </td>
                <td>
                  <div className="cw-actions">
                    {canOperate ? (
                      item.canReuse ? (
                        <>
                          <Button disabled={busy} onClick={() => void onReuse(item, false)}>
                            {item.catalogReadiness === 'ready' ? '一键复用建草稿' : '先建草稿'}
                          </Button>
                          <Button variant="outline" disabled={busy} onClick={() => void onReuse(item, true)}>
                            复用并存蓝图
                          </Button>
                        </>
                      ) : (
                        <Link className="btn btn-outline" href={productsHref}>
                          去商品库建档
                        </Link>
                      )
                    ) : (
                      <span className="cw-sub">仅查看</span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {!filtered.length && (
              <tr>
                <td className="empty" colSpan={5}>
                  当前筛选下没有匹配的在售模板
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
