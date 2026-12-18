import type { Limits, Listing, Row, Voucher } from './cockpit-commerce-types';
export type { Limits, Listing, Row, Voucher } from './cockpit-commerce-types';
import { fail } from './cockpit-catalog';

export function afterVoucher(promo: number, v: Voucher) {
  if (promo < v.minimum) return promo;
  const reduction = v.percent ? Math.min(promo * v.percent, v.cap || Infinity) : v.amount;
  return Math.round(Math.max(0, promo - reduction));
}
export function preflight(d: Listing, m: Limits) {
  const rows = d.rows.filter((r) => r.enabled);
  if (!rows.length || rows.length > m.count) fail('启用 SKU 数量超过站点限制或尚未选品');
  if (
    !d.name ||
    Array.from(d.name).length < m.titleMin ||
    Array.from(d.name).length > m.titleMax ||
    !d.description ||
    d.description.length < m.descMin ||
    d.description.length > m.descMax
  )
    fail('标题或描述字数不符合目标站点要求');
  if (
    !Number.isSafeInteger(d.categoryId) ||
    d.categoryId <= 0 ||
    m.required.some(
      (id) => !d.attributes.some((a) => a.attribute_id === id && a.attribute_value_list?.length),
    )
  )
    fail('请补齐末级类目、必填属性与店铺物流');
  const tiers = rows[0].options.length;
  if (
    !tiers ||
    tiers > 2 ||
    rows.some(
      (r) => r.options.length !== tiers || r.options.some((v) => !v.trim() || v.length > m.optionMax),
    )
  )
    fail('规格必须为一至两层，选项名称须符合站点字数限制');
  if (
    new Set(rows.map((r) => JSON.stringify(r.options))).size !== rows.length ||
    new Set(rows.map((r) => r.sku)).size !== rows.length
  )
    fail('规格组合或商家 SKU 重复');
  if (!rows.some((r) => r.stock > 0)) fail('至少需要 1 个有库存的在售规格');
  for (const r of rows) {
    const validPrice = r.placeholder
      ? r.promo > 0 && r.promo <= r.original
      : r.promo > 0 && r.promo < r.original;
    const validStock = Number.isSafeInteger(r.stock) && (r.placeholder ? r.stock >= 0 : r.stock > 0);
    if (
      !r.sku?.trim() ||
      r.sku.length > 100 ||
      !Number.isFinite(r.original) ||
      !validPrice ||
      !validStock ||
      !Number.isSafeInteger(r.limit) ||
      r.limit < 0 ||
      !(Number(r.weight) > 0)
    )
      fail('请检查 ' + r.sku + ' 的编码、重量、库存、限购及原价折后价');
  }
  for (const key of ['original', 'promo'] as const) {
    const values = rows.map((r) => r[key]);
    if (Math.max(...values) / Math.min(...values) > m.ratio)
      fail('同链接价差超过 ' + m.ratio + ' 倍，请调价或拆分链接');
  }
  if (new Set(rows.map((r) => r.limit)).size > 1)
    fail('Shopee 同一商品的折扣限购须一致，请统一各规格限购数');
  return rows;
}
export function variation(rows: Row[], item_id: number, images: Record<string, string>, names?: string[]) {
  const options = rows[0].options.map((_, i) => [...new Set(rows.map((r) => r.options[i]))]);
  return {
    item_id,
    standardise_tier_variation: options.map((choices, i) => ({
      variation_name: names?.[i] || (i === 0 && options.length === 2 ? 'Model' : 'Package'),
      variation_id: 0,
      variation_group_id: 0,
      variation_option_list: choices.map((name) => {
        const image = images[rows.find((r) => r.options[i] === name)!.image];
        return {
          variation_option_name: name,
          variation_option_id: 0,
          ...(i === 0 && image ? { image_id: image } : {}),
        };
      }),
    })),
    model: rows.map((r) => ({
      tier_index: r.options.map((v, i) => options[i].indexOf(v)),
      model_sku: r.sku,
      original_price: r.original,
      seller_stock: [{ stock: r.stock }],
    })),
  };
}
