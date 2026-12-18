import { fail } from './cockpit-catalog';
import type { CommerceStore } from './cockpit-catalog-store';
import type { Product } from './cockpit-commerce-types';

/**
 * Older listings were made by hand, so their model SKUs ("2MP Robot CCTV+Cord+32GB") do not carry catalog codes.
 * Each SKU is matched once to a host and its accessories: rules first, then AI for the host, and the operator
 * confirms. Only confirmed matches feed costs, so an estimate never rests on a guess.
 */
export type SkuMapping = {
  /** Catalog codes, host first. Empty and confirmed: the goods are not in the catalog. */
  ids: string[];
  status: 'suggested' | 'confirmed' | 'cleared';
  source: 'rule' | 'ai' | 'operator';
  /** Options the SKU names that the catalog has no product for, e.g. a cable. */
  missing?: string[];
  at: number;
};
const kind = (shop: string) => 'sku-map/' + shop;
export const skuKey = (sku: string) => sku.trim().toLowerCase();
type ModelScope = {itemId:number;modelId:number};
export const skuMatchKey = (sku: string, scope?: ModelScope) => scope
  ? JSON.stringify([scope.itemId,scope.modelId,skuKey(sku)]) : skuKey(sku);
export function skuMappingFor(mapped: Map<string,SkuMapping>, sku: string, scope?: ModelScope) {
  const record = mapped.get(skuMatchKey(sku, scope)) ?? (sku.trim() ? mapped.get(skuKey(sku)) : undefined);
  return record?.status==='cleared' ? undefined : record;
}
export function savedSkuMap(db: CommerceStore, shop: string) {
  return new Map(db.list<SkuMapping & { sku: string; scope?: ModelScope }>(kind(shop)).map((m) => [skuMatchKey(m.sku,m.scope), m]));
}
export function saveSkuMapping(db: CommerceStore, shop: string, sku: string, mapping: SkuMapping, scope?: ModelScope) {
  db.put(kind(shop), skuMatchKey(sku,scope), { ...mapping, sku, scope });
}

// Words that mean "the device itself, nothing added".
const nothing = /^(?:no(?: card)?|none|only(?: cctv| dash ?cam| camera)?|olny dash cam|camera(?: only)?|dash ?cam|cctv)$/i;
const card = (token: string) => /^(\d+)\s*GB(?:\s*SD)?$/i.exec(token.trim())?.[1];
/** The parts of a SKU and model name: accessories by name, everything else describes the host. */
export function skuTokens(sku: string, name = '') {
  const pieces = [sku, name].flatMap((v) => v.replace(/[🔥]/gu, '').split(/[+,，]|\s-\s|(?<=\S)-(?=\S)/)).map((t) => t.trim()).filter(Boolean);
  const host: string[] = [], options: string[] = [];
  for (const piece of pieces) {
    if (nothing.test(piece)) continue;
    const words = piece.replace(/\b(CCTV|Camera|Dash ?Cam|Dashcam)\b/gi, ' ').trim();
    if (card(piece) || /^(cord|ups)$/i.test(piece)) options.push(piece);
    else if (/^(?:cctv|dash)\s*\d+\s*GB/i.test(piece)) options.push(piece.replace(/^(?:cctv|dash)\s*/i, ''));
    else if (words || !host.length) host.push(piece);
  }
  return { host: [...new Set(host)].join(' '), options: [...new Set(options.map((o) => card(o) ? card(o) + 'gb' : o.toLowerCase()))] };
}

// English listing words and the catalog's Chinese names for the same feature.
const features: [RegExp, RegExp][] = [
  [/robot|astronaut/i, /太空人/], [/solar/i, /太阳能/], [/\bbulb\b|e27/i, /灯泡/], [/dual\s*lens/i, /双摄/],
  [/single\s*lens/i, /单摄/], [/3\s*lens|three\s*lens|3\s*camera/i, /三画面|三镜头|三摄/], [/\bwi-?fi\b/i, /wi-?fi/i],
  [/\b4g\b/i, /4g/i], [/\b2mp\b/i, /2mp/i], [/\b3mp\b/i, /3mp/i], [/\b10\s*inch|10''/i, /10英寸/], [/4\.3/, /4\.3英寸/],
  [/\bq7\b/i, /q7/i], [/\bag19\b/i, /ag19/i], [/\bglasses\b/i, /眼镜/], [/\bwebcam\b/i, /网络摄像头/],
];
// Features of the whole listing that decide the kind of device, even when a model name leaves them out.
const listingKinds = [0, 1, 2, 14];
const outdoor = /outdoor/i, indoor = /indoor/i;
// The folder name lists sibling models too (WiFi、4G), so only the product's own names identify it.
const label = (p: Product) => [p.name, p.optionName, p.code, p.merchantCode].join(' ');
/** Hosts every named feature points to; one result means the rules are sure. */
export function hostsByRules(text: string, title: string, hosts: Product[]) {
  const wanted = features.filter(([en], i) => en.test(text) || (listingKinds.includes(i) && en.test(title)));
  let found = hosts.filter((h) => wanted.every(([, zh]) => zh.test(label(h))));
  if (outdoor.test(title)) found = found.filter((h) => h.category !== '室内监控');
  if (indoor.test(title)) found = found.filter((h) => h.category !== '户外监控');
  return wanted.length ? found : [];
}
/** The accessory for an option word, for this host: cables and UPS name the hosts they fit (适用…). */
export function accessoryFor(option: string, host: Product | undefined, products: Product[]) {
  const parts = products.filter((p) => p.role === '配件');
  const size = card(option);
  if (size) {
    const cards = parts.filter((p) => new RegExp('^' + size + '\\s*GB', 'i').test(p.optionName || p.name));
    return cards.find((p) => p.cost != null) ?? cards[0];
  }
  const fits = (p: Product) => {
    const listed = /适用(.+)$/.exec(p.name)?.[1]?.split(/[、,，]/).map((v) => v.trim().replace(/监控$/, '')) ?? [];
    return !!host && listed.some((v) => v && label(host).includes(v));
  };
  const word = /^ups$/i.test(option) ? /UPS/i : /延长线|线/;
  return parts.find((p) => word.test(p.name) && fits(p));
}
export type SkuSuggestion = { host?: Product; hosts: Product[]; parts: Product[]; missing: string[]; hostText: string };
export function suggestSku(title: string, sku: string, name: string, products: Product[]): SkuSuggestion {
  const { host: hostText, options } = skuTokens(sku, name);
  const hosts = products.filter((p) => p.role === '主商品');
  const byCode = hosts.find((h) => [h.code, h.merchantCode].includes(sku.split('+')[0].trim()));
  const candidates = byCode ? [byCode] : hostsByRules(hostText + ' ' + name, title, hosts);
  const host = candidates.length === 1 ? candidates[0] : undefined;
  const parts: Product[] = [], missing: string[] = [];
  for (const option of options) {
    const part = accessoryFor(option, host, products);
    if (part) parts.push(part);
    else missing.push(option);
  }
  return { host, hosts: candidates, parts, missing, hostText };
}

export function firstSkuOption(name: string) {
  return name.split(/[-+/|,，]/, 1)[0].trim().toLowerCase();
}
export function sameOptionSpecs<T extends {itemId:number;modelId:number;name:string;state:string}>(row:T, rows:T[]) {
  const first = firstSkuOption(row.name);
  return first ? rows.filter(other=>other.itemId===row.itemId && other.modelId!==row.modelId &&
    ['suggested','unmatched'].includes(other.state) && firstSkuOption(other.name)===first) : [];
}
export function clearSkuMapping(db: CommerceStore, shop: string, sku: string, scope?: ModelScope) {
  if (scope) saveSkuMapping(db,shop,sku,{ids:[],status:'cleared',source:'operator',at:Date.now()},scope);
  else db.remove(kind(shop), skuKey(sku));
}

export function confirmCreatedSkuProduct(db: CommerceStore, shop: string, scope: ModelScope & {sku:string}, id: string) {
  const saved = skuMappingFor(savedSkuMap(db,shop), scope.sku, scope);
  if (saved?.ids.length) fail('规格对应已更新，请刷新后再试');
  saveSkuMapping(db, shop, scope.sku, {
    ids:[id], status:'confirmed', source:'operator', at:Date.now(),
  }, scope);
}
