import { digest, fail } from './cockpit-catalog';
import type { Commerce } from './cockpit-commerce';
import type { SalesOrder } from './cockpit';
import { inheritedCampaigns } from './cockpit-link-campaigns';
import { marketingInventory, skuParts } from './cockpit-marketing-inventory';
import { accessoryFor, clearSkuMapping, sameOptionSpecs, saveSkuMapping, savedSkuMap, skuMappingFor, skuMatchKey, skuTokens, suggestSku } from './cockpit-sku-map';
import { campaignEffect, campaignPeriods, measureCampaign, modelRef, type MarketingLink } from './cockpit-marketing-metrics';
import {
  applyMarketing, dealEdit, editDeal, editVoucher, endMarketing, listMarketing, removeMarketing, validateMarketingPlan, voucherEdit,
  type DealEdit, type MarketingActivity, type MarketingMember, type MarketingPlan, type MarketingSub, type VoucherEdit,
} from './cockpit-marketing-platform';
import { assertVersion, type StoreSettings } from './cockpit-phase-settings';

type Action = 'join' | 'remove' | 'end' | 'edit';
type Body = Record<string, any>;
type State = { at: number; activities: MarketingActivity[]; links: MarketingLink[] };
type Sales = { orders: SalesOrder[]; from: number; note?: string };
export type MarketingReceipt = {
  status: 'done' | 'failed'; campaignId?: number; error?: string;
  steps: { name: string; status: 'done' | 'failed'; message?: string; error?: string }[];
};
const day = 86400;
/** Activities ended longer ago are not read in detail, and effects compare within this window. */
const recentDays = 90;
const now = () => Math.floor(Date.now() / 1000);
const overlaps = (a: { start: number; end: number }, b: { start?: number; end?: number }) =>
  a.start < (b.end ?? Infinity) && (b.start ?? 0) < a.end;
const errorText = (e: unknown) => e instanceof Error ? e.message : '操作未完成';

// A week later the catalog may have the goods, so an unplaced SKU is tried again.
const recentlyTried = (tried: Record<string, number>, row: {sku:string;itemId:number;modelId:number}) => (tried[skuMatchKey(row.sku,row)] ?? tried[skuMatchKey(row.sku)] ?? 0) > Date.now() - 7 * 86400000;
function termsOf(a: MarketingActivity): MarketingPlan {
  return { kind: a.kind, id: a.id, name: a.name, start: a.start, end: a.end, voucher: a.voucher, scope: a.scope,
    quantity: a.quantity, minimum: a.minimum, giftCount: a.giftCount, limit: a.limit, sub: a.subs[0] };
}

export class CommerceMarketing {
  private cache?: State;
  private loading?: Promise<State>;
  constructor(private s: Commerce) {}
  private kind(name: string) { return 'marketing-' + name + '/' + this.s.shop; }
  private generation = 0;
  // A read already in flight predates the change; it must neither fill the cache nor be shared afterwards.
  invalidate() { this.cache = undefined; this.loading = undefined; this.generation++; }
  /** staleOk: the overview page shows a cached read (up to 30 minutes) at once and refreshes it in the background. */
  async state(refresh = false, staleOk = false): Promise<State> {
    const age = this.cache ? Date.now() - this.cache.at : Infinity;
    if (!refresh && age < 120000) return this.cache!;
    if (!refresh && staleOk && age < 30 * 60000) {
      this.load().catch(() => {});
      return this.cache!;
    }
    return this.load();
  }
  private load() {
    if (this.loading) return this.loading;
    const generation = this.generation;
    const loading: Promise<State> = (async () => {
      const [activities, links] = await Promise.all([
        listMarketing(this.s.platform(), now() - recentDays * day),
        marketingInventory(this.s),
      ]);
      const state = { at: Date.now(), activities, links };
      if (generation === this.generation) this.cache = state;
      return state;
    })().finally(() => { if (this.loading === loading) this.loading = undefined; });
    return (this.loading = loading);
  }
  private accessories(links: MarketingLink[]) {
    return links.flatMap(l => l.models.filter(m => m.accessoryCode).map(m => ({
      code: m.accessoryCode!, name: l.name + (m.name && m.name !== l.name ? ' · ' + m.name : ''),
      itemId: l.itemId, modelId: m.modelId, cost: m.cost,
    })));
  }
  /** Platform IDs of the store-level defaults that new listings join. */
  private autoJoin() {
    const plans = inheritedCampaigns(this.s.settings.read());
    return { discountId: plans.find(p => p.kind === 'discount')?.id ?? null, voucherId: plans.find(p => p.kind === 'voucher')?.id ?? null };
  }
  private local(c: StoreSettings, kind: string, id: number) {
    return kind === 'discount' ? c.discounts.find(d => d.id === id || d.platformId === id)?.id
      : c.coupons.find(v => v.scope === 'group' && (v.id === id || v.platformId === id))?.id;
  }
  /** Gift and add-on terms keep the sub-item costing so link estimates need no platform read. */
  async costed(sub: MarketingSub): Promise<MarketingSub> {
    const { links } = await this.state();
    const link = links.find(l => l.itemId === sub.itemId), model = link?.models.find(m => m.modelId === sub.modelId);
    if (!link || !model) return fail('副商品已不在售，请刷新后重新选择');
    return { itemId: sub.itemId, modelId: sub.modelId, price: sub.price, limit: sub.limit, sku: model.sku,
      name: link.name + (model.name && model.name !== link.name ? ' · ' + model.name : ''),
      cost: model.cost, packFee: model.packFee, fee: model.fee };
  }
  async options() {
    await this.s.settings.ensureVouchers();
    const { activities, links } = await this.state();
    const c = this.s.settings.read();
    const live = activities.filter(a => !a.ended && !a.disabledReason);
    return {
      revision: c.revision,
      campaigns: live.filter(a => !(a.kind === 'voucher' && a.scope === 'shop')),
      shopVouchers: live.filter(a => a.kind === 'voucher' && a.scope === 'shop'),
      defaults: inheritedCampaigns(c),
      accessories: this.accessories(links),
    };
  }
  private async sales(): Promise<Sales> {
    const until = now(), from = until - recentDays * day;
    if (this.s.simulated) return { orders: [], from };
    const collector = this.s.collector, shops = this.s.shops;
    if (!collector || !shops) return { orders: [], from, note: '订单数据未接入，暂不能对比效果' };
    const conns = (await shops.list()).filter(c => c.shopId === this.s.shop && c.environment === 'live' &&
      c.status === 'CONNECTED' && c.appId === process.env.COCKPIT_ORDER_APP_ID);
    if (conns.length !== 1) return { orders: [], from, note: '店铺订单授权未配置，暂不能对比效果' };
    const date = (t: number) => new Date((t + 8 * 3600) * 1000).toISOString().slice(0, 10);
    try {
      const view = await collector.salesView(conns[0], date(from), date(until));
      return { orders: view.orders ?? [], from,
        note: view.syncing ? '订单同步中，效果数据稍后更新' : view.complete === false ? '部分订单未读全，效果仅供参考' : undefined };
    } catch (e) {
      return { orders: [], from, note: '订单暂时无法读取：' + errorText(e) };
    }
  }
  private effect(a: MarketingActivity, links: MarketingLink[], sales: Sales) {
    const periods = campaignPeriods(a.start, a.end);
    if (!periods) return null;
    const members = a.kind === 'voucher' && a.scope === 'shop' ? null : a.itemIds;
    const measure = (p: { from: number; to: number }) => p.from < sales.from ? null : campaignEffect(sales.orders, members, links, p);
    return { during: measure(periods.during), before: measure(periods.before) };
  }
  async overview(refresh = false) {
    await this.s.settings.ensureVouchers();
    const [{ activities, links, at }, sales] = await Promise.all([this.state(refresh, true), this.sales()]);
    const c = this.s.settings.read(), auto = this.autoJoin();
    const listed = new Set(activities.map(a => a.kind + a.id));
    return {
      revision: c.revision,
      readAt: at,
      campaigns: activities.map(a => ({
        ...a,
        autoJoin: (a.kind === 'discount' && auto.discountId === a.id) || (a.kind === 'voucher' && auto.voucherId === a.id),
        effect: this.effect(a, links, sales),
      })).sort((a, b) => Number(a.ended) - Number(b.ended) || b.start - a.start),
      // Default campaigns the tool will create on the first listing that uses them.
      plannedDefaults: inheritedCampaigns(c).filter(p => !listed.has(p.kind + p.id)).map(p => ({ kind: p.kind, name: p.name, start: p.start, end: p.end })),
      links: links.map(({ models, ...l }) => ({ ...l, models: models.map(m => ({
        sku: m.sku, name: m.name, modelId: m.modelId, original: m.original, promo: m.promo, costKnown: m.cost != null, cost: m.cost,
      })) })),
      accessories: this.accessories(links),
      effectNote: sales.note,
    };
  }
  private target(b: Body, state: State, allowCurrent = false) {
    const action = (b.action ?? 'join') as Action;
    if (!['join', 'remove', 'end', 'edit'].includes(action)) return fail('请选择活动操作');
    const plan = b.plan as MarketingPlan;
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return fail('请选择活动类型');
    validateMarketingPlan(plan);
    const existing = plan.id === undefined ? undefined
      : state.activities.find(a => a.kind === plan.kind && a.id === plan.id) ?? fail('活动不在近期列表，请刷新');
    if (action !== 'join' && !existing) return fail('请选择店铺已有活动');
    if (existing?.ended) return fail('活动已结束');
    if (action === 'join' && existing?.disabledReason) return fail('活动' + existing.disabledReason);
    const shopWide = plan.kind === 'voucher' && (existing?.scope ?? plan.scope) === 'shop';
    if (shopWide && action === 'remove') return fail('全店券对全店生效，不能移出商品');
    if (action === 'edit') {
      const edit = (b.edit ?? {}) as VoucherEdit & DealEdit;
      if (existing!.kind==='voucher') voucherEdit(existing!,edit);
      else dealEdit(existing!,edit,allowCurrent);
      const chosen = shopWide ? state.links : state.links.filter(l => existing!.itemIds.includes(l.itemId));
      const terms: MarketingPlan = {...termsOf(existing!), ...(edit.name ? {name:edit.name.trim()} : {}),
        end:edit.end ?? existing!.end};
      if (existing!.kind==='voucher') {
        terms.start = edit.start ?? terms.start;
        terms.quantity = edit.quantity ?? terms.quantity;
        terms.voucher = edit.voucher ?? terms.voucher;
      } else if (existing!.kind==='gift') {
        terms.minimum = edit.minimum ?? terms.minimum;
        terms.giftCount = edit.giftCount ?? terms.giftCount;
      } else terms.limit = edit.limit ?? terms.limit;
      const key = digest(JSON.stringify([action, plan, edit]));
      return { action, plan, existing, chosen, prices: {}, priceIssues: [] as string[], terms, shopWide, key, edit };
    }
    let chosen: MarketingLink[];
    if (action === 'end') chosen = state.links.filter(l => existing!.itemIds.includes(l.itemId));
    else if (action === 'join' && (shopWide || b.fullShop === true)) chosen = state.links;
    else {
      if (!Array.isArray(b.linkIds) || b.linkIds.length > 500 || b.linkIds.some((v: unknown) => typeof v !== 'string'))
        return fail('请选择在售商品');
      chosen = [...new Set<string>(b.linkIds)].map(id => state.links.find(l => l.id === id) ?? fail('商品已不在售，请刷新'));
    }
    if (action === 'remove' && chosen.some(l => !existing!.itemIds.includes(l.itemId))) return fail('所选商品不在该活动中');
    if (action !== 'end' && !chosen.length && !shopWide) return fail('请选择在售商品');
    const terms = existing ? termsOf(existing) : plan;
    const input = b.discountPrices ?? {};
    if (typeof input !== 'object' || Array.isArray(input) ||
      Object.values(input).some(v => typeof v !== 'number' || !Number.isFinite(v) || v <= 0)) return fail('请核对折扣价');
    const prices: Record<string, number> = {}, priceIssues: string[] = [];
    // Default discount price: this campaign's current price, else the price in another current discount, else the price table.
    const memberPrice = (a: MarketingActivity | undefined, item: number, model: number) =>
      a?.members.find(x => x.itemId === item)?.models?.find(x => x.modelId === model)?.price;
    const running = state.activities.filter(a => a.kind === 'discount' && !a.ended && a.id !== existing?.id);
    if (plan.kind === 'discount' && action === 'join')
      for (const l of chosen) for (const m of l.models) {
        const other = running.map(a => memberPrice(a, l.itemId, m.modelId)).find(v => v !== undefined);
        const price = Math.round(100 * (input[modelRef(l.itemId,m.modelId)] ?? input[m.sku] ?? memberPrice(existing, l.itemId, m.modelId) ?? other ?? m.promo)) / 100;
        if (!(price > 0) || price >= m.original) priceIssues.push(l.name + ' · ' + (m.name || m.sku) + '：折扣价需低于原价 ' + m.original + '，请展开商品修改规格折扣价');
        prices[modelRef(l.itemId, m.modelId)] = price;
      }
    const key = digest(JSON.stringify([action, plan, shopWide || b.fullShop === true, chosen.map(l => l.id).sort(), prices]));
    return { action, plan, existing, chosen, prices, priceIssues, terms, shopWide, key, edit: undefined as (VoucherEdit & DealEdit) | undefined };
  }
  private measure(t: ReturnType<CommerceMarketing['target']>, state: State) {
    const c = this.s.settings.read(), span = { start: t.terms.start ?? now(), end: t.terms.end ?? Infinity };
    const others = state.activities.filter(a => !a.ended && !(a.kind === t.plan.kind && a.id === t.existing?.id) && overlaps(span, a));
    const shopVouchers = others.filter(a => a.kind === 'voucher' && a.scope === 'shop' && !a.disabledReason && a.voucher)
      .map(a => a.voucher!);
    const prices: Record<string, number> = {};
    for (const a of others.filter(a => a.kind === 'discount'))
      for (const m of a.members) for (const model of m.models ?? []) prices[modelRef(m.itemId, model.modelId)] = model.price;
    Object.assign(prices, t.prices);
    const conflicts: string[] = [...t.priceIssues];
    if (t.action === 'join' || (t.action==='edit' && ['gift','addon'].includes(t.plan.kind))) for (const l of t.chosen) {
      const same = others.find(a => a.itemIds.includes(l.itemId) &&
        (t.plan.kind === 'discount' ? a.kind === 'discount' : ['gift', 'addon'].includes(t.plan.kind) && ['gift', 'addon'].includes(a.kind)));
      if (same) conflicts.push(l.name + ' 已在同时段的' + (same.kind === 'discount' ? '折扣' : same.kind === 'gift' ? '赠品' : '加购') + '活动「' + same.name + '」');
      if (t.terms.sub && t.terms.sub.itemId === l.itemId) conflicts.push(l.name + ' 是副商品，不能同时作为主商品');
    }
    const plansFor = (l: MarketingLink) => [
      ...others.filter(a => a.kind !== 'voucher' || a.scope !== 'shop').filter(a => a.itemIds.includes(l.itemId)).map(termsOf),
      ...((t.action === 'join' || t.action === 'edit') && !t.shopWide ? [t.terms] : []),
    ];
    const vouchers = (t.action === 'join' || t.action === 'edit') && t.shopWide && t.terms.voucher ? [...shopVouchers, t.terms.voucher] : shopVouchers;
    return { ...measureCampaign(t.chosen, plansFor, state.links, vouchers, c.pricing.floor, prices), conflicts };
  }
  async preview(b: Body) {
    await this.s.settings.ensureVouchers();
    const state = await this.state();
    const t = this.target(b, state), result = this.measure(t, state);
    const kind = this.kind('preview');
    this.s.db.removeExpired(kind);
    const token = digest(t.key + ':' + Date.now() + ':' + Math.random());
    if (!result.conflicts.length) this.s.db.put(kind, token, { key: t.key, expires: Date.now() + 30 * 60000 });
    return { ...result, action: t.action, token: result.conflicts.length ? undefined : token };
  }
  async apply(b: Body, actor: string): Promise<MarketingReceipt> {
    if (b.confirmed !== true) return fail('请在页面确认本次活动');
    if (typeof b.requestId !== 'string' || !/^[\w-]{8,64}$/.test(b.requestId)) return fail('缺少本次确认编号，请重新测算');
    const receipts = this.kind('receipt');
    const previous = this.s.db.get<MarketingReceipt>(receipts, b.requestId);
    if (previous?.status === 'done') return previous;
    this.s.assertLiveWrite();
    return this.s.db.exclusive('shop/' + this.s.shop, async () => {
      const state = await this.state(true), t = this.target(b, state, true);
      const saved = typeof b.previewToken === 'string' ? this.s.db.get<{ key: string; expires: number }>(this.kind('preview'), b.previewToken) : undefined;
      if (!saved || saved.key !== t.key || saved.expires < Date.now()) return fail('测算已过期或内容有变化，请重新测算');
      const label = t.action === 'edit' ? (t.plan.kind==='voucher' ? '改券' : '修改活动规则') : t.action === 'end' ? '提前结束活动' : t.action === 'remove' ? '移出商品' : t.existing ? '加入活动' : '创建活动并加入商品';
      const p = this.s.platform(this.s.shop, actor, 'marketing');
      let receipt: MarketingReceipt;
      try {
        let result: MarketingActivity;
        if (t.action === 'join') {
          const members: MarketingMember[] = t.shopWide && !t.existing ? [] : t.chosen.map(l => t.plan.kind === 'discount'
            ? { itemId: l.itemId, models: l.models.map(m => ({ modelId: m.modelId, price: t.prices[modelRef(l.itemId, m.modelId)] })) }
            : { itemId: l.itemId });
          result = await applyMarketing(this.s.db, this.s.shop, p, t.plan, members, 'mkt-' + b.requestId);
        } else if (t.action === 'edit') result = t.plan.kind==='voucher'
          ? await editVoucher(p,t.existing!,t.edit!) : await editDeal(p,t.existing!,t.edit!);
        else if (t.action === 'remove') result = await removeMarketing(p, t.plan.kind, t.existing!.id, t.chosen.map(l => l.itemId));
        else {
          result = await endMarketing(p, t.plan.kind, t.existing!.id);
          const auto = this.autoJoin();
          if ((t.plan.kind === 'discount' && auto.discountId === result.id) || (t.plan.kind === 'voucher' && auto.voucherId === result.id))
            this.release(t.plan.kind, result.id);
        }
        receipt = { status: 'done', campaignId: result.id, steps: [{ name: label, status: 'done',
          message: '已回读平台：' + result.name + ' · ' + result.itemIds.length + ' 个商品' }] };
      } catch (e) {
        receipt = { status: 'failed', error: errorText(e), steps: [{ name: label, status: 'failed', error: errorText(e) }] };
      }
      this.s.db.put(receipts, b.requestId, receipt);
      this.invalidate();
      return receipt;
    });
  }
  /** Every live model SKU and its catalog match: exact codes need nothing, the rest wait for the operator. */
  async skuMap() {
    const { links } = await this.state(false, true);
    const products = this.s.catalog.products(), mapped = savedSkuMap(this.s.db, this.s.shop);
    const bySku = new Map(products.flatMap(p => [p.code, p.merchantCode].filter((k): k is string => !!k).map(k => [k, p] as const)));
    const rows = links.flatMap(l => l.models.map(m => {
      const exact = skuParts(m.sku, bySku, products), saved = skuMappingFor(mapped,m.sku,{itemId:l.itemId,modelId:m.modelId});
      const state = saved?.status === 'confirmed' ? 'confirmed' : exact.length ? 'exact' : saved ? 'suggested' : 'unmatched';
      const kind = /dehumidifier|除湿/i.test(l.name) ? /dehumidifier|除湿/i
        : /humidifier|加湿/i.test(l.name) ? /humidifier|加湿/i : /ag32/i.test(m.name+' '+m.sku) ? /ag32/i : null;
      const missingProduct = kind ? !products.some(p=>p.role==='主商品' && kind.test(p.name+' '+p.category+' '+p.code)) : false;
      return { itemId: l.itemId, modelId: m.modelId, title: l.name, image: l.image, variantImage:m.image ?? l.image,
        missingProduct, sku: m.sku, name: m.name, state,
        ids: state === 'exact' ? exact.map(p => p.code) : saved?.ids ?? [], source: saved?.source ?? null,
        missing: state === 'exact' ? [] : saved?.missing ?? [], cost: m.cost };
    }));
    const tried = this.s.db.get<Record<string, number>>(this.kind('sku-tried'), 'all') ?? {};
    return { rows, products: products.map(p => ({ code: p.code, name: p.name, role: p.role, cost: p.cost, image:p.assets.find(a=>a.group==='白底图')?.hash })),
      untried: rows.filter(r => r.state === 'unmatched' && !recentlyTried(tried, r)).length };
  }
  /** Rules first; AI only names a host the rules could not settle. Suggestions wait for the operator. */
  async suggestSkuMap() {
    const { rows } = await this.skuMap();
    const products = this.s.catalog.products(), hosts = products.filter(p => p.role === '主商品');
    // null: the AI call failed, so the SKU is asked again next time.
    const ai = this.s.aiStatus().planner ? this.s.ai : undefined, asked = new Map<string, string | undefined | null>();
    let failed = 0;
    // A SKU neither rules nor AI could place waits for the operator instead of costing another AI call on every visit.
    const tried = this.s.db.get<Record<string, number>>(this.kind('sku-tried'), 'all') ?? {};
    for (const row of rows.filter(r => r.state === 'unmatched' && !recentlyTried(tried, r))) {
      const found = suggestSku(row.title, row.sku, row.name, products);
      let host = found.host, source: 'rule' | 'ai' = 'rule';
      const key = row.title + '\n' + found.hostText;
      if (!host && ai) {
        if (!asked.has(key)) {
          const candidates = (found.hosts.length ? found.hosts : hosts).map(h => ({ ids: [h.code], label: h.name + ' · ' + (h.merchantCode || h.code) }));
          // The listing's other models tell variants apart: a plain "Solar CCTV" next to "Dual Lens" and "3Lens" ones is single-lens.
          const siblings = [...new Set(rows.filter(r => r.itemId === row.itemId).map(r => skuTokens(r.sku, r.name).host))];
          const result = await ai.matchPriceRow({ family: row.title + ' | models in this listing: ' + siblings.join('; '),
            variant: found.hostText + ' / ' + row.name, candidates })
            .catch(() => { failed++; return null; });
          asked.set(key, result === null ? null : result.confidence >= 0.85 && result.ids.length === 1 ? result.ids[0] : undefined);
        }
        host = hosts.find(h => h.code === asked.get(key));
        source = 'ai';
      }
      if (!host) { if (asked.get(key) !== null) tried[skuMatchKey(row.sku,row)] = Date.now(); continue; }
      const { options } = skuTokens(row.sku, row.name), parts: string[] = [], missing: string[] = [];
      for (const option of options) {
        const part = accessoryFor(option, host, products);
        if (part) parts.push(part.code); else missing.push(option);
      }
      saveSkuMapping(this.s.db, this.s.shop, row.sku, { ids: [host.code, ...parts], status: 'suggested', source, missing, at: Date.now() },row);
    }
    this.s.db.put(this.kind('sku-tried'), 'all', tried);
    return { ...await this.skuMap(), ai: { available: !!ai, asked: asked.size, failed } };
  }
  async confirmSkuMap(b: Body) {
    let items = b?.items;
    const missingParts = new Map<string,string[]>();
    if (b?.sameOption) {
      const {rows} = await this.skuMap();
      const {itemId,modelId,main,additional} = b.sameOption;
      const primary = rows.find(row=>row.itemId===itemId && row.modelId===modelId);
      const catalog = this.s.catalog.products();
      const host = catalog.find(p=>p.code===main && p.role==='主商品');
      if (!primary || !host || primary.state==='exact') return fail('请重新选择规格和主商品');
      const peers = sameOptionSpecs(primary,rows);
      if (additional!==undefined && additional!==peers.length)
        return fail('同名规格已变动，请刷新后重新确认');
      items = [primary,...peers].map(row=>{
        const ids = new Set([host.code]), missing:string[] = [];
        for (const option of skuTokens(row.sku,row.name).options) {
          const part = accessoryFor(option,host,catalog);
          if (part) ids.add(part.code);
          else missing.push(option);
        }
        missingParts.set(skuMatchKey(row.sku,row),missing);
        return {sku:row.sku,itemId:row.itemId,modelId:row.modelId,ids:[...ids]};
      });
    }
    if (!Array.isArray(items) || !items.length || items.length > 500) return fail('请选择要确认的规格');
    const products = new Map(this.s.catalog.products().map(p => [p.code, p])), saved = savedSkuMap(this.s.db, this.s.shop);
    const inventory = items.some(item=>item?.itemId!==undefined || item?.modelId!==undefined) ? (await this.skuMap()).rows : [];
    for (const item of items) {
      if (!item || typeof item.sku !== 'string' || item.sku.length > 200 || (item.reset !== true && (!Array.isArray(item.ids) || item.ids.length > 6)))
        return fail('规格对应内容无效');
      if (item.itemId!==undefined || item.modelId!==undefined) {
        const row = inventory.find(row=>row.itemId===item.itemId && row.modelId===item.modelId && row.sku===item.sku);
        if (!row || row.state==='exact') return fail('规格已变动，请刷新后重新确认');
      } else if (!item.sku.trim()) return fail('规格对应内容无效');
      if (item.reset === true) continue;
      const parts = item.ids.map((id: unknown) => typeof id === 'string' && products.get(id) || fail('商品库里没有这个商品，请刷新'));
      if (parts.length && parts[0].role !== '主商品') return fail(item.sku + '：请先选主商品');
      if (parts.slice(1).some((p: { role: string }) => p.role !== '配件') || new Set(item.ids).size !== item.ids.length)
        return fail(item.sku + '：主商品之后只能选配件，且不能重复');
    }
    this.s.db.transaction(() => {
      for (const item of items) {
        const scope = item.itemId===undefined ? undefined : {itemId:item.itemId,modelId:item.modelId};
        if (item.reset === true) {
          clearSkuMapping(this.s.db,this.s.shop,item.sku,scope);
          continue;
        }
        const before = skuMappingFor(saved,item.sku,scope);
        const same = before && JSON.stringify(before.ids) === JSON.stringify(item.ids);
        saveSkuMapping(this.s.db, this.s.shop, item.sku, { ids: item.ids, status: 'confirmed',
          source: same ? before.source : 'operator', missing: missingParts.get(skuMatchKey(item.sku,scope)) ?? (same ? before.missing : []), at: Date.now() },scope);
      }
    });
    // Costs, estimates and effect margins read the confirmed match from now on.
    this.invalidate();
    return this.skuMap();
  }
  private release(kind: 'discount' | 'voucher', id: number) {
    const c = this.s.settings.read(), p = c.defaultPromotion;
    const discountId = kind === 'discount' && this.local(c, kind, id) === p.discountId ? null : p.discountId;
    const voucherId = kind === 'voucher' && this.local(c, kind, id) === p.voucherId ? null : p.voucherId;
    this.s.settings.setDefaultPromotion({ revision: c.revision, mode: discountId !== null || voucherId !== null ? 'auto' : 'original', discountId, voucherId });
  }
  /** New listings join at most one discount and one product voucher automatically (store-level default). */
  async setAutoJoin(b: Body) {
    if (!['discount', 'voucher'].includes(b.kind) || !Number.isSafeInteger(b.id) || typeof b.on !== 'boolean')
      return fail('请选择折扣活动或商品券');
    await this.s.settings.ensureVouchers();
    let c = this.s.settings.read();
    assertVersion(b.revision, c.revision);
    if (b.on) {
      const { activities } = await this.state();
      const a = activities.find(v => v.kind === b.kind && v.id === b.id) ?? fail('活动不在近期列表，请刷新');
      if (a.ended || a.disabledReason) return fail('活动' + (a.disabledReason || '已结束'));
      if (a.kind === 'voucher' && a.scope !== 'product') return fail('全店券本来就对新上架商品生效');
      if (this.local(c, b.kind, b.id) === undefined) c = await this.s.settings.promotion({ kind: b.kind, platformId: b.id, revision: c.revision });
    }
    const auto = c.defaultPromotion.mode === 'auto' ? c.defaultPromotion : { discountId: null, voucherId: null };
    const target = this.local(c, b.kind, b.id) ?? null;
    const pick = (kind: string, current: number | null) => kind !== b.kind ? current : b.on ? target : current === target ? null : current;
    const discountId = pick('discount', auto.discountId), voucherId = pick('voucher', auto.voucherId);
    this.s.settings.setDefaultPromotion({ revision: c.revision,
      mode: discountId !== null || voucherId !== null ? 'auto' : 'original', discountId, voucherId });
    return this.overview();
  }
}
