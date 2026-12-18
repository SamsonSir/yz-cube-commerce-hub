import { artworkFamily } from './cockpit-asset-matcher';
import { hasVisualReady, inferBusinessLine, matchesBusinessLines } from './cockpit-catalog';
import { packageDimensions, productUnfoldedDimensions, resolvePackageDimensions } from './cockpit-catalog-parameters';
import { indexShopSkus, matchLinkToShop, type LinkMatchPrecomputed, type LinkShopMatch } from './cockpit-shop-catalog';
import {inheritedCampaigns, linkConfig, linkEstimate, readSelection} from './cockpit-link-campaigns';
import type {MarketingPlan} from './cockpit-marketing-platform';
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { BrowserOriginalsRequired } from './cockpit-browser-originals';
import { sameStyle } from './cockpit-hero-style';
import { heroCategory } from './cockpit-hero-copy';
import type { Commerce } from './cockpit-commerce';
import { digest, directoryInfo, fail } from './cockpit-catalog';
import type { Job, Listing, Product } from './cockpit-commerce-types';
import {
  applyContent,
  contentReuseStats,
  type SharedHeroMeta,
  type SharedDetailMeta,
  emptyContent,
  ensureDefaultCover,
  ensureTitleCoversHosts,
  projectTitles,
  prepareHostContent,
  retainHostContent,
  newLibraryImages,
  reviewContent,
  linkHeroStyle,
  type LinkContent,
  type ContentContext,
} from './cockpit-phase-content';
import {
  autoAssembleSpec,
  priceGrid,
  priceImpact,
  validatePricing,
  type GridInput,
  type Grid,
  type RowEdit,
  type Pricing,
} from './cockpit-phase-price';
import { assertVersion, nameOf, type StoreSettings, type GroupConfig } from './cockpit-phase-settings';
import { shopChannels } from './cockpit-publish-simulation';
import { publishProgress } from './cockpit-publish';
import { afterVoucher } from './cockpit-publish-matrix';
import { marketSnapshot } from './cockpit-publish-platform';
import { paramStatus } from './cockpit-phase-catalog';
import { resolveCategory } from './cockpit-phase-categories';
import type { PriceQuote } from './cockpit-phase-price';
import type { ShopInventorySnapshot } from './cockpit-shop-catalog';

type Review = ReturnType<typeof reviewContent>;
export function specProductIds(spec: GridInput): string[] {
  return [
    ...spec.mains,
    ...(spec.accessories ?? []),
    ...(spec.bundles?.flat() ?? []),
    ...(spec.models?.flatMap(model => [model.main, ...model.parts]) ?? []),
    ...(spec.matrix?.cells.flatMap(cell => [cell.main, cell.imageMain].filter((v): v is string => !!v)) ?? []),
  ];
}
type Issue = { key: string; step: string; message: string; action: string; keys?: string[]; blocking?: boolean };
type Snapshot = {
  dimension?: Listing['dimension'];
  dimensionLabel?: string;
  dimensionEstimated?: boolean;
  grid: Grid;
  review: Review;
  group: GroupConfig;
  promotionMode?: 'original' | 'auto';
  campaignSelection?: MarketingPlan[];
  coupons: StoreSettings['coupons'];
  discount: StoreSettings['discounts'][number] | null;
  style: StoreSettings['style'];
  pricing?: Pricing;
  issues: Issue[];
  shopMatch?: LinkShopMatch;
  platform?: { brandId: number; shippingDays: null; logistics: { id: number; name: string }[] };
};
type Preparation = {
  token: string;
  state: 'pending' | 'failed';
  seed?: boolean;
  refresh: boolean;
  hosts: string[];
  images?: string[];
  missingOriginals?: string[];
  /** Plain Chinese reason shown next to the retry button. */
  error?: string;
};
type Link = {
  id: string;
  targetShopId?: string;
  targetShopName?: string;
  name: string;
  autoName?: boolean;
  autoCandidateKey?: string;
  groupId: string;
  revision: number;
  spec: GridInput;
  content: LinkContent;
  preparation?: Preparation;
  frozen?: Snapshot;
  campaignSelection?: MarketingPlan[];
};
type Payload = Record<string, any>;
const voucherIssue = (message: string): Issue => ({key: 'shopVouchers', step: 'review', action: '重新读取店铺券', message});
const labels = { ready: '可上架', todo: '待补资料', running: '上架中', live: '在售', failed: '出错待处理' };
const own = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);
const isCardProduct = (p: Pick<Product, 'name' | 'category' | 'family'>) =>
  /内存卡|memory card|micro sd/i.test([p.name, p.category, p.family].join(' '));
function catalogCandidateKey(product: Pick<Product, 'name' | 'category' | 'family'>,
  role: string, code: string, businessLine?: string) {
  if (role === '配件') return isCardProduct(product) ? '__accessory_cards__' : 'acc:' + code;
  return (businessLine === '收纳家居' ? artworkFamily(product.family || '') : (product.family || '').trim()) || code;
}
function defaultLinkName(hosts: Product[]) {
  const first = hosts[0];
  if (!first) return '新建链接';
  if (hosts.length === 1) return first.name;
  if (hosts.every(isCardProduct)) return '内存卡';
  if (!first.family || hosts.some(p => p.family !== first.family)) {
    const distinct = [...new Set(hosts.map(p => (p.family || p.name).trim()).filter(Boolean))];
    if (distinct.length <= 1) return first.name;
    const head = distinct.slice(0, 3).join(' + ');
    return distinct.length > 3 ? `${head} 等 ${distinct.length} 款` : head;
  }
  const tokens = hosts.map(p => p.name.match(/[a-z\d]+|[^a-z\d]/gi) || []);
  const shared: string[] = [];
  for (const [index, token] of tokens[0].entries()) {
    if (!tokens.every(parts => parts[index]?.toLowerCase() === token.toLowerCase())) break;
    shared.push(token);
  }
  const tail: string[] = [];
  for (let n = 1; tokens.every(parts => parts.length - n >= shared.length); n++) {
    const token = tokens[0].at(-n)!;
    if (!tokens.every(parts => parts.at(-n)?.toLowerCase() === token.toLowerCase())) break;
    tail.unshift(token);
  }
  const base = [shared.join('').replace(/[\s(/（【、·_-]+$/u, ''), tail.join('').replace(/^[\s)/）】、·_-]+/u, '')];
  return base.filter(Boolean).join(' ') || directoryInfo(first.family).name;
}
const range = (values: number[]) => (values.length ? [Math.min(...values), Math.max(...values)] : []);
function applyBuyerPrices(grid: Grid, terms: StoreSettings['coupons'], atOriginal: boolean) {
  grid.warnings = grid.warnings.filter(w => w.code !== 'voucherLoss');
  for (const row of grid.rows) {
    const price = atOriginal ? row.original : row.promo;
    const final = Math.min(price, ...terms.map(v => afterVoucher(price, v)));
    if (row.final === final) continue;
    row.final = final;
    const cost = row.margin === null ? null : (1 - row.fee - row.margin / 100) * row.promo;
    row.marginAfter = cost === null || final <= 0 ? null : (1 - row.fee - cost / final) * 100;
  }
  const affected = grid.rows.filter(r => r.enabled && r.margin !== null && r.margin >= 0 && r.marginAfter !== null && r.marginAfter < 0);
  if (affected.length) grid.warnings.push({
    code:'voucherLoss', step:'price', message:'用券后亏本', action:'查看规格', keys:affected.map(r => r.key),
  });
}
function checkToken(expected: string, token: unknown) {
  if (token !== expected) throw new ConflictException('影响范围已变化，请重新预览');
}
function linkIds(ids: unknown): string[] {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 200 ||
    ids.some((id) => typeof id !== 'string') ||
    new Set(ids).size !== ids.length
  )
    return fail('请选择 1 到 200 条不同的链接');
  return ids;
}

type LinkReadBatch = {
  allProducts: Product[];
  byCode: Map<string, Product>;
  listingByCode: Map<string, Product>;
  quotes: PriceQuote[];
  inv: ShopInventorySnapshot | undefined;
  shopName: string;
  shopWeights: Record<string, { weight: number | null; shopName?: string; itemId?: number }>;
  matchPrecomputed: LinkMatchPrecomputed;
};

function shopSkuDefault(config: StoreSettings) {
  return config.skuConfig?.mode === 'generic' ? undefined : config.skuConfig;
}

export class PhaseLinks {
  constructor(private s: Commerce) {}
  private preparing = new Map<string, Promise<void>>();
  private aiCalls = new Map<string, Promise<unknown>>();
  private stopped = false;
  private usageCache?: { token: string; counts: Map<string, number>; draftCounts: Map<string, number> };
  private publishedParamsCache?: { token: string; map: Map<string, Record<string, string>> };

  stopPreparation() {
    this.stopped = true;
  }
  resumePreparation() {
    for (const shop of this.knownShops()) {
      for (const link of this.records(shop)) {
        if (link.preparation?.state === 'pending') this.startPreparation(link.id, shop);
      }
    }
  }
  async waitForPreparation(id: string) {
    while (this.preparing.has(id)) await this.preparing.get(id);
  }
  private startPreparation(id: string, shop = this.s.shop) {
    if (this.stopped || this.preparing.has(id)) return;
    const task = this.runPreparation(id, shop)
      .catch(() => console.error('链接内容准备任务暂时无法读取'))
      .finally(() => this.preparing.delete(id));
    this.preparing.set(id, task);
  }
  private async runPreparation(id: string, shop = this.s.shop) {
    // An edit during preparation can replace the inputs. Finish only the newest job.
    while (!this.stopped) {
      await new Promise<void>(resolve => setImmediate(resolve));
      if (this.stopped) return;
      const kind = this.kindFor(shop);
      const link = this.s.db.get<Link>(kind, id);
      const job = link?.preparation;
      if (!link || job?.state !== 'pending' || link.frozen) return;
      let result: LinkContent | undefined;
      let missingOriginals: string[] | undefined;
      let failure: string | undefined;
      try {
        result = await prepareHostContent(link.content, this.context(link, this.s.settingsFor(shop).read(), shop), job);
      } catch (error) {
        if (error instanceof BrowserOriginalsRequired) {
          const response = error.getResponse() as {assets: {hash: string}[]};
          missingOriginals = response.assets.map(asset => asset.hash);
          failure = '需要先读取商品原图';
        } else if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) failure = error.message.slice(0, 120);
      }
      if (this.stopped) return;
      const current = this.s.db.get<Link>(kind, id);
      if (!current || current.frozen || !current.preparation) return;
      if (current.preparation.token !== job.token) continue;
      if (result) {
        current.content = result;
        delete current.preparation;
      } else {
        current.preparation.state = 'failed';
        current.preparation.missingOriginals = missingOriginals;
        current.preparation.error = failure;
      }
      // Content writes wait for preparation. Specification and price edits can continue.
      this.s.db.put(kind, id, current);
      return;
    }
  }
  private cachedAi<T>(key: string, run: () => Promise<T>, shop = this.s.shop): Promise<T> {
    const [scope, hash] = key.split(':');
    const mode = this.s.simulated ? '/simulation' : '/live';
    const localKind = 'phase-content-ai/' + shop + mode;
    const shared = ['identify', 'outline', 'copy'].includes(scope);
    const kind = shared ? 'phase-content-ai/shared' + mode : localKind;
    const item = this.s.db.get<{result: T}>(kind, hash);
    if (item) return Promise.resolve(item.result);
    if (shared) {
      const legacy = this.s.db.get<{result: T}>(localKind, hash);
      if (legacy) {
        this.s.db.put(kind, hash, legacy);
        return Promise.resolve(legacy.result);
      }
    }
    const cacheKey = kind + ':' + hash;
    const previous = this.aiCalls.get(cacheKey);
    if (previous) return previous as Promise<T>;
    const next = run().then(result => {
      if (!this.stopped) this.s.db.put(kind, hash, {result});
      return result;
    }).finally(() => this.aiCalls.delete(cacheKey));
    this.aiCalls.set(cacheKey, next);
    return next;
  }
  private kindFor(shop = this.s.shop) {
    return 'phase-link/' + (shop || this.s.shop);
  }
  private knownShops() {
    const set = new Set<string>([this.s.shop]);
    if (this.s.simulated) set.add('sim-ph-2');
    for (const shopId of this.s.db.keys('shop-inventory')) {
      if (shopId) set.add(shopId);
    }
    for (const shopId of this.s.db.keys('phase-config')) set.add(shopId);
    return [...set];
  }
  private records(shop = this.s.shop) {
    return this.s.db.list<Link>(this.kindFor(shop));
  }
  private record(id: string, shop = this.s.shop, allProducts?: Product[]) {
    const link = this.s.db.get<Link>(this.kindFor(shop), id) || fail('链接不存在');
    if (link.targetShopId && link.targetShopId !== shop) fail('该草稿已绑定其他目标店铺，不能跨店操作');
    if (!link.frozen && link.autoName === undefined) {
      const products = allProducts ?? this.s.catalog.products();
      const hosts = link.spec.mains.flatMap(code => products.find(p => p.code === code) || []);
      link.autoName = link.name === (hosts[0]?.name ?? '新建链接');
      if (link.autoName) link.name = defaultLinkName(hosts);
    }
    return link;
  }
  private put(l: Link, shop = this.s.shop) {
    l.targetShopId ??= shop;
    l.targetShopName ??= this.s.heroBrandFor(shop);
    l.revision++;
    this.s.db.put(this.kindFor(shop), l.id, l);
  }
  private job(id: string) {
    return this.s.db.get<Job>('job', id);
  }
  publishedParametersMap(): Map<string, Record<string, string>> {
    const token = this.s.db.stateToken();
    if (this.publishedParamsCache?.token === token) return this.publishedParamsCache.map;
    const map = new Map<string, Record<string, string>>();
    for (const shop of this.knownShops()) {
      for (const link of this.records(shop)) {
        if (!link.frozen || link.spec.mains.length !== 1) continue;
        if (this.job(link.id)?.status !== 'done') continue;
        const productId = link.spec.mains[0];
        let facts = map.get(productId);
        if (!facts) {
          facts = Object.create(null) as Record<string, string>;
          map.set(productId, facts);
        }
        for (const attr of link.frozen.review.requiredAttributes || [])
          if (attr.value) facts[attr.label || attr.key] = attr.value;
      }
    }
    this.publishedParamsCache = { token, map };
    return map;
  }
  publishedParameters(productId: string) {
    return { ...(this.publishedParametersMap().get(productId) || {}) };
  }
  private computeUsageCaches() {
    const token = this.s.db.stateToken();
    if (this.usageCache?.token === token) return this.usageCache;
    const counts = new Map<string, number>();
    const draftCounts = new Map<string, number>();
    for (const shop of this.knownShops()) {
      for (const link of this.records(shop)) {
        const ids = new Set(specProductIds(link.spec));
        for (const id of ids) {
          counts.set(id, (counts.get(id) ?? 0) + 1);
          if (!link.frozen) draftCounts.set(id, (draftCounts.get(id) ?? 0) + 1);
        }
      }
    }
    this.usageCache = { token, counts, draftCounts };
    return this.usageCache;
  }
  usageCounts(): Map<string, number> {
    return this.computeUsageCaches().counts;
  }
  usage(productId: string) {
    return this.computeUsageCaches().counts.get(productId) ?? 0;
  }
  draftUsage(productId: string) {
    return this.computeUsageCaches().draftCounts.get(productId) ?? 0;
  }
  private createReadBatch(shop: string): LinkReadBatch {
    const allProducts = this.s.catalog.products();
    const byCode = new Map(allProducts.map((p) => [p.code, p]));
    const listingByCode = new Map<string, Product>();
    const quotes = this.s.catalog.quotes();
    const inv = this.s.shopInventory(shop);
    const shopName = this.s.heroBrandFor(shop);
    const catalogMatches = this.s.shopCatalogMatches(shop);
    const matchPrecomputed: LinkMatchPrecomputed = {
      byCode,
      productMatches: catalogMatches,
      allShopSkus: indexShopSkus(inv),
    };
    const shopWeights: Record<string, { weight: number | null; shopName?: string; itemId?: number }> = {};
    for (const [code, m] of Object.entries(catalogMatches)) {
      if (m.referenceWeight != null && m.referenceWeight > 0) {
        shopWeights[code] = { weight: m.referenceWeight, shopName: m.shopName, itemId: m.matchedItems[0]?.itemId };
      }
    }
    return {
      allProducts,
      byCode,
      listingByCode,
      quotes,
      inv,
      shopName,
      shopWeights,
      matchPrecomputed: { byCode, productMatches: catalogMatches, allShopSkus: indexShopSkus(inv) },
    };
  }
  private listingProduct(code: string, batch?: LinkReadBatch): Product | undefined {
    if (batch) {
      const cached = batch.listingByCode.get(code);
      if (cached) return cached;
      const raw = batch.byCode.get(code);
      if (!raw) return undefined;
      const resolved = this.s.catalog.forListing(raw);
      batch.listingByCode.set(code, resolved);
      return resolved;
    }
    const raw = this.s.catalog.products().find((p) => p.code === code);
    return raw ? this.s.catalog.forListing(raw) : undefined;
  }
  private sharedMedia(): NonNullable<ContentContext['sharedMedia']> {
    const db = this.s.db;
    const heroKind = 'phase-shared-hero-bg';
    const detailKind = 'phase-shared-detail';
    const indexKind = 'phase-shared-detail-index';
    type HeroRecord = SharedHeroMeta & { imageKey: string; createdAt: string };
    type DetailRecord = SharedDetailMeta & { imageKey: string; createdAt: string };
    const indexKey = (code: string, white: string, region: string) => digest(JSON.stringify([code, white, region]));
    const detail = (key: string) => {
      const entry = db.get<DetailRecord>(detailKind, key);
      if (!entry || !db.has('phase-shared-image', entry.imageKey)) return undefined;
      const { imageKey, ...meta } = entry;
      return { ...meta, image: imageKey };
    };
    return {
      hasSharedHeroBg: key => {
        const entry = db.get<HeroRecord>(heroKind, key);
        return !!entry && db.has('phase-shared-image', entry.imageKey);
      },
      getSharedHeroBg: key => {
        const entry = db.get<HeroRecord>(heroKind, key);
        return entry && this.s.generated(entry.imageKey);
      },
      saveSharedHeroBg: async (key, bytes, meta) => {
        const imageKey = await this.s.saveSharedImage(bytes);
        db.put(heroKind, key, { ...meta, imageKey, createdAt: new Date().toISOString() });
      },
      getSharedDetail: detail,
      saveSharedDetail: async (key, bytes, meta, primary) => {
        const imageKey = await this.s.saveSharedImage(bytes);
        if (primary) db.transaction(() => {
          db.put(detailKind, key, { ...meta, imageKey, createdAt: new Date().toISOString() });
          const index = indexKey(meta.productCode, meta.whiteHash, meta.region);
          const keys = db.get<string[]>(indexKind, index) ?? [];
          if (!keys.includes(key)) db.put(indexKind, index, [...keys, key]);
        });
        return imageKey;
      },
      listSharedDetails: (code, white, region) => (db.get<string[]>(indexKind, indexKey(code, white, region)) ?? [])
        .map(detail).filter(entry => entry !== undefined),
    };
  }
  private context(l: Link, c: StoreSettings, shop = this.s.shop, batch?: LinkReadBatch): ContentContext {
    const catalog = this.s.catalog;
    const all = batch ? batch.allProducts : catalog.products();
    const hosts = l.spec.mains.map((id) => {
      if (batch) return this.listingProduct(id, batch) || fail('主商品不存在');
      const raw = all.find((p) => p.code === id);
      return raw ? catalog.forListing(raw) : fail('主商品不存在');
    });
    return {
      region: this.s.shopRegionFor(shop),
      platform: this.s.platform(shop),
      live: !this.s.simulated,
      ai:this.s.ai,
      cachedAi: (key, run) => this.cachedAi(key, run, shop),
      sharedMedia: this.sharedMedia(),
      plannerReady:this.s.aiStatus().planner,
      cachedAttributes:(id)=>this.s.db.get('phase-attributes-v2/'+shop,String(id)) ?? this.s.db.get('phase-attributes/'+shop,String(id)),
      rememberAttributes:(id,attrs)=>this.s.db.put('phase-attributes-v2/'+shop,String(id),attrs),
      hosts,
      hasAccessories: Boolean(
        (l.spec.accessories?.length || 0) + (l.spec.models?.length || 0) + (l.spec.bundles?.length || 0) > 0,
      ),
      style: c.style,
      heroStyle: this.s.heroStyle(c.style),
      heroBrand: batch?.shopName ?? this.s.heroBrandFor(shop),
      heroLogo: selection => this.s.heroStyles.logoImage(selection),
      heroCopy: (product, preferred, strategy) => this.s.heroCopy.get(product, preferred, strategy),
      heroRender: args => this.s.heroStyles.renderCover(args),
      titlePrefix: c.titlePrefix,
      requiredThemes: c.requiredThemes,
      learned: c.learned,
      raw: (a) => this.s.catalog.raw(a),
      requireOriginals: (keys) => this.s.catalog.requireOriginals(keys),
      image:(id)=>this.s.asset(id),
      saveImage: (b) => this.s.saveImage(b),
    };
  }
  private grid(l: Link, c: StoreSettings, shop = this.s.shop, batch?: LinkReadBatch) {
    c = linkConfig(c,l.campaignSelection);
    const terms = this.s.settingsFor(shop).terms(c);
    const inv = batch ? batch.inv : this.s.shopInventory(shop);
    let shopWeights: Record<string, { weight: number | null; shopName?: string; itemId?: number }>;
    if (batch) {
      shopWeights = batch.shopWeights;
    } else {
      const catalogMatches = this.s.shopCatalogMatches(shop);
      shopWeights = {};
      for (const [code, m] of Object.entries(catalogMatches)) {
        if (m.referenceWeight != null && m.referenceWeight > 0) {
          shopWeights[code] = { weight: m.referenceWeight, shopName: m.shopName, itemId: m.matchedItems[0]?.itemId };
        }
      }
    }
    const grid = priceGrid(
      batch ? batch.allProducts : this.s.catalog.products(),
      { ...l.spec, skuConfig: l.spec.skuConfig === undefined ? shopSkuDefault(c) : l.spec.skuConfig },
      c.pricing,
      batch ? batch.quotes : this.s.catalog.quotes(),
      terms,
      { shopWeights, shopStyle: inv?.skuStyle },
    );
    if (c.defaultPromotion.mode === 'original' || c.defaultPromotion.discountId === null) applyBuyerPrices(grid, terms, true);
    for (const option of grid.tiers[0]?.options ?? []) {
      if (option.composition) this.s.rememberModelPhoto(option.image,option.composition);
    }
    return grid;
  }
  private snapshot(l: Link, c: StoreSettings, shop = this.s.shop, batch?: LinkReadBatch): Snapshot {
    const settings = this.s.settingsFor(shop);
    if (l.frozen) {
      const frozen = structuredClone(l.frozen);
      frozen.group = settings.group(c, l.groupId);
      frozen.promotionMode ??= 'auto';
      // Current shop-wide coupons apply independently of the frozen discount and product voucher.
      // Keep the submitted membership and all readback receipts intact.
      const now = Date.now()/1000;
      const currentShop = settings.terms(c).filter(v => v.scope === 'shop' && v.platformId);
      const productVouchers = frozen.coupons.filter(v => v.scope !== 'shop').map(v => c.coupons.find(x => x.id === v.id) ?? v);
      const terms = [...currentShop, ...productVouchers.filter(v => !v.disabledReason && v.start <= now && v.end > now)];
      applyBuyerPrices(frozen.grid, terms, !frozen.discount);
      return frozen;
    }
    const grid = this.grid(l, c, shop, batch);
    c = linkConfig(c,l.campaignSelection);
    const campaignSelection = l.campaignSelection ?? inheritedCampaigns(c);
    const group = settings.group(c, l.groupId),
      coupons = settings.publishVouchers(c);
    const ctx = this.context(l, c, shop, batch);
    projectTitles(l.content, ctx);
    const review = reviewContent(l.content, ctx);
    const issues: Issue[] = grid.issues.map(({ code, ...i }) => ({ key: code, ...i }));
    const market = this.s.simulated ? {
      count:50, ratio:5, optionMax:40, logistics:shopChannels.filter((c)=>c.enabled).map((c)=>({id:c.logistics_channel_id,name:c.logistics_channel_name})), error:undefined,
    } : this.s.market(review.category.id || 0, shop);
    if (review.category.id && !this.s.simulated && (!market || market.error))
      issues.push({key:'market',step:'review',message:market?.error || '店铺发布限制待读取',action:'刷新店铺资料'});
    const active = grid.rows.filter((r) => r.enabled);
    const selected = new Set(active.flatMap((r) => [r.main, ...r.parts]));
    const specified = new Set(specProductIds(l.spec));
    const catalogProducts = batch ? batch.allProducts : this.s.catalog.products();
    for (const p of catalogProducts) {
      if (p.archived && specified.has(p.code))
        issues.push({key: 'stoppedProduct', step: 'spec', message: p.name + ' 已停用', action: '去调整规格', keys: [p.code]});
    }
    if (l.preparation) issues.push({
      key: 'contentPreparation', step: l.preparation.refresh ? 'hero' : 'detail',
      action: '查看内容准备',
      message: l.preparation.state === 'pending' ? '正在准备链接内容' : '链接内容准备未完成',
    });
    for (const p of catalogProducts.filter((p) => selected.has(p.code))) {
      const resolved = batch ? (this.listingProduct(p.code, batch) ?? p) : this.s.catalog.forListing(p);
      if (p.role !== '配件' && paramStatus(resolved) !== 'confirmed')
        issues.push({
          key: 'parameters',
          step: 'spec',
          blocking: false,
          keys: [p.code],
          message: p.name + '参数待确认',
          action: '核对参数',
        });
    }
    if (active.some((r) => !(Number(r.weight) > 0)))
      issues.push({ key: 'weight', step: 'spec', message: '缺少有效包裹重量', action: '填写重量' });
    else if (active.some((r) => r.weightEstimated)) {
      const sample = active.find((r) => r.weightEstimated)!;
      issues.push({
        key: 'weightEstimated',
        step: 'spec',
        blocking: false,
        message: `包裹重量 ${sample.weight} kg · ${sample.weightLabel}，建议核对（可直接修改）`,
        action: '核对重量',
      });
    }
    if (
      new Set(active.map((r) => r.sku)).size !== active.length ||
      active.some((r) => r.sku.length > 100 || r.options.some((o) => market?.optionMax && o.length > market.optionMax))
    )
      issues.push({ key: 'sku', step: 'spec', message: '规格名称过长或编码重复', action: '调整规格' });
    const shopMatch = matchLinkToShop(
      grid.rows,
      catalogProducts,
      batch ? batch.inv : this.s.shopInventory(shop),
      this.s.db,
      shop,
      batch ? batch.shopName : this.s.heroBrandFor(shop),
      batch
        ? batch.matchPrecomputed
        : { productMatches: this.s.shopCatalogMatches(shop) },
    );
    const conflictRows = active.filter((r) => shopMatch.rows[r.key]?.skuConflict);
    if (conflictRows.length) {
      issues.push({
        key: 'shopSkuConflict',
        step: 'spec',
        keys: conflictRows.map((r) => r.key),
        message: `目标店铺已有相同货号（${conflictRows.slice(0, 3).map((r) => r.sku).join('、')}），请调整货号`,
        action: '调整货号',
      });
    }
    if (shopMatch.listingAction === 'already_listed') {
      issues.push({
        key: 'alreadyListed',
        step: 'spec',
        message: `${shopMatch.shopName} 已有在售链接 #${shopMatch.matchedItemId}，所选 ${shopMatch.onSaleModelCount} 个规格均已在售，不能重复新建`,
        action: '查看在售规格',
      });
    } else if (shopMatch.listingAction === 'append_models') {
      issues.push({
        key: 'existingLinkAppend',
        step: 'spec',
        message: `${shopMatch.shopName} 已有在售链接 #${shopMatch.matchedItemId}（${shopMatch.onSaleModelCount} 个规格已在售，${shopMatch.newModelCount} 个待补），当前仅支持新建链接，已阻止重复建品`,
        action: '核对缺失规格',
      });
    }
    if (market?.count && active.length > market.count)
      issues.push({key:'marketLimit',step:'spec',message:
        '已选 '+active.length+' 个规格，店铺最多允许 '+market.count+' 个。还需减少 '+(active.length-market.count)+' 个。',action:'选择套餐'});
    if (market?.ratio && active.length) {
      for (const k of ['original','promo'] as const) {
        const prices=active.map(row=>row[k]);
        const low=Math.min(...prices), high=Math.max(...prices);
        if (high>market.ratio*low)
          issues.push({key:'marketRatio',step:'price',message: (k==='promo'?'折扣价':'原价')+
            (low<=0?'有价格未填，请先补齐。':'最低 ₱'+low+'，最高 ₱'+high+'。最高价不能超过最低价的 '+market.ratio+' 倍。'),action:'调整价格'});
      }
    }
    issues.push(...review.issues);
    const hasCjk = (v?: string) => !!v && /[\u3400-\u9fff]/.test(v);
    if (
      grid.tiers.some((t) => hasCjk(t.name)) ||
      active.some((r) => r.options.some((opt) => hasCjk(opt)))
    ) {
      issues.push({
        key: 'cjkOption',
        step: 'spec',
        message: '买家可见的规格名含中文，菲律宾站点请改为英文后再上架',
        action: '改规格名',
      });
    }
    if (hasCjk(review.title) || hasCjk(review.description)) {
      issues.push({
        key: 'cjkText',
        step: 'title',
        message: '商品标题或英文详情描述含中文，请改为英文后再上架',
        action: '去改文案',
      });
    }
    const promotionMode = c.defaultPromotion.mode;
    const discount = promotionMode === 'auto' ? c.discounts.find(d => d.id === c.defaultPromotion.discountId) ?? null : null;
    if (discount && discount.end <= Date.now() / 1000)
      issues.push({
        key: 'discount',
        step: 'activity',
        message: '折扣活动已结束',
        action: '去选折扣活动',
      });
    for (const plan of campaignSelection.filter(p => p.kind !== 'discount')) {
      const ended = plan.end !== undefined && plan.end <= Date.now()/1000;
      const disabled = plan.kind === 'voucher' && c.coupons.find(v => v.id === plan.id || v.platformId === plan.id)?.disabledReason;
      if (ended || disabled) issues.push({key:'campaign',step:'activity',message:(plan.name || '活动') + ' · ' +
        (disabled || '已结束'),action:'调整活动'});
    }
    if (c.voucherReadError) issues.unshift(voucherIssue(c.voucherReadError));
    const platform = {
      brandId: 0,
      shippingDays: null,
      logistics: market?.logistics ?? [],
    };
    const activeHosts = active.length
      ? [...new Set(active.map((r) => r.main))]
          .map((code) => ctx.hosts.find((p) => p.code === code))
          .filter((p): p is Product => !!p)
      : ctx.hosts;
    const single = active.length === 1 && !active[0].parts.length
      ? ctx.hosts.find(p=>p.code===active[0].main) : undefined;
    const singleUnfolded = single && productUnfoldedDimensions(single);
    const singleDim = single && packageDimensions(single);
    const resolvedDim = singleUnfolded
      ? { dimension: singleUnfolded, estimated: false, label: '产品尺寸' }
      : singleDim
        ? { dimension: singleDim, estimated: false, label: '参数表尺寸' }
        : resolvePackageDimensions(activeHosts, catalogProducts);
    const dimension = resolvedDim?.dimension;
    return { grid, review, group, coupons, discount, promotionMode, campaignSelection, style: c.style, dimension,
      dimensionLabel: resolvedDim?.label, dimensionEstimated: resolvedDim?.estimated,
      pricing: c.pricing, issues, shopMatch, platform };
  }
  async display(id: string, shop = this.s.shop) {
    await this.s.settingsFor(shop).ensureVouchers();
    if (!this.s.simulated) {
      const view = this.detail(id, shop);
      if (!view.readOnly) await this.s.refreshMarket(view.review.category.id || 0, shop);
    }
    return this.detail(id, shop);
  }
  async displayList(q: Record<string, string>, shop = this.s.shop) {
    await this.s.settingsFor(shop).ensureVouchers();
    if (!this.s.simulated) {
      const c = this.s.settingsFor(shop).read();
      const byCode = new Map(this.s.catalog.products().map((p) => [p.code, p]));
      const categories = new Set<number>();
      for (const l of this.records(shop)) {
        if (l.frozen) continue;
        const host = byCode.get(l.spec.mains[0]);
        const catId = resolveCategory(
          l.content.leaves,
          l.content.candidates,
          host?.category || '',
          c.learned,
          l.content.categoryId,
        ).id;
        if (catId) categories.add(catId);
      }
      if (categories.size) {
        await Promise.all([...categories].map((category) => this.s.refreshMarket(category, shop)));
      }
    }
    return this.list(q, shop);
  }
  liveDetails(shop = this.s.shop) {
    return this.records(shop)
      .filter((l) => l.frozen && this.job(l.id)?.status === 'done')
      .map((l) => this.detail(l.id, shop));
  }
  detail(id: string, shop = this.s.shop, batch?: LinkReadBatch) {
    const l = this.record(id, shop, batch?.allProducts),
      c = this.s.settingsFor(shop).read(),
      snap = this.snapshot(l, c, shop, batch),
      job = this.job(id);
    const hasBlocking = snap.issues.some((issue) => issue.blocking !== false);
    const state = job
      ? job.status === 'done'
        ? 'live'
        : job.status === 'failed'
          ? 'failed'
          : 'running'
      : hasBlocking
        ? 'todo'
        : 'ready';
    // These records were freshly deserialized. Project acknowledged online edits for display;
    // the persisted publish snapshot and its receipts remain the original submission.
    if (job?.status === 'done' && job.item) {
      const history =
        this.s.db.get<{
          history: {
            what: string;
            n: number;
            at: number;
            after: { remote: string; picture?: string; point?: string };
          }[];
        }>('optimization/' + shop + '/state', String(job.item))?.history || [];
      for (const edit of history) {
        if (edit.what === 'title') {
          l.content.title = snap.review.title = edit.after.remote;
          l.content.words = edit.after.remote.split(/\s+/);
        } else if (edit.after.picture && snap.review.hero) {
          const image = edit.after.picture.replace(/^\/api\/v1\/cockpit\/commerce\/images\//, '');
          const previous = l.content.versions.find((v) => v.image === image);
          const hero = {
            ...(previous || snap.review.hero),
            method: previous?.method || ('ai' as const),
            image,
            point: edit.after.point || previous?.point || l.content.point,
            version: edit.n,
            date: new Date(edit.at).toISOString(),
          };
          l.content.versions.push(hero);
          l.content.selectedVersion = hero.version;
          l.content.point = hero.point;
          snap.review.hero = hero;
          snap.review.images = [image, ...snap.review.images.slice(1)];
        }
      }
      if (history.length) {
        snap.review.titleLength = Array.from(snap.review.title).length;
      }
    }
    const rows = snap.grid.rows.filter((r) => r.enabled);
    if (!l.frozen && l.preparation?.state === 'pending') this.startPreparation(id, shop);
    const steps = ['spec', 'price', 'hero', 'detail', 'title', 'activity', 'review'].map((step) => ({
      step,
      ready: !(l.preparation && (step === 'detail' || (l.preparation.refresh && ['hero', 'title'].includes(step)))) &&
        !snap.issues.some((i) => i.blocking !== false && (i.step === step || step === 'review')),
    }));
    const targetShopId = l.targetShopId || shop;
    const targetShopName = l.targetShopName || (batch && targetShopId === shop ? batch.shopName : this.s.heroBrandFor(targetShopId));
    const inv = batch && targetShopId === shop ? batch.inv : this.s.shopInventory(targetShopId);
    const catalogProducts = batch ? batch.allProducts : this.s.catalog.products();
    return {
      id: l.id,
      targetShopId,
      targetShopName,
      shopSkuStyle: inv?.skuStyle ?? null,
      name: l.name,
      revision: l.revision,
      groupId: l.groupId,
      spec: l.spec,
      content: l.content,
      autoCandidateKey: l.autoCandidateKey,
      reuseStats: contentReuseStats(l.content, this.context(l, c, shop, batch)),
      preparation: l.preparation ? {state: l.preparation.state, refresh: l.preparation.refresh, error: l.preparation.error ?? null} : null,
      newLibraryImages: l.frozen ? [] : newLibraryImages(l.content, catalogProducts.filter(p => l.spec.mains.includes(p.code))),
      heroSceneReady: (() => {
        const host = batch ? batch.byCode.get(l.spec.mains[0]) : catalogProducts.find(p => p.code === l.spec.mains[0]);
        return !!host && !!this.s.heroStyles.sceneId(snap.style.theme, heroCategory(host));
      })(),
      ...snap,
      warnings: snap.grid.warnings,
      activityEstimate: linkEstimate(l.name, snap.grid.rows, snap.campaignSelection ?? [],
        snap.coupons.filter(v => v.scope === 'shop'), snap.pricing ?? c.pricing),
      firstIssue: snap.issues.find((issue) => issue.blocking !== false) || null,
      reminders: snap.issues.filter((issue) => issue.blocking === false),
      voucherReadError: c.voucherReadError,
      steps,
      status: state,
      statusName: labels[state],
      readOnly: !!l.frozen,
      progress: job ? publishProgress(job) : null,
      // Campaign membership belongs to this link; historical group moves have their own verified receipts.
      activities: job?.item ? {
        itemId:job.item,
        discountId:job.move?.step === 'done' ? job.move.to.discountId : job.receipts?.discount?.id ?? null,
        productVoucherIds:(job.move?.step === 'done' ? job.move.vouchers : job.receipts?.vouchers ?? [])
          .filter(v => v.type === 2).map(v => v.id),
        ...(job.receipts?.gift ? {giftId:job.receipts.gift.id} : {}),
        ...(job.receipts?.addon ? {addonId:job.receipts.addon.id} : {}),
        needsReview:!!job.move && job.move.step !== 'done',
      } : null,
      receipts: job?.receipts,
      estimated: job?.estimated,
      move: job?.move,
      itemId: job?.item,
      summary: (() => {
        const selling = rows.filter((r) => !r.placeholder);
        const priceRows = selling.length ? selling : rows;
        return {
          atOriginal: snap.promotionMode === 'original' || !snap.discount,
          count: rows.length,
          thumbnail: snap.review.hero?.image || null,
          title: snap.review.title,
          original: [...new Set(range(rows.map((r) => r.original)))],
          promo: range(priceRows.map((r) => r.promo)),
          final: range(priceRows.map((r) => r.final)),
          margin: range(priceRows.flatMap((r) => (r.margin === null ? [] : [r.margin]))),
          marginAfter: range(priceRows.flatMap((r) => (r.marginAfter === null ? [] : [r.marginAfter]))),
          weight: rows.length ? Math.max(...rows.map((r) => r.weight || 0)) : null,
          weightEstimated: rows.some((r) => r.weightEstimated),
          weightLabel: rows[0]?.weightLabel || '',
        };
      })(),
    };
  }
  list(q: Record<string, string>, shop = this.s.shop) {
    const records = this.records(shop).filter((l) => !q.groupId || q.groupId === l.groupId);
    if (!records.length) return [];
    const batch = this.createReadBatch(shop);
    return records
      .map((l) => this.detail(l.id, shop, batch))
      .filter(
        (l) =>
          (!q.status || q.status === l.status || q.status === l.statusName || q.status === '全部') &&
          (!q.search ||
            (l.name + ' ' + l.summary.title).toLowerCase().includes(q.search.trim().toLowerCase())),
      )
      .map(
        ({
          id,
          targetShopId,
          targetShopName,
          name,
          revision,
          groupId,
          status,
          statusName,
          summary,
          shopMatch,
          preparation,
          progress,
          firstIssue,
          reminders,
          voucherReadError,
          warnings,
          readOnly,
          move,
        }) => ({
          id,
          targetShopId,
          targetShopName,
          name,
          revision,
          groupId,
          status,
          statusName,
          summary,
          shopMatch,
          preparation,
          progress,
          firstIssue,
          reminders,
          voucherReadError,
          warnings,
          readOnly,
          move,
        }),
      );
  }
  catalogCandidates(q: Record<string, string> = {}, shop = this.s.shop) {
    const views = this.s.catalog.list({});
    const allProducts = this.s.catalog.products();
    const byCode = new Map(allProducts.map((p) => [p.code, p]));
    const quotes = this.s.catalog.quotes();
    const existingLinks = this.records(shop);
    const coveredMainIds = new Set(existingLinks.flatMap((l) => l.spec.mains));
    const settings = this.s.settingsFor(shop);
    const c = settings.read();
    const terms = settings.terms(c);
    const inv = this.s.shopInventory(shop);
    const shopName = this.s.heroBrandFor(shop);
    const catalogMatches = this.s.shopCatalogMatches(shop);
    const matchPrecomputed: LinkMatchPrecomputed = {
      byCode,
      productMatches: catalogMatches,
      allShopSkus: indexShopSkus(inv),
    };
    const shopWeights: Record<string, { weight: number | null; shopName?: string; itemId?: number }> = {};
    for (const [code, m] of Object.entries(catalogMatches)) {
      if (m.referenceWeight != null && m.referenceWeight > 0) {
        shopWeights[code] = { weight: m.referenceWeight, shopName: m.shopName, itemId: m.matchedItems[0]?.itemId };
      }
    }
    const atOriginal = c.defaultPromotion.mode === 'original' || c.defaultPromotion.discountId === null;

    const readyViews = views.filter((v) => {
      if (v.archived) return false;
      if (q.allBusinessLines !== 'true' && !matchesBusinessLines(c.businessLines, v.businessLine)) return false;
      if (!hasVisualReady(v)) return false;
      if (v.cost == null) return false;
      const effectiveWeight = v.weight || v.resolvedWeight?.value || 0;
      if (!(effectiveWeight > 0)) return false;
      if (v.type === '主商品') {
        if (v.packFee == null) return false;
        if (v.paramStatus !== 'confirmed' || !Object.values(v.params || {}).some((val) => val.trim())) return false;
        if (!v.category || v.reviewReason || (v.scanNotes && v.scanNotes.length > 0)) return false;
        return true;
      }
      // Ready standalone accessories (e.g. memory cards, SIM card, cord, UPS)
      return v.type === '配件' && v.packFee != null && (v.storePrices?.normal ?? null) != null;
    });

    const grouped = new Map<string, typeof readyViews>();
    for (const v of readyViews) {
      const key = catalogCandidateKey(v, v.type, v.id, v.businessLine);
      const list = grouped.get(key) || [];
      list.push(v);
      grouped.set(key, list);
    }

    const result: {
      key: string;
      kind: 'main' | 'accessory';
      targetShopId: string;
      targetShopName: string;
      name: string;
      mains: string[];
      versions: string[];
      partialDraftCovered: boolean;
      groupId: string;
      category: string;
      hasLoss: boolean;
      shopMatch: ReturnType<typeof matchLinkToShop>;
      summary: {
        atOriginal: boolean;
        thumbnail: string | null;
        title: string;
        count: number;
        original: number[];
        promo: number[];
        final: number[];
        marginAfter: number[];
        weight: number | null;
        weightEstimated: boolean;
        weightLabel: string;
      };
    }[] = [];

    for (const [familyKey, members] of grouped) {
      if (members.every((m) => coveredMainIds.has(m.id))) continue;
      const hosts = members.map((m) => byCode.get(m.id)).filter((p): p is Product => !!p);
      if (!hosts.length) continue;
      const spec = autoAssembleSpec(hosts.map((h) => h.code), allProducts, quotes, c.pricing);
      const grid = priceGrid(allProducts, { ...spec, skuConfig: shopSkuDefault(c) }, c.pricing, quotes, terms, { shopWeights, shopStyle: inv?.skuStyle });
      if (atOriginal) applyBuyerPrices(grid, terms, true);
      const rows = grid.rows.filter((r) => r.enabled);
      const selling = rows.filter((r) => !r.placeholder);
      const priceRows = selling.length ? selling : rows;
      const shopMatch = matchLinkToShop(grid.rows, allProducts, inv, this.s.db, shop, shopName, matchPrecomputed);
      const groupId =
        c.groups.find((g) => g.id === hosts[0].catalogGroup)?.id ||
        c.groups.find((g) => g.name === hosts[0].category)?.id ||
        c.groups[0]?.id ||
        'default';
      const name = defaultLinkName(hosts);
      if (q.groupId && q.groupId !== groupId) continue;
      if (
        q.search &&
        ![name, hosts[0].category, ...members.map((m) => m.name)]
          .join(' ')
          .toLowerCase()
          .includes(q.search.trim().toLowerCase())
      )
        continue;
      result.push({
        key: familyKey,
        kind: hosts.every((h) => h.role === '配件') ? 'accessory' : 'main',
        targetShopId: shop,
        targetShopName: shopName,
        name,
        mains: hosts.map((h) => h.code),
        versions: members.map((m) => m.optionName || m.name),
        partialDraftCovered: members.some((m) => coveredMainIds.has(m.id)),
        groupId,
        category: hosts[0].category,
        hasLoss: grid.issues.some((i) => i.code === 'loss'),
        shopMatch,
        summary: {
          atOriginal,
          thumbnail: members[0].thumbnail?.hash ?? null,
          title: '',
          count: rows.length,
          original: [...new Set(range(rows.map((r) => r.original)))],
          promo: range(priceRows.map((r) => r.promo)),
          final: range(priceRows.map((r) => r.final)),
          marginAfter: range(priceRows.flatMap((r) => (r.marginAfter === null ? [] : [r.marginAfter]))),
          weight: rows.length ? Math.max(...rows.map((r) => r.weight || 0)) : null,
          weightEstimated: rows.some((r) => r.weightEstimated),
          weightLabel: rows[0]?.weightLabel || '',
        },
      });
    }
    return result;
  }
  private editable(id: string, revision: number, shop = this.s.shop) {
    const l = this.record(id, shop);
    assertVersion(revision, l.revision);
    if (l.frozen) throw new ConflictException('已提交上架的链接只能查看');
    return l;
  }
  private dismissedAutoKeys(shop: string) {
    return new Set(this.s.db.get<{ keys: string[] }>('phase-auto-dismissed', shop)?.keys ?? []);
  }
  private saveDismissedAutoKeys(shop: string, keys: Set<string>) {
    this.s.db.put('phase-auto-dismissed', shop, { keys: [...keys] });
  }
  dismissedAutoCount(shop = this.s.shop) {
    return this.dismissedAutoKeys(shop).size;
  }
  private candidateKeyFromMains(mains: string[]) {
    const codes = new Set(mains);
    const products = this.s.catalog.products().filter(product => codes.has(product.code));
    if (products.length !== codes.size) return undefined;
    const keys = new Set(products.map(product => catalogCandidateKey(product, product.role, product.code, inferBusinessLine(product))));
    return keys.size === 1 ? [...keys][0] : undefined;
  }
  syncCatalogDrafts(shop = this.s.shop, options?: { includeDismissed?: boolean }) {
    // A legacy settings record upgrades in its own transaction on read.
    const config = this.s.settingsFor(shop).read();
    const results = this.s.db.transaction(() => {
      const dismissed = this.dismissedAutoKeys(shop);
      const dismissedSize = dismissed.size;
      const createdIds: string[] = [];
      let skippedDismissed = 0, skippedListed = 0;
      for (const candidate of this.catalogCandidates({}, shop)) {
        if (candidate.shopMatch?.listingAction !== 'create_new') {
          skippedListed++;
          continue;
        }
        if (dismissed.has(candidate.key) && !options?.includeDismissed) {
          skippedDismissed++;
          continue;
        }
        const link = this.newDraft({ mains: candidate.mains, autoAssemble: true, groupId: candidate.groupId }, shop, randomUUID(), config);
        link.autoCandidateKey = candidate.key;
        this.put(link, shop);
        dismissed.delete(candidate.key);
        createdIds.push(link.id);
      }
      if (dismissed.size !== dismissedSize) this.saveDismissedAutoKeys(shop, dismissed);
      return { created: createdIds.length, createdIds, skippedDismissed, skippedListed, dismissedCount: dismissed.size };
    });
    for (const id of results.createdIds) this.startPreparation(id, shop);
    return results;
  }
  syncEnabledCatalogDraft(shop: string) {
    try {
      if (this.s.db.get<StoreSettings>('phase-config', shop)?.autoSyncCatalogDrafts === true) this.syncCatalogDrafts(shop);
    } catch (error) {
      console.warn('商品库草稿自动同步暂未完成', shop, error instanceof Error ? error.message : '未知错误');
    }
  }
  syncEnabledCatalogDrafts() {
    for (const shop of this.s.db.keys('phase-config')) this.syncEnabledCatalogDraft(shop);
  }
  async create(b: Payload, shop = this.s.shop) {
    const targetShop = typeof b.targetShopId === 'string' && b.targetShopId.trim() ? b.targetShopId.trim() : shop;
    if (targetShop !== shop) fail('草稿目标店铺与当前所选店铺不一致');
    if (b.requestId !== undefined && (typeof b.requestId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(b.requestId)))
      fail('新建请求编号无效');
    const id = b.requestId?.toLowerCase() || randomUUID();
    const kind = this.kindFor(targetShop);
    if (b.requestId && this.s.db.get<Link>(kind, id)) return this.detail(id, targetShop);
    const config = this.s.settingsFor(targetShop).read();
    const link = this.newDraft(b, targetShop, id, config);
    this.s.db.transaction(() => {
      if (this.s.db.has(kind, id)) return;
      this.put(link, targetShop);
      const dismissed = this.dismissedAutoKeys(targetShop);
      const key = dismissed.size ? this.candidateKeyFromMains(link.spec.mains) : undefined;
      if (key && dismissed.delete(key)) this.saveDismissedAutoKeys(targetShop, dismissed);
    });
    return this.detail(id, targetShop);
  }
  private newDraft(b: Payload, targetShop: string, id: string, c: StoreSettings) {
    if (!Array.isArray(b.mains) || !b.mains.length) fail('请先选主商品');
    const group = this.s.settingsFor(targetShop).group(c, b.groupId || 'default');
    const assembled =
      b.autoAssemble === true && b.models === undefined && b.accessories === undefined && b.matrix === undefined
        ? autoAssembleSpec(b.mains, this.s.catalog.products(), this.s.catalog.quotes(), c.pricing)
        : undefined;
    const spec: GridInput = assembled
      ? {
          ...assembled,
          ...(b.tierNames !== undefined ? { tierNames: b.tierNames } : {}),
          ...(b.original !== undefined ? { original: b.original } : {}),
          ...(b.overrides !== undefined ? { overrides: b.overrides } : {}),
          ...(b.skuConfig !== undefined ? { skuConfig: b.skuConfig } : {}),
        }
      : {
          mains: b.mains,
          ...(b.models !== undefined ? { models: b.models } : {}),
          ...(b.matrix !== undefined ? { matrix: b.matrix } : {}),
          ...(b.accessories !== undefined ? { accessories: b.accessories } : {}),
          ...(b.bundles !== undefined ? { bundles: b.bundles } : {}),
          ...(b.tierNames !== undefined ? { tierNames: b.tierNames } : {}),
          ...(b.original !== undefined ? { original: b.original } : {}),
          ...(b.overrides !== undefined ? { overrides: b.overrides } : {}),
          ...(b.skuConfig !== undefined ? { skuConfig: b.skuConfig } : {}),
        };
    const l: Link = {
      id,
      targetShopId: targetShop,
      targetShopName: this.s.heroBrandFor(targetShop),
      name: nameOf(b.name || '新建链接'),
      autoName: !b.name,
      groupId: group.id,
      revision: 0,
      spec,
      content: emptyContent(),
      preparation: {token: randomUUID(), state: 'pending', seed: true, refresh: true, hosts: spec.mains},
    };
    this.grid(l, c, targetShop);
    const ctx = this.context(l, c, targetShop);
    const createdIds = new Set(specProductIds(l.spec));
    if (ctx.hosts.some(p => p.archived) || this.s.catalog.products().some(p => p.archived && createdIds.has(p.code)))
      fail('停用商品不能用于新链接');
    if (l.autoName) l.name = defaultLinkName(ctx.hosts);
    if (!b.groupId) {
      const assigned = ctx.hosts[0].catalogGroup;
      l.groupId = c.groups.find(g => g.id === assigned)?.id ||
        c.groups.find(g => g.name === ctx.hosts[0].category)?.id || group.id;
    }
    return l;
  }
  // Only drafts that never reached Shopee can be deleted; listed or submitted links keep their records.
  remove(id: string, revision: number, shop = this.s.shop) {
    const l = this.editable(id, revision, shop);
    if (this.job(id)) throw new ConflictException('这条链接已提交过上架，不能删除');
    this.s.db.transaction(() => {
      const key = l.autoCandidateKey ?? this.candidateKeyFromMains(l.spec.mains);
      if (key) {
        const dismissed = this.dismissedAutoKeys(shop);
        dismissed.add(key);
        this.saveDismissedAutoKeys(shop, dismissed);
      }
      this.s.db.remove(this.kindFor(shop), l.id);
    });
    return { removed: l.id };
  }
  async edit(id: string, b: Payload, shop = this.s.shop) {
    const l = this.editable(id, b.revision, shop),
      c = this.s.settingsFor(shop).read();
    if (Object.keys(b).some((k) => !['revision', 'name', 'spec','campaignSelection','refreshHostContent','standaloneAdditions','shop','targetShopId'].includes(k))) fail('未知链接字段');
    if (b.campaignSelection === null) delete l.campaignSelection;
    else if (b.campaignSelection !== undefined) {
      const selection = await readSelection(b.campaignSelection, c, this.s.platform(shop));
      for (const plan of selection) if (plan.sub) plan.sub = await this.s.marketing.costed(plan.sub);
      // Platform reads above may take a while; reject if the link changed meanwhile.
      this.editable(id, b.revision, shop);
      l.campaignSelection = selection;
    }
    if (b.name !== undefined) {
      l.name = nameOf(b.name);
      l.autoName = false;
    }
    if (b.spec !== undefined) {
      if (
        !b.spec ||
        typeof b.spec !== 'object' ||
        Array.isArray(b.spec) ||
        Object.keys(b.spec).some(
          (k) => !['mains', 'accessories', 'bundles', 'models', 'matrix', 'stock', 'tierNames', 'original', 'skuConfig'].includes(k),
        )
      )
        fail('请核对规格字段');
      const old = l.spec.mains;
      if (b.standaloneAdditions !== undefined && typeof b.standaloneAdditions !== 'boolean')
        fail('请选择新增套餐的销售方式');
      const existing = b.standaloneAdditions ? new Set(this.grid(l, c, shop).rows.map(row=>row.key)) : null;
      const previous = new Set(specProductIds(l.spec));
      const previousHosts = this.context(l, c, shop).hosts;
      l.spec = { ...l.spec, ...b.spec };
      if (b.spec.skuConfig === null) delete l.spec.skuConfig;
      if (own(b.spec, 'matrix') && !b.spec.matrix) delete l.spec.matrix;
      if (l.spec.matrix && !own(b.spec, 'matrix')) {
        const addedAccessories =
          (own(b.spec, 'accessories') && (l.spec.accessories?.length ?? 0) > 0) ||
          (own(b.spec, 'models') && (l.spec.models?.length ?? 0) > 0) ||
          (own(b.spec, 'bundles') && (l.spec.bundles?.length ?? 0) > 0);
        if (addedAccessories) {
          delete l.spec.matrix;
        } else if (own(b.spec, 'mains') && JSON.stringify(old) !== JSON.stringify(l.spec.mains)) {
          const validMains = new Set(l.spec.mains);
          const surviving = l.spec.matrix.cells.filter(
            (cell) => (!cell.main || validMains.has(cell.main)) && (!cell.imageMain || validMains.has(cell.imageMain)),
          );
          const coveredMains = new Set(surviving.map((cell) => cell.main).filter((v): v is string => !!v));
          const hasNewMain = l.spec.mains.some((id) => !coveredMains.has(id));
          const tier1WithInStock = new Set(surviving.filter((cell) => cell.main && !cell.placeholder).map((cell) => cell.tier1));
          const cleaned = surviving.filter((cell) => tier1WithInStock.has(cell.tier1));
          if (!hasNewMain && tier1WithInStock.size >= 2 && cleaned.length > 0) {
            l.spec.matrix = { ...l.spec.matrix, cells: cleaned };
          } else {
            const selectedProducts = this.s.catalog.products().filter((p) => validMains.has(p.code));
            const rebuilt = autoAssembleSpec(l.spec.mains, selectedProducts, this.s.catalog.quotes(), c.pricing);
            if (rebuilt.matrix) l.spec.matrix = rebuilt.matrix;
            else delete l.spec.matrix;
          }
        }
      }
      const added = new Set(specProductIds(l.spec).filter(id=>!previous.has(id)));
      if (this.s.catalog.products().some(product=>product.archived && added.has(product.code)))
        fail('请选择未停用的商品');
      if (!own(b.spec, 'tierNames') && ['mains', 'accessories', 'bundles', 'models', 'matrix'].some((k) => own(b.spec, k)))
        delete l.spec.tierNames;
      const updated = this.grid(l, c, shop);
      if (existing) {
        // Newly added models sell exactly their fixed contents. Shared options stay opt-in.
        l.spec.overrides ??= {};
        for (const row of updated.rows) {
          if (!existing.has(row.key)) l.spec.overrides[row.key] = {
            ...l.spec.overrides[row.key], enabled: row.packageParts.length === 0,
          };
        }
        this.grid(l, c, shop);
      }
      if (JSON.stringify(old) !== JSON.stringify(l.spec.mains)) {
        const ctx = this.context(l, c, shop);
        if (l.autoName) l.name = defaultLinkName(ctx.hosts);
        const firstChanged = old[0] !== l.spec.mains[0];
        const pending = l.preparation;
        const seed = pending?.seed || (!old.length && !l.content.title);
        const refresh = !!(seed || (firstChanged ? b.refreshHostContent === true : pending?.refresh));
        const hosts = l.spec.mains.filter(code => !old.includes(code) || pending?.hosts.includes(code));
        retainHostContent(l.content, previousHosts, ctx.hosts);
        if (refresh) ensureTitleCoversHosts(l.content, ctx);
        await ensureDefaultCover(l.content, ctx);
        if (refresh && firstChanged && previousHosts[0]?.category !== ctx.hosts[0]?.category) {
          delete l.content.categoryId;
          l.content.values = {};
        }
        const images = pending?.images;
        if (l.spec.mains.length && (refresh || hosts.length || images?.length))
          l.preparation = {token: randomUUID(), state: 'pending', seed, refresh, hosts, images};
        else delete l.preparation;
        if (!old.length && ctx.hosts.length) {
          if (l.groupId === 'default')
            l.groupId = c.groups.find((g) => g.name === ctx.hosts[0].category)?.id ?? l.groupId;
        }
      }
    }
    this.put(l, shop);
    return this.detail(id, shop);
  }
  row(id: string, b: Payload, shop = this.s.shop) {
    const l = this.editable(id, b.revision, shop),
      c = this.s.settingsFor(shop).read();
    const grid = this.grid(l, c, shop);
    l.spec.overrides ??= {};
    if (b.action === 'restoreAll') {
      delete l.spec.original;
      for (const e of Object.values(l.spec.overrides)) {
        delete e.promo;
        delete e.original;
        delete e.lossSignature;
      }
    } else if (b.action === 'editMany') {
      if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > grid.rows.length)
        fail('请选择需要修改的规格');
      const remaining = new Set(grid.rows.map(row=>row.key));
      for (const change of b.rows) {
        if (!change || !remaining.delete(change.key)) fail('规格不存在或重复');
        const fields = change.fields;
        if (!fields || typeof fields !== 'object' || Array.isArray(fields) ||
            !Object.keys(fields).length || Object.keys(fields).some(key=>!['promo','stock','enabled','placeholder','weight','sku'].includes(key)))
          fail('请检查批量修改字段');
        const edit = {...l.spec.overrides[change.key],...fields};
        if (fields.promo !== undefined) delete edit.lossSignature;
        l.spec.overrides[change.key] = edit;
      }
    } else if (b.action === 'setCombination') {
      if (typeof b.fields?.enabled !== 'boolean') fail('请选择该组合是否销售');
      const row = grid.rows.find(r => r.key === b.key) || fail('规格不存在');
      const parts = JSON.stringify([...(row.packageParts ?? row.parts)].sort());
      for (const variant of grid.rows) {
        if (JSON.stringify([...(variant.packageParts ?? variant.parts)].sort()) !== parts) continue;
        const edit = l.spec.overrides[variant.key] ?? {};
        l.spec.overrides[variant.key] = {...edit, enabled: b.fields.enabled};
      }
    } else {
      const r = grid.rows.find((r) => r.key === b.key) || fail('规格不存在');
      const e: RowEdit = l.spec.overrides[r.key] || {};
      if (b.action === 'confirmLoss') {
        if (r.margin === null || r.margin >= 0 || !r.enabled || b.signature !== r.lossSignature)
          fail('该规格价格或成本已变，请重新核对');
        e.lossSignature = r.lossSignature;
      } else if (b.action === 'edit') {
        if (
          !b.fields ||
          Object.keys(b.fields).some((k) => !['promo', 'original', 'stock', 'enabled', 'placeholder', 'weight', 'sku'].includes(k))
        )
          fail('请检查规格字段');
        const {original, ...fields} = b.fields;
        if (original !== undefined) l.spec.original = original;
        if (fields.sku === '') delete e.sku;
        else if (fields.sku !== undefined) e.sku = String(fields.sku).trim();
        if (fields.weight === null) delete e.weight;
        else if (fields.weight !== undefined) e.weight = Number(fields.weight);
        const { sku: _s, weight: _w, ...rest } = fields;
        Object.assign(e, rest);
      } else fail('请选择规格操作');
      l.spec.overrides[r.key] = e;
    }
    this.grid(l, c, shop);
    this.put(l, shop);
    return this.detail(id, shop);
  }
  async content(id: string, action: string, b: Payload, shop = this.s.shop) {
    if (action === 'initialize' || action === 'prepare.retry') {
      const link = this.record(id, shop);
      if (!link.frozen && link.preparation?.state === 'failed') {
        this.s.catalog.requireOriginals(link.preparation.missingOriginals ?? []);
        link.preparation.state = 'pending';
        delete link.preparation.error;
        this.s.db.put(this.kindFor(shop), id, link);
      }
      return this.detail(id, shop);
    }
    const settings = this.s.settingsFor(shop);
    const l = this.editable(id, b.revision, shop),
      c = settings.read(),
      before = JSON.stringify(c.learned);
    if (l.preparation) fail(l.preparation.state === 'pending' ? '内容正在准备，请稍等' : '请先重试链接内容准备');
    if (action === 'detail.library.add' || action === 'detail.library.dismiss') {
      if (!Array.isArray(b.images) || b.images.some((image: unknown) => typeof image !== 'string'))
        fail('请选择商品库详情图');
      const requested = new Set(b.images);
      const images = newLibraryImages(l.content, this.context(l, c, shop).hosts).filter(hash => requested.has(hash));
      if (!images.length) return this.detail(id, shop);
      if (action === 'detail.library.add')
        l.preparation = {token: randomUUID(), state: 'pending', refresh: false, hosts: [], images};
      else l.content.dismissedLibraryImages = [...(l.content.dismissedLibraryImages ?? []), ...images];
      this.put(l, shop);
      return this.detail(id, shop);
    }
    l.content = await applyContent(l.content, action, b, this.context(l, c, shop));
    this.editable(id, b.revision, shop);
    this.s.db.transaction(() => {
      if (JSON.stringify(c.learned) !== before) settings.save(c);
      this.put(l, shop);
    });
    return this.detail(id, shop);
  }
  pricing(rule: Pricing, token?: unknown, apply = false, shop = this.s.shop) {
    const settings = this.s.settingsFor(shop);
    const c = settings.read(),
      next = { ...c, pricing: validatePricing(rule) };
    const drafts = this.records(shop).filter((l) => !l.frozen),
      grids = (config: StoreSettings) =>
        drafts.map((l) => this.grid(l, config, shop));
    const current = grids(c),
      proposed = grids(next);
    const preview = {
      before: priceImpact(current, c.pricing.floor),
      after: priceImpact(proposed, rule.floor),
    };
    const signature = digest(
      JSON.stringify([c.revision, rule, drafts.map((l) => [l.id, l.revision]), current, proposed]),
    );
    if (apply) {
      checkToken(signature, token);
      settings.save(next);
    }
    return { ...preview, token: signature, revision: apply ? next.revision : c.revision };
  }
  stylePreview(b: Payload, shop = this.s.shop) {
    const c = this.s.settingsFor(shop).read(),
      style = this.s.heroStyles.selection(b.style);
    const links = this.records(shop);
    const drafts = links.filter(l => !l.frozen && !sameStyle(
      linkHeroStyle(c.style, l.content.heroLayout), linkHeroStyle(style, l.content.heroLayout),
    ));
    return {
      revision: c.revision,
      style,
      drafts: drafts.length,
      regenerate: drafts.filter(l => l.content.selectedVersion !== null).length,
      frozen: links.filter((l) => l.frozen).length,
    };
  }
  group(b: Payload, shop = this.s.shop) {
    const settings = this.s.settingsFor(shop);
    const c = settings.read();
    assertVersion(b.revision, c.revision);
    const previous = b.id ? settings.group(c, b.id) : null;
    if (b.action === 'delete') {
      if (!previous || previous.id === 'default') return fail('默认组不能删除');
      return this.s.db.transaction(() => {
        const moved = this.records(shop).filter(link => link.groupId === previous.id);
        if (b.links !== moved.length)
          throw new ConflictException('组内商品已变动，请刷新后重新确认');
        for (const link of moved) {
          link.groupId = 'default';
          this.put(link, shop);
        }
        settings.reassignLiveGroup(previous.id);
        c.groups = c.groups.filter(group => group.id !== previous.id);
        const updated = settings.save(c);
        this.s.marketing.invalidate();
        return updated;
      });
    }
    if (b.discountId !== undefined || b.voucherId !== undefined || b.action) return fail('请在上架默认活动里设置促销');
    const group = {id: previous?.id ?? randomUUID(), name: nameOf(b.name)};
    if (c.groups.some(g => g.name === group.name && g.id !== group.id)) return fail('组别名称重复');
    c.groups = previous ? c.groups.map((g) => (g.id === group.id ? group : g)) : [...c.groups, group];
    return settings.save(c);
  }
  private publishImages(view: Pick<Snapshot, 'review' | 'grid'>) {
    const variants = view.grid.rows.filter((row) => row.enabled && row.image);
    return [...view.review.images, ...variants.map((row) => row.image)];
  }
  async publish(id: string, b: Payload, actor: string, shop = this.s.shop) {
    this.s.assertLiveWrite();
    if (b.targetShopId && b.targetShopId !== shop) fail('草稿目标店铺与当前提交店铺不一致，已阻止提交');
    if (!this.s.simulated && b.confirmed !== true) fail('请在页面确认上架');
    if (this.job(id)) return this.display(id, shop);
    await this.s.settingsFor(shop).refreshVouchers();
    return this.publishReady(id, b, actor, shop);
  }
  private async publishReady(id: string, b: Payload, actor: string, shop = this.s.shop) {
    const l = this.record(id, shop);
    const targetShop = l.targetShopId || shop;
    if (targetShop !== shop) fail('草稿已绑定其他目标店铺，不能跨店上架');
    assertVersion(b.revision, l.revision);
    if (!this.s.simulated) await this.s.refreshMarket(this.detail(id, targetShop).review.category.id || 0, targetShop, true);
    const settings = this.s.settingsFor(targetShop);
    const config = settings.read();
    const s = this.snapshot(l, config, targetShop);
    const listingAction = s.shopMatch?.listingAction;
    if (listingAction === 'already_listed' || listingAction === 'append_models') {
      const issueKey = listingAction === 'already_listed' ? 'alreadyListed' : 'existingLinkAppend';
      fail(s.issues.find(issue => issue.key === issueKey)?.message ?? '店铺已有在售链接，不能重复新建');
    }
    const blocking = s.issues.filter((issue) => issue.blocking !== false);
    if (blocking.length) fail(blocking[0].message);
    this.s.requirePublishImages(this.publishImages(s));
    const inline = (l.campaignSelection ?? []).filter(p => p.id === undefined || p.id > 0);
    const vouchers = s.coupons.filter(v => v.scope === 'shop' || !inline.some(p => p.kind === 'voucher'));
    const discount = inline.some(p => p.kind === 'discount') ? null : s.discount;
    const d: Listing = {
      linkId: id,
      shop: targetShop,
      category: l.groupId,
      categoryId: s.review.category.id!,
      name: s.review.title,
      description: s.review.description,
      attributes: s.review.attributes,
      ...(s.dimension ? {dimension:s.dimension} : {}),
      rows: s.grid.rows,
      tierNames: s.grid.tiers.map((t) => t.name),
      campaigns:inline,
      discount: discount?.id ?? null,
      promotionMode: s.promotionMode,
      ...(b.keepUnlisted === true ? { keepUnlisted: true } : {}),
      discountPlan: discount?.plan,
      vouchers: vouchers.map((v) => v.id),
      voucherTypes: Object.fromEntries(vouchers.map(v => [v.id, v.scope === 'shop' ? 1 : 2])),
      voucherPlans: vouchers.flatMap((v) => v.voucherPlan ? [v.voucherPlan] : []),
    };
    await marketSnapshot(this.s.platform(targetShop, actor), d, this.s.marketLimits);
    const [cover, ...gallery] = s.review.images;
    this.s.queue.enqueue(id, actor, d, cover, gallery, gallery, () => {
      l.frozen = s;
      this.put(l, targetShop);
    });
    const job = await this.s.queue.run(id);
    if (job.status === 'done' && d.voucherPlans?.length) await settings.refreshVouchers();
    return this.detail(id, targetShop);
  }
  async batch(b: Payload, actor: string, shop = this.s.shop) {
    this.s.assertLiveWrite();
    if (b.targetShopId && b.targetShopId !== shop) fail('批量提交的目标店铺不一致');
    if (!this.s.simulated) {
      if (b.confirmed !== true) fail('请在页面确认上架');
      for (const id of linkIds(b.ids)) assertVersion(b.revisions?.[id], this.record(id, shop).revision);
    }
    const settings = this.s.settingsFor(shop);
    await settings.refreshVouchers();
    const { voucherReadError } = settings.read();
    if (voucherReadError) fail(voucherReadError);
    const views = linkIds(b.ids).map(id => this.detail(id, shop));
    // A missing local original must pause the entire selection before any remote write.
    this.s.requirePublishImages(
      views.filter(view => view.status === 'ready').flatMap(view => this.publishImages(view)),
    );
    const published: string[] = [],
      skipped: { id: string; reason: string }[] = [];
    for (const view of views) {
      const id = view.id;
      if (view.status !== 'ready') {
        skipped.push({ id, reason: view.firstIssue?.message || view.statusName });
        continue;
      }
      await this.publishReady(id, { revision: view.revision, confirmed: b.confirmed, targetShopId: shop }, actor, shop);
      published.push(id);
    }
    return { published, skipped };
  }
  async retry(id: string, actor?: string, shop = this.s.shop) {
    this.s.assertLiveWrite();
    const job = this.job(this.record(id, shop).id);
    if (!job || job.status !== 'failed') return fail('仅失败的步骤可以重试');
    const targetShop = job.draft.shop || shop;
    if (targetShop !== shop) fail('该失败任务属于其他目标店铺');
    const settings = this.s.settingsFor(targetShop);
    await settings.refreshVouchers();
    const { voucherReadError } = settings.read();
    if (voucherReadError) fail(voucherReadError);
    if (job.step === 'prepare') {
      const rows = job.draft.rows.filter(row => row.enabled);
      const keys = [job.cover, ...job.gallery, ...job.details, ...rows.map(row => row.image)];
      this.s.requirePublishImages(keys.filter(key => key && !job.images[key]));
    }
    const retried = await this.s.queue.run(id, false, actor);
    if (retried.status === 'done' && job.draft.voucherPlans?.length) await settings.refreshVouchers();
    return this.detail(id, targetShop);
  }
  move(b: Payload, shop = this.s.shop) {
    const settings = this.s.settingsFor(shop);
    const group = settings.group(settings.read(), b.groupId);
    return this.s.db.transaction(() => {
      const links = linkIds(b.ids).map(id => this.record(id, shop));
      for (const link of links) {
        if (b.revisions) assertVersion(b.revisions[link.id], link.revision);
        if (link.groupId !== group.id) {
          link.groupId = group.id;
          this.put(link, shop);
        }
      }
      return { results: links.map(l => ({ id: l.id, moved: true })) };
    });
  }
}
