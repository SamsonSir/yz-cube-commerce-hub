import * as xlsx from '@e965/xlsx';
import { unzipSync } from 'fflate';
import { basename, extname } from 'node:path';
import { directoryVariant } from './cockpit-catalog-matching';
import type { Candidate, ParameterSource, Product } from './cockpit-commerce-types';

export type ParamDocument = { name: string; sheets: { name: string; rows: string[][] }[] };
export type ParamTarget = { code: string; name: string };
export type ParameterPlanner = (file: ParamDocument, targets: ParamTarget[]) => Promise<{
  code: string; fields: Record<string,string>
}[]>;
export const specFile = /\.(xlsx?|txt|csv|docx|pdf)$/i;
export const reviewNote = '参数文件需人工核对';
/** The company's 功能表 embeds product photos and is just over 10 MB; base64 of 11 MiB still fits the 16 MB request limit. */
export const maxParameterFile = 11 * 1024 * 1024;

export async function parameterDocument(path: string, bytes: Buffer): Promise<ParamDocument> {
  if (bytes.length > maxParameterFile) throw Error('参数文件超过 11 MB');
  const name = basename(path), ext = extname(name).toLowerCase();
  if (ext === '.docx' || ext === '.xlsx') {
    let total = 0, count = 0;
    unzipSync(bytes, {filter(entry) {
      total += entry.originalSize;
      if (total > 64 * 1024 * 1024 || ++count > 4000) throw Error('参数文件过大');
      return false;
    }});
  }
  if (['.txt','.docx','.pdf'].includes(ext)) {
    const text = ext === '.txt' ? bytes.toString('utf8') : ext === '.docx'
      ? (await (await import('mammoth')).extractRawText({buffer: bytes})).value
      : (await (await import('unpdf')).extractText(new Uint8Array(bytes), {mergePages: true})).text;
    const rows = text.trim().split(/\r?\n/).filter(line => line.trim()).map(line => {
      const pair = /^\s*([^:：=\t]{1,80}?)\s*[:：=\t]\s*(.+)$/.exec(line);
      return pair ? [pair[1].trim(),pair[2].trim()] : [line.trim()];
    });
    return {name, sheets:[{name,rows}]};
  }
  if (!specFile.test(name)) throw Error('暂不支持此格式');
  const book = ext === '.csv'
    ? xlsx.read(bytes.toString('utf8').replace(/^\uFEFF/,''),{type:'string',raw:true})
    : xlsx.read(bytes,{type:'buffer'});
  return { name, sheets: book.SheetNames.map(name => ({
    name, rows:xlsx.utils.sheet_to_json<string[]>(book.Sheets[name],{header:1,raw:false,defval:'',blankrows:false})
      .map(row => row.map(v => String(v).trim())),
  })) };
}

// Apply the same checks to model results, offline documents and legacy rows on rescan.
export function usableFact(key: string, value: string) {
  return !Object.hasOwn(Object.prototype,key) && !!key.trim() && !!value.trim() && key.length <= 100 && value.length <= 600 &&
    !/__EMPTY|^(?:__|prototype$|constructor$)|报价|价格|单价|币种|起订|订购量|交期|交货|付款|支付条款|供应商|公司|厂商|厂家|工厂名称|交付时间|数量折扣|交货期|货期|备注|联系人|联系地址|电话|网址|贸易条款|\b(?:price|quotation|quote|currency|MOQ|FOB|CIF|EXW|lead\s*time|delivery|payment|supplier|manufacturer|company|remarks?|notes?|contact|address|incoterms?)\b/i.test(key) &&
    !/[$¥￥₱€£]\s*\d|\b(?:USD|PHP|CNY|RMB|EUR)\s*\d|\d[\d,. ]*\s*(?:元|美元|美金|USD|PHP|CNY|RMB)|有限公司|\b(?:co\.,?\s*ltd|limited company|FOB|MOQ)\b/i.test(value);
}
export const shippingKey = (key:string) => /^(?:全套包装重量|单件包装重量)$|外箱|外盒|整箱|箱规|carton|master case|case pack/i.test(key);
const boxKey = '外盒尺寸/产品重量';
const kitKey = '外盒全套包装重量';

// Derive shipping data at read time. Never persist a guessed override or use carton or bare weights.
export function shippingWeight(p:Product):number|null {
  if (p.weight != null || p.edited.includes('weight')) return p.weight;
  const ref = p.logisticsReference;
  if (!ref || p.scanNotes?.some(n=>n.includes('重量待补') || (!ref[boxKey] && n.includes(reviewNote)))) return null;
  const weights = new Set<number>();
  for (const [key,raw] of Object.entries(ref)) {
    if (key !== boxKey && key !== kitKey && key !== '全套包装重量' && key !== '单件包装重量') continue;
    const text = raw.normalize('NFKC').trim().replace(/;彩盒规格:\s*[\p{L}+、 ]+$/u,'');
    const combined = key === boxKey;
    if (combined && (!Object.values(p.parameterSources ?? {}).includes('功能表') ||
      !/^(?:[长宽高]:\s*\d+(?:\.\d+)?\s*(?:cm|mm|厘米|毫米)[;\s]+){1,3}重量:/i.test(text))) return null;
    const match = (combined ? text.slice(text.indexOf('重量:')+3).trim() : text)
      .match(/^(\d+(?:\.\d+)?)\s*(kg|公斤|千克|g|克)$/i);
    if (!match) return null;
    const kg = Number(match[1]) / (/^(g|克)$/i.test(match[2]) ? 1000 : 1);
    if (!Number.isFinite(kg) || kg <= 0) return null;
    weights.add(kg);
  }
  return weights.size === 1 ? [...weights][0] : null;
}

export type WeightSource = 'manual' | 'parameter' | 'shop_reference' | 'series_reference' | 'estimated';
export type ResolvedWeight = {
  value: number;
  source: WeightSource;
  label: string;
  estimated: boolean;
  detail: string;
};

function parseWeightText(raw: string): number | null {
  const m = raw.normalize('NFKC').match(/(\d+(?:\.\d+)?)\s*(kg|公斤|千克|g|克)\b/i);
  if (!m) return null;
  const kg = Number(m[1]) / (/^(g|克)$/i.test(m[2]) ? 1000 : 1);
  return Number.isFinite(kg) && kg > 0 && kg <= 50 ? Math.round(kg * 1000) / 1000 : null;
}

function boxDimensionSignature(p: Product): string | null {
  const ref = p.logisticsReference;
  if (!ref) return null;
  const raw = (ref[boxKey] || ref['外盒尺寸'] || '').normalize('NFKC');
  const labelled = raw.match(/长:\s*([\d.]+)\s*(cm|mm)[;\s]+宽:\s*([\d.]+)\s*(cm|mm)[;\s]+高:\s*([\d.]+)\s*(cm|mm)/i);
  if (labelled) {
    const nums = [
      Number(labelled[1]) / (labelled[2].toLowerCase() === 'mm' ? 10 : 1),
      Number(labelled[3]) / (labelled[4].toLowerCase() === 'mm' ? 10 : 1),
      Number(labelled[5]) / (labelled[6].toLowerCase() === 'mm' ? 10 : 1),
    ].sort((a, b) => a - b);
    return nums.map((n) => n.toFixed(1)).join('x');
  }
  const triple = raw.match(/([\d.]+)\s*[x×*]\s*([\d.]+)\s*[x×*]\s*([\d.]+)\s*(mm|cm)/i);
  if (triple) {
    const div = triple[4].toLowerCase() === 'mm' ? 10 : 1;
    const nums = [Number(triple[1]) / div, Number(triple[2]) / div, Number(triple[3]) / div].sort((a, b) => a - b);
    return nums.map((n) => n.toFixed(1)).join('x');
  }
  return null;
}

function categoryEstimatedWeight(p: Product): { kg: number; reason: string } {
  const text = [p.name, p.category, p.family, p.optionName || ''].join(' ').toLowerCase();
  if (p.role === '配件') {
    if (/内存卡|memory|sd|tf/i.test(text)) return { kg: 0.03, reason: '内存卡常规包装估算' };
    if (/sim/i.test(text)) return { kg: 0.02, reason: 'SIM 卡常规包装估算' };
    if (/延长线|电源线|线|cord|cable/i.test(text)) return { kg: 0.2, reason: '电源/延长线常规包装估算' };
    if (/ups|电池|电源/i.test(text)) return { kg: 0.35, reason: 'UPS/电源配件常规包装估算' };
    return { kg: 0.15, reason: '配件常规包装估算' };
  }
  if (/太阳能|solar/i.test(text)) return { kg: 1.1, reason: '太阳能监控常规包装估算' };
  if (/门锁|lock/i.test(text)) return { kg: 1.5, reason: '智能门锁常规包装估算' };
  if (/投影仪|projector/i.test(text)) return { kg: 1.2, reason: '便携投影仪常规包装估算' };
  if (/加湿|除湿|humidifier|dehumidifier/i.test(text)) return { kg: 1.2, reason: '小型家电常规包装估算' };
  if (/户外监控|枪球|三镜头|三画面/i.test(text)) return { kg: 0.85, reason: '户外监控常规包装估算' };
  if (/行车记录仪|dash\s*cam/i.test(text)) return { kg: 0.65, reason: '行车记录仪常规包装估算' };
  if (/室内监控|太空人|灯泡|bulb|robot/i.test(text)) return { kg: 0.45, reason: '室内监控常规包装估算' };
  if (/网络摄像头|webcam/i.test(text)) return { kg: 0.35, reason: '网络摄像头常规包装估算' };
  if (/运动相机|口袋相机|action\s*camera/i.test(text)) return { kg: 0.35, reason: '便携/运动相机常规包装估算' };
  if (/眼镜|glasses/i.test(text)) return { kg: 0.25, reason: '智能眼镜常规包装估算' };
  if (/手表|石英表|watch/i.test(text)) return { kg: 0.15, reason: '手表常规包装估算' };
  return { kg: 0.5, reason: '按常规小件包裹估算' };
}

/**
 * 4-tier package weight resolution:
 * 1. Confirmed / manual weight on the product
 * 2. Parameter table / spec sheet weight (shippingWeight or explicit param weight)
 * 3. Target shop live reference weight (from matched existing Shopee listing) OR same-series/same-box catalog product
 * 4. Routine category/packaging estimate (never leaves weight blank, always tagged for verification)
 */
export function resolveProductWeight(
  p: Product,
  allProducts: Product[] = [],
  shopRef?: { weight: number | null; shopName?: string; itemId?: number },
): ResolvedWeight {
  if (p.weight != null && p.weight > 0) {
    const manual = p.edited.includes('weight');
    return {
      value: Math.round(p.weight * 1000) / 1000,
      source: 'manual',
      label: manual ? '人工填写' : '已确认重量',
      estimated: false,
      detail: manual ? '运营人工填写' : '商品库已确认重量',
    };
  }
  const direct = shippingWeight(p);
  if (direct != null && direct > 0) {
    return {
      value: Math.round(direct * 1000) / 1000,
      source: 'parameter',
      label: '参数表重量',
      estimated: false,
      detail: '从参数表/规格文件读取',
    };
  }
  // Check explicit package weight entries in logisticsReference or params/proposedParams
  const paramCandidates = [
    ...Object.entries(p.logisticsReference ?? {}),
    ...Object.entries(p.params ?? {}),
    ...Object.entries(p.proposedParams ?? {}),
  ];
  for (const [k, v] of paramCandidates) {
    if (!/包装重量|毛重|产品重量|全套.*重|单件.*重|^weight$/i.test(k)) continue;
    if (/外箱|整箱|箱规|carton/i.test(k)) continue;
    const kg = parseWeightText(v);
    if (kg != null) {
      return {
        value: kg,
        source: 'parameter',
        label: '参数表重量',
        estimated: false,
        detail: `从字段「${k}」读取 (${kg} kg)`,
      };
    }
  }
  // Tier 3a: same-series or identical packaging box in catalog with confirmed/parameter weight
  const myBox = boxDimensionSignature(p);
  const myFamily = (p.family || '').trim().toLowerCase();
  const isSolar = /太阳能/.test(p.name);
  const peers = allProducts.filter((other) => other.code !== p.code && other.role === p.role && !other.archived);
  const exactBoxPeer = myBox
    ? peers.find((other) => boxDimensionSignature(other) === myBox && (other.weight || shippingWeight(other)))
    : undefined;
  if (exactBoxPeer) {
    const kg = Math.round(((exactBoxPeer.weight ?? shippingWeight(exactBoxPeer)!) as number) * 1000) / 1000;
    return {
      value: kg,
      source: 'series_reference',
      label: '同系列参考',
      estimated: true,
      detail: `参考同箱规商品「${exactBoxPeer.name}」(${kg} kg)`,
    };
  }
  const seriesPeer = peers.find((other) => {
    const w = other.weight ?? shippingWeight(other);
    if (!(w && w > 0)) return false;
    if (myFamily && other.family.trim().toLowerCase() === myFamily) return true;
    if (isSolar && /太阳能/.test(other.name)) return true;
    if (p.category && other.category === p.category && /手表|眼镜|投影仪|网络摄像头|门锁/.test(p.category)) return true;
    return false;
  });
  if (seriesPeer) {
    const kg = Math.round(((seriesPeer.weight ?? shippingWeight(seriesPeer)!) as number) * 1000) / 1000;
    return {
      value: kg,
      source: 'series_reference',
      label: '同系列参考',
      estimated: true,
      detail: `参考同系列商品「${seriesPeer.name}」(${kg} kg)`,
    };
  }
  // Tier 3b: target shop matched live item reference weight
  if (shopRef?.weight != null && shopRef.weight > 0) {
    const kg = Math.round(shopRef.weight * 1000) / 1000;
    return {
      value: kg,
      source: 'shop_reference',
      label: '同店同款参考',
      estimated: true,
      detail: `参考 ${shopRef.shopName || '目标店铺'} 在售链接${shopRef.itemId ? ' #' + shopRef.itemId : ''} (${kg} kg)`,
    };
  }
  // Tier 4: routine category/packaging estimate
  const est = categoryEstimatedWeight(p);
  return {
    value: est.kg,
    source: 'estimated',
    label: '常规估算',
    estimated: true,
    detail: `${est.reason} (${est.kg} kg)，可直接修改`,
  };
}

// Packaging is in centimetres. Product dimensions used in artwork are separate.
export function packageDimensions(p:Product) {
  const ref = p.logisticsReference;
  if (!ref || !shippingWeight(p)) return;
  const box = ref[boxKey]?.normalize('NFKC');
  const labelled = box?.match(/^长:\s*([\d.]+)cm[;\s]+宽:\s*([\d.]+)cm[;\s]+高:\s*([\d.]+)cm[;\s]+重量:/i);
  const triple = ref['外盒尺寸']?.normalize('NFKC').trim()
    .match(/^([\d.]+)\s*[x×*]\s*([\d.]+)\s*[x×*]\s*([\d.]+)\s*(mm|cm)$/i);
  if (box && (!labelled || triple || !Object.values(p.parameterSources ?? {}).includes('功能表'))) return;
  const raw = labelled ?? triple;
  if (!raw) return;
  const divisor = triple?.[4].toLowerCase()==='mm' ? 10 : 1;
  const [package_length,package_width,package_height] = raw.slice(1,4).map(v=>Number(v)/divisor);
  if (![package_length,package_width,package_height].every(v=>Number.isFinite(v) && v>0)) return;
  return {package_length,package_width,package_height};
}

function parseDimensionTriple(raw?: string): { package_length: number; package_width: number; package_height: number } | undefined {
  if (!raw) return undefined;
  const text = raw.normalize('NFKC').trim();
  const labelled = text.match(/长[:：]?\s*([\d.]+)\s*(cm|mm)?[;\s,，]+宽[:：]?\s*([\d.]+)\s*(cm|mm)?[;\s,，]+高[:：]?\s*([\d.]+)\s*(cm|mm)?/i);
  const triple = text.match(/([\d.]+)\s*[x×*]\s*([\d.]+)\s*[x×*]\s*([\d.]+)\s*(mm|cm)?/i);
  const values = labelled
    ? [1, 3, 5].map((index) => {
        const unit = (labelled[index + 1] || labelled[6] || 'cm').toLowerCase();
        return Number(labelled[index]) / (unit === 'mm' ? 10 : 1);
      })
    : triple
      ? [1, 2, 3].map((index) => Number(triple[index]) / ((triple[4] || 'cm').toLowerCase() === 'mm' ? 10 : 1))
      : [];
  if (values.length === 3 && values.every((v) => Number.isFinite(v) && v > 0)) {
    const [package_length, package_width, package_height] = values;
    return { package_length, package_width, package_height };
  }
  return undefined;
}

/** Prefer explicit unfolded product dimensions (e.g. 产品尺寸/展开尺寸 or 3-axis L*W*H in option/name) per merchant standard. */
export function productUnfoldedDimensions(p: Product) {
  const params = p.params || {};
  const paramCandidates = [
    params['产品尺寸'],
    params['展开尺寸'],
    params['商品尺寸'],
    params['尺寸'],
    params['productDimensions'],
    params['unfoldedDimensions'],
    params['dimensions'],
  ];
  for (const raw of paramCandidates) {
    const parsed = parseDimensionTriple(raw);
    if (parsed) return parsed;
  }
  for (const text of [p.optionName, p.name]) {
    if (!text) continue;
    const explicit = text.normalize('NFKC').match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(cm|mm)?/i);
    if (explicit) {
      const parsed = parseDimensionTriple(explicit[0]);
      if (parsed) return parsed;
    }
  }
  return undefined;
}

function parseRawPackageDimensions(p: Product) {
  const exact = packageDimensions(p);
  if (exact) return exact;
  const ref = p.logisticsReference;
  const productDimensions = p.dimensions?.normalize('NFKC').trim();
  const stored = [ref?.[boxKey], ref?.['外盒尺寸'], productDimensions?.match(/^[\d.]+\s*[x×*]\s*[\d.]+\s*[x×*]\s*[\d.]+\s*cm$/i)?.[0]];
  for (const candidate of stored) {
    if (!candidate) continue;
    const raw = candidate.normalize('NFKC');
    const labelled = raw.match(/长:\s*([\d.]+)\s*(cm|mm)[;\s]+宽:\s*([\d.]+)\s*(cm|mm)[;\s]+高:\s*([\d.]+)\s*(cm|mm)/i);
    const triple = raw.match(/([\d.]+)\s*[x×*]\s*([\d.]+)\s*[x×*]\s*([\d.]+)\s*(mm|cm)/i);
    const values = labelled ? [1,3,5].map(index => Number(labelled[index]) / (labelled[index+1].toLowerCase() === 'mm' ? 10 : 1))
      : triple ? [1,2,3].map(index => Number(triple[index]) / (triple[4].toLowerCase() === 'mm' ? 10 : 1)) : [];
    if (values.length === 3 && values.every(value => Number.isFinite(value) && value > 0)) {
      const [package_length, package_width, package_height] = values.map(Math.ceil);
      return {package_length, package_width, package_height};
    }
  }
  return undefined;
}

function categoryEstimatedDimensions(p: Product) {
  const text = [p.name, p.category, p.family, p.optionName || ''].join(' ').toLowerCase();
  if (/太阳能|solar/i.test(text)) return { package_length: 20, package_width: 18, package_height: 26 };
  if (/门锁|lock/i.test(text)) return { package_length: 32, package_width: 18, package_height: 12 };
  if (/投影仪|projector/i.test(text)) return { package_length: 22, package_width: 16, package_height: 14 };
  if (/加湿|除湿|humidifier|dehumidifier/i.test(text)) return { package_length: 24, package_width: 18, package_height: 18 };
  if (/户外监控|枪球|三镜头|三画面/i.test(text)) return { package_length: 21, package_width: 16, package_height: 22 };
  if (/行车记录仪|dash\s*cam/i.test(text)) return { package_length: 28, package_width: 12, package_height: 8 };
  if (/室内监控|太空人|灯泡|bulb|robot/i.test(text)) return { package_length: 16, package_width: 12, package_height: 12 };
  if (/网络摄像头|webcam/i.test(text)) return { package_length: 15, package_width: 12, package_height: 8 };
  if (/运动相机|口袋相机|action\s*camera/i.test(text)) return { package_length: 16, package_width: 10, package_height: 6 };
  if (/眼镜|glasses/i.test(text)) return { package_length: 18, package_width: 8, package_height: 6 };
  if (/手表|石英表|watch/i.test(text)) return { package_length: 17, package_width: 8, package_height: 3 };
  return { package_length: 18, package_width: 14, package_height: 10 };
}

/**
 * Resolve packaging dimensions (cm) for single-spec and multi-spec listings so categories with
 * `dimension_mandatory: true` (such as Shopee PH CCTV & Webcam) never silently drop dimensions.
 */
export function resolvePackageDimensions(
  hosts: Product[],
  allProducts: Product[] = [],
): { dimension: { package_length: number; package_width: number; package_height: number }; estimated: boolean; label: string } | undefined {
  if (!hosts.length) return undefined;
  const unfolded = hosts.map(productUnfoldedDimensions).filter((d): d is NonNullable<typeof d> => !!d);
  if (unfolded.length) {
    return {
      dimension: {
        package_length: Math.max(...unfolded.map((d) => d.package_length)),
        package_width: Math.max(...unfolded.map((d) => d.package_width)),
        package_height: Math.max(...unfolded.map((d) => d.package_height)),
      },
      estimated: false,
      label: '产品尺寸',
    };
  }
  const exacts = hosts.map(parseRawPackageDimensions).filter((d): d is NonNullable<typeof d> => !!d);
  if (exacts.length) {
    return {
      dimension: {
        package_length: Math.max(...exacts.map((d) => d.package_length)),
        package_width: Math.max(...exacts.map((d) => d.package_width)),
        package_height: Math.max(...exacts.map((d) => d.package_height)),
      },
      estimated: false,
      label: '参数表尺寸',
    };
  }
  const first = hosts[0];
  const peer = allProducts.find(
    (other) =>
      other.code !== first.code &&
      !other.archived &&
      other.role === '主商品' &&
      ((first.family && other.family === first.family) || (first.category && other.category === first.category)) &&
      !!parseRawPackageDimensions(other),
  );
  if (peer) {
    return {
      dimension: parseRawPackageDimensions(peer)!,
      estimated: true,
      label: '同系列箱规参考',
    };
  }
  return {
    dimension: categoryEstimatedDimensions(first),
    estimated: true,
    label: '品类常规估算',
  };
}

export function clearLogistics(p:Product,source:ParameterSource) {
  const refs = p.logisticsReference;
  if (!refs) return;
  for (const key of Object.keys(refs)) {
    const table = key === boxKey && Object.values(p.parameterSources ?? {}).includes('功能表');
    if (source === (table ? '功能表' : '规格文件')) delete refs[key];
  }
  if (!Object.keys(refs).length) delete p.logisticsReference;
}

const codeKey = /^(?:内部编码|编码|SKU|code|型号|model)$/i;
const normalized = (v:string) => v.toLowerCase().replace(/[\s（）()_-]/g,'');
const heading = /^(?:参数|属性|项目|parameter|specification|key)$/i;
export function parameterTargets(candidate:Candidate):ParamTarget[] {
  return candidate.codes.map((code, i) => ({
    code, name: directoryVariant(candidate.name, code, i, candidate.codes.length)?.name || candidate.name,
  }));
}
function targetFor(value:string, targets:ParamTarget[]) {
  const matches = targets.filter(t => [t.code,t.name].some(v => normalized(v) === normalized(value)));
  if (matches.length === 1) return matches[0];
  const shorthand = normalized(value);
  if (shorthand.length >= 2) {
    const short = targets.filter(t => [t.name,t.code].some(label =>
      label.toLowerCase().match(/[a-z0-9]+/g)?.includes(shorthand)));

    if (short.length === 1) return short[0];
  }
}

export function regularParameters(file:ParamDocument, targets:ParamTarget[]) {
  const result: {code:string;fields:Record<string,string>}[] = [];
  for (const sheet of file.sheets) {
    let code = targetFor(sheet.name,targets)?.code || '';
    let fields:Record<string,string> = Object.create(null);
    const flush = () => {
      if (Object.keys(fields).length) result.push({code, fields});
      fields = Object.create(null);
    };
    for (const row of sheet.rows) {
      const cells = row.slice();
      while (cells.length && !cells.at(-1)) cells.pop();
      if (!cells.length) continue;
      if (cells.length !== 2 || !cells[0] || !cells[1]) return [];
      const [key,value] = cells;
      if (heading.test(key) && /^(?:值|参数值|属性值|数值|value)$/i.test(value)) continue;
      if (codeKey.test(key)) {
        flush();
        code = targetFor(value,targets)?.code || value;
      } else {
        if (Object.hasOwn(fields,key) || /^\d+$/.test(key)) return [];
        if (usableFact(key,value)) fields[key] = value;
      }
    }
    flush();
  }
  return result;
}
// A product matrix such as《颜值立方 监控产品功能表》: one 商品编码 row, one product per column, one parameter per row.
// Purchasing and freight rows are business data, not listing parameters; 未采/新品 columns have no code yet.
const matrixCodeLabel = /^(?:商品编码|内部编码)$/;
const matrixSkip = /^(?:图片|产品图片|型号|商品编码|内部编码|商品名称|特殊项|是否私模|新品量产时间|生产周期|普\/敏|体积|重量|价格|海运.*|空运.*)$/;
const matrixCode = /^[A-Za-z][A-Za-z0-9-]{4,39}$/;
export const matrixLabel = (cell:string) => cell.replace(/[（(][^）)]*[）)]/g,'').replace(/\s+/g,'');
const matrixValue = (cell:string) => cell === '√' ? '支持' : cell === '×' ? '不支持' :
  cell.split(/\s*\n\s*/).map(line => line.replace(/\s+/g,' ').trim()).filter(Boolean).join('；');
export function matrixParameters(file:ParamDocument) {
  const result: {code:string; fields:Record<string,string>}[] = [];
  for (const sheet of file.sheets) {
    if (/停采|停产/.test(sheet.name)) continue;
    const at = sheet.rows.findIndex(row => {
      const k = row.findIndex(cell => matrixCodeLabel.test(cell));
      return k >= 0 && k <= 2 && row.slice(k + 1).filter(Boolean).length >= 2;
    });
    if (at < 0) continue;
    const label = sheet.rows[at].findIndex(cell => matrixCodeLabel.test(cell));
    sheet.rows[at].forEach((raw, column) => {
      const code = raw.trim();
      if (column <= label || !matrixCode.test(code)) return;
      const fields: Record<string,string> = Object.create(null);
      for (const row of sheet.rows) {
        const name = matrixLabel(row[label] || ''), cell = (row[column] || '').trim();
        if (!name || !cell || cell.startsWith('=') || matrixSkip.test(name)) continue;
        // The table's 配件 row lists what is in the box.
        const key = name === '配件' ? '包装清单' : name;
        if (Object.hasOwn(fields,key)) continue;
        const value = key === '包装清单' ? cell.replace(/[。.\s]+$/,'').split(/\s*[\n；;]\s*/).join('，') : matrixValue(cell);
        if (usableFact(key,value)) fields[key] = value;
      }
      const weight = sheet.rows.find(row=>matrixLabel(row[label] || '')==='重量')?.[column]?.trim();
      if (fields[boxKey] && weight) {
        const explicit = fields[boxKey].match(/重量[：:]\s*(\d+(?:\.\d+)?)\s*kg(?:[；;]彩盒规格[：:][\p{L}+、 ]+)?$/iu);
        if (explicit && Number(explicit[1]) !== Number(weight.replace(/kg$/i,'')))
          fields[boxKey] += '；重量栏：' + weight;
      }
      if (Object.keys(fields).length) result.push({code, fields});
    });
  }
  return result;
}

export async function extractParameterRows(file:ParamDocument, targets:ParamTarget[], planner?:ParameterPlanner):
  Promise<{rows:Record<string,string>[]; needsReview:boolean; matrix?:{unmatched:string[]}}> {
  if (!file.sheets.some(s => s.rows.some(row => row.some(Boolean)))) return {rows:[],needsReview:true};
  const matrix = matrixParameters(file);
  if (matrix.length) {
    // Columns the catalog does not carry are expected in a company-wide table; only codes decide the match.
    const rows: Record<string,string>[] = [], unmatched: string[] = [];
    for (const {code, fields} of matrix) {
      const target = targets.find(t => normalized(t.code) === normalized(code));
      if (target) rows.push({...fields, 编码:target.code});
      else unmatched.push(code);
    }
    return {rows, needsReview: !rows.length, matrix: {unmatched}};
  }
  const parsed = planner ? await planner(file, targets) : regularParameters(file,targets);
  const rows: Record<string,string>[] = [];
  let needsReview = !parsed.length;
  for (const row of parsed) {
    const target = row.code && targetFor(row.code,targets);
    // An unmatched model must never leak its parameters to all siblings.
    if (row.code && !target && targets.length) { needsReview = true; continue; }
    const facts = Object.entries(row.fields).filter(([k,v]) =>
      typeof v === 'string' && !codeKey.test(k) && usableFact(k,v));
    if (!facts.length) { needsReview = true; continue; }
    rows.push({...Object.fromEntries(facts), ...(row.code ? {编码:target ? target.code : row.code} : {})});
  }
  return {rows, needsReview};
}

const factAliases = [
  ['颜色','色彩','color','colour'],['电池容量','battery capacity'],['充电方式','charging method'],
  ['分辨率','resolution','video resolution','camera resolution'],
  ['供电','供电方式','power','power source','power supply'],
  ['联网','联网方式','连接','连接方式','network','connectivity','connection type'],
  ['接口','接口类型','interface','iface','interface type'],
  ['存储上限','最大存储容量','max storage','maximum storage capacity'],
  ['麦克风','microphone'],['镜头数','lens count'],['夜视','night vision'],
  ['屏幕尺寸','screen','screen size'],['防水','waterproof'],['视角','field of view','fov'],
  ['电池','battery'],['续航','battery life'],['长度','length'],['容量','capacity'],
  ['适用型号','compatible models'],['拍照像素','photo resolution'],
];
export function matchingFactKey(key:string, existing:string[]) {
  const name = (v:string) => v.trim().replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/[_-]/g,' ');
  const aliases = factAliases.find(group => group.includes(name(key))) || [name(key)];
  return existing.find(k => aliases.includes(name(k))) || key;
}

export function rememberFact(p:Product, key:string, value:string, source:ParameterSource) {
  const list = (p.parameterEvidence ??= {})[key] ?? [];
  // The latest reading replaces earlier evidence from the same source.
  (p.parameterEvidence!)[key] = [...list.filter(v => v.source !== source), {source,value}];
}

export type ScanParameters = (candidate:Candidate,path:string,data:Buffer) => Promise<void>;
export const readScanParameters:ScanParameters = async (candidate,path,data) => {
  try {
    const result = await extractParameterRows(await parameterDocument(path,data),parameterTargets(candidate));
    candidate.specs.push(...result.rows);
    if (result.needsReview) (candidate.parameterNotes ??= []).push(reviewNote + ' · ' + basename(path));
  } catch {
    (candidate.parameterNotes ??= []).push(reviewNote + ' · ' + basename(path));
  }
  candidate.scannedParameterFile = true;
};

export function prepareFileRescan(p:Product, candidate:Candidate) {
  if (!candidate.scannedParameterFile) return;
  p.scanNotes = [...new Set([...(p.scanNotes || []).filter(n => !n.startsWith(reviewNote)), ...(candidate.parameterNotes || [])])];
  const complete = !candidate.parameterNotes?.length;
  const legacyCY03 = !p.parameterFileVersion && /CY03/i.test(p.family);
  p.parameterFileVersion = 1;
  for (const [key,value] of Object.entries(p.params)) {
    const confirmed = p.edited.includes('param/'+key) || p.paramStatus === 'confirmed';
    const oldFile = p.parameterSources?.[key] === '规格文件' ||
      (!p.parameterSources?.[key] && legacyCY03);
    // Before provenance was stored, placeholders, quoted prices and supplier fields could still enter params.
    if (confirmed || !(oldFile && (complete || legacyCY03) || !usableFact(key,value) || shippingKey(key))) continue;
    delete p.params[key];
    if (p.parameterSources) delete p.parameterSources[key];
    if (p.proposedParameterSources?.[key] === '规格文件' || !usableFact(key,value)) {
      if (p.proposedParams) delete p.proposedParams[key];
      if (p.proposedParameterSources) delete p.proposedParameterSources[key];
    }
  }
  if (complete) {
    for (const [key, list] of Object.entries(p.parameterEvidence || {})) {
      const rest = list.filter(v => v.source !== '规格文件');
      if (rest.length) p.parameterEvidence![key] = rest;
      else delete p.parameterEvidence![key];
    }
    clearLogistics(p,'规格文件');
  }
}

// A separator alone could indicate a bundle. Require one model series and
// an independently named image for every variant before splitting.
export function folderModels(name:string) {
  const parts=name.normalize('NFKC').split(/[+、,]/).map(s=>s.trim());
  if(parts.length<2 || parts.length>20)return [];
  const result:{model:string;name:string;label:string}[]=[];
  let category='',series='';
  for(const part of parts){
    const m=/^([\u4e00-\u9fff]*)\s*([a-z]{1,6})[- ]?(\d{2,6})([a-z]{0,5})\s*([\u4e00-\u9fff]*)$/i.exec(part);
    if(!m || (category && m[1] && m[1]!==category) || (series && m[2].toUpperCase()!==series))return [];
    category ||= m[1];
    series ||= m[2].toUpperCase();
    const model=series+m[3]+m[4].toUpperCase();
    if(result.some(v=>v.model===model))return [];
    result.push({model,name:category+model+m[5],label:m[5]});
  }
  return result;
}

export const modelStem=(path:string)=>basename(path).replace(/\.[^.]+$/,'').replace(/[- ]/g,'').toUpperCase();

export function modelSpecs(file:ParamDocument) {
  const results:NonNullable<Candidate['modelSpecs']> = [];
  for (const {rows} of file.sheets) {
    const names = rows.find(r=>/^(产品名称|商品名称|产品型号|型号)$/.test(r[0]));
    const skus = rows.find(r=>/^(SKU|商品编码|内部编码)$/i.test(r[0]));
    const models = rows.filter(r=>/^(产品型号|型号|product model|model)$/i.test(r[0]) && r[1]);
    const columns = names && skus ? names.slice(1).flatMap((name,i)=>{
      const tokens=name.replace(/[- ]/g,'').match(/[a-z]{1,6}\d{2,6}[a-z]*/ig);
      return tokens?.length===1 && skus[i+1] ? [{index:i+1,model:tokens[0]}] : [];
    }) : models.length===1 ? [{index:1,model:models[0][1].replace(/[- ]/g,'')}] : [];
    for(const {model,index} of columns){
      if(!/^[a-z]{1,6}\d{2,6}[a-z]*$/i.test(model))continue;
      const fields:Record<string,string> = Object.create(null);
      for(const row of rows){
        const key=row[0]?.trim(),value=row[index]?.trim();
        if(!key || !value || !usableFact(key,value) || value.startsWith('=') || key in fields)continue;
        if(/^(单件包装重量|全套包装重量|彩盒尺寸|外盒尺寸)$/.test(key)){
          fields[key==='彩盒尺寸'?'外盒尺寸':key]=value;
        } else if(key==='重量' || key==='包装尺寸'){
          for(const part of value.split(/[\n；;]/)){
            const pair=/^\s*(包装重量|全套包装重量|单件包装重量|彩盒尺寸|裸机重量)\s*[:：]\s*(.+?)\s*$/.exec(part);
            if(!pair)continue;
            const label=pair[1]==='彩盒尺寸'?'外盒尺寸':pair[1]==='包装重量'?'单件包装重量':pair[1];
            if(fields[label] && fields[label]!==pair[2])fields[label]+='；'+pair[2];
            else fields[label]=pair[2];
          }
        } else if(/^(储存|存储|像素|APP|APP名称|拍摄功能|重力传感器|芯片平台|FLASH|蓝牙|LCD|TP|马达|USB|充电方式|按键|防水|电池容量|蓝牙通话|APP系统|外观材质|产品颜色|包装清单|屏幕尺寸|分辨率|续航时间|接口|电池类型)$/i.test(key)){
          fields[key]=value;
        }
      }
      const sku=skus?.[index]?.trim();
      const trusted=sku && /^(?:YZ[A-Z\d]+|\d[A-Z]\d{3,}[A-Z\d]*)(?:-[A-Z\d]+)*$/i.test(sku);
      if(Object.keys(fields).length)results.push({model:model.toUpperCase(),fields,...(trusted?{sku}:{})});
    }
  }
  return results;
}
