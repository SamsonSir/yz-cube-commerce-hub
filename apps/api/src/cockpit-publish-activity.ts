import { fail } from './cockpit-catalog';
import type { CommerceStore } from './cockpit-catalog-store';
import type { DiscountPlan } from './cockpit-commerce-types';
import { PlatformWriteError } from './shopee-client';
import { ScheduledPromotion, type Platform, type Data } from './cockpit-publish-platform';

export async function platformDiscounts(p: Platform) {
  const list: Data[] = [];
  for (let page = 1; page <= 100; page++) {
    const response = await p.get('discount/get_discount_list', {
      discount_status: 'all',
      page_no: page,
      page_size: 100,
    });
    if (response.discount_list === null && !response.more && !response.has_next_page) response.discount_list = [];
    if (!Array.isArray(response.discount_list)) fail('折扣活动列表回读不完整');
    list.push(...response.discount_list);
    if (!response.more && !response.has_next_page && response.discount_list.length < 100) return list;
  }
  return fail('折扣活动过多，请核对平台分页');
}

export async function checkDiscount(p: Platform, id: number, now: number) {
  const activity = await p.get('discount/get_discount', { discount_id: id, page_no: 1, page_size: 1 });
  if (activity.discount_id !== id || activity.end_time <= now / 1000)
    fail('请选当前时段可用的折扣活动');
  if (activity.start_time > now / 1000) throw new ScheduledPromotion(activity.start_time * 1000);
}

export function boundDiscount(db: CommerceStore, shop: string, localId: number) {
  return localId > 0 ? localId : (db.get<number>('phase-discount/' + shop, String(localId)) ?? null);
}

// The shop lease is held by the caller. A marker survives a missing create receipt or restart.
export async function resolveDiscount(
  db: CommerceStore,
  shop: string,
  p: Platform,
  localId: number,
  plan: DiscountPlan | undefined,
  now: number,
) {
  const bound = boundDiscount(db, shop, localId);
  if (bound) return bound;
  if (!plan || plan.id !== localId || localId >= 0 || !plan.token) return fail('请选择目标组折扣活动');
  if (plan.start > now / 1000 || plan.end <= now / 1000) return fail('请选当前时段可用的折扣活动');
  const name = plan.name.slice(0, 64) + '-' + plan.token.slice(0, 12);
  const matches = (await platformDiscounts(p)).filter((row) => row.discount_name === name);
  if (matches.length > 1) return fail('多个平台活动与同一计划匹配，请核对');
  const kind = 'phase-discount-intent/' + shop;
  const pending = db.get<{start:number; sent:boolean}>(kind,String(localId));
  const start = pending?.start ?? (p.live ? Math.max(plan.start, Math.floor(now / 1000) + 60) : plan.start);
  if (start >= plan.end) return fail('折扣活动计划剩余时间不足');
  let id: number = matches[0]?.discount_id;
  if (!id) {
    if (pending?.sent) return fail('上次创建折扣活动的结果待平台回读');
    db.put(kind,String(localId),{start,sent:true});
    try {
      id = (await p.post('discount/add_discount',{discount_name:name,start_time:start,end_time:plan.end})).discount_id;
    } catch (error) {
      if (error instanceof PlatformWriteError && !error.uncertain) db.put(kind,String(localId),null);
      throw error;
    }
  }
  if (!Number.isSafeInteger(id) || id < 1) return fail('未获得折扣活动编号');
  const check = await p.get('discount/get_discount', { discount_id: id, page_no: 1, page_size: 1 });
  if (
    check.discount_id !== id ||
    check.discount_name !== name ||
    check.start_time !== start ||
    check.end_time !== plan.end
  )
    fail('折扣活动编号、名称或时间回读不一致');
  db.put('phase-discount/' + shop, String(localId), id);
  return id as number;
}
