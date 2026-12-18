import type { Voucher } from './cockpit-commerce-types';
import { fail } from './cockpit-catalog';
import { preflight, type Listing } from './cockpit-publish-matrix';
export type Data = Record<string, any>;
export interface Platform {
  readonly live?: boolean;
  get(path: string, query?: Data): Promise<Data>;
  post(path: string, body: Data | FormData): Promise<Data>;
}
export class ScheduledPromotion extends Error {
  constructor(readonly startsAt: number) { super('活动将在 ' + new Date(startsAt).toISOString() + ' 生效'); }
}
export function marketNumbers(lim: Data, settings?: {ratio?: number; count?: number}) {
  return {
    ratio: Number(lim.price_ratio_limit?.max_limit ?? lim.price_ratio_limit ?? settings?.ratio),
    count: Number(lim.model_count_limit?.max_limit ?? lim.model_count_limit ?? lim.model_number_limit?.max_limit ?? lim.max_model_count ?? settings?.count),
    optionMax: Number(lim.tier_variation_option_length_limit?.max_limit) || undefined,
  };
}
export async function marketSnapshot(
  platform: Platform,
  d: Listing,
  settings?: { ratio?: number; count?: number },
) {
  const [c, l, a, lim] = await Promise.all([
    platform.get('product/get_category', { language: 'en' }),
    platform.get('logistics/get_channel_list'),
    platform.get('product/get_attribute_tree', { category_id_list: d.categoryId, language: 'en' }),
    platform.get('product/get_item_limit', { category_id: d.categoryId }),
  ]);
  if (!c.category_list?.some((v: Data) => Number(v.category_id) === d.categoryId && v.has_children === false))
    fail('所选类目不在店铺可用范围');
  const logistics = enabledLogistics(l, d);
  if (
    (lim.dimension_limit?.dimension_mandatory && !d.dimension) ||
    (d.dimension &&
      ['package_length', 'package_width', 'package_height'].some((k) => !((d.dimension as Data)[k] > 0)))
  )
    fail('该类目需要有效包裹长宽高');
  if (
    lim.size_chart_limit?.size_chart_mandatory ||
    ['mandatory', 'flexible'].includes(String(lim.gtin_validation_rule || '').toLowerCase())
  )
    fail('该类目需要额外尺码表或 GTIN，当前发布单资料不足');
  const tree =
    a.list?.find((v: Data) => Number(v.category_id) === d.categoryId) ??
    a.attribute_tree?.find?.((v: Data) => Number(v.category_id) === d.categoryId);
  const attrs = tree?.attribute_tree ?? tree?.attribute_list ?? a.attribute_list;
  if (!Array.isArray(attrs)) fail('未能确认类目必填属性');
  for (const a of d.attributes) {
    const target = attrs.find((v: Data) => Number(v.attribute_id) === a.attribute_id);
    if (!target || !a.attribute_value_list.length) fail('请核对所选类目的必填项和选项');
    for (const v of a.attribute_value_list) {
      if (
        v.value_id
          ? !(target.attribute_value_list || target.value_list || []).some((x: Data) => Number(x.value_id ?? x.attribute_value_id) === v.value_id)
          : !v.original_value_name?.trim()
      )
        fail('属性值不属于所选类目或缺少自填值');
    }
  }
  const {ratio, count} = marketNumbers(lim, settings);
  if (!(ratio >= 1) || !Number.isSafeInteger(count) || count < 1)
    fail('站点价差倍数或 SKU 上限未知，请核实后设置 COCKPIT_MARKET_LIMITS');
  const rows = preflight(d, {
    ratio,
    count,
    titleMin: lim.item_name_length_limit?.min_limit ?? 1,
    titleMax: lim.item_name_length_limit?.max_limit ?? 120,
    descMin: lim.item_description_length_limit?.min_limit ?? 1,
    descMax: lim.item_description_length_limit?.max_limit ?? 3000,
    optionMax: lim.tier_variation_option_length_limit?.max_limit ?? 20,
    required: attrs.filter((x: Data) => x.mandatory || x.is_mandatory).map((x: Data) => Number(x.attribute_id)),
  });
  if (typeof lim.max_discount_percentage === 'number' && lim.max_discount_percentage > 0 &&
    rows.some(row => (1-row.promo/row.original)*100 > lim.max_discount_percentage + 1e-8))
    fail('规格减价超过平台返回的最大折扣');
  for (const row of rows)
    for (const [range, value] of [
      [lim.price_limit, row.original],
      [lim.stock_limit, row.stock],
      [lim.weight_limit, row.weight],
    ] as const) {
      if (range && (value! < range.min_limit || value! > range.max_limit))
        fail('商品价格、库存或重量超出店铺限制');
    }
  return { rows, logistics };
}

function enabledLogistics(result: Data, draft: Listing) {
  const channels: Data[] = result.logistics_channel_list?.filter((c: Data) => c.enabled === true) || [];
  if (!channels.length) fail('店铺尚无已开通物流');
  const parents = channels.filter((channel) => !channel.mask_channel_id || Number(channel.mask_channel_id) === 0);
  return (parents.length ? parents : channels).map((channel) => {
    const extras = channel.logistics_channel_id === draft.logisticId ? draft.logisticsExtras : undefined;
    if (channel.fee_type === 'SIZE_SELECTION' &&
        !channel.size_list?.some((s: Data) => s.size_id === extras?.size_id))
      fail('物流渠道缺少有效规格');
    if (channel.fee_type === 'CUSTOM_PRICE' && !(Number.isFinite(extras?.shipping_fee) && extras!.shipping_fee! >= 0))
      fail('物流渠道缺少运费');
    return { logistic_id: Number(channel.logistics_channel_id), enabled: true, ...extras };
  });
}

export async function discountItems(p: Platform, id: number, item: number) {
  for (let page = 1; page <= 100; page++) {
    const r = await p.get('discount/get_discount', { discount_id: id, page_no: page, page_size: 100 });
    const list = r.item_list;
    if (!Array.isArray(list)) fail('折扣详情回读不完整');
    const found = list.find((x: Data) => x.item_id === item);
    if (found || (!r.more && list.length < 100)) return found as Data | undefined;
  }
  fail('折扣商品列表过长，请核对活动');
}
export const voucherDetail = async (p: Pick<Platform, 'get'>, id: number) => {
  const r = await p.get('voucher/get_voucher', { voucher_id: id });
  const v = r.voucher ?? r;
  if (v.voucher_id !== id) fail('优惠券回读编号不一致');
  return v as Data;
};
export function voucherBody(
  name: string,
  code: string,
  type: number,
  d: { voucher: Voucher; quantity: number; duration?: number },
  now: number,
  items: number[],
) {
  if (
    !d.quantity ||
    !Number.isSafeInteger(d.quantity) ||
    d.quantity < 1 ||
    ![1, 2].includes(type) ||
    !Number.isFinite(d.voucher.minimum) ||
    d.voucher.minimum < 0 ||
    !(
      (d.voucher.percent > 0 && d.voucher.percent < 1 && d.voucher.cap > 0) ||
      (d.voucher.percent === 0 && d.voucher.amount > 0)
    )
  )
    fail('请补齐优惠券门槛、额度、封顶及发放数量');
  return {
    voucher_name: name,
    voucher_code: code,
    voucher_type: type,
    start_time: now + 60,
    end_time: now + 86400 * Math.min(179, Math.max(1, d.duration || 30)),
    usage_quantity: d.quantity,
    reward_type: d.voucher.percent ? 2 : 1,
    min_basket_price: d.voucher.minimum,
    ...(d.voucher.percent
      ? { percentage: Number((d.voucher.percent * 100).toFixed(6)), max_price: d.voucher.cap }
      : { discount_amount: d.voucher.amount }),
    display_channel_list: [1],
    ...(type === 2 ? { item_id_list: items } : {}),
  };
}
