import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { fail } from './cockpit-catalog';
import { contrast, deriveHeroStyle, heroFonts, resolveHeroStyle, type BackgroundMode, type HeroLayout, type HeroStyle, type StoredShopStyle } from './cockpit-hero-style';
import type { HeroCopy, HeroStrategy } from './cockpit-hero-copy';
import { splitWordmark, validBrand, type HeroLogo } from './cockpit-hero-logo';
export { defaultStyle, styles, validateStyle, type ShopStyle } from './cockpit-hero-style';

const svg = (body: string) =>
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800">' + body + '</svg>');
const escape = (value: string) => value.replace(/[<>&"']/g,
  char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]!);

// dist/ in the release and dist-test/src/ in the test build both locate the same assets.
const fontDirectory = [resolve(__dirname, '../assets/fonts'), resolve(__dirname, '../../assets/fonts')]
  .find(dir => existsSync(resolve(dir, heroFonts.anton[1]))) ?? resolve(__dirname, '../assets/fonts');

export async function subjectPixels(input: Buffer) {
  const { data, info } = await sharp(input, { limitInputPixels: 60e6 }).rotate()
    .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  // Remove only the exterior white matte. Keep enclosed white pixels and the original subject colours.
  const queue = new Uint32Array(width * height);
  let end = 0;
  function visit(pixel: number) {
    const i = pixel * 4;
    if (data[i + 3] !== 0 && Math.min(data[i], data[i + 1], data[i + 2]) < 250) return;
    if (data[i + 3] === 0 && data[i] === 1 && data[i + 1] === 0 && data[i + 2] === 0) return;
    data[i] = 1;
    data[i + 1] = data[i + 2] = data[i + 3] = 0;
    queue[end++] = pixel;
  }
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  for (let start = 0; start < end; start++) {
    const pixel = queue[start], x = pixel % width;
    if (x) visit(pixel - 1);
    if (x < width - 1) visit(pixel + 1);
    if (pixel >= width) visit(pixel - width);
    if (pixel < (height - 1) * width) visit(pixel + width);
  }
  // The photo's anti-aliased rim is part white; left opaque it draws a light halo on dark styles.
  // Two rings next to the cut-out turn partly transparent, with the white taken back out of their colour.
  const ring = new Uint8Array(width * height);
  for (let pixel = 0; pixel < ring.length; pixel++) if (data[pixel * 4 + 3] === 0) ring[pixel] = 1;
  for (const depth of [2, 3]) {
    const rim: number[] = [];
    for (let pixel = 0; pixel < ring.length; pixel++) {
      const i = pixel * 4, x = pixel % width;
      if (ring[pixel] || Math.min(data[i], data[i + 1], data[i + 2]) < 170) continue;
      if ((x && ring[pixel - 1] === depth - 1) || (x < width - 1 && ring[pixel + 1] === depth - 1) ||
        (pixel >= width && ring[pixel - width] === depth - 1) || (pixel < ring.length - width && ring[pixel + width] === depth - 1))
        rim.push(pixel);
    }
    for (const pixel of rim) {
      const i = pixel * 4, alpha = Math.min(1, Math.max(.15, (255 - Math.min(data[i], data[i + 1], data[i + 2])) / 85));
      for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.min(255, Math.round((data[i + c] - (1 - alpha) * 255) / alpha)));
      data[i + 3] = Math.round(alpha * data[i + 3]);
      ring[pixel] = depth;
    }
  }
  let left = width, top = height, right = -1, bottom = -1;
  let luminance = 0, opacity = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, alpha = data[i + 3] / 255;
      if (!alpha) continue;
      luminance += alpha * (.2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]);
      opacity += alpha;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left) return fail('白底图中找不到商品主体');
  const crop = { left, top, width: right - left + 1, height: bottom - top + 1 };
  return { data, raw: { width, height, channels: 4 as const }, crop, wide: crop.width > crop.height * 1.1, light: luminance / opacity >= 145 };
}

export async function placeSubject(input: Buffer, scale = .70) {
  const { data, raw, crop, wide } = await subjectPixels(input);
  const span = Math.round(scale * 800);
  const box = wide
    ? { left: (800 - span) / 2, top: 253, width: span, height: 527 }
    : { left: 345, top: (800 - span) / 2, width: 438, height: span };
  const { data: image, info } = await sharp(data, { raw }).extract(crop)
    .resize(box.width, box.height, { fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
  return { image, wide, region: {
    left: Math.round(box.left + (box.width - info.width) / 2),
    top: Math.round(box.top + (box.height - info.height) / 2),
    width: info.width, height: info.height,
  } };
}

function decoration(style: HeroStyle, wide: boolean, light: number) {
  const { accent } = style.palette;
  switch (style.decoration) {
    case 'curve': return '<path d="' + (wide ? 'M0 735Q360 796 800 668' : 'M0 749C335 796 410 713 800 698') +
      'V800H0Z" fill="#a9d0f6" opacity=".46"/>';
    case 'band': return '<path d="M0 780L800 690V800H0Z" fill="' + accent + '" opacity=".14"/>';
    case 'fine-lines': return '<path d="M810 110H685L636 159H555M810 130H694L650 174H608M800 703H677L627 753H485M800 725H686L643 768H561" fill="none" stroke="' + accent + '" stroke-width="2" opacity=".18"/>';
    case 'soft-light': return '<defs><radialGradient id="light"><stop stop-color="' + accent + '" stop-opacity=".16"/><stop offset="1" stop-color="' + accent + '" stop-opacity="0"/></radialGradient></defs><ellipse cx="' + (light === 2 ? 410 : 595) + '" cy="509" rx="310" ry="310" fill="url(#light)"/>';
    default: return '';
  }
}

export function styleBackground(style: HeroStyle, wide: boolean, light = 0) {
  const [first, last] = style.palette.background;
  const clip = wide ? '<rect y="253" width="800" height="547"/>' : '<rect x="345" width="455" height="800"/><rect y="741" width="800" height="59"/>';
  return svg('<defs><linearGradient id="bg" x2="0" y2="1"><stop stop-color="' + first +
    '"/><stop offset="1" stop-color="' + last + '"/></linearGradient><clipPath id="product">' + clip +
    '</clipPath></defs><rect width="800" height="800" fill="url(#bg)"/><g clip-path="url(#product)">' +
    decoration(style, wide, light) + (light
      ? '<circle cx="' + (light === 1 ? 610 : 315) + '" cy="480" r="232" fill="' + style.palette.accent +
        '" opacity="' + (light === 1 ? '.06' : '.12') + '"/>'
      : '') + '</g>');
}

function wrap(value: string) {
  const breaks = [...value.matchAll(/ /g)].map(m => m.index);
  const index = breaks.sort((a, b) => Math.abs(a - value.length / 2) - Math.abs(b - value.length / 2))[0];
  return index === undefined ? value : value.slice(0, index) + '\n' + value.slice(index + 1);
}
async function fit(value: string, font: keyof typeof heroFonts, ink: string,
  width: number, height: number, size: number, minimum: number, wrapAllowed = false, markup?: string) {
  if (!value.trim()) return undefined;
  const [family, file] = heroFonts[font];
  async function measure(text: string, pixels: number) {
    const { data, info } = await sharp({ text: {
      text: markup ?? '<span foreground="' + ink + '">' + escape(text) + '</span>',
      font: family + (font === 'anton' || font === 'archivo' ? ' Bold ' : ' ') + pixels, fontfile: resolve(fontDirectory, file), rgba: true, dpi: 72,
    } }).png().toBuffer({ resolveWithObject: true });
    return { input: data, width: info.width, height: info.height };
  }
  for (const text of wrapAllowed ? [...new Set([value, wrap(value)])] : [value]) {
    for (let px = size; px >= minimum;) {
      const layer = await measure(text, px);
      if (layer.width <= width && layer.height <= height) return layer;
      px = Math.min(px - 1, Math.floor(px * Math.min(width / layer.width, height / layer.height)));
    }
  }
  // Core copy always gets a fitting layer, even for one unusually long word.
  if (wrapAllowed) {
    for (let px = minimum - 1; px >= 1; px--) {
      const layer = await measure(wrap(value), px);
      if (layer.width <= width && layer.height <= height) return layer;
    }
  }
  return undefined;
}
type TextLayer = NonNullable<Awaited<ReturnType<typeof fit>>>;
const at = (layer: TextLayer, left: number, top: number): OverlayOptions => ({ input: layer.input, left, top });
export async function composeCover(
  input: Buffer, spec: HeroStyle | StoredShopStyle, copy: HeroCopy, background?: Buffer, shopName = '',
) {
  if (!('palette' in spec)) {
    const { layout } = 'layout' in spec ? spec : { layout: 'list' as const };
    return renderHero(await subjectPixels(input), resolveHeroStyle(spec), layout, copy, shopName, background, 'theme' in spec ? spec : {});
  }
  const style = spec;
  const product = await placeSubject(input, style.productScale);
  const { wide } = product;
  const { ink, accent, accentInk, muted } = style.palette;
  const x = 36, available = wide ? 728 : 296;
  const filled = style.headline === 'block' || style.headline === 'ribbon';
  const layers: OverlayOptions[] = [];
  let marks = '';
  const brand = style.wordmark && /^[a-z][a-z0-9 .&'-]{0,39}$/i.test(shopName)
    ? await fit(shopName, 'barlowBold', muted, available, 26, 24, 15) : undefined;
  if (brand) layers.push(at(brand, x, 28));
  const headline = await fit(copy.headline, style.fonts.display, filled ? accentInk : ink,
    available - (filled ? 40 : 0), wide ? 78 : 132, wide ? 83 : 68, wide ? 49 : 47, true);
  let top = wide ? (brand ? 61 : 37) : (brand ? 133 : 104);
  if (headline) {
    const w = headline.width + 38, h = headline.height + 22;
    if (style.headline === 'block')
      marks += '<rect x="' + x + '" y="' + top + '" width="' + w + '" height="' + h + '" rx="8" fill="' + accent + '"/>';
    if (style.headline === 'ribbon')
      marks += '<path d="M' + x + ' ' + top + 'h' + w + 'l-13 ' + h + 'h-' + (w - 13) + 'Z" fill="' + accent + '"/>';
    layers.push(at(headline, x + (filled ? 16 : 0), top + (filled ? 11 : 0)));
    top += filled ? h : headline.height;
    if (style.headline === 'underline') {
      const length = style.id === 'studio-white' ? 54 : Math.min(headline.width, 124);
      marks += '<rect x="' + x + '" y="' + (top + 9) + '" width="' + length + '" height="4" fill="' + accent + '"/>';
      top += 13;
    }
    top += wide ? 9 : 22;
  }
  // With no claims the headline is the category itself ("OUTDOOR CAMERA"); a name made of the same words
  // ("Outdoor Security Camera") adds nothing. One-word claims such as "4G" still keep their name.
  const words = (value: string) => value.toUpperCase().split(/\s+/).filter(Boolean);
  const repeats = words(copy.headline).length > 1 && words(copy.headline).every(w => words(copy.name).includes(w));
  const name = repeats ? undefined : await fit(copy.name, style.fonts.body, ink, available, wide ? 44 : 106,
    wide ? 45 : 47, wide ? 28 : 30, true);
  if (name) {
    layers.push(at(name, x, top));
    top += name.height;
  }
  top += wide ? 11 : 31;
  let pointX = x;
  for (const value of style.points === 'none' ? [] : copy.points.slice(0, 3)) {
    const chips = style.points === 'chips', pad = chips ? 14 : 0;
    const point = await fit(value, style.fonts.body, chips ? accentInk : muted,
      x + available - pointX - pad * 2 - (chips ? 0 : 16), 28, 28, 18);
    if (!point || top + point.height + 12 > (wide ? 249 : 734)) continue;
    const width = point.width + pad * 2;
    if (chips)
      marks += '<rect x="' + pointX + '" y="' + top + '" width="' + width + '" height="' + (point.height + 12) +
        '" rx="7" fill="' + accent + '"/>';
    else
      marks += '<circle cx="' + (pointX + 4) + '" cy="' + (top + 6 + Math.round(point.height / 2)) +
        '" r="3" fill="' + accent + '"/>';
    layers.push(at(point, pointX + (chips ? pad : 15), top + 6));
    if (wide) pointX += width + (chips ? 11 : 34);
    else top += point.height + 20;
  }
  const base = styleBackground(style, wide);
  if (background) {
    // Preserve the validated palette behind every text layer, including with AI plates.
    const region = wide ? { left: 0, top: 253, width: 800, height: 547 } : { left: 345, top: 0, width: 455, height: 800 };
    const plate = await sharp(background, { limitInputPixels: 60e6 }).rotate().resize(800, 800)
      .extract(region).png().toBuffer();
    layers.unshift({ input: plate, left: region.left, top: region.top });
  }
  layers.push({ input: product.image, left: product.region.left, top: product.region.top });
  layers.splice(background ? 1 : 0, 0, { input: svg(marks) });
  const image = sharp(base).composite(layers);
  for (const quality of [91, 82, 70]) {
    const bytes = await image.clone().jpeg({ quality, chromaSubsampling: '4:4:4' }).toBuffer();
    if (bytes.length < 2_000_000) return { bytes, shape: wide ? 'horizontal' as const : 'vertical' as const };
  }
  return fail('主图超过 2 MB');
}

type Subject = Awaited<ReturnType<typeof subjectPixels>>;
export const heroShape = (subject: Subject) => subject.crop.width >= subject.crop.height
  ? 'horizontal' as const : 'vertical' as const;
type Box = { left: number; top: number; width: number; height: number };
const rect = (x: number, y: number, w: number, h: number, fill: string, r = 0) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;

const iconPaths: [RegExp, string][] = [
  [/^camera$/i, 'M3 7h5l2-3h4l2 3h5v13H3Zm9 2a4 4 0 1 0 0 8a4 4 0 0 0 0-8Z'],
  [/^home$/i, 'm2 11 10-8 10 8m-3-2v12H5V9m4 12v-7h6v7'],
  [/night/i, 'M19 14A8 8 0 0 1 10 5a8 8 0 1 0 9 9Z'],
  [/audio/i, 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM6 11a6 6 0 0 0 12 0M12 17v4m-3 0h6'],
  [/motion/i, 'M2 8V3h5m10 0h5v5m0 8v5h-5m-10 0H2v-5m3-4h4l2-4 2 8 2-4h4'],
  [/wifi/i, 'M2 8q10-8 20 0M5 12q7-6 14 0m-11 4q4-3 8 0m-4 4h.1'],
  [/4g/i, 'M4 20v-4m5 4v-8m5 8V8m5 12V4'],
  [/pan|ptz/i, 'M20 9A8 8 0 1 0 19 17m1-13v5h-5'],
  [/sd card/i, 'M5 3h9l5 5v13H5ZM8 6v4m3-4v4m3-3v3'],
  [/solar/i, 'M4 5h16l2 11H2Zm2 5h12M9 5l-1 11m7-11 1 11m-4 0v4m-5 0h10'],
  [/loop/i, 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3'],
  [/parking/i, 'M8 20V4h6a4 4 0 1 1 0 8H8'],
  [/lens|channel/i, 'M3 5h18v14H3Zm9 3a4 4 0 1 0 0 8a4 4 0 0 0 0-8Z'],
  [/bulb/i, 'M9 18v-3a6 6 0 1 1 6 0v3Zm1 3h4'],
  [/battery/i, 'M2 7h17v10H2Zm20 3v4M5 10h7v4H5'],
  [/phone/i, 'M7 2h10v20H7Zm4 17h2'],
];
const icon = (value: string, x: number, y: number, color: string) =>
  `<g transform="translate(${x} ${y}) scale(1.25)" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${iconPaths.find(([pattern]) => pattern.test(value))?.[1] ?? 'm4 12 5 5L20 6'}"/></g>`;

const logoDefaults: Record<HeroLayout, NonNullable<HeroLogo['treatment']>> = {
  list: 'outline', banner: 'band', grid: 'tab', scene: 'corner',
};
const strategyIcons = { parameter: 'camera', structure: 'lens', pain: 'bulb', scene: 'home', auto: 'camera' };

function mixColor(first: string, last: string, amount: number) {
  return '#' + [1, 3, 5].map(i => Math.round(
    parseInt(first.slice(i, i + 2), 16) * (1 - amount) + parseInt(last.slice(i, i + 2), 16) * amount,
  ).toString(16).padStart(2, '0')).join('');
}
function readableAccent(accent: string, fill: string, ink: string) {
  for (const ratio of [0, .2, .4, .6, .8]) {
    const tint = mixColor(accent, ink, ratio);
    if (contrast(tint, fill) >= 4.5) return tint;
  }
  return ink;
}
export function heroBackground(theme: HeroStyle, mode: BackgroundMode, subject?: Pick<Subject, 'light'>) {
  // In auto mode, follow the selected theme's own tone (light themes like v3 stay bright;
  // dark themes like navy-tech stay dark with a spotlight halo for dark objects).
  // Explicit 'dark' or 'light' overrides the theme tone.
  const dark = mode === 'dark' || (mode === 'auto' && contrast(theme.palette.ink, '#000000') > 5);
  const base = dark ? '#091a35' : '#fbfdff', edge = dark ? '#125686' : '#d9edfc';
  return {
    dark, halo: dark && subject?.light === false,
    start: mixColor(base, theme.palette.accent, .04),
    end: mixColor(edge, theme.palette.accent, .10),
  };
}

type RenderAppearance = {
  background?: BackgroundMode;
  logo?: HeroLogo;
  logoImage?: Buffer;
  strategy?: HeroStrategy;
};

export async function renderHero(subject: Subject | undefined, theme: HeroStyle, layout: HeroLayout, copy: HeroCopy,
  shopName = '', background?: Buffer, appearance: RenderAppearance = {}) {
  const wide = subject ? heroShape(subject) === 'horizontal' : layout === 'banner' || layout === 'scene';
  const stage = heroBackground(theme, appearance.background ?? 'auto', subject);
  const { dark, halo, start, end } = stage;
  const { accent, accentInk } = theme.palette;
  const navy = mixColor('#081b35', accent, .07);
  const ink = dark ? '#ffffff' : '#0b2546';
  const chipFill = dark ? '#124c7d' : '#e8f4ff';
  const line = dark ? '#5ed2ff' : '#216b9b';
  const layers: OverlayOptions[] = [], text: OverlayOptions[] = [];
  const x = 32, full = 736, side = 316;
  const centered = layout === 'banner' || layout === 'scene';
  const panel = (tx: number, ty: number, w: number, h: number, fill: string, stroke: string, rounding = 12, dashed = false) =>
    `<rect x="${tx}" y="${ty}" width="${w}" height="${h}" rx="${rounding}" fill="${fill}" stroke="${stroke}" stroke-width="2"${dashed ? ' stroke-dasharray="10 8"' : ''}/>`;
  const box: Box = layout === 'scene' ? { left: 100, top: 86, width: 600, height: 474 }
    : layout === 'banner' ? { left: 100, top: 244, width: 600, height: 417 }
    : wide ? { left: 124, top: 304, width: 638, height: 396 }
    : { left: 366, top: layout === 'grid' ? 153 : 128, width: 402, height: layout === 'grid' ? 550 : 570 };

  async function label(value: string, tx: number, ty: number, width: number, height: number,
    size: number, color: string, display = false, center = false) {
    const layer = await fit(value, display ? theme.fonts.display : theme.fonts.body, color, width, height, size, 18, true);
    if (layer) text.push(at(layer, tx + (center ? Math.round((width - layer.width) / 2) : 0),
      ty + Math.round((height - layer.height) / 2)));
    return layer;
  }

  if (subject && background) {
    const bounds = layout === 'scene' ? { left: 0, top: 0, width: 800, height: 800 } : box;
    const plate = await sharp(background, { limitInputPixels: 60e6 }).rotate().resize(800, 800, { fit: 'cover' })
      .extract(bounds).png().toBuffer();
    layers.push({ input: plate, left: bounds.left, top: bounds.top });
  }
  let marks = layout === 'scene' && background ? `<rect width="800" height="800" fill="${start}" opacity=".48"/>` : '';
  if (halo) {
    marks += `<defs><radialGradient id="halo"><stop stop-color="#b5e3ff" stop-opacity=".88"/><stop offset=".62" stop-color="#82c8f8" stop-opacity=".62"/><stop offset="1" stop-color="#82c8f8" stop-opacity="0"/></radialGradient></defs>`;
    marks += `<ellipse cx="${box.left + box.width / 2}" cy="${box.top + box.height / 2}"
      rx="${box.width / 2}" ry="${box.height / 2}" fill="url(#halo)"/>`;
  }
  let productLayer: OverlayOptions | undefined;
  if (subject) {
    const product = await sharp(subject.data, { raw: subject.raw }).extract(subject.crop)
      .resize(box.width, box.height, { fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
    const left = Math.round(box.left + (box.width - product.info.width) / 2);
    const top = Math.round(box.top + (box.height - product.info.height) / 2);
    marks += `<defs><radialGradient id="shadow"><stop stop-opacity=".35"/><stop offset="1" stop-opacity="0"/></radialGradient></defs>
      <ellipse cx="${left + product.info.width / 2}" cy="${top + product.info.height + 6}" rx="${product.info.width * .48}" ry="19" fill="url(#shadow)"/>`;
    productLayer = { input: product.data, left, top };
  } else {
    const { left, top, width, height } = box;
    const cx = left + width / 2, cy = top + height * .44;
    const radius = Math.min(width * .27, height * .30);
    marks += panel(left, top, width, height, dark ? '#214e76' : '#d7ebfc', line, 24, true);
    marks += `<g><circle cx="${cx}" cy="${cy}" r="${radius}" fill="${navy}" stroke="${line}" stroke-width="8"/>
      <circle cx="${cx}" cy="${cy}" r="${radius * .62}" fill="#2470a5"/>
      <circle cx="${cx}" cy="${cy}" r="${radius * .35}" fill="#081b31"/>
      <circle cx="${cx - radius * .15}" cy="${cy - radius * .15}" r="${radius * .12}" fill="#b1edff"/></g>`;
    await label('PRODUCT HERO', left + 20, top + Math.round(height * .77), width - 40, 46, 29, ink, false, true);
  }

  if (appearance.logoImage || validBrand(shopName)) {
    const treatment = appearance.logo?.treatment ?? logoDefaults[layout];
    const fill = treatment === 'band' || treatment === 'tab' || dark ? navy : '#ffffff';
    const logoInk = fill === '#ffffff' ? '#0b2546' : '#ffffff';
    if (treatment === 'band') marks += rect(0, 0, 800, 72, fill);
    if (treatment === 'tab') marks += rect(12, 12, 224, 56, fill, 10);
    if (treatment === 'outline') marks += panel(x, 16, 224, 54, fill, readableAccent(accent, fill, logoInk));
    if (treatment === 'corner') marks += rect(x, 18, 224, 50, fill, 8) + rect(x, 31, 4, 24, accent, 2);
    const tx = treatment === 'tab' ? 24 : x + 12;
    if (appearance.logoImage) {
      const { data, info } = await sharp(appearance.logoImage).resize(194, 38, { fit: 'inside' }).ensureAlpha()
        .raw().toBuffer({ resolveWithObject: true });
      let light = 0, weight = 0;
      for (let i = 0; i < data.length; i += 4) {
        light += (data[i] * .213 + data[i + 1] * .715 + data[i + 2] * .072) * data[i + 3];
        weight += data[i + 3];
      }
      const shade = Math.round(light / (weight || 1)).toString(16).padStart(2, '0');
      const fg = '#' + shade.repeat(3);
      const plate = contrast(fg, fill) >= 4.5 ? fill
        : contrast(fg, '#ffffff') >= contrast(fg, '#000000') ? '#ffffff' : '#000000';
      const ty = Math.round(42 - info.height / 2);
      if (plate !== fill) marks += rect(tx - 4, ty - 4, info.width + 8, info.height + 8, plate, 6);
      const input = await sharp(data, { raw: info }).png().toBuffer();
      text.push({ input, left: tx, top: ty });
    } else {
      const highlight = readableAccent(accent, fill, logoInk);
      const [before, part, after] = splitWordmark(shopName, appearance.logo?.highlight);
      const markup = `<span foreground="${logoInk}">${escape(before)}<span foreground="${highlight}">${escape(part)}</span>${escape(after)}</span>`;
      const mark = await fit(shopName, 'barlowExtraBold', logoInk, 200, 42, 37, 1, false, markup);
      if (mark) text.push(at(mark, tx, Math.round(42 - mark.height / 2)));
    }
  }

  const coreWidth = centered ? full : wide ? 374 : side;
  const coreY = layout === 'scene' ? 566 : layout === 'banner' || wide ? 91 : 128;
  const numeric = /^\d/.test(copy.headline) && !/^\d+ CHANNEL$/i.test(copy.headline);
  const coreHeight = layout === 'scene' ? 90 : layout === 'banner' ? 105 : numeric ? 158 : 140;
  const coreFill = layout === 'list' || layout === 'scene' ? accent : dark ? navy : '#e7f3fc';
  const coreInk = coreFill === accent ? accentInk : ink;
  const numberInk = numeric ? readableAccent(accent, coreFill, coreInk) : coreInk;
  marks += panel(x, coreY, coreWidth, coreHeight, coreFill, layout === 'grid' || layout === 'banner' ? line : coreFill);
  const matchIcon = /lens|channel/i.test(copy.headline) ? 'lens' : numeric ? 'camera' : /install/i.test(copy.headline) ? 'bulb' : /home/i.test(copy.headline) ? 'home' : undefined;
  const strategy = appearance.strategy;
  const coreIcon = (strategy && strategy !== 'auto' ? strategyIcons[strategy] : matchIcon) ?? 'camera';
  const tight = layout === 'scene' || layout === 'banner';
  const caption = copy.sub || copy.name;
  const category = copy.sub && copy.name ? copy.name : '';
  const copyX = x + (tight ? 64 : 15);
  const sceneCategory = layout === 'scene' && category;
  const labelW = sceneCategory ? 376 : coreWidth - (tight ? 80 : 30);
  const titleH = coreHeight - (caption ? 44 : 16);
  const title = !numeric && !centered && copy.headline.length > 14 ? wrap(copy.headline) : copy.headline;
  const banner = layout === 'banner';
  await label(title, banner ? x + 18 : copyX, coreY + 6, banner ? full - 36 : labelW, titleH,
    numeric ? 128 : 80, numberInk, true, banner);
  const captionY = coreY + coreHeight - 38;
  const captionLayer = await label(caption, banner ? x + 40 : tight ? copyX : x + 56, captionY,
    banner ? full - 52 : tight ? labelW : coreWidth - 68, 31, 28, coreInk, false, banner);
  const iconX = banner ? Math.round(x + (full - (captionLayer?.width ?? 0)) / 2 - 28) : x + (tight ? 18 : 16);
  marks += icon(coreIcon, iconX, tight && !banner ? coreY + 25 : captionY, coreInk);
  if (sceneCategory) {
    marks += rect(x + 462, coreY + 16, 2, coreHeight - 32, coreInk, 1);
    await label(category, x + 481, coreY + 8, 237, coreHeight - 16, 34, coreInk);
  } else if (category) {
    await label(category, x, coreY + coreHeight + 6, coreWidth, 47, 37, ink, false, banner);
  }

  const points = copy.points.slice(0, 3);
  const benefit = points.join(' · ');
  for (const [i, value] of points.entries()) {
    const tile = layout === 'grid' && !wide;
    const width = centered ? 236 : wide ? 332 : tile ? 152 : side;
    const tx = centered ? x + i * 250 : wide ? 436 : tile ? x + i % 2 * 164 : x;
    const ty = centered ? 666 : tile ? 373 + Math.floor(i / 2) * 98 : (wide ? 93 : 374) + i * (wide ? 54 : 76);
    const height = tile ? 86 : centered || wide ? 47 : 57;
    marks += panel(tx, ty, width, height, chipFill, line);
    marks += icon(value, tx + (tile ? (width - 30) / 2 : 10), ty + (tile ? 8 : Math.round((height - 30) / 2)), ink);
    await label(value, tx + (tile ? 6 : 47), ty + (tile ? 41 : 3),
      width - (tile ? 12 : 56), tile ? 39 : height - 6, tile ? 25 : 29, ink, false, tile);
  }
  const footerTitle = subject ? (benefit || copy.name || copy.sub) : 'OPTIONAL SCENE / BENEFIT';
  const footerNote = !subject ? 'Supporting product value' : undefined;
  marks += rect(x, 724, full, 60, navy, 14);
  await label(footerTitle || copy.headline, x + 18, 725, full - 36, footerNote ? 31 : 58, 30, '#ffffff', false, true);
  if (footerNote) await label(footerNote, x + 18, 757, full - 36, 23, 22, '#a9e5ff', false, true);

  const base = svg(`<defs><linearGradient id="main" x2="100%" y2="100%"><stop stop-color="${start}"/><stop offset="1" stop-color="${end}"/></linearGradient></defs><rect width="800" height="800" fill="url(#main)"/>`);
  layers.push({ input: svg(marks) });
  if (productLayer) layers.push(productLayer);
  layers.push(...text);
  const image = sharp(base).composite(layers);
  for (const quality of [91, 82, 70]) {
    const bytes = await image.clone().jpeg({ quality, chromaSubsampling: '4:4:4' }).toBuffer();
    if (bytes.length < 2_000_000) return { bytes, shape: wide ? 'horizontal' as const : 'vertical' as const };
  }
  return fail('主图超过 2 MB');
}
