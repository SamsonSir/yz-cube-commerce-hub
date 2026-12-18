'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { commerce } from './client';
import { Actions, Alert, type Product, useAction } from './catalog-fields';

export type SyncInfo = {
  groups: { id: string; name: string }[];
  enabled: boolean;
  interval: number;
  history: {
    at: string;
    added: number;
    updated: number;
    unchanged: number;
    prices: number;
    pending: number;
    changed: string[];
    errors: string[];
    missing: string[];
  }[];
};
export function gaps(p: Product) {
  const items: string[] = [];
  if (p.type!=='配件' && !(p.visualReady ?? p.assets.some(a => a.group === '白底图'))) items.push('待补图片');
  if (p.type!=='配件' && p.packFee == null) items.push('缺打包费');
  if (p.cost == null) items.push('待补成本');
  const effectiveWeight = p.weight || p.resolvedWeight?.value || 0;
  if (!(effectiveWeight > 0)) items.push('缺重量');
  if (p.type !== '配件') {
    if (p.paramStatus !== 'ai' && (p.paramStatus !== 'confirmed' || !Object.values(p.params).some((v) => v.trim())))
      items.push('待补参数');
  }
  if (!p.category || p.scanNotes?.length || p.paramStatus === 'ai') items.push('待确认');
  return items;
}
export function catalogState(p:Product,processing=false){
  if(p.archived)return '已停用';
  if(processing)return '自动整理中';
  const missing=gaps(p);
  if(p.reviewReason||missing.includes('待确认'))return '需要核对';
  if(missing.length)return '缺少资料';
  return p.type==='配件'?'可搭配':'可上架';
}
export const checks = [
  '缺打包费',
  '待补图片',
  '待补参数',
  '待补成本',
  '缺重量',
  '待确认',
];
export function includesState(p: Product, state: string) {
  if (!state) return true;
  if(state==='待补图片')return !(p.visualReady ?? p.assets.some(a => a.group === '白底图'));
  const missing = gaps(p);
  if (state === '资料完整') return missing.length === 0;
  return missing.includes(state) || p.states.includes(state);
}
export function CostRecord({ p, historyOnly = false }: { p: Product; historyOnly?: boolean }) {
  const money = (v: number | null) => (v == null ? '待补' : '¥' + v.toFixed(2));
  const history = p.costHistory || [];
  if (historyOnly && !history.length) return null;
  return (
    <section className="co-cost-record">
      {!historyOnly && <div><strong>成本 {money(p.cost)}</strong> · 打包费 {money(p.packFee)} · 重量{' '}
      {p.weight ? p.weight + ' kg' : p.resolvedWeight ? `${p.resolvedWeight.value} kg（${p.resolvedWeight.label}）` : '待补'}</div>}
      {!!history.length && (
        <details>
          <summary>
            {history[0].source} · {new Date(history[0].at).toLocaleDateString()} · 查看成本变动
          </summary>
          {history.map((r, i) => (
            <p key={i}>
              {new Date(r.at).toLocaleString()} · {r.source} · {money(r.from)} → {money(r.to)}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
export function SyncLog({
  scan, mount,
  info,
  close,
  refresh,
  editable,
}: {
  scan:()=>void;
  mount:(node:HTMLDivElement|null)=>void;
  info: SyncInfo;
  close: () => void;
  refresh: () => void;
  editable: boolean;
}) {
  const { run, busy, error } = useAction();
  return (
    <Drawer title="群晖同步" size="sm" onClose={close} busy={busy}>
      <p>
        {info.enabled
          ? '每 ' + info.interval + ' 分钟检查一次商品目录，保留最近 20 次记录。'
          : '服务器尚未配置定时同步。可从「扫描群晖目录」手动导入。'}
      </p>
      {editable && <Button variant="outline" disabled={busy} onClick={scan}>扫描群晖目录</Button>}
      {info.enabled && editable && (
        <Button
          disabled={busy}
          onClick={() =>
            run(async () => {
              await commerce('/products/sync', 'POST', {});
              refresh();
            })
          }
        >
          {busy ? '正在同步…' : '立即同步'}
        </Button>
      )}
      <Alert text={error} />
      <h3>同步记录</h3>
      <div ref={mount}/>
      {!info.history.length && <p>暂无服务器同步记录</p>}
      {info.history.map((r) => (
        <section className="co-cost-record" key={r.at}>
          <strong>{new Date(r.at).toLocaleString()}</strong>
          <p>
            新增 {r.added} · 更新 {r.updated} · 未变化目录 {r.unchanged}
          </p>
          {!!(r.prices || r.pending) && (
            <p>
              价格匹配 {r.prices} · 待确认 {r.pending}
            </p>
          )}
          {!!r.changed.length && (
            <details>
              <summary>变动目录</summary>
              {r.changed.join('、')}
            </details>
          )}
          {!!r.missing.length && <p>目录缺失，已保留原商品：{r.missing.join('、')}</p>}
          {r.errors.map((v, i) => (
            <p key={i} className="message error">
              {v}
            </p>
          ))}
        </section>
      ))}
    </Drawer>
  );
}
type Suggestion = { groupId?: string; category?: string; role?: string };
export function Organize({
  mode,
  products,
  info,
  done,
  close,
  ai,
}: {
  mode:'category'|'group';
  products: Product[];
  info: SyncInfo;
  done: () => void;
  close: () => void;
  ai: boolean;
}) {
  const grouping = mode === 'group';
  const [category,setCategory] = useState('');
  const [rows, setRows] = useState(() =>
    products.map((p) => ({
      p,
      groupId: info.groups.find((g) => g.id === p.catalogGroup)?.id || '',
      category: p.category,
      type: p.type,
    })),
  );
  const { run, busy, error } = useAction();
  const [progress, setProgress] = useState('');
  const pick = (id: string, patch: Partial<(typeof rows)[number]>) =>
    setRows((old) => old.map((r) => (r.p.id === id ? { ...r, ...patch } : r)));
  const suggest = () =>
    run(async () => {
      try {
        for (const [index, r] of rows.entries()) {
          setProgress('正在分析 ' + (index + 1) + ' / ' + rows.length);
          const s = await commerce<Suggestion>('/products/suggest', 'POST', { id: r.p.id });
          pick(r.p.id, grouping ? {
            groupId: r.groupId || s.groupId || r.p.suggestedGroup || '',
          } : {
            category:
              r.p.manualCategory || r.category !== r.p.category ? r.category : s.category || r.category,
            type: r.p.manualType || r.type !== r.p.type ? r.type : s.role || r.type,
          });
        }
      } finally {
        setProgress('');
      }
    });
  const changed = rows.filter(
    (r) =>
      r.groupId !== (r.p.catalogGroup || '') ||
      r.type !== r.p.type ||
      r.category !== r.p.category,
  );
  const save = () =>
    run(async () => {
      await commerce('/products/assign-groups', 'POST', {
        items: changed.map(({ p, groupId, category, type }) => ({
          id: p.id,
          version: p.version,
          groupId,
          ...(category !== p.category ? { category } : {}),
          ...(type !== p.type ? { type } : {}),
        })),
      });
      done();
    });
  return (
    <Drawer
      size="md"
      title={(grouping?'批量分组':'批量分类')+' · ' + rows.length + ' 件'}
      busy={busy}
      onClose={close}
      footer={
        <Actions>
          <Button onClick={save} disabled={busy || !changed.length}>
            保存修改（{changed.length}）
          </Button>
        </Actions>
      }
    >
      {grouping && <p>分组将用于新建链接，现有链接保持不变。</p>}
      <Actions>
        <Button disabled={busy} onClick={suggest}>
          {progress || (ai ? (grouping?'AI 推荐分组':'AI 推荐分类') : '按名称和参数推荐')}
        </Button>
        {grouping ? <select
          aria-label="批量设置商品组"
          value=""
          disabled={busy}
          onChange={(e) => {
            const groupId = e.target.value;
            if (groupId) setRows((old) => old.map((r) => ({ ...r, groupId })));
          }}
        >
          <option value="">批量设置商品组</option>
          {info.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select> : <>
          <input aria-label="统一商品分类" placeholder="输入商品分类" value={category} disabled={busy} onChange={e=>setCategory(e.target.value)}/>
          <Button disabled={busy||!category.trim()} onClick={()=>setRows(old=>old.map(r=>({...r,category:category.trim()})))}>应用到全部已选</Button>
        </>}
      </Actions>
      <Alert text={error} />
      {rows.map((r) => (
        <fieldset key={r.p.id} disabled={busy} className="co-organize">
          <legend>
            {r.p.name} · {r.p.code}
          </legend>
          {grouping && !r.p.catalogGroup && r.p.suggestedGroup && (
            <p>建议分组 · {info.groups.find((g) => g.id === r.p.suggestedGroup)?.name}</p>
          )}
          <div className="co-two-col">
            {!grouping ? <><label>
              类型
              <select value={r.type} onChange={(e) => pick(r.p.id, { type: e.target.value })}>
                <option>主商品</option>
                <option>配件</option>
              </select>
            </label>
            <label>
              品类
              <input value={r.category} onChange={(e) => pick(r.p.id, { category: e.target.value })} />
            </label></> : <label>
              商品分组
              <select value={r.groupId} onChange={(e) => pick(r.p.id, { groupId: e.target.value })}>
                <option value="">未指定</option>
                {info.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>}
          </div>
        </fieldset>
      ))}
    </Drawer>
  );
}
