import { inferBusinessLine, missingVisualAction, hasVisualReady, readyCoverAssets } from './cockpit-catalog';
import { removeTitlePrefix, titleRules, unmetTitle, withTitlePrefix, type TitleRules } from './cockpit-phase-title';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { BadGatewayException } from '@nestjs/common';
import { browserThumbnail } from './cockpit-browser-preview';
import { imageMime } from './listing-engine';
import { digest, fail } from './cockpit-catalog';
import type { Asset, Product } from './cockpit-commerce-types';
import type { Platform } from './cockpit-publish-platform';
import type { HeroStyles } from './cockpit-hero-styles';
import { heroShape, renderHero, subjectPixels } from './cockpit-template';
import { coverStyle, resolveHeroStyle, sameStyle, validateLayout, type HeroLayout, type HeroStyle, type StoredShopStyle } from './cockpit-hero-style';
import { fallbackHeroCopy, heroCategory, heroCopyFacts, preferredHeroCopy, validateStrategy, type HeroCopy, type HeroStrategy } from './cockpit-hero-copy';
import {
  categoryTerms,
  detailPlan,
  requiredDetailPurpose,
  confirmedDetailFacts,
  renderDetailFacts,
  type DetailTheme,
  useCases,
  type CommerceAi,
  type Copy,
  type OutlineRow,
  type TitleChoice,
} from './cockpit-phase-ai';
import {
  categoryAttributes,
  preferredCategoryCandidates,
  resolveCategory,
  simulatedCategories,
  platformAttributes,
  platformLeaves,
  type RequiredAttribute,
  type Candidate,
  type Leaf,
} from './cockpit-phase-categories';
import { categoryVisualDna, humanizeSpecKey, localizeSpecValue } from './cockpit-detail-director';
export { styles, defaultStyle, validateStyle, type ShopStyle } from './cockpit-template';

export type SharedHeroMeta = { productCode: string; whiteHash: string; styleKey: string };
export type SharedDetailMeta = SharedHeroMeta & { rowKey: string; purpose: string; region: string; warning: string };
export type SharedDetail = SharedDetailMeta & { image: string };
export type ContentContext = {
  region?: string;
  hosts: Product[];
  hasAccessories?: boolean;
  titlePrefix?: string;
  requiredThemes?: (string | DetailTheme)[];
  style: StoredShopStyle;
  heroStyle?: HeroStyle;
  heroBrand?: string;
  heroLogo?: HeroStyles['logoImage'];
  heroCopy?: (product: Product, preferred: HeroCopy | undefined, strategy: HeroStrategy) => Promise<HeroCopy>;
  heroRender?: HeroStyles['renderCover'];
  learned: Record<string, number>;
  image: (id: string) => Promise<Buffer>;
  raw: (asset: Asset) => Promise<Buffer>;
  requireOriginals?: (keys: string[]) => void;
  saveImage: (bytes: Buffer) => Promise<string>;
  sharedMedia?: {
    hasSharedHeroBg: (key: string) => boolean;
    getSharedHeroBg: (key: string) => Buffer | undefined;
    saveSharedHeroBg: (key: string, bytes: Buffer, meta: SharedHeroMeta) => Promise<void>;
    getSharedDetail: (key: string) => SharedDetail | undefined;
    saveSharedDetail: (key: string, bytes: Buffer, meta: SharedDetailMeta, primary: boolean) => Promise<string>;
    listSharedDetails: (productCode: string, whiteHash: string, region: string) => SharedDetail[];
  };
  ai: CommerceAi;
  cachedAi?: <T>(key: string, run: () => Promise<T>) => Promise<T>;
  live?: boolean;
  plannerReady?: boolean;
  cachedAttributes?: (id: number) => RequiredAttribute[] | undefined;
  rememberAttributes?: (id: number, attrs: RequiredAttribute[]) => void;
  platform?: Pick<Platform, 'get'>;
};
type Cover = {
  reused?: boolean;
  image: string;
  method: 'layout' | 'ai' | 'ready' | 'detail';
  style: StoredShopStyle;
  strategy?: HeroStrategy;
  shape: 'horizontal' | 'vertical';
  point: string;
  tags: string[];
  white: string;
  hostWhites?: string[];
  product: string;
  date: string;
};
type Detail = {
  id: string;
  image: string;
  purpose: string;
  enabled: boolean;
  warning: string;
  libraryImage?: string;
  previous?: { image: string; warning: string };
};
export type LinkContent = {
  heroLayout?: HeroLayout;
  heroStrategy?: HeroStrategy;
  manualCoverCopy?: boolean;
  copy: Copy;
  point: string;
  tags: string[];
  covers: Cover[];
  versions: (Cover & { version: number })[];
  selectedVersion: number | null;
  details: Detail[];
  seenLibraryImages?: string[];
  dismissedLibraryImages?: string[];
  outline: OutlineRow[];
  outlineEvidence?: string;
  replacement: {
    detailId: string;
    row?: OutlineRow;
    evidence?: string;
    scene: string;
    basis: string;
    missing: string;
    candidates: { image: string; warning: string }[];
  } | null;
  title: string;
  words: string[];
  choices: TitleChoice[];
  titlePrefix?: string;
  titleRequest?: string;
  round: number;
  leaves: Leaf[];
  candidates: Candidate[];
  categoryId?: number;
  attributeTrees?: Record<number, RequiredAttribute[]>;
  categoryError?: string;
  coverError?: string;
  description?: string;
  aiDescription?: string;
  values: Record<string, string>;
};
export const emptyContent = (): LinkContent => ({
  copy: { heads: [], tags: [] },
  point: '',
  tags: [],
  covers: [],
  versions: [],
  selectedVersion: null,
  details: [],
  outline: [],
  replacement: null,
  title: '',
  words: [],
  choices: [],
  round: 0,
  leaves: [],
  candidates: [],
  values: {},
});
function string(value: unknown, label: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || Array.from(value.trim()).length > max)
    return fail(label + '无效');
  return value.trim();
}
function strings(value: unknown, label: string, limit: number, width: number) {
  if (!Array.isArray(value) || value.length > limit) return fail(label + '数量有误');
  return value.map((item) => string(item, label, width));
}
const unique = (keys: string[], label: string) => {
  if (new Set(keys).size !== keys.length) fail(label + '有重复项');
};
const hostOf = (ctx: ContentContext) => ctx.hosts[0] || fail('先选主商品');
const whiteOf = (product: Product) => product.assets.find((a) => a.group === '白底图');
async function whiteImage(ctx: ContentContext) {
  const asset = whiteOf(hostOf(ctx)) || fail('先在商品库抠白底');
  return { key: asset.hash, bytes: await ctx.raw(asset) };
}
export function linkHeroStyle(style: StoredShopStyle, layout?: HeroLayout) {
  const selected = coverStyle(style);
  return { ...selected, layout: layout ?? selected.layout };
}
export function heroBgStyleKey(style: HeroStyle, selection?: Pick<ReturnType<typeof linkHeroStyle>, 'layout' | 'background'>) {
  return digest(JSON.stringify([style.palette.background, style.palette.accent, style.decoration,
    style.productScale, selection?.layout ?? 'list', selection?.background ?? 'auto']));
}
function backgroundKey(productCode: string, whiteHash: string, styleKey: string) {
  return digest(JSON.stringify([productCode, whiteHash, styleKey]));
}
function imageCount(count: unknown): 1 | 2 {
  if (count === undefined) return 2;
  if (count !== 1 && count !== 2) return fail('请选择生成 1 或 2 张');
  return count;
}
function forceImages(force: unknown) {
  if (force !== undefined && typeof force !== 'boolean') return fail('请核对重新生图设置');
  return force === true;
}
async function covers(c: LinkContent, ctx: ContentContext, method: unknown,
  options?: { count?: 1 | 2; forceRegenerate?: boolean }) {
  if (method === 'ready') {
    const host = hostOf(ctx), assets = readyCoverAssets(host);
    if (!assets.length) return fail('商品库中没有可选主图');
    return [...new Set(assets.map(asset => asset.hash))].map(image => ({
      image, method, style: linkHeroStyle(ctx.style, c.heroLayout), shape: 'horizontal',
      point: c.point, tags: [...c.tags], white: '', product: host.code, date: new Date().toISOString(),
    } satisfies Cover));
  }
  if (method !== 'layout' && method !== 'ai') return fail('请选择出图方式');
  const white = await whiteImage(ctx), subject = await subjectPixels(white.bytes);
  const selection = linkHeroStyle(ctx.style, c.heroLayout);
  const strategy = c.heroStrategy ?? 'auto';
  const style = ctx.heroStyle ?? resolveHeroStyle(ctx.style);
  const product = hostOf(ctx), facts = heroCopyFacts(product, strategy);
  const preferred = preferredHeroCopy(facts, c.point, c.tags);
  const cleanAsciiPoint = c.point.trim() && !HAS_CJK.test(c.point) ? c.point.trim() : '';
  const cleanAsciiPoints = [...c.tags, ...(c.copy?.tags || []), ...facts.claims]
    .map((v) => v.trim())
    .filter((v) => v && !HAS_CJK.test(v) && v.length <= 16 && v.toUpperCase() !== cleanAsciiPoint.toUpperCase())
    .filter((v, i, arr) => arr.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i)
    .slice(0, 3);
  const fallback = fallbackHeroCopy(facts);
  const resolvedName =
    fallback.name !== 'Product'
      ? fallback.name
      : categoryVisualDna(product.category, product.name).englishCategory;
  let copy: HeroCopy;
  if (c.manualCoverCopy) {
    copy = { headline: c.point, name: resolvedName, points: c.tags };
  } else if (preferred) {
    copy = ctx.heroCopy ? await ctx.heroCopy(product, preferred, strategy) : preferred;
  } else if (cleanAsciiPoint && (fallback.headline === 'PRODUCT' || facts.claims.length === 0)) {
    // Non-CCTV products without camera-specific claims: use verified English point & real category name, never literal "PRODUCT".
    copy = {
      headline: cleanAsciiPoint.length <= 28 ? cleanAsciiPoint.toUpperCase() : cleanAsciiPoint.slice(0, 28).trim().toUpperCase(),
      name: resolvedName,
      points: cleanAsciiPoints,
    };
  } else {
    copy = ctx.heroCopy ? await ctx.heroCopy(product, undefined, strategy) : fallback;
  }
  const brand = ctx.heroBrand ?? ctx.titlePrefix;
  const mode: Cover['method'] = selection.layout === 'scene' ? 'layout' : method;
  const base: Omit<Cover, 'image'> = {
    method: mode, style: selection, strategy,
    shape: heroShape(subject),
    point: c.point, tags: [...c.tags], white: white.key, date: new Date().toISOString(),
    hostWhites: ctx.hosts.map(p => whiteOf(p)?.hash || ''), product: product.code,
  };
  if (mode === 'layout' && ctx.heroRender) {
    const image = await ctx.heroRender({ selection, style, strategy: facts.strategy, copy, category: heroCategory(product),
      photo: { subject, hash: digest(white.bytes) } });
    return [{ ...base, image }] satisfies Cover[];
  }
  const appearance = { ...selection, strategy: facts.strategy, logoImage: await ctx.heroLogo?.(selection) };
  if (mode === 'layout') {
    const layout = await renderHero(subject, style, selection.layout, copy, brand, undefined, appearance);
    return [{ ...base, image: await ctx.saveImage(layout.bytes) }] satisfies Cover[];
  }
  const styleKey = heroBgStyleKey(style, selection);
  const bgKey = backgroundKey(product.code, white.key, styleKey);
  const shared = options?.forceRegenerate ? undefined : ctx.sharedMedia?.getSharedHeroBg(bgKey);
  const renderCandidate = async (bg: Buffer, reused = false) => {
    const frame = await renderHero(subject, style, selection.layout, copy, brand, bg, appearance);
    return { ...base, ...(reused ? { reused } : {}), image: await ctx.saveImage(frame.bytes) } satisfies Cover;
  };
  if (shared) return [await renderCandidate(shared, true)];
  const count = options?.count ?? 2;
  const layout = await renderHero(subject, style, selection.layout, { headline: '', name: '', points: [] },
    undefined, undefined, { background: selection.background });
  const backgrounds = await ctx.ai.backgrounds(layout.bytes, white.bytes, style, undefined, count);
  if (backgrounds.length !== count) return fail('主图候选不完整');
  const rendered = await Promise.all(backgrounds.map(bg => renderCandidate(bg)));
  await ctx.sharedMedia?.saveSharedHeroBg(bgKey, backgrounds[0], { productCode: product.code, whiteHash: white.key, styleKey });
  return rendered;
}

function selectCover(c: LinkContent, candidate: Cover) {
  const version = (c.versions.at(-1)?.version || 0) + 1;
  c.versions.push({ ...candidate, version, date: new Date().toISOString() });
  c.selectedVersion = version;
}
function seoTerms(host: Product) {
  const params = host.paramStatus && host.paramStatus !== 'confirmed' ? {} : host.params;
  const features = Object.values(params).map(v => v.trim()).filter(v => /^[ -~]{1,40}$/.test(v));
  return {
    points: [...new Set([params.features, ...heroCopyFacts(host).claims].filter(v => v && /^[ -~]{1,40}$/.test(v)))],
    features: [...new Set([host.optionName, ...features].filter((v): v is string => !!v))],
  };
}
function titleBlocks(host: Product, title: string) {
  const terms = seoTerms(host);
  const phrases = [
    categoryTerms[host.category], ...terms.points, ...terms.features,
    ...(useCases[host.category] || []),
  ]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const words: string[] = [];
  let rest = title.trim();
  while (rest) {
    const lower = rest.toLowerCase();
    const matched = phrases.find(
      (term) => lower === term.toLowerCase() || lower.startsWith(term.toLowerCase() + ' '),
    );
    const word = matched ? rest.slice(0, matched.length) : rest.split(/\s+/, 1)[0];
    words.push(word);
    rest = rest.slice(word.length).trimStart();
  }
  return words;
}
function setTitle(c: LinkContent, words: string[], prefix: string) {
  const joined = words.join(' ').trim();
  const body = removeTitlePrefix(joined, prefix);
  if (body !== joined) {
    // Remove an already typed prefix while preserving the operator's phrase boundaries.
    let skip = joined.length - body.length;
    words = words.flatMap(w => {
      const rest = w.slice(skip);
      skip = Math.max(0, skip - w.length - 1);
      return rest ? [rest] : [];
    });
  }
  c.words = words;
  c.title = withTitlePrefix(body, prefix);
}

function checkChoices(choices: TitleChoice[], rules: TitleRules) {
  const seen = new Set<string>();
  return choices.map(({kind, text}) => {
    const full = withTitlePrefix(text, rules.prefix);
    const unmet = unmetTitle(full, rules);
    if (seen.has(full.toLowerCase())) unmet.push('与其他候选重复');
    seen.add(full.toLowerCase());
    return unmet.length ? {kind, text: full, unmet} : {kind, text: full};
  });
}

const productFacts = (p: Product) => [
  p.code, p.name, p.optionName, p.category, p.params, p.packing, p.dimensions, p.paramStatus,
];
function cachedAi<T>(ctx: ContentContext, action: string, inputs: unknown[], run: () => Promise<T>) {
  // Retry only the malformed planning response, inside the shared cache request.
  const attempt = async () => {
    try { return await run(); }
    catch (error) {
      if (!(error instanceof BadGatewayException) || error.message !== 'AI 返回的内容不完整，请重试') throw error;
      return run();
    }
  };
  return ctx.cachedAi?.(action + ':' + digest(JSON.stringify([action, inputs])), attempt) ?? attempt();
}
// Automatic preparation reuses paid results for unchanged inputs. A button the operator
// presses to get new suggestions always asks the model again.
function suggestCopy(ctx: ContentContext, host: Product, fresh = false) {
  const white = whiteOf(host);
  const run = async () => ctx.ai.copy(host, white ? await ctx.raw(white) : undefined, ctx.region);
  return fresh ? run() : cachedAi(ctx, 'copy', [ctx.region || 'PH', productFacts(host), white?.hash], run);
}

async function generateTitles(c: LinkContent, ctx: ContentContext, request: string) {
  const rules = titleRules(ctx.hosts, ctx.titlePrefix || '', request);
  const run = (feedback?: string[]) => ctx.ai.titles(ctx.hosts, '', request, c.round, rules, feedback, ctx.region);
  // Only the first automatic round is shared; 「换一批」 must return new titles for this link.
  const ask = async (feedback?: string[]) => checkChoices(
    c.round === 0 && !request
      ? await cachedAi(ctx, 'titles', [ctx.region || 'PH', ctx.hosts.map(productFacts), rules, feedback], () => run(feedback))
      : await run(feedback),
    rules,
  );
  const first = await ask();
  const feedback = first.flatMap(v => v.unmet?.map(reason => v.kind + '：' + reason) || []);
  if (feedback.length) {
    const second = await ask(feedback);
    c.choices = checkChoices(first.map((v, i) => v.unmet ? second[i] : v), rules);
  } else c.choices = first;
  c.titleRequest = request;
  c.titlePrefix = rules.prefix;
}

// Old drafts may predate the shop setting. Apply the current prefix only to editable
// content; the stored, published title and its receipt keep their submitted wording.
export function projectTitles(c: LinkContent, ctx: ContentContext) {
  const prefix = ctx.titlePrefix || '';
  const old = c.titlePrefix || '';
  const words = c.words.length ? c.words : (c.title ? [removeTitlePrefix(c.title, old)] : []);
  setTitle(c, words, prefix);
  const rules = titleRules(ctx.hosts, prefix, c.titleRequest || '');
  c.choices = checkChoices(c.choices.map(choice => ({...choice, text: removeTitlePrefix(choice.text, old)})), rules);
  c.titlePrefix = prefix;
}
async function loadAttributes(c: LinkContent, ctx: ContentContext, id: number) {
  if (!ctx.live) return;
  if (!ctx.platform) return fail('缺少菲律宾店铺授权');
  const tree = platformAttributes(
    await ctx.platform.get('product/get_attribute_tree', { category_id_list: id, language: 'en' }),
    id,
  );
  (c.attributeTrees ??= {})[id] = tree;
  ctx.rememberAttributes?.(id, tree);
}
function evidence(c: LinkContent, ctx: ContentContext) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        ctx.region || 'PH',
        whiteOf(hostOf(ctx))?.hash, ctx.requiredThemes,
        ctx.hosts.map((p) => [p.code, p.name, p.optionName, p.category, p.paramStatus, p.params, p.dimensions, p.packing]),
      ]),
    )
    .digest('hex');
}
async function loadCategory(c: LinkContent, ctx: ContentContext) {
  const host = hostOf(ctx);
  if (ctx.live && !ctx.platform) return fail('缺少菲律宾店铺授权');
  const categories = ctx.platform
    ? (await ctx.platform.get('product/get_category', { language: 'en' })).category_list
    : simulatedCategories();
  if (!Array.isArray(categories) || !categories.length) return fail('菲律宾类目读取失败');
  c.leaves = platformLeaves(ctx.live ? categories : categories.filter((cat) => cat.category_id !== 1001));
  const known = resolveCategory(c.leaves, [], host.category, ctx.learned, c.categoryId);
  const deterministic = known.id ? [] : preferredCategoryCandidates(host, c.leaves);
  c.candidates = known.id
    ? []
    : deterministic.length && deterministic[0].confidence >= 90
      ? deterministic
      : ctx.plannerReady === false
        ? deterministic
        : await cachedAi(ctx, 'match', [productFacts(host), c.leaves], () => ctx.ai.match(host, c.leaves));
  const selected = resolveCategory(c.leaves, c.candidates, host.category, ctx.learned, c.categoryId).id;
  if (selected) await loadAttributes(c, ctx, selected);
  delete c.categoryError;
}
function libraryAssets(hosts: Product[]) {
  return hosts.flatMap(product => product.assets.filter(a => a.group === '详情图').map(asset => ({product, asset})));
}
function libraryHistory(c: LinkContent) {
  return new Set([
    ...(c.seenLibraryImages ?? []), ...(c.dismissedLibraryImages ?? []),
    ...c.details.flatMap(d => [d.image, d.libraryImage, d.previous?.image]),
  ]);
}
export function newLibraryImages(c: LinkContent, hosts: Product[]) {
  const seen = libraryHistory(c);
  return [...new Set(libraryAssets(hosts).map(({asset}) => asset.hash))].filter(hash => !seen.has(hash));
}
export function retainHostContent(c: LinkContent, previous: Product[], hosts: Product[]) {
  const oldImages = new Set(libraryAssets(previous).map(({asset}) => asset.hash));
  const retainedImages = new Set(libraryAssets(hosts).map(({asset}) => asset.hash));
  const removed = (image: string) => oldImages.has(image) && !retainedImages.has(image);
  c.seenLibraryImages = [...new Set([...(c.seenLibraryImages ?? []), ...c.details
    .flatMap(d => [d.libraryImage, d.image, d.previous?.image].filter((hash): hash is string => !!hash && oldImages.has(hash)))])];
  c.details = c.details.filter(d => !removed(d.image));
  for (const d of c.details) {
    if (d.previous && removed(d.previous.image)) delete d.previous;
  }
  if (c.replacement && !c.details.some(d => d.id === c.replacement?.detailId)) c.replacement = null;

  // The cover uses the first host. Preserve recorded white-image checks for any retained siblings.
  if (previous[0]?.code === hosts[0]?.code) {
    for (const cover of [...c.covers, ...c.versions]) {
      if (cover.product !== hosts[0]?.code || cover.hostWhites?.length !== previous.length) continue;
      const whites = cover.hostWhites;
      const byHost = new Map(previous.map((p, index) => [p.code, whites?.[index]]));
      cover.hostWhites = hosts.map(p => byHost.get(p.code) ?? whiteOf(p)?.hash ?? '');
    }
  }
}

export function ensureTitleCoversHosts(c: LinkContent, ctx: ContentContext) {
  if (ctx.hosts.length <= 1 || !c.title) return;
  const prefix = ctx.titlePrefix || '';
  const current = withTitlePrefix(removeTitlePrefix(c.title, prefix), prefix);
  const missing = unmetTitle(current, titleRules(ctx.hosts, prefix, ''));
  if (!missing.length) return;
  const tokensToAdd = missing
    .map((m) => m.replace(/^缺少\s*/, '').trim())
    .filter((tok) => tok && !c.words.some((w) => w.toLowerCase() === tok.toLowerCase()));
  if (!tokensToAdd.length) return;
  const next = [...c.words];
  for (const tok of tokensToAdd) {
    const wifiIdx = next.findIndex((w) => /^wi[- ]?fi$/i.test(w));
    const g4Idx = next.findIndex((w) => /^4g$/i.test(w));
    const anchor = /^4g$/i.test(tok) && wifiIdx >= 0 ? wifiIdx + 1 : /^wi[- ]?fi$/i.test(tok) && g4Idx >= 0 ? g4Idx : Math.min(2, next.length);
    next.splice(anchor, 0, tok);
  }
  while (Array.from(withTitlePrefix(next.join(' '), prefix)).length > 100 && next.length > 3) {
    next.pop();
  }
  setTitle(c, next, prefix);
}

export async function ensureDefaultCover(c: LinkContent, ctx: ContentContext) {
  const host = ctx.hosts[0];
  if (!host || !hasVisualReady(host)) return;
  const selected = c.versions.find((v) => v.version === c.selectedVersion);
  if (selected && currentCover(selected, c, ctx)) return;
  if (!c.point) {
    c.point = c.copy?.heads?.[0] || heroCopyFacts(host).headlines[0] || host.name;
  }
  if (!c.point) return;
  const preferReady = inferBusinessLine(host) === '收纳家居' && readyCoverAssets(host).length > 0;
  try {
    c.covers = await covers(c, ctx, !preferReady && whiteOf(host) ? 'layout' : 'ready');
    if (c.covers[0]) selectCover(c, c.covers[0]);
    delete c.coverError;
  } catch (error) {
    if (!ctx.live) throw error;
    c.coverError = '白底图暂时无法读取，请检查图片后重新出图';
  }
}

async function appendLibrary(c: LinkContent, ctx: ContentContext, include: (product: Product, asset: Asset) => boolean) {
  const existing = new Set([...c.details.flatMap(d => [d.image, d.libraryImage, d.previous?.image]), ...(c.dismissedLibraryImages ?? [])]);
  const pending = libraryAssets(ctx.hosts).filter(({product, asset}) => {
    if (!include(product, asset) || existing.has(asset.hash)) return false;
    existing.add(asset.hash);
    return true;
  });
  if (!pending.length) return;
  const useAi = ctx.plannerReady !== false;
  const plan = useAi ? await planRows(c, ctx) : [];
  const themes = plan.map(r => r.purpose);
  let enabled = c.details.filter(d => d.enabled).length;
  const seen = new Set(c.seenLibraryImages);
  for (const {product, asset} of pending) {
    const purpose = useAi
      ? await cachedAi(ctx, 'identify', [asset.hash, themes], async () =>
          ctx.ai.identify(product, asset, browserThumbnail(asset) ?? await ctx.raw(asset), plan, c.details.length))
      : '商品细节';
    c.details.push({
      id: randomUUID(), image: asset.hash, libraryImage: asset.hash, purpose, enabled: enabled++ < 8, warning: '',
    });
    seen.add(asset.hash);
  }
  c.seenLibraryImages = [...seen];
}

export async function prepareHostContent(
  content: LinkContent, ctx: ContentContext, options: {refresh: boolean; hosts: string[]; images?: string[]},
) {
  const c = structuredClone(content);
  const host = hostOf(ctx);
  const useAi = ctx.plannerReady !== false;
  projectTitles(c, ctx);
  if (options.refresh) {
    const white = whiteOf(host);
    if (white) ctx.requireOriginals?.([white.hash]);
    try {
      await loadCategory(c, ctx);
    } catch (error) {
      if (!ctx.live) throw error;
      c.categoryError = '类目资料读取未完成，请重试';
    }
    delete c.manualCoverCopy;
    c.copy = useAi ? await suggestCopy(ctx, host) : { heads: heroCopyFacts(host).headlines.slice(0, 3), tags: [] };
    c.point = c.copy.heads[0] || '';
    c.tags = [];
    c.round = 0;
    c.choices = [];
    if (useAi) await generateTitles(c, ctx, '');
    setTitle(c, titleBlocks(host, c.choices[0]?.text || ''), ctx.titlePrefix || '');
    ensureTitleCoversHosts(c, ctx);
    c.covers = [];
    c.selectedVersion = null;
    delete c.coverError;
    const preferReady = inferBusinessLine(host) === '收纳家居' && readyCoverAssets(host).length > 0;
    if (!white || preferReady) await ensureDefaultCover(c, ctx);
    if (white && !preferReady && c.point) {
      try {
        c.covers = await covers(c, ctx, 'layout');
        selectCover(c, c.covers[0]);
      } catch (error) {
        if (!ctx.live) throw error;
        c.coverError = '白底图暂时无法读取，请检查图片后重新出图';
      }
    }
    if (useAi && ctx.ai.describeListing) {
      try {
        const title = withTitlePrefix(removeTitlePrefix(c.title, c.titlePrefix || ''), ctx.titlePrefix || '');
        const desc = await generateListingDescription(c, ctx, title, false);
        if (desc) c.aiDescription = desc;
      } catch {
        // Best-effort text AI description; template fallback remains available.
      }
    }
  }
  const hosts = new Set(options.hosts);
  const images = new Set(options.images);
  await appendLibrary(c, ctx, (product, asset) => hosts.has(product.code) || images.has(asset.hash));
  const white = whiteOf(host);
  let enabled = c.details.filter(detail => detail.enabled).length;
  if (enabled < 8 && white && ctx.sharedMedia) {
    for (const detail of ctx.sharedMedia.listSharedDetails(host.code, white.hash, ctx.region || 'PH')) {
      if (c.details.some(item => item.image === detail.image || item.purpose === detail.purpose)) continue;
      c.details.push({ id: randomUUID(), image: detail.image, purpose: detail.purpose, warning: detail.warning, enabled: true });
      if (++enabled === 8) break;
    }
  }
  return c;
}
const DETAIL_CONCURRENCY = 3;
async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}
async function planRows(c: LinkContent, ctx: ContentContext) {
  const host = hostOf(ctx), white = whiteOf(host);
  return cachedAi(ctx, 'outline', ['v2', evidence(c, ctx)], async () => {
    if (white) ctx.requireOriginals?.([white.hash]);
    return ctx.ai.outline(host, '', ctx.hosts, ctx.requiredThemes, white ? await ctx.raw(white) : undefined, ctx.region);
  });
}
async function generateDetail(ctx: ContentContext, content: LinkContent, row: OutlineRow,
  white: Awaited<ReturnType<typeof whiteImage>>, variant: number, forceRegenerate = false) {
  const host = hostOf(ctx);
  if (row.key==='comparison' || row.key==='dimensions') {
    const image = await renderDetailFacts(white.bytes,row,host,ctx.hosts,variant,ctx.region);
    return {image:await ctx.saveImage(image),warning:''};
  }
  const ai = ctx.ai;
  const style = ctx.heroStyle ?? resolveHeroStyle(ctx.style);
  const styleKey = heroBgStyleKey(style, linkHeroStyle(ctx.style, content.heroLayout));
  const region = ctx.region || 'PH';
  const key = digest(JSON.stringify([host.code, white.key, row.key, row.purpose, region, styleKey]));
  if (!forceRegenerate && variant === 0) {
    const hit = ctx.sharedMedia?.getSharedDetail(key);
    if (hit) return { image: hit.image, warning: hit.warning };
  }
  const bytes = await ai.detail(white.bytes, style, row, variant, {
    region: ctx.region,
    category: host.category,
    productName: host.name,
  });
  const warning = await ai.review(white.bytes, bytes, { region: ctx.region, row });
  // Only the primary candidate updates the reusable entry. Alternate candidates are still readable across shops.
  const image = ctx.sharedMedia
    ? await ctx.sharedMedia.saveSharedDetail(key, bytes, {
        productCode: host.code, whiteHash: white.key, rowKey: row.key, purpose: row.purpose, region, styleKey, warning,
      }, variant === 0)
    : await ctx.saveImage(bytes);
  return { image, warning };
}
function selectDetail(c: LinkContent, id: unknown) {
  return c.details.find((d) => d.id === id) || fail('详情图不存在');
}
function replaceDetail(detail: Detail, chosen: { image: string; warning: string }) {
  if (detail.image === chosen.image && detail.warning === chosen.warning) return;
  detail.previous = { image: detail.image, warning: detail.warning };
  Object.assign(detail, chosen);
}
async function confirmPlan(c: LinkContent, ctx: ContentContext, edits: unknown, forceRegenerate: boolean) {
  if (!Array.isArray(edits) || !edits.length || edits.length > c.outline.length || !c.outline.length)
    return fail('请先列出图单，再确认要生成的用途');
  if (c.outlineEvidence !== evidence(c, ctx)) return fail('图单依据已变，请重新列出');
  const selected = edits.map((edit: Record<string, unknown>) => {
    const purpose = edit?.purpose;
    const source = c.outline.find((r) => r.purpose === purpose);
    if (!source) return fail('图单依据已变，请重新列出');
    if (source.missing || source.key==='comparison' || source.key==='dimensions') return source;
    const nextScene = edit.scene === undefined ? source.scene : string(edit.scene, '场景', 300);
    const nextText = edit.text === undefined ? source.text : string(edit.text, '图上文案', 100);
    return {
      ...source,
      scene: nextScene,
      scenePromptEn: nextScene !== source.scene ? undefined : source.scenePromptEn,
      text: nextText,
      subtext: nextText !== source.text ? undefined : source.subtext,
    };
  });
  unique(
    selected.map((r) => r.purpose),
    '图单',
  );
  const ready = selected.filter((r) => !r.missing);
  const added = ready.filter((r) => !c.details.some((d) => d.enabled && d.purpose === r.purpose)).length;
  if (c.details.filter((d) => d.enabled).length + added > 8) return fail('主图和详情图最多 9 张');
  const white = ready.length ? await whiteImage(ctx) : undefined;
  const generatedList = await mapWithConcurrency(ready, DETAIL_CONCURRENCY, (row) => generateDetail(ctx, c, row, white!, 0, forceRegenerate));
  const ordered: Detail[] = [];
  for (const [index, row] of ready.entries()) {
    const generated = generatedList[index];
    const existing = c.details.find((d) => d.enabled && d.purpose === row.purpose);
    if (existing) {
      replaceDetail(existing, generated);
      ordered.push(existing);
    } else ordered.push({ id: randomUUID(), ...generated, purpose: row.purpose, enabled: true });
  }
  c.details = [...c.details.filter((d) => !ordered.includes(d)), ...ordered];
  c.outline = selected;
}
export async function applyContent(
  content: LinkContent,
  action: string,
  body: Record<string, unknown>,
  ctx: ContentContext,
): Promise<LinkContent> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('操作内容无效');
  const c = structuredClone(content),
    host = hostOf(ctx),
    ai = ctx.ai;
  projectTitles(c, ctx);
  switch (action) {
    case 'initialize':
      return prepareHostContent(c, ctx, {refresh: true, hosts: ctx.hosts.map(p => p.code)});
    case 'copy.suggest':
      c.copy = await suggestCopy(ctx, host, true);
      break;
    case 'copy.set':
      c.manualCoverCopy = true;
      c.point = string(body.point, '主图文案', 48);
      c.tags = strings(body.tags, '功能标签', 3, 40);
      unique(c.tags, '功能标签');
      break;
    case 'hero.generate':
      if (body.layout !== undefined) c.heroLayout = body.layout === null ? undefined : validateLayout(body.layout);
      if (body.strategy !== undefined) c.heroStrategy = validateStrategy(body.strategy);
      c.covers = await covers(c, ctx, body.method ?? 'ai', { count: imageCount(body.count), forceRegenerate: forceImages(body.forceRegenerate) });
      delete c.coverError;
      break;
    case 'hero.select': {
      const candidate = c.covers.find((v) => v.image === body.image) || fail('主图候选不存在');
      if (!currentCover(candidate, c, ctx)) return fail('商品或风格已变，请重新出图');
      const selected = c.versions.find(v => v.version === c.selectedVersion);
      if (!selected || selected.image !== candidate.image || !currentCover(selected, c, ctx))
        selectCover(c, candidate);
      break;
    }
    case 'hero.fromDetail': {
      const targetId = typeof body.id === 'string' ? body.id.trim() : '';
      const targetImg = typeof body.image === 'string' ? body.image.trim() : '';
      const detail =
        (targetId ? c.details.find((d) => d.id === targetId) : undefined) ??
        (targetImg ? c.details.find((d) => d.image === targetImg) : undefined) ??
        fail('详情图不存在');
      const candidate: Cover = {
        image: detail.image,
        method: 'detail',
        style: linkHeroStyle(ctx.style, c.heroLayout),
        shape: 'horizontal',
        point: c.point,
        tags: [...c.tags],
        white: '',
        product: host.code,
        date: new Date().toISOString(),
      };
      c.covers = [candidate];
      selectCover(c, candidate);
      delete c.coverError;
      break;
    }
    case 'detail.plan': {
      if (body.scope !== undefined && !['all', 'missing'].includes(String(body.scope)))
        return fail('图单范围无效');
      const rows = await planRows(c, ctx);
      c.outlineEvidence = evidence(c, ctx);
      c.outline =
        body.scope === 'all'
          ? rows
          : rows.filter(
              (r) => (r.key !== 'head' || requiredDetailPurpose(r.purpose, ctx.requiredThemes)) && !c.details.some((d) => d.enabled && d.purpose === r.purpose),
            );
      break;
    }
    case 'detail.generate':
      await confirmPlan(c, ctx, body.rows, forceImages(body.forceRegenerate));
      break;
    case 'detail.describe':
    case 'detail.replace': {
      const detail = selectDetail(c, body.id);
      const proof = evidence(c, ctx) + detail.image;
      if (action === 'detail.describe') {
        const factPlan = detailPlan(host.category,'',ctx.requiredThemes,ctx.region,host.name)
          .find(([purpose,key])=>purpose===detail.purpose && (key==='comparison' || key==='dimensions'));
        const basis = factPlan ? confirmedDetailFacts(factPlan[1],host,ctx.hosts).join(' | ') : '';
        const row = factPlan ? {
          purpose:factPlan[0],key:factPlan[1],text:factPlan[2],scene:'按商品库资料排版',
          basis,missing:basis ? '' : '请先在商品库补充资料',
        } : await ai.describe(
          host,
          detail.purpose,
          await ctx.image(detail.image),
          '',
          ctx.hosts,
          ctx.region,
        );
        c.replacement = {
          detailId: detail.id,
          row,
          evidence: proof,
          scene: row.scene,
          basis: row.basis,
          missing: row.missing,
          candidates: [],
        };
        break;
      }
      const proposal = c.replacement;
      if (proposal?.detailId !== detail.id || proposal.evidence !== proof || !proposal.row)
        return fail('请先查看这张图的最新替换建议');
      const row = proposal.row;
      if (row.missing) return fail(row.missing);
      const scene = body.scene === undefined ? row.scene : string(body.scene, '场景', 300);
      const white = await whiteImage(ctx);
      c.replacement = {
        detailId: detail.id,
        row,
        evidence: proof,
        scene,
        basis: row.basis,
        missing: row.missing,
        candidates: await Promise.all(
          [0, 1].slice(0, imageCount(body.count)).map((i) =>
            generateDetail(
              ctx,
              c,
              { ...row, scene, scenePromptEn: scene !== row.scene ? undefined : row.scenePromptEn },
              white,
              i,
              true,
            ),
          ),
        ),
      };
      break;
    }
    case 'detail.select': {
      const detail = selectDetail(c, body.id);
      const chosen = c.replacement?.candidates.find((a) => a.image === body.image);
      if (!chosen || c.replacement?.detailId !== detail.id) return fail('请选择这张详情图的候选');
      replaceDetail(detail, chosen);
      c.replacement = null;
      break;
    }
    case 'detail.restore': {
      const detail = selectDetail(c, body.id);
      if (!detail.previous) return fail('没有上一张详情图');
      Object.assign(detail, detail.previous);
      delete detail.previous;
      break;
    }
    case 'detail.upload': {
      if (c.details.filter((detail) => detail.enabled).length >= 8) return fail('主图和详情图最多 9 张');
      const purpose = string(body.purpose, '图片用途', 60);
      const data = body.data;
      if (typeof data !== 'string' || !data || data.length > 8 * 1024 * 1024 || data.length % 4 !== 0)
        return fail('请选择 6 MB 以内的图片');
      const input = Buffer.from(data, 'base64');
      if (input.toString('base64') !== data || !imageMime(input)) return fail('请上传 JPG、PNG 或 WebP 图片');
      let image: Buffer;
      try {
        image = await sharp(input, { limitInputPixels: 40e6 })
          .rotate()
          .resize(1600, 2400, { fit: 'inside', withoutEnlargement: true })
          .flatten({ background: 'white' })
          .jpeg({ quality: 88 })
          .toBuffer();
      } catch {
        return fail('图片无法读取，请重新选择');
      }
      c.details.push({
        id: randomUUID(),
        image: await ctx.saveImage(image),
        purpose,
        enabled: true,
        warning: '',
      });
      break;
    }
    case 'detail.order': {
      const enabled = strings(body.enabled, '启用图片', 8, 80);
      const ids = strings(body.ids, '详情图', c.details.length, 80);
      unique(ids, '详情图');
      unique(enabled, '启用图片');
      if (ids.length !== c.details.length || enabled.some((id) => !ids.includes(id)))
        return fail('详情图顺序有误');
      c.details = ids.map((id) => ({ ...selectDetail(c, id), enabled: enabled.includes(id) }));
      break;
    }
    case 'detail.description': {
      if (typeof body.text !== 'string') return fail('请填写英文商品描述');
      const next = body.text.replace(/\r\n/g, '\n').trim();
      if (!next) {
        delete c.description;
      } else {
        if (Array.from(next).length > 3000) return fail('商品描述不能超过 3000 个字符');
        c.description = next;
      }
      break;
    }
    case 'description.generate': {
      const titlePrefix = ctx.titlePrefix || '';
      const title = withTitlePrefix(removeTitlePrefix(c.title, c.titlePrefix || ''), titlePrefix);
      const force = body.force === true;
      const generated = await generateListingDescription(c, ctx, title, force);
      c.aiDescription = generated;
      if (body.overwriteManual === true || !c.description?.trim()) {
        delete c.description;
      }
      break;
    }
    case 'title.generate': {
      const request = body.request ? string(body.request, '标题要求', 200) : '';
      c.round++;
      await generateTitles(c, ctx, request);
      break;
    }
    case 'title.select': {
      const choice = c.choices.find((t) => t.kind === body.kind) || fail('标题候选不存在');
      setTitle(c, titleBlocks(host, choice.text), ctx.titlePrefix || '');
      break;
    }
    case 'title.compose':
      setTitle(c, strings(body.words, '词块', 120, 150), ctx.titlePrefix || '');
      break;
    case 'category.refresh':
      await loadCategory(c, ctx);
      break;
    case 'category.select': {
      const leaf = c.leaves.find((l) => l.id === body.id) || fail('请选择菲律宾官方末级类目');
      const prior = resolveCategory(c.leaves, c.candidates, host.category, ctx.learned, c.categoryId);
      if (prior.by === 'unsure') ctx.learned[host.category] = leaf.id;
      await loadAttributes(c, ctx, leaf.id);
      c.categoryId = leaf.id;
      delete c.categoryError;
      c.values = {};
      break;
    }
    case 'attribute.set': {
      const info = reviewContent(c, ctx);
      const attr =
        info.requiredAttributes.find((a) => a.key === body.key) ||
        info.optionalAttributes.find((a) => a.key === body.key) ||
        fail('该类目没有这个属性项');
      if (typeof body.value !== 'string') return fail('请从候选值里选择');
      const raw = body.value.trim();
      if (attr.mandatory === false && !raw) {
        delete c.values[attr.key];
        break;
      }
      if (attr.options.length) {
        const parts = (attr.maxValues && attr.maxValues > 1 ? raw.split(',') : [raw])
          .map((s) => s.trim())
          .filter(Boolean);
        if (
          !parts.length ||
          parts.length > (attr.maxValues || 1) ||
          parts.some((p) => !attr.options.includes(p)) ||
          new Set(parts).size !== parts.length
        ) {
          return fail('请从候选值里选择');
        }
        c.values[attr.key] = parts.join(', ');
      } else {
        if (!raw || raw.length > 200) return fail('请填写有效的属性值');
        c.values[attr.key] = raw;
      }
      break;
    }
    default:
      return fail('未知的图文操作');
  }
  return c;
}
function coverWhitesMatch(v: Cover, ctx: ContentContext, c?: LinkContent) {
  if (v.method === 'ready') return readyCoverAssets(hostOf(ctx)).some(a => a.hash === v.image);
  if (v.method === 'detail') return !c || c.details.some(d => d.image === v.image);
  if (v.white !== whiteOf(hostOf(ctx))?.hash) return false;
  if (v.hostWhites) return v.hostWhites.length === ctx.hosts.length &&
    ctx.hosts.every((p, i) => v.hostWhites![i] === (whiteOf(p)?.hash || ''));
  // Earlier covers recorded only the first host. A later white replacement on a sibling also needs review.
  return ctx.hosts.slice(1).every(p => (p.whiteChangedAt ?? 0) <= Date.parse(v.date));
}
function currentCover(v: Cover, c: LinkContent, ctx: ContentContext) {
  if (v.method === 'ready' || v.method === 'detail') return v.product === hostOf(ctx).code && coverWhitesMatch(v, ctx, c);
  return (
    sameStyle(coverStyle(v.style), linkHeroStyle(ctx.style, c.heroLayout)) &&
    (v.strategy ?? 'auto') === (c.heroStrategy ?? 'auto') &&
    v.point === c.point &&
    JSON.stringify(v.tags) === JSON.stringify(c.tags) &&
    coverWhitesMatch(v, ctx, c) &&
    v.product === hostOf(ctx).code
  );
}
async function generateListingDescription(c: LinkContent, ctx: ContentContext, title: string, force: boolean): Promise<string> {
  const host = hostOf(ctx);
  const businessLine = inferBusinessLine(host);
  const fallback = buildEnglishDescription(title, ctx.hosts, c.copy, ctx.heroBrand || ctx.titlePrefix);
  if (!ctx.ai.describeListing || ctx.plannerReady === false) return fallback;
  const run = async () => {
    const out = await ctx.ai.describeListing!({
      title,
      shopName: ctx.heroBrand || ctx.titlePrefix,
      businessLine,
      category: host.category,
      hosts: ctx.hosts,
      copy: c.copy,
      region: ctx.region,
    });
    return out?.trim() || fallback;
  };
  if (force) return run();
  return cachedAi(
    ctx,
    'listing-desc',
    ['v1', ctx.region || 'PH', businessLine, ctx.heroBrand || '', evidence(c, ctx), title],
    run,
  );
}
export function contentReuseStats(c: LinkContent, ctx: ContentContext) {
  const host = ctx.hosts[0];
  const white = host && whiteOf(host);
  const selection = linkHeroStyle(ctx.style, c.heroLayout);
  const styleKey = heroBgStyleKey(ctx.heroStyle ?? resolveHeroStyle(ctx.style), selection);
  const matching = white && ctx.sharedMedia
    ? ctx.sharedMedia.listSharedDetails(host.code, white.hash, ctx.region || 'PH').filter(detail => detail.styleKey === styleKey)
    : [];
  const sharedDetailPurposes = [...new Set(matching.map(detail => detail.purpose))];
  return {
    hasSharedHeroBg: Boolean(selection.layout !== 'scene' && white && ctx.sharedMedia?.hasSharedHeroBg(backgroundKey(host.code, white.hash, styleKey))),
    sharedDetailPurposes,
    sharedDetailCount: sharedDetailPurposes.length,
  };
}
export function reviewContent(c: LinkContent, ctx: ContentContext) {
  const issues: { key: string; step: string; action: string; message: string; keys?: string[] }[] = [];
  const issue = (key: string, step: string, action: string, message: string, keys?: string[]) =>
    issues.push({ key, step, action, message, ...(keys ? { keys } : {}) });
  const host = ctx.hosts[0];
  const category = resolveCategory(c.leaves, c.candidates, host?.category || '', ctx.learned, c.categoryId);
  const storedTree = category.id ? c.attributeTrees?.[category.id] : undefined;
  const cachedTree = category.id ? ctx.cachedAttributes?.(category.id) : undefined;
  const tree =
    cachedTree && (!storedTree || cachedTree.length > storedTree.length)
      ? cachedTree
      : storedTree ?? cachedTree;
  if (ctx.live && category.id && !tree)
    issue('categoryTree', 'review', '重新选类目', '请重新选择类目以读取平台必填项');
  const allAttributes = categoryAttributes(
    category.id,
    ctx.hosts,
    c.values,
    ctx.live ? tree || [] : undefined,
    ctx.hasAccessories,
  );
  const requiredAttributes = allAttributes.filter((a) => a.mandatory !== false);
  const optionalAttributes = allAttributes.filter((a) => a.mandatory === false);
  const attributes = allAttributes
    .filter((a) => a.value && (!a.options.length || a.valueId || a.valueIdsList?.length))
    .map((a) => ({
      attribute_id: a.id,
      attribute_value_list:
        a.valueIdsList && a.valueIdsList.length
          ? a.valueIdsList.map((value_id) => ({ value_id }))
          : [{ value_id: a.valueId, ...(a.valueId ? {} : { original_value_name: a.value }) }],
    }));
  const selected = c.versions.find((v) => v.version === c.selectedVersion);
  const hero = selected && host && currentCover(selected, c, ctx) ? selected : undefined;
  const heroStale = Boolean(selected && !hero && host && coverWhitesMatch(selected, ctx, c));
  const enabled = c.details.filter((d) => d.enabled);
  for (const p of ctx.hosts)
    if (!hasVisualReady(p)) {
      const { action, message } = missingVisualAction(p);
      issue('white', 'hero', action, '「' + p.name + '」' + message, [p.code]);
    }
  if (host && !hero) issue('hero', 'hero', '去选主图',
    selected && !coverWhitesMatch(selected, ctx, c)
      ? (selected.method === 'ready' ? '商品库主图已变更，请重新选择' : selected.method === 'detail' ? '原封面对应的详情图已移除，请重选主图' : '商品白底图已更换，请重新出图')
      : c.coverError || '请选择当前风格的主图');
  if (!enabled.length || enabled.length > 8)
    issue('detail', 'detail', '去选详情图', enabled.length ? '主图和详情图最多 9 张' : '还没有详情图');
  const titlePrefix = ctx.titlePrefix || '';
  const title = withTitlePrefix(removeTitlePrefix(c.title, c.titlePrefix || ''), titlePrefix),
    titleLength = Array.from(title).length;
  const autoDescription = buildEnglishDescription(title, ctx.hosts, c.copy, ctx.heroBrand || ctx.titlePrefix);
  const description = c.description?.trim()
    ? c.description.trim()
    : c.aiDescription?.trim()
      ? c.aiDescription.trim()
      : autoDescription;
  const descriptionEdited = !!c.description?.trim();
  const descriptionSource: 'manual' | 'ai' | 'template' = descriptionEdited
    ? 'manual'
    : c.aiDescription?.trim()
      ? 'ai'
      : 'template';
  if (titleLength < 20 || titleLength > 100)
    issue('title', 'title', '去改标题', titleLength < 20 ? '标题太短' : '标题超过 100 个字符');
  else if (ctx.hosts.length > 1) {
    const missing = unmetTitle(title, titleRules(ctx.hosts, titlePrefix, ''));
    if (missing.length) issue('title', 'title', '去改标题', missing.join('，'));
  }
  if (host && c.categoryError) issue('categoryRefresh', 'review', '重读菲律宾类目', c.categoryError);
  else if (host && !category.id)
    issue(
      'category',
      'review',
      '选类目',
      ctx.plannerReady === false ? '请选择菲律宾类目' : '类目 AI 拿不准，请确认',
    );
  for (const a of requiredAttributes)
    if (!a.value || (a.options.length && !a.valueId))
      issue(a.key, 'review', '补' + a.label, '平台必填：' + a.label);
  const terms = host ? seoTerms(host) : {points: [], features: []};
  const plannedDetails = host ? detailPlan(host.category, '', ctx.requiredThemes, ctx.region, host.name) : [];
  return {
    issues,
    category,
    attributes,
    requiredAttributes,
    optionalAttributes,
    requiredDetails: plannedDetails.map(([purpose]) => purpose).filter(purpose => requiredDetailPurpose(purpose, ctx.requiredThemes)),
    missingDetails: plannedDetails
          .filter(([purpose, key]) => (key !== 'head' || requiredDetailPurpose(purpose, ctx.requiredThemes)) &&
            (!enabled.some((d) => d.purpose === purpose) ||
              (key==='dimensions' && !confirmedDetailFacts(key,host,ctx.hosts).length)))
          .map(([purpose]) => purpose),
    title,
    titleLength,
    titlePrefix,
    description,
    autoDescription,
    descriptionEdited,
    descriptionSource,
    hero,
    heroStale,
    images: [...new Set([...(hero ? [hero.image] : []), ...enabled.map((d) => d.image)])],
    warnings: enabled.filter((d) => d.warning).map((d) => ({ id: d.id, message: d.warning })),
    wordGroups: {
      core: host ? [categoryTerms[host.category] || categoryVisualDna(host.category, host.name).englishCategory] : [],
      points: terms.points,
      features: terms.features,
      scenes: host ? useCases[host.category] || categoryVisualDna(host.category, host.name).scenes : [],
    },
    wordBank: [...new Set([...c.choices.flatMap((t) => t.text.split(/\s+/)), ...terms.points, ...terms.features])],
  };
}

const HAS_CJK = /[\u3400-\u9fff]/;

function cleanEnglishValue(raw: string): string {
  let v = raw.trim().replace(/\s+/g, ' ');
  if (!v) return '';
  const replacements: [RegExp, string][] = [
    [/工作温度[:：]\s*/g, 'Temp: '],
    [/工作湿度[:：]\s*/g, 'Humidity: '],
    [/相对湿度小于等于\s*/g, '<= '],
    [/水平方向[:：]\s*/g, 'Horizontal '],
    [/垂直方向[:：]\s*/g, 'Vertical '],
    [/长[:：]\s*/g, ''],
    [/宽[:：]\s*/g, 'x '],
    [/高[:：]\s*/g, 'x '],
    [/约\s*/g, 'Approx. '],
    [/颗红外/g, ' IR LEDs'],
    [/颗白光/g, ' White LEDs'],
    [/DC\s*12V\s*电源接口/gi, 'DC 12V Power Port'],
    [/电源接口/g, 'Power Port'],
    [/无线传输/g, 'Wireless'],
    [/支持/g, 'Supported'],
    [/不支持/g, 'Not Supported'],
    [/^(?:有|是|√)$/g, 'Yes'],
    [/^(?:无|否|×)$/g, 'None'],
    [/不锈钢/g, 'Stainless Steel'],
    [/碳钢/g, 'Carbon Steel'],
    [/铝合金/g, 'Aluminum Alloy'],
    [/锌合金/g, 'Zinc Alloy'],
    [/金属/g, 'Metal'],
    [/木纹|实木|人造板/g, 'Wood'],
    [/黑色/g, 'Black'],
    [/白色/g, 'White'],
    [/灰色/g, 'Gray'],
    [/金色/g, 'Gold'],
    [/银色/g, 'Silver'],
    [/棕色|胡桃木/g, 'Walnut'],
    [/原木色/g, 'Natural Wood'],
    [/加厚/g, 'Thickened'],
    [/普通|标准/g, 'Standard'],
    [/[；;]\s*/g, '; '],
    [/[～~]/g, ' to '],
    [/℃/g, '°C'],
    [/安凯/g, 'Anyka '],
  ];
  for (const [re, rep] of replacements) v = v.replace(re, rep);
  v = v.replace(/\s+/g, ' ').replace(/\s*([,;:])\s*/g, '$1 ').trim();
  if (HAS_CJK.test(v)) {
    const localized = localizeSpecValue(raw, 'PH');
    return localized && !HAS_CJK.test(localized) ? localized : '';
  }
  return v;
}

function translatePackingItem(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (!HAS_CJK.test(s)) return s;
  const rules: [RegExp, string][] = [
    [/太阳能板/i, 'Solar Panel'],
    [/防水四件套/i, 'Waterproof Connector Kit'],
    [/表盒|包装盒|礼盒/i, 'Watch Box'],
    [/调表器|拆表器/i, 'Strap Adjuster Tool'],
    [/遥控器/i, 'Remote Control'],
    [/锁体|锁芯/i, 'Lock Body'],
    [/机械钥匙|钥匙/i, 'Mechanical Keys'],
    [/门禁卡|IC卡|磁卡|rfid/i, 'RFID Access Cards'],
    [/螺丝套包|螺丝包|安装工具|配件包|螺丝/i, 'Assembly Tool & Screws Kit'],
    [/防滑垫|脚垫/i, 'Anti-Slip Foot Pads'],
    [/挂钩/i, 'Hanging Hooks'],
    [/防尘罩|防尘盖/i, 'Dustproof Cover'],
    [/说明书|安装说明/i, 'User Manual'],
    [/电源适配器|电源线|电源/i, 'Power Adapter'],
    [/充电线|type[- ]?c/i, 'Type-C Charging Cable'],
    [/电池/i, 'Battery'],
    [/支架/i, 'Mounting Bracket'],
    [/延长线/i, 'Power Extension Cord'],
    [/备用电源|ups/i, 'UPS Backup Power'],
    [/网线/i, 'Ethernet Cable'],
    [/石英表|手表/i, 'Watch'],
    [/门锁/i, 'Smart Door Lock'],
    [/投影仪/i, 'Projector'],
    [/主机|摄像头|摄像机/i, 'Camera Unit'],
  ];
  for (const [re, label] of rules) {
    if (re.test(s)) return label;
  }
  return '';
}

function truthyParam(v: string | undefined): boolean {
  return !!v && /^(?:支持|有|是|√|yes|true|supported)/i.test(v.trim());
}

/** Generate a clean, default-English Shopee product description grounded in confirmed product facts. */
export function buildEnglishDescription(title: string, hosts: Product[], copy?: Copy, shopName?: string): string {
  const primary = hosts[0];
  const businessLine = primary ? inferBusinessLine(primary) : '3C安防';
  const isStorage = businessLine === '收纳家居';
  const categoryText = [primary?.category, primary?.name, primary?.family].filter(Boolean).join(' ');
  const isWatchOrFashion = !isStorage && /石英表|手表|眼镜|watch|glasses|jewelry/i.test(categoryText) && !/智能手表|smart\s*watch/i.test(categoryText);
  const isCamera = !isStorage && /监控|摄像|camera|cctv|行车记录仪|dash\s*cam|webcam/i.test(categoryText);
  const sections: string[] = [];

  if (isStorage) {
    const brand = shopName?.trim() || 'HomeSortMart';
    sections.push(
      `Welcome to ${brand}!\n${title.trim() || 'Practical, sturdy home organization furniture designed to keep your space neat and clutter-free.'}`,
    );
  } else if (title.trim()) {
    sections.push(title.trim());
  }

  // 1) Connection Modes / Versions
  const identityText = hosts.map((h) => [h.name, h.optionName, h.params?.['网络协议'], h.params?.['联网方式']].filter(Boolean).join(' ')).join(' ');
  const hasWifi = isCamera && /wi[- ]?fi/i.test(identityText);
  const has4g = isCamera && /(?:^|[^0-9a-z])4g(?![a-z])/i.test(identityText);
  const hasWired = isCamera && hosts.some((h) => truthyParam(h.params?.['是否含网口']));
  const optionNames = [...new Set(hosts.map((h) => h.optionName?.trim()).filter((v): v is string => !!v && !HAS_CJK.test(v)))];

  if (hasWifi && has4g) {
    const lines = [
      'Connection Modes:',
      '- 4G SIM Card Version: Works with local 4G SIM cards (no WiFi required). Note: 4G version does not support WiFi or AP hotspot connection.',
      '- WiFi Version: Supports 2.4GHz WiFi connection (not compatible with 5GHz WiFi or SIM card).',
    ];
    if (hasWired) lines.push('- Wired Connection: Built-in RJ45 network port supported.');
    sections.push(lines.join('\n'));
  } else if (has4g) {
    sections.push('Connection Mode:\n- 4G SIM Card Version: Works with local 4G SIM cards (no WiFi required).');
  } else if (hasWifi) {
    const lines = ['Connection Mode:', '- WiFi Version: Supports 2.4GHz WiFi connection (not compatible with 5GHz WiFi).'];
    if (hasWired) lines.push('- Wired Connection: Built-in RJ45 network port supported.');
    sections.push(lines.join('\n'));
  } else if (optionNames.length > 1) {
    sections.push('Available Options:\n- ' + optionNames.join(' / '));
  }

  // 2) Key Features
  const features: string[] = [];
  const pushFeature = (text: string) => {
    const clean = text.trim();
    if (!clean || HAS_CJK.test(clean)) return;
    if (!features.some((f) => f.toLowerCase() === clean.toLowerCase())) features.push(clean);
  };
  for (const h of copy?.heads || []) pushFeature(h);
  for (const t of copy?.tags || []) pushFeature(t);
  for (const pt of primary?.points || []) pushFeature(pt);

  const p = primary?.params || {};
  if (isStorage) {
    pushFeature('Sturdy & Reliable Structure: Built for everyday home organization with stable load-bearing support.');
    pushFeature('Space-Saving Organizer: Keeps kitchen, bedroom, balcony, or study essentials neatly arranged.');
    pushFeature('Easy to Clean & Assemble: Simple setup with smooth, practical surfaces for daily home or condo use.');
    if (hosts.some((h) => /@UP$/i.test(h.merchantCode || h.code))) {
      pushFeature('Standard & Thickened Versions Available: Choose Thickened Version for reinforced tubes and heavier everyday loads.');
    }
  } else {
    if (truthyParam(p['语音对讲'])) pushFeature('Two-Way Voice Intercom: Built-in microphone and speaker for real-time audio.');
    if (truthyParam(p['移动侦测']) || truthyParam(p['人员入侵报警'])) pushFeature('Motion Detection & Alert: Sends instant notifications to your phone when movement is detected.');
    if (truthyParam(p['红外夜视']) || truthyParam(p['双光夜视']) || p['红外/白光灯数']) pushFeature('Day & Night Vision: Supports infrared and white-light night monitoring.');
    if (truthyParam(p['录像回放'])) pushFeature('Video Recording & Playback: View live feed and recorded playback via mobile app.');
    if (truthyParam(p['多设备在线观看'])) pushFeature('Multi-User Viewing: Share camera access across multiple phones.');
    if (p['最大内存卡']) {
      const cap = cleanEnglishValue(p['最大内存卡']);
      if (cap) pushFeature(`Local Storage: Supports Micro SD card up to ${cap}.`);
    }
    if (isWatchOrFashion) {
      pushFeature('Precision Quartz Analog Movement: Accurate, low-power everyday timekeeping.');
      pushFeature('Versatile Style & Gift-Ready: Easy to match with daily, office, or dress outfits and ideal for gifting.');
    }
  }
  if (features.length) {
    sections.push((isStorage ? 'Product Highlights:\n' : 'Key Features:\n') + features.slice(0, 8).map((f) => `- ${f}`).join('\n'));
  }

  // 3) Product Specifications (grounded in all confirmed product params—both Chinese and English keys)
  const specs: string[] = [];
  const seenSpecLabels = new Set<string>();
  const pushSpec = (label: string, raw?: string) => {
    if (!raw) return;
    const clean = cleanEnglishValue(raw);
    const key = label.trim().toLowerCase();
    if (clean && !seenSpecLabels.has(key)) {
      seenSpecLabels.add(key);
      specs.push(`- ${label}: ${clean}`);
    }
  };
  const models = [...new Set(hosts.map((h) => h.params?.['型号'] || h.merchantCode).filter((v): v is string => !!v && !HAS_CJK.test(v) && !v.startsWith('pending-')))];
  if (models.length) pushSpec('Model', models.join(' / '));
  const consumedKeys = new Set([
    '型号', '分辨率', 'sensor分辨率', '像素', '芯片', '镜头大小', '镜头广角', 'PTZ云台调整角度',
    '红外/白光灯数', '视频压缩标准', '电源电压', '工作电源', '电源接口', '电池容量', '最大内存卡',
    '工作环境', '工作温度', '外盒尺寸', '包装尺寸', '装箱规格', '配件', '包装清单', '素材尺寸',
  ]);
  pushSpec('Resolution', p['分辨率'] || p['sensor分辨率'] || p['像素']);
  pushSpec('Chipset', p['芯片']);
  pushSpec('Lens', p['镜头大小']);
  pushSpec('Viewing Angle', p['镜头广角']);
  pushSpec('Pan-Tilt Angle', p['PTZ云台调整角度']);
  pushSpec('Night Vision LEDs', p['红外/白光灯数']);
  pushSpec('Video Compression', p['视频压缩标准']);
  pushSpec('Power Supply', p['电源电压'] || p['工作电源']);
  pushSpec('Power Interface', p['电源接口']);
  if (p['电池容量'] && !/^无$/i.test(p['电池容量'].trim())) pushSpec('Battery Capacity', p['电池容量']);
  pushSpec('Max Memory Card', p['最大内存卡']);
  pushSpec('Operating Environment', p['工作环境'] || p['工作温度']);

  // Include all remaining confirmed parameters (e.g. English watch/projector/lock keys or storage material/color/load keys)
  for (const [rawKey, rawVal] of Object.entries(p)) {
    if (consumedKeys.has(rawKey) || !rawVal || !rawVal.trim()) continue;
    if (/^(?:语音对讲|移动侦测|人员入侵报警|红外夜视|双光夜视|录像回放|多设备在线观看|是否含网口)$/.test(rawKey)) continue;
    const label = humanizeSpecKey(rawKey, 'PH');
    if (!label || HAS_CJK.test(label)) continue;
    pushSpec(label, rawVal);
  }

  const dimText = p['产品尺寸'] || p['展开尺寸'] || primary?.dimensions || p['外盒尺寸'] || p['包装尺寸'];
  if (dimText) {
    const nums = dimText.match(/\d+(?:\.\d+)?/g);
    if (nums && nums.length >= 3) {
      pushSpec('Product Dimensions', `${nums[0]} x ${nums[1]} x ${nums[2]} cm`);
    }
  }
  if (primary?.weight && primary.weight > 0) pushSpec('Weight', `${primary.weight} kg`);
  if (specs.length) {
    sections.push('Specifications:\n' + specs.slice(0, 14).join('\n'));
  }

  // 4) Package Included
  const rawPack = [
    ...(primary?.packing || []),
    ...(p['包装清单'] ? p['包装清单'].split(/[+＋,，、/]+/) : []),
    ...(p['配件'] ? p['配件'].split(/[+＋,，、/]+/) : []),
    ...(/[+＋]/.test(primary?.optionName || '') ? (primary?.optionName || '').split(/[+＋]/).slice(1) : []),
    ...(/[+＋]/.test(primary?.name || '') ? (primary?.name || '').split(/[+＋]/).slice(1) : []),
  ];
  const packItems = [...new Set(rawPack.map(translatePackingItem).filter(Boolean))];
  if (packItems.length) {
    sections.push('Package Included:\n' + packItems.map((item) => `- 1 x ${item}`).join('\n'));
  }

  // 5) Category-appropriate Warm Notes
  const notes: string[] = [];
  if (isStorage) {
    notes.push('Please allow 1–3 cm measurement tolerance due to manual measurement.');
    notes.push('Colors may vary slightly depending on lighting and screen display.');
    notes.push('Please check all parts upon delivery; contact our customer service if you need assembly guidance or replacement parts.');
  } else if (isWatchOrFashion) {
    notes.push('Actual color tone may vary slightly due to lighting and screen settings.');
    notes.push('If you need assistance with strap adjustment or have any questions about your order, please contact our customer service.');
  } else {
    if (hasWifi && has4g) {
      notes.push('Please select the correct version (WiFi or 4G) before placing your order.');
    }
    if (p['最大内存卡'] || isCamera) {
      notes.push('Memory card is optional; please choose the matching storage variation if needed.');
    }
    notes.push('If you have any questions about setup or product usage, please contact our customer service.');
  }
  sections.push('Warm Notes:\n' + notes.map((n) => `- ${n}`).join('\n'));

  const result = sections.filter(Boolean).join('\n\n').trim();
  return result.length > 2900 ? result.slice(0, 2897).trimEnd() + '...' : result;
}
