import { missingVisualAction, hasVisualReady } from './cockpit-catalog';
import type { Commerce } from './cockpit-commerce';
import { fail } from './cockpit-catalog';
import type { Product } from './cockpit-commerce-types';
import { autoAssembleSpec, priceGrid, type GridInput } from './cockpit-phase-price';
import {
  matchCatalogToShop,
  modelMatchesProduct,
  standaloneAccessoryKind,
  type ShopInventorySnapshot,
  type ShopLiveItem,
  type ShopLiveModel,
} from './cockpit-shop-catalog';
import { savedSkuMap } from './cockpit-sku-map';
import { paramStatus } from './cockpit-phase-catalog';
import { resolveProductWeight, shippingWeight } from './cockpit-catalog-parameters';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');

export function isNonSalesLiveItem(item: Pick<ShopLiveItem, 'title'>): boolean {
  return /after\s*sales|non[-\s]?sales|return\s+and\s+exchange|售后|退换货服务|补拍|补差价/i.test(item.title || '');
}

export type LiveTemplateMatchedProduct = {
  id: string;
  name: string;
  family: string;
  role: Product['role'];
  category: string;
  optionName?: string;
  archived: boolean;
  ready: boolean;
  gaps: string[];
  matchedModelCount: number;
  inStockModelCount: number;
  placeholderModelCount: number;
};

export type LiveShopTemplateItem = {
  sourceShopId: string;
  sourceShopName: string;
  sourceItemId: number;
  title: string;
  category: string;
  weight: number | null;
  nonSales: boolean;
  isStandaloneAccessory: boolean;
  structure: {
    tierCount: 0 | 1 | 2;
    tier1Options: string[];
    tier2Options: string[];
    totalModels: number;
    inStockModels: number;
    placeholderModels: number;
    hasCards: boolean;
    hasAccessories: boolean;
  };
  catalogReadiness: 'ready' | 'partial' | 'missing_catalog';
  catalogReadinessLabel: string;
  matchedProducts: LiveTemplateMatchedProduct[];
  unmatchedInStockModels: string[];
  unmatchedPlaceholderModels: string[];
  targetStatus: 'already_listed' | 'in_draft' | 'missing_in_target';
  targetStatusLabel: string;
  targetItemId: number | null;
  targetItemTitle: string | null;
  draftId: string | null;
  draftName: string | null;
  canReuse: boolean;
  reusableMains: string[];
  suggestedName: string;
};

export type ShopCatalogGapItem = {
  sourceShopId: string;
  sourceShopName: string;
  sourceItemId: number;
  title: string;
  category: string;
  totalModels: number;
  inStockModels: number;
  missingLabels: string[];
  sampleSkus: string[];
  targetStatus: LiveShopTemplateItem['targetStatus'];
  kind: 'missing_catalog' | 'incomplete_catalog';
};

export type ShopTemplatesReport = {
  targetShopId: string;
  targetShopName: string;
  sourceShopId: string | null;
  sourceShopName: string | null;
  availableSourceShops: { id: string; name: string; itemCount: number; syncedAt: string }[];
  summary: {
    totalSalesItems: number;
    nonSalesCount: number;
    alreadyInTargetCount: number;
    inDraftCount: number;
    missingInTargetCount: number;
    readyToReuseCount: number;
    partialCount: number;
    missingCatalogCount: number;
  };
  items: LiveShopTemplateItem[];
  catalogGaps: ShopCatalogGapItem[];
};

function parseStructure(item: ShopLiveItem): LiveShopTemplateItem['structure'] {
  const models = item.models || [];
  if (!models.length) {
    return {
      tierCount: 0,
      tier1Options: [],
      tier2Options: [],
      totalModels: 1,
      inStockModels: 1,
      placeholderModels: 0,
      hasCards: false,
      hasAccessories: false,
    };
  }
  const twoTier = models.every((m) => (m.name || '').includes(','));
  const tier1Set = new Set<string>();
  const tier2Set = new Set<string>();
  let inStockModels = 0;
  let placeholderModels = 0;
  let hasCards = false;
  let hasAccessories = false;
  for (const m of models) {
    if (m.stock === 0) placeholderModels++;
    else inStockModels++;
    const label = (m.name || m.sku || '').trim();
    if (twoTier) {
      const idx = label.indexOf(',');
      const t1 = label.slice(0, idx).trim();
      const t2 = label.slice(idx + 1).trim();
      if (t1) tier1Set.add(t1);
      if (t2) tier2Set.add(t2);
    } else if (label) {
      tier1Set.add(label);
    }
    const text = (m.sku + ' ' + m.name).toLowerCase();
    if (/(?:16|32|64|128|256)\s*(?:gb|g|sd)/i.test(text)) hasCards = true;
    if (/\bups\b|\bcord\b|e27\s*cable|cable/i.test(text)) hasAccessories = true;
  }
  return {
    tierCount: twoTier ? 2 : 1,
    tier1Options: [...tier1Set],
    tier2Options: [...tier2Set],
    totalModels: models.length,
    inStockModels,
    placeholderModels,
    hasCards,
    hasAccessories,
  };
}

function modelGroupLabel(m: ShopLiveModel, twoTier: boolean, fallbackTitle: string): string {
  const name = (m.name || '').trim();
  if (twoTier && name.includes(',')) {
    return name.slice(0, name.indexOf(',')).trim() || m.sku || fallbackTitle;
  }
  return name || m.sku || fallbackTitle;
}

function isCardProduct(p: Pick<Product, 'name' | 'category' | 'family'>): boolean {
  return /内存卡|memory card|micro sd/i.test([p.name, p.category, p.family].join(' '));
}

function suggestedLinkName(matched: LiveTemplateMatchedProduct[], title: string): string {
  const active = matched.filter((m) => !m.archived);
  if (!active.length) return title.slice(0, 40);
  if (active.every((m) => m.role === '配件' && isCardProduct(m))) return '内存卡';
  const families = [...new Set(active.map((m) => (m.family || m.name).trim()).filter(Boolean))];
  if (families.length === 1) return families[0];
  if (families.length <= 3) return families.join(' + ');
  return `${families.slice(0, 3).join(' + ')} 等 ${families.length} 款`;
}

export class ShopTemplates {
  constructor(private s: Commerce) {}
  private reportCache = new Map<string, { token: string; report: ShopTemplatesReport }>();

  private syncedSnapshots(): ShopInventorySnapshot[] {
    return this.s.db
      .list<ShopInventorySnapshot>('shop-inventory')
      .filter((snap) => snap && snap.shopId && Array.isArray(snap.items))
      .sort((a, b) => b.items.length - a.items.length);
  }

  private productGaps(p: Product, allProducts: Product[], gapsCache: Map<string, string[]>): string[] {
    const cached = gapsCache.get(p.code);
    if (cached) return cached;
    const gaps: string[] = [];
    if (p.archived) gaps.push('已停用');
    if (!hasVisualReady(p)) gaps.push(missingVisualAction(p).message);
    if (p.cost == null) gaps.push('缺成本');
    if (p.packFee == null) gaps.push('缺打包费');
    const resolvedWeight = resolveProductWeight(p, allProducts);
    const effWeight = shippingWeight(p) || resolvedWeight?.value || p.weight || 0;
    if (!(effWeight > 0)) gaps.push('缺重量');
    if (p.role !== '配件') {
      const resolved = this.s.catalog.forListing(p);
      if (paramStatus(resolved) !== 'confirmed' || !Object.values(resolved.params || {}).some((val) => val.trim())) {
        gaps.push('参数待确认');
      }
      if (!p.category) gaps.push('缺类目');
    } else if ((p.storePrices?.normal ?? p.price) == null) {
      gaps.push('缺售价');
    }
    gapsCache.set(p.code, gaps);
    return gaps;
  }

  report(targetShop = this.s.shop, requestedSourceShopId?: string): ShopTemplatesReport {
    const token = this.s.db.stateToken();
    const cacheKey = `${targetShop}:${requestedSourceShopId || ''}`;
    const hit = this.reportCache.get(cacheKey);
    if (hit && hit.token === token) return hit.report;

    const snapshots = this.syncedSnapshots();
    const targetShopName = this.s.heroBrandFor(targetShop);
    const availableSourceShops = snapshots.map((s) => ({
      id: s.shopId,
      name: s.shopName || this.s.heroBrandFor(s.shopId),
      itemCount: s.items.length,
      syncedAt: s.syncedAt,
    }));

    const sourceSnap =
      (requestedSourceShopId ? snapshots.find((s) => s.shopId === requestedSourceShopId) : undefined) ||
      snapshots.find((s) => s.shopId !== targetShop && s.items.length > 0) ||
      snapshots[0];

    if (!sourceSnap) {
      const empty: ShopTemplatesReport = {
        targetShopId: targetShop,
        targetShopName,
        sourceShopId: null,
        sourceShopName: null,
        availableSourceShops,
        summary: {
          totalSalesItems: 0,
          nonSalesCount: 0,
          alreadyInTargetCount: 0,
          inDraftCount: 0,
          missingInTargetCount: 0,
          readyToReuseCount: 0,
          partialCount: 0,
          missingCatalogCount: 0,
        },
        items: [],
        catalogGaps: [],
      };
      this.reportCache.set(cacheKey, { token, report: empty });
      return empty;
    }

    const sourceShopId = sourceSnap.shopId;
    const sourceShopName = sourceSnap.shopName || this.s.heroBrandFor(sourceShopId);
    const allProducts = this.s.catalog.products();
    const activeProducts = allProducts.filter((p) => !p.archived);
    const archivedProducts = allProducts.filter((p) => p.archived);
    const gapsCache = new Map<string, string[]>();
    const savedMap = savedSkuMap(this.s.db, sourceShopId);

    const targetInv = this.s.shopInventory(targetShop);
    const targetMatches = this.s.shopCatalogMatches(targetShop);
    const targetLinks = this.s.db.list<{ id: string; name: string; spec: GridInput; frozen?: unknown }>(
      'phase-link/' + targetShop,
    );

    // Index target shop live SKUs for catalog-independent item matching (e.g. Humidifier, Dashcam, Dehumidifier)
    const targetSkuIndex = new Map<string, ShopLiveItem[]>();
    for (const tItem of targetInv?.items || []) {
      const skus = tItem.models.length ? tItem.models.map((m) => m.sku) : [tItem.sku];
      for (const sku of skus) {
        const key = norm(sku);
        if (key.length < 4) continue;
        const arr = targetSkuIndex.get(key) || [];
        if (!arr.some((x) => x.id === tItem.id)) arr.push(tItem);
        targetSkuIndex.set(key, arr);
      }
    }

    const items: LiveShopTemplateItem[] = [];
    const catalogGaps: ShopCatalogGapItem[] = [];
    let nonSalesCount = 0;

    for (const item of sourceSnap.items) {
      const nonSales = isNonSalesLiveItem(item);
      if (nonSales) {
        nonSalesCount++;
        continue;
      }

      const structure = parseStructure(item);
      const isAccItem = standaloneAccessoryKind(item) !== null;
      const modelsToCheck: ShopLiveModel[] = item.models.length
        ? item.models
        : [{ id: 0, name: item.title, sku: item.sku, price: item.price, stock: 1 }];

      // Match each live model against catalog products (active preferred, archived fallback)
      const matchedStats = new Map<
        string,
        { product: Product; total: number; inStock: number; placeholder: number }
      >();
      const unmatchedInStock = new Set<string>();
      const unmatchedPlaceholders = new Set<string>();

      for (const m of modelsToCheck) {
        const activeHits = activeProducts.filter((p) => modelMatchesProduct(p, item, m, savedMap) !== null);
        const hits = activeHits.length
          ? activeHits
          : archivedProducts.filter((p) => modelMatchesProduct(p, item, m, savedMap) !== null);
        const isZero = m.stock === 0;
        if (!hits.length) {
          const lbl = modelGroupLabel(m, structure.tierCount === 2, item.title);
          if (isZero) unmatchedPlaceholders.add(lbl);
          else unmatchedInStock.add(lbl);
          continue;
        }
        for (const p of hits) {
          const prev = matchedStats.get(p.code) || { product: p, total: 0, inStock: 0, placeholder: 0 };
          prev.total++;
          if (isZero) prev.placeholder++;
          else prev.inStock++;
          matchedStats.set(p.code, prev);
        }
      }

      const matchedProducts: LiveTemplateMatchedProduct[] = [...matchedStats.values()]
        .map(({ product: p, total, inStock, placeholder }) => {
          const gaps = this.productGaps(p, allProducts, gapsCache);
          return {
            id: p.code,
            name: p.name,
            family: (p.family || '').trim(),
            role: p.role,
            category: p.category || '',
            optionName: p.optionName,
            archived: !!p.archived,
            ready: gaps.length === 0,
            gaps,
            matchedModelCount: total,
            inStockModelCount: inStock,
            placeholderModelCount: placeholder,
          };
        })
        .sort((a, b) => b.inStockModelCount - a.inStockModelCount || a.name.localeCompare(b.name));

      const activeMatched = matchedProducts.filter((m) => !m.archived);
      const activeInStockMatched = activeMatched.filter((m) => m.inStockModelCount > 0);
      const reusableHosts = activeInStockMatched.length ? activeInStockMatched : activeMatched;

      // Avoid mixing main products & accessories in reusableMains
      const hasMainReusable = reusableHosts.some((m) => m.role !== '配件');
      const reusableMains = reusableHosts
        .filter((m) => (hasMainReusable ? m.role !== '配件' : m.role === '配件'))
        .map((m) => m.id);

      const allInStockCovered = unmatchedInStock.size === 0 && reusableMains.length > 0;
      const allReusableReady = reusableMains.length > 0 && reusableHosts.filter((m) => reusableMains.includes(m.id)).every((m) => m.ready);

      const catalogReadiness: LiveShopTemplateItem['catalogReadiness'] =
        reusableMains.length === 0
          ? 'missing_catalog'
          : allInStockCovered && allReusableReady
            ? 'ready'
            : 'partial';

      const catalogReadinessLabel =
        catalogReadiness === 'ready'
          ? '可直接复用'
          : catalogReadiness === 'partial'
            ? unmatchedInStock.size > 0
              ? `部分可复用（缺 ${unmatchedInStock.size} 个在售款式）`
              : '商品库待补齐资料（可先建草稿）'
            : '商品库未建档';

      // Determine target shop status: already_listed | in_draft | missing_in_target
      let targetItem: ShopLiveItem | undefined;
      if (targetShop === sourceShopId) {
        targetItem = item;
      } else if (targetInv) {
        // 1. Check via matched active catalog products weighted by source in-stock model share
        const inStockByCode = new Map(
          matchedProducts.map((m) => [m.id, Math.max(1, m.inStockModelCount)]),
        );
        const totalMainWeight = reusableMains.reduce((sum, code) => sum + (inStockByCode.get(code) || 1), 0);
        const productVotes = new Map<number, { item: ShopLiveItem; coveredWeight: number; hitCount: number }>();
        for (const code of reusableMains) {
          const pm = targetMatches[code];
          const w = inStockByCode.get(code) || 1;
          for (const mi of pm?.matchedItems || []) {
            const live = targetInv.items.find((t) => t.id === mi.itemId);
            if (!live) continue;
            const prev = productVotes.get(live.id);
            if (prev) {
              prev.coveredWeight += w;
              prev.hitCount += mi.models.length;
            } else {
              productVotes.set(live.id, { item: live, coveredWeight: w, hitCount: mi.models.length });
            }
          }
        }
        const topProd = [...productVotes.values()]
          .filter((v) => totalMainWeight > 0 && v.coveredWeight >= totalMainWeight * 0.5)
          .sort((a, b) => b.coveredWeight - a.coveredWeight || b.hitCount - a.hitCount)[0];
        if (topProd) {
          targetItem = topProd.item;
        } else if (reusableMains.length === 0) {
          // 2. Fallback to direct live SKU overlap for items not yet in catalog (e.g. Humidifier, Dehumidifier, Dashcam)
          const skuVotes = new Map<number, { item: ShopLiveItem; count: number }>();
          const srcSkus = item.models.length ? item.models.map((m) => m.sku) : [item.sku];
          for (const sku of srcSkus) {
            const key = norm(sku);
            for (const tItem of targetSkuIndex.get(key) || []) {
              if (item.category && tItem.category && item.category !== tItem.category) continue;
              const prev = skuVotes.get(tItem.id);
              if (prev) prev.count += 1;
              else skuVotes.set(tItem.id, { item: tItem, count: 1 });
            }
          }
          const topSku = [...skuVotes.values()].sort((a, b) => b.count - a.count)[0];
          if (topSku && topSku.count > 0) targetItem = topSku.item;
        }
      }

      // Check existing drafts in targetShop covering the reusable mains
      const reusableSet = new Set(reusableMains);
      const matchingDraft =
        reusableMains.length > 0
          ? targetLinks.find(
              (l) =>
                !l.frozen &&
                l.spec.mains.length > 0 &&
                l.spec.mains.some((m) => reusableSet.has(m)) &&
                reusableMains.filter((m) => l.spec.mains.includes(m)).length >= Math.ceil(reusableMains.length / 2),
            )
          : undefined;

      const targetStatus: LiveShopTemplateItem['targetStatus'] = targetItem
        ? 'already_listed'
        : matchingDraft
          ? 'in_draft'
          : 'missing_in_target';
      const targetStatusLabel =
        targetStatus === 'already_listed'
          ? '本店已在售'
          : targetStatus === 'in_draft'
            ? '本店草稿中'
            : '本店未铺货';

      const tpl: LiveShopTemplateItem = {
        sourceShopId,
        sourceShopName,
        sourceItemId: item.id,
        title: item.title,
        category: item.category,
        weight: item.weight,
        nonSales: false,
        isStandaloneAccessory: isAccItem || (reusableMains.length > 0 && reusableHosts.every((m) => m.role === '配件')),
        structure,
        catalogReadiness,
        catalogReadinessLabel,
        matchedProducts,
        unmatchedInStockModels: [...unmatchedInStock],
        unmatchedPlaceholderModels: [...unmatchedPlaceholders],
        targetStatus,
        targetStatusLabel,
        targetItemId: targetItem?.id ?? null,
        targetItemTitle: targetItem?.title ?? null,
        draftId: matchingDraft?.id ?? null,
        draftName: matchingDraft?.name ?? null,
        canReuse: reusableMains.length > 0,
        reusableMains,
        suggestedName: suggestedLinkName(matchedProducts, item.title),
      };
      items.push(tpl);

      if (catalogReadiness === 'missing_catalog' || unmatchedInStock.size > 0 || matchedProducts.some((m) => !m.ready)) {
        const missingLabels = [
          ...unmatchedInStock,
          ...matchedProducts
            .filter((m) => !m.ready && (m.inStockModelCount > 0 || m.archived))
            .map((m) => `${m.name}（${m.gaps.join('、')}）`),
        ];
        if (missingLabels.length) {
          catalogGaps.push({
            sourceShopId,
            sourceShopName,
            sourceItemId: item.id,
            title: item.title,
            category: item.category,
            totalModels: structure.totalModels,
            inStockModels: structure.inStockModels,
            missingLabels,
            sampleSkus: (item.models || []).slice(0, 6).map((m) => m.sku).filter(Boolean),
            targetStatus,
            kind: catalogReadiness === 'missing_catalog' ? 'missing_catalog' : 'incomplete_catalog',
          });
        }
      }
    }

    // Sort: missing_in_target first, then ready -> partial -> missing_catalog
    const targetRank = { missing_in_target: 0, in_draft: 1, already_listed: 2 };
    const readyRank = { ready: 0, partial: 1, missing_catalog: 2 };
    items.sort(
      (a, b) =>
        targetRank[a.targetStatus] - targetRank[b.targetStatus] ||
        readyRank[a.catalogReadiness] - readyRank[b.catalogReadiness] ||
        b.structure.inStockModels - a.structure.inStockModels,
    );

    const result: ShopTemplatesReport = {
      targetShopId: targetShop,
      targetShopName,
      sourceShopId,
      sourceShopName,
      availableSourceShops,
      summary: {
        totalSalesItems: items.length,
        nonSalesCount,
        alreadyInTargetCount: items.filter((i) => i.targetStatus === 'already_listed').length,
        inDraftCount: items.filter((i) => i.targetStatus === 'in_draft').length,
        missingInTargetCount: items.filter((i) => i.targetStatus === 'missing_in_target').length,
        readyToReuseCount: items.filter((i) => i.catalogReadiness === 'ready').length,
        partialCount: items.filter((i) => i.catalogReadiness === 'partial').length,
        missingCatalogCount: items.filter((i) => i.catalogReadiness === 'missing_catalog').length,
      },
      items,
      catalogGaps,
    };
    this.reportCache.set(cacheKey, { token, report: result });
    return result;
  }

  private synthesizeSpec(tpl: LiveShopTemplateItem, targetShop: string): GridInput {
    const allProducts = this.s.catalog.products();
    const activeByCode = new Map(allProducts.filter((p) => !p.archived).map((p) => [p.code, p]));
    const quotes = this.s.catalog.quotes();
    const c = this.s.settingsFor(targetShop).read();

    const mains = tpl.reusableMains.filter((id) => activeByCode.has(id));
    if (!mains.length) fail('该在售商品在商品库中暂无可用的对应商品，请先建档后再复用');

    // Start with smart autoAssembleSpec (handles same-family/cross-family, matrix, kits, cards, unified X999 original)
    const spec = autoAssembleSpec(mains, allProducts, quotes, c.pricing);

    // If the live template has Memory Card second tier and autoAssembleSpec did not attach cards (e.g. quotes missing),
    // attach active catalog memory cards matching the capacities present in the live template (up to Shopee 50-model cap).
    if (!spec.matrix && !tpl.isStandaloneAccessory && tpl.structure.hasCards && !(spec.accessories?.length)) {
      const wantedCaps = new Set<string>();
      for (const opt of [...tpl.structure.tier1Options, ...tpl.structure.tier2Options]) {
        const cap = opt.match(/(?:^|[^0-9])(16|32|64|128|256)\s*(?:gb|g|sd)/i)?.[1];
        if (cap) wantedCaps.add(cap);
      }
      const catalogCards = allProducts
        .filter((p) => !p.archived && p.role === '配件' && isCardProduct(p))
        .filter((p) => {
          const cap = [p.optionName, p.code, p.name].join(' ').match(/(16|32|64|128|256)\s*(?:gb|g|sd)/i)?.[1];
          return !!cap && (!wantedCaps.size || wantedCaps.has(cap));
        })
        .sort((a, b) => {
          const capOf = (p: Product) => Number([p.optionName, p.code, p.name].join(' ').match(/(16|32|64|128|256)/)?.[1] || 999);
          return capOf(a) - capOf(b);
        });
      const hostCount = spec.mains.length + (spec.models?.length ?? 0);
      if (catalogCards.length && hostCount * (catalogCards.length + 1) <= 50) {
        spec.accessories = catalogCards.map((card) => card.code);
        if (hostCount > 1) spec.tierNames = ['Model', 'Memory Card'];
        // Recalculate unified X999/X99 original price so newly attached cards stay within maxOff
        delete spec.original;
        const preview = priceGrid(allProducts, spec, c.pricing, quotes);
        const enabled = preview.rows.filter((r) => r.enabled && !r.placeholder && r.promo > 0);
        if (enabled.length) {
          const minPromo = Math.min(...enabled.map((r) => r.promo));
          const maxPromo = Math.max(...enabled.map((r) => r.promo));
          const maxAllowed = Math.floor(minPromo / (1 - c.pricing.maxOff / 100));
          const defaultOrig = enabled[0].original;
          if (defaultOrig > maxAllowed && maxAllowed > maxPromo) {
            const cand999 = Math.floor((maxAllowed + 1) / 1000) * 1000 - 1;
            const cand99 = Math.floor((maxAllowed + 1) / 100) * 100 - 1;
            const chosen = cand999 > maxPromo ? cand999 : cand99 > maxPromo ? cand99 : maxAllowed;
            if (chosen > maxPromo) spec.original = chosen;
          }
        }
      }
    }

    // Validate before returning
    priceGrid(allProducts, spec, c.pricing, quotes);
    return spec;
  }

  async createFromTemplate(
    body: {
      sourceShopId?: string;
      sourceItemId: number;
      name?: string;
      saveAsBlueprint?: boolean;
    },
    targetShop = this.s.shop,
  ) {
    const itemId = Number(body.sourceItemId);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) fail('请选择有效的参考在售商品');
    const report = this.report(targetShop, body.sourceShopId);
    const tpl = report.items.find((i) => i.sourceItemId === itemId);
    if (!tpl) return fail('在参考店铺中找不到该在售商品，请先同步参考店铺');
    if (!tpl.canReuse) return fail('该在售商品尚未在商品库建档，请先去商品库补充对应商品');

    const spec = this.synthesizeSpec(tpl, targetShop);
    const name = body.name?.trim() || tpl.suggestedName;

    const link = await this.s.links.create(
      {
        name,
        targetShopId: targetShop,
        ...spec,
      },
      targetShop,
    );

    const blueprint = body.saveAsBlueprint
      ? this.s.blueprints.create(
          {
            name,
            description: `复用自 ${tpl.sourceShopName} #${tpl.sourceItemId}`,
            source: 'from_shop_template',
            sourceShopId: tpl.sourceShopId,
            sourceShopName: tpl.sourceShopName,
            sourceItemId: tpl.sourceItemId,
            referenceWeight: tpl.weight,
            referenceCategoryId: tpl.category,
            ...spec,
          },
          targetShop,
        )
      : undefined;

    return { link, blueprint };
  }
}
