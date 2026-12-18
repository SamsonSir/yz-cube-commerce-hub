import { artworkFamily } from './cockpit-asset-matcher';
import { inferBusinessLine, readySkuAsset, readyCoverAsset } from './cockpit-catalog';
import { resolveProductWeight, shippingWeight, type WeightSource } from './cockpit-catalog-parameters';
import { formatVariantSku, type ShopSkuStyle, type SkuNamingConfig } from './cockpit-shop-catalog';
import { catalogThumbnail, packagePhoto, validWhite } from './cockpit-catalog-photos';
import type { Product, Row, Voucher } from './cockpit-commerce-types';
import { digest, fail } from './cockpit-catalog';
import type { SheetFigures } from './cockpit-phase-sheet';
import { afterVoucher } from './cockpit-publish-matrix';

export type Pricing = {
  mode: 'normal' | 'no_comm';
  fx: number;
  floor: number;
  origMult: number;
  noCommFactor?: number; // Legacy configuration only.
  maxOff: number;
};
export const defaultPricing: Pricing = {
  mode: 'normal',
  fx: 9.6,
  floor: 10,
  origMult: 2,
  maxOff: 75,
};
export function validatePricing(rule: Pricing): Pricing {
  if (
    !rule ||
    !['normal', 'no_comm'].includes(rule.mode) ||
    ![rule.fx, rule.floor, rule.origMult, rule.maxOff].every(Number.isFinite) ||
    rule.fx <= 0 ||
    rule.floor < 0 ||
    rule.floor >= 100 ||
    rule.origMult <= 1 ||
    rule.maxOff <= 0 ||
    rule.maxOff >= 100
  )
    fail('请检查店铺类型、汇率、利润底线、原价倍数与最大减价');
  return rule;
}
export type PriceQuote = {
  ids: string[];
  cost: number;
  packFee?: number;
  normal: number;
  no_comm?: number;
  figures?: Partial<Record<'normal' | 'no_comm', SheetFigures>>;
};
export type RowEdit = {
  promo?: number;
  original?: number;
  stock?: number;
  enabled?: boolean;
  placeholder?: boolean;
  weight?: number;
  sku?: string;
  lossSignature?: string;
};
export type MatrixCell = {
  tier1: string;
  tier2: string;
  main?: string;
  imageMain?: string;
  placeholder?: boolean;
  sku?: string;
  price?: number;
};
export type GridInput = {
  mains: string[];
  models?: {main: string; parts: string[]; name?: string}[];
  matrix?: { tierNames: [string, string]; cells: MatrixCell[] };
  original?: number;
  accessories?: string[];
  bundles?: string[][];
  tierNames?: string[];
  stock?: number;
  skuConfig?: SkuNamingConfig;
  overrides?: Record<string, RowEdit>;
};
export type PhaseRow = Row & {
  key: string;
  modelKey: string;
  packageParts: string[];
  packFee: number | null;
  fee: number;
  feeSource?: string;
  final: number;
  margin: number | null;
  marginAfter: number | null;
  fromTable: boolean;
  sheetFigures?: SheetFigures;
  edited: boolean;
  skuEdited?: boolean;
  weightSource: WeightSource;
  weightLabel: string;
  weightEstimated: boolean;
  weightDetail: string;
  lossSignature: string;
  lossConfirmed: boolean;
};
export type GridIssue = {
  code: string;
  step: 'spec' | 'price';
  message: string;
  action: string;
  keys: string[];
};
export type Grid = {
  tiers: { name: string; options: { name: string; image: string; composition?: string[] }[] }[];
  rows: PhaseRow[];
  issues: GridIssue[];
  warnings: GridIssue[];
};
export const quoteKey = (ids: string[]) => JSON.stringify([...ids].sort());
const ceil9 = (n: number) => Math.ceil((n + 1) / 10) * 10 - 1;
const ceil999 = (n: number) =>
  n >= 1000 ? Math.ceil((n + 1) / 1000) * 1000 - 1 : Math.ceil((n + 1) / 100) * 100 - 1;
const isCard = (p: Product) => /内存卡|memory card|micro sd/i.test([p.name, p.category, p.family].join(' '));
const skuOf = (p: Product) => p.merchantCode ?? p.code;
const imageOf = (p: Product) => p.assets.some(a => a.group === '白底图')
  ? catalogThumbnail(p)?.hash ?? ''
  : readySkuAsset(p)?.hash ?? catalogThumbnail(p)?.hash ?? readyCoverAsset(p)?.hash ?? '';
const choices = ['Model', 'Package', 'Memory Card', 'Capacity', 'Power', 'Cable', 'Color', 'Size', 'Resolution', 'Version', 'Style', 'Type', 'Option'];
function codes(value: string[], limit = 1000) {
  if (
    !Array.isArray(value) ||
    value.length > limit ||
    value.some((v) => typeof v !== 'string' || !v.trim()) ||
    new Set(value).size !== value.length
  )
    fail('请选择有效且不重复的商品');
  return value;
}
const HAS_CJK_PRICE = /[\u3400-\u9fff]/;

export function englishOptionLabel(p: Product, rawInput?: string): string {
  const raw = (rawInput ?? p.optionName ?? p.name ?? '').trim();
  if (!raw) return skuOf(p);
  if (!HAS_CJK_PRICE.test(raw)) return raw;
  if (isCard(p)) {
    const size = (p.code.match(/(16|32|64|128|256|512)(?:SD|G)/i) ||
      raw.match(/(16|32|64|128|256|512)\s*G/i))?.[1];
    if (size) return size + 'GB';
  }
  const fullText = [raw, p.name, p.category, p.family].filter(Boolean).join(' ');
  const isStorage = inferBusinessLine(p) === '收纳家居';
  if (isStorage) {
    let s = raw
      .normalize('NFKC')
      .replace(/^\s*(?:水桶架|饮水机架|碗碟[架柜]|沥水架|晾衣[架杆]|双杆水管晾衣架|单杆水管晾衣架|燃气灶置物架|燃气灶架|厨房置物架|置物架|收纳架|储物架|鞋架|学习方桌|学习桌|转角桌|电脑桌|折叠桌|书桌|餐边柜|厨房柜|衣柜|床架)\s*/g, '')
      .replace(/\s*[-－]?\s*(?:加厚[板版款]?|[+＋])$/, '')
      .replace(/(\d+)\s*层/g, '$1-Tier ')
      .replace(/单层/g, '1-Tier ')
      .replace(/双层/g, '2-Tier ')
      .replace(/三层/g, '3-Tier ')
      .replace(/四层/g, '4-Tier ')
      .replace(/五层/g, '5-Tier ')
      .replace(/六层/g, '6-Tier ')
      .replace(/双杆/g, 'Double Rod ')
      .replace(/单杆/g, 'Single Rod ')
      .replace(/带抽屉|抽拉/g, 'Drawer ')
      .replace(/带门/g, 'With Door ')
      .replace(/带盖/g, 'With Cover ')
      .replace(/带轮/g, 'With Wheels ')
      .replace(/左转角|左边|左/g, 'Left ')
      .replace(/右转角|右边|右/g, 'Right ')
      .replace(/折叠/g, 'Foldable ')
      .replace(/伸缩/g, 'Retractable ')
      .replace(/加厚[板版款]?/g, 'Thickened ')
      .replace(/普通[板版款]?|标准[板版款]?|常规[板版款]?/g, 'Standard ')
      .replace(/浅胡桃|原木色|原木|木色/g, 'Natural Wood')
      .replace(/黑胡桃|深胡桃|胡桃木|胡桃色/g, 'Walnut')
      .replace(/暖白/g, 'Warm White')
      .replace(/不锈钢色|钢色|银色|银/g, 'Silver')
      .replace(/黑色|黑/g, 'Black')
      .replace(/白色|白/g, 'White')
      .replace(/灰色|灰/g, 'Gray')
      .replace(/棕色|棕|咖色/g, 'Brown')
      .replace(/金色|金/g, 'Gold')
      .replace(/蓝色|蓝/g, 'Blue')
      .replace(/粉色|粉/g, 'Pink')
      .replace(/绿色|绿/g, 'Green')
      .replace(/长/g, '')
      .replace(/[—–\-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    // Strip any leftover Chinese tokens cleanly while keeping measurements & translated terms
    s = s.replace(/[\u3400-\u9fff]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (s && !HAS_CJK_PRICE.test(s)) return s;
    const mc = (p.merchantCode || p.code).replace(/@UP$/i, '');
    return !HAS_CJK_PRICE.test(mc) ? mc : 'Standard';
  }
  // 3C / cross-category English buyer option labels
  const colorFromParams = [p.params?.caseColor, p.params?.bandColor, p.params?.color, p.params?.['颜色']]
    .find((v) => v && !HAS_CJK_PRICE.test(v))
    ?.replace(/-tone$/i, '')
    .trim();
  if (/石英表/i.test(fullText)) return colorFromParams || 'Gold';
  const modelMatch = raw.match(/\b([A-Za-z]{1,4}\d{1,4}[A-Za-z0-9-]*)\b/);
  const colorToken = /黑色|黑|black/i.test(raw) ? 'Black'
    : /白色|白|white/i.test(raw) ? 'White'
    : /米色|米白|beige/i.test(raw) ? 'Beige'
    : /金色|金|gold/i.test(raw) ? 'Gold'
    : /银色|银|silver/i.test(raw) ? 'Silver'
    : /哑光|matte/i.test(raw) ? 'Matte'
    : /亮面|glossy/i.test(raw) ? 'Glossy'
    : '';
  const netToken = /(?:^|[^0-9a-z])4g(?![a-z])/i.test(raw) ? '4G' : /wi[- ]?fi|无线/i.test(raw) ? 'WiFi' : '';
  const resToken = raw.match(/\b(\d+(?:\.\d+)?MP|1080P|2\.?5K|2K|4K)\b/i)?.[1]?.toUpperCase() || '';
  if (modelMatch) {
    const parts = [modelMatch[1], netToken, resToken, colorToken].filter(Boolean);
    return [...new Set(parts)].join(' ');
  }
  if (/备用电源|\bups\b/i.test(fullText)) return 'UPS Power';
  if (/延长线|电源线/i.test(fullText)) {
    const len = raw.match(/(\d+(?:\.\d+)?)\s*(?:m|米)/i)?.[1];
    return len ? `${len}M Extension Cord` : 'Extension Cord';
  }
  if (/智能手表/i.test(fullText)) return colorToken ? `Smart Watch ${colorToken}` : 'Smart Watch';
  if (/门锁/i.test(fullText)) return colorToken ? `Smart Lock ${colorToken}` : 'Smart Lock';
  if (/投影仪/i.test(fullText)) return colorToken ? `Projector ${colorToken}` : 'Projector';
  if (/加湿器/i.test(fullText)) return colorToken || 'Humidifier';
  if (/除湿/i.test(fullText)) return colorToken || 'Dehumidifier';
  if (/风扇/i.test(fullText)) return colorToken || 'Mini Fan';
  if (/支架/i.test(fullText)) return colorToken || 'Phone Stand';
  if (/眼镜/i.test(fullText)) return colorToken || 'Smart Glasses';
  const stripped = [netToken, resToken, colorToken, raw.replace(/[\u3400-\u9fff]+/g, ' ').trim()]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped && !HAS_CJK_PRICE.test(stripped)) return stripped;
  const fallback = p.merchantCode && !p.merchantCode.startsWith('pending-') && !HAS_CJK_PRICE.test(p.merchantCode)
    ? p.merchantCode
    : 'Standard';
  return fallback;
}

function optionName(p: Product) {
  if (p.optionName) return HAS_CJK_PRICE.test(p.optionName) ? englishOptionLabel(p, p.optionName) : p.optionName;
  if (isCard(p)) {
    const size = (p.code.match(/(16|32|64|128|256|512)(?:SD|G)/i) ||
      p.name.match(/(16|32|64|128|256|512)\s*G/i))?.[1];
    if (size) return size + 'GB';
  }
  return englishOptionLabel(p, p.name || skuOf(p));
}
function disambiguatedMainLabel(main: Product, allMains: Product[]): string {
  const base = optionName(main);
  if (main.edited.includes('optionName')) return base;
  const dupCount = allMains.filter((m) => optionName(m) === base).length;
  if (dupCount < 2) return base;
  const full = main.name.trim();
  if (full && full.length <= 40 && !allMains.some((other) => other !== main && other.name.trim() === full)) {
    return full;
  }
  const fam = (main.family || '').trim();
  if (fam && !base.toLowerCase().includes(fam.toLowerCase())) {
    const joined = `${fam} ${base}`.trim();
    if (joined.length <= 40) return joined;
  }
  return main.merchantCode?.trim() || main.name.trim() || base;
}
function modelOptions(input: GridInput, mains: Product[], get: (code: string) => Product) {
  if (input.models !== undefined && (!Array.isArray(input.models) || input.models.length > 1000))
    fail('请选择有效的合成型号');
  const modelKeys = new Set<string>();
  const models = mains.map(main => ({main, fixed: [] as Product[], name: disambiguatedMainLabel(main, mains), key: main.code}));
  for (const model of input.models ?? []) {
    if (!model || !input.mains.includes(model.main) || !Array.isArray(model.parts) || !model.parts.length)
      fail('合成型号需要主商品和配件');
    const main = get(model.main);
    const fixed = [...codes(model.parts)].sort().map(get);
    const hostLabels = [main.name, main.optionName, main.category, main.family, main.code]
      .map(label => label?.toLowerCase() || '');
    const fits = (part: Product) => !part.tags.length || part.tags.some(tag =>
      /通用|全部/.test(tag) || hostLabels.some(label => label.includes(tag.toLowerCase())));
    if (fixed.some(part => part.role !== '配件' || !fits(part)))
      fail('有配件不适用于所选主商品');
    const key = JSON.stringify([main.code, fixed.map(p => p.code)]);
    if (modelKeys.has(key)) fail('合成型号重复');
    if (model.name !== undefined && (typeof model.name !== 'string' || !model.name.trim() || model.name.length > 100))
      fail('请填写有效的型号名称');
    modelKeys.add(key);
    const baseMain = disambiguatedMainLabel(main, mains);
    models.push({main, fixed, key, name: model.name?.trim() || [baseMain, ...fixed.map(optionName)].join(' + ')});
  }
  // A shared label such as 4G is only unique inside its source folder.
  const counts=new Map<string,number>();
  for(const m of models)counts.set(m.name,(counts.get(m.name)||0)+1);
  for(const m of models){
    if(m.fixed.length || m.main.edited.includes('optionName') || (counts.get(m.name)||0)<2)continue;
    const full=m.main.name.trim();
    if(full && full.length<=40 && !models.some(other=>other!==m && (other.name===full||other.main.name===full)))
      m.name=full;
  }
  return models;
}
export function validateSkuConfig(input: unknown): SkuNamingConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('请核对货号生成规则');
  const config = input as SkuNamingConfig;
  if (!['generic', 'shop', 'custom'].includes(config.mode)) return fail('请核对货号生成规则');
  if (config.separator !== undefined && !['-', '+', '_'].includes(config.separator))
    return fail('货号分隔符仅支持 -、+ 或 _');
  if (config.parts !== undefined && (!Array.isArray(config.parts) || !config.parts.length ||
      config.parts.some(part => !['code', 'model', 'version', 'network', 'color', 'accessory', 'capacity'].includes(part))))
    return fail('请核对自定义货号字段');
  return config;
}
function validateEdits(input: GridInput) {
  if (input.original !== undefined && (!Number.isFinite(input.original) || input.original <= 0)) fail('全部规格原价无效');
  if (input.stock !== undefined && (!Number.isSafeInteger(input.stock) || input.stock < 0)) fail('库存无效');
  if (input.skuConfig !== undefined) validateSkuConfig(input.skuConfig);
  if (input.matrix !== undefined) {
    if (
      !input.matrix ||
      typeof input.matrix !== 'object' ||
      !Array.isArray(input.matrix.tierNames) ||
      input.matrix.tierNames.length !== 2 ||
      input.matrix.tierNames.some((n) => typeof n !== 'string' || !n.trim() || n.trim().length > 40) ||
      input.matrix.tierNames[0].trim() === input.matrix.tierNames[1].trim() ||
      !Array.isArray(input.matrix.cells) ||
      !input.matrix.cells.length ||
      input.matrix.cells.length > 1000
    )
      fail('请核对双层规格矩阵结构');
    for (const c of input.matrix.cells) {
      if (
        !c ||
        typeof c !== 'object' ||
        typeof c.tier1 !== 'string' || !c.tier1.trim() ||
        typeof c.tier2 !== 'string' || !c.tier2.trim() ||
        (!c.main && !c.imageMain) ||
        (c.price !== undefined && (!Number.isFinite(c.price) || c.price <= 0)) ||
        (c.sku !== undefined && (typeof c.sku !== 'string' || c.sku.trim().length > 100))
      )
        fail('请核对双层规格矩阵明细');
    }
  }
  if (input.overrides === undefined) return;
  if (!input.overrides || typeof input.overrides !== 'object' || Array.isArray(input.overrides))
    fail('规格改动无效');
  for (const v of Object.values(input.overrides)) {
    if (
      !v ||
      typeof v !== 'object' ||
      Array.isArray(v) ||
      Object.keys(v).some((k) => !['original', 'promo', 'enabled', 'placeholder', 'stock', 'weight', 'sku', 'lossSignature'].includes(k)) ||
      [v.original, v.promo, v.weight].some((n) => n !== undefined && (!Number.isFinite(n) || n <= 0)) ||
      (v.enabled !== undefined && typeof v.enabled !== 'boolean') ||
      (v.placeholder !== undefined && typeof v.placeholder !== 'boolean') ||
      (v.stock !== undefined && (!Number.isSafeInteger(v.stock) || v.stock < 0)) ||
      (v.sku !== undefined && (typeof v.sku !== 'string' || v.sku.trim().length > 100)) ||
      (v.lossSignature !== undefined && typeof v.lossSignature !== 'string')
    )
      fail('请检查手改的价格、库存、重量、货号及销售状态');
  }
}
export type GridShopOptions = {
  shopWeights?: Record<string, { weight: number | null; shopName?: string; itemId?: number }>;
  shopStyle?: ShopSkuStyle;
};
export function priceGrid(
  products: Product[],
  input: GridInput,
  rule = defaultPricing,
  quotes: PriceQuote[] = [],
  vouchers: Voucher[] = [],
  shopOptions?: GridShopOptions,
): Grid {
  validatePricing(rule);
  validateEdits(input);
  const resolvedWeights = new Map(
    products.map((p) => [p.code, resolveProductWeight(p, products, shopOptions?.shopWeights?.[p.code])]),
  );
  const byId = new Map(products.map((p) => [p.code, {...p,weight:shippingWeight(p)}]));
  const get = (id: string) => byId.get(id) || fail('找不到组成商品 ' + id);
  const mains = codes(input.mains).map(get);
  const table = new Map(quotes.map((q) => [quoteKey(q.ids), q]));
  const rows: PhaseRow[] = [];
  const issues: GridIssue[] = [],
    warnings: GridIssue[] = [];
  const add = (
    arr: GridIssue[],
    code: string,
    step: GridIssue['step'],
    message: string,
    action: string,
    key: string,
  ) => {
    const issue = arr.find((i) => i.code === code);
    if (issue) issue.keys.push(key);
    else arr.push({ code, step, message, action, keys: key ? [key] : [] });
  };
  const selectedCoordinates = new Set<string>();

  const hasAccessoryMain = mains.some((p) => p.role === '配件');
  const hasHostMain = mains.some((p) => p.role !== '配件');
  if (hasAccessoryMain && hasHostMain) fail('请勿在同一条链接的主商品列表中混选主商品和配件');
  const standaloneAccessory = hasAccessoryMain && !hasHostMain;

  if (input.matrix) {
    const tiers: Grid['tiers'] = (input.tierNames && input.tierNames.length === 2 ? input.tierNames : input.matrix.tierNames).map(
      (name) => ({ name: name.trim(), options: [] }),
    );
    for (const cell of input.matrix.cells) {
      const t1 = cell.tier1.trim(),
        t2 = cell.tier2.trim();
      const key = JSON.stringify(['matrix', t1, t2]);
      const edit = input.overrides?.[key] || {};
      const host = cell.main ? get(cell.main) : get(cell.imageMain || mains[0].code);
      const imgHost = cell.imageMain ? get(cell.imageMain) : host;
      const isPlaceholder =
        edit.placeholder !== undefined
          ? edit.placeholder
          : cell.placeholder === true || !cell.main;
      const enabled = edit.enabled !== false;
      const stock = edit.stock ?? (isPlaceholder ? 0 : (input.stock ?? 5000));
      const options = [t1, t2];
      const image = imageOf(imgHost);
      for (const [index, name] of options.entries()) {
        const tier = tiers[index];
        if (!tier.options.some((o) => o.name === name))
          tier.options.push({ name, image: index === 0 ? image : '' });
      }
      const quote = cell.main ? table.get(quoteKey([host.code])) : undefined;
      const retail = cell.main ? (host.storePrices?.normal ?? host.price) : null;
      const manual = (field: string) => !!cell.main && host.edited.includes(field);
      const normal = manual('price') || manual('storePrices') ? retail : (quote?.normal ?? retail);
      const special = /行车记录仪|门锁/.test(host.category);
      const sheetFigures = quote?.figures?.[rule.mode];
      const fee = sheetFigures?.feeRate ?? (rule.mode === 'normal' ? (special ? 0.251 : 0.231) : 0.146);
      const cost = isPlaceholder ? null : (manual('cost') ? host.cost : (quote?.cost ?? host.cost));
      const packFee = isPlaceholder
        ? null
        : host.edited.includes('packFee')
          ? (host.packFee ?? null)
          : (quote?.packFee ?? host.packFee ?? null);
      const cashCost = cost !== null && packFee !== null ? (cost + packFee) * rule.fx : null;
      const fallback = cashCost === null ? 0 : ceil9(cashCost / Math.max(0.2, 1 - fee - (rule.floor + 8) / 100));
      const normalPrice = normal ?? fallback;
      const noComm = manual('storePrices') ? host.storePrices?.no_comm : (quote?.no_comm ?? host.storePrices?.no_comm);
      const promo = isPlaceholder
        ? (edit.promo ?? cell.price ?? 0)
        : (edit.promo ?? (rule.mode === 'normal' ? normalPrice : (noComm ?? normalPrice)));
      const original = promo > 0 ? ceil999(promo * (isPlaceholder ? 1.15 : rule.origMult)) : 0;
      const final = promo > 0 ? Math.min(promo, ...vouchers.map((v) => afterVoucher(promo, v))) : 0;
      const marginAt = (price: number) =>
        isPlaceholder || cashCost === null || price <= 0 ? null : (1 - fee - cashCost / price) * 100;
      const margin = marginAt(promo),
        marginAfter = marginAt(final);
      const generatedSku =
        cell.sku?.trim() ||
        (cell.main ? formatVariantSku(host, [], input.skuConfig, shopOptions?.shopStyle) : `${t1}-${t2}`);
      const sku = edit.sku?.trim() || generatedSku;
      const mainResolved = resolvedWeights.get(imgHost.code)!;
      const rowWeight = edit.weight ?? mainResolved.value;
      const weightSource: WeightSource = edit.weight != null ? 'manual' : mainResolved.source;
      const weightLabel = edit.weight != null ? '人工填写' : mainResolved.label;
      const weightEstimated = edit.weight != null ? false : mainResolved.estimated;
      const weightDetail = edit.weight != null ? '运营在工作台人工填写' : mainResolved.detail;
      rows.push({
        key,
        main: host.code,
        modelKey: t1,
        parts: [],
        packageParts: [],
        enabled,
        placeholder: isPlaceholder,
        sku,
        skuEdited: !!edit.sku?.trim(),
        stock,
        limit: 0,
        weight: rowWeight,
        weightSource,
        weightLabel,
        weightEstimated,
        weightDetail,
        image,
        options,
        cost,
        base: isPlaceholder ? null : normal,
        original,
        promo,
        fee,
        feeSource: isPlaceholder ? '占位规格' : sheetFigures?.feeRate != null ? '本规格价格表' : '店铺及类目估算',
        packFee,
        margin,
        marginAfter,
        final,
        fromTable: !isPlaceholder && (!!quote || retail != null),
        sheetFigures: isPlaceholder ? undefined : sheetFigures,
        edited: edit.promo !== undefined,
        lossSignature: '',
        lossConfirmed: false,
      });
      if (!enabled) continue;
      const coord = JSON.stringify(options);
      if (selectedCoordinates.has(coord))
        add(issues, 'option', 'spec', '规格显示名重复', '修改规格名', key);
      selectedCoordinates.add(coord);
      if (!sku.trim()) add(issues, 'code', 'spec', '货号不能为空', '改货号', key);
      if (!image) add(issues, 'image', 'spec', '第一层规格缺图', '补规格图', key);
      if (!isPlaceholder) {
        if (cashCost === null) add(issues, 'cost', 'price', '成本或打包费待补', '去补齐', key);
        if (!stock) add(issues, 'stock', 'price', '在卖规格需要库存', '改库存', key);
        if (margin !== null && margin >= 0 && margin < rule.floor)
          add(warnings, 'low', 'price', '利润低于底线', '查看规格', key);
        if (marginAfter !== null && marginAfter < 0 && (margin ?? 0) >= 0)
          add(warnings, 'voucherLoss', 'price', '用券后亏本', '查看规格', key);
      }
    }
    const enabledInStock = rows.filter((r) => r.enabled && !r.placeholder);
    const original =
      input.original ??
      Math.max(
        0,
        ...enabledInStock.map((r) => r.original),
        ...rows.filter((r) => r.enabled && r.placeholder && r.promo > 0).map((r) => ceil999(r.promo * 1.15)),
      );
    for (const row of rows) {
      row.original = original;
      if (row.placeholder && row.promo <= 0 && original > 0) {
        row.promo = Math.max(1, Math.min(original - 1, Math.round(original * 0.8)));
        row.final = row.promo;
      }
      row.lossSignature = digest(JSON.stringify([row.key, row.cost, row.packFee, original, row.promo, row.fee, rule.fx]));
      const sheetNonLoss = row.fromTable && !row.edited && row.sheetFigures?.margin != null && row.sheetFigures.margin >= 0;
      const loss = !row.placeholder && row.margin !== null && row.margin < 0 && !sheetNonLoss;
      row.lossConfirmed = loss && input.overrides?.[row.key]?.lossSignature === row.lossSignature;
      if (!row.enabled) continue;
      const variant = row.options.join(' / ');
      if (row.placeholder) {
        if (row.promo <= 0 || original < row.promo)
          issues.push({ code: 'depth', step: 'price', message: variant + ' 的占位价须大于零且不超过原价', action: '改价格', keys: [row.key] });
        continue;
      }
      if (row.promo <= 0 || original <= row.promo)
        issues.push({ code: 'depth', step: 'price', message: variant + ' 的折扣价须低于原价且大于零', action: '改价格', keys: [row.key] });
      else if (100 * (original - row.promo) > rule.maxOff * original + 1e-8)
        issues.push({ code: 'depth', step: 'price', message: variant + ' 减价超过 ' + rule.maxOff + '%', action: '提高折扣价或不卖', keys: [row.key] });
      if (loss && !row.lossConfirmed) add(issues, 'loss', 'price', '亏本规格还没确认照卖', '确认照卖', row.key);
      if (row.lossConfirmed) add(warnings, 'confirmedLoss', 'price', '亏本规格已确认照卖', '查看规格', row.key);
    }
    if (!mains.length) add(issues, 'mains', 'spec', '还没选主商品', '选主商品', '');
    else if (!rows.some((r) => r.enabled)) add(issues, 'enabled', 'spec', '至少要卖 1 个规格', '勾选规格', '');
    else if (!rows.some((r) => r.enabled && r.stock > 0))
      add(issues, 'stock', 'price', '至少需要 1 个有库存的在售规格', '改库存', '');
    return { tiers, rows, issues, warnings };
  }

  const parts = codes(input.accessories || []).map(get);
  const bundles = input.bundles ?? [];
  if (
    !Array.isArray(bundles) ||
    bundles.some((b) => !Array.isArray(b) || b.length < 2) ||
    bundles.length > 1000
  )
    fail('合成一列时至少选择两个配件');
  const combined = bundles.map((b) => codes(b).map(get));
  if (standaloneAccessory && (parts.length > 0 || combined.length > 0 || (input.models?.length ?? 0) > 0))
    fail('单独上架配件时不需要再搭售其他配件');
  if (
    [...parts, ...combined.flat()].some((p) => p.role !== '配件') ||
    combined.flat().some(isCard)
  )
    fail('请检查主商品、竖排内存卡和横排配件');
  const vertical = parts.filter(isCard);
  const columns = [...parts.filter((p) => !isCard(p)).map((p) => [p]), ...combined];
  if (new Set(columns.map((parts) => quoteKey(parts.map((p) => p.code)))).size !== columns.length)
    fail('配件组合重复');
  const models = modelOptions(input,mains,get);
  const max = models.length * (vertical.length + 1) * (columns.length + 1);
  if (max > 1000) fail('请减少组合数量，每条链接最多预览 1000 个规格');
  const multi = models.length > 1;
  const tierNames = multi
    ? [standaloneAccessory && mains.every(isCard) ? 'Capacity' : 'Model', ...(vertical.length || columns.length ? ['Package'] : [])]
    : [...(vertical.length ? ['Memory Card'] : []), ...(columns.length ? ['Package'] : [])];
  if (!tierNames.length && mains.length) tierNames.push(standaloneAccessory && mains.every(isCard) ? 'Capacity' : 'Model');
  if (
    input.tierNames &&
    (!Array.isArray(input.tierNames) ||
      input.tierNames.length !== tierNames.length ||
      new Set(input.tierNames).size !== input.tierNames.length ||
      input.tierNames.some((n) => !choices.includes(n)))
  )
    fail('所选规格名与商品组合不符');
  const tiers: Grid['tiers'] = (input.tierNames || tierNames).map((name) => ({ name, options: [] }));
  for (const {main, fixed, name: modelName, key: modelKey} of models) {
    // Only the first Shopee tier owns an image. Never bake a variable second-tier
    // selection into a shared first-tier image.
    const pictures = new Map<string, {image:string; composition?:string[]}>();
    const firstTierPicture = (parts: Product[]) => {
      if (!parts.length) return {image:imageOf(main), composition:undefined};
      const key = quoteKey(parts.map(p=>p.code));
      const cached = pictures.get(key);
      if (cached) return cached;
      const bundle = packagePhoto(main,parts);
      const whites = [main,...parts].map(p=>p.assets.find(a=>a.group==='白底图' && validWhite(p,a))?.hash);
      const composition = !bundle && whites.every((v): v is string => !!v) ? whites : undefined;
      const image = bundle?.hash ?? (composition ? digest(JSON.stringify(['model-photo-v1',composition])) : '');
      const picture = {image,composition};
      pictures.set(key,picture);
      return picture;
    };
    for (const card of [null, ...vertical])
      for (const column of [[], ...columns]) {
        const accessories = [...(card ? [card] : []), ...column];
        const items = [main, ...fixed, ...accessories],
          ids = items.map((p) => p.code),
          key = fixed.length ? JSON.stringify([modelKey, accessories.map(p => p.code).sort()]) : quoteKey(ids);
        const edit = input.overrides?.[key] || {};
        const quote = table.get(quoteKey(ids));
        const modelQuote = fixed.length ? table.get(quoteKey([main.code,...fixed.map(p => p.code)])) : undefined;
        const retail = items.length === 1 ? (main.storePrices?.normal ?? main.price) : null;
        const manual = (field: string) => items.length === 1 && main.edited.includes(field);
        const normal = manual('price') || manual('storePrices') ? retail : (quote?.normal ?? retail);
        const special = /行车记录仪|门锁/.test(main.category);
        const sheetFigures = quote?.figures?.[rule.mode];
        const hostRate = table.get(quoteKey([main.code]))?.figures?.[rule.mode]?.feeRate;
        const fee =
          sheetFigures?.feeRate ?? hostRate ?? (rule.mode === 'normal' ? (special ? 0.251 : 0.231) : 0.146);
        const sum = (field: 'weight' | 'cost') =>
          items.every((p) => p[field] != null) ? items.reduce((a, p) => a + p[field]!, 0) : null;
        const cost = manual('cost') ? main.cost : (quote?.cost ?? (modelQuote && accessories.every(p => p.cost !== null)
          ? modelQuote.cost + accessories.reduce((total,p) => total + p.cost!,0) : sum('cost'))),
          packFee = main.edited.includes('packFee')
            ? (main.packFee ?? null)
            : (quote?.packFee ?? modelQuote?.packFee ?? main.packFee ?? null);
        const cashCost = cost !== null && packFee !== null ? (cost + packFee) * rule.fx : null;
        const fallback =
          cashCost === null ? 0 : ceil9(cashCost / Math.max(0.2, 1 - fee - (rule.floor + 8) / 100));
        const normalPrice = normal ?? fallback;
        const noComm = manual('storePrices')
          ? main.storePrices?.no_comm
          : (quote?.no_comm ?? (items.length === 1 ? main.storePrices?.no_comm : undefined));
        const promo =
          edit.promo ??
          (rule.mode === 'normal' ? normalPrice : (noComm ?? normalPrice));
        const original = ceil999(promo * rule.origMult);
        const final = Math.min(promo, ...vouchers.map((v) => afterVoucher(promo, v)));
        const marginAt = (price: number) =>
          cashCost === null || price <= 0 ? null : (1 - fee - cashCost / price) * 100;
        const margin = marginAt(promo),
          marginAfter = marginAt(final);
        const cardName = card ? optionName(card) : 'No Card';
        const columnName = column.map(optionName).join(' + ') || 'No Cable';
        const emptySecondTier = vertical.length > 0 && !columns.length ? 'No Card' : 'Camera Only';
        const options = multi
          ? [
              modelName,
              ...(tiers.length === 2 ? [accessories.map(optionName).join(' + ') || emptySecondTier] : []),
            ]
          : [...(vertical.length ? [cardName] : []), ...(columns.length ? [columnName] : [])];
        if (!options.length) options.push(optionName(main));
        const pictureParts = multi ? fixed : vertical.length ? (card ? [card] : []) : column;
        const {image,composition} = firstTierPicture(pictureParts);
        for (const [index, name] of options.entries()) {
          const tier = tiers[index];
          if (!tier.options.some((o) => o.name === name))
            tier.options.push({ name, image: index === 0 ? image : '', ...(index === 0 && composition ? {composition} : {}) });
        }
        const isPlaceholder = edit.placeholder === true;
        const stock = edit.stock ?? (isPlaceholder ? 0 : (input.stock ?? 5000)),
          enabled = edit.enabled !== false;
        const allParts = [...fixed, ...accessories];
        const isCatalogGeneratedCode = (code: string) => code.startsWith('pending-') || code.startsWith('manual-');
        const useLegacySku =
          !input.skuConfig &&
          !isCatalogGeneratedCode(main.code) &&
          items.every((p) => !!skuOf(p).trim()) &&
          allParts.every((p) => !isCatalogGeneratedCode(p.code) || !!p.merchantCode);
        const generatedSku = useLegacySku
          ? items.map(skuOf).join('+')
          : formatVariantSku(main, allParts, input.skuConfig, shopOptions?.shopStyle);
        const sku = edit.sku?.trim() || generatedSku;
        const itemWeights = items.map((p) => resolvedWeights.get(p.code)!);
        const resolvedSum = Math.round(itemWeights.reduce((total, w) => total + w.value, 0) * 1000) / 1000;
        const mainResolved = itemWeights[0];
        const rowWeight = edit.weight ?? resolvedSum;
        const weightSource: WeightSource = edit.weight != null ? 'manual' : mainResolved.source;
        const weightLabel = edit.weight != null ? '人工填写' : mainResolved.label;
        const weightEstimated = edit.weight != null ? false : itemWeights.some((w) => w.estimated);
        const weightDetail =
          edit.weight != null
            ? '运营在工作台人工填写'
            : mainResolved.detail + (allParts.length ? `（含配件共 ${resolvedSum} kg）` : '');
        rows.push({
          key,
          main: main.code,
          modelKey,
          parts: allParts.map((p) => p.code),
          packageParts: accessories.map(p => p.code),
          enabled,
          placeholder: isPlaceholder,
          sku,
          skuEdited: !!edit.sku?.trim(),
          stock,
          limit: 0,
          weight: rowWeight,
          weightSource,
          weightLabel,
          weightEstimated,
          weightDetail,
          image,
          options,
          cost,
          base: normal,
          original,
          promo,
          fee,
          feeSource: sheetFigures?.feeRate != null ? '本规格价格表' : hostRate != null ? '主商品价格表' : '店铺及类目估算',
          packFee,
          margin,
          marginAfter,
          final,
          fromTable: !!quote || retail != null,
          sheetFigures,
          edited: edit.promo !== undefined,
          lossSignature: '',
          lossConfirmed: false,
        });
        if (!enabled) continue;
        const coord = JSON.stringify(options);
        if (selectedCoordinates.has(coord))
          add(issues, 'option', 'spec', '规格显示名重复', '修改规格名', key);
        selectedCoordinates.add(coord);
        if (!sku.trim()) add(issues, 'code', 'spec', '货号不能为空', '改货号', key);
        if (!image) {
          const names = pictureParts.length ? [main,...pictureParts]
            .filter(p=>!p.assets.some(a=>a.group==='白底图' && validWhite(p,a))).map(p=>p.name) : [];
          const message = names.length ? '组合已计入配件，出图前请补「'+names.join('、')+'」的白底图或上传套餐规格图' : '第一层规格缺图';
          add(issues, 'image', 'spec', message, '补规格图', key);
        }
        if (!isPlaceholder) {
          if (cashCost === null) add(issues, 'cost', 'price', '成本或打包费待补', '去补齐', key);
          if (!stock) add(issues, 'stock', 'price', '在卖规格需要库存', '改库存', key);
          if (margin !== null && margin >= 0 && margin < rule.floor)
            add(warnings, 'low', 'price', '利润低于底线', '查看规格', key);
          if (marginAfter !== null && marginAfter < 0 && (margin ?? 0) >= 0)
            add(warnings, 'voucherLoss', 'price', '用券后亏本', '查看规格', key);
        }
      }
  }
  const original = input.original ?? Math.max(0,...rows.filter(r => r.enabled && !r.placeholder).map(r => r.original));
  for (const row of rows) {
    row.original = original;
    if (row.placeholder && row.promo <= 0 && original > 0) {
      row.promo = Math.max(1, Math.min(original - 1, Math.round(original * 0.8)));
      row.final = row.promo;
    }
    row.lossSignature = digest(JSON.stringify([row.key,row.cost,row.packFee,original,row.promo,row.fee,rule.fx]));
    const sheetNonLoss = row.fromTable && !row.edited && row.sheetFigures?.margin != null && row.sheetFigures.margin >= 0;
    const loss = !row.placeholder && row.margin !== null && row.margin < 0 && !sheetNonLoss;
    row.lossConfirmed = loss && input.overrides?.[row.key]?.lossSignature === row.lossSignature;
    if (!row.enabled) continue;
    const variant = row.options.join(' / ');
    if (row.placeholder) {
      if (row.promo <= 0 || original < row.promo)
        issues.push({code:'depth',step:'price',message:variant + ' 的占位价须大于零且不超过原价',action:'改价格',keys:[row.key]});
      continue;
    }
    if (row.promo <= 0 || original <= row.promo)
      issues.push({code:'depth',step:'price',message:variant + ' 的折扣价须低于原价且大于零',action:'改价格',keys:[row.key]});
    else if (100 * (original - row.promo) > rule.maxOff * original + 1e-8)
      issues.push({code:'depth',step:'price',message:variant + ' 减价超过 ' + rule.maxOff + '%',action:'提高折扣价或不卖',keys:[row.key]});
    if (loss && !row.lossConfirmed) add(issues, 'loss', 'price', '亏本规格还没确认照卖', '确认照卖', row.key);
    if (row.lossConfirmed) add(warnings, 'confirmedLoss', 'price', '亏本规格已确认照卖', '查看规格', row.key);
  }
  if (!mains.length) add(issues, 'mains', 'spec', '还没选主商品', '选主商品', '');
  else if (!rows.some((r) => r.enabled)) add(issues, 'enabled', 'spec', '至少要卖 1 个规格', '勾选规格', '');
  else if (!rows.some((r) => r.enabled && r.stock > 0))
    add(issues, 'stock', 'price', '至少需要 1 个有库存的在售规格', '改库存', '');
  return { tiers, rows, issues, warnings };
}
export function priceImpact(grids: Grid[], floor = defaultPricing.floor) {
  const rows = grids.flatMap((g) => g.rows.filter((r) => r.enabled && r.margin !== null));
  return {
    links: grids.length,
    specifications: rows.length,
    belowFloor: rows.filter((r) => r.margin! < floor).length,
    loss: rows.filter((r) => r.margin! < 0).length,
    voucherLoss: rows.filter((r) => r.marginAfter !== null && r.marginAfter < 0).length,
  };
}

function cardOrder(p: Product): number {
  const m = [p.optionName, p.code, p.name].join(' ').match(/(16|32|64|128|256|512)\s*(?:GB?|SD)/i);
  return m ? Number(m[1]) : 9999;
}

/**
 * Automatically assemble a ready-to-list multi-version / multi-accessory spec from the catalog and price table:
 * 1. Pull in active same-family sibling versions (e.g. SC28 WiFi + SC28 4G, Q20 1080P/2K/4K).
 * 2. Attach quoted memory cards and non-card accessory kits (only when images can be resolved cleanly).
 * 3. Respect Shopee's 50-model cap and choose a clean unified X999/X99 original price within maxOff.
 */
export function autoAssembleSpec(
  requestedMains: string[],
  products: Product[],
  quotes: PriceQuote[],
  rule = defaultPricing,
  maxModels = 50,
): GridInput {
  const activeByCode = new Map(products.filter((p) => !p.archived).map((p) => [p.code, p]));
  const requestedActive = requestedMains
    .map((code) => activeByCode.get(code))
    .filter((p): p is Product => !!p);
  if (!requestedActive.length) return { mains: requestedMains };

  // Standalone accessory publishing (e.g. 16/32/64/128GB SD Card, 4G SIM Card, Cable, UPS)
  if (requestedActive.every((p) => p.role === '配件')) {
    const accList = [...requestedActive];
    if (accList.every(isCard)) {
      const siblingCards = products.filter(
        (p) =>
          !p.archived &&
          p.role === '配件' &&
          isCard(p) &&
          !accList.some((a) => a.code === p.code) &&
          p.cost != null &&
          (p.storePrices?.normal ?? p.price) != null,
      );
      accList.push(...siblingCards);
      accList.sort((a, b) => cardOrder(a) - cardOrder(b));
    }
    const spec: GridInput = {
      mains: accList.slice(0, maxModels).map((p) => p.code),
      ...(accList.every(isCard) ? { tierNames: ['Capacity'] } : {}),
    };
    const preview = priceGrid(products, spec, rule, quotes);
    const enabled = preview.rows.filter((r) => r.enabled && !r.placeholder && r.promo > 0);
    if (enabled.length) {
      const minPromo = Math.min(...enabled.map((r) => r.promo));
      const maxPromo = Math.max(...enabled.map((r) => r.promo));
      const maxAllowed = Math.floor(minPromo / (1 - rule.maxOff / 100));
      const defaultOrig = enabled[0].original;
      if (defaultOrig > maxAllowed && maxAllowed > maxPromo) {
        const cand999 = Math.floor((maxAllowed + 1) / 1000) * 1000 - 1;
        const cand99 = Math.floor((maxAllowed + 1) / 100) * 100 - 1;
        const chosen = cand999 > maxPromo ? cand999 : cand99 > maxPromo ? cand99 : maxAllowed;
        if (chosen > maxPromo) spec.original = chosen;
      }
    }
    return spec;
  }

  const hosts = requestedActive.filter((p) => p.role !== '配件');
  if (!hosts.length) return { mains: requestedMains };

  // 1. Expand same-family sibling main versions when all requested hosts share one family.
  const familyOf = (p: Product) => inferBusinessLine(p) === '收纳家居' && p.family ? `收纳家居:${artworkFamily(p.family)}` : p.family;
  const families = new Set(hosts.map(familyOf).filter(Boolean));
  const mainsList = [...hosts];
  if (families.size === 1) {
    const [family] = families;
    const siblings = products.filter(
      (p) =>
        !p.archived &&
        p.role !== '配件' &&
        familyOf(p) === family &&
        !mainsList.some((m) => m.code === p.code) &&
        p.cost != null &&
        (p.storePrices?.normal ?? p.price) != null &&
        (inferBusinessLine(p) === '收纳家居' ? !!imageOf(p) : p.assets.some(a => a.group === '白底图' && validWhite(p, a))),
    );
    mainsList.push(...siblings);
  }
  const mainCodes = mainsList.map((m) => m.code);

  const versionSku = (p: Product) => (p.merchantCode || p.code).toUpperCase();
  const versionFamilies = new Map<string, {standard?: Product; thickened?: Product}>();
  for (const p of mainsList.filter(p => inferBusinessLine(p) === '收纳家居')) {
    const sku = versionSku(p), base = sku.replace(/@UP$/, '');
    const group = versionFamilies.get(base) ?? {};
    if (sku === base) group.standard = p;
    else group.thickened = p;
    versionFamilies.set(base, group);
  }
  if (versionFamilies.size && [...versionFamilies.values()].some(v => v.standard && v.thickened) &&
      mainsList.every(p => versionFamilies.has(versionSku(p).replace(/@UP$/, ''))) && versionFamilies.size * 2 <= maxModels) {
    const labels = new Set<string>();
    const cells: MatrixCell[] = [];
    for (const [base, { standard, thickened }] of versionFamilies) {
      const host = standard ?? thickened!;
      const rawLabel = (host.optionName || base).trim().replace(/\s*[-－]?\s*(?:加厚[板版款]?|[+＋])$/, '') || base;
      const label = englishOptionLabel(host, rawLabel) || base;
      const tier1 = labels.has(label) ? base : label;
      labels.add(tier1);
      for (const [tier2, product] of [['Standard', standard], ['Thickened', thickened]] as const)
        cells.push({ tier1, tier2, main: product?.code, imageMain: product?.code ?? host.code,
          sku: product ? product.merchantCode || product.code : `${base}${tier2 === 'Thickened' ? '@UP' : ''}`,
          placeholder: !product });
    }
    const spec: GridInput = { mains: mainCodes, matrix: { tierNames: ['Specification', 'Version'], cells } };
    const promos = priceGrid(products, spec, rule, quotes).rows.filter(row => row.enabled && !row.placeholder && row.promo > 0)
      .map(row => row.promo);
    if (promos.length) {
      const max = Math.max(...promos), min = Math.min(...promos);
      const cap = Math.floor(Math.min(min / (1 - rule.maxOff / 100), min * 4.5));
      const original = Math.min(ceil999(max * rule.origMult), cap);
      const ending999 = Math.floor((original + 1) / 1000) * 1000 - 1;
      const ending99 = Math.floor((original + 1) / 100) * 100 - 1;
      if (original > max) spec.original = ending999 > max ? ending999 : ending99 > max ? ending99 : original;
    }
    return spec;
  }

  // 2. Discover quoted accessories (memory cards + non-card kits) for these mains.
  const mainSet = new Set(mainCodes);
  const cardMap = new Map<string, Product>();
  const kitSubsetsByMain = new Map<string, Map<string, Product[]>>();
  for (const m of mainCodes) kitSubsetsByMain.set(m, new Map());

  const hasModelPhoto = (main: Product, parts: Product[]) => {
    if (!parts.length) return !!catalogThumbnail(main);
    if (packagePhoto(main, parts)) return true;
    return [main, ...parts].every((p) => p.assets.some((a) => a.group === '白底图' && validWhite(p, a)));
  };

  for (const q of quotes) {
    const qMains = q.ids.filter((id) => mainSet.has(id));
    if (qMains.length !== 1) continue;
    const main = activeByCode.get(qMains[0]);
    if (!main) continue;
    const otherIds = q.ids.filter((id) => id !== main.code);
    const otherProds = otherIds.map((id) => activeByCode.get(id)).filter((p): p is Product => !!p && p.role === '配件');
    if (otherProds.length !== otherIds.length || !otherProds.length) continue;

    const cards = otherProds.filter(isCard);
    const nonCards = otherProds.filter((p) => !isCard(p));
    for (const c of cards) cardMap.set(c.code, c);
    if (nonCards.length && hasModelPhoto(main, nonCards)) {
      const sorted = [...nonCards].sort((a, b) => a.code.localeCompare(b.code));
      const key = sorted.map((p) => p.code).join('|');
      kitSubsetsByMain.get(main.code)!.set(key, sorted);
    }
  }

  const cards = [...cardMap.values()].sort((a, b) => cardOrder(a) - cardOrder(b));
  const models: { main: string; parts: string[]; name?: string }[] = [];
  for (const main of mainsList) {
    const subsets = [...(kitSubsetsByMain.get(main.code)?.values() || [])].sort(
      (a, b) => a.length - b.length || a.map(optionName).join('+').localeCompare(b.map(optionName).join('+')),
    );
    for (const parts of subsets) {
      const hostLabels = [main.name, main.optionName, main.category, main.family, main.code].map(
        (l) => l?.toLowerCase() || '',
      );
      const fits = (part: Product) =>
        !part.tags.length || part.tags.some((tag) => /通用|全部/.test(tag) || hostLabels.some((l) => l.includes(tag.toLowerCase())));
      if (!parts.every(fits)) continue;
      models.push({
        main: main.code,
        parts: parts.map((p) => p.code),
        name: [disambiguatedMainLabel(main, mainsList), ...parts.map(optionName)].join('+'),
      });
    }
  }

  // 3. Fit within Shopee maxModels (default 50)
  const totalModelsCount = mainsList.length + models.length;
  const cardFactor = cards.length + 1;
  let chosenModels = models;
  let chosenCards = cards;
  if (totalModelsCount * cardFactor > maxModels) {
    if (mainsList.length * cardFactor <= maxModels) {
      chosenModels = [];
    } else if (totalModelsCount <= maxModels) {
      chosenCards = [];
    } else {
      chosenModels = [];
      chosenCards = [];
    }
  }

  // 2.5. Detect 2-tier "Model × Attribute" matrix (Resolution or Color/Finish) when multiple models share a second dimension.
  const resOrder = ['720P', '1080P', '2K', '2.5K', '4K', '8K'];
  const extractModelCode = (p: Product) => {
    const label = [p.name, p.optionName || '', p.merchantCode || ''].join(' ');
    return label
      .match(/(?<![A-Za-z0-9])(Q\d{1,2}|HY\d{3}(?:mini)?|SC\d{2,3}|TS\d{2,3}|LC\d{2,3}|AG\d{2,3}|T\d{2,3}|D\d{2,3})(?![A-Za-z0-9])/i)?.[1]
      ?.toUpperCase();
  };
  const extractResolution = (p: Product) => {
    const label = [p.name, p.optionName || '', p.merchantCode || ''].join(' ');
    return label.match(/(?:^|[^a-z0-9])(720p|1080p|2\.5k|2k|4k|8k)(?![a-z0-9])/i)?.[1]?.toUpperCase();
  };
  const extractColor = (p: Product) => {
    const label = [p.name, p.optionName || ''].join(' ');
    if (/哑光|matte/i.test(label)) return 'Matte';
    if (/亮面|glossy/i.test(label)) return 'Glossy';
    if (/米白|beige/i.test(label)) return 'Beige';
    if (/黑|black/i.test(label)) return 'Black';
    if (/白|white/i.test(label)) return 'White';
    if (/橙|orange/i.test(label)) return 'Orange';
    if (/金|gold/i.test(label)) return 'Gold';
    if (/银|silver/i.test(label)) return 'Silver';
    if (/蓝|blue/i.test(label)) return 'Blue';
    return undefined;
  };

  if (!chosenModels.length && !chosenCards.length && mainsList.length >= 2) {
    const dims: { name: string; extract: (p: Product) => string | undefined; sort: (a: string, b: string) => number }[] = [
      {
        name: 'Resolution',
        extract: extractResolution,
        sort: (a, b) => (resOrder.indexOf(a) === -1 ? 99 : resOrder.indexOf(a)) - (resOrder.indexOf(b) === -1 ? 99 : resOrder.indexOf(b)),
      },
      {
        name: 'Color',
        extract: extractColor,
        sort: (a, b) => a.localeCompare(b),
      },
    ];
    for (const dim of dims) {
      const parsed = mainsList.map((p) => ({ p, model: extractModelCode(p), attr: dim.extract(p) }));
      const distinctModels = [...new Set(parsed.map((x) => x.model).filter((v): v is string => !!v))].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      );
      const distinctAttrs = [...new Set(parsed.map((x) => x.attr).filter((v): v is string => !!v))].sort(dim.sort);
      if (
        parsed.every((x) => x.model && x.attr) &&
        distinctModels.length >= 2 &&
        distinctAttrs.length >= 2 &&
        distinctModels.length * distinctAttrs.length <= maxModels
      ) {
        const byPair = new Map(parsed.map((x) => [`${x.model}|${x.attr}`, x.p]));
        const firstOfModel = new Map<string, Product>();
        for (const m of distinctModels) {
          const hit = parsed.find((x) => x.model === m)?.p;
          if (hit) firstOfModel.set(m, hit);
        }
        const inStockPromos = parsed
          .map((x) => {
            const q = quotes.find((row) => quoteKey(row.ids) === quoteKey([x.p.code]));
            return rule.mode === 'normal'
              ? (q?.normal ?? x.p.storePrices?.normal ?? x.p.price ?? 0)
              : (q?.no_comm ?? x.p.storePrices?.no_comm ?? q?.normal ?? x.p.storePrices?.normal ?? x.p.price ?? 0);
          })
          .filter((n) => n > 0);
        const minPromo = inStockPromos.length ? Math.min(...inStockPromos) : 0;
        const maxPromo = inStockPromos.length ? Math.max(...inStockPromos) : 0;
        const baseOrig = maxPromo > 0 ? ceil999(maxPromo * rule.origMult) : 0;
        const maxAllowed = minPromo > 0 ? Math.floor(minPromo / (1 - rule.maxOff / 100)) : baseOrig;
        let chosenOrig = baseOrig;
        if (baseOrig > maxAllowed && maxAllowed > maxPromo) {
          const cand999 = Math.floor((maxAllowed + 1) / 1000) * 1000 - 1;
          const cand99 = Math.floor((maxAllowed + 1) / 100) * 100 - 1;
          chosenOrig = cand999 > maxPromo ? cand999 : cand99 > maxPromo ? cand99 : maxAllowed;
        }
        const ratioCap = minPromo > 0 ? Math.floor((minPromo * 4.5) / 100) * 100 - 1 : 0;
        const placeholderPrice =
          chosenOrig > 1
            ? Math.max(maxPromo, Math.min(chosenOrig - 1, ratioCap > maxPromo ? ratioCap : chosenOrig - 1))
            : undefined;
        const cells: MatrixCell[] = [];
        for (const m of distinctModels) {
          const imgHost = firstOfModel.get(m)!;
          for (const attr of distinctAttrs) {
            const hit = byPair.get(`${m}|${attr}`);
            if (hit) {
              cells.push({
                tier1: m,
                tier2: attr,
                main: hit.code,
                imageMain: imgHost.code,
                sku: `${m}-${attr}`,
              });
            } else {
              cells.push({
                tier1: m,
                tier2: attr,
                imageMain: imgHost.code,
                placeholder: true,
                sku: `${m}-${attr}`,
                ...(placeholderPrice ? { price: placeholderPrice } : {}),
              });
            }
          }
        }
        return {
          mains: mainCodes,
          matrix: { tierNames: ['Model', dim.name], cells },
          ...(chosenOrig > maxPromo ? { original: chosenOrig } : {}),
        };
      }
    }
  }

  const spec: GridInput = {
    mains: mainCodes,
    ...(chosenModels.length ? { models: chosenModels } : {}),
    ...(chosenCards.length ? { accessories: chosenCards.map((c) => c.code) } : {}),
    ...(chosenCards.length && (mainsList.length > 1 || chosenModels.length > 0)
      ? { tierNames: ['Model', 'Memory Card'] }
      : {}),
  };

  // 4. Pick clean X999 / X99 unified original price that does not breach rule.maxOff
  const preview = priceGrid(products, spec, rule, quotes);
  const enabled = preview.rows.filter((r) => r.enabled && !r.placeholder && r.promo > 0);
  if (enabled.length) {
    const minPromo = Math.min(...enabled.map((r) => r.promo));
    const maxPromo = Math.max(...enabled.map((r) => r.promo));
    const maxAllowed = Math.floor(minPromo / (1 - rule.maxOff / 100));
    const defaultOrig = enabled[0].original;
    if (defaultOrig > maxAllowed && maxAllowed > maxPromo) {
      // Step down to highest X999 <= maxAllowed, else highest X99 <= maxAllowed
      const cand999 = Math.floor((maxAllowed + 1) / 1000) * 1000 - 1;
      const cand99 = Math.floor((maxAllowed + 1) / 100) * 100 - 1;
      const chosen = cand999 > maxPromo ? cand999 : cand99 > maxPromo ? cand99 : maxAllowed;
      if (chosen > maxPromo) spec.original = chosen;
    } else if (defaultOrig >= 6999 && maxAllowed >= 5999 && 5999 > maxPromo && (defaultOrig - minPromo) / defaultOrig > 0.72) {
      // Prefer clean 5999 when 6999 is right up against the 75% ceiling (e.g. SC28 1799..3499)
      spec.original = 5999;
    }
  }
  return spec;
}
