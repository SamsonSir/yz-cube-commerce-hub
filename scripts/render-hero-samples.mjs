import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const { values } = parseArgs({ options: {
  catalog: { type: 'string' }, shop: { type: 'string', default: 'sim-ph' },
  photos: { type: 'string' }, facts: { type: 'string' }, thumbnails: { type: 'boolean' }, templates: { type: 'boolean' },
} });
if (!values.catalog) throw Error('用法：node scripts/render-hero-samples.mjs --catalog <本地目录库> [--shop <店铺>] [--photos <按商品编号命名的 JPG 目录>] [--facts <样图商品事实 JSON>] [--thumbnails] [--templates]');
const build = spawnSync('pnpm', ['--filter', '@yz-cube/api', 'build'], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) throw Error('主图渲染代码编译失败');

const require = createRequire(import.meta.url);
const dist = resolve(root, 'apps/api/dist');
const { renderHero } = require(resolve(dist, 'cockpit-template.js'));
const { styles, heroLayouts } = require(resolve(dist, 'cockpit-hero-style.js'));
const { selectHeroProducts, sampleProductCodes } = require(resolve(dist, 'cockpit-hero-styles.js'));
const { heroCopyFacts, fallbackHeroCopy, heroStrategies, templateHeroCopy } = require(resolve(dist, 'cockpit-hero-copy.js'));
const { logoTreatments } = require(resolve(dist, 'cockpit-hero-logo.js'));
const db = new DatabaseSync(resolve(values.catalog), { readOnly: true });
const read = (kind, hash) => JSON.parse(db.prepare('SELECT value FROM records WHERE kind=? AND id=?').get(kind, hash)?.value ?? 'null');
const shop = values.shop;
const products = db.prepare('SELECT value FROM records WHERE kind=? ORDER BY rowid')
  .all('phase-product/' + shop).map(row => JSON.parse(row.value));
if (values.facts) {
  const facts = JSON.parse(await readFile(values.facts, 'utf8'));
  for (const product of products) {
    const item = facts[product.merchantCode || product.code];
    if (!item) continue;
    for (const field of ['name', 'optionName', 'params', 'paramStatus', 'points']) {
      if (item[field] !== undefined) product[field] = item[field];
    }
  }
}
const photoFiles = new Map();
if (values.photos) {
  for (const product of products) {
    const code = product.merchantCode || product.code;
    if (!/^[a-z0-9_-]+$/i.test(code)) continue;
    const path = resolve(values.photos, code + '.jpg');
    const photo = await readFile(path).catch(() => undefined);
    if (!photo) continue;
    const asset = { source: 'local-review', path, hash: code, group: '白底图' };
    photoFiles.set(asset, photo);
    product.assets.unshift(asset);
  }
}
const catalog = {
  products: () => products,
  async raw(asset) {
    if (photoFiles.has(asset)) return photoFiles.get(asset);
    const image = read('phase-image/' + shop, asset.hash) ?? read('phase-original/' + shop, asset.hash);
    if (typeof image === 'string') return Buffer.from(image, 'base64');
    if (values.thumbnails && asset.thumbnail?.startsWith('data:image/webp;base64,'))
      return Buffer.from(asset.thumbnail.split(',')[1], 'base64');
    throw Error('本地没有这张白底图');
  },
};
try {
  const start = performance.now();
  const subjects = await selectHeroProducts(catalog);
  if (sampleProductCodes.some((code, i) => ![subjects[i]?.product.merchantCode, subjects[i]?.product.code].includes(code)))
    throw Error('指定的三款商品缺少本地白底图。可通过 --photos 提供。');
  const brand = read('shop-identity', shop)?.name ?? 'FortCamHub';
  const output = resolve(root, values.templates ? 'output/hero-templates' : 'output/hero-samples-n');
  await mkdir(output, { recursive: true });
  const requireApi = createRequire(resolve(root, 'apps/api/package.json'));
  const sharp = requireApi('sharp');
  const tiles = [], strategyTiles = [], logoTiles = [];
  async function render(photo, layout, strategy) {
    const { product, subject } = photo;
    const facts = heroCopyFacts(product, strategy);
    const copy = fallbackHeroCopy(facts);
    const { bytes, shape } = await renderHero(subject, styles[0], layout, copy, brand, undefined, { strategy: facts.strategy });
    const code = (product.merchantCode || product.code).replace(/[^a-z0-9_-]/gi, '_');
    const filename = layout + '--' + strategy + '--' + code + '.jpg';
    await writeFile(resolve(output, filename), bytes);
    console.log(filename, shape, bytes.length, facts.strategy, copy.headline);
    return sharp(bytes).resize(200, 200).jpeg().toBuffer();
  }
  if (values.templates) {
    const preview = async (file, theme, layout, strategy, background, treatment) => {
      const { bytes } = await renderHero(undefined, theme, layout, templateHeroCopy(strategy), brand, undefined,
        { strategy, background, logo: { treatment } });
      await writeFile(resolve(output, file + '.jpg'), bytes);
      const thumb = await sharp(bytes).resize(200, 200).jpeg().toBuffer();
      await writeFile(resolve(output, file + '-200.jpg'), thumb);
      return thumb;
    };
    for (const layout of Object.keys(heroLayouts)) {
      for (const [theme, mode] of [[styles[1], 'dark'], [styles[0], 'light']])
        tiles.push(await preview('template-' + layout + '-' + mode, theme, layout, 'parameter', mode));
    }
    for (const strategy of Object.keys(heroStrategies).filter(key => key !== 'auto'))
      strategyTiles.push(await preview('strategy-' + strategy, styles[0], 'list', strategy, 'dark'));
    for (const treatment of logoTreatments)
      logoTiles.push(await preview('logo-' + treatment, styles[0], 'list', 'structure', 'dark', treatment));
    await Promise.all(subjects.map(photo => render(photo, 'list', 'auto')));
  } else {
    for (const layout of Object.keys(heroLayouts))
      tiles.push(...await Promise.all(subjects.map(photo => render(photo, layout, 'auto'))));
    console.log('12 gallery frames:', Math.round(performance.now() - start), 'ms');
    for (const strategy of Object.keys(heroStrategies).filter(key => key !== 'auto'))
      strategyTiles.push(await render(subjects[0], 'list', strategy));
  }
  for (const [file, files, columns] of [['layouts-200px.jpg', tiles, values.templates ? 2 : 3], ['strategies-200px.jpg', strategyTiles, 4],
    ...(values.templates ? [['logos-200px.jpg', logoTiles, 4]] : [])]) {
    await sharp({ create: { width: columns * 206 - 6, height: files.length / columns * 206 - 6, channels: 3, background: '#a2a5ab' } })
      .composite(files.map((input, i) => ({ input, left: (i % columns) * 206, top: Math.floor(i / columns) * 206 })))
      .jpeg({ quality: 93 }).toFile(resolve(output, file));
  }
} finally {
  db.close();
}
