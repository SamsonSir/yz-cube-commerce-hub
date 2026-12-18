import { artworkFamily, excludedArtwork, matchStorageArtwork, preferredArtwork } from './cockpit-asset-matcher';
import { cardSubjects } from './cockpit-catalog-isolate';
import { modelStem, folderModels, modelSpecs, packageDimensions, resolveProductWeight, shippingWeight, clearLogistics, extractParameterRows, matchingFactKey, maxParameterFile, parameterDocument, parameterTargets, rememberFact, reviewNote, shippingKey, usableFact, type ParamTarget } from './cockpit-catalog-parameters';
import sharp from 'sharp';
import { decodeOriginal, likelyWhiteBackground, originalDecodeError, rasterBytes } from './cockpit-catalog-raster';
import { enqueuePhotoScan, PhotoScanJobs } from './cockpit-catalog-photo-jobs';
import { randomUUID } from 'node:crypto';
import { directoryVariant, priceParts, type PricePart } from './cockpit-catalog-matching';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { fileSources, photoKinds, type Asset, type Candidate, type ParameterSource, type PhotoKind, type PhotoReading, type Product } from './cockpit-commerce-types';
import { assetLocation, catalogType, categories, digest, fail, mergeCandidate, safePath, scanProduct, type ManualCatalogProduct, sheetCode, updateSpec } from './cockpit-catalog';
import { pictureVariants, variantCard, otherModelFolder, canInspectDirectoryWhite, catalogThumbnail, confidentSingle, detectMixedSkuModels, effectiveKind, isExcludedReferencePath, isNamedParameterImage, mapUse, needsSourceReview, normalizeWhites, photoSources, replaceWhite, ruleKind, selectedPhoto, specAffinity, validWhite } from './cockpit-catalog-photos';
import { BrowserOriginalsRequired } from './cockpit-browser-originals';
import { browserIndex, decodeFile, originalLimit, type BrowserIndex } from './cockpit-browser-index';
import { scanAssetKey, resolution, bytes, MountProvider, scan, thumbnail } from './cockpit-catalog-assets';
import { CommerceStore } from './cockpit-catalog-store';
import { simulationAi, type CommerceAi } from './cockpit-phase-ai';
import { quoteKey, type PriceQuote } from './cockpit-phase-price';
import { inferBusinessLine, hasVisualReady, normalizeBusinessLine, readyCoverAsset, readySkuAsset, sameScanSource, storageCategory } from './cockpit-catalog';
import { readPrices, type SourcePrice } from './cockpit-phase-sheet';

// G stored unversioned observations. Keep successful evidence, but revisit an
// unresolved product when recognition or white-background criteria change.
const photoRulesVersion = 2;
// Increment when the recognition or selling-point prompts or input rules change.
const recognitionRulesVersion = 1;
const stableFields = (values: Record<string, string>) => Object.entries(values).sort(([a], [b]) => a.localeCompare(b));
type CachedReading = PhotoReading & { rulesVersion?: number };
type WhiteInspection = { ok: boolean; reason?: string; rulesVersion?: number };
function successfulWhiteUses(product: Product, hash: string) {
  return product.assets.some(asset => asset.group === '白底图' &&
    (asset.hash === hash || asset.cutoutSource?.hash === hash) && validWhite(product,asset));
}
function retainedPhoto(product: Product, hash: string) {
  return successfulWhiteUses(product,hash) ||
    (product.edited.includes('photoSourceHash') && product.photoSourceHash === hash) ||
    product.assets.some(asset => asset.hash === hash && asset.manualKind);
}
type ScanPhoto = { folder: string; asset: Asset; ids: string[] };
type Filters = { type?: string; status?: string; search?: string; category?: string; fits?: string; archived?: string };
type ProductEdit = { version: string; fields: Record<string, unknown> };
type Confirmation = {
  codeOnly?: boolean;
  id: string;
  version: string;
  params: Record<string, string>;
  merchantCode?: string;
  points?: string[];
};
type SheetRequest = {
  kind?: 'prices' | 'parameters';
  target?: string;
  name?: string;
  data?: string;
  bindings?: Record<string, string[]>;
  preview?: boolean;
  previewToken?: string;
};
type PricePreview = { token: string; state: string; choices: [string, string | null][]; failures: string[] };
const stalePreview = () => new ConflictException('价格表或商品匹配资料已更新，请重新预览');
type PendingRow = SourcePrice & { parts: PricePart[]; reason: string };
function splitPendingPrices(rows: PendingRow[]) {
  const pending: PendingRow[] = [];
  const outside: PendingRow[] = [];
  for (const row of rows) {
    const missing = row.parts.some((part) => !part.selected && !part.choices.length && !part.reason?.includes('已有价格行'));
    (missing ? outside : pending).push(row);
  }
  return { pending, outside };
}
type SheetSnapshot = {
  archived?: boolean;
  name: string;
  version: string;
  rows: SourcePrice[];
  pending: PendingRow[];
  count: number;
};
type BatchAction = 'white' | 'recognize';
type CatalogBatch = {
  id: string;
  action: BatchAction;
  requestedIds?: string[];
  items: { id: string; name: string; status: 'queued' | 'done' | 'failed'; error?: string }[];
  done: number;
};
function batchFailure(error: unknown, action: BatchAction) {
  const message = error instanceof Error ? error.message : String(error);
  const photoIssues = ['源图不是产品单品图', '抠图后仍有其他品牌标志', '白底图上仍有水印', '白底图上仍有叠加文字',
    '白底图上仍有独立文字、标志或水印', '白底图的文字或主体无法确认', '白底图未仅保留一个产品主体',
    '抠图后产品外观有差异', '图片背景仍有杂色'].filter(reason => message.includes(reason));
  if (photoIssues.length) return photoIssues.join('；');
  if (/缺图/.test(message)) return '缺图，请先补图';
  if (/ENOENT|EACCES|EPERM|素材来源|原图内容已变化|原图无法读取|图片不存在/.test(message))
    return '原图无法读取，请检查商品目录并复扫';
  if (/已被修改/.test(message)) return '商品已被修改，请刷新后再操作';
  if (/未配置|配置模型|模型配置/.test(message)) return '模型配置未就绪，请联系管理员';
  if (/超时|timeout/i.test(message)) return '模型请求超时，请重试';
  return action === 'white' ? '图片未能处理，请检查原图后重试' : '识图未完成，请检查原图后重试';
}
const missingId = (family: string, variant: string) =>
  'pending-' + digest(JSON.stringify([family, variant])).slice(0, 20);
// Each file's reviewed value is kept apart, so a 功能表 value and a 规格文件 value that disagree are reviewed once.
export const reviewedKey = (source: ParameterSource, key: string) => source === '规格文件' ? key : source + '/' + key;
function requiredParamStatus(p: Product) {
  const status = p.paramStatus ?? (p.edited.includes('params') ? 'confirmed' : 'pending');
  if (status === 'confirmed') {
    const changed = Object.entries(p.parameterEvidence ?? {}).some(([key,values]) => {
      return values.some(file => fileSources.includes(file.source) && file.value !== p.params[key] &&
        file.value !== p.reviewedFileValues?.[reviewedKey(file.source,key)]);
    });
    if (changed) return 'pending';
  }
  return status;
}
export const paramStatus = (p: Product) => p.role === '配件' ? 'none' : requiredParamStatus(p);
// The 功能表 is the company's reference, so the values it set need no manual check. paramStatus still reports
// a table value that differs from the operator's own edit or from a 规格文件; an open AI reading keeps waiting.
export function settleTableParameters(p: Product) {
  if (p.paramStatus === 'ai') return;
  p.paramStatus = 'confirmed';
  p.reviewedFileValues = { ...p.reviewedFileValues, ...Object.fromEntries(Object.entries(p.parameterEvidence ?? {}).flatMap(([key, values]) =>
    values.filter(v => v.source === '功能表' && v.value === p.params[key]).map(v => [reviewedKey(v.source, key), v.value]))) };
}
export const productStates = (p: Product) => {
  const states: string[] = [];
  if (p.role !== '配件' && paramStatus(p) !== 'confirmed') states.push('参数待确认');
  if (!p.assets.some((a) => a.group !== '视频')) states.push('缺图');
  else if (!hasVisualReady(p)) states.push('待抠白底');
  if (p.assets.some(a => a.group !== '视频') && !hasVisualReady(p) && !photoSources(p).length) states.push('缺单品图');
  if (!(p.merchantCode ?? p.code)) states.push('编码待补');
  return states;
};
const fingerprint = (p: Product) => digest(JSON.stringify(p));
function cleanCode(v: unknown) {
  if (typeof v !== 'string' || v.length > 60 || /[\x00-\x1f+/]/.test(v)) fail('商品编码无效');
  return (v as string).trim();
}
function stringMap(v: unknown): v is Record<string, string> {
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.entries(v).length <= 128 &&
    Object.entries(v).every(
      ([k, t]) =>
        !!k.trim() &&
        !['__proto__', 'constructor', 'prototype'].includes(k) &&
        typeof t === 'string' &&
        t.length <= 1000,
    )
  );
}
function texts(v: unknown): v is string[] {
  return (
    Array.isArray(v) && v.length <= 40 && v.every((s) => typeof s === 'string' && s.trim() && s.length <= 160)
  );
}
function sourceMounts() {
  const defs: { id: string; root?: string }[] = JSON.parse(process.env.COCKPIT_ASSET_SOURCES || '[]');
  return new Map(defs.filter((d) => d.root).map((d) => [d.id, new MountProvider(d.root!)]));
}
function record(id: string, name: string, family: string, accessory = false): Product {
  return {
    code: id,
    merchantCode: id,
    name,
    family,
    role: accessory ? '配件' : '主商品',
    category: accessory ? '配件' : '',
    tags: [],
    cost: null,
    price: null,
    weight: null,
    dimensions: '',
    params: {},
    points: [],
    packing: [],
    assets: [],
    removed: [],
    edited: [],
    paramStatus: 'pending',
  };
}
export class PhaseCatalog {
  constructor(
    readonly db: CommerceStore,
    readonly shop: string,
    private usage: (id: string) => number = () => 0,
    private externalRaw?: (asset: Asset) => Promise<Buffer>,
    private ai: CommerceAi = simulationAi,
    private matchWithAi = false,
    private publishedParameters: (id:string) => Record<string,string> = () => ({}),
    private unfinishedUses: (id:string) => number = () => 0,
    private bulk?: {
      usageCounts?: () => Map<string, number>;
      publishedParametersMap?: () => Map<string, Record<string, string>>;
    },
    private catalogChanged?: () => void,
  ) {}
  private afterCatalogChange<T>(result: T): T {
    try {
      this.catalogChanged?.();
    } catch {
      console.warn('商品库草稿自动同步暂未完成');
    }
    return result;
  }
  private kind(name: string) {
    return 'phase-' + name + '/' + this.shop;
  }
  // Batch 2 kept its sole simulated shop's catalog under the unscoped product key.
  // Read through until an operator edits the record. Other shops only see their own catalog.
  private legacy(p: Product): Product {
    const numericCode = /^(?:YZ[A-Z0-9]+|[0-9][A-Z][0-9]{3,})(?:-[A-Z0-9]+)*$/i;
    const missing = p.code === basename(p.family) && !numericCode.test(p.code);
    return {
      ...p,
      merchantCode: p.merchantCode ?? (missing ? '' : p.code),
      role: p.role === '配件' ? '配件' : '主商品',
      paramStatus: requiredParamStatus(p),
    };
  }
  products() {
    const current = this.db.list<Product>(this.kind('product')).map(normalizeWhites);
    if (this.shop !== 'sim-ph') return current;
    const ids = new Set(current.map((p) => p.code));
    const earlier = this.db.list<Product>('product').filter((p) => !ids.has(p.code));
    return [...current, ...earlier.map((p) => normalizeWhites(this.legacy(p)))];
  }
  product(id: string) {
    const current = this.db.get<Product>(this.kind('product'), id);
    if (current) return normalizeWhites(current);
    const earlier = this.shop === 'sim-ph' ? this.db.get<Product>('product', id) : undefined;
    return earlier ? normalizeWhites(this.legacy(earlier)) : fail('商品不存在');
  }
  create(input: Record<string, unknown>, created?: (id: string) => void) {
    const { name, type, merchantCode, category, businessLine, optionName, family, fits, cost, packFee, weight, normal, no_comm, dimensions } = input ?? {};
    const role = catalogType(type) ?? fail('请选择商品类型');
    if (typeof name !== 'string' || !name.trim()) return fail('请填写商品名称');
    if (typeof category !== 'string' || !category.trim()) return fail('请选择品类');
    const code = merchantCode === undefined || merchantCode === null ? '' : cleanCode(merchantCode);
    return this.db.transaction(() => {
      const products = this.products();
      if (code && products.some(p => [p.code, p.merchantCode].some(value => value?.toLowerCase() === code.toLowerCase())))
        throw new ConflictException('这个商家编码已在商品库使用');
      if (family !== undefined && (typeof family !== 'string' ||
          (family && !products.some(p => p.family === family && p.role === role && !p.archived))))
        return fail('请选择同类型的同款组');
      const p: ManualCatalogProduct = {
        ...record('manual-' + randomUUID(), name, typeof family === 'string' ? family : '', role === '配件'),
        catalogSource: 'manual',
      };
      const fields: Record<string, unknown> = { name, type: role, merchantCode: code, category };
      if (typeof businessLine === 'string' && businessLine.trim()) fields.businessLine = businessLine;
      if (typeof dimensions === 'string' && dimensions.trim()) fields.dimensions = dimensions;
      if (optionName !== undefined && optionName !== '') fields.optionName = optionName;
      else p.edited.push('optionName');
      if (role === '配件') {
        fields.fits = fits ?? [];
        p.edited.push('tags');
      }
      for (const [field, value] of Object.entries({ cost, packFee, weight }))
        if (value !== undefined) fields[field] = value;
      if (normal !== undefined || no_comm !== undefined) {
        fields.storePrices = { ...(normal !== undefined && { normal }), ...(no_comm !== undefined && { no_comm }) };
        if (normal !== undefined) p.edited.push('price');
      }
      this.change(p, fields);
      created?.(p.code);
      return this.detail(p.code);
    });
  }
  categories() {
    return [...new Set([...categories, '除湿机', ...this.products().map(p => p.category).filter(Boolean)])].sort((a,b) => a.localeCompare(b,'zh-CN'));
  }
  putProduct(p: Product, source = '商品资料') {
    const previous = this.db.get<Product>(this.kind('product'),p.code);
    if ((previous?.cost ?? null) !== p.cost) {
      p.costHistory = [{at:new Date().toISOString(), from:previous?.cost ?? null, to:p.cost, source},
        ...(previous?.costHistory ?? [])].slice(0,30);
    } else if (previous?.costHistory) p.costHistory = previous.costHistory;
    this.db.put(this.kind('product'), p.code, p);
  }
  quotes() {
    return this.db.list<PriceQuote>(this.kind('quote'));
  }
  putQuote(q: PriceQuote) {
    this.db.put(this.kind('quote'), quoteKey(q.ids), q);
  }
  sources() {
    return [...sourceMounts().keys()];
  }
  async folders(source: string) {
    const provider = sourceMounts().get(source) || fail('请选择已配置的只读商品目录');
    return (await provider.list('')).filter((d) => d.directory && !excludedArtwork(d.name)).map((d) => d.name);
  }
  detail(id: string) {
    const p = this.product(id);
    const photoCandidates = photoSources(p).map(v => v.asset);
    const choice = this.db.get<{hash: string; version: string}>(this.kind('photo-choice'), id);
    const product = this.view(p);
    const selected = choice?.version === product.version ? choice.hash : undefined;
    return { ...product, photoCandidates,
      unfinishedUses: this.unfinishedUses(id),
      photoSource: photoCandidates.find(a => a.hash === selected) ?? selectedPhoto(p),
      whiteHistory: (p.whiteHistory ?? []).filter(a => validWhite(p,a)) };
  }
  // Resolve on read so removing a source or changing a model immediately invalidates reuse.
  // Never persist this projection as a manual confirmation.
  private reviewReason(p:Product, fresh:boolean):string {
    if(p.role==='配件'||p.paramStatus==='confirmed')return '';
    const identity=[p.name,p.optionName,p.merchantCode].join(' ');
    if(/[a-z]+\d+[^+＋]*[+＋][^+＋]*[a-z]+\d+/i.test(identity))return '同一目录有多个型号，请核对所属型号';
    const files=p.assets.filter(a=>a.group!=='视频');
    const paths=files.map(a=>a.path).join(' ');
    const folders=new Set(files.map(a=>a.path.split('/')).filter(v=>v.length>2).map(v=>v[1])
      .filter(v=>!/^((sku|主图|详情|规格|白底|参数|素材|图片|视频|供应商).*|新)$/i.test(v)));
    const model=identity.match(/[a-z]+\d+(?:mini|pro|max)?/i)?.[0]?.toLowerCase();
    if(model&&[...folders].some(f=>f.toLowerCase().startsWith(model)&&/^(mini|pro|max)/i.test(f.slice(model.length))))
      return '请核对型号和子目录中的不同版本';
    if(folders.size>1)return '请核对不同子目录的商品型号：'+[...folders].slice(0,3).join('、');
    const mobile=/(?:^|[^0-9])4g(?![a-z])/i;
    if(/wi[ -]?fi/i.test(paths)&&mobile.test(paths)&&!(/wi[ -]?fi/i.test(identity)||mobile.test(identity)))
      return '请区分 WiFi 和 4G 版本';
    const pixels=new Set(files.filter(a=>a.kind==='single').flatMap(a=>a.path.toUpperCase().match(/\d+MP/g)||[]));
    if(pixels.size>1&&!/\d+mp/i.test(identity))return '请核对像素版本';
    const mismatch=p.scanNotes?.find(n=>n.includes('未用于'));
    if(mismatch)return mismatch.split(' · ').at(-1)!;
    if(p.paramStatus!=='ai')return '';
    const sources = {...p.parameterSources, ...p.proposedParameterSources};
    const proposed = Object.entries(p.proposedParams ?? {});
    const highConfidenceTable = files.some(a => !a.previewFailed && effectiveKind(p, a) === 'parameters' &&
      a.classification === 'planner' && (a.confidence ?? 0) >= 95);
    const hasVisual = hasVisualReady(p) || photoSources(p).length > 0;
    const tableOrFile = (source: ParameterSource) => source === '参数图' || fileSources.includes(source);
    const tableWithVisual = highConfidenceTable && hasVisual && proposed.length > 0 &&
      proposed.every(([key]) => tableOrFile(sources[key]));
    if (!p.photoSourceHash && !tableWithVisual && Object.values(p.proposedParameterSources ?? {}).includes('参数图'))
      return '请核对参数图中的数值';
    if (!fresh && !(tableWithVisual && !p.photoSourceHash)) return '资料已变化，请重新识图';
    if (!proposed.length) return '未读到有效参数';
    if(p.edited.includes('params')||p.scanNotes?.some(n=>/参数文件|型号|规格不/.test(n)))return '请核对已有资料';
    const source=files.find(a=>a.hash===p.photoSourceHash);
    if(!tableWithVisual && (!source||source.previewFailed||source.classification!=='planner'||(source.confidence??0)<95||
       effectiveKind(p,source)!=='single'||specAffinity(p,source)<0))return '请核对商品原图和参数';
    const norm=(v:string)=>v.trim().toLowerCase().replace(/\s+/g,' ');
    const words = (v: string) => norm(v).split(/[/、,，;|]|\bor\b|\band\b|和|与/).map(v => v.trim()).filter(Boolean);
    for(const [key,value] of Object.entries({...p.params,...p.proposedParams})){
      const evidence=p.parameterEvidence?.[key]||[];
      const chosen = sources[key];
      if(!value.trim()||!chosen||!evidence.some(e=>e.source===chosen&&norm(e.value)===norm(value))||
         evidence.some(e => {
           if (norm(e.value) === norm(value)) return false;
           const observed = words(e.value);
           return !tableOrFile(chosen) || e.source !== '产品图' || !observed.length ||
             !observed.every(word => words(value).includes(word));
         }) || (p.params[key]&&norm(p.params[key])!==norm(value)))return '请核对参数来源';
      const modelKey = /^(型号|model|modelNumber)$/i.test(key);
      const resolutionKey = /^(resolution|分辨率)$/i.test(key);
      const networkKey = /^(联网方式|network|connectivity)$/i.test(key);
      if (!modelKey && !resolutionKey && !networkKey) continue;
      const reason = modelKey ? '请核对型号' : resolutionKey ? '请核对分辨率' : '请核对联网方式';
      if (chosen === '参数图' && highConfidenceTable) {
        const resolution = /(?<![a-z0-9])(?:\d+p|[248]k|\d+(?:\.\d+)?\s*mp)(?![a-z0-9])/gi;
        const network = /wi[ -]?fi|(?<!\d)4g(?![a-z0-9])/gi;
        const codes = /(?<![a-z0-9])[a-z]+\d+[a-z0-9]*/gi;
        const pattern = modelKey ? codes : resolutionKey ? resolution : network;
        const labels = (text: string) => (text.match(pattern) ?? []).map(label => norm(label).replace(/[ -]/g, ''));
        const existing = labels(identity);
        const proposedLabels = labels(value);
        if (existing.length && !existing.some(label => proposedLabels.some(candidate => label === candidate ||
          (modelKey && (label.startsWith(candidate) || candidate.startsWith(label)))))) return reason;
      } else if (!fileSources.includes(chosen) && !norm(identity).split(/[^a-z0-9.]+/).includes(norm(value)) &&
        new Set(evidence.map(e=>e.source)).size<2) return reason;
    }
    return '';
  }
  private resolved(p:Product,reason:string):Product{
    if(reason||p.role==='配件'||p.paramStatus!=='ai')return p;
    return {...p,params:{...p.params,...p.proposedParams},parameterSources:{...p.parameterSources,...p.proposedParameterSources},paramStatus:'confirmed'};
  }
  forListing(p: Product, batch?: { publishedMap?: Map<string, Record<string, string>>; recognitionById?: Map<string, { key: string }> }): Product {
    return this.resolved(p, this.reviewReason(p, this.recognitionCached(p, batch)));
  }
  private view(
    raw: Product,
    allProducts?: Product[],
    batch?: {
      usageMap?: Map<string, number>;
      publishedMap?: Map<string, Record<string, string>>;
      quotesByKey?: Map<string, PriceQuote>;
      recognitionById?: Map<string, { key: string }>;
    },
  ) {
    const cached = this.recognitionCached(raw, batch);
    const reviewReason = this.reviewReason(raw, cached);
    const p = this.resolved(raw, reviewReason);
    const autoParameters = p !== raw || (!!p.modelFileAdopted && !p.edited.includes('params') && paramStatus(p) === 'confirmed');
    const resolvedWeight = resolveProductWeight(p, allProducts ?? this.products());
    const qKey = quoteKey([p.code]);
    const sheetQuote = batch?.quotesByKey ? batch.quotesByKey.get(qKey) : this.db.get<PriceQuote>(this.kind('quote'), qKey);
    const uses = batch?.usageMap ? (batch.usageMap.get(p.code) ?? 0) : this.usage(p.code);
    return {
      id: p.code,
      archived: !!p.archived,
      code: p.merchantCode ?? p.code,
      name: p.name,
      optionName: p.optionName ?? p.name,
      type: p.role === '配件' ? '配件' : '主商品',
      category: p.category,
      catalogGroup:p.catalogGroup,manualCategory:p.edited.includes('category'),manualType:p.edited.includes('role'),
      costHistory:p.costHistory ?? [],
      fits: p.role === '配件' ? p.tags : [],
      family: p.family,
      businessLine: inferBusinessLine(p),
      weight: shippingWeight(p),
      resolvedWeight,
      dimensions: p.dimensions,

      packageDimensions: packageDimensions(p),
      cost: p.cost,
      packFee: p.packFee ?? null,
      storePrices: { normal: p.price, ...p.storePrices },
      paramStatus: paramStatus(p),
      recognitionCached: cached, autoParameters, reviewReason,
      params: p.params,
      proposedParams: autoParameters ? {} : p.proposedParams ?? {},
      parameterEvidence: p.parameterEvidence ?? {},
      logisticsReference: p.logisticsReference ?? {},
      parameterSources: Object.fromEntries(Object.keys(p.params).map(key => [key, p.parameterSources?.[key] ?? '历史记录'])),
      proposedParameterSources: p.proposedParameterSources ?? {},
      points: p.points,
      assets: p.assets.map(asset => asset.group === '视频' ? asset : {...asset,kind:effectiveKind(p,asset)}),
      visualReady: hasVisualReady(p),
      thumbnail: inferBusinessLine(p) === '收纳家居'
        ? readySkuAsset(p) ?? catalogThumbnail(p) ?? readyCoverAsset(p) ?? null : catalogThumbnail(p),
      states: productStates(p),
      scanNotes: (p.scanNotes || []).filter(note=>!reviewReason || !note.endsWith(' · '+reviewReason)),
      sheetFigures: sheetQuote?.figures,
      uses,
      version: fingerprint(raw),
    };
  }
  list(f: Filters = {}) {
    const host = f.fits ? this.product(f.fits) : null;
    const type = catalogType(f.type);
    const all = this.products();
    const batch = {
      usageMap: this.bulk?.usageCounts?.(),
      publishedMap: this.bulk?.publishedParametersMap?.(),
      quotesByKey: new Map(this.db.entries<PriceQuote>(this.kind('quote'))),
      recognitionById: new Map(this.db.entries<{ key: string }>(this.kind('recognition'))),
    };
    return all
      .filter(p => f.archived === 'all' || !!p.archived === (f.archived === 'true'))
      .map((p) => this.view(p, all, batch))
      .filter(
        (p) =>
          (!f.type || p.type === type) &&
          (!f.category || p.category === f.category) &&
          (!f.search ||
            [p.name, p.code, p.family].join(' ').toLowerCase().includes(f.search.toLowerCase())) &&
          (!f.status ||
            p.states.includes(f.status) ||
            (f.status === 'AI 识图待确认' && p.paramStatus === 'ai')) &&
          (!host ||
            p.type !== '配件' ||
            !p.fits.length ||
            p.fits.some((k) => [host.name, host.family, host.category].some((s) => s.includes(k)))),
      );
  }
  private async fileParameters(path:string, data:Buffer, targets:ParamTarget[]) {
    const planner = this.matchWithAi ? this.ai.parameterFile?.bind(this.ai) : undefined;
    const key = digest(JSON.stringify([4,!!planner,basename(path),digest(data),targets]));
    const cached = this.db.get<Awaited<ReturnType<typeof extractParameterRows>>>(this.kind('parameter-files'),key);
    if (cached) return cached;
    const result = await extractParameterRows(await parameterDocument(path,data),targets,planner);
    if (!result.needsReview) this.db.put(this.kind('parameter-files'),key,result);
    return result;
  }
  private readParameterFile = async (candidate:Candidate,path:string,data:Buffer) => {
    candidate.scannedParameterFile = true;
    try {
      const name=basename(candidate.family);
      const mixed=folderModels(name);
      const token=name.toUpperCase().match(/[A-Z]{1,6}[- ]?\d{2,6}[A-Z]{0,5}/g);
      if(mixed.length || (token?.length===1 && /\.xlsx?$/i.test(path) && candidate.codes[0]===name)){
        const doc=await parameterDocument(path,data);
        const rows=modelSpecs(doc);
        if(!mixed.length){
          const exact=rows.filter(row=>row.model===token![0].replace(/[- ]/g,''));
          if(exact.length===1 && !doc.sheets.some(s=>s.rows.some(r=>r.some(v=>v==='商品编码')))){
            candidate.specs.push(exact[0].fields);
            if(exact[0].sku)(candidate.modelSpecs??=[]).push(exact[0]);
            return;
          }
        } else {
          if(rows.length)(candidate.modelSpecs??=[]).push(...rows);
          else (candidate.parameterNotes??=[]).push(reviewNote+' · '+basename(path));
          return;
        }
      }
      const targets = parameterTargets(candidate);
      const known = targets.length === 1 && targets[0].code === basename(candidate.family) ? [] : targets;
      const result = await this.fileParameters(path,data,known);
      candidate.specs.push(...result.rows);
      if (!result.needsReview) return;
    } catch { /* The folder's other files and models can still be imported. */ }
    (candidate.parameterNotes ??= []).push(reviewNote+' · '+basename(path));
  };
  async scan(source: string, folder: string) {
    const provider = sourceMounts().get(source) || fail('请选择已配置的只读商品目录');
    return this.mergeScan(await scan(provider, source, safePath(folder), this.readParameterFile));
  }
  async scanBrowser(input: BrowserIndex) {
    const { folder, files, part, parts, scanId } = input;
    const { previews, ...chunk } = await browserIndex(folder, files, this.readParameterFile);
    const savePreviews = () => {
      for (const [hash, data] of Object.entries(previews))
        if (!this.db.has(this.kind('preview'), hash)) this.db.put(this.kind('preview'), hash, data);
    };
    if (scanId === undefined && part === undefined && parts === undefined)
      return this.afterCatalogChange(this.mergeScan(chunk.candidate, savePreviews));

    if (typeof scanId !== 'string' || !/^[a-f0-9-]{36}$/i.test(scanId) ||
        typeof parts !== 'number' || !Number.isInteger(parts) || parts < 1 || parts > 64 ||
        typeof part !== 'number' || !Number.isInteger(part) || part < 0 || part >= parts) return fail('目录上传批次无效');
    const kind = this.kind('browser-scan'), chunkKind = this.kind('browser-scan-part');
    this.db.removeExpired(kind);
    this.db.removeExpired(chunkKind);
    type Receipt = { folder: string; parts: number; hashes: string[]; count: number; expires: number; ids?: string[] };
    const receipt = this.db.get<Receipt>(kind, scanId) ??
      { folder, parts, hashes: [], count: 0, expires: Date.now() + 24 * 3600000 };
    const hash = digest(JSON.stringify(files));
    if (receipt.folder !== folder || receipt.parts !== parts || part > receipt.hashes.length ||
        (receipt.hashes[part] && receipt.hashes[part] !== hash)) fail('商品目录批次已变化，请重新扫描');
    if (receipt.ids) return { products: receipt.ids.map((id) => this.detail(id)) };
    if (!receipt.hashes[part]) {
      receipt.count += chunk.paths.length;
      if (receipt.count > 5000) fail('每个商品目录最多 5000 个文件');
      receipt.hashes.push(hash);
    }
    if (part !== receipt.parts - 1) {
      this.db.transaction(() => {
        savePreviews();
        this.db.put(chunkKind, scanId + '/' + part, { ...chunk, expires: receipt.expires });
        this.db.put(kind, scanId, receipt);
      });
      return { products: [] };
    }
    const candidate = chunk.candidate;
    const earlier = receipt.hashes.slice(0, -1).map((_, i) =>
      this.db.get<typeof chunk>(chunkKind, scanId + '/' + i) || fail('商品目录批次已过期，请重新扫描'));
    const paths = [...earlier.flatMap((c) => c.paths), ...chunk.paths];
    if (new Set(paths).size !== paths.length) fail('商品目录中包含重复文件路径');
    candidate.assets = [...earlier.flatMap((c) => c.candidate.assets), ...candidate.assets];
    candidate.parameterNotes = [...earlier.flatMap(c => c.candidate.parameterNotes || []), ...(candidate.parameterNotes || [])];
    candidate.modelSpecs = [...earlier.flatMap(c=>c.candidate.modelSpecs || []), ...(candidate.modelSpecs || [])];
    candidate.scannedParameterFile ||= earlier.some(c => c.candidate.scannedParameterFile);
    candidate.specs = [...earlier.flatMap((c) => c.candidate.specs), ...candidate.specs];
    return this.afterCatalogChange(this.mergeScan(candidate, (ids) => {
      savePreviews();
      earlier.forEach((_, i) => this.db.remove(chunkKind, scanId + '/' + i));
      this.db.put(kind, scanId, { ...receipt, ids });
    }));
  }
  private mergeScan(candidate: Candidate, onMerged?: (ids: string[]) => void) {
    const folder = candidate.family;
    const seen = new Set<string>();
    candidate.assets = candidate.assets.filter((a) => {
      const key = scanAssetKey(folder, a.path, a.hash);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const hasCode =
      !!scanProduct(this.products(), candidate.codes[0]) ||
      candidate.codes.length > 1 ||
      candidate.codes[0] !== basename(folder) ||
      /^(?:Y\dST[A-Z0-9]+(?:-[A-Z0-9]+)*(?:@UP)?|(?:YZ[A-Z0-9]+|[0-9][A-Z][0-9]{3,})(?:-[A-Z0-9]+)*)$/i.test(basename(folder));
    const models = folderModels(basename(folder));
    const anchors = models.map(m=>candidate.assets.find(a=>a.group!=='视频' && !a.previewFailed &&
      [m.model,...(m.label?[m.label+'款']:[])].includes(modelStem(a.path))));
    const splitModels = !hasCode && models.length>1 && anchors.every(Boolean) && new Set(anchors.map(a=>a!.hash)).size===models.length;
    if(!splitModels && models.length && candidate.modelSpecs?.length)(candidate.parameterNotes??=[]).push(reviewNote+' · 缺少对应型号的独立图片');
    const specs = candidate.specs;
    const sheetCodes = specs
      .map((s) => String(s.内部编码 || s.编码 || s.SKU || s.code || '').trim())
      .filter(Boolean);
    if (!hasCode && sheetCodes.length) candidate.codes = [...new Set(sheetCodes)];
    // A folder without a SKU gets a stable reference. Its name alone is never presented as a confirmed merchant SKU.
    // Model-only camera folders need evidence from the files, not just a short directory name.
    const model=basename(folder).toUpperCase();
    const namedCamera=/^Q(7|9|20)$/.test(model)&&candidate.assets.some(a=>basename(a.path).split('.')[0].toUpperCase()===model);
    const q20=namedCamera&&model==='Q20'&&candidate.assets.some(a=>resolution(a.path));
    const mixedSkuNote = detectMixedSkuModels(candidate.assets.map((a) => a.path));
    const variants =
      !hasCode && !sheetCodes.length && (q20||/webcam|网络摄像头/i.test(folder))
        ? [...new Set(candidate.assets.map((a) => resolution(a.path)).filter((v): v is string => !!v))]
        : [];
    if (!hasCode && !sheetCodes.length)
      candidate.codes = (variants.length ? variants : ['']).map((v) => missingId(folder, v));
    const inferred=!hasCode && !sheetCodes.length && !variants.length && !models.length && !candidate.specs.length &&
      !candidate.scannedParameterFile && !/配件|内存卡|延长线|4G|Wi-?Fi|\dMP/i.test(folder) ? pictureVariants(candidate.assets) : [];
    const modelNames = new Set(candidate.assets.filter(a => a.group !== '视频' && a.group !== '详情图')
      .map(a => basename(a.path).match(/^([a-z]{1,5}[0-9]{1,5}[a-z]?)\.[a-z]+$/i)?.[1]?.toUpperCase()).filter(Boolean));
    const webcamName = q20 ? 'Q20 网络摄像头' : modelNames.size === 1 ? [...modelNames][0] + ' 网络摄像头' : '网络摄像头';
    return this.db.transaction(() => {
      const products = this.products();
      const storage = products.filter(p => !p.archived && p.role === '主商品' &&
        inferBusinessLine(p) === '收纳家居' && artworkFamily(p.family) === artworkFamily(folder));
      if (storage.length) {
        const skuAssets = candidate.assets.filter(a => a.group === 'SKU 规格图');
        const common = (['主图候选', '详情图', '视频', '白底图'] as const)
          .flatMap(group => preferredArtwork(candidate.assets.filter(a => a.group === group)));
        const result = matchStorageArtwork(storage.map(p => ({code: p.code, sku: p.merchantCode || p.code,
          option: p.optionName || ''})), skuAssets.filter(a => !a.previewFailed));
        const bindingByCode = new Map(result.bindings.map(binding => [binding.code, binding]));
        for (const p of storage) {
          const asset = bindingByCode.get(p.code)?.asset;
          for (const artwork of [...common, ...(asset ? [asset] : [])]) {
            const location = assetLocation(artwork);
            if (p.removed.includes(artwork.hash) || p.removedPaths?.includes(location)) continue;
            const equal = p.assets.find(previous => previous.hash === artwork.hash);
            if (equal) {
              if (sameScanSource(equal.source, artwork.source)) Object.assign(equal, {source: artwork.source, path: artwork.path});
              continue;
            }
            const old = p.assets.findIndex(previous => assetLocation(previous) === location);
            if (old < 0) p.assets.push(artwork);
            else if (!p.assets[old].manualKind && !p.assets[old].whiteMethod) p.assets[old] = artwork;
          }
          this.putProduct(p);
        }
        const ids = storage.map(p => p.code);
        onMerged?.(ids);
        return { products: ids.map(id => this.detail(id)), artwork: {
          bindings: result.bindings.map(b => ({code: b.code, path: b.asset?.path, confidence: b.confidence})),
          unmatched: [...result.unmatched, ...skuAssets.filter(a => a.previewFailed)].map(a => a.path),
        } };
      }
      if (storageCategory.test(folder) || storageCategory.test(artworkFamily(folder)))
        return fail('该目录属于收纳家居，请先在「批量导入 → 导入价格表」导入价格表建档后再扫描匹配套图');
      const siblings=products.filter(p=>p.family===folder && p.scanVariant);
      if(siblings.some(p=>!inferred.includes(p.scanVariant!)))
        fail('本次缺少原有版本的规格图，请补齐后重扫，已保留原资料');
      if(!splitModels && models.length && products.some(p=>p.family===folder && p.supplierModel))
        fail('该目录已按型号拆分，本次缺少对应的型号图片，已保留原资料');
      if (splitModels) {
        const original=products.find(p=>p.code===missingId(folder,''));
        if(original && !original.supplierModel &&
           (original.edited.length || original.merchantCode || original.archived || original.paramStatus==='confirmed' || Object.keys(original.params).length || original.proposedParams ||
            original.cost!=null || original.price!=null || original.weight!=null || original.photoSourceHash ||
            this.usage(original.code) || this.unfinishedUses(original.code) || original.assets.some(a=>a.manualKind || a.whiteMethod)))
          fail('原商品已有使用记录或人工修改，请先核对型号再拆分');
        candidate.codes=models.map((m,i)=>missingId(folder,i?m.model:''));
        for(const [i,m] of models.entries()){
          const code=candidate.codes[i];
          const matching=(candidate.modelSpecs||[]).filter(row=>row.model===m.model);
          const unknown=(candidate.modelSpecs||[]).filter(row=>!models.some(v=>v.model===row.model));
          const parameterNotes=[...(candidate.parameterNotes||[])];
          if(!matching.length && unknown.length)parameterNotes.push(reviewNote+' · 文件为 '+unknown.map(v=>v.model).join('、')+'，未用于 '+m.model);
          if(matching.length>1)parameterNotes.push(reviewNote+' · '+m.model+' 有多份规格');
          const prior=products.find(p=>p.code===code);
          if(prior?.modelFileAdopted && !prior.edited.includes('params') && candidate.scannedParameterFile){
            prior.paramStatus='pending';
            delete prior.modelFileAdopted;
          }
          mergeCandidate(products,{...candidate,codes:[code],name:m.name,parameterNotes,
            specs:matching.length===1?[matching[0].fields]:[]},false);
          const row=products.find(p=>p.code===code)!;
          row.supplierModel=m.model;
          const sku=matching.length===1 && !parameterNotes.length && matching[0].sku;
          if(sku && !row.edited.includes('merchantCode')){
            const conflict=(row.merchantCode && row.merchantCode.toLowerCase()!==sku.toLowerCase()) ||
              products.some(v=>v!==row && (v.merchantCode||v.code).toLowerCase()===sku.toLowerCase()) ||
              candidate.modelSpecs?.some(v=>v.model!==m.model && v.sku?.toLowerCase()===sku.toLowerCase());
            if(conflict)row.scanNotes=[...(row.scanNotes||[]),reviewNote+' · 编码冲突 '+sku];
            else row.merchantCode=sku;
          }
          if(!row.edited.includes('name')) row.name=m.name;
          if(!row.edited.includes('optionName'))row.optionName=m.model;
          if(matching.length===1 && !parameterNotes.length && !row.edited.includes('params') && row.paramStatus!=='ai' &&
              Object.keys(row.params).length && Object.values(row.parameterSources??{}).every(v=>v==='规格文件')){
            row.paramStatus='confirmed';
            row.modelFileAdopted=true;
          }
        }
      } else if(inferred.length){
        const original=products.find(p=>p.code===missingId(folder,''));
        if(original && !original.scanVariant && (original.edited.length || original.merchantCode || original.archived ||
            original.paramStatus==='confirmed'||Object.keys(original.params).length||original.cost!=null||original.packFee!=null||
            original.price!=null||original.weight!=null||original.removed.length||original.assets.some(a=>a.manualKind||a.whiteMethod==='upload')||
            this.usage(original.code)||this.unfinishedUses(original.code)))
          fail('已有使用记录或已补资料，请先核对版本，已保留原商品');
        candidate.codes=inferred.map((label,i)=>siblings.find(p=>p.scanVariant===label)?.code ??
          missingId(folder,!siblings.length && !i?'':label));
        for(const [i,label] of inferred.entries()){
          const code=candidate.codes[i],name=candidate.name+' '+label;
          mergeCandidate(products,{...candidate,codes:[code],name},false);
          const row=products.find(p=>p.code===code)!;
          if(!row.scanVariant){
            row.scanVariant=label;
            row.name=name;
            row.optionName=label;
            row.paramStatus='pending';
            delete row.proposedParams;
            delete row.proposedParameterSources;
            delete row.photoSourceHash;
            for(const white of row.assets)if(white.cutoutSource && specAffinity(row,white)!==1)white.whiteInvalid=true;
          }
        }
      } else if (variants.length) {
        for (const [index, label] of variants.entries()) {
          const assets = candidate.assets.filter((a) => !resolution(a.path) || resolution(a.path) === label);
          mergeCandidate(
            products,
            { ...candidate, codes: [candidate.codes[index]], name: webcamName + ' ' + label, assets },
            false,
          );
        }
      } else mergeCandidate(products, candidate, true);
      const ids = candidate.codes.map(code => scanProduct(products, code)!.code);
      for (const [index, id] of ids.entries()) {
        const p = products.find((p) => p.code === id)!;
        p.scanNotes = (p.scanNotes || []).filter((n) => !n.includes('混放多款外观') && !n.includes('多套同分辨率外观图'));
        if (mixedSkuNote && !p.edited.includes('photoSourceHash')) p.scanNotes.push(mixedSkuNote);
        if (variants.length && !p.edited.includes('name') && /^网络摄像头 (?:1080P|2K|4K)$/.test(p.name))
          p.name = webcamName + ' ' + variants[index];
        if (p.merchantCode === undefined) p.merchantCode = id.startsWith('pending-') ? '' : id;
        if(!models.length && !hasCode && !sheetCodes.length && ids.length===1 && !candidate.parameterNotes?.length &&
          candidate.modelSpecs?.length && !p.edited.includes('merchantCode')){
          const codes=new Set(candidate.modelSpecs.map(row=>row.sku));
          const sku=candidate.modelSpecs[0].sku;
          if(sku && codes.size===1 && (!p.merchantCode||p.merchantCode===sku) &&
             !products.some(v=>v!==p && (v.merchantCode||v.code).toLowerCase()===sku.toLowerCase()))p.merchantCode=sku;
          else p.scanNotes=[...(p.scanNotes||[]),reviewNote+' · 请核对商品编码'];
        }
        if (!p.paramStatus) p.paramStatus = 'pending';
        if (!p.optionName && candidate.codes.length > 1)
          p.optionName = variants[index] || id;
        const variant = directoryVariant(
          candidate.name,
          candidate.codes[index],
          index,
          candidate.codes.length,
        );
        if (variant && !splitModels && !inferred.length) {
          if (!p.edited.includes('name')) p.name = variant.name;
          if (!p.edited.includes('optionName'))
            p.optionName = /内存卡/.test(folder) ? variant.option : variant.name;
        }
        const memory = id.match(/(16|32|64|128|256|512)(?:sd|gb)/i);
        if (!p.edited.includes('optionName') && /内存卡/.test(folder) && memory)
          p.optionName = memory[1] + 'GB';
        if (!p.edited.includes('role') && /UPS|SIM\s*卡|支架|延长线|内存卡|备用电源/i.test(folder))
          p.role = '配件';
        if (!p.edited.includes('category')) {
          if (/内存卡/.test(folder)) p.category = '内存卡';
          else if (q20||/webcam|网络摄像头/i.test(folder)) p.category = '网络摄像头';
          else if (namedCamera && model!=='Q20') p.category = '运动相机';
          else if (/行车记录仪|门锁|智能眼镜|智能手表|石英表|投影仪/.test(folder))
            p.category = folder.match(/行车记录仪|门锁|智能眼镜|智能手表|石英表|投影仪/)![0];
          else if (p.role === '主商品')
            p.category = /太阳能|户外|枪球|三镜头/.test(folder) ? '户外监控' : '室内监控';
        }
        const scanned = new Map(candidate.assets.map(a => [a.hash, a]));
        // A changed file at the same path cannot vouch for a prior automatic cutout.
        for (const white of p.assets) {
          const source = white.cutoutSource;
          if (white.whiteMethod === 'cutout' && source &&
              candidate.assets.some(a => a.path === source.path && a.hash !== source.hash)) {
            white.whiteInvalid = true;
          }
        }
        normalizeWhites(p);
        if (p.photoSourceHash && !retainedPhoto(p,p.photoSourceHash) &&
            !p.assets.some(a => a.group === '白底图') &&
            this.db.get<CachedReading>(this.kind('photo-reading'),p.photoSourceHash)?.rulesVersion !== photoRulesVersion) {
          delete p.photoSourceHash;
          this.db.remove(this.kind('photo-choice'),id);
        }
        p.assets = p.assets.filter(asset => {
          const original = scanned.get(asset.hash);
          if((p.supplierModel||p.scanVariant) && !asset.manualKind && specAffinity(p,asset)<0)return false;
          if (!original || asset.group === '视频' || asset.whiteMethod) return true;
          const reading = this.db.get<PhotoReading>(this.kind('photo-reading'), asset.hash);
          const white = this.db.get<{ok:boolean}>(this.kind('photo-white'),asset.hash);
          asset.manualKind ??= this.db.get<PhotoKind>(this.kind('manual-photo-use'),JSON.stringify([id,asset.hash]));
          asset.previewFailed = this.db.has(this.kind('unreadable-original'),asset.hash) ? true : original.previewFailed;
          asset.whiteCandidate = original.group === '白底图';
          if (!retainedPhoto(p,asset.hash) || !asset.kind)
            Object.assign(asset, reading ?? {kind: ruleKind(p, original), specs: [], confidence: 0});
          asset.classification = reading ? 'planner' : this.matchWithAi ? 'pending' : 'rules';
          asset.whiteVerified = !!white?.ok && canInspectDirectoryWhite(p,asset);
          mapUse(p,asset);
          return specAffinity(p,asset) >= 0;
        });
        this.putProduct(normalizeWhites(p));
      }
      if(splitModels||inferred.length)this.resolveModelPrices(ids);
      const images = candidate.assets.filter(a => a.group !== '视频');
      this.db.put(this.kind('scan-paths'),folder,Object.fromEntries(images.map(a => [a.path,a.hash])));
      for (const asset of images) {
        const previous = this.db.get<ScanPhoto[]>(this.kind('scan-photo'), asset.hash) ?? [];
        const entries = previous.filter(v => v.folder !== folder);
        entries.push({folder,asset,ids});
        this.db.put(this.kind('scan-photo'),asset.hash,entries);
      }
      enqueuePhotoScan(this.db, this.shop, folder, candidate.assets, ids);
      onMerged?.(ids);
      return { products: ids.map((id) => this.detail(id)) };
    });
  }
  async importSheet(input: SheetRequest) {
    const result = await this.applySheet(input);
    return result.preview ? result : this.afterCatalogChange(result);
  }
  private async applySheet(
    input: SheetRequest,
  ): Promise<{ count: number; pending: PendingRow[]; outside: PendingRow[]; preview: boolean; previewToken?: string;
    matched?: { code: string; name: string }[]; unmatched?: string[] }> {
    const file = process.env.COCKPIT_PRICE_FILE;
    if (!input || (input.data === undefined && !file)) fail('请选择价格表或配置服务端价格表路径');
    if (input.kind !== undefined && !['prices', 'parameters'].includes(input.kind)) fail('文件用途无效');
    if (
      input.name !== undefined &&
      (typeof input.name !== 'string' ||
        !input.name.trim() ||
        input.name.length > 250 ||
        /[\/\\\x00-\x1f]/.test(input.name))
    )
      fail('文件名无效');
    if (input.preview !== undefined && typeof input.preview !== 'boolean') fail('预览标志无效');
    if (
      input.bindings !== undefined &&
      (!input.bindings || typeof input.bindings !== 'object' || Array.isArray(input.bindings))
    )
      fail('行与商品的匹配无效');
    if (
      input.data !== undefined &&
      (typeof input.data !== 'string' ||
        input.data.length > Math.ceil(maxParameterFile / 3) * 4 + 4 ||
        !/^[\w+/=\s]+$/.test(input.data))
    )
      fail('价格表内容无效');
    if (
      input.previewToken !== undefined &&
      (typeof input.previewToken !== 'string' ||
        !input.previewToken ||
        input.preview ||
        input.kind === 'parameters')
    )
      fail('价格表预览凭据无效');
    const data =
      input.data === undefined
        ? await readFile(file!).catch(() => {
            if (input.previewToken) throw stalePreview();
            return fail('价格表无法读取，请检查已连接的文件或重新选择文件');
          })
        : Buffer.from(input.data, 'base64');
    const name = input.name || (file ? basename(file) : 'price.xlsx');
    if (input.kind === 'parameters') {
      if(!input.target && /\.(csv|xlsx?)$/i.test(name)){
        const doc=await parameterDocument(name,data).catch(()=>undefined);
        const table=doc?.sheets[0]?.rows;
        if(doc?.sheets.length===1 && table?.[0]?.join('|')==='商品名称|商品编码'){
          return this.importCodes(table.slice(1),input);
        }
      }
      const matching = input.target ? [this.product(input.target)] : this.products();
      const targets = matching.map(p => ({code:p.merchantCode || p.code,name:p.name}));
      const {rows, needsReview, matrix} = await this.fileParameters(name,data,targets).catch(() => fail(reviewNote));
      if (matrix) return this.importTable(rows, matrix.unmatched, input);
      if (needsReview) fail(reviewNote);
      return this.db.transaction(() => {
        const products = this.products();
        for (const row of rows) {
          const code = sheetCode(row);
          const p = input.target
            ? this.product(input.target)
            : (code && products.find((p) => p.code === code || p.merchantCode === code)) ||
              fail('请选择与参数文件编码一致的商品');
          if (code && code !== (p.merchantCode ?? p.code) && code !== p.code)
            fail('请选择与参数文件编码一致的商品');
          updateSpec(p, row);
          if (!p.edited.includes('params')) p.paramStatus = 'pending';
          if (!input.preview) this.putProduct(p);
        }
        return { count: rows.length, pending: [], outside: [], preview: !!input.preview };
      });
    }
    // Validate the exact bytes before parsing: a changed or newly invalid workbook also requires a fresh preview.
    const sourceHash = input.preview || input.previewToken ? digest(data) : '';
    const revision = sourceHash ? this.pricePreviewState(name, sourceHash, input.bindings) : undefined;
    const cached = input.previewToken
      ? this.previews(name).find((p) => p.token === input.previewToken)
      : undefined;
    if (input.previewToken && (!cached || cached.state !== revision)) throw stalePreview();
    return this.planSheet(name, readPrices(name, data), input, {}, undefined, {
      sourceHash,
      revision,
      cached,
    });
  }
  // Explicit two-column reference sheets never supply prices or parameters.
  private importCodes(table:string[][],input:SheetRequest){
    const key=(s:string)=>s.toLowerCase().replace(/\s+/g,'');
    return this.db.transaction(()=>{
      const products=this.products(),matched:{name:string;code:string}[]=[],unmatched:string[]=[];
      const names=new Map<string,number>(),codes=new Map<string,number>();
      for(const [name='',code=''] of table){
        names.set(key(name),(names.get(key(name))||0)+1);
        codes.set(key(code),(codes.get(key(code))||0)+1);
      }
      for(const [name='',code=''] of table){
        const hits=products.filter(p=>key(p.name)===key(name));
        const p=hits[0];
        if(!name || !/^[a-z0-9][a-z0-9_-]{2,59}$/i.test(code) || names.get(key(name))!==1 || codes.get(key(code))!==1 ||
          hits.length!==1 || p.archived || !p.code.startsWith('pending-') || p.edited.includes('merchantCode') ||
          p.merchantCode || products.some(v=>key(v.merchantCode||v.code)===key(code))){
          unmatched.push(name||code); continue;
        }
        matched.push({name:p.name,code});
        if(!input.preview){p.merchantCode=code;this.putProduct(p);}
      }
      return {count:matched.length,matched,unmatched,preview:!!input.preview,pending:[],outside:[],codesOnly:true};
    });
  }
  /** The 功能表 covers many products at once; each column goes to the catalog product with the same code. */
  private importTable(rows: Record<string,string>[], unmatched: string[], input: SheetRequest) {
    if (!rows.length) fail(input.target ? '功能表里没有这个商品的编码' : '功能表里的商品编码和商品库都对不上');
    return this.db.transaction(() => {
      const products = this.products(), matched: { code: string; name: string }[] = [];
      for (const row of rows) {
        const code = sheetCode(row);
        for (const p of products.filter(p => (p.merchantCode || p.code) === code && (!input.target || p.code === input.target))) {
          const pixels=/^(\d+(?:\.\d+)?)MP$/i.exec(p.scanVariant||'');
          const value=/^(\d+(?:\.\d+)?)(MP|W|万)$/i.exec(row['像素']?.trim()||'');
          if(pixels && value && Number(pixels[1])*(value[2].toUpperCase()==='MP'?1:100)!==Number(value[1])){
            unmatched.push(p.name+' 与功能表像素不符（'+value[0]+'）');
            continue;
          }
          clearLogistics(p,'功能表');
          updateSpec(p, row, false, false, '功能表');
          settleTableParameters(p);
          if (!input.preview) this.putProduct(p);
          matched.push({ code, name: p.name });
        }
      }
      return { count: matched.length, pending: [], outside: [], preview: !!input.preview, matched, unmatched };
    });
  }
  private previews(name: string) {
    return this.db.get<PricePreview[]>(this.kind('price-previews'), name) || [];
  }
  private pricePreviewState(name: string, sourceHash: string, bindings?: Record<string, string[]>) {
    const catalog = this.products()
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((p) => [p.code, p.merchantCode, p.name, p.optionName, p.family, p.role, p.category, p.tags]);
    const selections = this.db.get<Record<string, string>>(this.kind('price-components'), 'choices') || {};
    return digest(
      JSON.stringify([
        sourceHash,
        this.snapshot(name)?.version,
        catalog,
        Object.keys(selections)
          .sort()
          .map((k) => [k, selections[k]]),
        Object.keys(bindings || {})
          .sort()
          .map((k) => [k, bindings![k]]),
      ]),
    );
  }
  private snapshot(name: string) {
    return this.db.get<SheetSnapshot>(this.kind('price-import'), name);
  }
  // Old rotated-camera rows used one key even when the power source differed.
  private reviewRows(sheet: SheetSnapshot, products: Product[]) {
    return sheet.pending.map(row => {
      const candidates = priceParts(row, products, {});
      const parts = row.parts.map((part,i) => {
        if(part.selected) return part;
        const match = candidates[i];
        const grouped = match?.key.startsWith('host/rotating/') && !part.key.includes('/row/');
        const choices = match?.choices || [];
        let reason = part.reason;
        if (!choices.length && !reason?.includes('已有价格行')) reason = '目录中没有对应商品';
        else if (choices.length && (!reason || reason === '目录中没有对应商品'))
          reason = choices.length > 1 ? '存在多个候选' : '候选型号尚未确定';
        return { ...part, ...(grouped ? {key:match.key,label:match.label} : {}), choices, reason: reason || '需手动确认匹配' };
      });
      return { ...row, parts, reason: parts.filter(p=>!p.selected).map(p=>p.label+'：'+p.reason).join('；') };
    });
  }
  pendingPrices(history = false) {
    const sheets = this.db.list<SheetSnapshot>(this.kind('price-import')).filter(s => history || (!s.archived && s.pending.length));
    if (!sheets.length) return [];
    const products = this.products();
    return sheets.map((sheet) => {
      const rows = this.reviewRows(sheet,products);
      const quotes = this.quotes();
      for (const r of rows) {
        const host = r.parts[0];
        if(!host || host.selected || !host.reason?.includes('已有价格行')) continue;
        const prev = sheet.pending.find(old=>old.reference===r.reference)?.parts[0];
        const ids = r.parts.slice(1).map(part=>part.selected);
        const conflicts = (prev?.choices||[]).flatMap(c=>{
          const q=quotes.find(q=>quoteKey(q.ids)===quoteKey([c.id,...ids.filter((v):v is string=>!!v)]));
          return q ? [{...c,reference:q.figures?.normal?.reference,cost:q.cost,normal:q.normal}] : [];
        });
        Object.assign(host,{conflicts});
      }
      return { name: sheet.name, version: sheet.version, count: sheet.count, archived:!!sheet.archived, ...splitPendingPrices(rows) };
    });
  }
  async confirmPrices(input: { name: string; version: string; parts: Record<string, string | null> }) {
    if (!input || typeof input.name !== 'string' || !input.name || typeof input.version !== 'string')
      fail('请选择价格表及其版本');
    const snapshot = this.snapshot(input.name) || fail('价格表待确认记录不存在');
    if (snapshot.archived) return fail('价格表已停用，请先恢复');
    if (snapshot.version !== input.version) throw new ConflictException('价格表已更新，请刷新后再操作');
    if (
      !input.parts ||
      typeof input.parts !== 'object' ||
      Array.isArray(input.parts) ||
      !Object.keys(input.parts).length
    )
      fail('请选择待确认的商品');
    const result = await this.planSheet(snapshot.name, snapshot.rows, {}, input.parts, snapshot.version);
    return this.afterCatalogChange({ ...result, added: result.count - snapshot.count });
  }
  archivePrices(input: {name:string;version:string;archived:boolean}) {
    return this.db.transaction(() => {
      const sheet = typeof input.name==='string' && this.snapshot(input.name);
      if (!sheet || typeof input.archived!=='boolean') return fail('请选择要停用或恢复的价格表');
      if (sheet.version!==input.version) throw new ConflictException('价格表已更新，请刷新后再操作');
      this.db.put(this.kind('price-import'),sheet.name,{...sheet,archived:input.archived,version:randomUUID()});
      this.db.put(this.kind('price-previews'),sheet.name,[]);
      return this.pendingPrices(true);
    });
  }
  private async planSheet(
    name: string,
    rows: SourcePrice[],
    input: SheetRequest,
    decisions: Record<string, string | null> = {},
    expectedVersion?: string,
    preview?: { sourceHash: string; revision?: string; cached?: PricePreview },
  ) {
    const previous = this.snapshot(name);
    const products = new Map(this.products().map((p) => [p.code, p]));
    const aliases = new Map(
      [...products.values()].filter((p) => p.merchantCode).map((p) => [p.merchantCode!, p.code]),
    );
    for (const row of rows) {
      if (row.ids.length !== 1) continue;
      const id = aliases.get(row.ids[0]) || row.ids[0];
      if (!products.has(id)) products.set(id, record(id, row.name, '', row.accessory));
    }
    const learned = this.db.get<Record<string, string>>(this.kind('price-components'), 'choices') || {};
    const created: Product[] = [];
    const reviewing = expectedVersion && previous ? this.reviewRows(previous,[...products.values()]) : undefined;
    const unresolved = new Map(
      reviewing?.flatMap((r) => r.parts.filter((p) => !p.selected).map((p) => [p.key, p] as const)),
    );
    for (const [key, id] of Object.entries(decisions)) {
      const part = unresolved.get(key) || fail('该商品已处理，请刷新');
      if (id === null) {
        const code = missingId('价格表组件', key);
        const p = products.get(code) || record(code, part.label, '', part.accessory);
        p.merchantCode ??= '';
        if (!products.has(code)) {
          p.merchantCode = '';
          const inferCategory = (text: string) => {
            if (part.accessory) return '配件';
            if (/网络摄像头|^Q(?:8|20)\b/i.test(text)) return '网络摄像头';
            if (/^Q[79]\b|运动相机/i.test(text)) return '运动相机';
            if (/手表/i.test(text)) return '智能手表';
            if (/石英表/i.test(text)) return '石英表';
            if (/眼镜/i.test(text)) return '智能眼镜';
            if (/门锁/i.test(text)) return '门锁';
            if (/投影/i.test(text)) return '投影仪';
            if (/D208|流媒体|三摄|行车记录仪/i.test(text)) return '行车记录仪';
            if (/加湿器/i.test(text)) return '加湿器';
            if (/除湿/i.test(text)) return '除湿机';
            if (/支架/i.test(text)) return '手机支架';
            if (/风扇/i.test(text)) return '小风扇';
            if (/太阳能|三镜头|枪球/i.test(text)) return '户外监控';
            return '室内监控';
          };
          p.category = inferCategory(part.label);
          const res = part.label.match(/\b(720P|1080P|2\.5K|2K|4K|8K)\b/i)?.[1]?.toUpperCase();
          p.optionName = res || part.label;
          p.family = part.label.split(/\s+/)[0] || part.label;
          created.push(p);
          products.set(code, p);
        }
        learned[key] = code;
      } else {
        const p = products.get(id) || fail('选择的商品不存在');
        if (p.archived) fail('已停用的商品不能用于新匹配');
        if (part.key.startsWith('host/rotating/') && !part.choices.some(c=>c.id===id))
          fail('请核对旋转、太阳能及联网规格，不能关联到其他型号');
        if (part.accessory !== (p.role === '配件')) fail('选择的商品类型不符');
        learned[key] = id;
      }
    }
    const frequencies = new Map<string, number>();
    for (const r of rows) {
      const label = JSON.stringify([r.family, r.variant]);
      frequencies.set(label, (frequencies.get(label) || 0) + 1);
    }
    // A confirmation only touches the requested pending rows, never replays the workbook.
    if (reviewing && previous) {
      return this.db.transaction(()=>{
        if(this.snapshot(name)?.version!==expectedVersion) throw new ConflictException('价格表已更新，请刷新后再操作');
        const pending: PendingRow[] = [];
        let count = previous.count;
        for(const p of created) this.putProduct(p);
        for(const [index,row] of reviewing.entries()) {
          const original = previous.pending[index];
          const touched = row.parts.some(p=>!p.selected && Object.hasOwn(decisions,p.key));
          if(!touched) { pending.push(original); continue; }
          const parts = row.parts.map(p=>p.selected || !Object.hasOwn(decisions,p.key) ? p : {...p,selected:learned[p.key]});
          if(parts.some(p=>!p.selected)) { pending.push({...original,parts:original.parts.map((part,i)=>({...part,selected:parts[i].selected}))}); continue; }
          const ids = parts.map(p=>p.selected!);
          if(new Set(ids).size!==ids.length || ids.some(id=>!products.has(id)||products.get(id)?.archived))
            fail(row.reference+' 的商品组合无效或已停用');
          const quote = this.db.get<PriceQuote>(this.kind('quote'),quoteKey(ids));
          if(quote) fail(row.reference+' 与已有价格行 '+(quote.figures?.normal?.reference||'')+' 指向相同商品组合，已阻止覆盖');
          this.applyPrice(row,ids);
          count++;
        }
        this.db.put(this.kind('price-components'),'choices',learned);
        this.db.put(this.kind('price-previews'),name,[]);
        this.db.put(this.kind('price-import'),name,{...previous,pending,count,version:randomUUID()});
        const updated = this.pendingPrices(true).find(sheet=>sheet.name===name)!;
        return { ...updated, preview:false };
      });
    }
    const taken = new Set<string>();
    const pending: PendingRow[] = [];
    const resolved: { r: SourcePrice; ids: string[]; bindingKey: string; remember: boolean }[] = [];
    const choices = new Map<string, string | undefined>(
      preview?.cached?.choices.map(([k, v]) => [k, v ?? undefined]),
    );
    const aiFailures = new Set<string>(preview?.cached?.failures);
    for (const r of rows) {
      const repeated = frequencies.get(JSON.stringify([r.family, r.variant]))! > 1;
      const bindingKey = JSON.stringify([
        name,
        r.reference.split('!').slice(0, -1).join('!'),
        r.family,
        r.variant,
        ...(repeated ? [r.cost, r.packFee, r.normal] : []),
      ]);
      const explicit = input.bindings?.[r.reference];
      const saved = this.db.get<string[]>(this.kind('price-binding'), bindingKey);
      let ids = explicit ?? saved ?? r.ids.map((id) => aliases.get(id) ?? id);
      if (
        (explicit !== undefined || saved) &&
        (!Array.isArray(ids) || !ids.length || ids.some((id) => !products.has(id)))
      )
        fail(r.reference + ' 的商品组合无效');
      const parts = priceParts(r, [...products.values()], learned, repeated);
      const collisionKey = parts[0].key + '/conflict/' + bindingKey;
      if (learned[collisionKey]) {
        parts[0] = { ...parts[0], key: collisionKey, selected: learned[collisionKey] };
      }
      if (!ids.length) {
        for (const part of parts) {
          if (part.selected || (!this.matchWithAi && !preview?.cached) || !part.choices.length || repeated)
            continue;
          if (!choices.has(part.key) && !preview?.cached) {
            try {
              const options = part.choices.map((c) => ({ ids: [c.id], label: c.name + ' · ' + c.code }));
              const result = await this.ai.matchPriceRow({
                family: r.family,
                variant: part.label,
                candidates: options,
              });
              choices.set(
                part.key,
                result.confidence >= 0.85 &&
                  result.confidence <= 1 &&
                  result.ids.length === 1 &&
                  options.some((c) => c.ids[0] === result.ids[0])
                  ? result.ids[0]
                  : undefined,
              );
            } catch {
              choices.set(part.key, undefined);
              aiFailures.add(part.key);
            }
          }
          part.selected = choices.get(part.key);
        }
        // A folder shared by two models cannot inherit one model's price without a manual match.
        const host=parts[0], product=host.selected && products.get(host.selected);
        if(product && !learned[host.key] && !product.merchantCode &&
          /[a-z]+\d+[^+＋]*[+＋][^+＋]*[a-z]+\d+/i.test(product.name)) host.selected=undefined;
        if (parts.every((p) => p.selected)) ids = parts.map((p) => p.selected!);
      }
      const missing = parts.filter((p) => !p.selected);
      for (const part of missing) {
        if (repeated && part === parts[0]) part.reason = '同名行的价格或成本不同';
        else if (!part.choices.length) part.reason = '目录中没有对应商品';
        else if (aiFailures.has(part.key)) part.reason = 'AI 未能完成匹配';
        else part.reason = part.choices.length > 1 ? '存在多个候选' : '候选型号尚未确定';
      }
      const reason = ids.length
        ? taken.has(quoteKey(ids))
          ? '已有价格行对应这组商品'
          : ''
        : missing.map((p) => p.label + '：' + p.reason).join('；');
      if (reason) {
        if (taken.has(quoteKey(ids)) && (explicit || saved)) fail(r.reference + ' 与另一行指向相同商品组合');
        if (ids.length) {
          parts[0].key = collisionKey;
          parts[0].reason = reason;
          if (decisions[collisionKey] !== undefined) fail(r.reference + ' 与另一行关联了相同商品组合');
          delete parts[0].selected;
        }
        pending.push({ ...r, parts, reason });
        continue;
      }
      if (ids.some((id) => !id || id.length > 100) || new Set(ids).size !== ids.length)
        fail(r.reference + ' 的编码重复或无效');
      if (ids.length > 1 && ids.some((id) => !products.has(id))) fail(r.reference + ' 引用的商品尚未导入');
      taken.add(quoteKey(ids));
      resolved.push({ r, ids, bindingKey, remember: !!explicit && !r.ids.length });
    }
    const checkPreview = () => {
      if (
        preview?.revision &&
        this.pricePreviewState(name, preview.sourceHash, input.bindings) !== preview.revision
      )
        throw stalePreview();
    };
    if (input.preview && preview?.revision) {
      const recorded = {
        state: preview.revision,
        choices: [...choices].map(([k, v]): [string, string | null] => [k, v ?? null]),
        failures: [...aiFailures],
      };
      const token = digest(JSON.stringify(recorded));
      this.db.transaction(() => {
        checkPreview();
        const previews = this.previews(name);
        if (!previews.some((p) => p.token === token))
          this.db.put(this.kind('price-previews'), name, [...previews, { ...recorded, token }]);
      });
      return { count: resolved.length, ...splitPendingPrices(pending), preview: true, previewToken: token };
    }
    if (!input.preview)
      this.db.transaction(() => {
        checkPreview();
        if (this.snapshot(name)?.version !== (expectedVersion ?? previous?.version))
          throw new ConflictException('价格表已更新，请刷新后再操作');
        for (const p of created) this.putProduct(p);
        const acceptedAi = [...choices].filter((entry): entry is [string, string] => !!entry[1]);
        if (Object.keys(decisions).length || acceptedAi.length)
          this.db.put(this.kind('price-components'), 'choices', {
            ...this.db.get<Record<string, string>>(this.kind('price-components'), 'choices'),
            ...Object.fromEntries(acceptedAi),
            ...Object.fromEntries(Object.keys(decisions).map((k) => [k, learned[k]])),
          });
        for (const { r, ids, bindingKey, remember } of resolved) {
          if (remember) this.db.put(this.kind('price-binding'), bindingKey, ids);
          this.applyPrice(r, ids);
        }
        this.db.put(this.kind('price-previews'), name, []);
        this.db.put(this.kind('price-import'), name, {
          name,
          version: randomUUID(),
          rows,
          pending,
          count: resolved.length,
        });
      });
    return { count: resolved.length, ...splitPendingPrices(pending), preview: !!input.preview };
  }
  // A price workbook may arrive first. Only revisit unbound single-item rows
  // whose complete family + variant now identifies exactly one product.
  private resolveModelPrices(ids:string[]) {
    const sheets=this.db.list<SheetSnapshot>(this.kind('price-import')).filter(s=>!s.archived);
    const products=this.products();
    const normalize=(v:string)=>v.normalize('NFKC').toLowerCase().replace(/[\s_-]/g,'');
    const label=(r:SourcePrice)=>normalize(r.family+r.variant);
    const candidates = new Map<string, { sheet: SheetSnapshot; row: SheetSnapshot['pending'][number] }[]>();
    for (const sheet of sheets) {
      const counts=new Map<string,number>();
      for(const r of sheet.rows){
        if(r.accessory)continue;
        const parts=priceParts(r,products,{});
        const selected=parts.length===1 && parts[0].selected;
        if(selected)counts.set(selected,(counts.get(selected)||0)+1);
      }
      for (const row of sheet.pending) {
        if(row.accessory || row.ids.length || row.parts.length!==1 || row.parts[0].selected ||
           !['候选型号尚未确定','存在多个候选','目录中没有对应商品'].includes(row.parts[0].reason||''))continue;
        const parsed=priceParts(row,products,{});
        const variant=parsed.length===1 && products.find(p=>p.scanVariant && p.code===parsed[0].selected &&
          normalize(p.name)===normalize(parsed[0].label) && normalize(row.variant).includes(normalize(p.scanVariant)));
        if(variant && (counts.get(variant.code)!==1 ||
          !/^(?:(?:单摄|双摄|三画面)?(?:太阳能)?(?:wifi|4g)|\d+mp)$/i.test(normalize(row.variant))))continue;
        const matches=products.filter(p=>normalize(p.name)===(variant?normalize(variant.name):label(row)));
        if(matches.length!==1 || sheet.rows.filter(r=>label(r)===label(row)).length!==1)continue;
        const [p]=matches;
        if(!ids.includes(p.code) || (!variant && (!p.supplierModel || !normalize(row.variant).includes(normalize(p.supplierModel)))) ||
           p.archived || p.role==='配件' || p.edited.length || p.cost!=null || p.price!=null || p.packFee!=null ||
           p.storePrices || row.weight!=null || row.weightPending || this.db.has(this.kind('quote'),quoteKey([p.code])))continue;
        const matchesByCode = candidates.get(p.code) ?? [];
        matchesByCode.push({ sheet, row });
        candidates.set(p.code, matchesByCode);
      }
    }
    const resolved = new Map<SheetSnapshot, Set<SheetSnapshot['pending'][number]>>();
    for (const [code, matches] of candidates) {
      const first = matches[0].row;
      if (matches.some(({ row }) => row.cost !== first.cost || row.packFee !== first.packFee ||
        row.normal !== first.normal || row.no_comm !== first.no_comm)) continue;
      this.applyPrice(first, [code]);
      for (const { sheet, row } of matches) {
        const rows = resolved.get(sheet) ?? new Set();
        rows.add(row);
        resolved.set(sheet, rows);
      }
    }
    for (const [sheet, rows] of resolved) {
      const pending = sheet.pending.filter(row => !rows.has(row));
      this.db.put(this.kind('price-previews'), sheet.name, []);
      this.db.put(this.kind('price-import'), sheet.name, {...sheet, pending, version: randomUUID(),
        count: sheet.count + rows.size});
    }
  }
  private applyPrice(r: SourcePrice, ids: string[]) {
    if (ids.length === 1) {
      const id = ids[0];
      const p = this.productsById(id) || record(id, r.baseFamily || r.name, r.baseFamily || '', r.accessory);
      if (r.baseFamily && !p.businessLine && !p.edited.includes('businessLine') && inferBusinessLine(p) !== '收纳家居') p.businessLine = '收纳家居';
      if (r.baseFamily && r.variant && r.dimensions && p.paramStatus !== 'ai' && !p.edited.includes('params') && !Object.keys(p.params).length) {
        p.params = { 规格: r.variant };
        p.paramStatus = 'confirmed';
      }
      if (r.baseFamily && !p.optionName && !p.edited.includes('optionName')) p.optionName = r.variant;
      if (r.dimensions && !p.dimensions && !p.edited.includes('dimensions')) p.dimensions = r.dimensions;
      if (r.baseFamily && r.dimensions && !p.edited.includes('dimensions') && !p.logisticsReference?.['外盒尺寸'])
        p.logisticsReference = { ...p.logisticsReference, 外盒尺寸: r.dimensions };
      if (!p.edited.includes('cost')) p.cost = r.cost;
      p.scanNotes=p.scanNotes?.filter(note=>!note.startsWith('表格成本与人工成本不同'));
      if(p.edited.includes('cost')&&p.cost!==r.cost)
        p.scanNotes=[...(p.scanNotes||[]),'表格成本与人工成本不同，已保留人工成本。表格金额 ¥'+r.cost];
      if (!p.edited.includes('packFee') && r.packFee !== undefined) p.packFee = r.packFee;
      if (!p.edited.includes('weight')) {
        if (r.weight !== undefined) {
          p.weight = r.weight;
          p.scanNotes = p.scanNotes?.filter((n) => n !== '重量待补');
        } else if (r.weightPending && p.weight === null)
          p.scanNotes = [...new Set([...(p.scanNotes || []), '重量待补'])];
      }
      if (!p.edited.includes('category') && (r.category || r.baseFamily) && !p.category) p.category = r.category || r.baseFamily || '';
      else if (!p.edited.includes('category') && r.category) p.category = r.category;
      if (!p.edited.includes('price') && !p.edited.includes('storePrices')) {
        p.price = r.normal;
        p.storePrices = { normal: r.normal, no_comm: r.no_comm };
      }
      this.putProduct(p,'价格表');
    }
    this.putQuote({
      ids,
      cost: r.cost,
      normal: r.normal,
      no_comm: r.no_comm,
      packFee: r.packFee,
      figures: r.figures,
    });
  }
  private productsById(id: string) {
    return (
      this.db.get<Product>(this.kind('product'), id) ||
      (this.shop === 'sim-ph' ? this.db.get<Product>('product', id) : undefined)
    );
  }
  startBatch(body: { action: BatchAction; ids?: string[]; all?: boolean; requestId?: string }) {
    if (!body || !['recognize', 'white'].includes(body.action)) fail('批量操作无效');
    if (body.requestId !== undefined) {
      if (
        typeof body.requestId !== 'string' ||
        !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(body.requestId)
      )
        fail('批量任务编号无效');
      const previous = this.db.get<CatalogBatch>(this.kind('batch'), body.requestId);
      if (previous) {
        if (
          previous.action !== body.action ||
          (!body.all && JSON.stringify(body.ids) !== JSON.stringify(previous.requestedIds ?? previous.items.map((i) => i.id)))
        )
          fail('该任务编号已用于其他商品');
        return this.batch(previous.id);
      }
    }
    const ids = body.all
      ? this.products()
          .filter(p => !p.archived)
          .filter((p) =>
            body.action === 'recognize'
              ? ['pending', 'ai'].includes(paramStatus(p)) && !this.recognitionCached(p)
              : !p.assets.some((a) => a.group === '白底图'),
          )
          .map((p) => p.code)
      : body.ids;
    if (
      !Array.isArray(ids) ||
      (!ids.length && (!body.all || body.action !== 'recognize')) ||
      ids.length > 1000 ||
      ids.some((id) => typeof id !== 'string' || !id.trim()) ||
      new Set(ids).size !== ids.length
    )
      return fail('请选择 1 至 1000 个商品');
    if (body.all !== undefined && typeof body.all !== 'boolean') fail('批量范围无效');
    const selected = ids.map(id => this.product(id))
      .filter(p => body.action !== 'recognize' ||
        (p.role !== '配件' && paramStatus(p) !== 'confirmed' && !this.recognitionCached(p)));
    const job: CatalogBatch = {
      id: body.requestId || randomUUID(),
      action: body.action,
      ...(selected.length !== ids.length && { requestedIds: ids }),
      items: selected.map(p => ({ id: p.code, name: p.name, status: 'queued' })),
      done: 0,
    };
    this.db.put(this.kind('batch'), job.id, job);
    return job;
  }
  batch(id: string) {
    const job = this.db.get<CatalogBatch>(this.kind('batch'), id) || fail('批量任务不存在');
    return {
      ...job,
      items: job.items.map((item) =>
        item.error ? { ...item, error: batchFailure(item.error, job.action) } : item,
      ),
    };
  }
  async nextBatch(id: string) {
    return this.db.exclusive(this.kind('batch') + id, async () => {
      const job = this.batch(id);
      const item = job.items.find((i) => i.status === 'queued');
      if (!item) return job;
      const finish = (error?: string) => {
        const status = error ? 'failed' : 'done';
        this.db.put(this.kind('batch'), id, {
          ...job,
          done: job.done + 1,
          items: job.items.map((i) => (i.id === item.id ? { ...i, status, error } : i)),
        });
      };
      try {
        if (job.action === 'white') await this.white(item.id, finish);
        else if (this.product(item.id).role === '配件') finish();
        else await this.recognize(item.id, finish);
      } catch (err) {
        if (err instanceof BrowserOriginalsRequired) throw err;
        finish(batchFailure(err, job.action));
      }
      return this.batch(id);
    });
  }
  private checkVersion(p: Product, version: string) {
    if (fingerprint(p) !== version) throw new ConflictException('商品已被修改，请刷新后再操作');
  }
  private change(p: Product, fields: Record<string, unknown>) {
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) fail('请选择要改的商品字段');
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'archived') {
        if (typeof v !== 'boolean') return fail('请选择停用或恢复');
        p.archived = v;
      } else if (k === 'photoSourceHash') {
        if (typeof v !== 'string' || !photoSources(p).some(row => row.asset.hash === v))
          return fail('请选择此商品的产品单品图');
        if (p.photoSourceHash !== v && paramStatus(p) === 'ai') {
          p.paramStatus = 'pending';
          delete p.proposedParams;
          delete p.proposedParameterSources;
        }
        p.photoSourceHash = v;
      } else if (k === 'businessLine') {
        if (typeof v !== 'string' || v.trim().length > 40) fail('请核对经营品类');
        p.businessLine = normalizeBusinessLine(v as string);
      } else if (['name', 'category', 'optionName'].includes(k)) {
        if (typeof v !== 'string' || !v.trim() || v.length > 160) fail('商品名称、品类或规格名无效');
        Object.assign(p, { [k]: (v as string).trim() });
      } else if (k === 'merchantCode') {
        const code = cleanCode(v);
        if (code && this.products().some(q => q.code !== p.code &&
            [q.code, q.merchantCode].some(value => value?.toLowerCase() === code.toLowerCase())))
          fail('商品编码重复');
        p.merchantCode = code;
      } else if (k === 'type') {
        p.role = catalogType(v) ?? fail('商品类型无效');
        p.edited.push('role');
        p.scanNotes = p.scanNotes?.filter((n) => n !== '商品类型待确认');
      } else if (['cost', 'packFee', 'weight', 'price'].includes(k)) {
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fail('金额或重量无效');
        Object.assign(p, { [k]: v });
        if(k==='weight' && Number(v)>0) p.scanNotes=p.scanNotes?.filter(note=>note!=='重量待补');
        if(k==='cost') p.scanNotes=p.scanNotes?.filter(note=>!note.startsWith('表格成本与人工成本不同')&&note!=='参考成本待补'&&note!=='成本待补');
        if (k === 'price') p.storePrices = { ...p.storePrices, normal: v as number };
        const note = { weight: '重量待补', cost: '参考成本待补', price: '默认售价待补' }[k];
        if (note) p.scanNotes = p.scanNotes?.filter((n) => n !== note);
      } else if (k === 'dimensions') {
        if (typeof v !== 'string' || v.trim().length > 80 || /[\r\n]/.test(v))
          return fail('请填写有效的尺寸');
        p.dimensions = v.trim();
        if (p.dimensions) {
          p.logisticsReference = { ...p.logisticsReference, 外盒尺寸: p.dimensions };
          p.scanNotes = p.scanNotes?.filter(note => note !== '尺寸待补');
        } else if (p.logisticsReference) {
          delete p.logisticsReference['外盒尺寸'];
          if (!Object.keys(p.logisticsReference).length) delete p.logisticsReference;
        }
      } else if (k === 'storePrices') {
        if (
          !v ||
          typeof v !== 'object' ||
          Array.isArray(v) ||
          !Object.entries(v).every(
            ([mode, price]) =>
              ['normal', 'no_comm'].includes(mode) &&
              typeof price === 'number' &&
              Number.isFinite(price) &&
              price > 0,
          )
        )
          fail('店铺价格无效');
        const prices = { ...p.storePrices, ...(v as Product['storePrices']) };
        p.storePrices = prices;
        p.price = prices.normal ?? p.price;
      } else if (k === 'params') {
        if (!stringMap(v)) fail('参数应为文本键值对');
        p.edited.push(...Object.keys({ ...p.params, ...(v as object) }).map((k) => 'param/' + k));
        p.parameterSources = Object.fromEntries(Object.entries(v as Record<string, string>).map(([key, value]) => [
          key, p.proposedParams?.[key] === value && p.proposedParameterSources?.[key] ? p.proposedParameterSources[key]
            : p.params[key] === value ? p.parameterSources?.[key] ?? '历史记录' : p.parameterEvidence?.[key]?.find(v => v.value === value)?.source ?? '人工填写',
        ]));
        delete p.proposedParameterSources;
        p.params = v as Record<string, string>;
        p.paramStatus = 'confirmed';
        p.reviewedFileValues = Object.fromEntries(Object.entries(p.parameterEvidence || {}).flatMap(([key,values]) =>
          values.filter(item => fileSources.includes(item.source)).map(item => [reviewedKey(item.source,key),item.value])));
        delete p.proposedParams;
      } else if (k === 'points' || k === 'fits') {
        if (!texts(v)) fail('请填写有效的卖点或适用商品');
        if (k === 'points') p.points = v as string[];
        else p.tags = v as string[];
      } else fail('未知商品字段 ' + k);
      p.edited.push(k);
    }
    p.edited = [...new Set(p.edited)];
    this.putProduct(p,'人工填写');
  }
  assignGroups(items:{id:string;version:string;groupId:string;category?:string;type?:string;points?:string[]}[],allowed:string[]) {
    if(!Array.isArray(items)||!items.length||items.length>100) fail('请选择 1 至 100 件商品');
    return this.db.transaction(()=>{
      for(const row of items) {
        if(!row||typeof row.id!=='string'||(row.groupId!==''&&!allowed.includes(row.groupId))) fail('商品或分组无效');
        const p=this.product(row.id);
        this.checkVersion(p,row.version);
        if(p.archived) fail('请先恢复已停用商品');
        p.catalogGroup=row.groupId||undefined;
        const fields:Record<string,unknown>={};
        for(const field of ['category','type','points'] as const)
          if(row[field]!==undefined) fields[field]=row[field];
        this.change(p,fields);
      }
      return {count:items.length};
    });
  }
  edit(id: string, b: ProductEdit & {groupId?:string}, allowed:string[] = []) {
    return this.afterCatalogChange(this.db.transaction(() => {
      const p = this.product(id);
      this.checkVersion(p, b.version);
      if (b.groupId !== undefined) {
        if (p.archived || (b.groupId !== '' && !allowed.includes(b.groupId))) fail('商品或分组无效');
        p.catalogGroup = b.groupId || undefined;
      }
      this.change(p, b.fields);
      return this.detail(id);
    }));
  }
  clearParameterFile(id: string, b: {version:string;source:ParameterSource}) {
    return this.db.transaction(() => {
      if (!fileSources.includes(b.source)) return fail('请选择功能表或规格文件');
      const p = this.product(id);
      this.checkVersion(p,b.version);
      clearLogistics(p,b.source);
      if(b.source==='规格文件')delete p.modelFileAdopted;
      for (const key of Object.keys(p.params)) {
        if (p.parameterSources?.[key]!==b.source) continue;
        delete p.params[key];
        delete p.parameterSources[key];
      }
      for (const [key, values] of Object.entries(p.parameterEvidence ?? {})) {
        p.parameterEvidence![key] = values.filter(value=>value.source!==b.source);
      }
      for (const key of Object.keys(p.proposedParams ?? {})) {
        if (p.proposedParameterSources?.[key]!==b.source) continue;
        delete p.proposedParams![key];
        delete p.proposedParameterSources[key];
      }
      p.paramStatus = Object.keys(p.params).length ? requiredParamStatus(p) : 'pending';
      this.putProduct(p);
      return this.detail(id);
    });
  }
  requireOriginals(keys: string[]) {
    this.checkImages(keys, false);
  }
  requirePublishImages(keys: string[]) {
    this.checkImages(keys, true);
  }
  private checkImages(keys: string[], publishing: boolean) {
    const requested = new Set(keys.filter(Boolean));
    for (const hash of requested) {
      if (this.db.has(this.kind('unreadable-original'),hash)) fail(originalDecodeError);
      const saved = this.db.has(this.kind('image'), hash) || this.db.has(this.kind('original'), hash);
      if (saved || (publishing && this.db.has('image', this.shop + '/' + hash))) requested.delete(hash);
    }
    if (!requested.size) return;
    const missing: Asset[] = [];
    for (const product of this.products()) {
      for (const asset of [...product.assets, ...(product.whiteHistory ?? [])]) {
        if (requested.delete(asset.hash) && asset.source === 'browser') missing.push(asset);
      }
    }
    if (publishing && requested.size)
      fail('所选图片已随商品目录更新，请在主图、详情图或规格中替换旧图后重新上架');
    if (missing.length) throw new BrowserOriginalsRequired(this.shop, missing);
  }
  async saveOriginal(hash: string, encoded: unknown) {
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) fail('图片编号无效');
    const indexed = this.db.get<ScanPhoto[]>(this.kind('scan-photo'),hash)?.find(v => v.asset.source === 'browser')?.asset;
    const asset = (indexed?.source === 'browser' ? indexed : this.products()
      .flatMap(p => [...p.assets, ...(p.whiteHistory ?? [])])
      .find(a => a.source === 'browser' && a.hash === hash && a.group !== '视频')) || fail('请先扫描该图片所在的商品目录');
    const data = decodeFile(encoded, originalLimit, '请选择 6 MB 以内的原图');
    if (digest(data) !== hash) fail('原图内容已变化，请重新扫描');
    if (!this.db.has(this.kind('original'), hash)) {
      try {
        await decodeOriginal(data);
      } catch {
        const waiting = this.db.transaction(() => {
          this.db.put(this.kind('unreadable-original'),hash,true);
          for (const p of this.products()) {
            const found = p.assets.find(a => a.source === 'browser' && a.hash === hash);
            if (!found) continue;
            found.previewFailed = true;
            mapUse(p,found);
            this.clearInvalidPhoto(p);
            this.putProduct(normalizeWhites(p));
          }
          return new PhotoScanJobs(this.db,this.shop).rejectOriginal(hash,originalDecodeError);
        });
        // The folder uploader has delivered the exact requested bytes. Acknowledge
        // that completed transfer so it proceeds to the rest; the job holds the failure.
        if (waiting) return {hash, accepted:false, error:originalDecodeError};
        return fail(originalDecodeError);
      }
      this.db.put(this.kind('original'), hash, data.toString('base64'));
    }
    return { hash };
  }
  hasOriginal(hash: string) {
    return this.db.has(this.kind('original'), hash);
  }
  missingOriginals(hashes: unknown) {
    if (!Array.isArray(hashes) || hashes.length > 5000) return fail('原图列表无效');
    const missing: string[] = [];
    const seen = new Set<string>();
    for (const raw of hashes) {
      if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw) || seen.has(raw)) continue;
      seen.add(raw);
      if (!this.db.has(this.kind('image'), raw) && !this.db.has(this.kind('original'), raw)) missing.push(raw);
    }
    return { missing };
  }
  original(hash: string) {
    const data = this.db.get<string>(this.kind('original'), hash);
    return data ? Buffer.from(data, 'base64') : undefined;
  }
  async preview(asset: Asset, allowLegacyThumbnail = false): Promise<Buffer> {
    if (asset.source === 'browser') {
      const stored = this.db.get<string>(this.kind('preview'), asset.hash);
      if (stored) return Buffer.from(stored, 'base64');
      if (allowLegacyThumbnail && asset.thumbnail?.startsWith('data:image/webp;base64,'))
        return Buffer.from(asset.thumbnail.split(',')[1], 'base64');
    }
    return sharp(await this.raw(asset), { limitInputPixels: 60e6 }).rotate()
      .resize(384, 384, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer();
  }
  async raw(asset: Asset): Promise<Buffer> {
    if (asset.source === 'browser') {
      const generated = this.db.get<string>(this.kind('image'), asset.hash);
      if (this.db.has(this.kind('unreadable-original'),asset.hash)) return fail(originalDecodeError);
      const bytes = generated ? Buffer.from(generated, 'base64') : this.original(asset.hash);
      if (!bytes) throw new BrowserOriginalsRequired(this.shop, [asset]);
      return rasterBytes(bytes);
    }
    if (asset.source === 'catalog-generated') {
      const image = this.db.get<string>(this.kind('image'), asset.hash) || fail('商品图片不存在');
      return Buffer.from(image, 'base64');
    }
    if (asset.source === 'phase-generated' && this.externalRaw) return this.externalRaw(asset);
    const provider = sourceMounts().get(asset.source) || fail('商品素材来源未配置');
    const data = await bytes(await provider.open(asset.path));
    if (digest(data) !== asset.hash) fail('原图内容已变化，请复扫');
    return rasterBytes(data,60e6);
  }
  private clearInvalidPhoto(p: Product) {
    if (!p.photoSourceHash || photoSources(p).some(v => v.asset.hash === p.photoSourceHash)) return;
    delete p.photoSourceHash;
    if (paramStatus(p) === 'ai') {
      p.paramStatus = 'pending';
      delete p.proposedParams;
      delete p.proposedParameterSources;
    }
  }
  async classifyAsset(hash: string, planner: boolean, folder?: string) {
    return this.db.exclusive(this.kind('photo-reading') + '/' + hash, async () => {
      const refs = this.db.get<ScanPhoto[]>(this.kind('scan-photo'), hash) ?? [];
      const current = (r: ScanPhoto) => this.db.get<Record<string,string>>(this.kind('scan-paths'),r.folder)?.[r.asset.path] === hash;
      const indexed = refs.filter(current);
      if (!indexed.length) return;
      const scan = folder ? indexed.find(ref => ref.folder === folder) : indexed[0];
      if (!scan) return;
      if (this.db.has(this.kind('unreadable-original'),hash)) return fail(originalDecodeError);
      if (scan.asset.previewFailed) {
        if (scan.asset.source !== 'browser') return fail('图片无法解码，请修复文件或换成 JPG、PNG、WebP 后重新扫描');
        // Some browsers cannot preview TIFF or a raster carrying the wrong suffix.
        // The server can still recover this individual image from its original.
        const raw = await this.raw(scan.asset);
        scan.asset.thumbnail = await thumbnail(raw);
        delete scan.asset.previewFailed;
      }
      const original = scan.asset;
      const products = indexed.flatMap(r => r.ids.map(id => this.product(id)));
      let reading = this.db.get<CachedReading>(this.kind('photo-reading'), hash);
      let white = this.db.get<WhiteInspection>(this.kind('photo-white'),hash);
      // Split variants share the content cache. A missing 2MP image must not
      // trigger paid recognition again for its sibling's proven 3MP source.
      const proven = reading?.kind === 'single' && products.some(p => successfulWhiteUses(p,hash));
      const needsReading = !proven && products.some(p => {
        if (retainedPhoto(p,hash) || this.db.has(this.kind('manual-photo-use'),JSON.stringify([p.code,hash]))) return false;
        if (!reading) return true;
        return reading.rulesVersion !== photoRulesVersion && reading.kind !== 'parameters' &&
          !white?.ok && !p.assets.some(a => a.group === '白底图');
      });
      if (planner && needsReading) {
        reading = {...await this.ai.classifyAsset(original, await this.preview(original), products),rulesVersion:photoRulesVersion};
        this.db.put(this.kind('photo-reading'),hash,reading);
      }
      if (!white?.ok && white?.rulesVersion !== photoRulesVersion && planner &&
          indexed.some(r => r.asset.group === '白底图' && r.ids.some(id => {
            const p = this.product(id);
            if (p.assets.some(a => a.group === '白底图')) return false;
            const existing = p.assets.find(a => a.hash === hash);
            const a: Asset = {...r.asset,...reading,manualKind:existing?.manualKind,classification:reading ? 'planner' : 'rules'};
            return (reading?.kind === 'single' || a.manualKind === 'single') &&
              canInspectDirectoryWhite(p,a);
          }))) {
        try {
          await this.ai.checkWhite(await this.raw(original));
          white = {ok:true,rulesVersion:photoRulesVersion};
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!/源图不是|白底图|背景仍有|产品外观有差异/.test(message)) throw error;
          white = {ok:false,reason:message,rulesVersion:photoRulesVersion};
        }
        this.db.put(this.kind('photo-white'),hash,white);
      }
      this.db.transaction(() => {
        for (const ref of indexed.filter(current)) for (const id of ref.ids) {
          const p = this.product(id);
          if (p.removed.includes(hash) || p.removedPaths?.includes(assetLocation(ref.asset))) continue;
          const existing = p.assets.find(a => a.hash === hash && !a.whiteMethod);
          const a = existing ?? {...ref.asset, whiteCandidate:ref.asset.group === '白底图'};
          if (ref.folder === scan.folder && !scan.asset.previewFailed) {
            delete a.previewFailed;
            a.thumbnail = scan.asset.thumbnail;
          }
          a.manualKind ??= this.db.get<PhotoKind>(this.kind('manual-photo-use'),JSON.stringify([id,hash]));
          if (!retainedPhoto(p,hash) || !existing?.kind) {
            if (reading) Object.assign(a,reading,{classification:'planner'});
            else Object.assign(a,{kind:ruleKind(p,ref.asset),classification:'rules'});
          }
          a.whiteVerified = !!white?.ok && canInspectDirectoryWhite(p,a);
          mapUse(p,a);
          if (specAffinity(p,a) < 0) {
            for (const white of [...p.assets,...(p.whiteHistory ?? [])])
              if (white.cutoutSource?.hash === hash) white.whiteInvalid = true;
            p.assets = p.assets.filter(v => v !== a);
          }
          else if (!existing) p.assets.push(a);
          this.clearInvalidPhoto(p);
          this.putProduct(normalizeWhites(p));
        }
      });
    });
  }
  setAssetUse(id: string, body: {hash:string;kind:string;version:string}) {
    return this.db.transaction(() => {
      const p = this.product(id);
      this.checkVersion(p,body.version);
      const asset = p.assets.find(a => a.hash === body.hash && a.group !== '视频') || fail('请选择商品素材');
      if (asset.previewFailed) return fail('图片无法解码，请修复文件后重新扫描');
      if (!photoKinds.includes(body.kind as PhotoKind)) return fail('请选择图片用途');
      asset.manualKind = body.kind as PhotoKind;
      this.db.put(this.kind('manual-photo-use'),JSON.stringify([id,asset.hash]),asset.manualKind);
      mapUse(p,asset);
      this.clearInvalidPhoto(p);
      this.putProduct(p);
      return this.detail(id);
    });
  }
  async prepareImport(id: string, planner: boolean, cutout: boolean, stage?: (label:string)=>void) {
    const before = this.product(id);
    if (before.archived) return this.detail(id);
    if (before.role==='配件' && !photoSources(before).length) return this.detail(id);
    if(planner && !photoSources(before).length && this.standaloneTable(before)) {
      stage?.('正在提取参数图');
      return this.recognize(id);
    }
    stage?.(planner && cutout ? '正在处理白底图' : '正在整理图片');
    const ready = await this.finishPhotos(id, planner && cutout);
    const p = this.product(id);
    if (planner && !p.archived && p.role !== '配件' && paramStatus(p) === 'pending' &&
        p.paramStatus !== 'confirmed' && !p.edited.includes('params') &&
        photoSources(p).length && !this.recognitionCached(p)) {
      stage?.('正在提取参数');
      return this.recognize(id);
    }
    return ready;
  }
  async finishPhotos(id: string, planner: boolean) {
    const p = this.product(id);
    if (p.assets.some(a => a.group === '白底图')) return this.detail(id);
    const ranked = photoSources(p);
    if (!ranked.length) {
      if(planner && this.ai.chooseCardSubject && p.assets.some(a=>variantCard(p,a)))return this.white(id);
      return fail('缺单品图，请补图或更改素材用途');
    }
    if (!planner) {
      if (ranked[0].exact && !p.photoSourceHash) {
        p.photoSourceHash = ranked[0].asset.hash;
        this.putProduct(p);
      }
      return this.detail(id);
    }
    const confident = ranked.filter(v => confidentSingle(p,v.asset));
    const candidates = confident.length ? confident : ranked.filter(v => needsSourceReview(p,v.asset));
    if (!candidates.length) return fail('请核对抠白底用的原图');
    const version = fingerprint(p);
    const chosen = await this.photo(p,version,candidates,!confident.length);
    this.checkVersion(this.product(id),version);
    this.requireOriginals([chosen.hash]);
    p.photoSourceHash = chosen.hash;
    this.putProduct(p);
    return this.white(id);
  }
  private async photo(p: Product, version: string, ranked = photoSources(p), requireVisualChoice = false) {
    if (this.matchWithAi && ranked.length) {
      ranked = ranked.filter(({asset}) => asset.classification === 'planner' || asset.manualKind === 'single' ||
        (p.edited.includes('photoSourceHash') && p.photoSourceHash === asset.hash) || asset.whiteMethod || asset.source === 'phase-generated');
      if (!ranked.length) return fail('请先完成目录素材分类，或在商品素材中确认单品图');
    }
    if (!ranked.length) return fail(p.assets.some(a => a.group !== '视频')
      ? '源图不是产品单品图，请更换原图' : '缺图，请先扫描商品目录');
    const choice = this.db.get<{hash: string; version: string}>(this.kind('photo-choice'), p.code);
    const reviewed = choice?.version === version ? choice.hash : undefined;
    const selectedHash = requireVisualChoice ? reviewed : p.photoSourceHash ?? reviewed;
    const selected = ranked.find(v => v.asset.hash === selectedHash);
    if (selected) return selected.asset;
    if (!requireVisualChoice && ranked[0].exact && (!ranked[1] || ranked[0].score > ranked[1].score)) return ranked[0].asset;
    const shortlist = ranked.slice(0, 4);
    const candidates = await Promise.all(shortlist.map(async ({asset}) => ({
      hash: asset.hash, path: asset.path, image: await this.preview(asset, true),
    })));
    const hash = await this.ai.chooseSource(p, candidates);
    const result = shortlist.find(r => r.asset.hash === hash)?.asset || fail('源图不是产品单品图，请更换原图');
    // A browser may still need to upload the chosen original. Keep the visual decision
    // across a 428 replay without changing the optimistic product version.
    this.db.put(this.kind('photo-choice'), p.code, {version, hash});
    return result;
  }
  private hasFileParameters(p: Product) {
    return (
      !!p.modelFileAdopted ||
      (p.paramStatus === 'confirmed' &&
        Object.keys(p.params).length > 0 &&
        Object.values(p.parameterSources || {}).some((src) => fileSources.includes(src)))
    );
  }
  private parameterImages(p: Product) {
    const completeFile = this.hasFileParameters(p);
    // Strict file-first policy: when an authoritative confirmed parameter file already supplies params, dimensions and weight,
    // skip image-OCR fallback. Only fall back to filename-flagged dimension images if dimensions/weight are still missing.
    if (completeFile && p.dimensions && p.weight != null) return [];
    const isTable = (a: Asset) => {
      if (isExcludedReferencePath(a.path)) return false;
      if (completeFile) return !a.manualKind && /(?:尺寸|大小对比|外盒|包装)/i.test(basename(a.path));
      return effectiveKind(p, a) === 'parameters' || (!a.manualKind && isNamedParameterImage(a.path));
    };
    return p.assets.filter(a => !otherModelFolder(p,a) && !isExcludedReferencePath(a.path) && (isTable(a) || (!completeFile && a.source === 'catalog-generated' && a.group === '详情图')) && specAffinity(p, a) >= 0)
      .sort((a, b) => Number(isTable(b)) - Number(isTable(a)) ||
        specAffinity(p, b) - specAffinity(p, a) ||
        Number(isNamedParameterImage(b.path)) - Number(isNamedParameterImage(a.path)) ||
        a.path.localeCompare(b.path))
      .slice(0, 3);
  }
  private readingKey(p: Product, source: Asset, tables: Asset[]) {
    return digest(JSON.stringify([
      recognitionRulesVersion, p.name, p.role, p.category, p.optionName, source.hash,
      tables.map(a => [a.hash, a.path]), stableFields(p.params),
    ]));
  }
  private recognitionKey(p: Product, reading: string, published: Record<string,string>) {
    return digest(JSON.stringify([
      reading, stableFields(published), p.packing, p.edited.filter(k => k.startsWith('param/')),
      p.parameterSources, p.paramStatus === 'confirmed',
    ]));
  }
  private standaloneTable(p:Product) {
    if(!this.ai.parameterTable || p.role==='配件' || p.paramStatus==='confirmed' ||
       this.hasFileParameters(p) || p.edited.includes('params') || /[+＋]/.test(p.name))return;
    const model=p.name.match(/[a-z]+\d+(?:mini|pro|max)?/i)?.[0].toUpperCase();
    const candidates = this.parameterImages(p).filter(a=>a.source!=='catalog-generated' && !a.previewFailed);
    const modelMatches = model
      ? candidates.filter(a => basename(a.path).toUpperCase().match(/[A-Z]+\d+[A-Z]*/g)?.includes(model))
      : [];
    if(modelMatches.length===1)return modelMatches[0];
    const namedMatches = candidates.filter(a => isNamedParameterImage(a.path));
    if(namedMatches.length===1)return namedMatches[0];
  }
  private tableKey(p:Product,table:Asset) {
    return digest(JSON.stringify(['standalone-table',p.name,p.optionName,table.hash,table.path]));
  }
  private recognitionCached(
    p: Product,
    batch?: { publishedMap?: Map<string, Record<string, string>>; recognitionById?: Map<string, { key: string }> },
  ) {
    if (p.paramStatus !== 'ai') return false;
    const source = photoSources(p).find(({asset}) => asset.hash === p.photoSourceHash)?.asset;
    const saved = batch?.recognitionById
      ? batch.recognitionById.get(p.code)
      : this.db.get<{ key: string }>(this.kind('recognition'), p.code);
    if(!source && !p.photoSourceHash && saved && !photoSources(p).length) {
      const table=this.standaloneTable(p);
      return !!table && saved.key===this.tableKey(p,table);
    }
    const published = batch?.publishedMap
      ? (batch.publishedMap.get(p.code) ?? {})
      : this.bulk?.publishedParametersMap
        ? (this.bulk.publishedParametersMap().get(p.code) ?? {})
        : this.publishedParameters(p.code);
    return !!source && !!saved && saved.key === this.recognitionKey(p,
      this.readingKey(p, source, this.parameterImages(p)), published);
  }
  private async cachedAi<T>(kind: string, key: string, read: () => Promise<T>): Promise<T> {
    const storage = this.kind(kind);
    const saved = this.db.get<{result:T}>(storage,key);
    if (saved) return saved.result;
    return this.db.exclusive(storage + '/' + key, async () => {
      const previous = this.db.get<{result:T}>(storage,key);
      if (previous) return previous.result;
      const result = await read();
      this.db.put(storage,key,{result});
      return result;
    });
  }
  async recognize(id: string, committed?: () => void) {
    return this.db.exclusive(this.kind('recognize-product') + '/' + id, () => this.readProduct(id, committed));
  }
  private async readProduct(id: string, committed?: () => void) {
    const p = this.product(id), version = fingerprint(p);
    if ((paramStatus(p) === 'confirmed' && (p.modelFileAdopted || photoSources(p).length)) || this.recognitionCached(p)) {
      if (committed) this.db.transaction(committed);
      return this.detail(id);
    }
    const table=!photoSources(p).length && this.standaloneTable(p);
    if(table && this.ai.parameterTable){
      const key=this.tableKey(p,table);
      const fields=await this.cachedAi('table-reading',key,async()=>{
        this.requireOriginals([table.hash]);
        const raw=await this.ai.parameterTable!(p,{path:table.path,hash:table.hash,image:await this.raw(table)});
        const entries=Object.entries(raw).filter(([k,v])=>usableFact(k,v) && !shippingKey(k) &&
          !/重量|毛重|净重|weight|^(?:sku|编码|商品编码)$/i.test(k));
        if(!entries.length)return fail('未读到清晰的参数，请核对参数图');
        return Object.fromEntries(entries);
      });
      const values:Record<string,string>={};
      for(const [name,v] of Object.entries(fields)){
        const k=matchingFactKey(name,Object.keys(p.params));
        rememberFact(p,k,v,'参数图');
        if(!p.edited.includes('param/'+k) && !p.params[k])values[k]=v;
      }
      if(!Object.keys(values).length){if(committed)this.db.transaction(committed);return this.detail(id);}
      return this.db.transaction(()=>{
        this.checkVersion(this.product(id),version);
        p.proposedParams=values;
        p.proposedParameterSources=Object.fromEntries(Object.keys(values).map(k=>[k,'参数图' as const]));
        p.paramStatus='ai';
        this.db.put(this.kind('recognition'),id,{key});
        this.putProduct(p);
        committed?.();
        return this.detail(id);
      });
    }
    const source = await this.photo(p, version);
    const tables = this.parameterImages(p);
    const readingKey = this.readingKey(p, source, tables);
    const publishedFields = this.publishedParameters(id);
    const savedKey = this.recognitionKey(p, readingKey, publishedFields);
    // Full originals are only needed when a provider call is still outstanding.
    const reading = await this.cachedAi('parameter-reading', readingKey, async () => {
      this.requireOriginals([source.hash, ...tables.map(a => a.hash)]);
      const photo = await this.raw(source);
      const images = await Promise.all(tables.map(async a => ({ path: a.path, hash: a.hash, image: await this.raw(a) })));
      return this.ai.parameters(p, photo, images);
    });
    const keys = Object.keys(p.params);
    const align = (fields:Record<string,string>) => Object.fromEntries(Object.entries(fields).map(([raw,value]) => {
      const key = matchingFactKey(raw,keys);
      if (!keys.includes(key)) keys.push(key);
      return [key,value];
    }));
    const published = align(publishedFields);
    reading.product = align(reading.product);
    reading.tables = reading.tables.map(align);
    const params = { ...published, ...reading.product };
    const origins: NonNullable<Product['proposedParameterSources']> =
      Object.fromEntries(Object.keys(params).map(key => [key, Object.hasOwn(reading.product,key) ? '产品图' : '店铺已有链接']));
    for (const [key,value] of Object.entries(published))
      if (usableFact(key,value) && !shippingKey(key)) rememberFact(p,key,value,'店铺已有链接');
    // More specific tables are first. Apply them last so verified variant values win.
    for (const fields of [...reading.tables].reverse()) {
      Object.assign(params, fields);
      for (const key of Object.keys(fields)) origins[key] = '参数图';
    }
    for (const [key,value] of Object.entries(reading.product))
      if (usableFact(key,value) && !shippingKey(key)) rememberFact(p,key,value,'产品图');
    for (const fields of [...reading.tables].reverse())
      for (const [key,value] of Object.entries(fields))
        if (usableFact(key,value) && !shippingKey(key)) rememberFact(p,key,value,'参数图');
    for (const key of Object.keys(params)) {
      if (!usableFact(key,params[key]) || shippingKey(key)) { delete params[key]; delete origins[key]; continue; }
      const source = p.parameterSources?.[key];
      if (p.params[key] && ((source && fileSources.includes(source)) || p.edited.includes('param/'+key) || p.paramStatus === 'confirmed')) {
        params[key] = p.params[key];
        origins[key] = source || '历史记录';
      }
    }
    return this.db.transaction(() => {
      this.checkVersion(this.product(id), version);
      p.photoSourceHash = source.hash;
      p.proposedParams = params;
      p.proposedParameterSources = origins;
      if (!p.dimensions && !p.edited.includes('dimensions')) {
        const dimKey = Object.keys(params).find((k) => /^(?:外盒尺寸|包装尺寸|整机尺寸|尺寸|dimensions?)$/i.test(k));
        if (dimKey && /\d+(?:\.\d+)?\s*[×xX*]\s*\d+(?:\.\d+)?\s*[×xX*]\s*\d+(?:\.\d+)?/.test(params[dimKey])) {
          p.dimensions = params[dimKey].trim();
        }
      }
      p.paramStatus = 'ai';
      this.db.put(this.kind('recognition'), p.code, {key:savedKey});
      this.putProduct(p);
      committed?.();
      return this.detail(id);
    });
  }
  confirm(body: { items: Confirmation[] }) {
    if (
      !Array.isArray(body?.items) ||
      !body.items.length ||
      body.items.length > 100 ||
      body.items.some(
        (item) => !item || typeof item.id !== 'string' || !item.id || typeof item.version !== 'string',
      ) ||
      new Set(body.items.map((i) => i.id)).size !== body.items.length
    )
      fail('请选择需要核对的商品');
    return this.afterCatalogChange(this.db.transaction(() =>
      body.items.map((item) => {
        const p = this.product(item.id);
        this.checkVersion(p, item.version);
        if(item.codeOnly===true){
          if(!item.merchantCode?.trim()||item.points!==undefined||Object.keys(item.params||{}).length)
            return fail('仅补编码时请填写商品编码');
          this.change(p,{merchantCode:item.merchantCode});
          return this.detail(item.id);
        }
        if (!item.params || !Object.keys(item.params).length) fail('请填写要确认的参数');
        this.change(p, {
          params: item.params,
          ...(item.merchantCode !== undefined ? { merchantCode: item.merchantCode } : {}),
          ...(item.points !== undefined ? { points: item.points } : {}),
        });
        return this.detail(item.id);
      }),
    ));
  }
  async addImage(id: string, b: { version: string; group: string; data: string; name?: string }) {
    const p = this.product(id);
    this.checkVersion(p, b.version);
    let group = b.group;
    if (!['产品图', '白底图', '详情图', '主图候选', 'SKU 规格图'].includes(group)) return fail('请选择图片用途');
    if (
      typeof b.data !== 'string' ||
      !b.data.length ||
      b.data.length > 8 * 1024 * 1024 ||
      !/^[a-z0-9+/]+=*$/i.test(b.data)
    )
      return fail('请选择 6 MB 以内的图片');
    const original = Buffer.from(b.data, 'base64');
    let image: Buffer;
    try {
      const input = sharp(original, { limitInputPixels: 36e6 });
      const metadata = await input.metadata();
      if (!['jpeg', 'png', 'webp'].includes(metadata.format ?? ''))
        return fail('请选择 JPG、PNG 或 WebP 图片');
      image = await input
        .rotate()
        .resize(1800, 1800, { fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 89 })
        .toBuffer();
    } catch {
      return fail('图片未能读取，请选择 JPG、PNG 或 WebP 图片');
    }
    const hash = digest(image);
    const automatic = group === '产品图';
    const inspect = () => this.cachedAi('uploaded-white-inspection', photoRulesVersion + '/' + hash, async () => {
      try {
        await this.ai.checkWhite(image);
        return {ok:true};
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        return {ok:false, reason:error.message};
      }
    });
    if (automatic) {
      const white = await likelyWhiteBackground(image) && (await inspect().catch(error => {
        if (error instanceof ConflictException) throw error;
        return {ok:false};
      })).ok;
      group = white ? '白底图' : '主图候选';
    } else if (group === '白底图') {
      const result = await inspect();
      if (!result.ok) return fail(result.reason || '请选择合适的白底图');
    }
    const thumb = await thumbnail(image);
    const result = this.db.transaction(() => {
      this.checkVersion(this.product(id), b.version);
      const name = typeof b.name === 'string' ? basename(b.name.replaceAll('\\', '/')).slice(0, 160) : '';
      const table = group === '详情图' && /参数|规格|spec(?:ification)?|parameter/i.test(name);
      const path = group === '详情图' && name ? hash + '/' + name : hash + '.jpg';
      const asset: Asset = {source: 'catalog-generated', path, hash, group: group as Asset['group'], thumbnail: thumb};
      this.db.put(this.kind('image'), hash, image.toString('base64'));
      if (group === '白底图') replaceWhite(p, {...asset, manualKind:'single', whiteMethod:'upload', whiteVerified:true});
      else if (group === 'SKU 规格图') {
        asset.manualKind = 'single';
        p.assets = [asset, ...p.assets.filter(a => !(a.hash === hash && a.group === group))];
      } else {
        asset.manualKind = group === '详情图' ? (table ? 'parameters' : 'selling') : 'single';
        if (!p.assets.some(a => a.hash === hash && a.group === group)) p.assets.push(asset);
      }
      if (automatic && p.photoSourceHash !== hash) {
        p.photoSourceHash = hash;
        p.edited = [...new Set([...p.edited, 'photoSourceHash'])];
        if (p.paramStatus === 'ai') {
          p.paramStatus = 'pending';
          delete p.proposedParams;
          delete p.proposedParameterSources;
        }
      }
      this.putProduct(p);
      return this.detail(id);
    });
    if (!automatic) {
      const uploadNote = group === 'SKU 规格图'
        ? '已添加 SKU 规格图，上架时将直接作为本款规格图。'
        : group === '主图候选'
          ? '已添加成品主图，上架时可直接选作封面。'
          : undefined;
      return {...result, uploadNote};
    }
    if (group === '白底图') return {...result, uploadNote:'这张已经是白底图，直接用了'};
    try {
      const updated = await this.white(id, undefined, {regenerate:true, version:result.version});
      return {...updated, uploadNote:'这张是带背景的原图，已抠好白底'};
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      return {...this.detail(id), uploadNote:'已添加产品原图，白底没抠好，可以用这张原图再试'};
    }
  }
  removeImage(id: string, b: {version: string; hash: string; group: string}) {
    return this.db.transaction(() => {
      const p = this.product(id);
      this.checkVersion(p,b.version);
      const asset = p.assets.find(a=>a.hash===b.hash && a.group===b.group && a.source==='catalog-generated');
      if (!asset) return fail('只能移除从商品库补传的图片');
      p.assets = p.assets.filter(a=>a!==asset);
      if (asset.whiteMethod==='upload') p.whiteHistory = [asset,...(p.whiteHistory ?? []).filter(a=>a.hash!==asset.hash)];
      if (p.photoSourceHash===asset.hash) delete p.photoSourceHash;
      this.putProduct(p);
      return this.detail(id);
    });
  }
  restoreWhite(id: string, b: {version: string; hash: string}) {
    return this.db.transaction(() => {
      const p = this.product(id);
      this.checkVersion(p, b.version);
      const previous = p.whiteHistory?.find(a => a.hash === b.hash && validWhite(p,a)) || fail('请选择此商品的历史白底图');
      replaceWhite(p, previous);
      this.putProduct(p);
      return this.detail(id);
    });
  }
  private async cardWhite(p:Product){
    const cards=p.assets.filter(a=>variantCard(p,a));
    if(cards.length!==1 || !this.ai.chooseCardSubject || p.edited.includes('photoSourceHash'))return;
    const card=cards[0];
    this.requireOriginals([card.hash]);
    const original=await this.raw(card);
    const alternatives=p.assets.filter(a=>a.hash!==card.hash && a.kind==='selling' && !a.manualKind &&
      a.classification==='planner' && !a.previewFailed && !a.whiteMethod && !otherModelFolder(p,a) &&
      specAffinity(p,a)>=0 && a.subject===card.subject && (a.confidence??0)>=90 &&
      (a.source!=='browser'||this.hasOriginal(a.hash))).slice(0,24);
    let attempts=0;
    for(const source of [card,...alternatives]){
      const raw=source===card?original:await this.raw(source);
      const crops=await cardSubjects(raw,source!==card);
      if(!crops.length || (source!==card && crops.length!==2))continue;
      const key=digest(JSON.stringify(['card-v1',p.code,p.name,p.optionName,card.hash,source.hash]));
      const result=await this.cachedAi('cutout-card',key,async()=>{
        const index=await this.ai.chooseCardSubject!(p,original,raw,crops);
        return {index};
      });
      if(result.index!==null && crops[result.index])return {source,data:crops[result.index],variantHash:card.hash};
      if(++attempts>=2)break;
    }
    return fail('规格图中的商品被遮挡或款式无法核实，请补一张完整的单品图');
  }
  async white(id: string, committed?: () => void, b?: {version?: string; regenerate?: boolean}) {
    const p = this.product(id);
    if (b?.regenerate !== undefined && typeof b.regenerate !== 'boolean') fail('请确认是否重新抠白底');
    if (b?.regenerate || b?.version !== undefined) this.checkVersion(p, b?.version ?? '');
    if (!b?.regenerate && p.assets.some((a) => a.group === '白底图')) {
      committed?.();
      return this.detail(id);
    }
    const version = fingerprint(p);
    const isolated=photoSources(p).length?undefined:await this.cardWhite(p);
    const source=isolated?.source ?? await this.photo(p,version);
    const data=isolated?.data ?? Buffer.from(await this.cachedAi('cutout-result', photoRulesVersion + '/' + source.hash, async () =>
      (await this.ai.whiteBackground(await this.raw(source))).toString('base64')), 'base64');
    const hash = digest(data),
      thumb = await thumbnail(data);
    return this.afterCatalogChange(this.db.transaction(() => {
      this.checkVersion(this.product(id), version);
      this.db.put(this.kind('image'), hash, data.toString('base64'));
      if(!isolated)p.photoSourceHash = source.hash;
      replaceWhite(p, {
        source: 'catalog-generated', whiteMethod: 'cutout', cutoutSource: {path: source.path, hash: source.hash,
          ...(isolated ? {cardFor:p.code,variantHash:isolated.variantHash}: {})},
        path: hash + '.jpg',
        hash,
        thumbnail: thumb,
        group: '白底图',
      });
      this.putProduct(p);
      committed?.();
      return this.detail(id);
    }));
  }
}
