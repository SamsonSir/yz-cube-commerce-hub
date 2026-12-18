import { ForbiddenException, HttpException } from '@nestjs/common';
import { fail } from './cockpit-catalog';
import type { Platform, Data } from './cockpit-publish-platform';
import { PlatformWriteError } from './shopee-client';
import type { Shops } from './shops';

export type WritePurpose = 'publish' | 'optimize' | 'marketing';

const campaignCreation = [
  'discount/add_discount', 'discount/add_discount_item', 'discount/update_discount_item',
  'voucher/add_voucher', 'voucher/update_voucher', 'add_on_deal/add_add_on_deal',
  'add_on_deal/add_add_on_deal_main_item', 'add_on_deal/add_add_on_deal_sub_item',
];
const publishWrites = [
  'media_space/upload_image',
  'product/add_item',
  'product/init_tier_variation',
  'product/unlist_item',
  ...campaignCreation,
];
const writes: Record<WritePurpose, ReadonlySet<string>> = {
  publish: new Set(publishWrites),
  marketing: new Set([...campaignCreation,
    'discount/delete_discount_item', 'discount/end_discount', 'voucher/end_voucher',
    'add_on_deal/update_add_on_deal', 'add_on_deal/delete_add_on_deal_main_item',
    'add_on_deal/delete_add_on_deal_sub_item', 'add_on_deal/end_add_on_deal',
  ]),
  optimize: new Set(['media_space/upload_image', 'product/update_item']),
};

export function assertLiveWrite() {
  if (process.env.COCKPIT_COMMERCE_LIVE_WRITE !== 'true') throw new ForbiddenException('真实上架未开启');
}

export function allowedCommerceShopIds(): Set<string> | null {
  const raw = process.env.COCKPIT_COMMERCE_SHOP_IDS?.trim();
  if (!raw || raw === '*') return null;
  return new Set(raw.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean));
}

export async function commerceConnections(shops: Pick<Shops, 'list'>) {
  const app = process.env.COCKPIT_ORDER_APP_ID;
  if (!app) return [];
  const allowlist = allowedCommerceShopIds();
  const rows = (await shops.list()).filter(
    (row) =>
      row.appId === app &&
      row.environment === 'live' &&
      row.region === 'PH' &&
      row.status === 'CONNECTED' &&
      /^\d{1,15}$/.test(row.shopId) &&
      (!allowlist || allowlist.has(row.shopId)),
  );
  const byShop = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (!byShop.has(row.shopId)) byShop.set(row.shopId, row);
  }
  return [...byShop.values()];
}

export async function commerceConnection(shops: Pick<Shops, 'list'>, shop: string) {
  const app = process.env.COCKPIT_ORDER_APP_ID;
  if (!app || !/^\d{1,15}$/.test(shop))
    return fail('请配置菲律宾店铺编号和商品应用授权');
  const allowlist = allowedCommerceShopIds();
  if (allowlist && !allowlist.has(shop))
    return fail('当前店铺不在允许的菲律宾店铺范围内');
  const found = (await shops.list()).filter(
    (row) =>
      row.appId === app &&
      row.environment === 'live' &&
      row.shopId === shop &&
      row.region === 'PH' &&
      row.status === 'CONNECTED',
  );
  if (found.length !== 1) return fail('当前菲律宾店铺缺少有效的商品应用授权');
  return found[0];
}

function normalized(path: string, value: Data): Data {
  if (
    path !== 'product/get_model_list' ||
    value.standardise_tier_variation ||
    !Array.isArray(value.tier_variation)
  )
    return value;
  return {
    ...value,
    standardise_tier_variation: value.tier_variation.map((tier: Data) => ({
      variation_name: tier.name,
      variation_option_list: tier.option_list?.map((o: Data) => ({
        variation_option_name: o.option,
        image_id: o.image?.image_id || o.image_id || undefined,
      })),
    })),
  };
}

/** The connection is resolved by the server for every operation. Callers cannot specify an app or URL. */
export function liveCommercePlatform(
  shops: Pick<Shops, 'list' | 'read' | 'write' | 'readWithoutRefresh'>,
  shop: string,
  actor: string,
  purpose?: WritePurpose,
  strictlyGet = false,
): Platform {
  return {
    live: true,
    async get(path, query = {}) {
      if (!/^(?:product|logistics|discount|voucher|add_on_deal|shop)\/get_[a-z_]+$/.test(path))
        throw new ForbiddenException('商品工作台读取范围无此接口');
      const { id } = await commerceConnection(shops, shop);
      const args = Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)]));
      const data = strictlyGet
        ? await shops.readWithoutRefresh(id, '/api/v2/' + path, args)
        : await shops.read(id, actor, '/api/v2/' + path, args);
      return normalized(path, data as Data);
    },
    async post(path, body) {
      try {
        assertLiveWrite();
        if (strictlyGet || !actor || !purpose || !writes[purpose]?.has(path))
          throw new ForbiddenException('请在页面确认本次操作');
        const { id } = await commerceConnection(shops, shop).catch((error) => {
          throw new PlatformWriteError(false, error instanceof HttpException ? error.message : '店铺授权读取失败');
        });
        return (await shops.write(id, actor, '/api/v2/' + path, body)) as Data;
      } catch (e) {
        // A local refusal cannot have reached Shopee. Do not mark a create as ambiguous.
        if (e instanceof HttpException) throw new PlatformWriteError(false, e.message);
        throw e;
      }
    },
  };
}

/** Verified per-shop values can fill fields which a market omits from get_item_limit. */
export function configuredMarketLimits(shop: string): { ratio?: number; count?: number } {
  const raw = process.env.COCKPIT_MARKET_LIMITS;
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    const value = parsed[shop] ?? parsed['*'] ?? parsed.PH;
    if (value === undefined) return {};
    if (
      (value.ratio !== undefined && !(typeof value.ratio === 'number' && value.ratio >= 1)) ||
      (value.count !== undefined && !(Number.isSafeInteger(value.count) && value.count > 0))
    )
      throw new Error();
    return { ratio: value.ratio, count: value.count };
  } catch {
    return fail('请核对 COCKPIT_MARKET_LIMITS 中当前店铺的价差倍数和规格数');
  }
}
