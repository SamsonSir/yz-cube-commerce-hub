import { defaultDetailThemes, detailThemesOf, type DetailTheme } from './cockpit-phase-ai';
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { cockpitOffline } from './cockpit-mode';
import { fail, normalizeBusinessLine } from './cockpit-catalog';
import { CommerceStore } from './cockpit-catalog-store';
import type { DiscountPlan, Voucher, VoucherPlan } from './cockpit-commerce-types';
import { boundDiscount, platformDiscounts } from './cockpit-publish-activity';
import { defaultPricing, validateSkuConfig } from './cockpit-phase-price';
import type { SkuNamingConfig } from './cockpit-shop-catalog';
import { defaultStyle, readStyle, type BackgroundMode } from './cockpit-hero-style';
import { customHeroStyles } from './cockpit-hero-styles';
import { boundVoucher, existingVouchers } from './cockpit-publish-voucher';
import { type Platform, voucherBody } from './cockpit-publish-platform';
import { type LiveItem, suggestedGroup } from './cockpit-live-groups';

export type GroupConfig = { id: string; name: string };
export type DefaultPromotion = { mode: 'auto' | 'original'; discountId: number | null; voucherId: number | null };
type LegacyGroup = GroupConfig & Partial<Pick<DefaultPromotion, 'discountId' | 'voucherId'>>;
export type DiscountConfig = {
  id: number;
  name: string;
  start: number;
  end: number;
  plan?: DiscountPlan;
  platformId?: number | null;
};
export type CouponConfig = DiscountConfig & Voucher & { scope: 'shop' | 'group'; quantity: number; existing?: boolean; disabledReason?: string; currentUsage?: number; voucherPlan?: VoucherPlan };
export type StoreSettings = {
  autoSyncCatalogDrafts?: boolean;
  revision: number;
  titlePrefix: string;
  customTitlePrefix?: string;
  businessLines?: string[];
  availableBusinessLines?: string[];
  skuConfig?: SkuNamingConfig;
  detailSuggestions?: string[];
  requiredThemes?: (string | DetailTheme)[];
  pricing: typeof defaultPricing;
  style: typeof defaultStyle;
  heroBackgrounds?: Record<string, BackgroundMode>;
  groups: GroupConfig[];
  defaultPromotion: DefaultPromotion;
  discounts: DiscountConfig[];
  coupons: CouponConfig[];
  platformVouchers?: CouponConfig[];
  voucherReadError?: string;
  shopVoucherId: number | null;
  learned: Record<string, number>;
};
function detailSuggestionsFor(businessLines: string[] = []): string[] {
  const home = ['产品尺寸', '承重实测', '使用场景', '安装方式', '材质细节', '容量对比', '规格怎么选'];
  const security = ['安装方式', '夜视效果', '手机远程查看', '双向对讲', '清晰度对比', '规格怎么选'];
  if (!businessLines.some(line => /收纳|家居|家具|日用|厨房|置物/.test(line))) return security;
  if (!businessLines.some(line => /安防|3c|监控|摄像|数码/i.test(line))) return home;
  return [...new Set([...home, ...security])];
}
export function nameOf(input: unknown, max = 100) {
  if (typeof input !== 'string' || !input.trim() || input.trim().length > max) return fail('请填写有效名称');
  return input.trim();
}
export function assertVersion(received: unknown, current: number) {
  if (received !== current) throw new ConflictException('资料已更新，请刷新后再试');
}
export const commerceShop = () => process.env.COCKPIT_COMMERCE_SHOP_ID || (cockpitOffline() ? 'sim-ph' : '');
export class ShopSettings {
  constructor(
    private db: CommerceStore,
    private shop: string,
    private platform: Platform,
  ) {}
  private platformCoupons?: CouponConfig[];
  private voucherError?: string;
  private vouchersReadAt = 0;
  private voucherRevision = 0;
  voucherState() {
    return `${this.voucherRevision}:${this.voucherError ? 'e' : 'ok'}`;
  }
  ensureVouchers() {
    if (this.platformCoupons && !this.voucherError) {
      if (Date.now() - this.vouchersReadAt >= 300000 && !this.voucherRequest) {
        void this.refreshVouchers();
      }
      return Promise.resolve();
    }
    if (this.voucherRequest) return this.voucherRequest;
    return this.refreshVouchers();
  }
  private voucherRequest?: Promise<void>;
  refreshVouchers() {
    if (!this.voucherRequest) {
      this.voucherRequest = existingVouchers(this.platform)
        .then(coupons => {
          this.platformCoupons = coupons;
          this.vouchersReadAt = Date.now();
          this.voucherError = undefined;
          this.voucherRevision++;
        })
        .catch(() => {
          this.platformCoupons = [];
          this.voucherError = '店铺优惠券读取失败，到手价未含店铺券';
          this.voucherRevision++;
        })
        .finally(() => { this.voucherRequest = undefined; });
    }
    return this.voucherRequest;
  }
  read(): StoreSettings {
    let stored = this.db.get<StoreSettings>('phase-config', this.shop);
    if (stored && !stored.defaultPromotion) {
      stored = this.db.transaction(() => {
        const current = this.db.get<StoreSettings>('phase-config', this.shop)!;
        if (current.defaultPromotion) return current;
        const groups: LegacyGroup[] = current.groups;
        const old = groups.find(g => g.id === 'default');
        const discountId = old?.discountId ?? null;
        const voucherId = old?.voucherId ?? null;
        current.defaultPromotion = {mode: discountId !== null || voucherId !== null ? 'auto' : 'original', discountId, voucherId};
        current.groups = groups.map(({id, name}) => ({id, name}));
        const different = groups.filter(g => g.id !== 'default' && (g.discountId != null || g.voucherId != null)
          && ((g.discountId ?? null) !== discountId || (g.voucherId ?? null) !== voucherId));
        this.db.put('phase-promotion-migration', this.shop, {previousGroups:different});
        this.db.put('phase-config', this.shop, current);
        return current;
      });
    }
    const config = stored ?? {
      revision: 0, titlePrefix: '', pricing: { ...defaultPricing }, style: { ...defaultStyle },
      groups: [{ id: 'default', name: '默认组' }],
      defaultPromotion: { mode: 'original', discountId: null, voucherId: null },
      discounts: [], coupons: [], shopVoucherId: null, learned: {},
    } satisfies StoreSettings;
    for (const d of config.discounts) d.platformId = boundDiscount(this.db, this.shop, d.id);
    const now = Date.now() / 1000;
    const platformVouchers = this.platformCoupons?.map(v => ({
      ...v, disabledReason: v.end <= now ? '已结束' : v.disabledReason,
    }));
    const platforms = new Map(platformVouchers?.map(v => [v.platformId, v]));
    const linked = new Set<number>();
    const coupons: CouponConfig[] = config.coupons.map(local => {
      const platformId = boundVoucher(this.db, this.shop, local.id) ?? null;
      if (!platformId) return { ...local, platformId, disabledReason: local.end <= now ? '已结束' : undefined };
      linked.add(platformId);
      const existing = platforms.get(platformId);
      if (existing)
        return { ...local, ...existing, id: local.id, name: local.id < 0 ? local.name : existing.name, platformId };
      return { ...local, platformId, disabledReason: this.voucherError ? '读取失败' : platformVouchers ? '店铺券不可用' : undefined };
    });
    for (const v of platformVouchers || []) {
      if (v.scope === 'shop' && v.end > now && !linked.has(v.id)) coupons.push(v);
    }
    const businessLines = config.businessLines?.length
      ? [...new Set(config.businessLines.map(line => normalizeBusinessLine(line)).filter((v): v is string => !!v))]
      : config.businessLines;
    // Titles start with the shop's own name as Shopee reports it (recorded by Commerce.shopIdentity).
    return { ...config, businessLines, autoSyncCatalogDrafts: config.autoSyncCatalogDrafts ?? false, skuConfig: config.skuConfig ?? { mode: 'generic' }, detailSuggestions: detailSuggestionsFor(businessLines), style: readStyle(config.style, customHeroStyles(this.db, this.shop)), titlePrefix: config.customTitlePrefix || (this.db.get<{ name: string }>('shop-identity', this.shop)?.name ?? ''), requiredThemes: detailThemesOf(config.requiredThemes ?? defaultDetailThemes), coupons, platformVouchers, voucherReadError: this.voucherError };
  }
  save(config: StoreSettings) {
    config.revision++;
    const { platformVouchers, voucherReadError, detailSuggestions, availableBusinessLines, ...local } = config;
    const stored = this.db.get<StoreSettings>('phase-config', this.shop)?.coupons || [];
    const previous = new Map(stored.map(v => [v.id, v]));
    // Only local plans and explicitly registered product vouchers belong in the settings record.
    local.coupons = config.coupons.filter(v => !v.existing || v.id < 0 || v.scope === 'group')
      .map(v => previous.get(v.id) || v);
    this.db.put('phase-config', this.shop, local);
    return this.read();
  }
  setShopScope(b: Record<string, unknown>) {
    const config = this.read();
    assertVersion(b.revision, config.revision);
    if (b.customTitlePrefix !== undefined) {
      if (typeof b.customTitlePrefix !== 'string' || b.customTitlePrefix.trim().length > 40 || /[\r\n]/.test(b.customTitlePrefix))
        return fail('请填写有效的标题前缀');
      config.customTitlePrefix = b.customTitlePrefix.trim();
    }
    if (b.businessLines !== undefined) {
      if (!Array.isArray(b.businessLines) || b.businessLines.length > 20) return fail('请核对经营品类');
      config.businessLines = [...new Set(b.businessLines.map(line => normalizeBusinessLine(nameOf(line, 40))!).filter(Boolean))];
    }
    if (b.autoSyncCatalogDrafts !== undefined) {
      if (typeof b.autoSyncCatalogDrafts !== 'boolean') return fail('请核对自动同步设置');
      config.autoSyncCatalogDrafts = b.autoSyncCatalogDrafts;
    }
    if (b.skuConfig !== undefined) config.skuConfig = validateSkuConfig(b.skuConfig);
    return this.save(config);
  }
  setRequiredThemes(b: Record<string, unknown>) {
    const config = this.read();
    assertVersion(b.revision, config.revision);
    if (!Array.isArray(b.requiredThemes) || b.requiredThemes.length > 8)
      return fail('主图以外最多可设 8 个必备主题');
    const themes = b.requiredThemes.map(theme => {
      if (typeof theme === 'string') return {name:nameOf(theme, 60), count:1};
      if (!theme || typeof theme !== 'object') return fail('请核对详情图类型');
      const name = nameOf(theme.name, 60);
      if (!Number.isSafeInteger(theme.count) || theme.count < 1 || theme.count > 8)
        return fail('请核对详情图张数');
      return {name, count:theme.count as number};
    });
    if (themes.reduce((total, theme) => total + theme.count, 0) > 8)
      return fail('主图以外最多可设 8 张详情图');
    if (new Set(themes.map(theme => theme.name)).size !== themes.length) return fail('必备主题重复');
    config.requiredThemes = themes;
    return this.save(config);
  }
  group(config: StoreSettings, id: string) {
    return config.groups.find((g) => g.id === id) || fail('商品组别不存在');
  }
  /** Groups of live items that have no link in this tool, placing items seen for the first time. */
  liveGroups(items: LiveItem[]) {
    const read = () => this.db.get<Record<string, string>>('phase-live-groups', this.shop) ?? {};
    const exists = (id: string | undefined, config: StoreSettings) => !!id && config.groups.some((g) => g.id === id);
    let placed = read();
    if (items.some((item) => !exists(placed[item.id], this.read())))
      placed = this.db.transaction(() => {
        const current = read(), config = this.read();
        let created = false;
        for (const item of items) {
          if (exists(current[item.id], config)) continue;
          const name = suggestedGroup(item);
          let group = name ? config.groups.find((g) => g.name === name) : undefined;
          if (name && !group) {
            group = { id: randomUUID(), name };
            config.groups.push(group);
            created = true;
          }
          current[item.id] = group?.id ?? 'default';
        }
        if (created) this.save(config);
        this.db.put('phase-live-groups', this.shop, current);
        return current;
      });
    return new Map(items.map((item) => [item.id, placed[item.id] ?? 'default']));
  }
  reassignLiveGroup(from: string) {
    const current = this.db.get<Record<string, string>>('phase-live-groups', this.shop) ?? {};
    for (const [id, group] of Object.entries(current)) {
      if (group === from) current[id] = 'default';
    }
    this.db.put('phase-live-groups', this.shop, current);
  }
  moveLive(itemIds: number[], groupId: string) {
    this.group(this.read(), groupId);
    this.db.transaction(() => {
      const current = this.db.get<Record<string, string>>('phase-live-groups', this.shop) ?? {};
      for (const id of itemIds) current[id] = groupId;
      this.db.put('phase-live-groups', this.shop, current);
    });
  }
  terms(config: StoreSettings) {
    const now = Date.now() / 1000;
    return this.publishVouchers(config).filter(v => v.start <= now);
  }
  publishVouchers(config: StoreSettings) {
    const now = Date.now() / 1000;
    return config.coupons.filter(v => {
      if (v.disabledReason || v.end <= now || (v.currentUsage !== undefined && v.currentUsage >= v.quantity))
        return false;
      if (v.scope === 'shop') return v.start <= now && (!!v.platformId || v.id === config.shopVoucherId);
      return config.defaultPromotion.mode === 'auto' && v.id === config.defaultPromotion.voucherId && (v.start <= now || !!v.platformId);
    });
  }
  setDefaultPromotion(b: Record<string, unknown>) {
    const c = this.read();
    assertVersion(b.revision, c.revision);
    const { mode, discountId, voucherId } = b;
    if (mode !== 'original' && mode !== 'auto') return fail('请选择上架活动方式');
    if (mode === 'original') {
      c.defaultPromotion = {mode, discountId:null, voucherId:null};
      return this.save(c);
    }
    if (discountId !== null && (typeof discountId !== 'number' || !c.discounts.some(d => d.id === discountId)))
      return fail('请选择店铺折扣活动');
    if (voucherId !== null) {
      const v = c.coupons.find(coupon => coupon.id === voucherId && coupon.scope === 'group');
      if (!v || typeof voucherId !== 'number') return fail('请选择商品券');
      if (v.disabledReason || v.end <= Date.now()/1000) return fail(v.disabledReason || '商品券已结束');
      if (c.voucherReadError) return fail(c.voucherReadError);
    }
    c.defaultPromotion = {mode, discountId, voucherId: voucherId as number | null};
    return this.save(c);
  }
  async availableDiscounts() {
    const configs = this.read().discounts;
    return (await platformDiscounts(this.platform)).map((d) => ({
      platformId: Number(d.discount_id),
      name: configs.find((c) => c.platformId === d.discount_id)?.name ?? String(d.discount_name),
      start: Number(d.start_time),
      end: Number(d.end_time),
    }));
  }
  async promotion(b: Record<string, any>) {
    if (b.kind === 'voucher' && b.platformId !== undefined) await this.refreshVouchers();
    const config = this.read();
    assertVersion(b.revision, config.revision);
    if (b.kind === 'voucher' && b.platformId !== undefined) {
      if (config.voucherReadError) return fail(config.voucherReadError);
      const v = config.platformVouchers?.find(v => v.platformId === b.platformId && v.scope === 'group');
      if (!v || !Number.isSafeInteger(b.platformId)) return fail('请选择店铺已有的商品券');
      if (v.disabledReason) return fail('所选商品券' + v.disabledReason);
      if (config.coupons.some(c => c.platformId === b.platformId)) return config;
      config.coupons.push(v);
      return this.save(config);
    }
    if (b.kind === 'discount' && b.platformId !== undefined) {
      if (!Number.isSafeInteger(b.platformId) || b.platformId < 1) fail('请选择店铺已有的折扣活动');
      const previous = config.discounts.find((d) => d.platformId === b.platformId);
      if (previous) return config;
      const existing = (await this.availableDiscounts()).find(
        (d) => d.platformId === b.platformId && d.end > Date.now() / 1000,
      );
      if (!existing) return fail('所选折扣活动不可用');
      config.discounts.push({ ...existing, id: existing.platformId });
      return this.save(config);
    }
    const name = nameOf(b.name);
    const { start, end } = b;
    if (![start, end].every(Number.isSafeInteger) || start < 1 || end <= start || end <= Date.now() / 1000)
      fail('请核对活动起止时间');
    if (b.kind === 'discount') {
      const id = Math.min(0, ...config.discounts.map((d) => d.id)) - 1;
      const plan: DiscountPlan = { id, name, start, end, token: randomUUID() };
      config.discounts.push({ id, name, start, end, platformId: null, plan });
    } else if (b.kind === 'voucher') {
      const scope = b.scope;
      if (!['shop', 'group'].includes(scope)) fail('请选择券适用范围');
      const v = b.voucher;
      if (
        !v ||
        ![v.minimum, v.percent, v.amount, v.cap].every(
          (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0,
        )
      )
        fail('请核对优惠券金额');
      const { minimum, percent, amount, cap } = v;
      const { quantity } = b;
      const token = randomUUID();
      const type = scope === 'shop' ? 1 : 2;
      const id = Math.min(0, ...config.coupons.map((c) => c.id)) - 1;
      const voucher = { minimum, percent, amount, cap };
      voucherBody(name, token.slice(0,5), type, { voucher, quantity }, start, []);
      const voucherPlan = { id, name, start, end, token, type, quantity, voucher };
      config.coupons.push({ id, name, start, end, scope, quantity, minimum, percent, amount, cap, voucherPlan, platformId: null });
      if (scope === 'shop') config.shopVoucherId = id;
    } else fail('请选择折扣活动或优惠券');
    return this.save(config);
  }
}
