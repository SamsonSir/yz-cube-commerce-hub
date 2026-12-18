'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { commerce } from './client';
import {
  CampaignEstimate, CampaignFields, dateTime, emptyPlan, kindLabels, termsText,
  type Campaign, type CampaignKind, type Estimate, type MarketingPlan, type SubItem,
} from './campaign-fields';

type Options = { revision: number; campaigns: Campaign[]; shopVouchers: Campaign[]; defaults: MarketingPlan[]; accessories: SubItem[] };
type Draft = Record<CampaignKind, MarketingPlan | null>;
const kinds: CampaignKind[] = ['discount', 'voucher', 'gift', 'addon'];
const hints: Record<CampaignKind, string> = {
  discount: '每个规格的折扣价沿用「价格」步',
  voucher: '商品券只给这条链接用；全店券自动生效',
  gift: '满额送一个在售配件规格，配件成本计入利润',
  addon: '顾客买这条链接时，可按加购价加买一个在售配件规格',
};
const fromSelection = (list: MarketingPlan[]): Draft =>
  Object.fromEntries(kinds.map(k => [k, list.find(p => p.kind === k) ?? null])) as Draft;
const value = (p: MarketingPlan | null) => !p ? '' : p.id === undefined ? 'new' : String(p.id);

export function ActivityStep({ d, readOnly, save }: {
  d: any; readOnly: boolean; save: (where: string, method: string, body?: any) => Promise<any>;
}) {
  const current: MarketingPlan[] = d.campaignSelection ?? [];
  const [options, setOptions] = useState<Options>();
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Draft>(() => fromSelection(current));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    commerce<Options>('/marketing/options')
      .then(o => { if (alive) setOptions(o); })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : '店铺活动读取失败'); });
    return () => { alive = false; };
  }, []);
  const saved = fromSelection(current);
  const dirty = kinds.some(k => JSON.stringify(draft[k]) !== JSON.stringify(saved[k]));
  const estimate = d.activityEstimate as Estimate | undefined;
  async function submit(selection: MarketingPlan[] | null) {
    setBusy(true);
    setError('');
    try {
      const next = await save('/links/' + encodeURIComponent(d.id), 'PATCH', { campaignSelection: selection });
      if (next?.campaignSelection) setDraft(fromSelection(next.campaignSelection));
    } catch (e) {
      setError(e instanceof Error ? e.message : '活动未保存');
    } finally {
      setBusy(false);
    }
  }
  if (d.readOnly)
    return (
      <div className="cm-activity">
        {current.length ? current.map(p => (
          <p key={p.kind}>{kindLabels[p.kind]} · {p.name || '活动 ' + p.id} · {termsText(p)}</p>
        )) : <p>这条链接上架时没有参加活动</p>}
        {estimate && <CampaignEstimate estimate={estimate} />}
        <Link href="/cockpit/campaigns">去营销活动调整</Link>
      </div>
    );
  const choices = (k: CampaignKind) => {
    const listed = (options?.campaigns ?? []).filter(c => c.kind === k && !(k === 'voucher' && c.scope === 'shop'));
    const planned = (options?.defaults ?? []).filter(p => p.kind === k && (p.id ?? 0) < 0);
    const selected = saved[k];
    const missing = selected?.id !== undefined && ![...listed, ...planned].some(c => c.id === selected.id) ? [selected] : [];
    return [
      ...listed.map(c => ({ id: String(c.id), label: c.name + ' · ' + dateTime(c.start) + ' 起', plan: { kind: k, id: c.id } as MarketingPlan })),
      ...planned.map(p => ({ id: String(p.id), label: (p.name || '') + '（首条上架时创建）', plan: p })),
      ...missing.map(p => ({ id: String(p.id), label: (p.name || '活动 ' + p.id) + '（已不可用）', plan: p })),
    ];
  };
  const terms = (k: CampaignKind) => {
    const p = draft[k];
    if (!p || p.id === undefined) return null;
    const c = options?.campaigns.find(v => v.kind === k && v.id === p.id) ?? options?.defaults.find(v => v.kind === k && v.id === p.id) ?? p;
    return <small>{termsText(c)}{c.start ? ' · ' + dateTime(c.start) + ' ～ ' + (c.end ? dateTime(c.end) : '') : ''}</small>;
  };
  return (
    <div className="cm-activity">
      {error && <p className="message error" role="alert">{error}</p>}
      {!options && !error && <p role="status">正在读取店铺活动…</p>}
      {!!options?.shopVouchers.length && (
        <p>全店券自动生效：{options.shopVouchers.map(v => v.name + '（' + termsText(v) + '）').join('、')}</p>
      )}
      {kinds.map(k => (
        <div key={k} className="cm-activity-row" data-testid={'activity-' + k}>
          <label>
            <b>{kindLabels[k]}</b>
            <select
              aria-label={kindLabels[k] + '活动'}
              value={value(draft[k])}
              disabled={readOnly || busy || !options}
              onChange={e => {
                const v = e.target.value;
                const plan = v === '' ? null : v === 'new' ? emptyPlan(k) : choices(k).find(c => c.id === v)?.plan ?? null;
                setDraft({ ...draft, [k]: plan });
              }}
            >
              <option value="">不参加</option>
              {choices(k).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              <option value="new">新建{kindLabels[k]}活动</option>
            </select>
          </label>
          <small>{hints[k]}</small>
          {terms(k)}
          {draft[k] && draft[k]!.id === undefined && (
            <CampaignFields draft={draft[k]!} onChange={p => setDraft({ ...draft, [k]: p })}
              subItems={options?.accessories ?? []} disabled={readOnly || busy} productVoucherOnly />
          )}
        </div>
      ))}
      {!readOnly && (
        <div className="cm-inline">
          <button className="btn btn-primary" disabled={!dirty || busy} onClick={() => void submit(kinds.flatMap(k => draft[k] ? [draft[k]!] : []))}>
            {busy ? '正在保存…' : '保存活动'}
          </button>
          {dirty && <button className="btn btn-outline" disabled={busy} onClick={() => setDraft(saved)}>撤销改动</button>}
          <button className="btn btn-outline" disabled={busy} onClick={() => void submit(null)}>按店铺默认</button>
          <Link href="/cockpit/campaigns">设置店铺默认</Link>
        </div>
      )}
      {estimate && <>
        {dirty && <p role="status">保存后按新选择重新测算</p>}
        <CampaignEstimate estimate={estimate} />
      </>}
    </div>
  );
}
