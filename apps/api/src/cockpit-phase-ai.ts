import { inferBusinessLine } from './cockpit-catalog';
import type { TitleRules } from './cockpit-phase-title';
import { heroTreatments, styles, type HeroStyle } from './cockpit-hero-style';
import type { HeroCopyFacts } from './cockpit-hero-copy';
import sharp, { type OverlayOptions } from 'sharp';
import { createHash } from 'node:crypto';
import { ruleKind } from './cockpit-catalog-photos';
import type { Asset, PhotoReading, Product } from './cockpit-commerce-types';
import { composeCover, placeSubject, styleBackground } from './cockpit-template';
import { preferredCategoryCandidates, type Candidate, type Leaf } from './cockpit-phase-categories';
import { BadRequestException } from '@nestjs/common';
import {
  categoryVisualDna,
  detailScenePool,
  humanizeSpecKey,
  localizedFactHeading,
  localizedModelTitle,
  localizeSpecValue,
  marketProfile,
  sanitizeDesignSystem,
  type DetailDesignSystem,
} from './cockpit-detail-director';

const plans: Record<string, [string, string, string][]> = {
  室内监控: [
    ['怎么装', 'power', 'Easy Install'],
    ['白天黑夜都看得清', 'features', 'Day & Night View'],
    ['多设备一起看', 'network', 'Multi-device View'],
    ['双向对讲', 'features', 'Two-Way Audio'],
  ],
  户外监控: [
    ['两个镜头联动', 'features', 'Dual Lens Tracking'],
    ['防水耐晒', 'features', 'Outdoor Coverage'],
    ['夜里也看得清', 'features', 'Night View'],
    ['怎么装', 'power', 'Installation'],
  ],
  网络摄像头: [
    ['广角画面', 'features', 'Wide Angle View'],
    ['怎么夹在屏幕上', 'power', 'Monitor Mount'],
    ['清晰度对比', 'resolution', 'Resolution Comparison'],
  ],
  行车记录仪: [
    ['前后一起录', 'features', 'Front & Rear Recording'],
    ['怎么装在后视镜上', 'power', 'Mirror Mount'],
    ['画面效果', 'features', 'Video Quality'],
  ],
  智能眼镜: [
    ['怎么拍', 'features', 'Camera Controls'],
    ['手机传照片', 'network', 'Photo Transfer'],
  ],
};
export type OutlineRow = {
  purpose: string;
  key: string;
  scene: string;
  scenePromptEn?: string;
  text: string;
  subtext?: string;
  basis: string;
  missing: string;
  designSystem?: DetailDesignSystem;
  visualIdentity?: string;
};
export type Copy = { heads: string[]; tags: string[] };
export type SourcePhoto = { hash: string; path: string; image: Buffer };
export type ParameterReading = { product: Record<string, string>; tables: Record<string, string>[] };
export type TitleChoice = { kind: string; text: string; unmet?: string[] };
export type PriceMatchInput = {
  family: string;
  variant: string;
  candidates: { ids: string[]; label: string }[];
};
export type OptimizationInput = {
  titlePrefix?: string;
  image?: Buffer;
  name: string;
  title: string;
  metrics: Record<string, number | null>;
  category?: string;
  point?: string;
  params?: Record<string, string>;
  variable?: 'title' | 'hero' | 'conversion';
};
export type OptimizationAdvice = {
  summary: string;
  variable: 'hero' | 'title' | 'conversion';
  reason: string;
  keep: string;
  point: string;
  titles: { text: string; changedWords: string[] }[];
  actions: string[];
};
export type ListingDescriptionInput = {
  title: string;
  shopName?: string;
  businessLine?: string;
  category: string;
  hosts: Product[];
  copy?: Copy;
  region?: string;
};
export interface CommerceAi {
  classifyAsset(asset: Asset, image: Buffer, products: Product[]): Promise<PhotoReading>;
  chooseSource(product: Product, candidates: SourcePhoto[]): Promise<string>;
  chooseCardSubject?(product:Product,card:Buffer,source:Buffer,regions:Buffer[]):Promise<number|null>;
  checkWhite(image: Buffer, source?: Buffer): Promise<void>;
  analyzeOptimization(input: OptimizationInput): Promise<OptimizationAdvice>;
  matchPriceRow(input: PriceMatchInput): Promise<{ ids: string[]; confidence: number }>;
  parameterFile?: import('./cockpit-catalog-parameters').ParameterPlanner;
  parameterTable?(product:Product, table:SourcePhoto):Promise<Record<string,string>>;
  parameters(product: Product, image: Buffer, tables?: SourcePhoto[]): Promise<ParameterReading>;
  whiteBackground(image: Buffer): Promise<Buffer>;
  copy(product: Product, white?: Buffer, region?: string): Promise<Copy>;
  titles(hosts: Product[], point: string, request: string, round: number, rules: TitleRules, feedback?: string[], region?: string): Promise<TitleChoice[]>;
  match(product: Product, leaves: Leaf[]): Promise<Candidate[]>;
  identify(product: Product, asset: Asset, image: Buffer, rows: OutlineRow[], index: number): Promise<string>;
  outline(
    product: Product,
    point: string,
    hosts: Product[],
    requiredThemes?: (string | DetailTheme)[],
    white?: Buffer,
    region?: string,
  ): Promise<OutlineRow[]>;
  describe(
    product: Product,
    purpose: string,
    image: Buffer,
    point: string,
    hosts: Product[],
    region?: string,
  ): Promise<OutlineRow>;
  heroCopy?(facts: HeroCopyFacts): Promise<unknown>;
  describeListing?(input: ListingDescriptionInput): Promise<string>;
  heroStyle?(brief: string, reference?: Buffer): Promise<unknown>;
  backgrounds(layout: Buffer, white: Buffer, style: HeroStyle, currentHero?: Buffer, count?: 1 | 2): Promise<Buffer[]>;
  detail(
    white: Buffer,
    style: HeroStyle,
    row: OutlineRow,
    variant: number,
    options?: { region?: string; category?: string; productName?: string },
  ): Promise<Buffer>;
  review(white: Buffer, generated: Buffer, options?: { region?: string; row?: OutlineRow }): Promise<string>;
}
const aliases: Record<string, string[]> = {
  power: ['供电方式'],
  features: ['主要功能', '功能'],
  network: ['联网方式'],
  resolution: ['分辨率'],
};
export const categoryTerms: Record<string, string> = {
  室内监控: 'Indoor Security Camera',
  户外监控: 'Outdoor Security Camera',
  网络摄像头: 'USB Webcam',
  行车记录仪: 'Dash Cam',
  智能眼镜: 'Smart Glasses',
};
const catalogMatch: Record<string, [number, number][]> = {
  室内监控: [
    [1101, 96],
    [1102, 3],
  ],
  户外监控: [
    [1101, 94],
    [1102, 5],
  ],
  行车记录仪: [
    [1104, 95],
    [1106, 3],
  ],
  智能眼镜: [
    [1105, 91],
    [1106, 6],
  ],
  网络摄像头: [
    [1103, 72],
    [1101, 15],
    [1107, 8],
  ],
};
export const useCases: Record<string, string[]> = {
  室内监控: ['Home Monitoring', 'Baby Room', 'Pet Monitoring', 'Entryway Check'],
  户外监控: ['Garden Security', 'Entryway Monitoring', 'Yard Security', 'Garage Monitoring'],
  网络摄像头: ['Online Meetings', 'Video Calls', 'Remote Classes', 'Livestream Desk'],
  行车记录仪: ['Daily Commutes', 'Road Trips', 'City Driving', 'Highway Driving'],
  智能眼镜: ['Outdoor Walks', 'Hands-Free Recording', 'Daily Wear', 'Weekend Cycling'],
};
const detailScenes: Record<string, string> = {
  主卖点: '白底商品特写，主卖点文字放在留白处',
  怎么装: '把实际供电方式和安装位置并排展示',
  白天黑夜都看得清: '同一室内场景按白天和夜间分栏',
  多设备一起看: '不同终端并排展示同一监控画面',
  双向对讲: '手机与监控端并列，标出语音传输方向',
  规格怎么选: '把在售型号并排，逐一标出型号名称',
  包装里有什么: '盒内物件平铺，每件旁边标出清单名称',
  广角画面: '会议桌横向构图，展示画面覆盖范围',
  怎么夹在屏幕上: '特写展示摄像头夹具与显示屏的位置关系',
  清晰度对比: '同一场景按商品提供的分辨率并排展示',
  两个镜头联动: '两路画面并排，展示全景与跟踪区域',
  防水耐晒: '户外安装位置与外壳细节并排展示',
  夜里也看得清: '院门夜景搭配摄像头画面',
  前后一起录: '同一时刻的车辆前后画面并列展示',
  怎么装在后视镜上: '在车内特写后视镜与安装位置',
  画面效果: '同一路段两个时段的录制画面并列展示',
  怎么拍: '佩戴实物与拍摄按钮位置特写',
  手机传照片: '眼镜与手机并排展示连接步骤',
};
const unicodeLimit = (value: string, n: number) => Array.from(value).slice(0, n).join('').trim();
export type DetailTheme = {name: string; count: number};
export const defaultDetailThemes: DetailTheme[] = [
  {name:'核心卖点',count:2}, {name:'使用场景',count:2}, {name:'参数对比',count:1},
  {name:'尺寸',count:1}, {name:'包装清单',count:1},
];
export const detailThemesOf = (themes: (string | DetailTheme)[]) =>
  themes.map(theme => typeof theme === 'string' ? {name:theme, count:1} : theme);
const themePurpose = (name:string, index:number) => index === 0 ? name : name + '（' + (index + 1) + '）';
export const requiredDetailPurpose = (purpose:string, themes = defaultDetailThemes as (string | DetailTheme)[]) =>
  detailThemesOf(themes).some(({name,count}) => Array.from({length:count}, (_,i)=>themePurpose(name,i)).includes(purpose));

export function detailPlan(
  category: string,
  point: string,
  requiredThemes: (string | DetailTheme)[] = defaultDetailThemes,
  region?: string,
  productName?: string,
) {
  const plan: [string, string, string][] = [
    ['主卖点', 'head', point],
    ...(plans[category] || []),
    ['规格怎么选', 'spec', localizedFactHeading('spec', region)],
  ];
  if (['室内监控', '户外监控', '行车记录仪'].includes(category))
    plan.push(['包装里有什么', 'box', localizedFactHeading('box', region)]);
  const scenes = detailScenePool(category, productName);
  const themes = detailThemesOf(requiredThemes);
  const names = new Set(themes.map(theme => theme.name));
  const aliases: Record<string,string> = {安装方式:'怎么装',夜视效果:'白天黑夜都看得清',手机远程查看:'多设备一起看'};
  const required = themes.flatMap(({name,count}) => Array.from({length:count}, (_,i):[string,string,string] => {
    const purpose = themePurpose(name,i);
    if (name === '使用场景') return [purpose, 'scene', scenes[i] || scenes[i % scenes.length]];
    if (name === '核心卖点') return [purpose, 'selling-point', ''];
    if (name === '参数对比') return [purpose, 'comparison', localizedFactHeading('comparison', region)];
    if (name === '尺寸') return [purpose, 'dimensions', localizedFactHeading('dimensions', region)];
    if (name === '包装清单') return [purpose, 'box', localizedFactHeading('box', region)];
    const suggested = plan.find(row => row[0] === (aliases[name] ?? name));
    return suggested ? [purpose, suggested[1], suggested[2]] : [purpose, 'required', name];
  }));
  return [...required, ...plan.filter(([purpose,key])=>!names.has(purpose) &&
    !(key==='head' && (names.has('卖点') || names.has('核心卖点'))) &&
    !(key==='box' && names.has('包装清单')))].slice(0,8);
}

function detailFactModels(key: string, product: Product, hosts: Product[]) {
  return (hosts.length ? hosts : [product]).map(model => {
    const params = model.paramStatus && model.paramStatus!=='confirmed' ? {} : model.params;
    const inputs = {...params, ...(model.dimensions ? {尺寸:model.dimensions} : {})};
    const facts = Object.entries(inputs).filter(([name,value]) => value.trim() &&
      (key !== 'dimensions' || /尺寸|长宽高|dimension|\bsize\b/i.test(name)));
    return {name:model.optionName || model.name, facts};
  });
}
export function confirmedDetailFacts(key: string, product: Product, hosts: Product[]) {
  const models = detailFactModels(key,product,hosts);
  if (key==='dimensions' && models.some(model=>!model.facts.length)) return [];
  return models.filter(model=>model.facts.length)
    .map(model=>model.name+' · '+model.facts.map(([name,value])=>name+' '+value).join(' / '));
}

const escapeXml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function pangoText(
  value: string,
  opts: { color: string; font: string; width: number; align?: 'left' | 'centre' | 'right' },
) {
  const safe = escapeXml(value.trim() || ' ');
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${opts.color}">${safe}</span>`,
      font: opts.font,
      width: Math.max(40, Math.floor(opts.width)),
      align: opts.align ?? 'left',
      wrap: 'word-char',
      rgba: true,
      dpi: 72,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

export async function renderDetailFacts(
  white: Buffer,
  row: OutlineRow,
  product: Product,
  hosts: Product[],
  variant: number,
  region?: string,
) {
  const models = detailFactModels(row.key, product, hosts).filter((model) => model.facts.length);
  if (!models.length) throw new BadRequestException('请先补齐这张图的依据');

  const market = marketProfile(region);
  const dna = categoryVisualDna(product.category, product.name);
  const ds = row.designSystem ? sanitizeDesignSystem(row.designSystem, dna) : dna;
  const bgTop = variant % 2 ? ds.bgGradient : ds.bg;
  const bgBottom = variant % 2 ? ds.bg : ds.bgGradient;
  const headingFont = dna.archetype === 'jewelry_watch' ? 'Serif Bold 38' : 'Sans Bold 36';
  const width = 1000;
  const padX = 56;
  const headingText =
    row.text?.trim() && (market.allowHan || !/[\u4e00-\u9fff]/.test(row.text))
      ? row.text.trim()
      : localizedFactHeading(row.key === 'dimensions' ? 'dimensions' : 'comparison', region);

  const layers: OverlayOptions[] = [];
  const shapes: string[] = [];

  const eyebrow = await pangoText(market.headings.eyebrow, {
    color: ds.accent,
    font: 'Sans Bold 13',
    width: width - padX * 2,
  });
  const title = await pangoText(headingText, {
    color: ds.text,
    font: headingFont,
    width: width - padX * 2,
  });

  const eyebrowTop = 44;
  const titleTop = eyebrowTop + eyebrow.height + 8;
  const ruleTop = titleTop + title.height + 14;
  shapes.push(`<rect x="${padX}" y="${ruleTop}" width="54" height="3" rx="1.5" fill="${ds.accent}"/>`);
  layers.push({ input: eyebrow.input, left: padX, top: eyebrowTop });
  layers.push({ input: title.input, left: padX, top: titleTop });

  if (models.length === 1) {
    const model = models[0];
    const cleanModelName = localizedModelTitle(model.name, product.category, region, 0, 1);
    const showModelBadge =
      cleanModelName &&
      cleanModelName !== market.headings.standardModel &&
      cleanModelName !== dna.englishCategory;
    if (showModelBadge) {
      const badge = await pangoText(cleanModelName, {
        color: ds.subtext,
        font: 'Sans Bold 18',
        width: 360,
        align: 'right',
      });
      layers.push({ input: badge.input, left: width - padX - badge.width, top: titleTop + Math.max(0, title.height - badge.height) });
    }

    // Product showcase card (clean framed white-bg product photo)
    const photoCardTop = ruleTop + 24;
    const photoCardH = row.key === 'dimensions' ? 390 : 330;
    const cardW = width - padX * 2;
    shapes.push(
      `<rect x="${padX}" y="${photoCardTop}" width="${cardW}" height="${photoCardH}" rx="20" fill="${ds.cardBg}" stroke="${ds.hairline}" stroke-width="1.5"/>`,
    );
    const photoPad = 24;
    const photoBuf = await sharp(white, { limitInputPixels: 40e6 })
      .rotate()
      .flatten({ background: ds.cardBg })
      .resize(cardW - photoPad * 2, photoCardH - photoPad * 2, { fit: 'contain', background: ds.cardBg })
      .png()
      .toBuffer();
    layers.push({ input: photoBuf, left: padX + photoPad, top: photoCardTop + photoPad });

    // Spec table card
    const tableTop = photoCardTop + photoCardH + 24;
    const innerPadX = 32;
    const innerPadY = 20;
    const keyColW = 240;
    const valColX = padX + innerPadX + keyColW + 24;
    const valColW = cardW - innerPadX * 2 - keyColW - 24;
    const factRows = model.facts
      .map(([k, v]) => [humanizeSpecKey(k, region), localizeSpecValue(v, region)] as const)
      .filter(([, v]) => Boolean(v))
      .slice(0, 8);

    const renderedRows: {
      keyLayer: Awaited<ReturnType<typeof pangoText>>;
      valLayer: Awaited<ReturnType<typeof pangoText>>;
      rowH: number;
    }[] = [];
    for (const [label, val] of factRows) {
      const keyLayer = await pangoText(label, { color: ds.subtext, font: 'Sans Bold 17', width: keyColW });
      const valLayer = await pangoText(val, { color: ds.text, font: 'Sans 18', width: valColW });
      const rowH = Math.max(keyLayer.height, valLayer.height) + 24;
      renderedRows.push({ keyLayer, valLayer, rowH });
    }
    const contentH = renderedRows.reduce((acc, r) => acc + r.rowH, 0);
    const tableH = Math.max(120, contentH + innerPadY * 2);
    const height = Math.max(1000, tableTop + tableH + 44);
    // Stretch spec card subtly to bottom margin if we fit in 1000px square
    const finalTableH = height - tableTop - 44;
    shapes.push(
      `<rect x="${padX}" y="${tableTop}" width="${cardW}" height="${finalTableH}" rx="20" fill="${ds.cardBg}" stroke="${ds.hairline}" stroke-width="1.5"/>`,
    );

    const extraSlack = Math.max(0, finalTableH - tableH);
    const rowStepExtra = renderedRows.length > 0 ? Math.floor(extraSlack / renderedRows.length) : 0;
    let cursorY = tableTop + innerPadY + Math.floor((extraSlack - rowStepExtra * renderedRows.length) / 2);
    for (const [idx, item] of renderedRows.entries()) {
      const slotH = item.rowH + rowStepExtra;
      if (idx > 0) {
        shapes.push(
          `<line x1="${padX + innerPadX}" y1="${cursorY}" x2="${padX + cardW - innerPadX}" y2="${cursorY}" stroke="${ds.hairline}" stroke-width="1"/>`,
        );
      }
      layers.push({
        input: item.keyLayer.input,
        left: padX + innerPadX,
        top: cursorY + Math.floor((slotH - item.keyLayer.height) / 2),
      });
      layers.push({
        input: item.valLayer.input,
        left: valColX,
        top: cursorY + Math.floor((slotH - item.valLayer.height) / 2),
      });
      cursorY += slotH;
    }

    const backdrop = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
        `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${bgTop}"/><stop offset="100%" stop-color="${bgBottom}"/></linearGradient></defs>` +
        `<rect width="${width}" height="${height}" fill="url(#bg)"/>` +
        shapes.join('') +
        `</svg>`,
    );
    return sharp(backdrop).composite(layers).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
  }

  // Multi-model comparison / dimensions layout
  const gap = 20;
  const columns = Math.min(3, models.length);
  const colW = Math.floor((width - padX * 2 - gap * (columns - 1)) / columns);
  const gridTop = ruleTop + 28;
  const rowCount = Math.ceil(models.length / columns);
  let currentY = gridTop;

  for (let r = 0; r < rowCount; r++) {
    const slice = models.slice(r * columns, (r + 1) * columns);
    const prepared = await Promise.all(
      slice.map(async (model, offset) => {
        const index = r * columns + offset;
        const header = await pangoText(localizedModelTitle(model.name, product.category, region, index, models.length), {
          color: ds.text,
          font: 'Sans Bold 20',
          width: colW - 40,
        });
        const pairs = await Promise.all(
          model.facts
            .map(([k, v]) => [humanizeSpecKey(k, region), localizeSpecValue(v, region)] as const)
            .filter(([, v]) => Boolean(v))
            .slice(0, 7)
            .map(async ([k, v]) => {
              const kLayer = await pangoText(k, { color: ds.subtext, font: 'Sans Bold 13', width: colW - 40 });
              const vLayer = await pangoText(v, { color: ds.text, font: 'Sans 16', width: colW - 40 });
              return { kLayer, vLayer, h: kLayer.height + vLayer.height + 16 };
            }),
        );
        const totalH = 26 + header.height + 18 + pairs.reduce((s, p) => s + p.h, 0) + 18;
        return { header, pairs, totalH };
      }),
    );

    const cardH = Math.max(240, ...prepared.map((p) => p.totalH));
    for (const [offset, card] of prepared.entries()) {
      const left = padX + offset * (colW + gap);
      shapes.push(
        `<rect x="${left}" y="${currentY}" width="${colW}" height="${cardH}" rx="18" fill="${ds.cardBg}" stroke="${ds.hairline}" stroke-width="1.5"/>`,
        `<rect x="${left}" y="${currentY}" width="${colW}" height="6" rx="3" fill="${ds.accent}"/>`,
      );
      let y = currentY + 24;
      layers.push({ input: card.header.input, left: left + 20, top: y });
      y += card.header.height + 14;
      for (const [pIdx, pair] of card.pairs.entries()) {
        if (pIdx > 0) {
          shapes.push(
            `<line x1="${left + 20}" y1="${y}" x2="${left + colW - 20}" y2="${y}" stroke="${ds.hairline}" stroke-width="1"/>`,
          );
        }
        y += 8;
        layers.push({ input: pair.kLayer.input, left: left + 20, top: y });
        y += pair.kLayer.height + 3;
        layers.push({ input: pair.vLayer.input, left: left + 20, top: y });
        y += pair.vLayer.height + 5;
      }
    }
    currentY += cardH + gap;
  }

  const height = Math.max(700, currentY + 36);
  const backdrop = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${bgTop}"/><stop offset="100%" stop-color="${bgBottom}"/></linearGradient></defs>` +
      `<rect width="${width}" height="${height}" fill="url(#bg)"/>` +
      shapes.join('') +
      `</svg>`,
  );
  return sharp(backdrop).composite(layers).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
}
// Offline fixtures may contain a separate header/logo above the subject on a white field.
// The planner inspects the actual glyphs and their position in production.
async function detachedCaption(image: Buffer) {
  const size = 48;
  const pixels = await sharp(image, { limitInputPixels: 40e6 }).rotate().flatten({background: 'white'})
    .resize(size, size, {fit: 'fill'}).greyscale().raw().toBuffer();
  const occupied = Array.from({ length: size }, (_, y) =>
    pixels.subarray(y * size, (y + 1) * size).some(value => value < 185));
  const top = occupied.indexOf(true);
  if (top < 0 || top > size / 4) return false;
  const gap = occupied.indexOf(false, top);
  if (gap < 0 || gap > size / 3) return false;
  const body = occupied.indexOf(true, gap);
  return body >= gap + 3 && occupied.slice(body).filter(Boolean).length > gap - top;
}
export const simulationAi: CommerceAi = {
  async classifyAsset(asset, image, products) {
    const product = products[0];
    if (!product) throw new BadRequestException('请选择对应商品');
    const shape = (await sharp(image).metadata()).autoOrient;
    const file = asset.path.split('/').pop() ?? '';
    const kind = ruleKind(product, asset);
    const specs = file.match(/wi[ -]?fi|\b4g\b|(?:16|32|64|128|256)gb?|\d+mp|1080p?|[24]k/gi) ?? [];
    return { kind: kind === 'single' && shape.height > shape.width * 2 ? 'selling' : kind,
      specs, hasOverlay: await detachedCaption(image), confidence: 94 };
  },
  async chooseSource(_product, candidates) {
    let fallback: string | undefined;
    for (const candidate of candidates) {
      const shape = (await sharp(candidate.image).metadata()).autoOrient;
      if (shape.height >= shape.width * 3 || /人像|人物|场景|拼图|详情长图|对比图/i.test(candidate.path)) continue;
      fallback ??= candidate.hash;
      if (!await detachedCaption(candidate.image)) return candidate.hash;
    }
    if (fallback) return fallback;
    throw new BadRequestException('源图不是产品单品图，请更换原图');
  },
  async checkWhite(image, source) {
    for (const bytes of source ? [source, image] : [image]) {
      const shape = (await sharp(bytes).metadata()).autoOrient;
      if (shape.height >= shape.width * 3) throw new BadRequestException('源图不是产品单品图，请更换原图');
    }
    if (await detachedCaption(image)) throw new BadRequestException('白底图上仍有独立文字、标志或水印');
  },
  async matchPriceRow(input) {
    const exact = input.candidates.filter(
      (c) => c.label === input.variant || c.label === input.family + ' ' + input.variant,
    );
    return exact.length === 1 ? { ids: exact[0].ids, confidence: 1 } : { ids: [], confidence: 0 };
  },
  async analyzeOptimization(input) {
    const variable = input.variable || 'hero',
      point = input.point || input.name;
    const titles = ['Home Use', 'Daily Use', 'Product Guide'].map((term) => ({
      text: unicodeLimit(point + ' ' + (input.category || input.name) + ' ' + term, 100),
      changedWords: [term],
    }));
    return {
      variable,
      summary:
        variable === 'conversion'
          ? '已有点击，先核对购买条件'
          : variable === 'title'
            ? '曝光不足，优先调整搜索词'
            : '点击率偏低，先换主图文案',
      reason:
        variable === 'conversion'
          ? '核对已有点击和成交'
          : variable === 'hero'
            ? '主图影响点击选择'
            : '标题前段帮助搜索匹配',
      keep: variable === 'hero' ? '保留现有标题和价格' : '保留现有主图和价格',
      point,
      titles: variable === 'title' ? titles : [],
      actions:
        variable === 'conversion'
          ? ['检查最低规格到手价', '核对商品券', '检查详情图缺项', '核对入门规格']
          : [],
    };
  },
  async parameters(product, image, tables = []) {
    const meta = await sharp(image, { limitInputPixels: 60e6 }).metadata();
    const result: Record<string, string> = {
      素材尺寸: meta.width + ' × ' + meta.height,
    };
    const resolution = product.name.match(/\b(1080P|2K|4K|\dMP)\b/i)?.[0];
    if (resolution && !result.resolution) result.resolution = resolution.toUpperCase();
    return { product: result, tables: tables.map(({ path }) => {
      // Offline fixtures encode a visible specification in the sample filename.
      const value = path.split('/').pop()?.match(/1080P|[24]K|\d+MP/i)?.[0];
      const values: Record<string,string> = {};
      if (value) values.resolution = value.toUpperCase();
      return values;
    }) };
  },
  async whiteBackground(image) {
    const output = await sharp(image, { limitInputPixels: 60e6 })
      .rotate()
      .flatten({ background: 'white' })
      .resize(1000, 1000, { fit: 'inside', withoutEnlargement: true })
      .jpeg()
      .toBuffer();
    await this.checkWhite(output, image);
    return output;
  },
  async copy(product) {
    const param = product.params;
    const terms = [param.resolution, param.power, param.network].filter(
      (v) => v && /^[A-Za-z0-9 /.-]+$/.test(v),
    );
    const name = categoryTerms[product.category] || 'Product Overview';
    return {
      heads: [...new Set([...terms, name, 'Package Options', 'Model Selection'])]
        .filter(Boolean)
        .slice(0, 3)
        .map((v) => unicodeLimit(v, 48)),
      tags: [...new Set([...terms, ...(param.features || '').split(/[,，、]/)])]
        .map((v) => v.trim())
        .filter(Boolean)
        .slice(0, 12),
    };
  },
  async titles(hosts, point, request, round, rules) {
    const product = hosts[0];
    const name = categoryTerms[product.category] || categoryVisualDna(product.category, product.name).englishCategory;
    const scenes = useCases[product.category] || ['Home Use', 'Office Use', 'Daily Use'];
    const start = rules.prefix || rules.requestedStart || request.match(/^([a-z0-9-]+)\s*(?:放前面|优先|first)$/i)?.[1] || '';
    const variants = rules.variants.join('/');
    const required = rules.mustInclude.filter(w => w.toLowerCase() !== variants.toLowerCase());
    return ['搜索词优先', '卖点优先', '场景优先'].map((kind, index) => {
      const scene = scenes[(round + index) % scenes.length];
      const lead = index === 0 ? name : index === 2 ? scene : '';
      const feature = product.params.features || product.params.resolution || '';
      const parts = [start, lead, feature, variants, ...required, name, scene];
      return {kind, text: unicodeLimit([...new Set(parts.filter(Boolean))].join(' '), 100)};
    });
  },
  async match(product, leaves) {
    const preferred = preferredCategoryCandidates(product, leaves);
    if (preferred.length) return preferred;
    const storage = inferBusinessLine(product) === '收纳家居';
    const storageLeaf = storage && leaves.find(leaf => leaf.path === (/桌/.test(product.category)
      ? 'Home & Living > Furniture > Desks' : 'Home & Living > Home Organizers > Storage Racks'));
    if (storageLeaf) return [{ ...storageLeaf, confidence: 95 }];
    return (
      catalogMatch[product.category] || leaves.filter((l) => l.id !== 1001).map((l) => [l.id, 0])
    ).flatMap(([id, confidence]) => {
      const leaf = leaves.find((l) => l.id === id);
      return leaf ? [{ ...leaf, confidence }] : [];
    });
  },
  async identify(_product, asset, image, rows, index) {
    await sharp(image, { limitInputPixels: 60e6 }).metadata();
    return (
      rows.find(
        (r) => asset.path.includes(r.purpose) || asset.path.toLowerCase().includes(r.text.toLowerCase()),
      )?.purpose ||
      rows[index % Math.max(1, rows.length)]?.purpose ||
      '商品细节'
    );
  },
  async outline(product, point, hosts, requiredThemes, _white, region) {
    const plan = detailPlan(product.category, point, requiredThemes, region, product.name);
    const dna = categoryVisualDna(product.category, product.name);
    return plan.map(([purpose, key, text], index) => {
      let basis = [key, ...(aliases[key] || [])].map((k) => product.params[k]).find(Boolean) || '';
      if (key === 'required') {
        const feature = product.params.features || product.params.resolution || product.params['分辨率'] ||
          Object.values(product.params).find(Boolean) || '';
        basis = purpose === '卖点' || purpose === '使用场景' ? feature : product.params[purpose] || '';
        if (purpose === '卖点') text = feature;
        if (purpose === '使用场景') text = detailScenePool(product.category, product.name)[0] || '';
      }
      if (key === 'scene') basis = Object.values(product.params).find(Boolean) || '';
      if (key === 'selling-point') text = basis = [...new Set(Object.values(product.params).filter(Boolean))][plan.slice(0,index).filter(r => r[1] === key).length] || '';
      if (key === 'comparison' || key === 'dimensions') basis = confirmedDetailFacts(key,product,hosts).join(' | ');
      if (key === 'head') text = basis = Object.values(product.params).find(Boolean) || '';
      if (key === 'spec') basis = hosts.map((p) => p.name).join(' / ');
      if (key === 'box') basis = product.packing.join(' / ');
      return {
        purpose,
        key,
        text,
        scene: key === 'comparison' || key === 'dimensions' ? (key === 'comparison' ? '仅展示已确认参数；有多个型号时并排展示' : '在实物图上标注商品库已有尺寸') : key === 'scene' ? product.category + ' · ' + text + ' · ' + basis : detailScenes[purpose] || purpose + '的使用场景',
        basis,
        missing: basis ? '' : '请补充' + (aliases[key]?.[0] || (key === 'box' ? '包装清单' : purpose)),
        designSystem: sanitizeDesignSystem(dna, dna),
      };
    });
  },
  async describe(product, purpose, _image, point, hosts, region) {
    const plan = await this.outline(product, point, hosts, undefined, undefined, region);
    return (
      plan.find((r) => r.purpose === purpose) || {
        purpose,
        key: 'existing',
        scene: purpose,
        text: purpose,
        basis: '现有详情图',
        missing: '',
      }
    );
  },
  async heroStyle(brief) {
    const style = /橙|暖/.test(brief) ? styles[3] : /夜|绿/.test(brief) ? styles[4] : /白|极简/.test(brief) ? styles[2] : styles[1];
    return { ...style, name: style.name + "变体", points: heroTreatments.points.find(points => points !== style.points) };
  },
  async backgrounds(layout, white, style, _currentHero, count = 2) {
    const [reference, subject] = await Promise.all([sharp(layout).metadata(), placeSubject(white)]);
    if (reference.width !== 800 || reference.height !== 800) throw Error('主图底稿尺寸有误');
    return Promise.all(
      [1, 2].slice(0, count).map((i) =>
        sharp(styleBackground(style, subject.wide, i))
          .png()
          .toBuffer(),
      ),
    );
  },
  async detail(white, style, row, variant) {
    const { wide } = await placeSubject(white);
    const seed = createHash('sha256').update(row.scene).digest().readUInt8(0);
    const background = await sharp(styleBackground(style, wide, (variant % 2) + 1))
      .modulate({ brightness: 0.94 + (seed % 12) / 100 })
      .png()
      .toBuffer();
    return (await composeCover(white, { ...style, productScale: .70 }, { headline: row.text, name: '', points: [] }, background)).bytes;
  },
  async review(white, generated) {
    const [subject, dimensions] = await Promise.all([placeSubject(white), sharp(generated).metadata()]);
    if (dimensions.width !== 800 || dimensions.height !== 800) return '图片尺寸有变化，请核对外观';
    const { image, region } = subject;
    const sample = (frame: ReturnType<typeof sharp>) =>
      frame.resize(32, 32, { fit: 'fill' }).toColourspace('srgb').ensureAlpha().raw().toBuffer();
    const [reference, actual] = await Promise.all([
      sample(sharp(image)),
      sample(sharp(generated).extract(region)),
    ]);
    let differences = 0;
    let channels = 0;
    for (let i = 0; i < reference.length; i += 4) {
      // Transparent cut-outs contain background, whose colour is supposed to change with the shop style.
      if (reference[i + 3] < 240) continue;
      for (let channel = 0; channel < 3; channel++)
        differences += Math.abs(reference[i + channel] - actual[i + channel]);
      channels += 3;
    }
    return !channels || differences / channels > 32 ? '外观和白底图有差异，请核对' : '';
  },
};
