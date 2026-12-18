import { PlatformWriteError } from './shopee-client';
import type { CommerceStore } from './cockpit-catalog-store';
import { fail } from './cockpit-catalog';
import type { Voucher, VoucherPlan } from './cockpit-commerce-types';
import { voucherBody, voucherDetail, type Data, type Platform } from './cockpit-publish-platform';

export async function platformVouchers(platform: Pick<Platform, 'get'>) {
  const list: Data[] = [];
  for (let page = 1; page <= 100; page++) {
    const response = await platform.get('voucher/get_voucher_list', {
      status: 'all',
      page_no: page,
      page_size: 100,
    });
    if (response.voucher_list === null && !response.more && !response.has_next_page) response.voucher_list = [];
    if (!Array.isArray(response.voucher_list)) return fail('优惠券列表回读不完整');
    if (response.voucher_list.some((v: Data) => !Number.isSafeInteger(v?.voucher_id) || v.voucher_id <= 0))
      return fail('优惠券列表缺少平台编号');
    list.push(...response.voucher_list);
    if (!response.more && !response.has_next_page && response.voucher_list.length < 100) return list;
  }
  return fail('优惠券过多，请核对平台分页');
}

export function voucherDisabledReason(v: Data, now: number): string | undefined {
  if (Number(v.end_time) <= now / 1000 || ['expired','ended','cancelled'].includes(String(v.status ?? v.voucher_status).toLowerCase()))
    return '已结束';
  if (v.current_usage != null && v.usage_quantity != null && Number(v.current_usage) >= Number(v.usage_quantity))
    return '已领完';
  if (v.reward_type != null && ![1, 2].includes(Number(v.reward_type))) return '不抵扣商品金额';
}

export function voucherTerms(v: Data): Voucher {
  const percent = Number(v.reward_type ?? (v.percentage ? 2 : 1)) === 2;
  return {
    minimum: Number(v.min_basket_price) || 0,
    amount: percent ? 0 : Number(v.discount_amount) || 0,
    percent: percent ? Number(v.percentage) / 100 : 0,
    cap: percent ? Number(v.max_price) || 0 : 0,
  };
}

const numeric = (v: unknown) =>
  (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v)) && Number(v) >= 0;
function completeVoucher(v: Data) {
  const fields = ['voucher_type','reward_type','min_basket_price','usage_quantity','current_usage','start_time','end_time'];
  if (Number(v.reward_type) === 2) fields.push('percentage','max_price');
  if (Number(v.reward_type) === 1) fields.push('discount_amount');
  return typeof v.voucher_name === 'string' && v.voucher_name.trim() && fields.every(k => numeric(v[k])) &&
    v.end_time > 0 && Number(v.end_time) > Number(v.start_time) &&
    (Number(v.reward_type) !== 2 || (Number(v.percentage) > 0 && Number(v.percentage) <= 100));
}

export async function voucherForReceipt(p: Pick<Platform, 'get'>, id: number): Promise<Data> {
  const detail = await voucherDetail(p, id);
  if (completeVoucher(detail)) return detail;
  const listed = (await platformVouchers(p)).find(v => v.voucher_id === id);
  if (listed?.voucher_type != null && detail.voucher_type != null && listed.voucher_type !== detail.voucher_type)
    return fail('优惠券适用范围回读不一致');
  const voucher = { ...listed, ...detail, item_id_list: detail.item_id_list };
  if (!completeVoucher(voucher)) return fail('优惠券门槛、有效期间或用量回读不完整');
  return voucher;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function existingVouchers(platform: Pick<Platform, 'get'>) {
  const candidates: Data[] = [];
  const seen = new Set<number>();
  for (const listed of await platformVouchers(platform)) {
    if (seen.has(listed.voucher_id)) continue;
    seen.add(listed.voucher_id);
    if (listed.voucher_type != null && ![1, 2].includes(Number(listed.voucher_type))) continue;
    candidates.push(listed);
  }
  const hydrated = await mapLimit(candidates, 6, async (listed) => {
    if (completeVoucher(listed)) return listed;
    const detail = await voucherDetail(platform, listed.voucher_id);
    if (listed.voucher_type != null && detail.voucher_type != null && listed.voucher_type !== detail.voucher_type)
      return fail('优惠券适用范围回读不一致');
    return { ...listed, ...detail };
  });
  const coupons = [];
  const now = Date.now();
  for (const v of hydrated) {
    if (![1, 2].includes(Number(v.voucher_type))) {
      if (v.voucher_type == null) return fail('优惠券缺少适用范围');
      continue;
    }
    if (!completeVoucher(v)) return fail('优惠券门槛、有效期间或用量回读不完整');
    coupons.push({
      id: v.voucher_id as number, platformId: v.voucher_id as number, existing: true,
      name: String(v.voucher_name), scope: Number(v.voucher_type) === 1 ? 'shop' as const : 'group' as const,
      ...voucherTerms(v),
      start: Number(v.start_time), end: Number(v.end_time), quantity: Number(v.usage_quantity),
      currentUsage: Number(v.current_usage),
      disabledReason: voucherDisabledReason(v, now),
    });
  }
  return coupons;
}

export function boundVoucher(db: CommerceStore, shop: string, localId: number) {
  return localId > 0 ? localId : db.get<number>('phase-voucher/' + shop, String(localId));
}

/** Called only inside a confirmed publish/move with the shop lease held. */
export async function resolveVoucher(
  db: CommerceStore,
  shop: string,
  platform: Platform,
  id: number,
  plans: VoucherPlan[] | undefined,
  item: number,
  now: number,
) {
  const bound = boundVoucher(db, shop, id);
  if (bound) return bound;
  const plan = plans?.find((v) => v.id === id);
  if (!plan || plan.end <= now / 1000) return fail('优惠券计划已到期或缺少配置');
  const name = plan.name.slice(0, 50) + '-' + plan.token.slice(0, 12);
  const code = plan.token.slice(0, 5).toUpperCase();
  const matches = (await platformVouchers(platform)).filter((v) => v.voucher_name === name);
  if (matches.length > 1) return fail('多个平台券与同一计划匹配，请核对');
  const body = {
    ...voucherBody(name, code, plan.type, plan, now / 1000, [item]),
    start_time: platform.live ? Math.max(plan.start, Math.floor(now / 1000) + 60) : plan.start,
    end_time: plan.end,
  };
  if (body.end_time <= body.start_time) return fail('优惠券计划剩余时间不足');
  // Persist intent before creation. A lost response may take time to appear in the list.
  const intentKey = 'phase-voucher-pending/' + shop;
  let platformId: number = matches[0]?.voucher_id;
  if (!platformId) {
    if (db.get<boolean>(intentKey, String(id))) return fail('上次创建优惠券的结果待平台回读');
    db.put(intentKey, String(id), true);
    try {
      platformId = (await platform.post('voucher/add_voucher', body)).voucher_id;
    } catch (e) {
      if (e instanceof PlatformWriteError && !e.uncertain) db.put(intentKey, String(id), false);
      throw e;
    }
  }
  if (!Number.isSafeInteger(platformId) || platformId <= 0) return fail('未获得优惠券编号');
  const actual = await voucherDetail(platform, platformId);
  if (
    actual.voucher_name !== name ||
    actual.voucher_type !== plan.type ||
    actual.end_time !== plan.end ||
    Number(actual.min_basket_price) !== plan.voucher.minimum ||
    (plan.voucher.percent
      ? Number(actual.percentage) !== Number((plan.voucher.percent * 100).toFixed(6)) ||
        Number(actual.max_price) !== plan.voucher.cap
      : Number(actual.discount_amount) !== plan.voucher.amount)
  )
    return fail('优惠券类型、有效期或门槛优惠回读不一致');
  db.put('phase-voucher/' + shop, String(id), platformId);
  return platformId;
}
