import {syncCatalog,syncStatus,enabled as syncEnabled} from './cockpit-catalog-sync';
import {suggestedGroup} from './cockpit-live-groups';
import { inventory } from './cockpit-optimization-source';
import { matchCatalogToShop, readShopInventory, saveShopInventory } from './cockpit-shop-catalog';
import { resolveProductWeight } from './cockpit-catalog-parameters';
import {
  Body,
  CallHandler,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  NestInterceptor,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  Param,
  Patch,
  Post,
  Delete,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { defer, lastValueFrom } from 'rxjs';
import { resolve, dirname } from 'node:path';
import type { Response } from 'express';
import { allowsCommerceRoute, type ScopedRequest } from './cockpit-members';
import { Shops } from './shops';
import { commerceConnection, commerceConnections, assertLiveWrite, liveCommercePlatform, configuredMarketLimits, type WritePurpose } from './cockpit-commerce-live';
import { cockpitOffline } from './cockpit-mode';
import { memberContext } from './cockpit-workbench';
import { confirmCreatedSkuProduct } from './cockpit-sku-map';
import type { GridInput } from './cockpit-phase-price';
import type { Job } from './cockpit-commerce-types';
import { rasterBytes } from './cockpit-catalog-raster';
import { BrowserOriginalsRequired } from './cockpit-browser-originals';
import { browserThumbnail } from './cockpit-browser-preview';
import { PhotoScanJobs } from './cockpit-catalog-photo-jobs';
import { CommerceStore } from './cockpit-catalog-store';
import { KNOWN_BUSINESS_LINES, digest, fail, inferBusinessLine, normalizeBusinessLine } from './cockpit-catalog';
import { PublishQueue } from './cockpit-publish';
import { SimulatedCommerce } from './cockpit-publish-simulation';
import { type Platform, type Data, marketNumbers } from './cockpit-publish-platform';
import { CommerceModels } from './cockpit-phase-models';
import { LiveCommerceAi } from './cockpit-phase-live-ai';
import { simulationAi, type CommerceAi } from './cockpit-phase-ai';
import { renderHero, subjectPixels } from './cockpit-template';
import { customHeroStyles, HeroStyles } from './cockpit-hero-styles';
import { coverStyle, resolveHeroStyle, type StoredShopStyle } from './cockpit-hero-style';
import { HeroCopyCache, heroCategory, heroCopyFacts, preferredHeroCopy, type HeroProduct } from './cockpit-hero-copy';
import { PhaseCatalog } from './cockpit-phase-catalog';
import { commerceShop, ShopSettings } from './cockpit-phase-settings';
import { PhaseLinks } from './cockpit-phase-links';
import { PhaseBlueprints } from './cockpit-blueprints';
import { ShopTemplates } from './cockpit-shop-templates';
import { styles } from './cockpit-phase-content';
import { createExamples } from './cockpit-phase-examples';
import { CockpitCollector } from './cockpit-collector';
import { CommerceMarketing } from './cockpit-marketing';

export interface CommerceRequest extends ScopedRequest {
  commerceShop?: string;
}

export function commerceViewer(req: ScopedRequest) {
  return req.cockpitScope ?? (cockpitOffline() ? memberContext(String(req.headers['x-cockpit-member'] || 'admin')).member : null);
}
export async function prepareShopeeUploadImage(bytes: Buffer): Promise<{ buffer: Buffer; upscaled: boolean }> {
  const { default: sharp } = await import('sharp');
  const image = sharp(bytes).rotate();
  const metadata = await image.metadata();
  const rotated = (metadata.orientation ?? 1) >= 5;
  const width = rotated ? metadata.height : metadata.width;
  const height = rotated ? metadata.width : metadata.height;
  if (!width || !height) throw new Error('无法读取图片尺寸');

  const legacyScale = Math.min(1, 2000 / width, 2000 / height);
  const needsWidthCorrection = width * legacyScale < 800;
  if (needsWidthCorrection) {
    const targetWidth = Math.min(2000, Math.max(800, width));
    const targetHeight = Math.min(4000, Math.max(1, Math.round(height * targetWidth / width)));
    image.resize(targetWidth, targetHeight, { fit: 'cover', position: 'north', withoutEnlargement: false, kernel: 'lanczos3' });
  } else {
    image.resize(2000, 2000, { fit: 'inside', withoutEnlargement: true });
  }
  return { buffer: await image.jpeg({ quality: 90 }).toBuffer(), upscaled: needsWidthCorrection };
}

@Injectable()
export class Commerce implements OnModuleDestroy, OnModuleInit {
  private storage?: CommerceStore;
  private worker?: PublishQueue;
  private shopSettingsMap = new Map<string, ShopSettings>();
  private availableCache?: { at: number; shops: { id: string; name: string; region: string; isDefault: boolean }[] };
  private availableRequest?: Promise<{ id: string; name: string; region: string; isDefault: boolean }[]>;
  private shopInvCache = new Map<string, { token: string; value: ReturnType<typeof readShopInventory> }>();
  private shopMatchCache = new Map<string, { token: string; value: ReturnType<typeof matchCatalogToShop> }>();
  private timer?: NodeJS.Timeout;
  private polling = false;
  private photoTimer?: NodeJS.Timeout;
  private photoPolling = false;
  private catalogTimer?:NodeJS.Timeout;
  private syncing=false;
  private async tickCatalog(){
    if(this.stopped||this.syncing||!syncEnabled()) return;
    this.syncing=true;
    try {
      const catalog=this.catalog, status=syncStatus(catalog);
      if(!status.history.length || Date.now()-Date.parse(status.history[0].at)>=status.interval*60000)
        await this.db.exclusive('workspace/'+this.shop,()=>syncCatalog(catalog));
    } catch {console.warn('商品目录同步暂未完成，下次检查时重试');}
    finally {
      this.syncing=false;
      if(this.stopped&&!this.polling&&!this.photoPolling) this.storage?.close();
    }
  }
  private stopped = false;
  private readonly importStages = new Map<string,string>();
  get photoJobs() { return new PhotoScanJobs(this.db, this.shop, this.importStages); }
  private async tickPhotos() {
    if (this.photoPolling || this.stopped) return;
    this.photoPolling = true;
    try {
      const jobs = this.photoJobs;
      if (!jobs.hasWork()) return;
      const catalog = this.catalog, {planner,cutout} = this.aiStatus();
      const processor = {
        classifyAsset: catalog.classifyAsset.bind(catalog),
        hasOriginal: catalog.hasOriginal.bind(catalog),
        finishPhotos: async (id:string) => {
          try { return await catalog.prepareImport(id,planner,cutout,label=>this.importStages.set(id,label)); }
          finally { this.importStages.delete(id); }
        },
      };
      while (!this.stopped && await jobs.next(processor, planner)) {
        await new Promise<void>(resolve => setImmediate(resolve));
      }
    } catch {
      console.error('扫描素材任务暂时无法读取');
    } finally {
      this.photoPolling = false;
      if (this.stopped && !this.syncing && !this.polling) this.storage?.close();
    }
  }
  constructor(@Optional() readonly shops?: Shops, @Optional() readonly collector?: CockpitCollector) {}
  private marketingService?: CommerceMarketing;
  get marketing() { return (this.marketingService ??= new CommerceMarketing(this)); }
  readonly simulated = cockpitOffline();
  readonly shop = commerceShop();
  assertLiveWrite() { if (!this.simulated) assertLiveWrite(); }
  get marketLimits() { return configuredMarketLimits(this.shop); }
  get db() {
    const directory =
      process.env.COCKPIT_COMMERCE_DIR ||
      dirname(process.env.COCKPIT_STATE_FILE || resolve(__dirname, '../../../.local/cockpit/state.json'));
    if (!this.simulated && !/^\d{1,15}$/.test(this.shop)) fail('请配置当前菲律宾店铺编号 COCKPIT_COMMERCE_SHOP_ID');
    const file = this.simulated ? 'catalog-simulation.sqlite' : 'catalog-live-' + this.shop + '.sqlite';
    return (this.storage ??= new CommerceStore(resolve(directory, file)));
  }
  private identityReadAt = new Map<string, number>();
  async availableShops(scope?: { role: string; shops: string[] } | null) {
    let shops: { id: string; name: string; region: string; isDefault: boolean }[];
    if (this.simulated) {
      shops = [
        { id: this.shop, name: 'FortCamHub', region: 'PH', isDefault: true },
        { id: 'sim-ph-2', name: 'Home Monitor_PH', region: 'PH', isDefault: false },
      ];
    } else if (this.availableCache && Date.now() - this.availableCache.at < 60000) {
      shops = this.availableCache.shops;
    } else if (this.shops) {
      if (!this.availableRequest) {
        this.availableRequest = (async () => {
          const conns = await commerceConnections(this.shops!).catch(() => []);
          let list = conns.map((c) => ({
            id: c.shopId,
            name: c.shopName?.trim() || c.shopId,
            region: c.region || 'PH',
            isDefault: c.shopId === this.shop,
          }));
          list.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
          for (const s of list) {
            this.identityReadAt.set(s.id, Date.now());
            const known = this.db.get<{ name: string; region?: string }>('shop-identity', s.id);
            if ((s.name && s.name !== known?.name) || (s.region && s.region !== known?.region)) {
              this.db.put('shop-identity', s.id, { name: s.name || known?.name || s.id, region: s.region || known?.region || 'PH' });
            }
          }
          if (!list.length && /^\d{1,15}$/.test(this.shop)) {
            const known = this.db.get<{ name: string; region?: string }>('shop-identity', this.shop);
            list = [{ id: this.shop, name: known?.name || this.shop, region: known?.region || 'PH', isDefault: true }];
          }
          this.availableCache = { at: Date.now(), shops: list };
          return list;
        })().finally(() => {
          this.availableRequest = undefined;
        });
      }
      shops = await this.availableRequest;
    } else {
      const known = this.db.get<{ name: string; region?: string }>('shop-identity', this.shop);
      shops = this.shop ? [{ id: this.shop, name: known?.name || this.shop, region: known?.region || 'PH', isDefault: true }] : [];
    }
    if (scope && scope.role !== 'admin') {
      return shops.filter((s) => scope.shops.includes(s.id));
    }
    return shops;
  }
  isAllowedShopSync(shop: string) {
    if (!shop) return false;
    if (shop === this.shop) return true;
    if (this.simulated && shop === 'sim-ph-2') return true;
    if (this.availableCache?.shops.some((s) => s.id === shop)) return true;
    return false;
  }
  async shopIdentity(shop = this.shop) {
    const target = shop || this.shop;
    const stored = this.db.get<{ name: string; region?: string }>('shop-identity', target);
    const known = stored?.name;
    const knownRegion = stored?.region;
    const readAt = this.identityReadAt.get(target) || 0;
    if (known && Date.now() - readAt < 600000) return { id: target, name: known, region: knownRegion || 'PH' };
    const row = this.simulated
      ? { shopName: target === 'sim-ph-2' ? 'Home Monitor_PH' : 'FortCamHub', region: 'PH' }
      : this.shops
        ? await commerceConnection(this.shops, target).catch(() => null)
        : null;
    const name = row?.shopName?.trim();
    const region = row?.region?.trim().toUpperCase() || knownRegion || 'PH';
    // The shop name is also the title's opening word, so remember it for synchronous reads.
    if (name || (row?.region && region !== knownRegion)) {
      this.identityReadAt.set(target, Date.now());
      const resolvedName = name || known || target;
      if (resolvedName !== known || region !== knownRegion) {
        this.db.put('shop-identity', target, { name: resolvedName, region });
      }
    }
    return { id: target, name: name || known || target, region };
  }
  shopRegionFor(shop = this.shop) {
    const target = shop || this.shop;
    const cached = this.availableCache?.shops.find((s) => s.id === target)?.region;
    if (cached?.trim()) return cached.trim().toUpperCase();
    const stored = this.db.get<{ name: string; region?: string }>('shop-identity', target)?.region;
    return stored?.trim().toUpperCase() || 'PH';
  }
  heroBrandFor(shop = this.shop) {
    const target = shop || this.shop;
    return (
      this.db.get<{ name: string }>('shop-identity', target)?.name ??
      (target === 'sim-ph-2' ? 'Home Monitor_PH' : target === this.shop ? 'FortCamHub' : target)
    );
  }
  platform(shop = this.shop, actor = '', purpose?: WritePurpose): Platform {
    if (!this.isAllowedShopSync(shop)) throw new ForbiddenException('当前店铺不在工作台范围内');
    if (this.simulated) return new SimulatedCommerce(this.db, shop);
    return liveCommercePlatform(this.shops || fail('缺少店铺授权服务'), shop, actor, purpose);
  }
  shopInventory(shop = this.shop) {
    const target = shop || this.shop;
    const token = this.db.stateToken();
    const cached = this.shopInvCache.get(target);
    if (cached && cached.token === token) return cached.value;
    const value = readShopInventory(this.db, target);
    this.shopInvCache.set(target, { token, value });
    return value;
  }
  async syncShopInventory(shop = this.shop, actor = 'live-read') {
    const target = shop || this.shop;
    await this.availableShops();
    const identity = await this.shopIdentity(target);
    const items = await inventory(this.platform(target, actor), true);
    return saveShopInventory(this.db, target, identity.name, items);
  }
  shopCatalogMatches(shop = this.shop) {
    const target = shop || this.shop;
    const token = this.db.stateToken();
    const cached = this.shopMatchCache.get(target);
    if (cached && cached.token === token) return cached.value;
    const value = matchCatalogToShop(this.catalog.products(), this.shopInventory(target), this.db, target, this.heroBrandFor(target));
    this.shopMatchCache.set(target, { token, value });
    return value;
  }
  get models() { return new CommerceModels(this.db,this.shop,this.simulated); }
  aiStatus() {return this.models.status();}
  get ai():CommerceAi {return this.simulated ? simulationAi : new LiveCommerceAi(this.models);}
  private copyCache?: HeroCopyCache;
  private heroService?: HeroStyles;
  get heroBrand() {
    return this.db.get<{ name: string }>('shop-identity', this.shop)?.name ?? 'FortCamHub';
  }
  get heroCopy() {
    return this.copyCache ??= new HeroCopyCache(this.db, this.shop, facts => {
      const ai = this.ai;
      if (!this.aiStatus().planner || !ai.heroCopy) return Promise.reject();
      return ai.heroCopy(facts);
    });
  }
  get heroStyles() {
    return this.heroService ??= new HeroStyles({
      db: this.db, shop: this.shop, brand: () => this.heroBrand, settings: this.settings,
      catalog: () => this.catalog, saveImage: bytes => this.saveImage(bytes), image: key => this.asset(key),
      scene: this.simulated ? undefined : (category, useCase, theme) => new LiveCommerceAi(this.models).heroScene(category, useCase, theme),
      generate: (brief, reference) => {
        const ai = this.ai;
        if (!this.aiStatus().planner || !ai.heroStyle) return fail('请先配置文字模型');
        return ai.heroStyle(brief, reference);
      },
    });
  }
  heroStyle(style: StoredShopStyle) {
    return resolveHeroStyle(style, customHeroStyles(this.db, this.shop));
  }
  async optimizeCovers(white: Buffer, selection: StoredShopStyle, product: HeroProduct, point: string, tags: string[], currentHero?: Buffer) {
    const style = this.heroStyle(selection);
    const copy = await this.heroCopy.get(product, preferredHeroCopy(heroCopyFacts(product), point, tags));
    const brand = this.heroBrand;
    const selected = coverStyle(selection), subject = await subjectPixels(white);
    const plate = selected.layout === 'scene'
      ? await this.heroStyles.scenePlate(selected.theme, heroCategory(product)) : undefined;
    const appearance = { ...selected, logoImage: await this.heroStyles.logoImage(selected) };
    const layout = await renderHero(subject, style, selected.layout, copy, brand, plate, appearance);
    const backgrounds = await this.ai.backgrounds(layout.bytes, white, style, currentHero);
    return Promise.all(backgrounds.map(async bg => this.saveImage((await renderHero(subject, style, selected.layout, copy, brand, bg, appearance)).bytes)));
  }
  private marketCache = new Map<string,{
    at: number; count?: number; ratio?: number; optionMax?: number; logistics: {id:number; name:string}[]; error?: string;
  }>();
  private marketRequests = new Map<string, Promise<void>>();
  private logisticsCache = new Map<string, { at: number; logistics: { id: number; name: string }[] }>();
  private logisticsRequests = new Map<string, Promise<{ id: number; name: string }[]>>();
  market(category: number, shop = this.shop) { return this.marketCache.get((shop || this.shop) + ':' + category); }
  private async shopLogistics(target: string, p: Platform) {
    const cached = this.logisticsCache.get(target);
    if (cached && Date.now() - cached.at < 900000) return cached.logistics;
    let req = this.logisticsRequests.get(target);
    if (!req) {
      req = p.get('logistics/get_channel_list').then((transport) => {
        const logistics = (transport.logistics_channel_list || [])
          .filter((c: Data) => c.enabled === true && c.logistics_channel_id)
          .map((c: Data) => ({ id: Number(c.logistics_channel_id), name: String(c.logistics_channel_name || c.logistics_channel_id) }));
        this.logisticsCache.set(target, { at: Date.now(), logistics });
        return logistics;
      }).finally(() => {
        this.logisticsRequests.delete(target);
      });
      this.logisticsRequests.set(target, req);
    }
    return req;
  }
  async refreshMarket(category: number, shop = this.shop, force = false) {
    const target = shop || this.shop;
    if (this.simulated || !category) return;
    const key = target + ':' + category;
    const cached = this.market(category, target);
    const ttl = cached?.error ? 10000 : 900000;
    if (!force && cached && Date.now() - cached.at < ttl) return;
    const run = () => {
      let pending = this.marketRequests.get(key);
      if (!pending) {
        pending = (async () => {
          try {
            const p = this.platform(target);
            const [lim, logistics] = await Promise.all([
              p.get('product/get_item_limit', { category_id: category }),
              this.shopLogistics(target, p),
            ]);
            const numbers = marketNumbers(lim, configuredMarketLimits(target));
            const error = !(numbers.count > 0 && numbers.ratio >= 1) ? '店铺规格数或价差倍数待核实'
              : !logistics.length ? '店铺尚无已开通物流' : undefined;
            this.marketCache.set(key, { at: Date.now(), ...numbers, logistics, error });
          } catch {
            this.marketCache.set(key, { at: Date.now(), logistics: [], error: '店铺物流和规格限制暂时无法读取' });
          }
        })().finally(() => {
          this.marketRequests.delete(key);
        });
        this.marketRequests.set(key, pending);
      }
      return pending;
    };
    // Stale-while-revalidate when valid market data is already warm in memory.
    if (!force && cached && !cached.error) {
      void run();
      return;
    }
    await run();
  }
  settingsFor(shop = this.shop) {
    const target = shop || this.shop;
    let instance = this.shopSettingsMap.get(target);
    if (!instance) {
      instance = new ShopSettings(this.db, target, this.platform(target));
      this.shopSettingsMap.set(target, instance);
    }
    return instance;
  }
  get settings() {
    return this.settingsFor(this.shop);
  }
  get catalog(): PhaseCatalog {
    return new PhaseCatalog(
      this.db,
      this.shop,
      (id) => this.links.usage(id),
      async (a) => this.generated(a.hash) || fail('生成图不存在'),
      this.ai,
      this.aiStatus().planner,
      id => this.links.publishedParameters(id),
      // Drafts only: a submitted link keeps its frozen snapshot and is not checked again.
      id => this.links.draftUsage(id),
      {
        usageCounts: () => this.links.usageCounts(),
        publishedParametersMap: () => this.links.publishedParametersMap(),
      },
      () => this.links.syncEnabledCatalogDrafts(),
    );
  }
  private phaseLinks?: PhaseLinks;
  get links(): PhaseLinks {
    return (this.phaseLinks ??= new PhaseLinks(this));
  }
  private phaseBlueprints?: PhaseBlueprints;
  get blueprints(): PhaseBlueprints {
    return (this.phaseBlueprints ??= new PhaseBlueprints(this));
  }
  private shopTemplatesService?: ShopTemplates;
  get templates(): ShopTemplates {
    return (this.shopTemplatesService ??= new ShopTemplates(this));
  }
  get queue() {
    return (this.worker ??= new PublishQueue(this.db, {
      shop: this.shop,
      liveShop: this.simulated ? undefined : this.shop,
      allowedLiveShop: this.simulated ? undefined : (shop) => this.isAllowedShopSync(shop),
      marketLimits: async (shop) => configuredMarketLimits(shop),
      activeShopVouchers: async (job) => {
        const settings = this.settingsFor(job.draft.shop);
        await settings.refreshVouchers();
        const config = settings.read();
        if (config.voucherReadError) fail(config.voucherReadError);
        const now = Date.now() / 1000;
        return (config.platformVouchers ?? [])
          .filter(v => v.scope === 'shop' && !v.disabledReason && v.start <= now && now < v.end)
          .map(v => v.id);
      },
      platform: (j, purpose, actor) => this.platform(j.draft.shop, actor || j.actor, purpose || 'publish'),
      image: (j, key) => this.upload(j.draft.shop, j.retryActor || j.actor, key, undefined, 'publish'),
      interval: Math.max(1, Number(process.env.COCKPIT_REVIEW_INTERVAL_MS) || 300000),
      settled: () => this.marketing.invalidate(),
    }));
  }
  onModuleInit() {
    if (process.env.COCKPIT_RELEASE_STANDBY === 'true' || (!this.simulated && !/^\d{1,15}$/.test(this.shop))) return;
    this.timer = setInterval(
      async () => {
        if (this.polling) return;
        this.polling = true;
        try {
          await this.queue.tick();
        } catch {
          console.error('商品上架任务读取失败');
        } finally {
          this.polling = false;
          if (this.stopped && !this.syncing && !this.photoPolling) this.storage?.close();
        }
      },
      Math.max(200, Math.min(10000, Number(process.env.COCKPIT_REVIEW_INTERVAL_MS) || 10000)),
    );
    this.timer.unref();
    if(syncEnabled()) this.catalogTimer=setInterval(()=>void this.tickCatalog(),60000).unref();
    this.photoTimer = setInterval(() => { void this.tickPhotos(); }, 2500);
    setImmediate(() => {
      if (!this.stopped) {
        try {
          this.links.resumePreparation();
        } catch {
          console.error('未完成的链接内容暂时无法读取');
        }
      }
    });
    this.photoTimer.unref();
  }
  onModuleDestroy() {
    this.stopped = true;
    this.phaseLinks?.stopPreparation();
    clearInterval(this.catalogTimer);
    clearInterval(this.photoTimer);
    clearInterval(this.timer);
    if (!this.syncing && !this.polling && !this.photoPolling) this.storage?.close();
  }
  generated(key: string) {
    const b = this.db.get<string>('phase-image/' + this.shop, key) ?? this.db.get<string>('phase-shared-image', key);
    return b ? Buffer.from(b, 'base64') : undefined;
  }
  async saveSharedImage(bytes: Buffer) {
    const key = digest(bytes);
    if (!this.db.has('phase-shared-image', key)) this.db.put('phase-shared-image', key, bytes.toString('base64'));
    return key;
  }
  async saveImage(bytes: Buffer) {
    const key = digest(bytes);
    this.db.put('phase-image/' + this.shop, key, bytes.toString('base64'));
    return key;
  }
  async asset(key: string, data?: string) {
    const saved = this.generated(key) || this.catalog.original(key);
    if (saved) return rasterBytes(saved);
    const assets = this.catalog.products().flatMap(p => [...p.assets, ...(p.whiteHistory ?? [])]);
    const asset = assets.find((a) => a.hash === key) || fail('找不到图片');
    if (!data) return this.catalog.raw(asset);
    const bytes = Buffer.from(data, 'base64');
    if (digest(bytes) !== key) fail('图片内容已变化，请重新扫描');
    return rasterBytes(bytes);
  }
  rememberModelPhoto(key: string, parts: string[]) {
    const kind = 'model-photo/' + this.shop;
    if (!this.db.has(kind,key)) this.db.put(kind,key,parts);
  }
  requirePublishImages(keys: string[]) {
    const originals = new Set<string>();
    for (const key of keys) {
      const id = this.shop + '/' + key;
      if (this.db.has('image', this.shop + '/w800/' + key) ||
          (this.db.has('image-width-verified', id) && this.db.has('image', id))) continue;
      if (this.db.has('phase-image/' + this.shop, key) || this.db.has('phase-shared-image', key)) continue;
      const recipe = this.db.get<string[]>('model-photo/' + this.shop,key);
      if (recipe) {
        for (const part of recipe) originals.add(part);
      } else originals.add(key);
    }
    this.catalog.requirePublishImages([...originals]);
  }
  async displayImage(key: string, data?: string, preview = false): Promise<Buffer> {
    const generated = this.generated(key);
    if (generated) return generated;
    const { default: sharp } = await import('sharp');
    const parts = this.db.get<string[]>('model-photo/' + this.shop,key);
    if (parts) {
      const width = Math.max(800,parts.length), height = 800;
      const panels = await Promise.all(parts.map(async (part,i) => {
        const left = Math.floor(i * width / parts.length);
        const tileWidth = Math.floor((i+1) * width / parts.length) - left;
        const bytes = await this.displayImage(part,undefined,preview);
        const input = await sharp(bytes).resize(tileWidth,height,{fit:'contain',background:'white'})
          .flatten({background:'white'}).png().toBuffer();
        return {input,left,top:0};
      }));
      const image = await sharp({create:{width,height,channels:3,background:'white'}})
        .composite(panels).jpeg({quality:90}).toBuffer();
      if (!preview) this.db.put('phase-image/' + this.shop,key,image.toString('base64'));
      return image;
    }
    let bytes: Buffer;
    try {
      bytes = await this.asset(key, data);
    } catch (e) {
      if (!preview || !(e instanceof BrowserOriginalsRequired)) throw e;
      const asset = this.catalog.products().flatMap(p => [...p.assets, ...(p.whiteHistory ?? [])]).find((a) => a.hash === key);
      const small = asset && await this.catalog.preview(asset, true).catch(() => browserThumbnail(asset));
      if (!small) throw e;
      bytes = small;
    }
    return sharp(bytes)
      .rotate()
      .resize(2000, 2000, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
  }
  async upload(shop: string, actor: string, key: string, data?: string, purpose?: WritePurpose) {
    if (!this.simulated) {
      this.assertLiveWrite();
      if (!this.isAllowedShopSync(shop) || !purpose || !actor) throw new ForbiddenException('请在页面确认本次图片上传');
    }
    const correctedId = shop + '/w800/' + key;
    const corrected = this.db.get<string>('image', correctedId);
    if (corrected) return corrected;
    const legacyId = shop + '/' + key;
    const legacy = this.db.get<string>('image', legacyId);
    if (legacy && this.db.has('image-width-verified', legacyId)) return legacy;
    const parts = this.db.get<string[]>('model-photo/' + this.shop, key);
    const source = parts ? await this.displayImage(key, data) : await this.asset(key, data);
    const { buffer: bytes, upscaled } = await prepareShopeeUploadImage(source);
    const id = upscaled ? correctedId : legacyId;
    if (!upscaled && legacy) {
      this.db.put('image-width-verified', legacyId, true);
      return legacy;
    }
    const form = new FormData();
    form.set('image', new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }), 'product.jpg');
    const result = await this.platform(shop, actor, purpose).post('media_space/upload_image', form);
    const imageId = result.image_info?.image_id;
    if (typeof imageId !== 'string' || !imageId) fail('平台未返回图片编号');
    this.db.put('image', id, imageId);
    if (!upscaled) this.db.put('image-width-verified', id, true);
    return imageId as string;
  }
}
@Injectable()
export class CommerceAccess implements CanActivate {
  constructor(@Optional() private service?: Commerce) {}
  private authorize(
    req: CommerceRequest,
    scope: ReturnType<typeof commerceViewer>,
    requested: string | undefined,
    fallbackShop: string,
    available: { id: string }[],
  ) {
    const defaultShop = available.find((s) => s.id === fallbackShop)?.id ?? available[0]?.id ?? fallbackShop;
    let targetShop = requested ?? defaultShop;
    if (requested && !available.some((s) => s.id === requested))
      throw new ForbiddenException('店铺不在当前工作台范围内');
    if (
      !requested &&
      scope?.enabled &&
      scope.role !== 'admin' &&
      !scope.shops.includes(targetShop)
    ) {
      const assigned = available.find((s) => scope.shops.includes(s.id));
      if (assigned) targetShop = assigned.id;
    }
    req.commerceShop = targetShop;
    // The global navigation also renders for members outside the commerce shop. Its badge is scoped in the controller.
    if (scope?.enabled && req.method === 'GET' && req.path === '/api/v1/cockpit/commerce/optimize/count') return true;
    if (!scope?.enabled || (scope.role !== 'admin' && (!scope.shops.includes(targetShop) || !allowsCommerceRoute(scope.role, req.method, req.path))))
      throw new ForbiddenException('当前成员没有此店铺或操作的权限');
    return true;
  }
  canActivate(ctx: ExecutionContext): boolean | Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<CommerceRequest>();
    const scope = commerceViewer(req);
    const qShop = typeof req.query.shop === 'string' && req.query.shop.trim() ? req.query.shop.trim() : undefined;
    const bShop =
      typeof req.body?.shop === 'string' && req.body.shop.trim()
        ? req.body.shop.trim()
        : typeof req.body?.targetShopId === 'string' && req.body.targetShopId.trim()
          ? req.body.targetShopId.trim()
          : undefined;
    if (qShop && bShop && qShop !== bShop) throw new ForbiddenException('请求中的目标店铺不一致');
    const requested = qShop || bShop;
    const fallbackShop = this.service?.shop ?? commerceShop();
    if (!this.service) {
      return this.authorize(
        req,
        scope,
        requested,
        fallbackShop,
        fallbackShop ? [{ id: fallbackShop }] : [],
      );
    }
    return this.service
      .availableShops()
      .then((available) => this.authorize(req, scope, requested, fallbackShop, available));
  }
}
@Injectable()
export class CommerceWrites implements NestInterceptor {
  constructor(private service: Commerce) {}
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest<CommerceRequest>();
    if (req.method === 'GET') return next.handle();
    // Bodyless action buttons and an explicit {} have the same API contract.
    req.body ??= {};
    if (typeof req.body !== 'object' || Array.isArray(req.body)) fail('请求正文需要 JSON 对象');
    const targetShop = req.commerceShop || this.service.shop;
    return defer(async () => {
      // Titles written by this request start with the target shop name.
      await this.service.shopIdentity(targetShop);
      return this.service.db.exclusive('workspace/' + this.service.shop, () => lastValueFrom(next.handle()));
    });
  }
}
type Payload = Record<string, any>;
@Controller('cockpit/commerce')
@UseGuards(CommerceAccess)
@UseInterceptors(CommerceWrites)
export class CommerceController {
  constructor(private s: Commerce) {}
  private shopOf(req?: CommerceRequest) {
    return req?.commerceShop || this.s.shop;
  }
  private availableBusinessLines(current?: string[]) {
    const set = new Set<string>(KNOWN_BUSINESS_LINES);
    for (const line of current ?? []) {
      const normalized = normalizeBusinessLine(line);
      if (normalized) set.add(normalized);
    }
    for (const p of this.s.catalog.products()) {
      const line = inferBusinessLine(p);
      if (line) set.add(line);
    }
    return [...set];
  }
  @Get() async state(@Req() req: CommerceRequest) {
    const shop = this.shopOf(req);
    const settings = this.s.settingsFor(shop);
    await settings.ensureVouchers();
    const viewer = commerceViewer(req);
    const shops = await this.s.availableShops(viewer);
    const inv = this.s.shopInventory(shop);
    return {
      shop: await this.s.shopIdentity(shop),
      shops,
      shopInventory: inv
        ? {
            shopId: inv.shopId,
            shopName: inv.shopName,
            syncedAt: inv.syncedAt,
            itemCount: inv.items.length,
            modelCount: inv.items.reduce((sum, i) => sum + (i.models.length || 1), 0),
            skuStyle: inv.skuStyle,
          }
        : null,
      simulated: this.s.simulated,
      liveWrite: !this.s.simulated && process.env.COCKPIT_COMMERCE_LIVE_WRITE === 'true',
      aiStatus: this.s.aiStatus(),
      role: viewer?.role,
      sources: this.s.catalog.sources(),
      priceFileConfigured: !!process.env.COCKPIT_PRICE_FILE?.trim(),
      styles,
      config: (() => {
        const cfg = settings.read();
        return { ...cfg, availableBusinessLines: this.availableBusinessLines(cfg.businessLines) };
      })(),
    };
  }
  @Get('shops') async shopsList(@Req() req: CommerceRequest) {
    const shops = await this.s.availableShops(commerceViewer(req));
    return shops.map((shop) => {
      const inv = this.s.shopInventory(shop.id);
      return {
        ...shop,
        syncedAt: inv?.syncedAt ?? null,
        itemCount: inv?.items.length ?? 0,
        modelCount: inv ? inv.items.reduce((sum, i) => sum + (i.models.length || 1), 0) : 0,
        skuStyle: inv?.skuStyle ?? null,
      };
    });
  }
  @Get('shop-catalog') async shopCatalog(@Req() req: CommerceRequest) {
    const shop = this.shopOf(req);
    const identity = await this.s.shopIdentity(shop);
    const inv = this.s.shopInventory(shop);
    const matches = this.s.shopCatalogMatches(shop);
    const products = this.s.catalog.products().filter((p) => !p.archived && p.role === '主商品');
    return {
      shop: identity,
      syncedAt: inv?.syncedAt ?? null,
      itemCount: inv?.items.length ?? 0,
      modelCount: inv ? inv.items.reduce((sum, i) => sum + (i.models.length || 1), 0) : 0,
      skuStyle: inv?.skuStyle ?? null,
      summary: {
        totalProducts: products.length,
        onSale: products.filter((p) => matches[p.code]?.status === 'on_sale').length,
        notListed: products.filter((p) => matches[p.code]?.status === 'not_listed').length,
        unsynced: products.filter((p) => matches[p.code]?.status === 'unsynced').length,
      },
      matches,
    };
  }
  @Post('shop-catalog/sync') async syncShopCatalog(@Req() req: CommerceRequest) {
    const shop = this.shopOf(req);
    await this.s.syncShopInventory(shop, req.userId || 'live-read');
    return this.shopCatalog(req);
  }
  @Get('products') products(@Query() q: Record<string, string>, @Req() req?: CommerceRequest) {
    const shop = this.shopOf(req);
    // The list carries only each product's cover preview; per-photo previews come with GET products/:id.
    const groups = this.s.settingsFor(shop).read().groups;
    const rawProducts = this.s.catalog.products();
    const rawByCode = new Map(rawProducts.map((p) => [p.code, p]));
    const matches = this.s.shopCatalogMatches(shop);
    return this.s.catalog.list(q).map(p => {
      const shopMatch = matches[p.id];
      const raw = rawByCode.get(p.id);
      const firstMatchedItem = shopMatch?.matchedItems[0];
      const resolvedWeight = raw
        ? resolveProductWeight(
            raw,
            rawProducts,
            shopMatch?.referenceWeight
              ? { weight: shopMatch.referenceWeight, shopName: shopMatch.shopName, itemId: firstMatchedItem?.itemId }
              : undefined,
          )
        : p.resolvedWeight;
      return {
        ...p,
        resolvedWeight,
        shopMatch,
        catalogGroup: groups.find(g => g.id === p.catalogGroup)?.id,
        suggestedGroup: groups.find(g => g.name === suggestedGroup({ id: 0, title: p.name + ' ' + p.category, category: p.category }))?.id,
        assets: p.assets.map(({ thumbnail: _preview, ...asset }) => asset),
      };
    });
  }
  @Post('products') createProduct(@Body() b: Payload) {
    return this.s.catalog.create(b);
  }
  @Get('products/categories') productCategories() {
    return this.s.catalog.categories();
  }
  @Get('products/folders') folders(@Query('source') source: string) {
    return this.s.catalog.folders(source);
  }
  @Get('products/sync') catalogSyncStatus(){
    return {...syncStatus(this.s.catalog),groups:this.s.settings.read().groups};
  }
  @Post('products/sync') syncProducts(){return syncCatalog(this.s.catalog,true);}
  @Post('products/assign-groups') assignGroups(@Body() b:Payload){
    return this.s.catalog.assignGroups(b.items,this.s.settings.read().groups.map(g=>g.id));
  }
  @Post('products/suggest') async suggest(@Body() b:Payload){
    if(typeof b.id!=='string') return fail('请选择商品');
    const catalog=this.s.catalog, p=catalog.detail(b.id);
    const groups=this.s.settings.read().groups;
    const facts=p.paramStatus==='confirmed'?Object.entries(p.params).filter(([k,v])=>v.trim()&&k.length+v.length<=157).slice(0,60).map(([k,v])=>k+' · '+v):[];
    const categories=catalog.categories();
    const ai=this.s.ai, plan=this.s.aiStatus().planner&&ai instanceof LiveCommerceAi;
    const key=digest(JSON.stringify([p.name,p.category,facts,groups,categories,plan]));
    const kind='catalog-classification/'+this.s.shop;
    const previous=this.s.db.get(kind,key);
    if(previous) return previous;
    const guess=plan?await ai.catalogSuggestion(p.name,facts,groups.map(g=>g.name),categories):undefined;
    const group=guess?.group||suggestedGroup({id:0,title:p.name+' '+p.category,category:p.category});
    const result={groupId:groups.find(g=>g.name===group)?.id,category:guess?.category,role:guess?.role};
    this.s.db.put(kind,key,result);
    return result;
  }
  @Post('products/scan') scan(@Body() b: Payload) {
    return this.s.catalog.scan(b.source, b.folder);
  }
  @Post('products/browser-scan') scanBrowser(@Body() b: Payload) {
    return this.s.catalog.scanBrowser({ folder: b.folder, files: b.files, scanId: b.scanId, part: b.part, parts: b.parts });
  }
  @Post('products/browser-original') original(@Body() b: Payload) {
    if (Array.isArray(b.hashes) && b.data === undefined) return this.s.catalog.missingOriginals(b.hashes);
    return this.s.catalog.saveOriginal(b.hash, b.data);
  }
  @Post('products/import') sheet(@Body() b: Payload) {
    return this.s.catalog.importSheet(b);
  }
  @Post('products/confirm') confirm(@Body() b: Payload) {
    return this.s.catalog.confirm({ items: b.items });
  }
  @Get('products/price-pending') pendingPrices(@Query('history') history?: string) {
    return this.s.catalog.pendingPrices(history==='1');
  }
  @Post('products/price-pending/confirm') confirmPrices(@Body() b: Payload) {
    if (b.action==='archive') return this.s.catalog.archivePrices({name:b.name,version:b.version,archived:b.archived});
    return this.s.catalog.confirmPrices({ name: b.name, version: b.version, parts: b.parts });
  }
  @Post('products/batches') startBatch(@Body() b: Payload) {
    return this.s.catalog.startBatch({ action: b.action, ids: b.ids, all: b.all, requestId: b.requestId });
  }
  @Get('products/batches/:id') getBatch(@Param('id') id: string) {
    return id.startsWith('photos-') ? this.s.photoJobs.batch(id) : this.s.catalog.batch(id);
  }
  @Post('products/batches/:id/next') nextBatch(@Param('id') id: string) {
    return this.s.catalog.nextBatch(id);
  }
  @Get('products/photo-scans') photoScans() {
    return this.s.photoJobs.progress();
  }
  @Post('products/photo-scans/retry') retryPhotoScan(@Body() b: Payload) {
    this.s.photoJobs.retry(b.folder);
    return this.s.photoJobs.progress();
  }
  @Post('products/:id/asset-use') assetUse(@Param('id') id: string, @Body() b: Payload) {
    return this.s.catalog.setAssetUse(id,{hash:b.hash,kind:b.kind,version:b.version});
  }
  @Get('products/:id') product(@Param('id') id: string, @Req() req?: CommerceRequest) {
    const shop = this.shopOf(req);
    const detail = this.s.catalog.detail(id);
    const matches = this.s.shopCatalogMatches(shop);
    const shopMatch = matches[detail.id];
    const rawProducts = this.s.catalog.products();
    const raw = rawProducts.find((p) => p.code === detail.id);
    const firstMatchedItem = shopMatch?.matchedItems[0];
    const resolvedWeight = raw
      ? resolveProductWeight(
          raw,
          rawProducts,
          shopMatch?.referenceWeight
            ? { weight: shopMatch.referenceWeight, shopName: shopMatch.shopName, itemId: firstMatchedItem?.itemId }
            : undefined,
        )
      : detail.resolvedWeight;
    return { ...detail, resolvedWeight, shopMatch };
  }
  @Patch('products/:id') editProduct(@Param('id') id: string, @Body() b: Payload) {
    if (b.action==='clear-parameter-file') return this.s.catalog.clearParameterFile(id,{version:b.version,source:b.source});
    return this.s.catalog.edit(id, { fields: b.fields, version: b.version, groupId:b.groupId }, b.groupId===undefined?[]:this.s.settings.read().groups.map(g=>g.id));
  }
  @Post('products/:id/images') addImage(@Param('id') id:string,@Body() b:Payload) {
    if (b.action==='remove') return this.s.catalog.removeImage(id,{version:b.version,group:b.group,hash:b.hash});
    return this.s.catalog.addImage(id,{version:b.version,group:b.group,data:b.data,name:b.name});
  }
  @Post('products/:id/recognize') recognize(@Param('id') id: string) {
    return this.s.catalog.recognize(id);
  }
  @Post('products/:id/white-restore') restoreWhite(@Param('id') id: string, @Body() b: Payload) {
    return this.s.catalog.restoreWhite(id, {version: b.version, hash: b.hash});
  }
  @Post('products/:id/white') white(@Param('id') id: string, @Body() b: Payload) {
    return this.s.catalog.white(id, undefined, b);
  }
  @Get('images/:key') async image(@Param('key') key: string, @Res() res: Response) {
    if (!/^[a-f0-9]{64}$/.test(key)) fail('图片编号无效');
    // Serve a safe display format regardless of the input file's extension.
    const bytes = await this.s.displayImage(key, undefined, true);
    // Keys are content hashes, so the browser may keep a copy instead of downloading it on every page.
    res.type('jpeg').set('Cache-Control', 'private, max-age=86400').send(bytes);
  }
  @Get('live-inventory') async liveInventory(@Req() req: CommerceRequest) {
    const shop = this.shopOf(req);
    return { shop: await this.s.shopIdentity(shop), items: await inventory(this.s.platform(shop, req.userId || 'live-read'), true) };
  }
  @Get('links') links(@Query() q: Record<string, string>, @Req() req?: CommerceRequest) {
    return this.s.links.displayList(q, this.shopOf(req));
  }
  @Get('links/candidates') linkCandidates(@Query() q: Record<string, string>, @Req() req?: CommerceRequest) {
    return this.s.links.catalogCandidates(q, this.shopOf(req));
  }
  @Get('links/blueprints') linkBlueprints(@Req() req?: CommerceRequest) {
    return this.s.blueprints.list(this.shopOf(req));
  }
  @Patch('links/blueprints') saveBlueprint(@Body() b: Payload, @Req() req?: CommerceRequest) {
    const shop = this.shopOf(req);
    if (typeof b.id === 'string' && b.id.trim()) return this.s.blueprints.update(b.id.trim(), b, shop);
    return this.s.blueprints.create(b, shop);
  }
  @Delete('links/blueprints') removeBlueprint(@Query('id') id: string) {
    return this.s.blueprints.remove(id);
  }
  @Get('links/templates') linkTemplates(@Query('sourceShopId') sourceShopId?: string, @Req() req?: CommerceRequest) {
    return this.s.templates.report(this.shopOf(req), sourceShopId);
  }
  @Post('links/sync-catalog') syncCatalogDrafts(@Body() b: Payload, @Req() req?: CommerceRequest) {
    return this.s.links.syncCatalogDrafts(this.shopOf(req), { includeDismissed: Boolean(b?.includeDismissed) });
  }
  @Post('links') async create(@Body() b: Payload, @Req() req?: CommerceRequest) {
    const shop = this.shopOf(req);
    if (b.action === 'syncCatalog') return this.syncCatalogDrafts(b, req);
    if (typeof b.fromBlueprintId === 'string' && b.fromBlueprintId.trim()) {
      return this.s.blueprints.prepare(b.fromBlueprintId.trim(), shop, { name: b.name });
    }
    if (b.fromTemplate && typeof b.fromTemplate === 'object') {
      return this.s.templates.createFromTemplate(b.fromTemplate, shop);
    }
    return this.s.links.create(b, shop);
  }
  @Get('links/:id') detail(@Param('id') id: string, @Req() req?: CommerceRequest) {
    return this.s.links.display(id, this.shopOf(req));
  }
  @Delete('links/:id') removeLink(@Param('id') id: string, @Query('revision') revision: string, @Req() req?: CommerceRequest) {
    return this.s.links.remove(id, Number(revision), this.shopOf(req));
  }
  @Patch('links/:id') async edit(@Param('id') id: string, @Body() b: Payload, @Req() req?: CommerceRequest) {
    const shop = this.shopOf(req);
    await this.s.settingsFor(shop).ensureVouchers();
    return this.s.links.edit(id, b, shop);
  }
  @Post('links/:id/row') async row(@Param('id') id: string, @Body() b: Payload, @Req() req?: CommerceRequest) {
    const shop = this.shopOf(req);
    await this.s.settingsFor(shop).ensureVouchers();
    return this.s.links.row(id, b, shop);
  }
  @Post('links/:id/content/:action') async content(
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() b: Payload,
    @Req() req?: CommerceRequest,
  ) {
    const shop = this.shopOf(req);
    await this.s.settingsFor(shop).ensureVouchers();
    return this.s.links.content(id, action, b, shop);
  }
  @Post('links/:id/publish') publish(@Param('id') id: string, @Body() b: Payload, @Req() r: CommerceRequest) {
    return this.s.links.publish(id, b, r.userId || 'offline', this.shopOf(r));
  }
  @Post('links/:id/retry') retry(@Param('id') id: string, @Req() r: CommerceRequest) {
    return this.s.links.retry(id, r.userId || 'offline', this.shopOf(r));
  }
  @Post('batch/publish') batch(@Body() b: Payload, @Req() r: CommerceRequest) {
    return this.s.links.batch(b, r.userId || 'offline', this.shopOf(r));
  }
  @Post('batch/move') move(@Body() b: Payload, @Req() r?: CommerceRequest) {
    return this.s.links.move(b, this.shopOf(r));
  }
  @Get('config/ai') aiSettings(@Req() req:ScopedRequest) {
    if(commerceViewer(req)?.role!=='admin')throw new ForbiddenException('只有管理员可配置模型');
    return this.s.aiStatus();
  }
  @Post('config/ai') setAi(@Req() req:ScopedRequest,@Body() b:Payload) {
    if(commerceViewer(req)?.role!=='admin')throw new ForbiddenException('只有管理员可配置模型');
    return this.s.models.save(b);
  }
  @Get('config/hero-styles') heroStyles(@Query() query?: Record<string, string>) { return this.s.heroStyles.list(query); }
  @Post('config/hero-styles/generate') generateHeroStyle(@Body() body: Payload) {
    return this.s.heroStyles.generate(body);
  }
  @Post('config/hero-styles') saveHeroStyle(@Body() body: Payload) { return this.s.heroStyles.save(body.style); }
  @Post('config/hero-styles/choose') chooseHeroStyle(@Body() body: Payload) { return this.s.heroStyles.choose(body.style ?? { id: body.id }, body.revision); }
  @Post('config/hero-styles/logo') uploadHeroLogo(@Body() body: Payload) { return this.s.heroStyles.uploadLogo(body.image); }
  @Post('config/hero-styles/scene') generateHeroScene(@Body() body: Payload) { return this.s.heroStyles.generateScene(body); }
  @Delete('config/hero-styles/:id') deleteHeroStyle(@Param('id') id: string) { return this.s.heroStyles.delete(id); }
  @Get('config/discounts') availableDiscounts(@Req() req?: CommerceRequest) {
    return this.s.settingsFor(this.shopOf(req)).availableDiscounts();
  }
  @Get('config') async config(@Req() req?: CommerceRequest) {
    const shop = this.shopOf(req);
    const settings = this.s.settingsFor(shop);
    await settings.ensureVouchers();
    const cfg = settings.read();
    return {
      ...cfg,
      availableBusinessLines: this.availableBusinessLines(cfg.businessLines),
      dismissedAutoCount: this.s.links.dismissedAutoCount(shop),
    };
  }
  @Patch('config/shop-scope') shopScope(@Body() b: Payload, @Req() req?: CommerceRequest) {
    const shop = this.shopOf(req);
    const settings = this.s.settingsFor(shop);
    const wasEnabled = settings.read().autoSyncCatalogDrafts;
    const config = settings.setShopScope(b);
    if (!wasEnabled && config.autoSyncCatalogDrafts) this.s.links.syncEnabledCatalogDraft(shop);
    return {
      ...config,
      availableBusinessLines: this.availableBusinessLines(config.businessLines),
      dismissedAutoCount: this.s.links.dismissedAutoCount(shop),
    };
  }
  @Post('config/detail-themes') detailThemes(@Body() b: Payload, @Req() req?: CommerceRequest) {
    return this.s.settingsFor(this.shopOf(req)).setRequiredThemes(b);
  }
  @Post('config/pricing-preview') async pricingPreview(@Body() b: Payload, @Req() req?: CommerceRequest) {
    const shop = this.shopOf(req);
    await this.s.settingsFor(shop).refreshVouchers();
    return this.s.links.pricing(b.rule, undefined, false, shop);
  }
  @Post('config/pricing') async pricing(@Body() b: Payload, @Req() req?: CommerceRequest) {
    const shop = this.shopOf(req);
    await this.s.settingsFor(shop).refreshVouchers();
    return this.s.links.pricing(b.rule, b.token, true, shop);
  }
  @Post('config/style-preview') stylePreview(@Body() b: Payload, @Req() req?: CommerceRequest) {
    return this.s.links.stylePreview(b, this.shopOf(req));
  }
  @Post('config/default-promotion') async defaultPromotion(@Body() b: Payload, @Req() req?: CommerceRequest) {
    const settings = this.s.settingsFor(this.shopOf(req));
    await settings.ensureVouchers();
    return settings.setDefaultPromotion(b);
  }
  @Post('config/group') group(@Body() b: Payload, @Req() req?: CommerceRequest) {
    return this.s.links.group(b, this.shopOf(req));
  }
  @Post('config/promotion') promotion(@Body() b: Payload, @Req() req?: CommerceRequest) {
    return this.s.settingsFor(this.shopOf(req)).promotion(b);
  }
  @Get('marketing') marketing(@Query('refresh') refresh?: string) {
    return this.s.marketing.overview(refresh === '1');
  }
  @Get('marketing/options') marketingOptions() {
    return this.s.marketing.options();
  }
  @Post('marketing/preview') marketingPreview(@Body() b: Payload) {
    return this.s.marketing.preview(b);
  }
  @Post('marketing/apply') marketingApply(@Body() b: Payload, @Req() r: ScopedRequest) {
    return this.s.marketing.apply(b, r.userId || 'offline');
  }
  @Post('marketing/auto-join') marketingAutoJoin(@Body() b: Payload) {
    return this.s.marketing.setAutoJoin(b);
  }
  @Get('marketing/sku-map') skuMap() {
    return this.s.marketing.skuMap();
  }
  @Get('marketing/sku-map/product-defaults') async skuProductDefaults(@Query('itemId') item: string, @Query('modelId') model: string) {
    const {links} = await this.s.marketing.state(false, true);
    const link = links.find(l => l.itemId === Number(item));
    const variant = link?.models.find(m => m.modelId === Number(model));
    const job = link && this.s.db.get<Job>('job', link.id);
    const weight = job && variant && job.draft.rows.find(row => row.enabled &&
      (job.models[row.sku] === variant.modelId || (!!variant.sku && row.sku === variant.sku)))?.weight;
    return {weight};
  }
  @Post('marketing/sku-map/products') async createSkuProduct(@Body() b: Payload) {
    const {rows} = await this.s.marketing.skuMap();
    const row = rows.find(r => r.itemId === b.itemId && r.modelId === b.modelId && r.sku === b.sku);
    if (!row || (row.state !== 'unmatched' && !(row.state === 'confirmed' && !row.ids.length)))
      return fail('规格对应已更新，请刷新后再试');
    const catalog = this.s.catalog;
    const product = catalog.create({...b.product, type:'主商品'}, id => confirmCreatedSkuProduct(catalog.db, catalog.shop, row, id));
    this.s.marketing.invalidate();
    return product;
  }
  @Post('marketing/sku-map/suggest') suggestSkuMap() {
    return this.s.marketing.suggestSkuMap();
  }
  @Post('marketing/sku-map/confirm') confirmSkuMap(@Body() b: Payload) {
    return this.s.marketing.confirmSkuMap(b);
  }
  @Post('simulation/examples') examples() {
    if (!cockpitOffline()) throw new ForbiddenException();
    return createExamples(this.s);
  }
  @Post('simulation/fail-next') failNext(@Body() b: Payload) {
    if (!cockpitOffline()) throw new ForbiddenException();
    if (![1, 2, 3, 4, 5].includes(b.step)) fail('请选择上架步骤');
    new SimulatedCommerce(this.s.db, this.s.shop).failNext(b.step);
    return { step: b.step };
  }
}
