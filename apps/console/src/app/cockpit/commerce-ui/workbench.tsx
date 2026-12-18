'use client';
import { Segmented } from '@/components/ui/segmented';
import { ProductCell, listingName } from './product-cell';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/dialog';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { commerce, useCommerceRole } from './client';
import {
  BlueprintsPanel,
  ShopTemplatesPanel,
  type BlueprintView,
  type LiveShopTemplateItem,
  type ShopTemplatesReport,
} from './workbench-foundation';
import './workbench.css';

type ViewMode = 'drafts' | 'candidates' | 'blueprints' | 'templates';
type DraftFilter = 'all' | 'pending' | 'ready' | 'active' | 'failed';
type Status = 'preparing' | 'ready' | 'todo' | 'running' | 'live' | 'failed';
type Progress = { step: number; name: string; state: string; message: string; retryLabel: string };
type CatalogCandidate = {
  key: string;
  kind?: 'main' | 'accessory';
  targetShopId: string;
  targetShopName: string;
  name: string;
  mains: string[];
  versions: string[];
  partialDraftCovered: boolean;
  groupId: string;
  category: string;
  hasLoss: boolean;
  shopMatch: NonNullable<Summary['shopMatch']>;
  summary: Summary['summary'];
};
type Summary = {
  id: string;
  targetShopId?: string;
  targetShopName?: string;
  name: string;
  groupId: string;
  status: Status;
  preparation?: { state: string; refresh: boolean; error?: string } | null;
  revision: number;
  statusName: string;
  voucherReadError?: string;
  shopMatch?: {
    shopId: string;
    shopName: string;
    syncedAt: string | null;
    listingAction: 'create_new' | 'append_models' | 'already_listed' | 'unsynced';
    actionLabel: string;
    matchedItemId: number | null;
    onSaleModelCount: number;
    newModelCount: number;
  };
  summary: {
    atOriginal?: boolean;
    thumbnail: string | null;
    title: string;
    count: number;
    promo: number[];
    original: number[];
    final: number[];
    marginAfter: number[];
    weight?: number | null;
    weightEstimated?: boolean;
    weightLabel?: string;
  };
  progress: Progress[] | null;
  readOnly?: boolean;
  firstIssue: { step: string; message: string } | null;
  reminders?: { key: string; message: string }[];
  warnings: { code: string; message: string; keys: string[] }[];
};
type Settings = {
  revision?: number;
  businessLines?: string[];
  autoSyncCatalogDrafts?: boolean;
  dismissedAutoCount?: number;
  voucherReadError?: string;
  groups: { id: string; name: string }[];
  discounts: { id: number; name: string }[];
  coupons: { id: number; name: string }[];
};

const stepToFour = (step?: string): number => {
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

function range(values: number[], percent = false) {
  if (!values?.length) return '—';
  const format = (n: number) => (percent ? n.toFixed(1) + '%' : '₱' + n.toLocaleString('en-PH'));
  return [...new Set(values)].map(format).join('–');
}

function StatusCell({ row }: { row: Summary }) {
  if (row.status === 'failed' || row.status === 'running')
    return (
      <div className="cw-progress">
        {row.progress?.map((p) => (
          <span key={p.step} className={'cw-chip ' + p.state}>
            {['①', '②', '③', '④', '⑤'][p.step - 1]}
            {p.name}
            {p.state === 'done'
              ? ' ✓'
              : p.state === 'failed'
                ? '失败'
                : ['queued', 'running', 'waiting'].includes(p.state)
                  ? '…'
                  : ''}
          </span>
        ))}
        {row.progress?.some((p) => p.state === 'failed') && (
          <strong>{row.progress.find((p) => p.state === 'failed')?.message}</strong>
        )}
      </div>
    );
  if (row.status === 'ready' && row.summary.marginAfter[0] < 0)
    return <span className="badge cw-bad">券后亏本 · 请核价</span>;
  if (row.preparation)
    return (
      <span className="badge warn">
        {row.preparation.state === 'pending' ? 'AI 正在准备图文' : '图文准备失败 · 可重试'}
      </span>
    );
  if (row.status === 'todo')
    return <span className="badge cw-bad">{row.firstIssue?.message || '待补资料'}</span>;
  return (
    <span className="badge good">
      {row.status === 'live'
        ? row.progress?.[1]?.name === '不参加活动'
          ? '已推送 · 未挂活动'
          : '在售 · 活动已生效'
        : '可上架'}
    </span>
  );
}

export function PublishView() {
  const router = useRouter(),
    { canOperate, admin, simulated, liveWrite, shopName, shopId, shopInventory } = useCommerceRole();
  const locked = !simulated && !liveWrite;
  const [confirm, setConfirm] = useState<{ batch: boolean; links: Summary[] } | null>(null);
  const [removing, setRemoving] = useState<Summary | null>(null);
  const [data, setData] = useState<{
    rows: Summary[];
    candidates: CatalogCandidate[];
    config: Settings;
  }>();
  const [blueprints, setBlueprints] = useState<BlueprintView[] | null>(null);
  const [templates, setTemplates] = useState<ShopTemplatesReport | null>(null);
  const [sourceShopId, setSourceShopId] = useState('');
  const [view, setView] = useState<ViewMode>('drafts');
  const [draftFilter, setDraftFilter] = useState<DraftFilter>('all');
  const [search, setSearch] = useState('');
  const [showListedCandidates, setShowListedCandidates] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedCandidates, setSelectedCandidates] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const generation = useRef(0);
  const foundationGen = useRef(0);
  const sourceShopRef = useRef(sourceShopId);
  sourceShopRef.current = sourceShopId;

  const refreshFoundation = useCallback(async (overrideSource?: string) => {
    const serial = ++foundationGen.current;
    const src = overrideSource !== undefined ? overrideSource : sourceShopRef.current;
    const [nextBlueprints, nextTemplates] = await Promise.all([
      commerce<BlueprintView[]>('/links/blueprints'),
      commerce<ShopTemplatesReport>(
        '/links/templates' + (src ? '?sourceShopId=' + encodeURIComponent(src) : ''),
      ),
    ]);
    if (serial === foundationGen.current) {
      setBlueprints(nextBlueprints);
      setTemplates(nextTemplates);
    }
  }, []);

  const refreshTemplatesOnly = useCallback(async (nextSource: string) => {
    const serial = ++foundationGen.current;
    const nextTemplates = await commerce<ShopTemplatesReport>(
      '/links/templates' + (nextSource ? '?sourceShopId=' + encodeURIComponent(nextSource) : ''),
    );
    if (serial === foundationGen.current) setTemplates(nextTemplates);
  }, []);

  const [allBusinessLines, setAllBusinessLines] = useState(false);
  const refreshCore = useCallback(async () => {
    const serial = ++generation.current;
    const [rows, candidates, config] = await Promise.all([
      commerce<Summary[]>('/links'),
      commerce<CatalogCandidate[]>('/links/candidates' + (allBusinessLines ? '?allBusinessLines=true' : '')),
      commerce<Settings>('/config'),
    ]);
    if (serial === generation.current) {
      setData({ rows, candidates, config });
      setError('');
    }
  }, [allBusinessLines]);

  const refresh = useCallback(
    async (overrideSource?: string) => {
      await refreshCore();
      void refreshFoundation(overrideSource).catch(() => {});
    },
    [refreshCore, refreshFoundation],
  );

  useEffect(() => {
    const onSynced = () => void refresh();
    window.addEventListener('commerce-shop-synced', onSynced);
    return () => window.removeEventListener('commerce-shop-synced', onSynced);
  }, [refresh]);

  useEffect(() => {
    setSourceShopId('');
    setBlueprints(null);
    setTemplates(null);
  }, [shopId]);

  useEffect(() => {
    void refreshCore()
      .then(() => refreshFoundation(''))
      .catch((e) => setError(errorMessage(e)));
    return () => {
      generation.current++;
      foundationGen.current++;
    };
  }, [refreshCore, refreshFoundation, shopId]);

  const [batch, setBatch] = useState<string[]>([]);
  useEffect(() => {
    const key = new URLSearchParams(location.search).get('batch');
    if (!key) return;
    try {
      const ids = JSON.parse(sessionStorage.getItem('drafts/' + key) || '[]');
      if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) setBatch(ids);
    } catch {
      setBatch([]);
    }
  }, []);

  const running = data?.rows.some((r) => r.status === 'running' || r.preparation?.state === 'pending');
  useEffect(() => {
    if (!running || busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const serial = generation.current;
        const rows = await commerce<Summary[]>('/links');
        if (active && serial === generation.current) setData((prev) => (prev ? { ...prev, rows } : prev));
      } catch (e) {
        if (active) setError(errorMessage(e));
      } finally {
        if (active) timer = setTimeout(poll, 2500);
      }
    };
    timer = setTimeout(poll, 2000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [running, busy]);

  async function act(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      if ((e as { status?: number }).status === 409) {
        try {
          await refresh();
        } catch {
          /* keep conflict visible */
        }
      }
      setError(errorMessage(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const msg = error && (
    <p className="message error" role="alert">
      {error} <button onClick={() => void act(refresh)}>重新读取</button>
    </p>
  );
  if (!data) return <>{msg || <p role="status">正在读取上架工作台…</p>}</>;

  const { rows, candidates, config } = data;
  const voucherReadError = rows.find((row) => row.voucherReadError)?.voucherReadError || config.voucherReadError;
  const bucketOf = (r: Summary): Exclude<DraftFilter, 'all'> => {
    if (r.preparation?.state === 'failed' || r.status === 'failed') return 'failed';
    if (r.preparation?.state === 'pending' || r.status === 'todo') return 'pending';
    if (r.status === 'running' || r.status === 'live') return 'active';
    return 'ready';
  };
  const scope = batch.length ? rows.filter((r) => batch.includes(r.id)) : rows;
  const listedCandidateCount = batch.length
    ? 0
    : candidates.filter((c) => c.shopMatch.listingAction === 'already_listed').length;
  const activeCandidates = batch.length
    ? []
    : candidates.filter((c) => showListedCandidates || c.shopMatch.listingAction !== 'already_listed');
  const q = search.trim().toLocaleLowerCase();
  const candidateList = activeCandidates.filter(
    (c) => !q || [c.name, c.category, ...c.versions].join(' ').toLocaleLowerCase().includes(q),
  );
  const list = scope.filter(
    (r) =>
      (draftFilter === 'all' || bucketOf(r) === draftFilter) &&
      (!q || (r.name + ' ' + r.summary.title).toLocaleLowerCase().includes(q)),
  );
  const ids = list.map((r) => r.id).filter((id) => selected.includes(id));
  const candidateKeys = candidateList.map((c) => c.key).filter((k) => selectedCandidates.includes(k));
  const liveIds = list.filter((r) => ids.includes(r.id) && r.status === 'live').map((r) => r.id);
  const editor = (r: Summary, step: number) =>
    '/cockpit/publish/' +
    encodeURIComponent(r.id) +
    '?step=' +
    step +
    (shopId ? '&shop=' + encodeURIComponent(shopId) : '') +
    (batch.length ? '&batch=' + encodeURIComponent(new URLSearchParams(location.search).get('batch') || '') : '');
  const firstStepOf = (r: Summary) => (r.preparation ? 4 : r.status === 'ready' ? 4 : stepToFour(r.firstIssue?.step));

  async function prepareCandidates(items: CatalogCandidate[]) {
    const done: string[] = [];
    for (const c of items) {
      await commerce('/links', 'POST', {
        mains: c.mains,
        targetShopId: shopId,
        autoAssemble: true,
        requestId: crypto.randomUUID(),
      });
      done.push(c.name);
    }
    setSelectedCandidates((prev) => prev.filter((k) => !items.some((i) => i.key === k)));
    setNotice(
      done.length === 1
        ? `已开始准备「${done[0]}」，正在自动生成标题、主图与英文详情`
        : `已批量开始准备 ${done.length} 个商品系列，正在自动生成图文与类目`,
    );
    setView('drafts');
    await refresh();
  }

  async function syncFromCatalog(includeDismissed = false) {
    const res = await commerce<{
      created: number;
      skippedDismissed: number;
      skippedListed: number;
      dismissedCount: number;
    }>('/links', 'POST', { action: 'syncCatalog', includeDismissed });
    setView('drafts');
    if (res.created > 0) {
      setNotice(
        `已零生图同步新建 ${res.created} 条待上架草稿` +
          (res.skippedDismissed > 0 ? `（跳过 ${res.skippedDismissed} 条已手动删除的草稿）` : ''),
      );
    } else if (res.skippedDismissed > 0) {
      setNotice(`暂无新增未在售草稿（另有 ${res.skippedDismissed} 条曾手动删除，点「恢复已删」可重新同步）`);
    } else {
      setNotice('商品库里符合条件且本店未在售的商品均已在工作台');
    }
    await refresh();
  }

  async function toggleAutoSync(next: boolean) {
    if (!data?.config || typeof data.config.revision !== 'number') return;
    await commerce('/config/shop-scope', 'PATCH', {
      revision: data.config.revision,
      autoSyncCatalogDrafts: next,
    });
    setNotice(
      next
        ? '已开启商品库自动同步草稿（仅用现成图与本地排版，0 生图消耗）'
        : '已关闭自动同步草稿，仍可随时点「从商品库同步」手动拉取',
    );
    await refresh();
  }

  async function batchPublish(links: Summary[]) {
    const result = await commerce<{ published: string[]; skipped: { id: string; reason: string }[] }>(
      '/batch/publish',
      'POST',
      {
        ids: links.map((r) => r.id),
        targetShopId: shopId,
        confirmed: true,
        revisions: Object.fromEntries(links.map((r) => [r.id, r.revision])),
      },
    );
    setSelected(result.skipped.map((r) => r.id));
    setNotice(
      '已提交 ' +
        result.published.length +
        ' 条' +
        result.skipped.map((s) => '；' + (rows.find((r) => r.id === s.id)?.name || s.id) + '：' + s.reason).join(''),
    );
    await refresh();
  }

  async function submit(links: Summary[], isBatch: boolean) {
    if (isBatch) await batchPublish(links);
    else {
      const row = links[0];
      await commerce('/links/' + row.id + '/publish', 'POST', {
        revision: row.revision,
        targetShopId: shopId,
        confirmed: true,
      });
      await refresh();
    }
  }

  function requestPublish(links: Summary[], isBatch: boolean) {
    if (simulated) void act(() => submit(links, isBatch));
    else if (!locked) setConfirm({ links, batch: isBatch });
  }

  return (
    <section className="commerce-wb" aria-label="上架工作台">
      {batch.length > 0 && (
        <div className="cw-bulk">
          <strong>本次新建 {scope.length} 条草稿</strong>
          <button
            onClick={() => {
              setBatch([]);
              setView('drafts');
              setDraftFilter('all');
              setSelected([]);
              setSearch('');
              const url = new URL(location.href);
              url.searchParams.delete('batch');
              history.replaceState(history.state, '', url);
            }}
          >
            查看全部链接
          </button>
        </div>
      )}

      {/* 顶层导航：清晰分开「草稿与上架」和三种「新建来源」 */}
      <div className="cw-tools">
        <Segmented
          label="工作台视图"
          value={view}
          onChange={(v) => setView(v as ViewMode)}
          options={[
            { value: 'drafts', label: '草稿与上架', count: scope.length },
            { value: 'candidates', label: '从商品库挑品', count: activeCandidates.length },
            { value: 'blueprints', label: '组合蓝图', count: blueprints?.length ?? 0 },
            { value: 'templates', label: '复用成熟店', count: templates?.summary.missingInTargetCount ?? 0 },
          ]}
        />
        <div className="cw-filters">
          <input
            type="search"
            aria-label="搜链接名 / 标题"
            placeholder="搜商品名 / 标题"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {canOperate && (
            <Button
              disabled={busy}
              onClick={() =>
                router.push('/cockpit/publish/new' + (shopId ? '?shop=' + encodeURIComponent(shopId) : ''))
              }
            >
              + 自由新建链接
            </Button>
          )}
        </div>
      </div>

      {/* 次级条：状态过滤（草稿视图） + 店铺上下文 */}
      <div className="cw-subbar">
        {view === 'drafts' ? (
          <div className="cw-pills" role="group" aria-label="草稿状态筛选">
            {(
              [
                ['all', '全部', scope.length],
                ['pending', '待处理', scope.filter((r) => bucketOf(r) === 'pending').length],
                ['ready', '可上架', scope.filter((r) => bucketOf(r) === 'ready').length],
                ['active', '上架中 / 在售', scope.filter((r) => bucketOf(r) === 'active').length],
                ['failed', '出错待处理', scope.filter((r) => bucketOf(r) === 'failed').length],
              ] as [DraftFilter, string, number][]
            ).map(([k, label, count]) => (
              <button
                key={k}
                type="button"
                className="cw-pill"
                aria-pressed={draftFilter === k}
                onClick={() => setDraftFilter(k)}
              >
                {label}
                <span>{count}</span>
              </button>
            ))}
          </div>
        ) : view === 'candidates' ? (
          <div className="cw-inline-checks">
            {!!config.businessLines?.length && (
              <label>
                <input
                  type="checkbox"
                  checked={allBusinessLines}
                  onChange={(e) => setAllBusinessLines(e.target.checked)}
                />
                显示全部经营品类
              </label>
            )}
            {listedCandidateCount > 0 && (
              <label>
                <input
                  type="checkbox"
                  checked={showListedCandidates}
                  onChange={(e) => setShowListedCandidates(e.target.checked)}
                />
                显示本店已在售款式（{listedCandidateCount}）
              </label>
            )}
          </div>
        ) : (
          <span className="cw-meta-line">
            目标店铺：<strong>{shopName}</strong>（{shopId}）
          </span>
        )}
        <span className="cw-meta-line" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {canOperate && view === 'drafts' && (
            <>
              {admin && typeof config.revision === 'number' && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={Boolean(config.autoSyncCatalogDrafts)}
                    onChange={(e) => void act(() => toggleAutoSync(e.target.checked))}
                  />
                  自动建草稿
                </label>
              )}
              <button
                type="button"
                className="cw-pill"
                disabled={busy}
                title="自动匹配商品库可上架且本店未在售的商品建草稿，仅用现成图与本地排版（0 生图消耗）"
                onClick={() => void act(() => syncFromCatalog(false))}
              >
                从商品库同步（0生图）
              </button>
              {(config.dismissedAutoCount ?? 0) > 0 && (
                <button
                  type="button"
                  className="cc-link"
                  disabled={busy}
                  onClick={() => void act(() => syncFromCatalog(true))}
                >
                  恢复已删（{config.dismissedAutoCount}）
                </button>
              )}
            </>
          )}
          <span>
            {shopInventory
              ? `${shopName} 已同步 ${shopInventory.itemCount} 链接 / ${shopInventory.modelCount} 规格`
              : `${shopName} 尚未同步在售商品（可在顶栏点「同步在售」）`}
            {!simulated && ` · ${liveWrite ? '真实上架已开启' : '真实上架未开启'}`}
          </span>
        </span>
      </div>

      {msg}
      {voucherReadError && (
        <p className="message error" role="alert">
          {voucherReadError}{' '}
          <button disabled={busy} onClick={() => void act(refresh)}>
            重新读取店铺券
          </button>
        </p>
      )}
      {notice && (
        <p className="message" role="status">
          {notice}
        </p>
      )}

      {canOperate && ((view === 'drafts' && ids.length > 0) || (view === 'candidates' && candidateKeys.length > 0)) && (
        <div className="cw-bulk">
          <strong>已选 {view === 'drafts' ? ids.length : candidateKeys.length} 条</strong>
          {view === 'candidates' && candidateKeys.length > 0 && (
            <Button
              disabled={busy}
              onClick={() =>
                void act(() => prepareCandidates(candidateList.filter((c) => candidateKeys.includes(c.key))))
              }
            >
              批量开始准备（{candidateKeys.length}）
            </Button>
          )}
          {view === 'drafts' && ids.length > 0 && (
            <>
              <Button
                disabled={busy || locked || !!voucherReadError}
                onClick={() => requestPublish(list.filter((r) => ids.includes(r.id)), true)}
              >
                批量上架
              </Button>
              {liveIds.length > 0 && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => router.push('/cockpit/campaigns?links=' + encodeURIComponent(liveIds.join(',')))}
                >
                  加入活动
                </Button>
              )}
            </>
          )}
          <button
            onClick={() => {
              setSelected([]);
              setSelectedCandidates([]);
            }}
          >
            取消选择
          </button>
        </div>
      )}

      {view === 'blueprints' ? (
        blueprints ? (
          <BlueprintsPanel
            blueprints={blueprints}
            shopId={shopId}
            shopName={shopName}
            canOperate={canOperate}
            busy={busy}
            search={search}
            onPrepare={(bp) =>
              act(async () => {
                await commerce('/links', 'POST', { fromBlueprintId: bp.id, targetShopId: shopId });
                setNotice(`已按蓝图「${bp.name}」在 ${shopName} 生成草稿，正在自动准备图文`);
                setView('drafts');
                await refresh();
              })
            }
            onDelete={(bp) =>
              act(async () => {
                await commerce('/links/blueprints?id=' + encodeURIComponent(bp.id), 'DELETE');
                setNotice(`已删除组合蓝图「${bp.name}」`);
                await refreshFoundation();
              })
            }
            onCreated={(bp) =>
              act(async () => {
                setNotice(`已保存组合蓝图「${bp.name}」，可随时套用到任意店铺`);
                await refreshFoundation();
              })
            }
          />
        ) : (
          <p role="status">正在加载组合蓝图…</p>
        )
      ) : view === 'templates' ? (
        templates ? (
          <ShopTemplatesPanel
            report={templates}
            shopId={shopId}
            canOperate={canOperate}
            busy={busy}
            search={search}
            onSwitchSource={(nextSource) => {
              setSourceShopId(nextSource);
              void act(() => refreshTemplatesOnly(nextSource));
            }}
            onReuse={(item: LiveShopTemplateItem, saveAsBlueprint: boolean) =>
              act(async () => {
                await commerce('/links', 'POST', {
                  targetShopId: shopId,
                  fromTemplate: {
                    sourceShopId: item.sourceShopId,
                    sourceItemId: item.sourceItemId,
                    saveAsBlueprint,
                  },
                });
                setNotice(
                  saveAsBlueprint
                    ? `已复用「${item.suggestedName}」创建草稿并存入组合蓝图，正在准备图文`
                    : `已复用「${item.suggestedName}」在 ${shopName} 创建草稿，正在准备图文`,
                );
                setView('drafts');
                await refresh();
              })
            }
          />
        ) : (
          <p role="status">正在分析成熟店在售模板…</p>
        )
      ) : view === 'candidates' ? (
        <div className="card cw-table">
          <table>
            <thead>
              <tr>
                {canOperate && (
                  <th>
                    <input
                      type="checkbox"
                      aria-label="选择全部待准备商品"
                      checked={candidateList.length > 0 && candidateKeys.length === candidateList.length}
                      onChange={(e) => setSelectedCandidates(e.target.checked ? candidateList.map((c) => c.key) : [])}
                    />
                  </th>
                )}
                <th>商品库可上架系列</th>
                <th style={{ width: '10%' }}>品类</th>
                <th style={{ width: 56 }}>规格</th>
                <th style={{ width: '13%' }}>预计价格</th>
                <th style={{ width: '14%' }}>预计到手 / 利润率</th>
                <th style={{ width: '14%' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {candidateList.map((c) => {
                const s = c.summary;
                const versionText =
                  c.versions.length > 1 ? `${c.versions.length} 个版本 · ${c.versions.slice(0, 3).join(' / ')}` : c.category;
                return (
                  <tr key={'candidate:' + c.key} data-testid={'candidate-row-' + c.key}>
                    {canOperate && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={'选择待准备 ' + c.name}
                          checked={candidateKeys.includes(c.key)}
                          onChange={(e) =>
                            setSelectedCandidates((prev) =>
                              e.target.checked ? [...prev, c.key] : prev.filter((k) => k !== c.key),
                            )
                          }
                        />
                      </td>
                    )}
                    <td>
                      <ProductCell image={s.thumbnail ?? undefined} title={c.name} meta={versionText} />
                      {c.kind === 'accessory' && (
                        <span className="badge" style={{ marginRight: 6 }}>
                          配件单卖
                        </span>
                      )}
                      {c.shopMatch && c.shopMatch.listingAction !== 'unsynced' && (
                        <span
                          className={
                            'badge ' +
                            (c.shopMatch.listingAction === 'already_listed'
                              ? 'cw-bad'
                              : c.shopMatch.listingAction === 'append_models'
                                ? 'warn'
                                : 'good')
                          }
                          style={{ marginRight: 6 }}
                        >
                          {c.shopMatch.actionLabel}
                          {c.shopMatch.matchedItemId ? ` #${c.shopMatch.matchedItemId}` : ''}
                        </span>
                      )}
                      {c.hasLoss && <span className="badge warn">含负毛利规格 · 准备后需核价</span>}
                    </td>
                    <td>{c.category}</td>
                    <td>{s.count}</td>
                    <td>
                      <b>{range(s.atOriginal ? s.original : s.promo)}</b>
                      <span className="cw-sub">{s.atOriginal ? '按原价上架' : '折扣价 · 原价 ' + range(s.original)}</span>
                    </td>
                    <td>
                      {range(s.final)}
                      <span className={'cw-sub ' + (s.marginAfter[0] < 0 ? 'cw-loss' : 'cw-good')}>
                        {range(s.marginAfter, true)}
                      </span>
                    </td>
                    <td>
                      <div className="cw-actions">
                        {canOperate ? (
                          <Button disabled={busy} onClick={() => void act(() => prepareCandidates([c]))}>
                            开始准备
                          </Button>
                        ) : (
                          <span className="cw-sub">仅查看</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!candidateList.length && (
                <tr>
                  <td className="empty" colSpan={canOperate ? 7 : 6}>
                    当前没有待准备的新商品（可切到「草稿与上架」处理已有草稿，或勾选「显示本店已在售款式」）
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card cw-table">
          <table>
            <thead>
              <tr>
                {canOperate && (
                  <th>
                    <input
                      type="checkbox"
                      aria-label="选择全部当前链接"
                      checked={list.length > 0 && ids.length === list.length}
                      onChange={(e) => setSelected(e.target.checked ? list.map((r) => r.id) : [])}
                    />
                  </th>
                )}
                <th>链接</th>
                <th style={{ width: 52 }}>规格</th>
                <th style={{ width: '13%' }}>上架价格</th>
                <th style={{ width: '14%' }}>到手价 / 利润率</th>
                <th style={{ width: '17%' }}>状态</th>
                <th style={{ width: canOperate ? 'var(--cw-actions-width, 185px)' : 86 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const s = r.summary,
                  title = listingName(s.title || r.name, shopName),
                  failed = r.progress?.find((p) => p.state === 'failed');
                return (
                  <tr
                    key={r.id}
                    data-testid={'link-row-' + r.id}
                    onClick={(event) => {
                      if (!(event.target as Element).closest('a,button,input,label,select'))
                        router.push(editor(r, firstStepOf(r)));
                    }}
                  >
                    {canOperate && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={'选择 ' + r.name}
                          checked={ids.includes(r.id)}
                          onChange={(e) =>
                            setSelected((prev) =>
                              e.target.checked ? [...prev, r.id] : prev.filter((id) => id !== r.id),
                            )
                          }
                        />
                      </td>
                    )}
                    <td>
                      <Link className="cw-name" href={editor(r, firstStepOf(r))}>
                        <ProductCell
                          image={s.thumbnail ?? undefined}
                          title={title}
                          meta={s.title && !title.includes(r.name) ? r.name : undefined}
                        />
                      </Link>
                      {r.shopMatch && r.shopMatch.listingAction !== 'unsynced' && (
                        <span
                          className={
                            'badge ' +
                            (r.shopMatch.listingAction === 'already_listed'
                              ? 'cw-bad'
                              : r.shopMatch.listingAction === 'append_models'
                                ? 'warn'
                                : 'good')
                          }
                          style={{ marginRight: 6 }}
                        >
                          {r.shopMatch.actionLabel}
                          {r.shopMatch.matchedItemId ? ` #${r.shopMatch.matchedItemId}` : ''}
                        </span>
                      )}
                      {r.warnings
                        ?.filter((w) => w.code === 'confirmedLoss')
                        .map((w) => (
                          <span key={w.code} className="badge warn">
                            {w.keys.length} 个亏本规格已确认照卖
                          </span>
                        ))}
                    </td>
                    <td>{s.count}</td>
                    <td>
                      <b>{range(s.atOriginal ? s.original : s.promo)}</b>
                      <span className="cw-sub">{s.atOriginal ? '按原价上架' : '折扣价 · 原价 ' + range(s.original)}</span>
                    </td>
                    <td>
                      {range(s.final)}
                      <span
                        className={
                          'cw-sub ' +
                          (s.marginAfter[0] < 0
                            ? 'cw-loss'
                            : r.warnings.some((w) => w.code === 'low')
                              ? 'cw-low'
                              : 'cw-good')
                        }
                      >
                        {range(s.marginAfter, true)}
                      </span>
                    </td>
                    <td>
                      <StatusCell row={r} />
                    </td>
                    <td>
                      <div className="cw-actions">
                        <Link
                          className={'btn ' + (canOperate && r.status === 'todo' ? 'btn-primary' : 'btn-outline')}
                          href={editor(r, firstStepOf(r))}
                        >
                          {r.preparation
                            ? r.preparation.state === 'pending'
                              ? '查看进度'
                              : canOperate
                                ? '去重试'
                                : '查看'
                            : r.status === 'ready'
                              ? '核对'
                              : canOperate && r.status === 'todo'
                                ? '去补齐'
                                : '查看'}
                        </Link>
                        {canOperate && r.status === 'ready' && !r.preparation && (
                          <Button
                            disabled={busy || locked || !!voucherReadError}
                            onClick={() => requestPublish([r], false)}
                          >
                            一键上架
                          </Button>
                        )}
                        {canOperate && !r.readOnly && (r.status === 'todo' || r.status === 'ready') && (
                          <Button variant="outline" className="cw-remove" disabled={busy} onClick={() => setRemoving(r)}>
                            删除
                          </Button>
                        )}
                        {canOperate && failed && (
                          <Button
                            disabled={busy || locked}
                            onClick={() =>
                              void act(async () => {
                                await commerce('/links/' + r.id + '/retry', 'POST', {});
                                await refresh();
                              })
                            }
                          >
                            {failed.retryLabel}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!list.length && (
                <tr>
                  <td className="empty" colSpan={canOperate ? 7 : 6}>
                    当前筛选下没有链接{activeCandidates.length > 0 && '，可切到「从商品库挑品」直接准备新链接'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {removing && (
        <Dialog
          title="删除链接"
          onClose={() => {
            if (!busy) setRemoving(null);
          }}
        >
          <p>删除「{removing.name}」？只删除工具里的这条草稿，店铺里的商品不受影响，删除后不能恢复。</p>
          {error && (
            <p role="alert" className="message error">
              {error}
            </p>
          )}
          <div className="cw-actions">
            <Button variant="outline" disabled={busy} onClick={() => setRemoving(null)}>
              取消
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const r = removing;
                  await commerce('/links/' + encodeURIComponent(r.id) + '?revision=' + r.revision, 'DELETE');
                  setRemoving(null);
                  setSelected((prev) => prev.filter((id) => id !== r.id));
                  setNotice('已删除「' + r.name + '」');
                  await refresh();
                })
              }
            >
              确认删除
            </Button>
          </div>
        </Dialog>
      )}

      {confirm && (
        <Dialog
          title="确认上架"
          onClose={() => {
            if (!busy) setConfirm(null);
          }}
        >
          <p>
            将向菲律宾店铺 {shopName}（{shopId}）提交以下链接，按店铺默认或本条设定的活动方式上架。
          </p>
          {voucherReadError && (
            <p role="alert" className="message error">
              {voucherReadError}
            </p>
          )}
          <ul>
            {confirm.links.map((r) => (
              <li key={r.id}>
                {r.name} · {r.summary.count} 个规格 · {r.summary.atOriginal ? '原价' : '折扣价'}{' '}
                {range(r.summary.atOriginal ? r.summary.original : r.summary.promo)}
                <span className={r.summary.marginAfter[0] < 0 ? 'cw-loss' : 'cw-sub'}>
                  {' '}
                  · 预计到手 {range(r.summary.final)} · 利润率 {range(r.summary.marginAfter, true)}
                  {r.summary.marginAfter[0] < 0 ? ' · 存在亏本规格' : ''}
                </span>
              </li>
            ))}
          </ul>
          <div className="cw-actions">
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(null)}>
              取消
            </Button>
            <Button
              disabled={busy || locked || !!voucherReadError}
              onClick={() =>
                void act(async () => {
                  const { links, batch: isBatch } = confirm;
                  setConfirm(null);
                  await submit(links, isBatch);
                })
              }
            >
              确认上架
            </Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
