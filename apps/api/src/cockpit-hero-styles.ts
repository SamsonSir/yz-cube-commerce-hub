import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { digest, fail, type Product } from './cockpit-catalog';
import type { CommerceStore } from './cockpit-catalog-store';
import type { PhaseCatalog } from './cockpit-phase-catalog';
import type { ShopSettings } from './cockpit-phase-settings';
import { rasterHeroLogo, splitWordmark } from './cockpit-hero-logo';
import { renderHero, styleBackground, subjectPixels } from './cockpit-template';
import { heroLayouts, isThemeColor, makeHeroTheme, resolveHeroStyle, sameStyle, styles, validateHeroStyle, validateLogo, validateStyle,
  type HeroLayout, type HeroStyle, type ShopStyle } from './cockpit-hero-style';
import { heroCategory, templateHeroCopy, validateStrategy, type HeroCopy, type HeroStrategy } from './cockpit-hero-copy';
import { useCases } from './cockpit-phase-ai';

const presetThemeNames: Record<string, string> = { v3: '亮黄', 'navy-tech': '哑金', 'studio-white': '砖红', 'warm-orange': '暖橙', 'outdoor-night': '青柠绿' };

export const sampleProductCodes = ['YZ3CSC28-G', 'YZ7QJL02BK', 'YZ3CTKRQ01-L'] as const;
export const customHeroStyles = (db: CommerceStore, shop: string) => db.list<HeroStyle>('hero-style/' + shop);

export async function selectHeroProducts(catalog: Pick<PhaseCatalog, 'products' | 'raw'>) {
  const pool = catalog.products().filter(p => p.role === '主商品' &&
    p.assets.some(a => a.group === '白底图' && !a.whiteInvalid));
  async function read(product: Product) {
    for (const asset of product.assets) {
      if (asset.group !== '白底图' || asset.whiteInvalid) continue;
      try {
        const data = await catalog.raw(asset);
        const subject = await subjectPixels(data);
        return { product, data, hash: digest(data), subject, wide: subject.wide };
      } catch {
        // A missing original or damaged image leaves this slot open for a different product.
      }
    }
    return undefined;
  }
  type Sample = NonNullable<Awaited<ReturnType<typeof read>>>;
  const fixed = await Promise.all(sampleProductCodes.map(code => {
    const product = pool.find(p => [p.code, p.merchantCode].some(v => v?.toUpperCase() === code));
    return product && read(product);
  }));
  const used = new Set(fixed.flatMap(photo => photo ? [photo.product.code] : []));
  const fallback = new Map<string, Sample | undefined>();
  for (const [i, selected] of fixed.entries()) {
    if (selected) continue;
    const previous = fixed.filter((photo): photo is Sample => !!photo);
    const preferredShape = i === 1;
    const covered = new Set(previous.map(photo => photo.product.category));
    const candidates = pool.filter(p => !used.has(p.code)).sort((a, b) => Number(covered.has(a.category)) - Number(covered.has(b.category)));
    let best: Sample | undefined, score = -1;
    for (const product of candidates) {
      if (!fallback.has(product.code)) fallback.set(product.code, await read(product));
      const photo = fallback.get(product.code);
      if (!photo) continue;
      const rank = Number(!covered.has(product.category)) * 2 + Number(photo.wide === preferredShape);
      if (rank > score) {
        best = photo;
        score = rank;
      }
      if (rank === 3) break;
    }
    if (best) {
      used.add(best.product.code);
      fixed[i] = best;
    }
  }
  return fixed.filter((photo): photo is Sample => !!photo);
}

export class HeroStyles {
  private pendingRenders = new Map<string, Promise<string>>();
  private pendingScenes = new Map<string, Promise<string>>();
  constructor(private deps: {
    db: CommerceStore; shop: string; brand: () => string;
    catalog: () => Pick<PhaseCatalog, 'products' | 'raw'>; settings: ShopSettings;
    saveImage: (bytes: Buffer) => Promise<string>;
    image?: (key: string) => Promise<Buffer>;
    scene?: (category: string, useCase: string, theme: HeroStyle) => Promise<Buffer>;
    generate?: (brief: string, reference?: Buffer) => Promise<unknown>;
  }) {}
  private get kind() { return 'hero-style/' + this.deps.shop; }
  private custom() { return customHeroStyles(this.deps.db, this.deps.shop); }
  private previews = new Map<string, Promise<{ image: string; thumbnail: string }>>();
  private get logoKind() { return 'hero-logo/' + this.deps.shop; }
  private validateLogo(value: unknown) {
    const logo = validateLogo(value);
    if (logo?.asset && !this.deps.db.has(this.logoKind, logo.asset)) return fail('请选择本店已上传的标志');
    const name = this.deps.brand();
    if (logo?.highlight && (!name.toLowerCase().includes(logo.highlight.toLowerCase()) || name.length === logo.highlight.length))
      return fail('强调部分须是店铺名称中的一部分');
    return logo;
  }
  async uploadLogo(input: unknown) {
    const asset = await this.deps.saveImage(await rasterHeroLogo(input));
    this.deps.db.put(this.logoKind, asset, true);
    return { asset };
  }
  logoImage(selection: ShopStyle) {
    return selection.logo?.asset ? this.deps.image?.(selection.logo.asset) : undefined;
  }
  selection(value: unknown) {
    const config = this.deps.settings.read();
    const chosen = config.style;
    const options = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const style = validateStyle(value, this.custom());
    const background = Object.hasOwn(options, 'background') ? style.background
      : style.theme === chosen.theme ? chosen.background : config.heroBackgrounds?.[style.theme];
    const logo = Object.hasOwn(options, 'logo') ? this.validateLogo(options.logo) : chosen.logo;
    return { theme: style.theme, layout: style.layout, ...(background ? { background } : {}), ...(logo ? { logo } : {}) };
  }
  private get sceneKind() { return 'hero-scene/' + this.deps.shop; }
  private sceneKey(theme: string, category: string) { return digest(JSON.stringify([theme, category])); }
  sceneId(theme: string, category: string) {
    return this.deps.db.get<string>(this.sceneKind, this.sceneKey(theme, category));
  }
  async scenePlate(theme: string, category: string) {
    const id = this.sceneId(theme, category);
    return id ? this.deps.image?.(id) : undefined;
  }
  generateScene(body: { theme?: unknown; category?: unknown }) {
    const custom = this.custom();
    const { theme } = validateStyle({ theme: body.theme }, custom);
    const category = body.category;
    if (typeof category !== 'string' || !this.categories().includes(category)) return fail('请选择商品品类');
    const saved = this.sceneId(theme, category);
    if (saved) return Promise.resolve({ image: saved });
    const key = this.sceneKey(theme, category);
    const style = resolveHeroStyle({ theme }, custom);
    let work = this.pendingScenes.get(key);
    if (!work) {
      work = (async () => {
        const useCase = useCases[category]?.[0] ?? 'Everyday use';
        const plate = this.deps.scene
          ? await this.deps.scene(category, useCase, style)
          : styleBackground(style, true, 1);
        const bytes = await sharp(plate, { limitInputPixels: 60e6 }).rotate().resize(800, 800, { fit: 'cover' })
          .jpeg({ quality: 89 }).toBuffer();
        const image = await this.deps.saveImage(bytes);
        this.deps.db.put(this.sceneKind, key, image);
        return image;
      })().finally(() => this.pendingScenes.delete(key));
      this.pendingScenes.set(key, work);
    }
    return work.then(image => ({ image }));
  }
  private categories() {
    return [...new Set(this.deps.catalog().products().filter(p => p.role === '主商品').map(heroCategory).filter(Boolean))].sort();
  }
  async renderCover({ selection, style, strategy, photo, copy, category }: {
    selection: ShopStyle; style: HeroStyle; strategy: HeroStrategy; copy: HeroCopy; category: string;
    photo: { hash: string; subject: Awaited<ReturnType<typeof subjectPixels>> };
  }) {
    const { db, shop, saveImage } = this.deps, { theme, layout } = selection;
    const brand = this.deps.brand();
    const plate = layout === 'scene' ? this.sceneId(theme, category) : undefined;
    const key = digest(JSON.stringify([6, selection, style, strategy, photo.hash, copy, brand, plate]));
    const kind = 'hero-render/' + shop;
    const saved = db.get<string>(kind, key);
    if (saved) return saved;
    const pending = this.pendingRenders.get(key);
    if (pending) return pending;
    const work = (async () => {
      const background = plate ? await this.deps.image?.(plate) : undefined;
      const frame = await renderHero(photo.subject, style, layout, copy, brand, background,
        { ...selection, strategy, logoImage: await this.logoImage(selection) });
      const hash = await saveImage(frame.bytes);
      db.put(kind, key, hash);
      return hash;
    })().finally(() => this.pendingRenders.delete(key));
    this.pendingRenders.set(key, work);
    return work;
  }
  private async card(style: HeroStyle, selection: ShopStyle, strategy: HeroStrategy) {
    const { layout } = selection;
    const brand = this.deps.brand();
    const key = digest(JSON.stringify([style, selection, strategy, brand]));
    let pending = this.previews.get(key);
    if (!pending) {
      pending = (async () => {
        const { bytes } = await renderHero(undefined, style, layout, templateHeroCopy(strategy), brand, undefined,
          { ...selection, strategy, logoImage: await this.logoImage(selection) });
        const thumbnail = await sharp(bytes).resize(200, 200).jpeg({ quality: 86 }).toBuffer();
        const dataUrl = (image: Buffer) => 'data:image/jpeg;base64,' + image.toString('base64');
        return { image: dataUrl(bytes), thumbnail: dataUrl(thumbnail) };
      })().catch(error => {
        this.previews.delete(key);
        throw error;
      });
    }
    this.previews.delete(key);
    this.previews.set(key, pending);
    const oldest = this.previews.keys().next().value;
    if (this.previews.size > 64 && oldest) this.previews.delete(oldest);
    return { layout, ...heroLayouts[layout], ...await pending };
  }
  async list(query: { theme?: unknown; strategy?: unknown; background?: unknown; logo?: unknown } = {}) {
    const custom = this.custom(), chosen = this.deps.settings.read().style;
    let logo: unknown;
    if (query.logo !== undefined) {
      try { logo = JSON.parse(String(query.logo)); } catch { return fail('店铺标志设置无效'); }
    }
    const selection = this.selection({ theme: query.theme ?? chosen.theme, layout: chosen.layout,
      ...(query.background !== undefined ? { background: query.background } : {}),
      ...(query.logo !== undefined ? { logo } : {}),
    });
    const { theme } = selection;
    const strategy = validateStrategy(query.strategy ?? 'auto');
    const style = resolveHeroStyle({ theme }, custom);
    const cards = await Promise.all((Object.keys(heroLayouts) as HeroLayout[])
      .map(layout => this.card(style, { ...selection, layout }, strategy)));
    const themes = [...styles, ...custom].map(item => ({
      id: item.id, name: presetThemeNames[item.id] ?? item.name,
      description: presetThemeNames[item.id] ? item.palette.accent : item.description,
      color: item.palette.accent, custom: custom.includes(item),
    }));
    const categories = this.categories().map(name => ({ name, ready: !!this.sceneId(theme, name) }));
    return { chosen, selection, strategy, themes, cards, categories, brand: this.deps.brand(),
      defaultHighlight: splitWordmark(this.deps.brand())[1], theme, color: isThemeColor(theme) ? theme : style.palette.accent };
  }
  async generate(body: { brief?: unknown; reference?: unknown; preview?: unknown }) {
    if (typeof body.brief !== 'string' || !body.brief.trim() || body.brief.trim().length > 500)
      return fail('请填写 500 字以内的风格要求');
    const generate = this.deps.generate || fail('请先配置文字模型');
    let reference: Buffer | undefined;
    if (body.reference !== undefined) {
      const input = body.reference;
      const match = typeof input === 'string' && input.length <= 11_184_850
        ? /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(input) : null;
      if (!match || match[1].length % 4) return fail('参考图须为 8 MB 以内的 JPG、PNG 或 WebP');
      reference = Buffer.from(match[1], 'base64');
      if (reference.length > 8 * 1024 * 1024) return fail('参考图须为 8 MB 以内的 JPG、PNG 或 WebP');
      try {
        reference = await sharp(reference, { limitInputPixels: 40e6 }).rotate()
          .resize(1400, 1400, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
      } catch {
        return fail('参考图无法读取，请换一张');
      }
    }
    const style = makeHeroTheme(await generate(body.brief.trim(), reference), 'custom-' + randomUUID());
    const { layout, background, logo } = this.selection(body.preview ?? this.deps.settings.read().style);
    const card = await this.card(style, { theme: style.id, layout, background, logo }, 'auto');
    return { ...card, name: style.name, description: style.description, style };
  }
  save(value: unknown) {
    const style = validateHeroStyle(value);
    if (!/^custom-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(style.id)) return fail('请先生成一套新风格');
    const { db } = this.deps;
    return db.transaction(() => {
      const existing = db.get<HeroStyle>(this.kind, style.id);
      if (existing) {
        if (JSON.stringify(existing) !== JSON.stringify(style)) return fail('此风格已保存，请重新生成');
        return existing;
      }
      if (this.custom().length >= 12) return fail('每家店最多保存 12 套自定义风格');
      db.put(this.kind, style.id, style);
      return style;
    });
  }
  choose(value: unknown, revision?: number) {
    const config = this.deps.settings.read();
    if (revision !== undefined && config.revision !== revision) throw new ConflictException('店铺配置已更新，请重新查看影响范围');
    const style = this.selection(typeof value === 'string' ? { id: value } : value);
    if (!sameStyle(config.style, style)) {
      config.style = style;
      const saved = { ...config.heroBackgrounds };
      if (style.background) saved[style.theme] = style.background;
      else delete saved[style.theme];
      config.heroBackgrounds = saved;
      this.deps.settings.save(config);
    }
    return { chosen: style };
  }
  delete(id: string) {
    const { db, settings } = this.deps;
    if (!db.has(this.kind, id)) return fail('找不到这套自定义主图主题');
    const chosen = settings.read().style;
    if (chosen.theme === id) return fail('请先选用另一套主题，再删除当前主题');
    db.remove(this.kind, id);
    return { chosen };
  }
}
