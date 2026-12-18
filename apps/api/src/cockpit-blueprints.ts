import { missingVisualAction, hasVisualReady } from './cockpit-catalog';
import { randomUUID } from 'node:crypto';
import type { Commerce } from './cockpit-commerce';
import { fail } from './cockpit-catalog';
import type { Product } from './cockpit-commerce-types';
import { autoAssembleSpec, priceGrid, type GridInput, type RowEdit } from './cockpit-phase-price';
import { indexShopSkus, matchLinkToShop, type LinkMatchPrecomputed, type LinkShopMatch } from './cockpit-shop-catalog';
import { specProductIds } from './cockpit-phase-links';
import { afterVoucher } from './cockpit-publish-matrix';
import { paramStatus } from './cockpit-phase-catalog';
import { resolveProductWeight, shippingWeight } from './cockpit-catalog-parameters';
import { catalogThumbnail } from './cockpit-catalog-photos';
import type { PriceQuote } from './cockpit-phase-price';
import type { ShopInventorySnapshot } from './cockpit-shop-catalog';
import type { StoreSettings } from './cockpit-phase-settings';

const BLUEPRINT_KIND = 'link-blueprint';

export type LinkBlueprint = {
  id: string;
  name: string;
  description?: string;
  source: 'manual' | 'from_link' | 'from_shop_template';
  sourceShopId?: string;
  sourceShopName?: string;
  sourceItemId?: number;
  spec: GridInput;
  referenceWeight?: number | null;
  referenceCategoryId?: string;
  createdAt: string;
  updatedAt: string;
};

export type BlueprintProductSummary = {
  id: string;
  name: string;
  family: string;
  role: Product['role'];
  category: string;
  optionName?: string;
  archived: boolean;
  missing: boolean;
  ready: boolean;
  gaps: string[];
};

export type BlueprintView = {
  id: string;
  name: string;
  description?: string;
  source: LinkBlueprint['source'];
  sourceShopId?: string;
  sourceShopName?: string;
  sourceItemId?: number;
  spec: GridInput;
  createdAt: string;
  updatedAt: string;
  isCrossFamily: boolean;
  isStandaloneAccessory: boolean;
  isMatrix: boolean;
  families: string[];
  products: BlueprintProductSummary[];
  readiness: 'ready' | 'incomplete' | 'broken';
  readinessLabel: string;
  existingDraftId: string | null;
  existingDraftName: string | null;
  shopMatch: LinkShopMatch | null;
  summary: {
    thumbnail: string | null;
    specCount: number;
    inStockCount: number;
    placeholderCount: number;
    tierNames: string[];
    original: number[];
    promo: number[];
    final: number[];
    marginAfter: number[];
  };
};

const range = (values: number[]) => (values.length ? [Math.min(...values), Math.max(...values)] : []);

function cleanSpecForBlueprint(spec: GridInput): GridInput {
  const cleanedOverrides: Record<string, RowEdit> = {};
  for (const [k, v] of Object.entries(spec.overrides || {})) {
    const next: RowEdit = {};
    if (v.promo !== undefined) next.promo = v.promo;
    if (v.original !== undefined) next.original = v.original;
    if (v.stock !== undefined) next.stock = v.stock;
    if (v.enabled !== undefined) next.enabled = v.enabled;
    if (v.placeholder !== undefined) next.placeholder = v.placeholder;
    if (v.weight !== undefined) next.weight = v.weight;
    if (v.sku !== undefined) next.sku = v.sku;
    if (Object.keys(next).length) cleanedOverrides[k] = next;
  }
  return {
    mains: [...spec.mains],
    ...(spec.models?.length ? { models: structuredClone(spec.models) } : {}),
    ...(spec.matrix ? { matrix: structuredClone(spec.matrix) } : {}),
    ...(spec.accessories?.length ? { accessories: [...spec.accessories] } : {}),
    ...(spec.bundles?.length ? { bundles: structuredClone(spec.bundles) } : {}),
    ...(spec.tierNames?.length ? { tierNames: [...spec.tierNames] } : {}),
    ...(spec.original !== undefined ? { original: spec.original } : {}),
    ...(spec.stock !== undefined ? { stock: spec.stock } : {}),
    ...(spec.skuConfig ? { skuConfig: structuredClone(spec.skuConfig) } : {}),
    ...(Object.keys(cleanedOverrides).length ? { overrides: cleanedOverrides } : {}),
  };
}

function defaultBlueprintName(hosts: Product[]): string {
  if (!hosts.length) return '组合蓝图';
  if (hosts.length === 1) return hosts[0].name;
  const isCard = (p: Product) => /内存卡|memory card|micro sd/i.test([p.name, p.category, p.family].join(' '));
  if (hosts.every(isCard)) return '内存卡组合';
  const distinctFamilies = [...new Set(hosts.map((p) => (p.family || p.name).trim()).filter(Boolean))];
  if (distinctFamilies.length === 1) return distinctFamilies[0];
  const head = distinctFamilies.slice(0, 3).join(' + ');
  return distinctFamilies.length > 3 ? `${head} 等 ${distinctFamilies.length} 款` : head;
}

type BlueprintReadBatch = {
  allProducts: Product[];
  byCode: Map<string, Product>;
  quotes: PriceQuote[];
  c: StoreSettings;
  terms: ReturnType<ReturnType<Commerce['settingsFor']>['terms']>;
  inv: ShopInventorySnapshot | undefined;
  shopName: string;
  shopWeights: Record<string, { weight: number | null; shopName?: string; itemId?: number }>;
  existingLinks: { id: string; name: string; spec: GridInput; frozen?: unknown }[];
  matchPrecomputed: LinkMatchPrecomputed;
};

export class PhaseBlueprints {
  constructor(private s: Commerce) {}
  private listCache = new Map<string, { token: string; views: BlueprintView[] }>();

  rawList(): LinkBlueprint[] {
    return this.s.db
      .list<LinkBlueprint>(BLUEPRINT_KIND)
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  get(id: string): LinkBlueprint {
    return this.s.db.get<LinkBlueprint>(BLUEPRINT_KIND, id) || fail('组合蓝图不存在');
  }

  private createBatch(targetShop: string): BlueprintReadBatch {
    const allProducts = this.s.catalog.products();
    const byCode = new Map(allProducts.map((p) => [p.code, p]));
    const quotes = this.s.catalog.quotes();
    const settings = this.s.settingsFor(targetShop);
    const c = settings.read();
    const terms = settings.terms(c);
    const inv = this.s.shopInventory(targetShop);
    const shopName = this.s.heroBrandFor(targetShop);
    const catalogMatches = this.s.shopCatalogMatches(targetShop);
    const shopWeights: Record<string, { weight: number | null; shopName?: string; itemId?: number }> = {};
    for (const [code, m] of Object.entries(catalogMatches)) {
      if (m.referenceWeight != null && m.referenceWeight > 0) {
        shopWeights[code] = { weight: m.referenceWeight, shopName: m.shopName, itemId: m.matchedItems[0]?.itemId };
      }
    }
    const existingLinks = this.s.db.list<{ id: string; name: string; spec: GridInput; frozen?: unknown }>(
      'phase-link/' + targetShop,
    );
    return {
      allProducts,
      byCode,
      quotes,
      c,
      terms,
      inv,
      shopName,
      shopWeights,
      existingLinks,
      matchPrecomputed: { byCode, productMatches: catalogMatches, allShopSkus: indexShopSkus(inv) },
    };
  }

  private summarizeProduct(id: string, byCode: Map<string, Product>, allProducts: Product[]): BlueprintProductSummary {
    const p = byCode.get(id);
    if (!p) {
      return {
        id,
        name: id,
        family: '',
        role: '主商品',
        category: '',
        archived: false,
        missing: true,
        ready: false,
        gaps: ['商品库中已删除'],
      };
    }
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
    }
    return {
      id: p.code,
      name: p.name,
      family: (p.family || '').trim(),
      role: p.role,
      category: p.category || '',
      optionName: p.optionName,
      archived: !!p.archived,
      missing: false,
      ready: gaps.length === 0,
      gaps,
    };
  }

  view(bp: LinkBlueprint, targetShop = this.s.shop, batch?: BlueprintReadBatch): BlueprintView {
    const ctx = batch ?? this.createBatch(targetShop);
    const { allProducts, byCode, quotes, c, terms, inv, shopName, shopWeights, existingLinks, matchPrecomputed } = ctx;
    const atOriginal = c.defaultPromotion.mode === 'original' || c.defaultPromotion.discountId === null;

    const mainSummaries = bp.spec.mains.map((id) => this.summarizeProduct(id, byCode, allProducts));
    const allRefIds = [...new Set(specProductIds(bp.spec))];
    const missingAny = allRefIds.some((id) => !byCode.has(id));
    const archivedAny = allRefIds.some((id) => byCode.get(id)?.archived);
    const families = [...new Set(mainSummaries.map((m) => m.family || m.name).filter(Boolean))];
    const isCrossFamily = families.length >= 2;
    const isStandaloneAccessory = mainSummaries.length > 0 && mainSummaries.every((m) => !m.missing && m.role === '配件');
    const isMatrix = !!bp.spec.matrix;

    // Check if target shop already has an open draft with the exact same main product set
    const bpMainsKey = JSON.stringify([...bp.spec.mains].sort());
    const existingDraft = existingLinks.find(
      (l) => !l.frozen && JSON.stringify([...l.spec.mains].sort()) === bpMainsKey,
    );

    const firstMain = byCode.get(bp.spec.mains[0]);
    const defaultThumb = firstMain ? catalogThumbnail(firstMain)?.hash ?? null : null;
    let shopMatch: LinkShopMatch | null = null;
    let summary: BlueprintView['summary'] = {
      thumbnail: defaultThumb,
      specCount: 0,
      inStockCount: 0,
      placeholderCount: 0,
      tierNames: bp.spec.matrix?.tierNames ? [...bp.spec.matrix.tierNames] : [...(bp.spec.tierNames || [])],
      original: [],
      promo: [],
      final: [],
      marginAfter: [],
    };

    if (!missingAny) {
      try {
        const grid = priceGrid(allProducts, bp.spec, c.pricing, quotes, terms, { shopWeights, shopStyle: inv?.skuStyle });
        if (atOriginal) {
          for (const row of grid.rows) {
            const final = Math.min(row.original, ...terms.map((v) => afterVoucher(row.original, v)));
            row.final = final;
          }
        }
        const enabled = grid.rows.filter((r) => r.enabled);
        const selling = enabled.filter((r) => !r.placeholder);
        const priceRows = selling.length ? selling : enabled;
        shopMatch = matchLinkToShop(grid.rows, allProducts, inv, this.s.db, targetShop, shopName, matchPrecomputed);
        summary = {
          thumbnail: defaultThumb ?? enabled[0]?.image ?? null,
          specCount: enabled.length,
          inStockCount: selling.length,
          placeholderCount: enabled.filter((r) => r.placeholder).length,
          tierNames: grid.tiers.map((t) => t.name),
          original: [...new Set(range(enabled.map((r) => r.original)))],
          promo: range(priceRows.map((r) => r.promo)),
          final: range(priceRows.map((r) => r.final)),
          marginAfter: range(priceRows.flatMap((r) => (r.marginAfter === null ? [] : [r.marginAfter]))),
        };
      } catch {
        // Keep broken preview safe so UI can still show & clean up the blueprint.
      }
    }

    const readiness: BlueprintView['readiness'] =
      missingAny || archivedAny
        ? 'broken'
        : mainSummaries.every((m) => m.ready)
          ? 'ready'
          : 'incomplete';
    const readinessLabel =
      readiness === 'ready'
        ? '可直接套用'
        : readiness === 'incomplete'
          ? '部分商品资料待补（可先建草稿）'
          : '含已删除或已停用商品';

    return {
      ...bp,
      isCrossFamily,
      isStandaloneAccessory,
      isMatrix,
      families,
      products: mainSummaries,
      readiness,
      readinessLabel,
      existingDraftId: existingDraft?.id ?? null,
      existingDraftName: existingDraft?.name ?? null,
      shopMatch,
      summary,
    };
  }

  list(targetShop = this.s.shop): BlueprintView[] {
    const token = this.s.db.stateToken() + '|' + this.s.settingsFor(targetShop).voucherState();
    const cached = this.listCache.get(targetShop);
    if (cached && cached.token === token) return cached.views;
    const raw = this.rawList();
    if (!raw.length) {
      this.listCache.set(targetShop, { token, views: [] });
      return [];
    }
    const batch = this.createBatch(targetShop);
    const views = raw.map((bp) => this.view(bp, targetShop, batch));
    this.listCache.set(targetShop, { token, views });
    return views;
  }

  create(body: Record<string, any>, targetShop = this.s.shop): BlueprintView {
    const now = new Date().toISOString();
    const allProducts = this.s.catalog.products();
    const byCode = new Map(allProducts.map((p) => [p.code, p]));
    const quotes = this.s.catalog.quotes();
    const c = this.s.settingsFor(targetShop).read();

    let spec: GridInput;
    let source: LinkBlueprint['source'] = 'manual';
    let sourceShopId: string | undefined;
    let sourceShopName: string | undefined;
    let sourceItemId: number | undefined;
    let fallbackName = '';

    if (typeof body.fromLinkId === 'string' && body.fromLinkId.trim()) {
      const linkShop = (typeof body.sourceShopId === 'string' && body.sourceShopId.trim()) || targetShop;
      const detail = this.s.links.detail(body.fromLinkId.trim(), linkShop);
      spec = cleanSpecForBlueprint(detail.spec);
      source = 'from_link';
      sourceShopId = detail.targetShopId || linkShop;
      sourceShopName = detail.targetShopName || this.s.heroBrandFor(linkShop);
      fallbackName = detail.name;
    } else {
      if (!Array.isArray(body.mains) || !body.mains.length) fail('请先选择组成蓝图的商品');
      const mains: string[] = body.mains.map((id: unknown) => {
        if (typeof id !== 'string' || !id.trim()) return fail('商品编号无效');
        return id.trim();
      });
      const explicitStructure =
        body.models !== undefined ||
        body.matrix !== undefined ||
        body.accessories !== undefined ||
        body.bundles !== undefined;
      const shouldAutoAssemble = body.autoAssemble !== false && !explicitStructure;
      const assembled = shouldAutoAssemble
        ? autoAssembleSpec(mains, allProducts, quotes, c.pricing)
        : undefined;
      spec = cleanSpecForBlueprint(
        assembled
          ? {
              ...assembled,
              ...(body.tierNames !== undefined ? { tierNames: body.tierNames } : {}),
              ...(body.original !== undefined ? { original: body.original } : {}),
              ...(body.overrides !== undefined ? { overrides: body.overrides } : {}),
              ...(body.skuConfig !== undefined ? { skuConfig: body.skuConfig } : {}),
            }
          : {
              mains,
              ...(body.models !== undefined ? { models: body.models } : {}),
              ...(body.matrix !== undefined ? { matrix: body.matrix } : {}),
              ...(body.accessories !== undefined ? { accessories: body.accessories } : {}),
              ...(body.bundles !== undefined ? { bundles: body.bundles } : {}),
              ...(body.tierNames !== undefined ? { tierNames: body.tierNames } : {}),
              ...(body.original !== undefined ? { original: body.original } : {}),
              ...(body.overrides !== undefined ? { overrides: body.overrides } : {}),
              ...(body.skuConfig !== undefined ? { skuConfig: body.skuConfig } : {}),
            },
      );
      source = body.source === 'from_shop_template' ? 'from_shop_template' : 'manual';
      if (typeof body.sourceShopId === 'string' && body.sourceShopId.trim()) sourceShopId = body.sourceShopId.trim();
      if (typeof body.sourceShopName === 'string' && body.sourceShopName.trim()) sourceShopName = body.sourceShopName.trim();
      if (typeof body.sourceItemId === 'number' && Number.isFinite(body.sourceItemId)) sourceItemId = body.sourceItemId;
      const hosts = spec.mains.map((id) => byCode.get(id)).filter((p): p is Product => !!p);
      fallbackName = defaultBlueprintName(hosts);
    }

    // Validate spec strictly before persisting
    const referenced = new Set(specProductIds(spec));
    for (const id of referenced) {
      const p = byCode.get(id);
      if (!p) return fail('找不到组成商品 ' + id);
      if (p.archived) return fail(`停用商品「${p.name}」不能加入组合蓝图`);
    }
    priceGrid(allProducts, spec, c.pricing, quotes);

    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    const name = rawName || fallbackName || '组合蓝图';
    if (name.length > 100) fail('蓝图名称最多 100 个字');
    const description =
      typeof body.description === 'string' && body.description.trim()
        ? body.description.trim().slice(0, 300)
        : undefined;

    const bp: LinkBlueprint = {
      id: randomUUID(),
      name,
      ...(description ? { description } : {}),
      source,
      ...(sourceShopId ? { sourceShopId } : {}),
      ...(sourceShopName ? { sourceShopName } : {}),
      ...(sourceItemId ? { sourceItemId } : {}),
      spec,
      ...(typeof body.referenceWeight === 'number' && body.referenceWeight > 0 ? { referenceWeight: body.referenceWeight } : {}),
      ...(typeof body.referenceCategoryId === 'string' && body.referenceCategoryId.trim() ? { referenceCategoryId: body.referenceCategoryId.trim() } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.s.db.put(BLUEPRINT_KIND, bp.id, bp);
    return this.view(bp, targetShop);
  }

  update(id: string, body: Record<string, any>, targetShop = this.s.shop): BlueprintView {
    const bp = this.get(id);
    const next: LinkBlueprint = { ...bp, updatedAt: new Date().toISOString() };
    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 100)
        fail('蓝图名称须为 1–100 个字');
      next.name = body.name.trim();
    }
    if (body.description !== undefined) {
      next.description =
        typeof body.description === 'string' && body.description.trim()
          ? body.description.trim().slice(0, 300)
          : undefined;
    }
    if (body.spec !== undefined) {
      if (!body.spec || typeof body.spec !== 'object' || Array.isArray(body.spec) || !Array.isArray(body.spec.mains) || !body.spec.mains.length)
        fail('蓝图规格无效');
      const allProducts = this.s.catalog.products();
      const c = this.s.settingsFor(targetShop).read();
      const cleaned = cleanSpecForBlueprint(body.spec as GridInput);
      priceGrid(allProducts, cleaned, c.pricing, this.s.catalog.quotes());
      next.spec = cleaned;
    }
    this.s.db.put(BLUEPRINT_KIND, next.id, next);
    return this.view(next, targetShop);
  }

  remove(id: string) {
    this.get(id);
    this.s.db.remove(BLUEPRINT_KIND, id);
    return { removed: id };
  }

  async prepare(id: string, targetShop = this.s.shop, opts?: { name?: string }) {
    const bp = this.get(id);
    const allProducts = this.s.catalog.products();
    const byCode = new Map(allProducts.map((p) => [p.code, p]));
    const invalid = [...new Set(specProductIds(bp.spec))].filter((code) => {
      const p = byCode.get(code);
      return !p || p.archived;
    });
    if (invalid.length) {
      const labels = invalid.map((code) => byCode.get(code)?.name || code).join('、');
      fail(`蓝图包含已停用或不存在的商品（${labels}），请先在商品库恢复或更新蓝图`);
    }
    return this.s.links.create(
      {
        name: opts?.name?.trim() || bp.name,
        targetShopId: targetShop,
        ...bp.spec,
      },
      targetShop,
    );
  }
}
