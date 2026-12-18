import { posix } from 'node:path';

export const excludedArtwork = (path: string) => path.split('/').some(segment => /不做|清仓|测品首图|测品\d+|[（(]偷[）)]|竞品/i.test(segment));
const synonyms = [
  ['折叠晾衣架', '展翼晾衣架'], ['金属晾衣杆', '晾衣杆'], ['折叠写字桌', '折叠桌'],
  ['不锈钢灶台架', '灶台架'], ['伸缩晾衣杆', '不锈钢伸缩晾衣架'], ['金属床架', '简易铁架床'],
  ['金属高灶台架', '不锈钢灶台架带架子'],
];
export function artworkFamily(value: string) {
  const name = posix.basename(value).normalize('NFKC').replace(/\s+/g, '')
    .replace(/[-_]?(?:加厚[板版款]?|\+)$/, '');
  return synonyms.find(group => group.includes(name))?.[1] ?? name;
}
function packPriority(path: string) {
  const dirs = path.normalize('NFKC').split('/').slice(0, -1);
  if (dirs.some(s => /\(自用\)/.test(s))) return 0;
  const tag = dirs.map(s => s.match(/(?:主图|sku|详情(?:页)?)[-_ ]*([ABC123])(?:\b|\()/i)?.[1]?.toUpperCase()).find(Boolean);
  return tag ? Math.max('ABC'.indexOf(tag), '123'.indexOf(tag)) + 1 : 4;
}
export function preferredArtwork<T extends {path: string}>(assets: T[]) {
  const eligible = assets.filter(a => !excludedArtwork(a.path));
  const best = Math.min(...eligible.map(a => packPriority(a.path)));
  return eligible.filter(a => packPriority(a.path) === best).sort((a,b) => a.path.localeCompare(b.path, undefined, {numeric:true}));
}
const colors = [
  ['black', /黑|\bblack\b/], ['white', /白|⬜|透明门|\bwhite\b/], ['gray', /灰|\bgr[ae]y\b/],
  ['wood', /原木|\bnatural wood\b/], ['brown', /棕|🟫|茶色门|\bbrown\b|\bwalnut\b/],
] as const;
function features(label: string) {
  const s = label.normalize('NFKC').toLowerCase();
  const tuple = s.match(/\d+(?:\.\d+)?(?:\s*[x×*_]\s*\+?\d+(?:\.\d+)?){1,2}|(?<![\d.])\d{2,3}-\d{2,3}-\d{2,3}(?!\d)/)?.[0];
  const scalar = s.match(/(\d+(?:\.\d+)?)\s*(cm|m|米|长)(?!\d)/) ??
    s.match(/(?<![\d.])([1-3]\.\d)(?=-[1-9]l\b)/)?.concat('m') ??
    s.match(/(?<!\d)(\d{2,3})(?=(?:单|双|[一二三四五六])层|[白黑灰色]|抽拉|双开门|\s*$)/);
  const compact = s.match(/(?<!\d)\d{4,6}(?!\d)/)?.[0];
  const size = tuple ? tuple.match(/\d+(?:\.\d+)?/g)?.map(Number) : scalar ?
    [Number(scalar[1]) * (/^(?:m|米)$/.test(scalar[2] || '') ? 100 : 1)] : undefined;
  const tier = s.match(/([1-9一二两三四五六单双])\s*(层|杆|l\b|bars?\b)/);
  const tierNumber = tier && ('一二三四五六'.includes(tier[1]) ? '一二三四五六'.indexOf(tier[1]) + 1
    : tier[1] === '单' ? 1 : ['双', '两'].includes(tier[1]) ? 2 : Number(tier[1]));
  const style = s.match(/左转角|右转角|抽拉|双开门|带门|(?:top|bottom|double)\s+hanging|(?:上层|下层|双层)悬挂/)?.[0];
  const styles: Record<string, string> = { '上层悬挂': 'top hanging', '下层悬挂': 'bottom hanging', '双层悬挂': 'double hanging' };
  return { size, compact, tier: tierNumber || undefined, color: colors.find(([, pattern]) => pattern.test(s))?.[0],
    style: style ? styles[style] ?? style : undefined,
    version: /@up|加厚/.test(s) ? 'up' : /基础|standard/.test(s) ? 'standard' : undefined };
}
export function matchArtwork<T extends {path: string}>(sku: string, option: string, assets: T[]) {
  const wanted = { ...features(option), version: /@UP$/i.test(sku) ? 'up' : 'standard' };
  const eligible = assets.filter(asset => !excludedArtwork(asset.path));
  const scores = eligible.map(asset => {
    const stem = posix.parse(asset.path).name;
    if (stem.toLowerCase() === sku.toLowerCase()) return { asset, confidence: 1 };
    const found = features(stem);
    const hasSizes = !!wanted.size && !!found.size;
    const hasCompact = !!wanted.compact && !!found.compact;
    const exactSize = !!wanted.size && !!found.size && wanted.size.length === found.size.length &&
      wanted.size.every((value, index) => value === found.size![index]);
    const widthOnly = !!wanted.size && !!found.size && wanted.size[0] === found.size[0] &&
      (wanted.size.length === 1 || found.size.length === 1);
    const compactSize = !!wanted.compact && !!found.compact && (wanted.compact === found.compact ||
      (wanted.compact.length === 4 && found.compact.length === 6 && found.compact.startsWith(wanted.compact)));
    const nearHeight = !!wanted.size && !!found.size && wanted.size.length >= 2 && found.size.length >= 2 &&
      wanted.size[0] === found.size[0] && wanted.size[1] === found.size[1] &&
      (wanted.size.length !== found.size.length || (wanted.size.length === 3 && Math.abs(wanted.size[2] - found.size[2]) <= 2));
    const compactWidth = (!!wanted.compact && found.size?.length === 1 && Number(wanted.compact.slice(0, 2)) === found.size[0]) ||
      (!!found.compact && wanted.size?.length === 1 && Number(found.compact.slice(0, 2)) === wanted.size[0]);
    const keys = ['tier', 'color', 'style', 'version'] as const;
    if (wanted.tier && !found.tier && wanted.size?.length === 1 && found.size?.length === 1 &&
        !(wanted.style && wanted.style === found.style))
      return { asset, confidence: 0 };
    if (((hasSizes || hasCompact) && !(exactSize || widthOnly || compactSize || nearHeight || compactWidth)) ||
        keys.some(k => wanted[k] && found[k] && wanted[k] !== found[k])) return { asset, confidence: 0 };
    const shared = (['tier', 'color', 'style'] as const).filter(k => wanted[k] && wanted[k] === found[k]).length;
    const confidence = (exactSize || compactSize) && shared ? 0.8 + shared * 0.04
      : exactSize && (!wanted.color || !found.color) ? 0.83
      : nearHeight ? 0.78 + shared * 0.005
      : compactWidth && shared ? 0.75 + shared * 0.005
      : widthOnly && shared ? 0.79 + shared * 0.03
      : widthOnly && (!!wanted.size && !!found.size && wanted.size.length + found.size.length > 2) ? 0.73
      : shared >= 2 && !wanted.size && !wanted.compact ? 0.74 : 0;
    return { asset, confidence: confidence && wanted.version === found.version ? confidence + 0.02 : confidence };
  }).sort((a,b) => b.confidence - a.confidence);
  let top: (typeof scores)[number] | undefined;
  for (const priority of [0, 1, 2, 3, 4]) {
    const [first, second] = scores.filter(score => score.confidence > 0 && packPriority(score.asset.path) === priority);
    if (first && (!second || first.confidence - second.confidence > 0.01)) {
      top = first;
      break;
    }
  }
  const accepted = !!top;
  return { asset: top?.asset, confidence: top?.confidence ?? 0,
    unmatched: assets.filter(asset => !accepted || asset !== top?.asset) };
}

/** Do not assign the same ambiguous image across different base specifications. */
export function matchStorageArtwork<T extends {path: string; hash?: string}>(
  products: {code: string; sku: string; option: string}[], assets: T[],
) {
  const baseSku = (sku: string) => sku.toUpperCase().replace(/@UP$/, '');
  const standard = new Map(products.filter(p => !/@UP$/i.test(p.sku)).map(p => [baseSku(p.sku), p.code]));
  const matches = new Map(products.map(p => [p.code, matchArtwork(p.sku, p.option, assets)]));
  const proposals = products.map(p => {
    const base = baseSku(p.sku);
    const match = matches.get(p.code)!;
    const fallback = /@UP$/i.test(p.sku) && !match.asset ? matches.get(standard.get(base) ?? '') : undefined;
    return { code: p.code, base, ...((fallback?.asset && fallback) || match) };
  });
  const owners = new Map<string, Set<string>>();
  for (const { asset, base } of proposals) {
    if (!asset) continue;
    const key = asset.hash ?? asset.path;
    const codes = owners.get(key) ?? new Set<string>();
    codes.add(base);
    owners.set(key, codes);
  }
  const used = new Set<string>();
  const bindings = proposals.map(({ code, asset, confidence }) => {
    if (!asset || owners.get(asset.hash ?? asset.path)?.size !== 1) return {code, confidence: 0};
    used.add(asset.path);
    return { code, asset, confidence };
  });
  return { bindings, unmatched: assets.filter(asset => !used.has(asset.path)) };
}
