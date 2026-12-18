import * as xlsx from '@e965/xlsx';
import { fail, kilograms, storageBaseFamily } from './cockpit-catalog';

export type SheetFigures = {
  reference: string;
  flash: number;
  afterVoucher?: number;
  feeRate?: number;
  margin?: number;
};
export type SourcePrice = {
  reference: string;
  family: string;
  variant: string;
  ids: string[];
  name: string;
  category: string;
  accessory: boolean;
  cost: number;
  packFee?: number;
  normal: number;
  no_comm?: number;
  weight?: number;
  dimensions?: string;
  baseFamily?: string;
  version?: 'Standard' | 'Thickened';
  weightPending?: boolean;
  figures: Partial<Record<'normal' | 'no_comm', SheetFigures>>;
};
const norm = (v: unknown) =>
  String(v ?? '')
    .replace(/\s/g, '')
    .toLowerCase();
const ordinaryPrice = /^(闪购价格?|普通店(?:铺)?(?:折扣)?价(?:格)?|默认售价|normal|price)$/;
const storagePrices = ['shopee折后价格', '73店铺价格表', '包邮shopee标价', '92店铺价格表'];
const present = (v: unknown) => v != null && String(v).trim() !== '';

function value(row: unknown[], index: number, title: string, optional = false): number | undefined {
  const cell = row[index];
  if (cell === undefined || cell === null || String(cell).trim() === '') {
    if (optional) return;
    fail(title + '为空');
  }
  const n = Number(cell);
  if (!Number.isFinite(n) || n < 0) fail(title + '需要填写非负数');
  return n;
}
/** Locate headers by meaning. Merchant workbooks have title rows and merged product family cells. */
export function readPrices(name: string, data: Buffer): SourcePrice[] {
  if (data.length > 10 * 1024 * 1024) fail('价格表超过 10 MB');
  const book = /\.csv$/i.test(name)
    ? xlsx.read(data.toString('utf8').replace(/^\uFEFF/, ''), { type: 'string', raw: true })
    : xlsx.read(data, { type: 'buffer', sheetRows: 10001 });
  const results: SourcePrice[] = [];
  const paired: SourcePrice[] = [];
  for (const sheet of book.SheetNames) {
    const rows = xlsx.utils.sheet_to_json<unknown[]>(book.Sheets[sheet], {
      header: 1,
      raw: true,
      blankrows: true,
    });
    const headerIndex = rows.findIndex((row) =>
      row.some((v) => ordinaryPrice.test(norm(v)) || storagePrices.includes(norm(v))),
    );
    if (headerIndex < 0) continue;
    const headers = rows[headerIndex].map(norm);
    const mode = /^免佣(?:店(?:铺)?(?:价格)?)?$/.test(sheet.trim()) ? 'no_comm' : 'normal';
    const col = (regex: RegExp) => headers.findIndex((v) => regex.test(v));
    const cost = col(/^(成本|参考成本|总成本|cost|产品价格)/),
      pack = col(/^(打包费|packfee)$/);
    const normal = col(ordinaryPrice),
      noComm = col(/^(免佣店(?:铺)?(?:折扣)?价(?:格)?|no_comm)$/);
    const fallbackPrices = storagePrices.map((header) => headers.indexOf(header));
    const after = col(/^券后价(?:格)?$/),
      fees = col(/^总费用/),
      margin = col(/^利润率$/),
      storageMargin = col(/^包邮shopee利润$/);
    const ids = col(/^(商品编码|内部编码|编码|sku|code|组成编码)$/),
      parts = col(/^(配件编码|parts)$/);
    const title = col(/^(产品|商品名称|商品名|产品名称|产品名|简称|name)$/),
      variant = col(/^(产品变体|规格|规格名称|variant)$/);
    const cat = col(/^(品类|分类|category)$/),
      type = col(/^(商品类型|类型|type)$/),
      weight = col(/^(重量|重量kg|毛重(?:[（(]kg[）)])?|weight)$/);
    if (cost < 0 || (ids < 0 && title < 0)) fail(sheet + ' 缺少成本或商品标识列');
    const dimensionsColumns = [
      col(/^(?:(?:箱规)?长\(cm\)|length)$/),
      col(/^(?:(?:箱规)?宽\(cm\)|width)$/),
      col(/^(?:(?:箱规)?高\(cm\)|height)$/),
    ];
    let family = '';
    for (let i = headerIndex + 1; i < rows.length; i++) {
      const r = rows[i];
      const rowTitle = String(r[title] ?? '').replace(/[\r\n]+/g, ' ').trim();
      if (rowTitle) family = rowTitle;
      const accessory = /^(配件|accessory)$/i.test(String(r[type] || '')) ||
        (/配件|螺丝/.test(family) && /-LS$/i.test(String(r[ids] || '').trim()));
      const priceColumn = [normal, ...fallbackPrices].find((index) => present(r[index]));
      if (priceColumn === undefined || (!present(r[cost]) && !accessory)) continue;
      const label = String(r[variant] ?? '').trim();
      const productIds = [r[ids], r[parts]].flatMap((cell) =>
        String(cell ?? '')
          .split(/[+,，、]/)
          .map((v) => v.trim())
          .filter(Boolean),
      );
      if (!productIds.length && !family) continue;
      const price = value(r, priceColumn, '普通店折扣价')!,
        reduced = value(r, noComm, '免佣店折扣价', true);
      if (!price || reduced === 0) fail('价格表的折扣价必须大于 0');
      const reference = sheet + '!' + (i + 1);
      const afterVoucher = value(r, after, '券后价', true);
      const totalFees = value(r, fees, '总费用', true);
      const feeRate =
        afterVoucher && totalFees !== undefined
          ? Math.round((totalFees / afterVoucher) * 1e8) / 1e8
          : undefined;
      if (feeRate !== undefined && (feeRate < 0 || feeRate >= 1)) fail(reference + ' 的费用比例无效');
      const cachedMargin = typeof r[margin] === 'number' ? Number(r[margin]) * 100
        : typeof r[storageMargin] === 'number' ? Number(r[storageMargin]) * 100 : undefined;
      const dimensions = dimensionsColumns.map((index) => Number(r[index]));
      const storage = !accessory && (fallbackPrices.some(index => index >= 0) || /^Y\dST/i.test(productIds[0] ?? ''));
      const version = storage ? /@UP$/i.test(productIds[0] ?? '') ? 'Thickened' : 'Standard' : undefined;
      (mode === 'no_comm' ? paired : results).push({
        reference,
        figures: { [mode]: { reference, flash: price, afterVoucher, feeRate, margin: cachedMargin } },
        family,
        ...(version ? { version, baseFamily: storageBaseFamily(family) } : {}),
        ...(dimensions.every((n) => Number.isFinite(n) && n > 0) ? { dimensions: dimensions.join('×') + 'cm' } : {}),
        variant: label,
        ids: productIds,
        name: rowTitle || label || productIds[0] || family,
        category: String(r[cat] || ''),
        accessory,
        cost: value(r, cost, '成本', accessory) ?? 0,
        packFee: value(r, pack, '打包费', true),
        normal: price,
        no_comm: reduced,
        weight: kilograms(r[weight]),
        weightPending: !!String(r[weight] ?? '').trim() && kilograms(r[weight]) === undefined,
      });
    }
  }
  if (paired.length) {
    // The November workbook repeats several family/variant labels with different landed costs.
    // Match the economic rows, not their ordinal position or display name alone.
    const identity = (r: SourcePrice) => JSON.stringify([r.ids, r.family, r.variant, r.cost, r.packFee]);
    const candidates = new Map<string, SourcePrice[]>();
    for (const row of results) {
      const key = identity(row);
      const same = candidates.get(key) || [];
      same.push(row);
      candidates.set(key, same);
    }
    for (const row of paired) {
      const matches = candidates.get(identity(row)) || [];
      if (matches.length !== 1 || matches[0].figures.no_comm)
        fail(row.reference + ' 无法唯一对应普通店价格行，请核对商品、变体与成本');
      const ordinary = matches[0];
      ordinary.no_comm = row.normal;
      ordinary.figures.no_comm = row.figures.no_comm;
    }
  }
  if (!results.length) fail('未读到含成本和闪购价的价格行');
  return results;
}
