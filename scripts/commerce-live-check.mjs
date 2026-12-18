import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const unresolved = '需核实';
function range(value) {
  return value?.min_limit != null && value?.max_limit != null
    ? value.min_limit + '–' + value.max_limit
    : unresolved;
}
function limit(value) {
  const n = value?.max_limit ?? value;
  return Number.isFinite(n) ? String(n) : unresolved;
}

/** A read-only object is the sole dependency. No generic URL, request body, refresh or write method. */
export async function checkCommerce(get, categories) {
  const rows = [];
  let failed = false;
  const row = (项目, 依据, 结果) => rows.push({ 项目, 依据, 结果 });
  async function read(path, query = {}) {
    try {
      return await get(path, query);
    } catch {
      failed = true;
      row('读取失败', path, '请核对生产授权、权限和连接后重跑');
      return null;
    }
  }
  for (const id of categories.length ? categories : [null]) {
    const path = 'product/get_item_limit';
    const data = await read(path, id ? { category_id: id } : {});
    const section = id ? '（类目 ' + id + '）' : '';
    row('标题字数' + section, path, range(data?.item_name_length_limit));
    row('描述字数' + section, path, range(data?.item_description_length_limit));
    row(
      '规格数上限' + section,
      path,
      limit(data?.model_count_limit ?? data?.model_number_limit ?? data?.max_model_count),
    );
    row('规格价差倍数' + section, path, limit(data?.price_ratio_limit));
    row(
      '最大减价' + section,
      path,
      data?.max_discount_percentage != null
        ? String(data.max_discount_percentage) + '%（max_discount_percentage）'
        : unresolved,
    );
    const attrsPath = 'product/get_attribute_tree';
    if (id) {
      const result = await read(attrsPath, { category_id_list: id, language: 'en' });
      const tree = (result?.list ?? result?.attribute_tree)?.find?.((r) => Number(r.category_id) === id);
      const attrs = tree?.attribute_tree ?? tree?.attribute_list ?? result?.attribute_list;
      row(
        '必填属性' + section,
        attrsPath,
        Array.isArray(attrs)
          ? attrs
              .filter((a) => a.mandatory || a.is_mandatory)
              .map((a) => String(a.original_attribute_name || a.display_attribute_name || a.attribute_id))
              .join('、') || '无'
          : unresolved,
      );
    } else row('目标类目必填项', attrsPath, '需核实，请传入目标叶子类目编号');
  }
  const logPath = 'logistics/get_channel_list';
  const channels = (await read(logPath))?.logistics_channel_list;
  row(
    '已开通物流',
    logPath,
    Array.isArray(channels)
      ? channels
          .filter((c) => c.enabled === true)
          .map((c) => String(c.logistics_channel_name || c.logistics_channel_id))
          .join('、') || '无'
      : unresolved,
  );
  const activeDiscounts = new Set();
  const now = Math.floor(Date.now() / 1000);
  for (const [name, path, list, field, filter] of [
    [
      '已有折扣活动',
      'discount/get_discount_list',
      'discount_list',
      'discount_name',
      { discount_status: 'all' },
    ],
    ['已有优惠券', 'voucher/get_voucher_list', 'voucher_list', 'voucher_name', { status: 'all' }],
  ]) {
    const names = [];
    let complete = false;
    for (let page = 1; page <= 100; page++) {
      const data = await read(path, { ...filter, page_no: page, page_size: 100 });
      if (!Array.isArray(data?.[list])) break;
      if (list === 'discount_list')
        for (const d of data[list]) {
          if (
            Number.isSafeInteger(d.discount_id) &&
            (d.status === 'ongoing' ||
              d.discount_status === 'ongoing' ||
              (d.start_time <= now && d.end_time > now))
          )
            activeDiscounts.add(d.discount_id);
        }
      names.push(...data[list].map((r) => String(r[field] || r.discount_id || r.voucher_id)));
      if (!data.more && !data.has_next_page && data[list].length < 100) {
        complete = true;
        break;
      }
    }
    if (!complete) failed = true;
    row(
      name,
      path,
      complete
        ? names.length + ' 项' + (names.length ? ' · ' + names.join('、') : '')
        : '需核实，列表未完整回读',
    );
  }
  row('太空人 2MP / 3MP 编码', '库内标签与实物', '待运营核对：目录顺序对应 YZ3CTKRQ01-L / YZ3CQ01-L');
  row('Q20 1080P / 2K / 4K 编码', '库内标签与实物', '请核对三个分辨率对应的商家编码');
  row('灯泡延长线与 16GB 内存卡图片', '商品库及实物', '请核对 3 米、10 米线的编码和图片，以及 16GB 卡的实际编码和独立图片');
  const seen = new Map(),
    overlap = new Set();
  if (activeDiscounts.size > 1)
    for (const id of activeDiscounts) {
      for (let page = 1; page <= 100; page++) {
        const data = await read('discount/get_discount', { discount_id: id, page_no: page, page_size: 100 });
        if (!Array.isArray(data?.item_list)) {
          failed = true;
          break;
        }
        for (const item of data.item_list) {
          if (!Number.isSafeInteger(item.item_id)) continue;
          if (seen.has(item.item_id) && seen.get(item.item_id) !== id) overlap.add(item.item_id);
          seen.set(item.item_id, id);
        }
        if (!data.more && !data.has_next_page && data.item_list.length < 100) break;
        if (page === 100) failed = true;
      }
    }
  row(
    '同一商品同时参加两个折扣活动',
    '当前生效活动的商品列表',
    overlap.size
      ? '观察到 ' + overlap.size + ' 件商品同时出现在两个生效活动；具体可报名条件仍需核实'
      : '本次读取未发现同时参与的商品；是否允许重叠仍需核实 PH 活动规则',
  );
  return { rows, failed };
}

export function runtimeRequire(root = new URL('../', import.meta.url)) {
  for (const prefix of ['api/', 'apps/api/']) {
    if (existsSync(new URL(prefix + 'dist/cockpit-commerce-live.js', root)))
      return createRequire(new URL(prefix + 'package.json', root));
  }
  throw new Error('缺少已构建的驾驶舱 API');
}

async function main() {
  if (process.env.NODE_ENV !== 'production' || process.env.COCKPIT_OFFLINE === 'true')
    throw new Error('请使用生产环境配置运行，只读核实不接受离线模式');
  const ids = (process.argv.slice(2).join(',') || process.env.COCKPIT_COMMERCE_CATEGORY_IDS || '')
    .split(',')
    .filter(Boolean);
  if (ids.some((v) => !/^[1-9]\d{0,12}$/.test(v)))
    throw new Error('目标叶子类目编号必须为正整数，用逗号或空格分开');
  const require = runtimeRequire();
  require('reflect-metadata');
  const { Database } = require('./dist/database');
  const { Config } = require('./dist/config');
  const { Shops } = require('./dist/shops');
  const { ShopeeClient } = require('./dist/shopee-client');
  const { liveCommercePlatform, commerceConnection } = require('./dist/cockpit-commerce-live');
  const db = new Database();
  try {
    const shops = new Shops(db, new Config(), new ShopeeClient());
    const shopId = process.env.COCKPIT_COMMERCE_SHOP_ID || '';
    await commerceConnection(shops, shopId);
    const platform = liveCommercePlatform(shops, shopId, 'commerce-read-check', undefined, true);
    const { rows, failed } = await checkCommerce(platform.get, [...new Set(ids.map(Number))]);
    console.table(rows);
    if (failed) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('只读核实未完成。请核对已构建 API、数据库、生产配置、店铺授权及类目编号。');
    process.exitCode = 1;
  });
}
