import type { Product } from './cockpit-commerce-types';
import { savedSkuMap, skuMappingFor, type SkuMapping } from './cockpit-sku-map';
import type { CommerceStore } from './cockpit-catalog-store';
import type { Item } from './cockpit-optimization-source';

export type ShopLiveModel = {
  id: number;
  name: string;
  sku: string;
  price: number | null;
  stock: number | null;
};

export type ShopLiveItem = {
  id: number;
  title: string;
  category: string;
  sku: string;
  weight: number | null;
  price: number | null;
  original?: number;
  hasModel?: boolean;
  models: ShopLiveModel[];
};

export type ShopSkuStyle = {
  hasHistory: boolean;
  separator: '+' | '-' | ' ';
  cardFormat: 'GB' | 'G' | 'GB SD';
  noCardLabel: string;
  examples: string[];
};

export type ShopInventorySnapshot = {
  shopId: string;
  shopName: string;
  syncedAt: string;
  items: ShopLiveItem[];
  skuStyle: ShopSkuStyle;
};

export type SkuNamingPart = 'code' | 'model' | 'version' | 'network' | 'color' | 'accessory' | 'capacity';

export type SkuNamingConfig = {
  mode: 'generic' | 'shop' | 'custom';
  separator?: '-' | '+' | '_';
  parts?: SkuNamingPart[];
};

export type MatchedShopModel = {
  modelId: number;
  modelSku: string;
  modelName: string;
  price: number | null;
  stock: number | null;
  confidence: 'confirmed' | 'exact' | 'rule';
};

export type MatchedShopItem = {
  itemId: number;
  title: string;
  weight: number | null;
  categoryId: string;
  models: MatchedShopModel[];
};

export type ShopProductMatch = {
  shopId: string;
  shopName: string;
  syncedAt: string | null;
  status: 'on_sale' | 'partial' | 'not_listed' | 'unsynced';
  statusLabel: '已在售' | '部分在售' | '未在售' | '待同步店铺';
  matchedItems: MatchedShopItem[];
  matchedSkus: string[];
  totalStock: number;
  referenceWeight: number | null;
};

export type RowShopMatch = {
  shopStatus: 'on_sale' | 'new';
  matchedItemId?: number;
  matchedModelId?: number;
  matchedModelSku?: string;
  matchedStock?: number | null;
  matchedPrice?: number | null;
  skuConflict?: boolean;
  conflictItemId?: number;
};

export type LinkShopMatch = {
  shopId: string;
  shopName: string;
  syncedAt: string | null;
  listingAction: 'create_new' | 'append_models' | 'already_listed' | 'unsynced';
  actionLabel: '新建商品链接' | '已有链接补规格' | '规格均已在售' | '待同步店铺';
  matchedItemId: number | null;
  matchedItemTitle: string | null;
  matchedWeight: number | null;
  onSaleModelCount: number;
  newModelCount: number;
  existingModelCount: number;
  rows: Record<string, RowShopMatch>;
};

const INVENTORY_KIND = 'shop-inventory';

export function readShopInventory(db: CommerceStore, shopId: string): ShopInventorySnapshot | undefined {
  return db.get<ShopInventorySnapshot>(INVENTORY_KIND, shopId);
}

export function saveShopInventory(
  db: CommerceStore,
  shopId: string,
  shopName: string,
  items: Item[],
): ShopInventorySnapshot {
  const normalized: ShopLiveItem[] = items.map((item) => ({
    id: item.id,
    title: item.title,
    category: item.category,
    sku: item.sku || '',
    weight: typeof item.weight === 'number' && Number.isFinite(item.weight) && item.weight > 0 ? item.weight : null,
    price: item.price ?? null,
    original: item.original,
    hasModel: item.hasModel,
    models: (item.models || []).map((m) => ({
      id: m.id,
      name: m.name || '',
      sku: (m.sku || '').trim(),
      price: typeof m.price === 'number' && Number.isFinite(m.price) ? m.price : item.price ?? null,
      stock: m.stock ?? null,
    })),
  }));
  const snapshot: ShopInventorySnapshot = {
    shopId,
    shopName,
    syncedAt: new Date().toISOString(),
    items: normalized,
    skuStyle: inferShopSkuStyle(normalized),
  };
  db.put(INVENTORY_KIND, shopId, snapshot);
  return snapshot;
}

export function inferShopSkuStyle(items: ShopLiveItem[]): ShopSkuStyle {
  const skus = items
    .flatMap((i) => (i.models.length ? i.models.map((m) => m.sku) : [i.sku]))
    .map((s) => s.trim())
    .filter(Boolean);
  if (skus.length < 2) {
    return {
      hasHistory: false,
      separator: '+',
      cardFormat: 'GB',
      noCardLabel: 'No Card',
      examples: skus.slice(0, 5),
    };
  }
  let plusCount = 0;
  let dashCount = 0;
  let gbSdCount = 0;
  let gbCount = 0;
  let gCount = 0;
  let noCardCount = 0;
  let onlyCount = 0;
  for (const s of skus) {
    if (/\+\s*(?:no\s*card|\d+\s*gb?|cord|ups|only)/i.test(s)) plusCount += 2;
    else if (s.includes('+')) plusCount++;
    if (/-\s*(?:no\s*card|\d+\s*gb?|cord|ups|only)/i.test(s)) dashCount += 2;
    else if (s.includes('-') && !s.includes('+')) dashCount++;
    if (/\b\d+\s*GB\s*SD\b/i.test(s)) gbSdCount++;
    else if (/\b\d+\s*GB\b/i.test(s)) gbCount++;
    else if (/\b\d+\s*G\b/i.test(s)) gCount++;
    if (/no\s*card/i.test(s)) noCardCount++;
    if (/only\s*(?:cctv|camera|dash\s*cam)/i.test(s)) onlyCount++;
  }
  const separator: '+' | '-' | ' ' = plusCount >= dashCount ? '+' : '-';
  const cardFormat: 'GB' | 'G' | 'GB SD' =
    gbSdCount > gbCount && gbSdCount > gCount ? 'GB SD' : gCount > gbCount ? 'G' : 'GB';
  const noCardLabel = noCardCount >= onlyCount ? 'No Card' : 'Only';
  const examples: string[] = [];
  const seenPrefix = new Set<string>();
  for (const s of skus) {
    const prefix = s.split(/[+-]/)[0].trim().toLowerCase();
    if (!seenPrefix.has(prefix)) {
      seenPrefix.add(prefix);
      examples.push(s);
      if (examples.length >= 6) break;
    }
  }
  return { hasHistory: true, separator, cardFormat, noCardLabel, examples };
}

const clean = (s: string) => s.normalize('NFKC').trim();
const norm = (s: string) => clean(s).toLowerCase().replace(/[\s_-]+/g, '');

function extractModelCodes(text: string): string[] {
  const matches = clean(text).match(/\b(?:HY\d{3}(?:mini)?|SC\d{2,3}|TS\d{2,3}|LC\d{2,3}|AG\d{2,3}|Q\d{1,2}|T\d{2,3}|D\d{1,2})\b/gi) || [];
  // Also catch embedded Chinese-adjacent codes like 智能眼镜AG19亮面, 智能手表LC80游泳, 智能门锁T21, SC28三镜头WiFi
  const embedded = clean(text).match(/(?<![A-Za-z0-9])(?:HY\d{3}(?:mini)?|SC\d{2,3}|TS\d{2,3}|LC\d{2,3}|AG\d{2,3}|Q\d{1,2}|T\d{2,3})(?![A-Za-z0-9])/gi) || [];
  const all = [...matches, ...embedded].map((m) => m.toUpperCase());
  // Normalize HY320MINI -> HY320MINI (keep distinct from HY300)
  return [...new Set(all)];
}

function extractVersionTokens(text: string): {
  resolution?: string;
  network?: '4G' | 'WIFI';
  mp?: string;
  lens?: 'single' | 'dual' | 'triple';
  solar?: boolean;
  robot?: boolean;
  bulb?: boolean;
  glasses?: boolean;
  watch?: boolean;
  quartz?: boolean;
  projector?: boolean;
  lock?: boolean;
  webcam?: boolean;
  dualOutdoor?: boolean;
} {
  const lower = clean(text).toLowerCase();
  const res = lower.match(/\b(1080p|2k|4k|2\.5k)\b/i)?.[1]?.toUpperCase();
  const network = /(?:^|[^a-z0-9])4g(?![a-z0-9])/i.test(lower)
    ? '4G'
    : /wi-?fi/i.test(lower)
      ? 'WIFI'
      : undefined;
  const mp = lower.match(/\b(\d+)mp\b/i)?.[1]?.toUpperCase();
  const solar = /太阳能|solar/i.test(lower);
  const robot = /太空人|robot|astronaut/i.test(lower);
  const bulb = /灯泡|bulb|e27/i.test(lower);
  const glasses = /眼镜|glasses/i.test(lower);
  const quartz = /石英表|quartz/i.test(lower);
  const watch = /手表|smart\s*watch/i.test(lower) && !quartz;
  const projector = /投影仪|projector/i.test(lower);
  const lock = /门锁|door\s*lock/i.test(lower);
  const webcam = /网络摄像头|webcam/i.test(lower);
  const dualOutdoor = /枪球联动/i.test(lower);
  let lens: 'single' | 'dual' | 'triple' | undefined;
  if (/三画面|三镜头|三摄|3\s*lens|three\s*lens|triple\s*lens|3\s*lnes/i.test(lower)) lens = 'triple';
  else if (/双摄|双镜头|dual\s*lens|dual\s*bulb/i.test(lower)) lens = 'dual';
  else if (/单摄|单镜头|single\s*lens/i.test(lower)) lens = 'single';
  return {
    resolution: res,
    network,
    mp: mp ? mp + 'MP' : undefined,
    lens,
    solar,
    robot,
    bulb,
    glasses,
    watch,
    quartz,
    projector,
    lock,
    webcam,
    dualOutdoor,
  };
}

export type StandaloneAccessoryKind = 'card' | 'sim' | 'cable' | 'ups';

export function standaloneAccessoryKind(item: Pick<ShopLiveItem, 'title' | 'category'>): StandaloneAccessoryKind | null {
  const title = (item.title || '').toLowerCase();
  const hasHostWord = /\b(cctv|camera|dash\s*cam|dashcam|webcam|projector|smart\s*watch|quartz\s*watch|glasses|door\s*lock|humidifier|dehumidifier|mini\s*fan)\b/i.test(title);
  if (/(?:micro\s*sd|sd\s*memory\s*card|memory\s*card|tf\s*card|\bmicro\s*card\b)/i.test(title) && !hasHostWord) {
    return 'card';
  }
  if (/\bsim\s*card\b/i.test(title) && !/(?:solar\s*cctv|bulb\s*camera|cctv\s*camera|dash\s*cam|webcam)/i.test(title)) {
    return 'sim';
  }
  if (/(?:extension\s*(?:cord|cable)|power\s*(?:cord|cable)|e27\s*(?:cord|cable))/i.test(title) && !hasHostWord) {
    return 'cable';
  }
  if (/(?:\bups\b|backup\s*power|power\s*bank\s*for\s*cctv)/i.test(title) && !hasHostWord) {
    return 'ups';
  }
  return null;
}

function productAccessoryKind(product: Product): StandaloneAccessoryKind | null {
  const text = [product.name, product.category, product.optionName || '', product.merchantCode || ''].join(' ').toLowerCase();
  if (/内存卡|memory\s*card|micro\s*sd|\bsd\b/i.test(text)) return 'card';
  if (/sim\s*卡|sim\s*card|流量卡|物联网卡/i.test(text)) return 'sim';
  if (/延长线|电源线|\bcord\b|\bcable\b/i.test(text)) return 'cable';
  if (/\bups\b|备用电源/i.test(text)) return 'ups';
  return null;
}

function matchesSkuBoundary(sku: string, code: string) {
  const candidate = sku.trim().toLowerCase();
  const prefix = code.trim().toLowerCase();
  return candidate === prefix || (candidate.startsWith(prefix) && /^[+\-\s]/.test(candidate.slice(prefix.length)));
}

export function modelMatchesProduct(
  product: Product,
  item: ShopLiveItem,
  model: ShopLiveModel,
  savedMap: Map<string, SkuMapping>,
): 'confirmed' | 'exact' | 'rule' | null {
  const mapped = skuMappingFor(savedMap, model.sku, { itemId: item.id, modelId: model.id });
  if (mapped?.status === 'confirmed' && mapped.ids.includes(product.code)) {
    return 'confirmed';
  }
  const prodLabel = [product.name, product.optionName || '', product.merchantCode || ''].join(' ');
  const modelText = [model.sku, model.name].join(' ');
  const fullText = [model.sku, model.name, item.title, item.sku].join(' ');

  // Standalone accessory matching: ONLY match against standalone accessory live items (never camera bundles)
  if (product.role === '配件') {
    const itemAccKind = standaloneAccessoryKind(item);
    const prodAccKind = productAccessoryKind(product);
    if (!itemAccKind || !prodAccKind || itemAccKind !== prodAccKind) return null;
    if (prodAccKind === 'card') {
      const prodCap = prodLabel.match(/(?:^|[^0-9])(16|32|64|128|256|512)\s*(?:gb|g|sd)/i)?.[1];
      const modelCap = modelText.match(/(?:^|[^0-9])(16|32|64|128|256|512)\s*(?:gb|g|sd)/i)?.[1];
      if (!prodCap || !modelCap || prodCap !== modelCap) return null;
      return 'exact';
    }
    const merchant = (product.merchantCode || '').trim();
    if (merchant && !merchant.startsWith('pending-') && matchesSkuBoundary(model.sku, merchant)) {
      return 'exact';
    }
    return 'rule';
  }

  // Exact merchantCode prefix match in model_sku (e.g. YZ3CSC28-W, YZ3CDP36WI, YZ7QJ966CP)
  const merchant = (product.merchantCode || '').trim();
  if (merchant && !merchant.startsWith('pending-')) {
    if (matchesSkuBoundary(model.sku, merchant)) {
      return 'exact';
    }
    if (/^Y[46]ST/i.test(merchant) || (model.sku.includes('@') && model.sku.trim().toLowerCase().startsWith(merchant.toLowerCase() + '@')) ||
        (merchant.includes('@') && matchesSkuBoundary(model.sku, merchant.split('@')[0]))) return null;
  }

  const pCodes = extractModelCodes(prodLabel);
  const mCodes = extractModelCodes(modelText);
  const pFeat = extractVersionTokens(prodLabel);
  const mFeat = extractVersionTokens(modelText);
  const iFeat = extractVersionTokens(item.title);

  // 1. Explicit model code products (Q20, SC28, AG19, AG32, LC80, LC88, HY320mini, HY300, Q7, Q9, T21)
  if (pCodes.length) {
    // Every explicit model code on the product must appear in the model SKU/name (or item title for single-model items)
    const targetCodes = item.models.length <= 1 ? extractModelCodes(fullText) : mCodes;
    const codeHit = pCodes.some((c) => targetCodes.includes(c));
    if (!codeHit) return null;
    // Version qualifiers must not conflict and must match if specified on the product
    if (pFeat.resolution && mFeat.resolution !== pFeat.resolution) return null;
    if (pFeat.network) {
      const targetNet = mFeat.network || (item.models.length <= 1 ? iFeat.network : undefined);
      if (targetNet !== pFeat.network) return null;
    }
    if (pFeat.mp && mFeat.mp !== pFeat.mp) return null;
    // Exact SKU match like Q20-1080P, HY300, HY320mini
    if (
      pCodes.some((c) => norm(model.sku).startsWith(norm(c))) &&
      (!pFeat.resolution || norm(model.sku).includes(norm(pFeat.resolution)))
    ) {
      return 'exact';
    }
    return 'rule';
  }

  // 2. Solar cameras (distinguish lens count + WiFi/4G strictly!)
  if (pFeat.solar) {
    const isSolarModel = mFeat.solar || (iFeat.solar && /3lens|three\s*lens|triple\s*lens|dual\s*lens|single\s*lens|solar/i.test(modelText));
    if (!isSolarModel) return null;
    // Exclude SC28 non-solar models on mixed solar/wifi listings
    if (/\bSC\d{2}\b/i.test(modelText) && !/solar/i.test(modelText)) return null;
    if (pFeat.network && mFeat.network !== pFeat.network) return null;
    const modelLens: 'single' | 'dual' | 'triple' =
      mFeat.lens ||
      (/solar\s*cctv-new/i.test(model.name) ? 'triple' : /solar\s*cctv/i.test(modelText) ? 'single' : 'single');
    if (pFeat.lens && modelLens !== pFeat.lens) return null;
    return 'rule';
  }

  // 3. Robot / Astronaut cameras (2MP vs 3MP)
  if (pFeat.robot) {
    const isRobot = mFeat.robot || (iFeat.robot && /robot|astronaut/i.test(fullText));
    if (!isRobot) return null;
    if (pFeat.mp) {
      if (mFeat.mp === pFeat.mp) return 'rule';
      return null;
    }
    return 'rule';
  }

  // 4. Bulb cameras
  if (pFeat.bulb) {
    if (mFeat.bulb || iFeat.bulb) return 'rule';
    return null;
  }

  // 5. Quartz watch
  if (pFeat.quartz) {
    if (/quartz\s*watch/i.test(fullText)) return 'rule';
    return null;
  }

  // 6. Outdoor dual-lens non-solar (枪球联动)
  if (pFeat.dualOutdoor) {
    if (iFeat.solar || iFeat.bulb || iFeat.robot || mFeat.solar || mFeat.robot) return null;
    if (/dual\s*lens/i.test(item.title) && /outdoor/i.test(item.title) && !/robot|2mp/i.test(modelText)) {
      return 'rule';
    }
    return null;
  }

  return null;
}

export function matchCatalogToShop(
  products: Product[],
  snapshot: ShopInventorySnapshot | undefined,
  db: CommerceStore,
  shopId: string,
  shopName: string,
): Record<string, ShopProductMatch> {
  const result: Record<string, ShopProductMatch> = {};
  if (!snapshot) {
    for (const p of products) {
      result[p.code] = {
        shopId,
        shopName,
        syncedAt: null,
        status: 'unsynced',
        statusLabel: '待同步店铺',
        matchedItems: [],
        matchedSkus: [],
        totalStock: 0,
        referenceWeight: null,
      };
    }
    return result;
  }
  const savedMap = savedSkuMap(db, shopId);
  for (const p of products) {
    const matchedItems: MatchedShopItem[] = [];
    const matchedSkus: string[] = [];
    let totalStock = 0;
    let referenceWeight: number | null = null;
    for (const item of snapshot.items) {
      const modelsToCheck: ShopLiveModel[] = item.models.length
        ? item.models
        : [{ id: 0, name: item.title, sku: item.sku, price: item.price, stock: null }];
      const hitModels: MatchedShopModel[] = [];
      for (const m of modelsToCheck) {
        const conf = modelMatchesProduct(p, item, m, savedMap);
        if (!conf) continue;
        hitModels.push({
          modelId: m.id,
          modelSku: m.sku,
          modelName: m.name,
          price: m.price,
          stock: m.stock,
          confidence: conf,
        });
        if (m.sku) matchedSkus.push(m.sku);
        if (typeof m.stock === 'number') totalStock += m.stock;
      }
      if (hitModels.length) {
        matchedItems.push({
          itemId: item.id,
          title: item.title,
          weight: item.weight,
          categoryId: item.category,
          models: hitModels,
        });
        if (referenceWeight == null && item.weight != null && item.weight > 0) {
          referenceWeight = item.weight;
        }
      }
    }
    const status: ShopProductMatch['status'] = matchedItems.length ? 'on_sale' : 'not_listed';
    result[p.code] = {
      shopId,
      shopName: snapshot.shopName || shopName,
      syncedAt: snapshot.syncedAt,
      status,
      statusLabel: status === 'on_sale' ? '已在售' : '未在售',
      matchedItems,
      matchedSkus: [...new Set(matchedSkus)],
      totalStock,
      referenceWeight,
    };
  }
  return result;
}

function cardSizeFrom(p: Product): string | null {
  const m = [p.optionName, p.code, p.merchantCode, p.name]
    .filter(Boolean)
    .join(' ')
    .match(/(?:^|[^0-9])(16|32|64|128|256|512)\s*(?:gb|g|sd)/i);
  return m ? m[1] : null;
}

function accessoryToken(p: Product, style?: ShopSkuStyle, format?: 'GB' | 'G' | 'GB SD'): string {
  const size = cardSizeFrom(p);
  if (size) return size + (format ?? style?.cardFormat ?? 'GB');
  if (/延长线|电源线|线/i.test(p.name)) return 'Cord';
  if (/ups/i.test(p.name)) return 'UPS';
  if (/sim/i.test(p.name)) return 'SIM';
  return (p.merchantCode && !p.merchantCode.startsWith('pending-') ? p.merchantCode : p.optionName || p.name).replace(/\s+/g, '');
}

const HAS_CJK_SKU = /[\u3400-\u9fff]/;

function asciiSkuFallback(p: Product): string {
  const label = [p.name, p.optionName || '', p.category || ''].join(' ');
  if (/石英表/i.test(label)) return 'Quartz-Watch';
  if (/智能手表/i.test(label)) return 'Smart-Watch';
  if (/门锁/i.test(label)) return 'Smart-Lock';
  if (/投影仪/i.test(label)) return 'Projector';
  if (/除湿/i.test(label)) return 'Dehumidifier';
  if (/加湿/i.test(label)) return 'Humidifier';
  if (/风扇/i.test(label)) return 'Mini-Fan';
  if (/支架/i.test(label)) return 'Phone-Stand';
  if (/备用电源|\bups\b/i.test(label)) return 'UPS-Power';
  if (/延长线|电源线/i.test(label)) return 'Extension-Cord';
  if (/眼镜/i.test(label)) return 'Smart-Glasses';
  if (/记录仪/i.test(label)) return 'Dash-Cam';
  if (/网络摄像头/i.test(label)) return 'USB-Webcam';
  if (/监控|摄像/i.test(label)) return 'CCTV';
  const ascii = clean(p.merchantCode || p.optionName || p.name || '')
    .replace(/[\u3400-\u9fff]+/g, ' ')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
  return ascii || p.code.replace(/[^A-Za-z0-9._-]+/g, '').slice(0, 16) || 'SKU';
}

function productTokenParts(main: Product): Record<SkuNamingPart, string> {
  const label = [main.name, main.optionName || '', main.merchantCode || ''].join(' ');
  const codes = extractModelCodes(label);
  const feat = extractVersionTokens(label);
  const merchant = main.merchantCode && !main.merchantCode.startsWith('pending-') && !HAS_CJK_SKU.test(main.merchantCode) ? main.merchantCode : '';
  const rawModel = clean(main.name).replace(/[\s/]+/g, '').slice(0, 16);
  const model = codes[0] || merchant || (!HAS_CJK_SKU.test(rawModel) && rawModel ? rawModel : asciiSkuFallback(main));
  const version = feat.resolution || feat.mp || (feat.lens === 'triple' ? '3Lens' : feat.lens === 'dual' ? '2Lens' : feat.lens === 'single' ? '1Lens' : '');
  const network = feat.network || '';
  const color = /黑|black/i.test(label) ? 'Black' : /白|white/i.test(label) ? 'White' : /金|gold/i.test(label) ? 'Gold' : /银|silver/i.test(label) ? 'Silver' : /哑光|matte/i.test(label) ? 'Matte' : /亮面|glossy/i.test(label) ? 'Glossy' : '';
  return {
    code: merchant || model,
    model,
    version,
    network,
    color,
    accessory: '',
    capacity: '',
  };
}

export function formatVariantSku(
  main: Product,
  parts: Product[],
  config?: SkuNamingConfig,
  shopStyle?: ShopSkuStyle,
): string {
  const mode = config?.mode || 'generic';
  const cards = parts.filter((p) => cardSizeFrom(p) !== null);
  const others = parts.filter((p) => cardSizeFrom(p) === null);
  const tokens = productTokenParts(main);

  if (mode === 'custom') {
    const sep = config?.separator || '-';
    const wanted = config?.parts?.length ? config.parts : (['model', 'version', 'network', 'accessory', 'capacity'] as SkuNamingPart[]);
    const out: string[] = [];
    for (const part of wanted) {
      if (part === 'accessory') {
        for (const o of others) out.push(accessoryToken(o));
      } else if (part === 'capacity') {
        for (const c of cards) out.push(accessoryToken(c, undefined, 'GB'));
      } else if (tokens[part]) {
        if (!out.some((v) => norm(v) === norm(tokens[part]))) out.push(tokens[part]);
      }
    }
    return out.filter(Boolean).join(sep) || (main.merchantCode ?? main.code);
  }

  if (mode === 'shop' && shopStyle?.hasHistory) {
    const sep = shopStyle.separator;
    const baseParts = [tokens.model, tokens.version, tokens.network, tokens.color].filter(Boolean);
    const dedupBase: string[] = [];
    for (const part of baseParts) {
      if (!dedupBase.some((v) => norm(v).includes(norm(part)))) dedupBase.push(part);
    }
    const base = dedupBase.join('-');
    const extras = [
      ...others.map((o) => accessoryToken(o, shopStyle)),
      ...(cards.length ? cards.map((c) => accessoryToken(c, shopStyle)) : []),
    ];
    if (!extras.length && parts.length === 0) return base;
    return [base, ...extras].filter(Boolean).join(sep);
  }

  // Default 'generic' mode:
  // If merchantCode is a real SKU (not pending-...), preserve existing merchantCode + accessory pattern when no clearer model+version exists,
  // OR if model+version exists (like Q20 + 1080P -> Q20-1080P), produce clean readable SKU!
  const hasRealMerchant = !!(main.merchantCode && !main.merchantCode.startsWith('pending-') && !HAS_CJK_SKU.test(main.merchantCode));
  const base = hasRealMerchant
    ? main.merchantCode!
    : (() => {
        const seq = [tokens.model, tokens.version, tokens.network, tokens.color].filter((s) => s && !HAS_CJK_SKU.test(s));
        const uniq: string[] = [];
        for (const s of seq) {
          if (!uniq.some((v) => norm(v).includes(norm(s)))) uniq.push(s);
        }
        if (
          main.optionName &&
          !HAS_CJK_SKU.test(main.optionName) &&
          !tokens.version &&
          !tokens.network &&
          !tokens.color &&
          !uniq.some((v) => norm(v).includes(norm(main.optionName!)))
        ) {
          const optToken = clean(main.optionName).replace(/[\s/]+/g, '').slice(0, 16);
          if (optToken) uniq.push(optToken);
        }
        return uniq.join('-') || asciiSkuFallback(main);
      })();
  const accTokens = [
    ...others.map((o) => accessoryToken(o, undefined, 'GB')),
    ...cards.map((c) => accessoryToken(c, undefined, 'GB')),
  ];
  return accTokens.length ? [base, ...accTokens].join('+') : base;
}

export type LinkMatchPrecomputed = {
  byCode?: Map<string, Product>;
  productMatches?: ReturnType<typeof matchCatalogToShop>;
  allShopSkus?: Map<string, { itemId: number; model: ShopLiveModel }>;
};

export function indexShopSkus(snapshot: ShopInventorySnapshot | undefined): Map<string, { itemId: number; model: ShopLiveModel }> {
  const allShopSkus = new Map<string, { itemId: number; model: ShopLiveModel }>();
  if (!snapshot) return allShopSkus;
  for (const item of snapshot.items) {
    for (const m of item.models) {
      if (m.sku) allShopSkus.set(norm(m.sku), { itemId: item.id, model: m });
    }
  }
  return allShopSkus;
}

export function matchLinkToShop(
  rows: { key: string; main: string; parts: string[]; sku: string; enabled: boolean }[],
  products: Product[],
  snapshot: ShopInventorySnapshot | undefined,
  db: CommerceStore,
  shopId: string,
  shopName: string,
  precomputed?: LinkMatchPrecomputed,
): LinkShopMatch {
  if (!snapshot) {
    return {
      shopId,
      shopName,
      syncedAt: null,
      listingAction: 'unsynced',
      actionLabel: '待同步店铺',
      matchedItemId: null,
      matchedItemTitle: null,
      matchedWeight: null,
      onSaleModelCount: 0,
      newModelCount: rows.filter((r) => r.enabled).length,
      existingModelCount: 0,
      rows: Object.fromEntries(rows.map((r) => [r.key, { shopStatus: 'new' as const }])),
    };
  }
  const byCode = precomputed?.byCode ?? new Map(products.map((p) => [p.code, p]));
  const productMatches = precomputed?.productMatches ?? matchCatalogToShop(products, snapshot, db, shopId, shopName);
  const allShopSkus = precomputed?.allShopSkus ?? indexShopSkus(snapshot);

  // Find dominant existing item link in target shop for the link's main products
  const itemVotes = new Map<number, { item: MatchedShopItem; count: number }>();
  const mainCodes = [...new Set(rows.map((r) => r.main))];
  for (const code of mainCodes) {
    const pm = productMatches[code];
    for (const mi of pm?.matchedItems || []) {
      const prev = itemVotes.get(mi.itemId);
      if (prev) prev.count += mi.models.length;
      else itemVotes.set(mi.itemId, { item: mi, count: mi.models.length });
    }
  }
  const topVote = [...itemVotes.values()].sort((a, b) => b.count - a.count)[0];
  const matchedLiveItem = topVote ? snapshot.items.find((i) => i.id === topVote.item.itemId) : undefined;

  const rowMap: Record<string, RowShopMatch> = {};
  let onSaleModelCount = 0;
  let newModelCount = 0;

  for (const row of rows) {
    const main = byCode.get(row.main);
    const parts = row.parts.map((id) => byCode.get(id)).filter((p): p is Product => !!p);
    const wantedCard = parts.map(cardSizeFrom).find(Boolean) || null;
    const wantedCord = parts.some((p) => /延长线|电源线|线/i.test(p.name));
    const wantedUps = parts.some((p) => /ups/i.test(p.name));

    // 1. Direct SKU match in target shop
    const direct = row.sku ? allShopSkus.get(norm(row.sku)) : undefined;
    if (direct) {
      const sameItem = !matchedLiveItem || direct.itemId === matchedLiveItem.id;
      if (sameItem) {
        rowMap[row.key] = {
          shopStatus: 'on_sale',
          matchedItemId: direct.itemId,
          matchedModelId: direct.model.id,
          matchedModelSku: direct.model.sku,
          matchedStock: direct.model.stock,
          matchedPrice: direct.model.price,
        };
        if (row.enabled) onSaleModelCount++;
        continue;
      } else {
        rowMap[row.key] = {
          shopStatus: 'new',
          skuConflict: true,
          conflictItemId: direct.itemId,
          matchedModelSku: direct.model.sku,
        };
        if (row.enabled) newModelCount++;
        continue;
      }
    }

    // 2. Match against candidate models of the product in the target shop (by host + accessories)
    const pm = main ? productMatches[main.code] : undefined;
    let foundModel: { itemId: number; model: MatchedShopModel } | undefined;
    for (const mi of pm?.matchedItems || []) {
      for (const m of mi.models) {
        if (main?.role === '配件' && !parts.length) {
          foundModel = { itemId: mi.itemId, model: m };
          break;
        }
        const text = (m.modelSku + ' ' + m.modelName).toLowerCase();
        const mCard = text.match(/(?:^|[^0-9])(16|32|64|128|256|512)\s*(?:gb|g|sd)/i)?.[1] || null;
        const mNoCard = /no\s*card|only\s*(?:cctv|camera|dash\s*cam)|裸机/i.test(text) || !mCard;
        const mCord = /\bcord\b|cable|e27\s*cable|\d+m\s*e27/i.test(text);
        const mUps = /\bups\b/i.test(text);
        const cardOk = wantedCard ? mCard === wantedCard : mNoCard && !mCard;
        const cordOk = wantedCord === mCord;
        const upsOk = wantedUps === mUps;
        if (cardOk && cordOk && upsOk) {
          foundModel = { itemId: mi.itemId, model: m };
          break;
        }
      }
      if (foundModel) break;
    }

    if (foundModel) {
      rowMap[row.key] = {
        shopStatus: 'on_sale',
        matchedItemId: foundModel.itemId,
        matchedModelId: foundModel.model.modelId,
        matchedModelSku: foundModel.model.modelSku,
        matchedStock: foundModel.model.stock,
        matchedPrice: foundModel.model.price,
      };
      if (row.enabled) onSaleModelCount++;
    } else {
      rowMap[row.key] = { shopStatus: 'new' };
      if (row.enabled) newModelCount++;
    }
  }

  const activeCount = rows.filter((r) => r.enabled).length;
  const listingAction: LinkShopMatch['listingAction'] = !matchedLiveItem
    ? 'create_new'
    : activeCount > 0 && newModelCount === 0
      ? 'already_listed'
      : 'append_models';

  const actionLabel: LinkShopMatch['actionLabel'] =
    listingAction === 'create_new'
      ? '新建商品链接'
      : listingAction === 'already_listed'
        ? '规格均已在售'
        : '已有链接补规格';

  return {
    shopId,
    shopName: snapshot.shopName || shopName,
    syncedAt: snapshot.syncedAt,
    listingAction,
    actionLabel,
    matchedItemId: matchedLiveItem?.id ?? null,
    matchedItemTitle: matchedLiveItem?.title ?? null,
    matchedWeight: matchedLiveItem?.weight ?? null,
    onSaleModelCount,
    newModelCount,
    existingModelCount: matchedLiveItem?.models.length ?? 0,
    rows: rowMap,
  };
}
