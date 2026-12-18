import { logoTreatments, type HeroLogo } from './cockpit-hero-logo';
import { fail } from './cockpit-catalog';

export const heroFonts = {
  anton: ['Anton', 'anton_Anton-Regular.ttf'],
  archivo: ['Archivo Black', 'archivoblack_ArchivoBlack-Regular.ttf'],
  barlowSemibold: ['Barlow Semi-Bold', 'barlow_Barlow-SemiBold.ttf'],
  barlowBold: ['Barlow Bold', 'barlow_Barlow-Bold.ttf'],
  barlowExtraBold: ['Barlow Ultra-Bold', 'barlow_Barlow-ExtraBold.ttf'],
  condensedBold: ['Barlow Condensed Bold', 'barlowcondensed_BarlowCondensed-Bold.ttf'],
  condensedExtraBold: ['Barlow Condensed Ultra-Bold', 'barlowcondensed_BarlowCondensed-ExtraBold.ttf'],
} as const;

export const heroTreatments = {
  headline: ['block', 'ribbon', 'underline', 'plain'],
  points: ['chips', 'list', 'none'],
  decoration: ['curve', 'band', 'soft-light', 'fine-lines', 'none'],
} as const;
type Font = keyof typeof heroFonts;
type Treatment<K extends keyof typeof heroTreatments> = typeof heroTreatments[K][number];
export type HeroStyle = {
  id: string;
  name: string;
  description: string;
  palette: { background: [string, string]; ink: string; accent: string; accentInk: string; muted: string };
  fonts: { display: Font; body: Font };
  headline: Treatment<'headline'>;
  points: Treatment<'points'>;
  decoration: Treatment<'decoration'>;
  wordmark: boolean;
  productScale: number;
};
export const heroLayouts = {
  list: { name: '卖点块＋功能清单', description: '色块突出核心卖点，功能逐条展示。' },
  banner: { name: '上字中图底条', description: '上下通栏，中间留给大幅商品图。' },
  grid: { name: '大字参数＋功能宫格', description: '大字突出关键规格，图标展示辅助功能。' },
  scene: { name: '场景大图', description: '单张场景底图搭配清晰的文字带。' },
} as const;
export type HeroLayout = keyof typeof heroLayouts;
export const backgroundModes = ['auto', 'dark', 'light'] as const;
export type BackgroundMode = typeof backgroundModes[number];
export type ShopStyle = { theme: string; layout: HeroLayout; background?: BackgroundMode; logo?: HeroLogo };
export type StoredShopStyle = ShopStyle | { id: string };
export const defaultStyle: ShopStyle = { theme: 'v3', layout: 'list' };
export const sameStyle = (a: ShopStyle, b: ShopStyle) => a.theme === b.theme && a.layout === b.layout &&
  (a.background ?? 'auto') === (b.background ?? 'auto') &&
  a.logo?.asset === b.logo?.asset && a.logo?.highlight === b.logo?.highlight && a.logo?.treatment === b.logo?.treatment;
export const validateLayout = (value: unknown) => choice(value, Object.keys(heroLayouts) as HeroLayout[]);
export const isThemeColor = (value: unknown): value is string => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);


export function contrast(fg: string, bg: string) {
  const luminance = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const a = luminance(fg), b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
function hex(value: unknown) {
  if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) return fail('风格颜色必须是六位色值');
  return value.toLowerCase();
}
function chinese(value: unknown, max: number) {
  if (typeof value !== 'string' || !/\p{Script=Han}/u.test(value) || value.trim().length > max || /[\r\n]/.test(value))
    return fail('请填写简短的中文风格名称和说明');
  return value.trim();
}
function choice<const T extends string>(value: unknown, options: readonly T[]): T {
  return typeof value === 'string' && options.includes(value as T) ? value as T : fail('主图风格包含不支持的样式');
}
export function validateHeroStyle(value: unknown): HeroStyle {
  const s = record(value), p = record(s.palette), f = record(s.fonts);
  if (typeof s.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(s.id)) return fail('主图风格编号无效');
  if (typeof s.wordmark !== 'boolean' || typeof s.productScale !== 'number' ||
    !Number.isFinite(s.productScale) || s.productScale < .60 || s.productScale > .75)
    return fail('请核对品牌角标和商品大小');
  if (!Array.isArray(p.background) || p.background.length !== 2) return fail('请选择两种背景渐变颜色');
  const palette: HeroStyle['palette'] = {
    background: [hex(p.background[0]), hex(p.background[1])],
    ink: hex(p.ink), accent: hex(p.accent), accentInk: hex(p.accentInk), muted: hex(p.muted),
  };
  // The complete sRGB gradient lies inside this channel-wise range.
  const extremes = [Math.min, Math.max].map(extreme => '#' + [1, 3, 5].map(i =>
    extreme(...palette.background.map(color => parseInt(color.slice(i, i + 2), 16))).toString(16).padStart(2, '0')
  ).join(''));
  const readableOnGradient = (ink: string) => extremes.every(bg => contrast(ink, bg) >= 4.5) &&
    (contrast(ink, '#000000') < contrast(extremes[0], '#000000') ||
      contrast(ink, '#000000') > contrast(extremes[1], '#000000'));
  if (![palette.ink, palette.muted].every(readableOnGradient) ||
      contrast(palette.accentInk, palette.accent) < 4.5)
    return fail('主图文字与背景的对比度须达到 4.5 比 1');
  return {
    id: s.id, name: chinese(s.name, 28), description: chinese(s.description, 100), palette,
    fonts: { display: choice(f.display, Object.keys(heroFonts) as Font[]), body: choice(f.body, Object.keys(heroFonts) as Font[]) },
    headline: choice(s.headline, heroTreatments.headline), points: choice(s.points, heroTreatments.points),
    decoration: choice(s.decoration, heroTreatments.decoration), wordmark: s.wordmark, productScale: s.productScale,
  };
}

export const styles = ([
  { id: 'v3', name: '浅蓝白 · 黄色卖点', description: '浅蓝白背景配深蓝粗字，黄色色块突出第一卖点。', palette: { background: ['#f7fbff', '#dceeff'], ink: '#132a59', accent: '#ffd742', accentInk: '#132a59', muted: '#294777' }, fonts: { display: 'anton', body: 'barlowBold' }, headline: 'block', points: 'chips', decoration: 'curve', wordmark: true, productScale: .70 },
  { id: 'navy-tech', name: '深蓝科技', description: '海军蓝搭配白字、哑金色块与克制的科技细线。', palette: { background: ['#101b33', '#192d4b'], ink: '#ffffff', accent: '#e4b85d', accentInk: '#162139', muted: '#c6d7ed' }, fonts: { display: 'condensedExtraBold', body: 'barlowBold' }, headline: 'block', points: 'list', decoration: 'fine-lines', wordmark: true, productScale: .69 },
  { id: 'studio-white', name: '纯白高级', description: '大留白、黑字与一条细红线，把更多画面留给商品。', palette: { background: ['#ffffff', '#f5f5f3'], ink: '#181818', accent: '#b62227', accentInk: '#ffffff', muted: '#484848' }, fonts: { display: 'archivo', body: 'barlowSemibold' }, headline: 'underline', points: 'none', decoration: 'none', wordmark: false, productScale: .75 },
  { id: 'warm-orange', name: '暖橙活力', description: '奶油暖底配橙色斜角飘带，用大白字突出卖点。', palette: { background: ['#fff9e9', '#ffedd7'], ink: '#442919', accent: '#ad380a', accentInk: '#ffffff', muted: '#65402a' }, fonts: { display: 'barlowExtraBold', body: 'barlowBold' }, headline: 'ribbon', points: 'chips', decoration: 'band', wordmark: true, productScale: .68 },
  { id: 'outdoor-night', name: '户外夜视感', description: '深青绿背景与青柠色强调，轮廓和文字在暗底上清楚可辨。', palette: { background: ['#102824', '#183a32'], ink: '#f1fff4', accent: '#c7ee66', accentInk: '#15251c', muted: '#b9d6c6' }, fonts: { display: 'condensedBold', body: 'barlowSemibold' }, headline: 'underline', points: 'list', decoration: 'soft-light', wordmark: true, productScale: .71 },
] satisfies HeroStyle[]).map(validateHeroStyle);

const knownTheme = (theme: unknown, custom: readonly HeroStyle[]) =>
  isThemeColor(theme) || [...styles, ...custom].some(style => style.id === theme);

export function validateLogo(value: unknown): HeroLogo | undefined {
  const { asset, highlight, treatment } = record(value);
  if (asset !== undefined && (typeof asset !== 'string' || !/^[a-f0-9]{64}$/.test(asset)))
    return fail('请选择已上传的店铺标志');
  if (highlight !== undefined && (typeof highlight !== 'string' || !/^[a-z0-9 .&'-]{0,59}$/i.test(highlight)))
    return fail('请输入店铺名中要强调的英文部分');
  const selected = treatment === undefined ? undefined : choice(treatment, logoTreatments);
  const part = typeof highlight === 'string' ? highlight.trim() : '';
  return asset || part || selected ? {
    ...(asset ? { asset } : {}), ...(part ? { highlight: part } : {}), ...(selected ? { treatment: selected } : {}),
  } : undefined;
}

function appearance(value: unknown) {
  const { background, logo } = record(value);
  const mode = background === undefined ? 'auto' : choice(background, backgroundModes);
  const mark = validateLogo(logo);
  return { ...(mode !== 'auto' ? { background: mode } : {}), ...(mark ? { logo: mark } : {}) };
}

export function validateStyle(value: unknown, custom: readonly HeroStyle[] = []): ShopStyle {
  const { id, theme = id, layout = defaultStyle.layout } = record(value);
  if (typeof theme !== 'string' || !knownTheme(theme, custom)) return fail('请选择有效的主图主题');
  return { theme: isThemeColor(theme) ? theme.toLowerCase() : theme, layout: validateLayout(layout), ...appearance(value) };
}

export function readStyle(value: unknown, custom: readonly HeroStyle[] = []): ShopStyle {
  const { id, theme = id, layout } = record(value);
  let options = {};
  try { options = appearance(value); } catch { /* Fall back for obsolete settings. */ }
  return {
    theme: knownTheme(theme, custom) ? String(theme).toLowerCase() : defaultStyle.theme,
    layout: typeof layout === 'string' && Object.hasOwn(heroLayouts, layout) ? layout as HeroLayout : defaultStyle.layout,
    ...options,
  };
}

// A cover also records the theme key directly, including a custom theme id.
export function coverStyle(value: StoredShopStyle): ShopStyle {
  return 'theme' in value ? value : { theme: value.id, layout: defaultStyle.layout };
}

export function resolveHeroStyle(value: unknown, custom: readonly HeroStyle[] = []): HeroStyle {
  const { theme } = readStyle(value, custom);
  if (isThemeColor(theme)) return deriveHeroStyle(styles[0], false, theme);
  return [...styles, ...custom].find(s => s.id === theme) ?? styles[0];
}

export function deriveHeroStyle(style: HeroStyle, lightProduct: boolean, accent = style.palette.accent): HeroStyle {
  const mix = (base: number, ratio: number) => '#' + [1, 3, 5].map(i =>
    Math.round(base * (1 - ratio) + parseInt(accent.slice(i, i + 2), 16) * ratio).toString(16).padStart(2, '0'),
  ).join('');
  const black = '#000000', white = '#ffffff';
  return {
    ...style, wordmark: true,
    palette: {
      background: lightProduct ? [mix(19, .045), mix(29, .12)] : [mix(255, .025), mix(252, .12)],
      ink: lightProduct ? '#ffffff' : '#141922',
      muted: lightProduct ? '#e1e4e9' : '#343a46',
      accent,
      accentInk: contrast(black, accent) >= contrast(white, accent) ? black : white,
    },
  };
}

export function makeHeroTheme(value: unknown, id: string): HeroStyle {
  const { name, description, accent, fonts } = record(value);
  const next = typeof accent === 'string'
    ? deriveHeroStyle({ ...styles[0], id, name: name as string, description: description as string,
      fonts: fonts as HeroStyle['fonts'] }, false, hex(accent))
    : deriveHeroStyle(validateHeroStyle({ ...record(value), id }), false);
  return validateHeroStyle(next);
}
