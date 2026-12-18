import { effectiveKind, fallbackCoverSource, photoSources } from './cockpit-catalog-photos';
import { excludedArtwork } from './cockpit-asset-matcher';
import { matchingFactKey, prepareFileRescan, rememberFact, shippingKey, usableFact } from './cockpit-catalog-parameters';
import type { Candidate, Product, Asset, Group, ParameterSource } from './cockpit-commerce-types';
export type { Candidate, Product, Asset, Group } from './cockpit-commerce-types';
import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { extname, posix } from 'node:path';
import * as workbook from '@e965/xlsx';

export const groups = ['白底图', '主图候选', 'SKU 规格图', '详情图', '视频'] as const;
export function readySkuAsset(product: Product) {
  return product.assets.find(a => a.group === 'SKU 规格图' && singleArtwork(product, a));
}
function singleArtwork(product: Product, asset: Asset) {
  if (asset.kind === 'bundle' && !asset.manualKind) return effectiveKind(product, asset) === 'single';
  return !asset.previewFailed && asset.kind !== 'bundle' && !/[+＋]/.test(posix.basename(asset.path));
}
export function readyCoverAssets(product: Product) {
  const strict = ['主图候选', 'SKU 规格图'].flatMap(group =>
    product.assets.filter(a => a.group === group && singleArtwork(product, a)));
  if (strict.length || product.assets.some(a => a.group === '白底图')) return strict;
  return product.assets.filter(a => fallbackCoverSource(product, a));
}
export function readyCoverAsset(product: Product) {
  return readyCoverAssets(product)[0];
}
export function hasVisualReady(product: Product | { visualReady: boolean }) {
  if ('visualReady' in product) return product.visualReady;
  return product.assets.some(a => a.group === '白底图') || !!readyCoverAsset(product);
}

export const KNOWN_BUSINESS_LINES = ['3C安防', '收纳家居'] as const;
export function normalizeBusinessLine(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (/^(?:安防\s*3c|3c\s*安防|3c数码|安防监控|安防)$/i.test(value)) return '3C安防';
  if (/^(?:收纳家居|家居收纳|收纳家具|家具收纳|收纳|家居)$/i.test(value)) return '收纳家居';
  return value;
}
export function matchesBusinessLines(shopLines: readonly string[] | undefined, productLine: string | undefined): boolean {
  if (!shopLines?.length) return true;
  const target = normalizeBusinessLine(productLine);
  if (!target) return false;
  return shopLines.some((line) => normalizeBusinessLine(line) === target);
}

export const storageCategory = /收纳|方桌|台面柜|水桶架|沥水架|碗碟柜|晾衣[架杆]|货架|书桌|写字桌|折叠桌|转角桌|灶台架|衣柜|铁架床|金属床架|置物架|鞋架|鞋柜|书架|餐边柜|储物|茶几|边几|电脑桌|办公桌|衣帽架|床头柜|花架|推车|折叠椅|凳/;
export function inferBusinessLine(p: Pick<Product, 'businessLine' | 'merchantCode' | 'category' | 'name' | 'family'>) {
  const label = [p.category, p.family, p.name].join(' ');
  return normalizeBusinessLine(p.businessLine) || (/^Y\dST/i.test(p.merchantCode || '') || storageCategory.test(label) ? '收纳家居'
    : /摄像|监控|安防|相机|门锁|指纹锁|投影|眼镜|手表|石英表|腕表|电子|内存卡|行车记录|延长线|备用电源|加湿器|除湿[器机]|小风扇|迷你风扇|手机支架|车载支架|监控支架|sim\s*卡|\bups\b|camera|watch|memory card|smart\s*lock|door\s*lock|projector|glasses|humidifier|dehumidifier/i.test(label) ? '3C安防' : undefined);
}
export function missingVisualAction(p: Product) {
  return inferBusinessLine(p) === '3C安防' && photoSources(p).length > 0
    ? { action: '一键抠白底', message: '缺白底图' }
    : { action: '补商品图', message: '缺商品图' };
}
export function storageBaseFamily(family: string) {
  return family.trim().replace(/\s*[-－]?\s*(?:加厚[板版款]?|[+＋])$/u, '').trim();
}

export const categories = ['室内摄像头', '户外/太阳能监控', '行车记录仪', '加湿器', '智能眼镜', '配件'];

export const fail = (message: string): never => {
  throw new BadRequestException(message);
};
export const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export function safePath(input: string, empty = false) {
  if (
    typeof input !== 'string' ||
    (!empty && !input) ||
    input.startsWith('/') ||
    /[\\\x00-\x1f]/.test(input) ||
    input.split('/').some((p) => p === '.' || p === '..' || (!p && input.length))
  )
    fail('素材路径必须位于所选目录内');
  return input;
}
export function groupFor(path: string): Group | null {
  if (excludedArtwork(path)) return null;
  const name = posix.basename(path);
  if (name.startsWith('.') || /^(thumbs\.db|desktop\.ini)$/i.test(name)) return null;
  if (/\.(mp4|mov|webm)$/i.test(path)) return '视频';
  if (!/\.(png|jpe?g|webp|gif|avif|bmp|tiff?)$/i.test(path)) return null;
  if (/详情|detail|description/i.test(path)) return '详情图';
  if (/白底|white[-_ ]?bg/i.test(path)) return '白底图';
  if (/(^|[/_-])sku|规格图|变体/i.test(path)) return 'SKU 规格图';
  return '主图候选';
}
export function directoryInfo(family: string): Candidate {
  const base = posix.basename(family);
  const codes = base.match(/(?:Y\dST[A-Z\d]+(?:-[A-Z\d]+)*(?:@UP)?|(?:YZ[A-Z\d]+|\d[A-Z]\d{3,}[A-Z\d]*)(?:-[A-Z\d]+)*)/gi) || [];
  const label = base.split(/[（(]/)[0];
  const name = (/内存卡/.test(label) ? label : base.match(/[（(]([^）)]+)/)?.[1] || base).trim();
  return { family, codes: [...new Set(codes.length ? codes : [base])], name, assets: [], specs: [] };
}
export function parseSheet(name: string, data: Buffer): Record<string, string>[] {
  if (data.length > 10 * 1024 * 1024) fail('参数文件超过 10 MB');
  const txt = extname(name).toLowerCase() === '.txt';
  if (
    txt &&
    data
      .toString('utf8')
      .split(/\r?\n/)
      .every((line) => !line.trim() || /^.{1,64}[:：=]/.test(line))
  ) {
    const entries = data
      .toString('utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => line.match(/^(.{1,64}?)\s*[:：=]\s*(.+)$/))
      .filter(Boolean);
    return [Object.fromEntries(entries.map((m) => [m![1].trim(), m![2].trim()]))];
  }
  const plain = /\.(csv|txt)$/i.test(name);
  const book = plain
    ? workbook.read(data.toString('utf8').replace(/^\uFEFF/, ''), {
        type: 'string',
        sheetRows: 5001,
        raw: true,
      })
    : workbook.read(data, { type: 'buffer', sheetRows: 5001 });
  return book.SheetNames.flatMap((s) => {
    const sheet = book.Sheets[s],
      table = workbook.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '' });
    if (
      table.length &&
      /^(参数|属性|项目|parameter|specification)$/i.test(String(table[0][0]).trim()) &&
      /^(参数值|属性值|值|数值|value)$/i.test(String(table[0][1]).trim())
    )
      return [
        Object.fromEntries(
          table
            .slice(1)
            .filter((r) => r[0] && r[1])
            .map((r) => [r[0], r[1]]),
        ),
      ];
    return workbook.utils.sheet_to_json<Record<string, string>>(sheet, { raw: false, defval: '' });
  });
}
export const sheetCode = (r: Record<string, string>) =>
  String(r['内部编码'] || r['编码'] || r.SKU || r.code || '').trim();
export function kilograms(raw: unknown) {
  const unit = String(raw ?? '')
    .trim()
    .match(/^(\d+(?:\.\d+)?)\s*(kg|公斤|千克|g|克)?$/i);
  if (!unit) return;
  const kg = Number(unit[1]) / (/^(g|克)$/i.test(unit[2] || '') ? 1000 : 1);
  return Number.isFinite(kg) ? kg : undefined;
}
export function updateSpec(p: Product, spec: Record<string, string>, manual = false, scanning = false, source: ParameterSource = '规格文件') {
  const fields: Record<string, string> = {
    简称: 'name',
    商品类型: 'role',
    运营业务分类: 'category',
    分类: 'category',
    适用于: 'tags',
    参考成本: 'cost',
    默认售价: 'price',
    重量: 'weight',
    包装尺寸: 'dimensions',
    卖点清单: 'points',
    包装清单: 'packing',
  };
  for (const [column, raw] of Object.entries(spec)) {
    const key = matchingFactKey(column,Object.keys(p.params));
    const value = String(raw).trim();
    if (!value || ['编码', '内部编码', 'SKU', 'code', '__proto__', 'constructor', 'prototype'].includes(key))
      continue;
    const field = Object.hasOwn(fields, key) ? fields[key] : null,
      mark = field || 'param/' + key;
    if (!usableFact(key,value)) continue;
    if (shippingKey(key)) {
      (p.logisticsReference ??= {})[key] = value;
      continue;
    }
    if (!field && !manual) rememberFact(p,key,value,source);
    // The 功能表 is the company's reference: a newer table updates confirmed values too, except the operator's own edits.
    const kept = !field && p.paramStatus === 'confirmed' && Object.hasOwn(p.params,key) && source !== '功能表';
    if (!manual && (p.edited.includes(mark) || kept)) continue;
    if (!field) {
      p.params[key] = value;
      (p.parameterSources ??= {})[key] = source;
      if (p.proposedParams && Object.hasOwn(p.proposedParams,key)) {
        p.proposedParams[key] = value;
        (p.proposedParameterSources ??= {})[key] = source;
      }
    }
    else if (field === 'price' || field === 'cost' || field === 'weight') {
      let amount = Number(value);
      if (field === 'weight') {
        const kg = kilograms(value);
        const conflictingMeasure = Object.entries(spec).some(
          ([column, measurement]) =>
            column !== key &&
            /净重|毛重/.test(column) &&
            /\d/.test(measurement) &&
            String(measurement).trim() !== value,
        );
        if (kg === undefined || conflictingMeasure) {
          if (p.weight === null) p.scanNotes = [...new Set([...(p.scanNotes || []), '重量待补'])];
          continue;
        }
        amount = kg;
        if (!p.edited.includes('param/'+key)) {
          p.params[key] = value;
          (p.parameterSources ??= {})[key] = source;
          rememberFact(p,key,value,source);
        }
        p.scanNotes = p.scanNotes?.filter((n) => n !== '重量待补');
      }
      if (!Number.isFinite(amount) || amount < 0) {
        if (!scanning) fail(key + '无效');
        if (p[field] === null) p.scanNotes = [...new Set([...(p.scanNotes || []), key + '待补'])];
        continue;
      }
      if (p.scanNotes?.includes(key + '待补')) p.scanNotes = p.scanNotes.filter((note) => note !== key + '待补');
      p[field] = amount;
    } else if (field === 'tags' || field === 'points' || field === 'packing')
      p[field] = value
        .split(/[、,，\n]/)
        .map((x) => x.trim())
        .filter(Boolean);
    else if (field === 'role') {
      const role = catalogType(value);
      if (!role) {
        if (!scanning) fail('商品类型无效');
        p.scanNotes = [...new Set([...(p.scanNotes || []), '商品类型待确认'])];
        continue;
      }
      if (p.scanNotes?.includes('商品类型待确认')) p.scanNotes = p.scanNotes.filter((note) => note !== '商品类型待确认');
      p.role = role;
    } else if (field === 'name' || field === 'category' || field === 'dimensions') p[field] = value;
    if (manual && !p.edited.includes(mark)) p.edited.push(mark);
  }
}
// Accept the legacy product type sent by older clients and supplier files.
export function catalogType(value: unknown) {
  if (value === '主商品' || value === '\u4e3b\u673a') return '主商品';
  if (value === '配件') return '配件';
}
export const assetLocation = (a: Asset) => JSON.stringify([a.source, a.path]);
export function sameScanSource(left: string, right: string) {
  if (left === right) return true;
  const mounted = left === 'browser' ? right : right === 'browser' ? left : undefined;
  return !!mounted && !['phase-generated', 'catalog-generated'].includes(mounted);
}
export type ManualCatalogProduct = Product & { catalogSource?: 'manual' };

export function scanProduct(products: Product[], code: string) {
  return products.find(p => p.code === code) ??
    products.find((p: ManualCatalogProduct) => p.catalogSource === 'manual' &&
      p.merchantCode?.toLowerCase() === code.toLowerCase());
}

export function mergeCandidate(products: Product[], candidate: Candidate, split: boolean) {
  for (const code of split ? candidate.codes : [candidate.codes[0]]) {
    if (!code?.trim()) fail('缺少内部编码');
    let p = scanProduct(products, code) as ManualCatalogProduct | undefined;
    if (p && p.catalogSource !== 'manual' && !p.family) p.family = candidate.family;
    if (p && p.catalogSource !== 'manual' && p.family !== candidate.family) fail('其他目录已有相同编码 ' + code);
    if (!p) {
      const accessory = /内存卡|延长线|备用电源|sim卡/i.test(candidate.family);
      p = {
        code,
        family: candidate.family,
        name: candidate.name,
        role: accessory ? '配件' : '主商品',
        category: accessory ? '配件' : /太阳能|户外/.test(candidate.name) ? categories[1] : categories[0],
        tags: accessory
          ? (candidate.family.match(/适用([^）)]+)/)?.[1] || '')
              .split(/[、，,]/)
              .map((x) => x.trim())
              .filter(Boolean)
          : [...new Set(candidate.name.match(/枪球联动|三镜头|太空人|灯泡|太阳能|双摄|单摄/g) || [])],
        weight: null,
        dimensions: '',
        price: null,
        cost: null,
        points: [],
        packing: [],
        params: {},
        assets: [],
        removed: [],
        edited: [],
      };
      products.push(p);
    }
    prepareFileRescan(p,candidate);
    for (const spec of candidate.specs) if (!sheetCode(spec) || sheetCode(spec) === code) updateSpec(p, spec, false, true);
    for (const a of candidate.assets) {
      if (p.removed.includes(a.hash) || p.removedPaths?.includes(assetLocation(a))) continue;
      const equal = p.assets.find((x) => x.hash === a.hash);
      if (equal) {
        // Keep the currently scanned location usable when a mounted folder moves to an operator's computer.
        if (sameScanSource(equal.source, a.source))
          Object.assign(equal, a, { group: equal.group });
        continue;
      }
      const changed = p.assets.find((x) => x.path === a.path && sameScanSource(x.source, a.source));
      if (changed) {
        Object.assign(changed, { ...a, group: changed.group });
        continue;
      }
      p.assets.push({ ...a });
    }
  }
}
