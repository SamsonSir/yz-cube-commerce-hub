import { BadRequestException } from '@nestjs/common';

const integerDefaults = {
  minImp: 1000,
  minDays: 7,
  ctrDrop: 30,
  minClicks: 50,
  backDrop: 15,
  titleGap: 14,
};
export type Criteria = typeof integerDefaults & { noOrderSpend?: number | null };
export const optimizationDefaults: Criteria = { ...integerDefaults, noOrderSpend: null };
export type Totals = { imp: number; clk: number; orders: number; spend: number; gmv: number };
export type Day = Totals & { date: string; advertised: boolean; incomplete?: boolean };
export type Variable = 'hero' | 'title';
export type Judgment = {
  status: 'todo' | 'review' | 'watch' | 'wait' | 'ok';
  reason: string;
  issue?: 'lowimp' | 'ctr' | 'cvr';
  changePct?: number | null;
  verdict?: 'better' | 'worse' | 'same' | 'unknown';
};
export const dayMs = 86400000;
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const manilaDay = (ms: number) => isoDay(ms + 8 * 3600000);
export const dayOffset = (day: string, offset: number) => isoDay(Date.parse(day) + offset * dayMs);
export const emptyTotals = (): Totals => ({ imp: 0, clk: 0, orders: 0, spend: 0, gmv: 0 });
export function totals(rows: Totals[]) {
  const value = emptyTotals();
  for (const row of rows) for (const k of Object.keys(value) as (keyof Totals)[]) value[k] += row[k];
  return value;
}
export function ratios(t: Totals) {
  return {
    ctr: t.imp ? (t.clk / t.imp) * 100 : null,
    cpc: t.clk ? t.spend / t.clk : null,
    roas: t.spend ? t.gmv / t.spend : null,
    cvr: t.clk ? (t.orders / t.clk) * 100 : null,
  };
}
export function criteria(value: unknown): Criteria {
  if (!value || typeof value !== 'object') throw new BadRequestException('请填写优化标准');
  const rule = { ...optimizationDefaults };
  for (const k of Object.keys(integerDefaults) as (keyof typeof integerDefaults)[]) {
    const n = (value as Criteria)[k];
    if (
      !Number.isSafeInteger(n) ||
      n < 1 ||
      n > { minImp: 10000000, minDays: 14, ctrDrop: 100, minClicks: 1000000, backDrop: 100, titleGap: 365 }[k]
    )
      throw new BadRequestException('优化标准超出有效范围');
    rule[k] = n;
  }
  const spend = (value as Criteria).noOrderSpend;
  if (spend != null && (!Number.isFinite(spend) || spend <= 0))
    throw new BadRequestException('花费线须为正数或留空');
  rule.noOrderSpend = spend ?? null;
  return rule;
}
export type Comparison = { before: Totals; after: Totals; days: number; from: string; through: string };
export function evaluateOpt(
  t: Totals,
  days: number,
  peer: number | null,
  profit: number | null,
  rule: Criteria,
  review?: Comparison,
  snoozed = false,
): Judgment {
  if (review) {
    if (review.days < rule.minDays && review.after.imp < rule.minImp)
      return { status: 'watch', reason: '改动后 ' + review.after.imp + ' 次曝光 · ' + review.days + ' 天' };
    const base = ratios(review.before).ctr,
      now = ratios(review.after).ctr;
    const delta = base && now !== null ? Number(((now / base - 1) * 100).toFixed(8)) : null;
    const verdict =
      delta === null ? 'unknown' : delta <= -rule.backDrop ? 'worse' : delta >= 5 ? 'better' : 'same';
    return {
      status: 'review',
      reason:
        verdict === 'unknown'
          ? '暂无可比点击率'
          : verdict === 'worse'
            ? '改完变差了'
            : verdict === 'better'
              ? '改完变好了'
              : '差不多',
      verdict,
      changePct: delta,
    };
  }
  if (snoozed) return { status: 'wait', reason: '已选先不管，7 天后再提醒' };
  if (days >= 14 && t.imp < rule.minImp) return { status: 'todo', issue: 'lowimp', reason: '曝光太少' };
  if (days < rule.minDays || t.imp < rule.minImp)
    return { status: 'wait', reason: '数据还不够 · ' + t.imp + ' 次曝光 · ' + days + ' 天' };
  if (peer !== null && (ratios(t).ctr ?? 0) < peer * (1 - rule.ctrDrop / 100))
    return { status: 'todo', issue: 'ctr', reason: '点击差' };
  const highSpend = rule.noOrderSpend != null ? t.spend >= rule.noOrderSpend : profit !== null && t.spend > 0 && t.spend > profit;
  if (!t.orders && (t.clk >= rule.minClicks || highSpend))
    return { status: 'todo', issue: 'cvr', reason: '点了不买' };
  return { status: 'ok', reason: '正常' };
}
export function cooldown(
  history: { what: Variable; at: number }[],
  what: Variable,
  rule: Criteria,
  now: number,
) {
  return Math.max(
    0,
    ...history.map((h) =>
      Math.ceil(
        (h.at + (what === 'title' && h.what === 'title' ? Math.max(7, rule.titleGap) : 7) * dayMs - now) /
          dayMs,
      ),
    ),
  );
}
