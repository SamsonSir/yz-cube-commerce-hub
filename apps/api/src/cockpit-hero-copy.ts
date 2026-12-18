import { digest, fail, type Product } from './cockpit-catalog';
import { useCases } from './cockpit-phase-ai';
import type { CommerceStore } from './cockpit-catalog-store';

export type HeroCopy = { headline: string; name: string; points: string[]; sub?: string };
export type HeroProduct = Pick<Product, 'code' | 'name' | 'optionName' | 'category' | 'params' | 'paramStatus' | 'points'>;
const categories: Record<string, [string, string]> = {
  室内监控: ['Indoor Security Camera', 'INDOOR CAMERA'],
  室内摄像头: ['Indoor Security Camera', 'INDOOR CAMERA'],
  户外监控: ['Outdoor Security Camera', 'OUTDOOR CAMERA'],
  '户外/太阳能监控': ['Outdoor Security Camera', 'OUTDOOR CAMERA'],
  网络摄像头: ['USB Webcam', 'USB WEBCAM'],
  行车记录仪: ['Dash Cam', 'DASH CAM'],
  智能眼镜: ['Smart Glasses', 'SMART GLASSES'],
  便携相机: ['Portable Camera', 'PORTABLE CAMERA'],
  便携摄像头: ['Portable Camera', 'PORTABLE CAMERA'],
  随身相机: ['Portable Camera', 'PORTABLE CAMERA'],
  运动相机: ['Action Camera', 'ACTION CAMERA'],
  加湿器: ['Humidifier', 'HUMIDIFIER'],
  除湿器: ['Dehumidifier', 'DEHUMIDIFIER'],
  除湿机: ['Dehumidifier', 'DEHUMIDIFIER'],
  石英表: ['Quartz Watch', 'QUARTZ WATCH'],
  智能手表: ['Smart Watch', 'SMART WATCH'],
  手表: ['Wrist Watch', 'WRIST WATCH'],
  智能门锁: ['Smart Door Lock', 'SMART DOOR LOCK'],
  门锁: ['Smart Door Lock', 'SMART DOOR LOCK'],
  投影仪: ['Smart Projector', 'SMART PROJECTOR'],
  迷你风扇: ['Mini Fan', 'MINI FAN'],
  风扇: ['Portable Fan', 'PORTABLE FAN'],
  手机支架: ['Phone Stand', 'PHONE STAND'],
  桌面支架: ['Desk Stand', 'DESK STAND'],
  备用电源: ['UPS Backup Power', 'UPS POWER'],
  延长线: ['Extension Cord', 'EXTENSION CORD'],
  水桶架: ['Water Gallon Rack', 'GALLON RACK'],
  碗碟架: ['Dish Storage Rack', 'DISH RACK'],
  碗碟柜: ['Dish Cabinet Rack', 'DISH CABINET'],
  晾衣架: ['Clothes Drying Rack', 'DRYING RACK'],
  晾衣杆: ['Clothes Drying Rack', 'DRYING RACK'],
  学习桌: ['Study Desk', 'STUDY DESK'],
  学习方桌: ['Study Desk', 'STUDY DESK'],
  书桌: ['Study Desk', 'STUDY DESK'],
  电脑桌: ['Computer Desk', 'COMPUTER DESK'],
  折叠桌: ['Foldable Table', 'FOLDABLE TABLE'],
  转角桌: ['Corner Desk', 'CORNER DESK'],
  衣柜: ['Metal Wardrobe', 'WARDROBE'],
  床架: ['Metal Bed Frame', 'BED FRAME'],
  燃气灶架: ['Gas Stove Rack', 'STOVE RACK'],
  燃气灶置物架: ['Gas Stove Rack', 'STOVE RACK'],
  厨房柜: ['Kitchen Cabinet', 'KITCHEN CABINET'],
  餐边柜: ['Kitchen Cabinet', 'KITCHEN CABINET'],
  置物架: ['Storage Rack', 'STORAGE RACK'],
  收纳架: ['Storage Rack', 'STORAGE RACK'],
  储物架: ['Storage Rack', 'STORAGE RACK'],
  鞋架: ['Shoe Rack', 'SHOE RACK'],
};
const keywordCategories: [RegExp, [string, string]][] = [
  [/石英表|quartz\s*watch/i, ['Quartz Watch', 'QUARTZ WATCH']],
  [/智能手表|smart\s*watch/i, ['Smart Watch', 'SMART WATCH']],
  [/门锁|door\s*lock|fingerprint\s*lock/i, ['Smart Door Lock', 'SMART DOOR LOCK']],
  [/投影仪|projector/i, ['Smart Projector', 'SMART PROJECTOR']],
  [/除湿|dehumidifier/i, ['Dehumidifier', 'DEHUMIDIFIER']],
  [/加湿|humidifier/i, ['Humidifier', 'HUMIDIFIER']],
  [/风扇|mini\s*fan/i, ['Mini Fan', 'MINI FAN']],
  [/手机支架|磁吸支架|phone\s*stand/i, ['Phone Stand', 'PHONE STAND']],
  [/备用电源|\bups\b/i, ['UPS Backup Power', 'UPS POWER']],
  [/延长线|extension\s*cord/i, ['Extension Cord', 'EXTENSION CORD']],
  [/水桶架|gallon\s*rack/i, ['Water Gallon Rack', 'GALLON RACK']],
  [/碗碟[架柜]|dish\s*(?:rack|cabinet)/i, ['Dish Storage Rack', 'DISH RACK']],
  [/晾衣[架杆]|drying\s*rack/i, ['Clothes Drying Rack', 'DRYING RACK']],
  [/燃气灶.*架|stove\s*rack/i, ['Gas Stove Rack', 'STOVE RACK']],
  [/折叠桌|foldable\s*(?:table|desk)/i, ['Foldable Table', 'FOLDABLE TABLE']],
  [/电脑桌|学习[方]?桌|书桌|转角桌|study\s*desk|computer\s*desk/i, ['Study & Office Desk', 'STUDY DESK']],
  [/衣柜|wardrobe/i, ['Metal Wardrobe', 'WARDROBE']],
  [/床架|bed\s*frame/i, ['Metal Bed Frame', 'BED FRAME']],
  [/厨房柜|餐边柜|kitchen\s*cabinet/i, ['Kitchen Cabinet', 'KITCHEN CABINET']],
  [/置物架|储物架|收纳架|storage\s*rack/i, ['Heavy Duty Storage Rack', 'STORAGE RACK']],
];
// Hardware that changes what the buyer gets comes first, then measurable specs, then features.
export const heroStrategies = {
  auto: '自动', parameter: '参数冲击', structure: '结构差异', pain: '痛点解决', scene: '场景价值',
} as const;
export type HeroStrategy = keyof typeof heroStrategies;
const templateExamples = {
  parameter: ['8MP', 'FULL HD'],
  structure: ['DUAL LENS', 'Two Views'],
  pain: ['EASY INSTALL', 'E27 Bulb Socket'],
  scene: ['SMART HOME', 'Home Monitoring'],
} as const;

export function templateHeroCopy(strategy: HeroStrategy): HeroCopy {
  const [headline, sub] = templateExamples[strategy === 'auto' ? 'parameter' : strategy];
  return { headline, sub, name: 'Product Category', points: ['Feature 01', 'Feature 02', 'Feature 03'] };
}

export function validateStrategy(value: unknown): HeroStrategy {
  return typeof value === 'string' && Object.hasOwn(heroStrategies, value) ? value as HeroStrategy : fail('请选择主图策略');
}
const painPoints: { requires: RegExp[]; headline: string; sub: string }[] = [
  { requires: [/\bE27\b|灯泡/i], headline: 'EASY INSTALL', sub: 'E27 Bulb Socket' },
  { requires: [/4G/i, /\bSIM\b|SIM卡|流量卡/i], headline: 'NO WIFI NEEDED', sub: '4G SIM' },
  { requires: [/太阳能|\bsolar\b/i, /电池|\bbattery\b/i], headline: 'WIRE-FREE', sub: 'Solar & Battery' },
];
const hardware: [RegExp, string][] = [
  [/三镜头|三摄|triple[- ]lens|3\s*lens/i, 'Triple Lens'],
  [/三路|三录|三通道|3\s*channels?|three[- ]channel/i, '3 Channel'],
  [/双镜头|双摄|dual[- ]lens|2\s*lens/i, 'Dual Lens'],
  [/太阳能|\bsolar\b/i, 'Solar Power'],
  [/\bE27\b/i, 'E27 Bulb'],
  [/双通道|2\s*channels?|two[- ]channel/i, '2 Channel'],
  [/四通道|4\s*channels?|four[- ]channel/i, '4 Channel'],
];
const features: [RegExp, string][] = [
  [/全彩夜视|双光夜视：(?:是|支持|有)|colou?r night vision/i, 'Color Night Vision'],
  [/夜视|night vision/i, 'Night Vision'],
  [/双向语音|双向对讲|语音对讲|two[- ]way audio/i, 'Two-Way Audio'],
  [/移动侦测|motion detection/i, 'Motion Detection'],
  [/循环录像|loop recording/i, 'Loop Recording'],
  [/停车监控|parking mode/i, 'Parking Mode'],
  [/MicroSD|TF卡|存储卡|SD\s*card/i, 'SD Card'],
  [/电池|\bbattery\b/i, 'Battery'],
  [/手机APP|手机应用|phone app/i, 'Phone App'],
  [/便携相机|便携摄像头|随身相机|pocket camera|portable camera/i, 'Portable Camera'],
  [/指纹|fingerprint/i, 'Fingerprint'],
  [/tuya/i, 'TUYA APP'],
  [/蓝牙|bluetooth/i, 'Bluetooth'],
  [/\bip68\b/i, 'IP68 Waterproof'],
  [/\bip66\b/i, 'IP66 Waterproof'],
  [/石英|quartz|analog/i, 'Quartz Movement'],
  [/不锈钢|stainless\s*steel/i, 'Stainless Steel'],
  [/水钻|镶钻|rhinestone|clear\s*stones/i, 'Crystal Bezel'],
  [/android\s*11/i, 'Android 11'],
  [/wi[- ]?fi\s*6/i, 'WiFi 6'],
  [/自动梯形|auto\s*keystone/i, 'Auto Keystone'],
  [/type[- ]?c/i, 'Type-C Power'],
  [/加厚|thickened/i, 'Thickened Frame'],
  [/折叠|foldable/i, 'Foldable'],
  [/承重|heavy\s*duty/i, 'Heavy Duty'],
  [/防锈|rust[- ]?proof/i, 'Rustproof'],
];
const featured = [...hardware, ...features];
const negative = /不支持|不带|不含|不具备|无(?:夜视|太阳能|电池|灯泡|循环录像|移动侦测|双向语音|双向对讲|语音对讲|停车监控|\s*wifi|\s*4g)|\b(?:not|no|without|unsupported|false)\b/i;
const absent = /^(?:无|否|没有|不支持|no|none|n\/a|-)$/i;
export function heroCategory(p: Pick<HeroProduct, 'name' | 'optionName' | 'category'>) {
  if (/记录仪|行车|三录|dash ?cam/i.test([p.name, p.optionName ?? ''].join(' '))) return '行车记录仪';
  if (p.category === '室内摄像头') return '室内监控';
  if (p.category === '户外/太阳能监控') return '户外监控';
  return p.category;
}

export function heroCopyFacts(p: HeroProduct, requested: HeroStrategy = 'auto') {
  const params = p.paramStatus === 'confirmed' ? Object.fromEntries(Object.entries(p.params).sort()) : {};
  // Spec sheets name the feature in the key and answer "支持" in the value, so each is read as one line.
  // The product's own catalog name states its key features; its folder is not used because it lists sibling models.
  const facts = [
    ...Object.entries(params).filter(([, v]) => !absent.test(v.trim())).map(([k, v]) => k + '：' + v),
    p.name, p.optionName ?? '',
  ].filter(v => v && !negative.test(v));
  const text = facts.join('\n').normalize('NFKC').replace(/:/g, '：');
  const wiFi = /\bwi[- ]?fi\b|无线局域网/i.test(text), cellular = /(?:^|[^a-z0-9])(?:lte[- ]?)?4g(?![a-z0-9])/im.test(text);
  const network = wiFi === cellular ? '' : wiFi ? 'WiFi' : '4G';
  const category =
    categories[p.category] ??
    Object.values(categories).find(([label]) => label.toLowerCase() === p.category.toLowerCase()) ??
    keywordCategories.find(([pattern]) => pattern.test([p.category, p.name, p.optionName ?? ''].join(' ')))?.[1];
  // Some dash cams are filed under a camera category; the product's own name says what it is.
  const dashCam = /记录仪|行车|三录|dash ?cam/i.test([p.name, p.optionName ?? ''].join(' '));
  const namedCamera = /便携相机|便携摄像头|随身相机|pocket camera|portable camera/i.test(text);
  const [name, generic] = dashCam ? categories['行车记录仪'] : namedCamera ? categories['便携相机']
    : category ?? (/摄像|监控|camera/i.test(p.category) ? ['Camera', 'CAMERA'] : ['Product', 'PRODUCT']);
  const found = (list: [RegExp, string][]) => list.filter(([pattern]) => pattern.test(text)).map(([, display]) => display);
  const claims = found(hardware)
    // A three-channel dash cam records three views; "Triple Lens" would read as one camera body.
    .filter((claim, _, all) => !(dashCam && claim === 'Triple Lens' && all.includes('3 Channel')));
  // The pan angle is quoted as written: 350° and 355° are never rounded up to 360°.
  const pan = /(?:水平|PTZ|pan)[^\n\d]{0,8}(\d{3})\s*°/i.exec(text)?.[1];
  const horizontal = /(?:水平|pan)[^\n\d]{0,12}(35[05])\s*°/i.exec(text)?.[1];
  if (horizontal) claims.push(horizontal + '° Pan');
  else if (/355\s*°/.test(text)) claims.push('355° Pan');
  else if (pan && +pan <= 360) claims.push(pan + '° Pan');
  else if (/360\s*°[^\n]*(?:PTZ|机械|水平旋转)|(?:PTZ|机械|水平旋转)[^\n]*360\s*°/i.test(text)) claims.push('360° Pan');
  const resolutions = [...text.matchAll(/(?<![a-z0-9.])(\d{1,2}(?:\.\d)?\s*MP|[1-9]\d{2,3}\s*P|[23568]\s*K)(?![a-z0-9])/gi)];
  // Multiple resolutions need channel or variant context, which the short image copy cannot show.
  const confirmed4k = Object.entries(params).some(([key, value]) =>
    /分辨率|resolution/i.test(key) && /^(?:4k|4k\s*uhd)$/i.test(value.trim()));
  const resolution = [...new Set([...resolutions.map(([value]) => value.toUpperCase().replace(/\s/g, '')),
    ...(confirmed4k ? ['4K'] : [])])];
  if (resolution.length === 1) claims.push(resolution[0]);
  claims.push(...found(features).filter((claim, _, all) => !(claim === 'Night Vision' && all.includes('Color Night Vision'))));
  if (network) claims.push(network);
  if (!claims.some(c => c.endsWith('° Pan')) && /\bPTZ\b|云台/i.test(text)) claims.push('PTZ');
  const names = [name];
  if (network && name.endsWith('Security Camera')) names.push(network + ' Security Camera');
  if (claims.includes('Solar Power') && name.endsWith('Security Camera')) {
    names.push('Solar Security Camera');
    if (network) names.push(network + ' Solar Security Camera');
  }
  const structure = claims.filter(claim => hardware.some(([, label]) => label === claim) || /° Pan|^PTZ$/.test(claim));
  const parameter = claims.filter(claim => /^(?:\d+(?:\.\d+)?(?:MP|P|K)|\d+° Pan|\d+ Channel)$/i.test(claim));
  const pain = painPoints.filter(rule => rule.requires.every(pattern => pattern.test(text)) &&
    (rule.headline !== 'NO WIFI NEEDED' || network === '4G') &&
    (rule.headline !== 'EASY INSTALL' || /\bE27\b/i.test(text) || !/\bE\d{2}\b/i.test(text)));
  const scene = useCases[heroCategory(p)]?.[0] ?? generic;
  const approved = { parameter, structure, pain: pain.map(rule => rule.headline), scene: [scene] };
  const order = {
    auto: ['structure', 'parameter', 'pain', 'scene'],
    parameter: ['parameter', 'structure', 'pain', 'scene'],
    structure: ['structure', 'pain', 'scene'],
    pain: ['pain', 'scene'],
    scene: ['scene'],
  } as const;
  const strategy = order[requested].find(key => approved[key].length)!;
  const headlines = approved[strategy].map(value => value.toUpperCase());
  return { category: p.category, params, names, claims: [...new Set(claims)], generic,
    strategy, headlines, subtitles: Object.fromEntries(pain.map(rule => [rule.headline, rule.headline === 'EASY INSTALL' && !/\bE27\b/i.test(text) ? 'Bulb Socket' : rule.sub])) };

}
export type HeroCopyFacts = ReturnType<typeof heroCopyFacts>;

export function checkHeroCopy(value: unknown, facts: HeroCopyFacts): HeroCopy | undefined {
  if (!value || typeof value !== 'object') return;
  const { headline, name, points } = value as Partial<HeroCopy>;
  const valid = (v: unknown, max: number): v is string =>
    typeof v === 'string' && v.length <= max && /^[A-Za-z0-9][A-Za-z0-9 .&'°/-]*$/.test(v);
  if (!valid(headline, 28) || headline !== headline.toUpperCase() ||
    !facts.headlines.includes(headline) ||
    !valid(name, 28) || !facts.names.includes(name) || !Array.isArray(points) || points.length > 3 ||
    points.some(p => !valid(p, 16) || !facts.claims.includes(p) || p.toUpperCase() === headline) ||
    new Set(points).size !== points.length) return;
  const sub = facts.subtitles[headline];
  return { headline, name, points, ...(sub ? { sub } : {}) };
}

export function fallbackHeroCopy(facts: HeroCopyFacts): HeroCopy {
  const name = facts.names.at(-1)!;
  const useful = facts.claims.filter(p => !name.toUpperCase().includes(p.toUpperCase()));
  const headline = facts.headlines[0];
  return checkHeroCopy({ headline, name, points: useful.filter(p =>
    p.toUpperCase() !== headline && p.length <= 16 && !facts.subtitles[headline]?.includes(p)).slice(0, 3) }, facts)!;
}

export function preferredHeroCopy(facts: HeroCopyFacts, headline: string, points: string[]) {
  const upper = headline.trim().toUpperCase();
  const selected = facts.claims.find(claim => claim.toUpperCase() === upper ||
    featured.some(([pattern, label]) => label === claim && pattern.test(headline)));
  if (!selected) return undefined;
  const name = fallbackHeroCopy(facts).name;
  const tags = points.flatMap(point => {
    const claim = facts.claims.find(c => c.toUpperCase() === point.trim().toUpperCase());
    return claim && claim !== selected ? [claim] : [];
  });
  return checkHeroCopy({ headline: selected.toUpperCase(), name, points: [...new Set(tags)].slice(0, 3) }, facts);
}

export class HeroCopyCache {
  private pending = new Map<string, Promise<HeroCopy>>();
  constructor(private db: CommerceStore, private shop: string, private ask?: (facts: HeroCopyFacts) => Promise<unknown>) {}
  get(product: HeroProduct, preferred?: HeroCopy, strategy: HeroStrategy = 'auto') {
    const facts = heroCopyFacts(product, strategy);
    const checked = checkHeroCopy(preferred, facts);
    if (checked) return Promise.resolve(checked);
    const kind = 'hero-copy/' + this.shop, key = digest(JSON.stringify([2, product.code, facts]));
    if (!this.ask) return Promise.resolve(fallbackHeroCopy(facts));
    const saved = checkHeroCopy(this.db.get(kind, key), facts);
    if (saved) return Promise.resolve(saved);
    const existing = this.pending.get(key);
    if (existing) return existing;
    const work = Promise.resolve().then(() => this.ask!(facts)).then(value => {
      const copy = checkHeroCopy(value, facts) ?? fallbackHeroCopy(facts);
      this.db.put(kind, key, copy);
      return copy;
    }, () => fallbackHeroCopy(facts)).finally(() => this.pending.delete(key));
    this.pending.set(key, work);
    return work;
  }
}
