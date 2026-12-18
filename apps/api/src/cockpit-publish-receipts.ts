import type { DiscountReceipt, Job, VoucherReceipt } from './cockpit-commerce-types';
import { fail } from './cockpit-catalog';
import { discountItems, type Data, type Platform } from './cockpit-publish-platform';
import { voucherDisabledReason, voucherForReceipt, voucherTerms } from './cockpit-publish-voucher';
import { afterVoucher } from './cockpit-publish-matrix';

export async function writeDiscount(
  platform: Platform, job: Job, id: number,
): Promise<DiscountReceipt[]> {
  const item = job.item!;
  const rows = job.draft.rows.filter((row) => row.enabled);
  const models = rows.map((row) => ({
    model_id: job.models[row.sku],
    model_promotion_price: row.promo,
  }));
  let actual = await discountItems(platform, id, item);
  if (!actual) {
    const response = await platform.post('discount/add_discount_item', {
      discount_id: id,
      item_list: [{ item_id: item, purchase_limit: rows[0].limit, model_list: models }],
    });
    if (response.error_list?.length) fail('折扣活动拒绝商品，请检查价格与活动冲突');
    actual = await discountItems(platform, id, item);
  }
  if (!actual || actual.purchase_limit !== rows[0].limit || actual.model_list?.length !== rows.length)
    fail('折扣规格数量或限购回读不一致');
  return rows.map((row) => {
    const model = actual!.model_list.find((m: Data) => m.model_id === job.models[row.sku]);
    if (!model || model.model_promotion_price !== row.promo)
      fail('规格 ' + row.sku + ' 折扣价回读不一致');
    return { modelId: model.model_id, sku: row.sku, promo: model.model_promotion_price };
  });
}

export async function syncVoucher(
  platform: Platform, id: number, item: number, include: boolean,
  expected: Record<string, number[]>, save: () => void, initial?: Data, now = Date.now(), expectedType?: number,
): Promise<VoucherReceipt & {disabledReason?:string}> {
  let voucher = initial ?? await voucherForReceipt(platform, id);
  if (![1, 2].includes(voucher.voucher_type)) fail('平台券类型未知');
  if (expectedType && voucher.voucher_type !== expectedType) fail('优惠券适用范围回读不一致');
  if (voucher.voucher_type === 2 && (!include || !voucherDisabledReason(voucher, now))) {
    if (!Array.isArray(voucher.item_id_list)) fail('缺少原券商品清单，无法更新');
    const before: number[] = voucher.item_id_list;
    // Keep the read-before-write evidence across a lost response or process restart.
    const preserved = [...new Set([...(expected[id] || []), ...before].filter((v) => v !== item))];
    expected[id] = preserved;
    save();
    if (!preserved.every((v) => before.includes(v))) fail('商品券回读缺少原有商品');
    if (before.includes(item) !== include) {
      await platform.post('voucher/update_voucher', {
        voucher_id: id, item_id_list: include ? [...preserved, item] : preserved,
      });
      voucher = await voucherForReceipt(platform, id);
    }
    if (voucher.voucher_type !== 2 || !Array.isArray(voucher.item_id_list) ||
        voucher.item_id_list.includes(item) !== include ||
        !preserved.every((v) => voucher.item_id_list.includes(v)))
      fail('商品券回读与原有商品或本次变更不一致');
  }
  const disabledReason = voucherDisabledReason(voucher, now);
  return {
    id, type: voucher.voucher_type,
    ...(disabledReason ? {disabledReason} : {}),
    ...(voucher.voucher_type === 2 ? { itemIds: voucher.item_id_list as number[] } : {}),
    terms: voucherTerms(voucher),
  };
}

export function buyerPrices(job: Job, vouchers: VoucherReceipt[]) {
  return Object.fromEntries(job.draft.rows.filter(row => row.enabled).map(row => {
    const price = job.receipts?.discount ? row.promo : row.original;
    return [row.sku, Math.min(price, ...vouchers.map(v => afterVoucher(price, v.terms)))];
  }));
}

export function publishProgress(job: Job) {
  const stages = ['discount','voucher','gift','addon','done'];
  const stage = stages.includes(job.step) ? stages.indexOf(job.step) + 2 : 1;
  const names = ['上架', job.receipts?.skipped?.discount ?? '设折扣', job.receipts?.skipped?.voucher ?? '加优惠券',
    job.receipts?.skipped?.gift ?? '加赠品', job.receipts?.skipped?.addon ?? '设加购'];
  return names.map((name, index) => {
    const step = index + 1;
    const state = step < stage ? 'done' : step > stage ? 'pending' : job.status;
    const number = ['①', '②', '③', '④', '⑤'][index];
    return {
      step, name, state,
      message: state === 'failed' ? number + name + '失败 · ' + job.error : '',
      retryLabel: state === 'failed' ? '重试第' + number + '步' : '',
    };
  });
}
