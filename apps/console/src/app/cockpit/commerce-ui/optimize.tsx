'use client';
import { Segmented } from '@/components/ui/segmented';
import { ProductCell, listingName } from './product-cell';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Drawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { commerce, assetUrl, useCommerceRole } from './client';
import { Modal, useLoad } from './catalog-fields';
import './optimize.css';

const tabs = [
  ['todo', '要处理'],
  ['review', '该复盘了'],
  ['watch', '观察中'],
  ['wait', '再等等'],
  ['ok', '正常'],
] as const;
const fields = [
  ['minImp', '至少多少次曝光才下结论', '次'],
  ['minDays', '至少投放几天才下结论', '天'],
  ['ctrDrop', '点击率比同类平均低多少算点击差', '%'],
  ['minClicks', '点击满多少次还没出单算点了不买', '次'],
  ['backDrop', '复盘时点击率掉多少建议换回', '%'],
  ['titleGap', '标题至少隔几天才能再改', '天'],
] as const;
type Rule = Record<(typeof fields)[number][0], number> & {noOrderSpend?: number | null};
type Metrics = {
  imp: number;
  clk: number;
  orders: number;
  spend: number;
  gmv: number;
  ctr: number | null;
  cpc: number | null;
  cvr: number | null;
  roas: number | null;
};
type Change = {
  n: number;
  what: 'hero' | 'title';
  at: number;
  before: { remote: string; picture?: string };
  after: { remote: string; picture?: string };
  rollback?: boolean;
  decision?: string;
};
type Row = {
  id: number;
  name: string;
  title: string;
  image: string;
  linkId: string | null;
  productId: string | null;
  productName: string | null;
  via: 'link' | 'sku' | null;
  hasWhiteImage: boolean;
  mappedModels: number | null;
  modelCount: number | null;
  groupId: string | null;
  peerSource: string;
  categoryAverage: number | null;
  days: number;
  metrics: Record<keyof Metrics, number | null>;
  judgment: { status: string; issue?: string; reason: string; changePct?: number | null; verdict?: string };
  history: Change[];
  pending: 'apply' | 'rollback' | null;
  review?: { before: Metrics; after: Metrics; days: number; from: string; through: string };
  heroGap: number;
  titleGap: number;
};
type Plan = {
  analysis: { summary: string; variable: string; reason: string; keep: string; actions: string[] };
  variable: string;
  token: string;
  options: { text: string; image?: string; changedWords?: string[]; removedWords?: string[] }[];
};
const num = (v: number | null | undefined) =>
  v == null ? '—' : v.toLocaleString('en-PH', { maximumFractionDigits: 2 });
const money = (v: number | null | undefined) => (v == null ? '—' : '₱' + num(v));
const pct = (v: number | null | undefined) => (v == null ? '—' : num(v) + '%');
const date = (v: number) =>
  new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(v);
const msg = (e: unknown) => (e instanceof Error ? e.message : '操作未完成，请重试');
const labels: [keyof Metrics, string, (n: number | null) => string][] = [
  ['imp', '曝光', num],
  ['clk', '点击', num],
  ['ctr', '点击率', pct],
  ['spend', '花费', money],
  ['cpc', '每次点击', money],
  ['orders', '订单', num],
  ['gmv', '销售额', money],
  ['roas', '投入产出比', num],
  ['cvr', '转化率', pct],
];
const metrics = (v: Metrics) => ({
  ...v,
  ctr: v.imp ? (v.clk / v.imp) * 100 : null,
  roas: v.spend ? v.gmv / v.spend : null,
  cpc: v.clk ? v.spend / v.clk : null,
  cvr: v.clk ? (v.orders / v.clk) * 100 : null,
});
/** One quiet line in the table: which 商品库 product the AI will read. Links live in the detail panel. */
function ProductSource({ row }: { row: Row }) {
  return <div className="opt-product-context">
    {row.productName
      ? '商品库：' + row.productName + (row.via === 'sku' ? `（对上 ${row.mappedModels}/${row.modelCount} 个规格）` : '')
      : row.linkId ? null : '还没对应到商品库'}
  </div>;
}
function ProductContext({ row }: { row: Row }) {
  return <div className="opt-product-context">
    {row.productName ? (
      <div>按商品库「{row.productName}」的参数{row.hasWhiteImage && '和白底图'}出方案
        {row.via === 'sku' && `（${row.modelCount} 个规格里对上 ${row.mappedModels} 个）`}
      </div>
    ) : !row.linkId && (
      <div>
        {row.modelCount == null ? '暂时读不到线上规格' : '还没在营销活动里对应到商品库，AI 只能看线上标题和主图'}{' '}
        <Link href="/cockpit/campaigns?tab=sku-map">去对应规格</Link>
      </div>
    )}
    <div className="opt-actions">
      {row.linkId ? (
        [[1, '查看规格'], [2, '查看价格'], [4, '查看详情图']].map(([step, label]) => (
          <Link key={step} href={`/cockpit/publish/${row.linkId}?step=${step}`}>{label}</Link>
        ))
      ) : row.productId && (
        <Link href={{ pathname: '/cockpit/products', query: { product: row.productId } }}>商品资料卡</Link>
      )}
      <Link href="/cockpit/campaigns">查看营销活动</Link>
    </div>
  </div>;
}
function Photo({ src, label }: { src?: string; label: string }) {
  return src ? <img alt={label} src={src} loading="lazy" decoding="async" />
    : <span className="opt-no-image">缺图</span>;
}
function ChangedTitle({ text, words = [] }: { text: string; words?: string[] }) {
  return (
    <>
      {text.split(/\s+/).map((w, i) => (
        <span key={i}>
          {i > 0 ? ' ' : ''}
          {words.includes(w) ? <mark>{w}</mark> : w}
        </span>
      ))}
    </>
  );
}
export function OptimizationStandards() {
  const { admin } = useCommerceRole();
  const saved = useLoad(
    useCallback(() => commerce<{ revision: number; rule: Rule }>('/config/optimization'), []),
  );
  const [draft, setDraft] = useState<Rule>(),
    [count, setCount] = useState<number>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (saved.data) setDraft(saved.data.rule);
  }, [saved.data]);
  const changed = Boolean(draft && JSON.stringify(draft) !== JSON.stringify(saved.data?.rule));
  useEffect(() => {
    let active = true;
    setCount(undefined);
    setError('');
    if (!draft) return;
    const t = setTimeout(() => {
      const p = changed
        ? commerce('/config/optimization-preview', 'POST', { rule: draft })
        : commerce('/optimize');
      p.then((v) => {
        if (active)
          setCount(changed ? v.count : v.rows.filter((r: Row) => r.judgment.status === 'todo').length);
      }).catch((e) => {
        if (active) setError(msg(e));
      });
    }, 250);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [draft, changed]);
  async function save() {
    if (!draft || !saved.data || busy) return;
    setBusy(true);
    setError('');
    try {
      const v = await commerce('/config/optimization', 'POST', {
        revision: saved.data.revision,
        rule: draft,
      });
      saved.setData(v);
      window.dispatchEvent(new Event('commerce-opt-updated'));
    } catch (e) {
      if ((e as { status?: number }).status === 409) saved.refresh();
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card co-card" data-testid="config-panel-opt">
      <h2>优化标准</h2>
      {saved.error && (
        <p role="alert">
          {saved.error} <button onClick={saved.refresh}>重试</button>
        </p>
      )}
      {!draft && !saved.error && <p role="status">正在读取标准…</p>}
      {draft && (
        <>
          <div className="co-two-col">
            {fields.map(([key, label, unit]) => (
              <label key={key}>
                {label}（{unit}）
                <input
                  type="number"
                  min={1}
                  max={
                    {
                      minImp: 10000000,
                      minDays: 14,
                      minClicks: 1000000,
                      ctrDrop: 100,
                      backDrop: 100,
                      titleGap: 365,
                    }[key]
                  }
                  value={Number.isFinite(draft[key]) ? draft[key] : ''}
                  disabled={!admin || busy}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.valueAsNumber })}
                />
              </label>
            ))}
            <label>花费满多少还没出单算点了不买（₱）
              <input type="number" min="0.01" step="0.01" placeholder="超过一单利润" disabled={!admin || busy}
                value={draft.noOrderSpend ?? ''} onChange={e => setDraft({...draft, noOrderSpend: e.target.value === '' ? null : e.target.valueAsNumber})} />
            </label>
          </div>
          <p aria-live="polite">
            {count === undefined ? '正在统计待处理链接…' : '按这套标准，目前有 ' + count + ' 条链接要处理'}
          </p>
          {admin && (
            <div className="co-actions">
              <Button
                variant="outline"
                disabled={!changed || busy}
                onClick={() => setDraft(saved.data?.rule)}
              >
                撤销改动
              </Button>
              <Button disabled={!changed || busy || count === undefined} onClick={() => void save()}>
                保存标准
              </Button>
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="message error">
          {error}
        </p>
      )}
    </section>
  );
}
function Detail({
  row,
  rule,
  refresh,
  close,
}: {
  row: Row;
  rule: Rule;
  refresh: () => void;
  close: () => void;
}) {
  const { canOperate, admin, ai, simulated, liveWrite } = useCommerceRole();
  const [plan, setPlan] = useState<Plan>(),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [request, setRequest] = useState(''),
    [asking, setAsking] = useState(false);
  const [what, setWhat] = useState<'hero' | 'title'>(
    row.judgment.issue === 'lowimp' || row.heroGap > 0 ? 'title' : 'hero',
  );
  const available = ai.planner,
    imageReady = ai.image,
    canWrite = simulated || liveWrite;
  const change = row.history.at(-1),
    status = row.judgment.status;
  const analyze = async (target = what) => {
    setBusy('AI 分析中…');
    setError('');
    setPlan(undefined);
    try {
      const r = await commerce<Plan>('/optimize/' + row.id + '/analyze', 'POST', {
        what: target,
        ask: request,
      });
      setPlan(r);
      setWhat(target);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy('');
    }
  };
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !canOperate || !available || status !== 'todo' || row.pending) return;
    started.current = true;
    void analyze(row.judgment.issue === 'ctr' && !imageReady ? 'title' : what);
  }, [canOperate, available, status, row.pending]);
  async function action(action: string, b: unknown = {}) {
    if (busy) return;
    setBusy('正在处理…');
    setError('');
    try {
      await commerce('/optimize/' + row.id + '/' + action, 'POST', b);
      refresh();
      close();
      window.dispatchEvent(new Event('commerce-opt-updated'));
    } catch (e) {
      setError(msg(e));
      refresh();
    } finally {
      setBusy('');
    }
  }
  const [discard,setDiscard] = useState(false);
  const blocked = plan?.variable === 'title' ? row.titleGap : row.heroGap;
  return (
    <Drawer size="lg" busy={!!busy}
      title={
        (row.review ? (status === 'review' ? '复盘' : '观察中') : status === 'todo' ? 'AI 分析' : '看数据') +
        ' · ' +
        row.name
      }
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className="opt-dialog">
        <div className="opt-lead">
          <div className="opt-current">
            <Photo src={row.image} label="当前主图" />
            <b>当前版本</b>
            {row.title && row.title !== row.name && <p>{row.title}</p>}
          </div>
          <div>
            <div className="opt-metrics">
              {labels.map(([k, l, f]) => (
                <div key={k}>
                  <small>{l}</small>
                  <strong>{f(row.metrics[k])}</strong>
                </div>
              ))}
            </div>
            <p>
              {row.peerSource}平均点击率 {pct(row.categoryAverage)} · 已投放 {row.days} 天
            </p>
            <p className="opt-result">{row.judgment.reason}</p>
            <ProductContext row={row} />
            {plan && (
              <div className="opt-diagnosis">
                <b>{plan.analysis.summary}</b>
                <p>
                  建议先看　
                  {plan.variable === 'conversion'
                    ? '价格、规格和详情图'
                    : plan.variable === 'title'
                      ? '标题开头'
                      : '主图'}
                </p>
                <p>为什么　{plan.analysis.reason}</p>
                <p>先别动　{plan.analysis.keep}</p>
              </div>
            )}
          </div>
        </div>
        {status === 'todo' && !available && (
          <p>AI 未配置　{admin ? <Link href="/cockpit/store-config?tab=ai">去配置</Link> : '请管理员配置'}</p>
        )}
        {status === 'todo' && available && canOperate && !row.pending && (
          <>
            {row.judgment.issue !== 'cvr' && (
              <div className="opt-actions">
                <Button
                  variant="outline"
                  disabled={!!busy || row.judgment.issue === 'lowimp' || !imageReady || !!row.heroGap}
                  onClick={() => void analyze('hero')}
                >
                  换主图
                </Button>
                <Button
                  variant="outline"
                  disabled={!!busy || !!row.titleGap}
                  onClick={() => void analyze('title')}
                >
                  换标题
                </Button>
                {!imageReady && (
                  <span>AI 未配置　{admin && <Link href="/cockpit/store-config?tab=ai">配置生图</Link>}</span>
                )}
              </div>
            )}
            {plan?.variable === 'conversion' && (
              <div>
                <h3>AI 给的排查单</h3>
                {plan.analysis.actions.map((v, i) => (
                  <p key={i}>
                    {i + 1}. {v}
                  </p>
                ))}
              </div>
            )}
            {plan?.options.length ? (
              <div>
                <h3>AI 给的方案</h3>
                <div className="opt-options">
                  {plan.variable === 'hero' && (
                    <div className="card">
                      <Photo src={row.image} label="改前主图" />
                      <b>当前主图</b>
                    </div>
                  )}
                  {plan.options.map((o, i) => (
                    <div className="card" key={i}>
                      {o.image && <Photo src={assetUrl(o.image)} label={'候选主图 ' + (i + 1)} />}
                      <p>
                        <ChangedTitle text={o.text} words={o.changedWords} />
                      </p>
                      {!!o.removedWords?.length && (
                        <small>
                          删去　<del>{o.removedWords.join(' ')}</del>
                        </small>
                      )}
                      <Button
                        disabled={!!busy || !!blocked || !canWrite}
                        data-testid={'opt-apply-' + i}
                        onClick={() => void action('apply', { index: i, token: plan.token })}
                      >
                        {o.image ? '换上这张' : '换上'}
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {!canWrite && <p>真实上架未开启</p>}
            {blocked > 0 && <p>距离下次修改还有 {blocked} 天</p>}
            <div className="opt-actions">
              {asking ? (
                <>
                  <input
                    aria-label="补一句要求"
                    value={request}
                    onChange={(e) => setRequest(e.target.value)}
                  />
                  <Button variant="outline" disabled={!!busy} onClick={() => void analyze()}>
                    按这个再出
                  </Button>
                </>
              ) : (
                <button disabled={!!busy} onClick={() => setAsking(true)}>
                  改一下再出
                </button>
              )}
              {!!plan?.options.length && <Button variant="outline" disabled={!!busy} onClick={()=>setDiscard(true)}>删除方案</Button>}
              <button disabled={!!busy} onClick={() => void action('snooze')}>
                先不管，7 天后再提醒
              </button>
            </div>
          </>
        )}
        {row.review && change && (
          <>
            <h3>
              {date(change.at)} 换了{change.what === 'hero' ? '主图' : '标题'} · 第 {change.n} 版
            </h3>
            <div className="opt-options">
              {(
                [
                  ['改前', change.before],
                  ['改后', change.after],
                ] as const
              ).map(([label, val]) => (
                <div key={label}>
                  <b>{label}</b>
                  {change.what === 'hero' ? (
                    <Photo src={val.picture} label={label + '主图'} />
                  ) : (
                    <p>{val.remote}</p>
                  )}
                </div>
              ))}
            </div>
            <table className="opt-compare">
              <thead>
                <tr>
                  <th>指标</th>
                  <th>改前</th>
                  <th>改后</th>
                </tr>
              </thead>
              <tbody>
                {labels.map(([k, l, f]) => (
                  <tr key={k}>
                    <th>{l}</th>
                    <td>{f(metrics(row.review!.before)[k])}</td>
                    <td>{f(metrics(row.review!.after)[k])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {typeof row.judgment.changePct === 'number' && (
              <p>
                点击率较改前 {row.judgment.changePct >= 0 ? '+' : ''}
                {pct(row.judgment.changePct)}　
                {row.judgment.verdict === 'worse'
                  ? '建议换回上一版'
                  : row.judgment.verdict === 'better'
                    ? '建议保留新版'
                    : ''}
              </p>
            )}
            <p>
              观察 {row.review.days} / {rule.minDays} 天 · 曝光 {row.review.after.imp} / {rule.minImp}
            </p>
            {status === 'watch' && <p>观察期间保持价格、优惠券和广告预算稳定。</p>}
            {status === 'review' && (change.what === 'title' ? row.titleGap : row.heroGap) > 0 && (
              <p>还有 {change.what === 'title' ? row.titleGap : row.heroGap} 天可以换回。</p>
            )}
            {status === 'review' && canOperate && (
              <div className="opt-actions">
                <Button
                  variant="outline"
                  disabled={!!busy || !canWrite || !!(change.what === 'title' ? row.titleGap : row.heroGap)}
                  onClick={() => void action('rollback', { version: change.n, changedAt: change.at })}
                >
                  换回上一版
                </Button>
                <Button
                  disabled={!!busy}
                  onClick={() => void action('keep', { version: change.n, changedAt: change.at })}
                >
                  保留第 {change.n} 版
                </Button>
              </div>
            )}
          </>
        )}
        {row.history.length > 0 && (
          <details>
            <summary>版本记录</summary>
            {row.history.map((v, i) => (
              <p key={i}>
                {date(v.at)} · {v.what === 'title' ? '标题' : '主图'}第 {v.n} 版 ·{' '}
                {v.rollback
                  ? '换回上一版'
                  : v.decision === 'reverted'
                    ? '已换回'
                    : v.decision === 'kept'
                      ? '已保留'
                      : '已换上'}
              </p>
            ))}
          </details>
        )}
        {busy && <p role="status">{busy}</p>}
        {error && (
          <p role="alert" className="message error">
            {error}
          </p>
        )}
        {row.pending && canOperate && (
          <Button
            disabled={!!busy || !canWrite}
            onClick={() => void action(row.pending!, { version: change?.n, changedAt: change?.at })}
          >
            重新核对上次更新
          </Button>
        )}
      </div>
      {discard && plan && <Modal title={'删除「'+row.name+'」的优化方案'} busy={!!busy} onClose={()=>setDiscard(false)}>
        <p>这份待用方案会移除，商品当前的标题、主图和历史记录会保留。</p>
        <div className="opt-actions"><Button variant="outline" disabled={!!busy} onClick={()=>setDiscard(false)}>取消</Button>
          <Button disabled={!!busy} onClick={()=>void action('discard',{token:plan.token})}>确认删除</Button></div>
        {error && <p role="alert">{error}</p>}
      </Modal>}
    </Drawer>
  );
}
type GroupTotals = Pick<Metrics, 'imp' | 'clk' | 'ctr' | 'spend' | 'orders' | 'gmv'> & {
  id: string; name: string; count: number; incomplete: number;
};
export function OptimizeView() {
  const { ai, canOperate, shopName } = useCommerceRole();
  const list = useLoad(
    useCallback(() => commerce<{ rows: Row[]; groupTotals: GroupTotals[]; rule: Rule; through: string }>('/optimize'), []),
  );
  const [tab, setTab] = useState<string>('todo'),
    [selected, setSelected] = useState<number>(),
    [groupId, setGroupId] = useState('*');
  const filtered = list.data?.rows.filter(r => groupId === '*' || (r.groupId ?? '') === groupId) || [];
  useEffect(() => {
    if (list.data) window.dispatchEvent(new Event('commerce-opt-updated'));
  }, [list.data]);
  const row = list.data?.rows.find((v) => v.id === selected);
  return (
    <section className="opt-page">
      <h1>链接优化</h1>
      <div className="opt-heading">
        <span>在售链接近 14 天投流数据{list.data && ' · 截至 ' + list.data.through}</span>
        <Link href="/cockpit/store-config?tab=opt">判断标准</Link>
      </div>
      {list.error && (
        <p className="message error" role="alert">
          {list.error} <button onClick={list.refresh}>重试</button>
        </p>
      )}
      {list.loading && !list.data && <p role="status">正在读取投流数据…</p>}
      {list.data && (
        <>
          <label>商品组别 <select value={groupId} onChange={e => setGroupId(e.target.value)}>
            <option value="*">全部组别</option>
            {list.data.groupTotals.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select></label>
          <details className="card"><summary>各组投流合计</summary>
            <table className="opt-table"><thead><tr>{['组别','曝光','点击','点击率','花费','订单','销售额'].map(label => <th key={label}>{label}</th>)}</tr></thead>
              <tbody>{list.data.groupTotals.filter(g => groupId === '*' || g.id === groupId).map(g => <tr key={g.id}>
                <td>{g.name}{g.incomplete > 0 && <small>{g.incomplete} 条数据不全，未计入</small>}</td>
                <td>{num(g.imp)}</td><td>{num(g.clk)}</td><td>{pct(g.ctr)}</td><td>{money(g.spend)}</td><td>{num(g.orders)}</td><td>{money(g.gmv)}</td>
              </tr>)}</tbody></table>
          </details>
          <Segmented label="链接优化状态" value={tab} onChange={setTab}
            options={tabs.map(([value, label]) => ({
              value, label, count: filtered.filter(r => r.judgment.status === value).length,
            }))} />
          <div className="card">
            <table className="opt-table">
              <thead>
                <tr>
                  {[
                    '链接',
                    '曝光',
                    '点击率 / 同类',
                    '花费',
                    '每次点击',
                    '订单',
                    '投入产出比',
                    '判断',
                    '操作',
                  ].map((l) => (
                    <th key={l}>{l}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered
                  .filter((r) => r.judgment.status === tab)
                  .map((r) => (
                    <tr key={r.id} data-testid={'opt-row-' + r.id}>
                      <td>
                        <ProductCell image={r.image} title={listingName(r.title || r.name, shopName)} />
                        <ProductSource row={r} />
                      </td>
                      <td>{num(r.metrics.imp)}</td>
                      <td>
                        {pct(r.metrics.ctr)}
                        <small>{r.peerSource} {pct(r.categoryAverage)}</small>
                      </td>
                      <td>{money(r.metrics.spend)}</td>
                      <td>{money(r.metrics.cpc)}</td>
                      <td>{num(r.metrics.orders)}</td>
                      <td>{num(r.metrics.roas)}</td>
                      <td>{r.judgment.reason}</td>
                      <td>
                        <Button
                          variant={tab === 'todo' ? 'default' : 'outline'}
                          onClick={() => setSelected(r.id)}
                        >
                          {r.pending
                            ? '核对上次更新'
                            : tab === 'todo' && canOperate && ai.planner
                              ? 'AI 分析'
                              : tab === 'todo' && canOperate
                                ? 'AI 未配置'
                                : tab === 'review'
                                  ? '看复盘'
                                  : tab === 'watch'
                                    ? '看改了什么'
                                    : '看数据'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                {!filtered.some((r) => r.judgment.status === tab) && (
                  <tr>
                    <td colSpan={9} className="empty">
                      {tab === 'todo' ? '今天没有要处理的链接' : '这里没有链接'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
      {row && list.data && (
        <Detail row={row} rule={list.data.rule} close={() => setSelected(undefined)} refresh={list.refresh} />
      )}
    </section>
  );
}
