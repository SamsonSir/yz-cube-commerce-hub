import { ServiceUnavailableException } from '@nestjs/common';
import { type Platform } from './cockpit-publish-platform';
import type { Shops } from './shops';
import type { CockpitCollector } from './cockpit-collector';
import type { Commerce } from './cockpit-commerce';
import { type Day, totals, emptyTotals, dayOffset } from './cockpit-optimization-rules';

export type Item = {
  id: number;
  title: string;
  category: string;
  images: string[];
  urls: string[];
  sku: string;
  weight?: number | null;
  price: number | null;
  original?: number;
  hasModel?: boolean;
  models?: { id: number; name: string; sku: string; price?: number | null; stock: number | null }[];
};
export type Report = { through: string; items: Item[]; days: Record<string, Day[]> };
export function parseItem(raw: Record<string, any>): Item {
  if (!Number.isSafeInteger(raw.item_id) || !raw.item_name)
    throw new ServiceUnavailableException('商品详情未读全');
  const w = Number(raw.weight);
  return {
    id: raw.item_id,
    title: raw.item_name,
    category: String(raw.category_id || ''),
    images: raw.image?.image_id_list || [],
    urls: raw.image?.image_url_list || [],
    sku: raw.item_sku || '',
    weight: Number.isFinite(w) && w > 0 ? w : null,
    original: raw.price_info?.[0]?.original_price ?? raw.original_price,
    hasModel: raw.has_model,
    price: raw.price_info?.[0]?.current_price ?? null,
  };
}
export async function oneItem(platform: Platform, id: number) {
  const reply = await platform.get('product/get_item_base_info', { item_id_list: String(id) });
  const raw = reply.item_list?.find((i: any) => i.item_id === id);
  if (!raw || raw.item_status !== 'NORMAL')
    throw new ServiceUnavailableException('商品已下架或平台未返回在售商品');
  return parseItem(raw);
}
export async function inventory(platform: Platform, includeModels = false) {
  const items: Item[] = [],
    ids = new Set<number>();
  let offset = 0;
  for (let page = 0; page < 1000; page++) {
    const result = await platform.get('product/get_item_list', {
      item_status: 'NORMAL',
      offset,
      page_size: 100,
    });
    if (!Array.isArray(result.item)) throw new ServiceUnavailableException('在售商品列表未读全');
    const batch: number[] = result.item.map((x: any) => x.item_id);
    if (new Set(batch).size !== batch.length || batch.some((id) => !Number.isSafeInteger(id) || ids.has(id)))
      throw new ServiceUnavailableException('在售商品分页重复');
    batch.forEach((id) => ids.add(id));
    for (let i = 0; i < batch.length; i += 50) {
      const chunk = batch.slice(i, i + 50);
      const r = await platform.get('product/get_item_base_info', { item_id_list: chunk.join(',') });
      if (
        !Array.isArray(r.item_list) ||
        r.item_list.length !== chunk.length ||
        !chunk.every((id) => r.item_list.some((x: any) => x.item_id === id))
      )
        throw new ServiceUnavailableException('商品基础资料未读全');
      const parsed = r.item_list.filter((x: any) => x.item_status === 'NORMAL').map(parseItem);
      if (includeModels) {
        for (const item of parsed) {
          if (item.hasModel === false) {
            item.models = [];
            continue;
          }
          const reply = await platform.get('product/get_model_list', { item_id: item.id });
          item.models = (reply.model || []).map((m: any) => ({
            id: Number(m.model_id),
            name: String(m.model_name || ''),
            sku: String(m.model_sku || ''),
            price: Number.isFinite(Number(m.price_info?.[0]?.current_price ?? m.price_info?.[0]?.original_price))
              ? Number(m.price_info?.[0]?.current_price ?? m.price_info?.[0]?.original_price)
              : item.price ?? null,
            stock: Number.isFinite(m.stock_info_v2?.summary_info?.total_available_stock)
              ? Number(m.stock_info_v2.summary_info.total_available_stock)
              : null,
          }));
        }
      }
      items.push(...parsed);
    }
    if (!result.has_next_page) return items;
    if (!Number.isSafeInteger(result.next_offset) || result.next_offset <= offset) break;
    offset = result.next_offset;
  }
  throw new ServiceUnavailableException('商品分页未读完');
}
const metric = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
export function adDay(r: Record<string, unknown>, date: string): Day {
  const imp = metric(r.impression ?? r.impressions),
    clk = metric(r.clicks ?? r.click),
    orders = metric(r.broad_order ?? r.broad_orders ?? r.broad_conversions),
    spend = metric(r.expense),
    gmv = metric(r.broad_gmv);
  if (imp === null || clk === null || orders === null || spend === null || gmv === null)
    throw new ServiceUnavailableException('广告商品报表缺少曝光、点击、订单、花费或销售额');
  return { date, advertised: true, imp, clk, orders, spend, gmv };
}
export async function loadReport(
  s: Commerce,
  through: string,
  shops?: Shops,
  collector?: CockpitCollector,
): Promise<Report> {
  const items = await inventory(s.platform(s.shop));
  const days: Report['days'] = {};
  for (const p of items) days[p.id] = [];
  if (!items.length) return { through, items, days };
  if (s.simulated) {
    for (const item of items)
      for (let n = 13; n >= 0; n--) {
        const high = item.id % 3 === 1,
          low = item.id % 3 === 2;
        days[item.id].push({
          date: dayOffset(through, -n),
          advertised: true,
          imp: low ? 35 : 300,
          clk: high ? 14 : 4,
          orders: high ? 1 : 0,
          spend: high ? 40 : low ? 20 : 55,
          gmv: high ? 590 : 0,
        });
      }
    return { through, items, days };
  }
  if (!collector || !shops) throw new ServiceUnavailableException('店铺广告读取未配置');
  const conns = (await shops.list()).filter(
    (c) =>
      c.shopId === s.shop &&
      c.environment === 'live' &&
      c.region === 'PH' &&
      c.status === 'CONNECTED' &&
      c.appId === process.env.COCKPIT_ADS_APP_ID,
  );
  if (conns.length !== 1) throw new ServiceUnavailableException('请为目标店铺指定唯一的有效广告授权');
  const ads = conns[0],
    kind = 'opt-ad-day/' + s.shop + '/' + ads.id;
  for (let n = 13; n >= 0; n--) {
    const date = dayOffset(through, -n);
    // Orders and ad-attributed sales can arrive after the day closes.
    const saved = s.db.get<{ through: string; values: Record<string, Day> }>(kind, date);
    let values = saved?.through === through ? saved.values : undefined;
    if (!values) {
      const data = await collector.productAdDay(ads, date).catch(() => {
        throw new ServiceUnavailableException(date + ' 商品广告数据未读全，请核对广告授权与商品明细');
      });
      values = {};
      for (const entry of data) {
        if (!Number.isSafeInteger(entry.id)) throw new ServiceUnavailableException('广告商品明细未读全');
        if (values[entry.id]?.incomplete) continue;
        try {
          if (!entry.report) throw new ServiceUnavailableException('商品报表未读全');
          const point = adDay(entry.report, date),
            prev = values[entry.id];
          values[entry.id] = prev ? { ...point, ...totals([prev, point]) } : point;
        } catch (error) {
          if (!(error instanceof ServiceUnavailableException)) throw error;
          values[entry.id] = { date, advertised: false, incomplete: true, ...emptyTotals() };
        }
      }
      s.db.put(kind, date, { through, values });
    }
    for (const p of items) days[p.id].push(values[p.id] || { date, advertised: false, ...emptyTotals() });
  }
  return { through, items, days };
}
