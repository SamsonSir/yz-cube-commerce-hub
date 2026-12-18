import { folderModels, modelStem } from './cockpit-catalog-parameters';
import { posix } from 'node:path';
import type { Asset, PhotoKind, Product } from './cockpit-commerce-types';

// Both directory importers store a small, aspect-preserving WebP. Read its canvas
// dimensions without opening originals or decoding thousands of thumbnails on a list request.
function thumbnailAspect(asset: Asset) {
  const prefix = 'data:image/webp;base64,';
  if (!asset.thumbnail?.startsWith(prefix)) return undefined;
  const b = Buffer.from(asset.thumbnail.slice(prefix.length, prefix.length + 48), 'base64');
  if (b.length < 30 || b.toString('ascii', 8, 12) !== 'WEBP') return undefined;
  switch (b.toString('ascii', 12, 16)) {
    case 'VP8X': return (b.readUIntLE(24, 3) + 1) / (b.readUIntLE(27, 3) + 1);
    case 'VP8 ': return (b.readUInt16LE(26) & 0x3fff) / (b.readUInt16LE(28) & 0x3fff);
    case 'VP8L': {
      const bits = b.readUInt32LE(21);
      return ((bits & 0x3fff) + 1) / (((bits >>> 14) & 0x3fff) + 1);
    }
    default: return undefined;
  }
}

const specToken = /(?<![a-z0-9])mp\s*\d+(?:\.\d+)?(?![a-z0-9])|wi[ -]?fi|(?<!\d)4g(?![a-z])|1080p?|720p?|[248]k(?![a-z0-9])|\d+(?:\.\d+)?\s*(?:mp|gb|tb)|(?<!\d)(?:8|16|32|64|128|256|512)\s*g(?![a-z])/gi;
function normalizeSpec(value: string) {
  return value.toUpperCase().replace(/[ -]/g,'').replace(/^MP(\d+(?:\.\d+)?)$/, '$1MP')
    .replace(/^(1080|720)$/, '$1P').replace(/^(8|16|32|64|128|256|512)G$/, '$1GB');
}
function tokens(value: string) {
  return Array.from(value.matchAll(specToken), match => normalizeSpec(match[0]));
}
const dimension = (v: string) => /^(WIFI|4G)$/.test(v) ? 'network' : /[GT]B$/.test(v) ? 'memory' : 'resolution';
const localPath = (p: Product, a: Asset) => a.path.startsWith(p.family + '/') ? a.path.slice(p.family.length + 1) : a.path;
// Only distinct SKU pictures can establish siblings. Capacity bundles alone never create a model.
export function pictureVariants(assets:Asset[]) {
  const groups = new Map<string,Set<string>>();
  for(const a of assets){
    if(a.previewFailed || a.group==='视频' || !skuDirectory(a.path)) continue;
    const stem=posix.parse(a.path).name;
    if(/对比|详情|促销|参数|海报|合集|包装|示意|[+＋]/.test(stem))continue;
    const labels=tokens(stem).filter(t=>dimension(t)==='network'||t.endsWith('MP'));
    if(labels.length!==1)continue;
    const label=labels[0];
    if(!groups.has(label))groups.set(label,new Set());
    groups.get(label)!.add(a.hash);
  }
  const axes=['network','resolution'].filter(axis=>[...groups.keys()].filter(k=>dimension(k)===axis).length>=2);
  if(axes.length!==1 || groups.size>6)return [];
  for(const k of groups.keys())if(dimension(k)!==axes[0])groups.delete(k);
  const hashes=[...groups.values()].flatMap(v=>[...v]);
  if(new Set(hashes).size!==hashes.length)return [];
  return [...groups.keys()].sort((a,b)=>a==='WIFI'?-1:b==='WIFI'?1:parseFloat(a)-parseFloat(b)).map(k=>k==='WIFI'?'WiFi':k);
}
export function specAffinity(product: Product, asset: Asset) {
  const option = tokens(product.scanVariant ?? product.optionName ?? '');
  const own = option.length ? option : tokens(product.name);
  const sourcePath = asset.cutoutSource?.path ?? (asset.source === 'catalog-generated' ? '' : asset.path);
  const relative = localPath(product,{...asset,path:sourcePath});
  const file = tokens(relative);
  if(product.scanVariant && file.some(t=>dimension(t)===dimension(own[0]) && !own.includes(t)))return -1;
  const models = folderModels(posix.basename(product.family));
  const stem = modelStem(relative);
  if (product.supplierModel && models.some(m=>m.model!==product.supplierModel &&
    (stem===m.model || (m.label && stem===m.label+'款')))) return -1;
  const observed = tokens((asset.specs ?? []).join(' '));
  let score = 0;
  for (const token of own) {
    const visual = observed.filter(v => dimension(v) === dimension(token));
    const comparable = visual.length ? visual : file.filter(v => dimension(v) === dimension(token));
    if (comparable.length && !comparable.includes(token)) return -1;
    if (comparable.includes(token)) score = 1;
  }
  return score;
}
export function isExcludedReferencePath(path: string) {
  return /(?:^|\/)(?:旧主图|偷图|[^/]+-参考)(?:\/|$)/i.test(path);
}
export function isNamedParameterImage(path: string) {
  if (isExcludedReferencePath(path)) return false;
  return /(?:参数|尺寸|规格表|详情与配置|电源大小|大小对比|产品内容|总描述|specifications?|datasheet|dimensions?)/i.test(path);
}
function withoutFactoryParts(product: Product, asset: Asset) {
  const relative = localPath(product, asset);
  const cameraKit = /行车记录仪|后视镜|流媒体|dash.?cam/i.test([product.name,product.category,product.family].join(' '));
  const factoryParts = cameraKit ? /[+＋](?:自带|原配)?(?:后拉摄像头|后摄像头|后摄)/g : /[+＋](?:连体太阳能板|自带底座)/g;
  return relative.replace(factoryParts,'');
}
const capacity = /(?<![a-z0-9])(?:8|16|32|64|128|256|512)(?:gb?)?(?![a-z0-9])/i;
const bundleOrAccessory = /[+＋]|套装|组合|两件|双只|加线|带卡|带线|赠|送|配件|ups|延长线/i;
export function ruleKind(product: Product, asset: Asset): PhotoKind {
  const path = withoutFactoryParts(product, asset);
  if (/大促|双11|双十一|促销|分享|截图|screenshot|promo/i.test(path)) return 'unrelated';
  if (isNamedParameterImage(path)) return 'parameters';
  if (/[+＋]|套装|组合|两件|双只|加线|带卡|带线|\d+\s*(?:pcs?|pic)s?(?=[^a-z]|$)/i.test(path)) return 'bundle';
  if (asset.group === '详情图' || /详情|卖点|场景|拼图|接口|功能|对比|海报|长图|collage|poster/i.test(path) ||
    (thumbnailAspect(asset) ?? 1) < 0.5) return 'selling';
  if (asset.group === '未使用') return 'unrelated';
  return 'single';
}
const uses: Record<PhotoKind,Asset['group']> = {single:'主图候选',bundle:'SKU 规格图',selling:'详情图',parameters:'详情图',unrelated:'未使用'};
function subjectType(text: string) {
  // Describe the primary unit before any attached factory components.
  text = text.split(/自带|附带|配有|带有/,1)[0];
  if (/延长线|电源线|数据线|连接线|type[- ]?c|cable/i.test(text)) return 'cable';
  if (/内存卡|存储卡|memory card|micro\s*sd/i.test(text)) return 'card';
  if (/备用电源|不间断电源|UPS/i.test(text)) return 'ups';
  if (/sim\s*卡/i.test(text)) return 'sim';
  if (/支架|bracket/i.test(text)) return 'bracket';
  if (/摄像|相机|监控|行车记录仪|后视镜|流媒体|dash\s*cam|camera|太空人|灯泡/i.test(text)) return 'camera';
}
export function effectiveKind(p: Product, a: Asset): PhotoKind {
  if (a.previewFailed) return 'unrelated';
  if (a.manualKind) return a.manualKind;
  if (p.role === '主商品' && a.kind === 'bundle' && !otherModelFolder(p, a) &&
      /太阳能|行车记录仪|后视镜|流媒体|dash.?cam/i.test([p.name, p.category, p.family].join(' '))) {
    const path = withoutFactoryParts(p, a);
    if (!isExcludedReferencePath(path) && !bundleOrAccessory.test(path) &&
        !/包装|详情|参数|尺寸|对比|海报|内存卡/.test(path) && !capacity.test(path) &&
        specAffinity(p, a) >= (p.scanVariant ? 1 : 0)) return 'single';
  }
  if (a.kind === 'single' && /内存卡/.test(p.name + p.category) && /\d+GB/i.test(p.optionName ?? '') && !specAffinity(p,a)) return 'unrelated';
  const subject = subjectType(a.subject ?? '');
  const expected = subjectType([p.category,p.name].join(' '));
  if (a.kind === 'single' && subject && expected && subject !== expected) return 'unrelated';
  return a.kind ?? ruleKind(p,a);
}
function matchingAccessorySubject(product: Product, asset: Asset) {
  const expected = subjectType([product.name,product.category,product.family].join(' '));
  return !!expected && expected === subjectType(asset.subject ?? '');
}
export function confidentSingle(product: Product, asset: Asset) {
  if (asset.manualKind === 'single' || (product.edited.includes('photoSourceHash') && product.photoSourceHash === asset.hash))
    return true;
  if (asset.classification !== 'planner' || (asset.confidence ?? 0) < 85) return false;
  return product.role !== '配件' || matchingAccessorySubject(product, asset);
}
export function canInspectDirectoryWhite(product: Product, asset: Asset) {
  if (effectiveKind(product, asset) !== 'single' || specAffinity(product, asset) < 0) return false;
  return asset.manualKind === 'single' || product.role !== '配件' || matchingAccessorySubject(product, asset);
}
const skuDirectory = (path: string) => /(?:^|\/)(?:sku|规格图)(?:[ _-]*图)?(?:\/|$)/i.test(posix.dirname(path));
// A less certain camera shot from the SKU directory, or one with corroborating
// visible and file labels, must pass a separate visual comparison before automatic use.
export function variantCard(p:Product,a:Asset){
  if(p.role!=='主商品'||a.group==='视频'||a.previewFailed||a.manualKind||a.whiteMethod||
     a.classification!=='planner'||a.kind!=='selling'||(a.confidence??0)<90||
     !skuDirectory(localPath(p,a))||specAffinity(p,a)<0||otherModelFolder(p,a))return false;
  const model=folderModels(posix.basename(p.family)).find(m=>m.model===p.supplierModel);
  const stem=modelStem(a.path);
  const labels=[p.optionName,p.merchantCode,p.supplierModel,model?.label && model.label+'款'];
  return labels.some(v=>v && v.replace(/[- ]/g,'').toUpperCase()===stem);
}
export function needsSourceReview(product: Product, asset: Asset) {
  if (product.role !== '主商品' || asset.classification !== 'planner' || asset.kind !== 'single' ||
      specAffinity(product, asset) < 0) return false;
  if (skuDirectory(localPath(product, asset))) return true;
  if (!asset.specs?.length) return false;
  const variant = tokens(product.optionName || product.name);
  const filename = tokens(localPath(product, asset));
  return tokens(asset.specs.join(' ')).some(label => variant.includes(label) && filename.includes(label));
}
export function mapUse(p: Product, a: Asset) {
  if (a.group === '视频') return;
  a.whiteCandidate ||= a.group === '白底图' || /(?:^|\/)白底(?:图)?(?:\/|[_ .-])/.test(localPath(p,a));
  const kind = effectiveKind(p,a);
  a.group = kind === 'single' && (a.whiteVerified || a.whiteMethod) ? '白底图' : uses[kind];
}
export function otherModelFolder(product:Product,asset:Asset) {
  const relative=localPath(product,asset);
  // Keep reference materials and different projector versions out of this model's recognition.
  const base = product.name.match(/[A-Z]{1,6}\d{2,6}(?:mini|pro|max)?/i)?.[0]?.toUpperCase();
  return !!base && relative.split('/').slice(0,-1).some(folder=>{
    const tag=folder.match(/^([a-z]{1,6}\d{2,6}(?:mini|pro|max)?)(?:-参考)?$/i)?.[1]?.toUpperCase();
    return tag && tag!==base && (tag.startsWith(base) || folder.endsWith('-参考'));
  });
}
export function fallbackCoverSource(product: Product, asset: Asset): boolean {
  if (product.role !== '主商品' || asset.previewFailed || asset.group === '视频' || asset.manualKind ||
      asset.whiteMethod === 'cutout' || variantCard(product, asset) || otherModelFolder(product, asset) || effectiveKind(product, asset) !== 'selling' ||
      (asset.classification === 'planner' && (asset.confidence ?? 0) < 85)) return false;
  const path = localPath(product, asset);
  const main = posix.basename(path).includes('主图');
  const affinity = specAffinity(product, asset);
  return affinity >= 0 && (!product.scanVariant || affinity > 0 || main) &&
    (main || skuDirectory(path)) && !isExcludedReferencePath(path) && !bundleOrAccessory.test(path) &&
    !isNamedParameterImage(path) && !/详情|包装|对比|海报|长图|合集|促销|大促|内存卡/.test(path) &&
    (!capacity.test(path) || /内存卡/.test(product.name + product.category));
}
export function photoSources(product: Product) {
  const seen = new Set<string>();
  const variant = tokens(product.optionName ?? product.name);
  const identifiers = [product.optionName,product.merchantCode,product.code].filter(Boolean)
    .map(v => v!.toLowerCase().replace(/[ ._-]/g,''));
  const assets = [...product.assets, ...(product.whiteHistory ?? [])];
  const rank = (fallback: boolean) => assets.flatMap(asset => {
    if (otherModelFolder(product,asset) || asset.group === '视频' || seen.has(asset.hash) || asset.whiteMethod === 'cutout' ||
      (fallback ? !fallbackCoverSource(product, asset) : effectiveKind(product,asset) !== 'single')) return [];
    const affinity = specAffinity(product,asset);
    if (affinity < 0) return [];
    const path = localPath(product,asset);
    const stem = posix.parse(path).name;
    const exact = identifiers.includes(stem.toLowerCase().replace(/[ ._-]/g,'')) ||
      (affinity > 0 && variant.includes(normalizeSpec(stem)));
    const sku = skuDirectory(path);
    // Overlay artwork is removable. A visually clean, compatible shot still comes first.
    if(!fallback && product.scanVariant && affinity===0 && !asset.manualKind) return [];
    const clean = asset.hasOverlay === false ? 300 : 0;
    let score = clean + (sku ? 120 : 0) + (exact ? 80 : affinity > 0 ? 35 : 0);
    if (asset.whiteCandidate || asset.group === '白底图' || /主图/.test(path)) score += 20;
    const aspect = thumbnailAspect(asset);
    if (aspect !== undefined && aspect >= 0.75 && aspect <= 1.34) score += 8;
    if (!exact && /^\d{1,3}$/.test(stem)) score -= 25;
    if (/[-_]\d+$/.test(stem) && asset.hasOverlay !== false) score -= 15;
    if (/供应商|水印|对比|场景|模特|长图|海报|广告|banner|poster|collage/i.test(path)) score -= 35;
    seen.add(asset.hash);
    return [{ asset, score, exact }];
  });
  const strict = rank(false);
  return (strict.length ? strict : rank(true)).sort((a,b) => b.score - a.score || (b.asset.confidence ?? 0) - (a.asset.confidence ?? 0) || a.asset.path.localeCompare(b.asset.path,'zh-CN'));
}
// A first-tier thumbnail is shared by every row under that option. Only use a bundle
// when the complete set of explicit component names identifies exactly this package.
export function packagePhoto(main: Product, parts: Product[]) {
  if (!parts.length) return;
  const compact = (v: string) => v.toLowerCase().replace(/[\s_-]/g,'');
  const aliases = (p: Product) => [p.name,p.optionName,p.code,p.merchantCode].filter(Boolean).map(v => compact(v!));
  // Keep the alias used in supplier folder names.
  const host = [...aliases(main),'主机'];
  const hostLabels = tokens(main.optionName || main.name).map(compact);
  const ranked = main.assets.flatMap(asset => {
    const affinity = specAffinity(main,asset);
    if (effectiveKind(main,asset) !== 'bundle' || affinity < 0) return [];
    const basename = posix.parse(asset.path).name;
    const score = (words: string[]) => {
      if (words.length !== parts.length + 1) return 0;
      const [head, ...rest] = words.map(compact);
      if (!head) return 0;
      const knownHost = host.includes(head) || hostLabels.includes(head) || host.some(h => h.includes(head));
      if (!knownHost) return 0;
      for (const part of parts) {
        const index = rest.findIndex(v => aliases(part).includes(v) ||
          (v === 'ups' && subjectType([part.name,part.category].join(' ')) === 'ups'));
        if (index < 0) return 0;
        rest.splice(index,1);
      }
      return (affinity ? 4 : 0) + (host.includes(head) || hostLabels.includes(head) ? 2 : 1);
    };
    const rank = Math.max(score(basename.split(/[+＋]/)), score((asset.subject ?? '').split(/[+＋、,，]/)));
    return rank ? [{asset, rank}] : [];
  }).sort((a,b) => b.rank - a.rank);
  return ranked.length && ranked[0].rank !== ranked[1]?.rank ? ranked[0].asset : undefined;
}

export function selectedPhoto(p: Product, ranked = photoSources(p)) {
  ranked = ranked.filter(s => s.asset.classification !== 'pending' || s.asset.manualKind === 'single');
  const saved = ranked.find(s => s.asset.hash === p.photoSourceHash);
  if (saved && (saved.exact || saved.asset.classification === 'planner' ||
      p.edited.includes('photoSourceHash') || saved.asset.whiteMethod)) return saved.asset;
  const first = ranked[0];
  return first?.exact && (!ranked[1] || first.score > ranked[1].score) ? first.asset : null;
}
export function catalogThumbnail(p: Product) {
  const white = p.assets.find(a => a.group === '白底图');
  if (white) return white;
  const ranked = photoSources(p);
  const first = ranked[0]?.asset;
  return selectedPhoto(p, ranked) ?? (first && fallbackCoverSource(p, first) ? first : null);
}

export function replaceWhite(product: Product, next: Asset) {
  const whites = product.assets.filter(a => a.group === '白底图');
  const history = new Map<string, Asset>();
  for (const a of [...whites, ...(product.whiteHistory ?? [])])
    if (a.hash !== next.hash && !history.has(a.hash)) history.set(a.hash, a);
  product.whiteHistory = [...history.values()];
  const materials = product.assets.filter(a => a.group !== '白底图');
  for (const asset of whites) {
    if (!asset.whiteMethod && asset.hash !== next.hash && !materials.some(a => a.hash === asset.hash))
      materials.push({...asset,group:'主图候选'});
  }
  product.assets = [next,...materials.filter(a => a.hash !== next.hash || !!next.whiteMethod)];
  if (whites[0]?.hash !== next.hash) product.whiteChangedAt = Date.now();
}

// A path label in an older catalog records an operator's folder name, not an inspection.
export function validWhite(product: Product, asset: Asset) {
  if (asset.whiteInvalid) return false;
  if (!asset.whiteVerified && !asset.whiteMethod && asset.source !== 'phase-generated') return false;
  if (specAffinity(product,asset) < 0) return false;
  if (!asset.cutoutSource) return true;
  const source = product.assets.find(a => !a.whiteMethod && a.hash === asset.cutoutSource!.hash);
  const {cardFor,variantHash}=asset.cutoutSource;
  if(cardFor){
    const card=product.assets.find(a=>a.hash===variantHash && !a.whiteMethod);
    return cardFor===product.code && !!card && variantCard(product,card) && !!source &&
      source.kind==='selling' && !source.manualKind && !source.previewFailed && specAffinity(product,source)>=0;
  }
  return !source || (specAffinity(product,source) >= 0 &&
    (effectiveKind(product,source) === 'single' || fallbackCoverSource(product, source)));
}
export function normalizeWhites(product: Product) {
  function unchecked(asset: Asset) {
    return asset.group === '白底图' && !asset.whiteVerified && !asset.whiteMethod &&
      asset.source !== 'phase-generated';
  }
  const retired = (product.whiteHistory ?? []).filter(unchecked);
  if (retired.length) {
    product.whiteHistory = product.whiteHistory!.filter(a => !unchecked(a));
    for (const asset of retired) if (!product.assets.some(a => a.hash === asset.hash)) product.assets.push(asset);
  }
  for (const asset of product.assets) {
    if (unchecked(asset)) mapUse(product,asset);
    if (asset.group !== '白底图' || !asset.cutoutSource) continue;
    if (!validWhite(product,asset)) {
      asset.group = '未使用';
      asset.kind = 'unrelated';
    }
  }
  const whites = product.assets.filter(a => a.group === '白底图');
  if (whites.length > 1) replaceWhite(product,whites.find(a => a.whiteMethod) ?? whites[0]);
  return product;
}

export function detectMixedSkuModels(paths: string[]): string | null {
  const skuFiles = paths.filter((p) => /(?:^|\/)sku(?:图)?\//i.test(p) && !/\.(?:psd|pdf|xlsx?|docx?|txt|mp4|mov)$/i.test(p));
  if (!skuFiles.length) return null;
  const stems = skuFiles.map((p) => posix.parse(p).name.trim());
  const modelCodes = [
    ...new Set(
      stems
        .map((s) => s.match(/^([A-Za-z]{1,4}\d{1,4})$/)?.[1]?.toUpperCase())
        .filter((v): v is string => !!v && !/^(?:2K|4K|8K|3D|4G|5G)$/i.test(v)),
    ),
  ];
  const baseSpecs = new Set(stems.map((s) => s.match(/^(720|1080|2k|4k)$/i)?.[1]?.toLowerCase()).filter(Boolean));
  const suffixedSpecs = new Set(stems.map((s) => s.match(/^(720|1080|2k|4k)[-_]\d+$/i)?.[1]?.toLowerCase()).filter(Boolean));
  const overlapSpecs = [...baseSpecs].filter((s) => suffixedSpecs.has(s));
  if (modelCodes.length >= 2)
    return `SKU 目录疑似混放多款外观图片（${modelCodes.join('、')}），请核对拆款与对应白底图`;
  if (overlapSpecs.length >= 2)
    return 'SKU 目录存在多套同分辨率外观图，请核对是否包含多个款式及各自白底图';
  return null;
}
