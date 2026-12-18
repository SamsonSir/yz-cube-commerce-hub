import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutionContext } from '@nestjs/common';
import sharp from 'sharp';
import { Commerce, CommerceAccess, CommerceController } from '../src/cockpit-commerce';
import { CommerceStore } from '../src/cockpit-catalog-store';
import type { Product } from '../src/cockpit-catalog';
import { checkHeroCopy, fallbackHeroCopy, heroCopyFacts, heroStrategies, templateHeroCopy } from '../src/cockpit-hero-copy';
import { contrast, deriveHeroStyle, heroLayouts, styles, validateHeroStyle } from '../src/cockpit-hero-style';
import { HeroStyles, selectHeroProducts, sampleProductCodes } from '../src/cockpit-hero-styles';
import { ShopSettings } from '../src/cockpit-phase-settings';
import { SimulatedCommerce } from '../src/cockpit-publish-simulation';
import { logoTreatments, rasterHeroLogo, splitWordmark } from '../src/cockpit-hero-logo';
import { composeCover, heroBackground, placeSubject, renderHero, subjectPixels } from '../src/cockpit-template';

const product = (code: string, category: string, withWhite = true): Product => ({
  code, category, name: '中文商品名称', family: '', role: '主商品', tags: [], cost: null, price: null,
  weight: null, dimensions: '', params: {}, points: [], packing: [], removed: [], edited: [],
  assets: withWhite ? [{ source: 'local', path: code, hash: code, group: '白底图' }] : [],
});
const picture = (wide: boolean) => sharp(Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="260"><rect width="260" height="260" fill="white"/>' +
  '<rect x="24" y="38" width="' + (wide ? 205 : 100) + '" height="' + (wide ? 84 : 190) + '" fill="#334455"/></svg>',
)).png().toBuffer();

test('five preset designs are valid and every rendered ink meets 4.5:1', () => {
  assert.equal(styles.length, 5);
  for (const style of styles) {
    assert.deepEqual(validateHeroStyle(style), style);
    const p = style.palette;
    for (const bg of p.background) for (const ink of [p.ink, p.muted]) assert(contrast(ink, bg) >= 4.5);
    assert(contrast(p.accentInk, p.accent) >= 4.5);
  }
  assert.throws(() => validateHeroStyle({ ...styles[0], palette: { ...styles[0].palette, ink: '#eeeeee' } }), /4.5/);
  assert.throws(() => validateHeroStyle({ ...styles[0], fonts: { body: 'Arial', display: 'Anton' } }), /不支持/);
});

for (const wide of [false, true]) test('long copy fits a separated ' + (wide ? 'horizontal' : 'vertical') + ' JPEG layout', async () => {
  const input = await picture(wide);
  const copy = { headline: 'HIGH DEFINITION VIDEO RECORDING', name: 'A Very Long Security Camera Product Name That Must Fit',
    points: ['First Long Supporting Point', 'Second Long Supporting Point', 'Third Long Supporting Point'] };
  const result = await composeCover(input, styles[0], copy, undefined, 'FortCamHub');
  const { width, height, format } = await sharp(result.bytes).metadata();
  assert.deepEqual([width, height, format, result.shape], [800, 800, 'jpeg', wide ? 'horizontal' : 'vertical']);
  assert(result.bytes.length < 2_000_000);
  const subject = await placeSubject(input, styles[0].productScale);
  const actual = await sharp(result.bytes).extract(subject.region).raw().toBuffer();
  for (let i = 0; i < actual.length; i += 3) {
    assert(Math.abs(actual[i] - 51) <= 9 && Math.abs(actual[i + 1] - 68) <= 9 && Math.abs(actual[i + 2] - 85) <= 9);
  }
});

test('hero copy rejects invented claims and stays English when no planner is available', () => {
  const p = { ...product('A', '户外监控'), paramStatus: 'confirmed' as const,
    params: { pan: '355° PTZ', network: '4G', resolution: '2MP' }, points: ['夜视'] };
  const facts = heroCopyFacts(p), safe = fallbackHeroCopy(facts);
  assert.deepEqual(checkHeroCopy(safe, facts), safe);
  for (const bad of [
    { ...safe, headline: '360° PAN' }, { ...safe, name: 'WiFi 4G Camera' },
    { ...safe, points: ['WiFi', '4G'] }, { ...safe, headline: '高清夜视' },
    { ...safe, points: ['8MP'] }, { ...safe, points: ['IP67'] }, { ...safe, points: ['AI Tracking'] },
  ]) assert.equal(checkHeroCopy(bad, facts), undefined);
  assert.equal(fallbackHeroCopy(heroCopyFacts({...p, name:'随身相机'})).name, 'Portable Camera');
  const pending = heroCopyFacts({ ...p, paramStatus: 'pending' });
  assert(!pending.claims.includes('2MP'));
  assert.equal(fallbackHeroCopy(heroCopyFacts({ ...p, points: ['随身相机'] })).name, '4G Security Camera');
});

test('fixed sample products survive missing originals and fill remaining slots with different usable products', async () => {
  const products = [
    product(sampleProductCodes[0], '户外监控'), product(sampleProductCodes[1], '行车记录仪', false),
    product(sampleProductCodes[2], '室内监控'), product('same', '户外监控'),
    product('dash', '行车记录仪'), product('broken', '网络摄像头'),
  ];
  const [wide, tall] = await Promise.all([picture(true), picture(false)]);
  const photos = await selectHeroProducts({
    products: () => products,
    raw: async a => {
      if (a.hash === 'broken') throw Error('missing');
      return a.hash === 'dash' ? wide : tall;
    },
  });
  assert.deepEqual(photos.map(p => [p.product.code, p.wide]),
    [[sampleProductCodes[0], false], ['dash', true], [sampleProductCodes[2], false]]);
});

test('old selection migrates to v3 and a valid stored id discards any old color', t => {
  const db = new CommerceStore(':memory:'), shop = 'hero-test';
  t.after(() => db.close());
  const settings = new ShopSettings(db, shop, new SimulatedCommerce(db, shop));
  const initial = settings.read();
  for (const [id, expected] of [['circle', 'v3'], ['v3', 'v3'], ['studio-white', 'studio-white']]) {
    db.put('phase-config', shop, { ...initial, style: { id, color: '#abcdef' } });
    assert.deepEqual(settings.read().style, { theme: expected, layout: 'list' });
  }
});

test('hero routes enforce config permissions and generate, save, choose and delete a validated candidate', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const service = new Commerce();
  const shop = service.shop;
  const settings = new ShopSettings(db, shop, new SimulatedCommerce(db, shop));
  const photos = await Promise.all([picture(false), picture(true)]);
  let writes = 0, scenes = 0, photoReads = 0, imageReads = 0;
  const hero = new HeroStyles({
    db, shop, brand: () => 'FortCamHub', settings,
    scene: async () => { scenes++; return photos[0]; },
    image: async () => { imageReads++; return photos[0]; },
    catalog: () => ({
      products: () => sampleProductCodes.map((code, i) => product(code, ['户外监控', '行车记录仪', '室内监控'][i])),
      raw: async () => { photoReads++; throw new Error('模板预览不能读取商品图'); },
    }),
    saveImage: async bytes => {
      writes++;
      return (await import('../src/cockpit-catalog')).digest(bytes);
    },
    generate: async (brief, reference) => {
      assert.equal(brief, '黑白配红');
      assert(reference?.length);
      return { ...styles[2], name: '工作室红线' };
    },
  });
  Object.defineProperty(service, 'heroStyles', { value: hero });
  const controller = new CommerceController(service);
  const guard = new CommerceAccess();
  function allowed(method: string, path: string, role: string) {
    return guard.canActivate({ switchToHttp: () => ({ getRequest: () => ({
      cockpitScope: { enabled: true, role, shops: [shop] }, query: {}, body: {},
      method, path: '/api/v1/cockpit/commerce/config/hero-styles' + path,
    }) }) } as ExecutionContext);
  }
  for (const role of ['operator', 'finance']) {
    assert.equal(allowed('GET', '', role), true);
    for (const [method, path] of [['POST', '/logo'], ['POST', '/generate'], ['POST', '/scene'], ['POST', ''], ['POST', '/choose'], ['DELETE', '/custom']])
      assert.throws(() => allowed(method, path, role), /权限/);
  }
  const input = { brief: '黑白配红', reference: 'data:image/png;base64,' + photos[0].toString('base64') };
  assert.equal(allowed('POST', '/generate', 'admin'), true);
  const candidate = await controller.generateHeroStyle(input);
  assert(candidate.image.startsWith('data:image/jpeg;base64,'));
  assert.deepEqual(validateHeroStyle(candidate.style), candidate.style);
  assert.equal((await controller.heroStyles()).cards.length, 4);
  const initialWrites = writes;
  await controller.heroStyles();
  assert.equal(writes, initialWrites);
  const inputScene = { theme: 'v3', category: '户外监控' };
  const [one, two] = await Promise.all([controller.generateHeroScene(inputScene), controller.generateHeroScene(inputScene)]);
  assert.deepEqual(one, two);
  assert.deepEqual(await controller.generateHeroScene(inputScene), one);
  assert.equal(scenes, 1);
  const withScene = await controller.heroStyles({ strategy: 'scene' });
  assert.equal(withScene.categories.find(category => category.name === '户外监控')?.ready, true);
  assert.equal(withScene.categories.find(category => category.name === '室内监控')?.ready, false);
  assert.equal(photoReads, 0);
  const card = withScene.cards[0];
  const thumbnail = await sharp(Buffer.from(card.thumbnail.split(',')[1], 'base64')).metadata();
  assert.deepEqual([thumbnail.width, thumbnail.height], [200, 200]);
  assert.notEqual(card.image, (await controller.heroStyles()).cards[0].image);
  const { asset } = await controller.uploadHeroLogo({ image: input.reference });
  assert.throws(() => hero.selection({ theme: 'v3', logo: { asset: '0'.repeat(64) } }), /本店/);
  const logo = { asset, treatment: 'corner' };
  const query = { theme: 'v3', logo: JSON.stringify(logo), background: 'light' };
  const changed = await controller.heroStyles(query);
  assert.equal(imageReads, 4);
  assert.deepEqual((await controller.heroStyles(query)).cards, changed.cards);
  assert.equal(imageReads, 4);
  assert.notEqual(changed.cards[0].image, card.image);
  hero.choose({ theme: 'v3', logo, background: 'dark' });
  hero.choose({ theme: 'navy-tech', background: 'light' });
  assert.deepEqual(hero.selection({ theme: 'v3' }), { theme: 'v3', layout: 'list', background: 'dark', logo });
  hero.choose({ theme: 'v3', background: 'auto', logo: {} });

  assert.equal(allowed('POST', '', 'admin'), true);
  assert.deepEqual(controller.saveHeroStyle({ style: candidate.style }), candidate.style);
  assert.equal(allowed('POST', '/choose', 'admin'), true);
  assert.deepEqual(controller.chooseHeroStyle({ id: candidate.style.id }), { chosen: { theme: candidate.style.id, layout: 'list' } });
  assert.throws(() => controller.deleteHeroStyle(candidate.style.id), /当前主题/);
  controller.chooseHeroStyle({ id: 'v3' });
  assert.equal(allowed('DELETE', '/' + candidate.style.id, 'admin'), true);
  controller.deleteHeroStyle(candidate.style.id);
  assert.equal((await controller.heroStyles()).cards.length, 4);
});

test('a dash cam filed under a camera category is named by its product name, and three channels win over triple lens', () => {
  const p = { ...product('X', '室内监控'), name: '三路行车记录仪', paramStatus: 'confirmed' as const,
    params: { 镜头: '三镜头' }, points: ['三路同时录像'] };
  const facts = heroCopyFacts(p);
  assert.equal(facts.names[0], 'Dash Cam');
  assert(facts.claims.includes('3 Channel') && !facts.claims.includes('Triple Lens'));
  const camera = heroCopyFacts({ ...p, name: '三镜头摄像头' });
  assert.equal(camera.names[0], 'Indoor Security Camera');
  assert(camera.claims.includes('Triple Lens'));
});

test('a cover with no claims does not repeat the category headline as the product name', async () => {
  const input = await picture(true);
  const once = await composeCover(input, styles[1], { headline: 'DASH CAM', name: '', points: [] });
  const repeated = await composeCover(input, styles[1], { headline: 'DASH CAM', name: 'Dash Cam', points: [] });
  assert(repeated.bytes.equals(once.bytes));
});

test('the light anti-aliased rim of a white-matte photo turns partly transparent instead of drawing a halo', async () => {
  const input = await sharp(Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" shape-rendering="crispEdges">' +
    '<rect width="40" height="40" fill="white"/><rect x="9" y="9" width="22" height="22" fill="#dddddd"/>' +
    '<rect x="10" y="10" width="20" height="20" fill="#202020"/></svg>',
  )).png().toBuffer();
  const { data, raw } = await subjectPixels(input);
  const pixel = (x: number, y: number) => [...data.subarray((y * raw.width + x) * 4, (y * raw.width + x) * 4 + 4)];
  assert.equal(pixel(0, 0)[3], 0);
  const [r, , , alpha] = pixel(9, 20);
  assert(alpha > 0 && alpha < 255, 'rim alpha ' + alpha);
  assert(r < 221, 'white is taken out of the rim colour');
  assert.deepEqual(pixel(20, 20), [32, 32, 32, 255]);
});

test('spec-sheet keys, the product name and the stated pan angle become claims without rounding or inventing', () => {
  const sc28 = { ...product('YZ3CSC28-G', '户外监控'), name: 'SC28三镜头 4G', optionName: 'SC28三镜头 4G',
    paramStatus: 'confirmed' as const, params: {
      红外夜视: '支持', 双光夜视: '是', 语音对讲: '支持', 移动侦测: '支持', PIR感应距离: '无', 支持热点链接: '不支持',
      网络协议: 'LTE4G 网络-SIM 流量卡', PTZ云台调整角度: '水平方向：350°垂直方向：90°', 像素: '3*200',
    } };
  const facts = heroCopyFacts(sc28);
  assert.deepEqual(facts.claims, ['Triple Lens', '350° Pan', 'Color Night Vision', 'Two-Way Audio', 'Motion Detection', '4G']);
  assert.deepEqual(fallbackHeroCopy(facts),
    { headline: 'TRIPLE LENS', name: '4G Security Camera', points: ['350° Pan', 'Two-Way Audio', 'Motion Detection'] });
  const robot = { ...product('R', '室内监控'), name: '太空人 2MP', paramStatus: 'confirmed' as const,
    params: { 双光夜视: '单红外', 红外夜视: '支持', 网络协议: 'Wi-Fi无线传输', PTZ云台调整角度: '水平方向：350°' } };
  assert.deepEqual(heroCopyFacts(robot).claims, ['350° Pan', '2MP', 'Night Vision', 'WiFi']);
  const dash = heroCopyFacts({ ...product('D', '室内监控'), name: '三摄or三录' });
  assert.equal(dash.names[0], 'Dash Cam');
  assert.deepEqual(dash.claims, ['3 Channel']);
});


for (const wide of [false, true]) test('four layouts fit copy and keep the ' + (wide ? 'wide' : 'tall') + ' subject intact', async () => {
  const subject = await subjectPixels(await picture(wide));
  const outputs = await Promise.all((Object.keys(heroLayouts) as (keyof typeof heroLayouts)[]).map(layout =>
    renderHero(subject, styles[0], layout, { headline: 'NO WIFI NEEDED', name: 'Outdoor Security Camera',
      sub: '4G SIM', points: ['Two-Way Audio', 'Motion Detection', 'Parking Mode'] }, 'FortCamHub')));
  assert.equal(new Set(outputs.map(out => out.bytes.toString('base64'))).size, 4);
  for (const out of outputs) {
    const { width, height, format } = await sharp(out.bytes).metadata();
    assert.deepEqual([width, height, format, out.shape], [800, 800, 'jpeg', wide ? 'horizontal' : 'vertical']);
    assert(out.bytes.length < 2_000_000);
    const data = await sharp(out.bytes).raw().toBuffer();
    let subjectPixels = 0;
    for (let i = 0; i < data.length; i += 3)
      if (Math.abs(data[i] - 51) < 5 && Math.abs(data[i + 1] - 68) < 5 && Math.abs(data[i + 2] - 85) < 5) subjectPixels++;
    // The shortest center layout leaves room for three bounded copy bands.
    assert(subjectPixels > (wide ? 93_000 : 85_000));
  }
});

test('automatic dark-product stage uses a halo, explicit backgrounds override the stage and text passes contrast', async () => {
  for (const accent of ['#000000', '#ffffff', '#767676', '#ff009a', '#24ffd5'])
    for (const light of [true, false]) assert.doesNotThrow(() => validateHeroStyle(deriveHeroStyle(styles[0], light, accent)));
  const dark = await subjectPixels(await picture(false));
  const pale = await subjectPixels(await sharp({ create: { width: 120, height: 240, channels: 3, background: '#dddddd' } }).png().toBuffer());
  // Light theme (v3) stays light in auto mode; dark theme (navy-tech) stays dark with spotlight halo for dark subjects.
  assert.equal(heroBackground(styles[0], 'auto', dark).dark, false);
  assert.equal(heroBackground(styles[0], 'auto', dark).halo, false);
  assert.equal(heroBackground(styles[1], 'auto', dark).dark, true);
  assert.equal(heroBackground(styles[1], 'auto', dark).halo, true);
  assert.equal(heroBackground(styles[1], 'auto', pale).halo, false);
  assert.equal(heroBackground(styles[0], 'light', dark).dark, false);
  assert.equal(heroBackground(styles[0], 'dark', dark).dark, true);
  assert.equal(heroBackground(styles[0], 'dark', dark).halo, true);
  for (const mode of ['auto', 'dark', 'light'] as const) {
    const palette = heroBackground(styles[0], mode, dark);
    for (const color of [palette.start, palette.end])
      assert(contrast(palette.dark ? '#ffffff' : '#0b2546', color) >= 4.5);
    const { bytes } = await renderHero(dark, styles[0], 'list', { headline: 'TEST', name: '', points: [] },
      '', undefined, { background: mode });
    const pixel = async (left: number, top: number) => (await sharp(bytes)
      .extract({ left, top, width: 1, height: 1 }).raw().toBuffer())[0];
    const corner = await pixel(4, 4);
    assert(mode === 'dark' ? corner < 50 : corner > 225);
    if (mode === 'dark') assert((await pixel(408, 412)) - corner > 40);
  }
});

test('four template strategies supply their own examples and every layout supports every logo treatment', async () => {
  const keys = ['parameter', 'structure', 'pain', 'scene'] as const;
  assert.deepEqual(keys.map(key => [templateHeroCopy(key).headline, templateHeroCopy(key).sub]), [
    ['8MP', 'FULL HD'], ['DUAL LENS', 'Two Views'], ['EASY INSTALL', 'E27 Bulb Socket'], ['SMART HOME', 'Home Monitoring'],
  ]);
  for (const layout of Object.keys(heroLayouts) as (keyof typeof heroLayouts)[]) {
    const results = await Promise.all(logoTreatments.map(treatment =>
      renderHero(undefined, styles[0], layout, templateHeroCopy('structure'), 'FortCamHub', undefined, { logo: { treatment } })));
    assert.equal(new Set(results.map(result => result.bytes.toString('base64'))).size, 4);
  }
  assert.deepEqual(splitWordmark('FortCamHub'), ['FortCam', 'Hub', '']);
  assert.deepEqual(splitWordmark('FortCamHub', 'cam'), ['Fort', 'Cam', 'Hub']);
});

test('shop logo upload rasterises basic SVG and rejects active or oversize input', async () => {
  const svgData = (xml: string) => 'data:image/svg+xml;base64,' + Buffer.from(xml).toString('base64');
  const wrapSvg = (body: string) => '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="30">' + body + '</svg>';
  const normal = await rasterHeroLogo(svgData(wrapSvg('<rect width="80" height="30" fill="#123456"/>')));
  assert.equal((await sharp(normal).metadata()).format, 'png');
  for (const format of ['png', 'jpeg', 'webp'] as const) {
    const source = await sharp(normal).toFormat(format).toBuffer();
    const logo = await rasterHeroLogo('data:image/' + format + ';base64,' + source.toString('base64'));
    assert.equal((await sharp(logo).metadata()).format, 'png');
  }
  for (const bad of [
    svgData(wrapSvg('<script>1</script>')),
    svgData(wrapSvg('<image href="https://invalid.example/logo.png"/>')),
    svgData(wrapSvg('<rect fill="url(https://invalid.example/logo.svg)"/>')),
    svgData(wrapSvg('<rect onload="1"/>')),
    svgData('<!DOCTYPE svg>' + wrapSvg('')),
    svgData('a'.repeat(2 * 1024 * 1024 + 1)),
    svgData(wrapSvg('')).replace('svg+xml', 'png'),
  ]) await assert.rejects(rasterHeroLogo(bad), /SVG|2 MB/);
});

test('hero strategies restrict the accepted headline and fall back in order', () => {
  const p = { ...product('strategy', '室内监控'), name: '双镜头 8MP', paramStatus: 'confirmed' as const, params: {network:'4G SIM'} };
  const expected = { auto: 'DUAL LENS', parameter: '8MP', structure: 'DUAL LENS', pain: 'NO WIFI NEEDED', scene: 'HOME MONITORING' };
  for (const strategy of Object.keys(heroStrategies) as (keyof typeof heroStrategies)[]) {
    const facts = heroCopyFacts(p, strategy), copy = fallbackHeroCopy(facts);
    assert.equal(copy.headline, expected[strategy]);
    assert.equal(checkHeroCopy({ ...copy, headline: '1080P' }, facts), undefined);
    assert.equal(checkHeroCopy({ ...copy, headline: strategy === 'scene' ? 'DUAL LENS' : 'HOME MONITORING' }, facts), undefined);
  }
  const blank = { ...product('fallback', '未知') };
  assert.equal(fallbackHeroCopy(heroCopyFacts({ ...blank, name: '三镜头' }, 'parameter')).headline, 'TRIPLE LENS');
  assert.equal(fallbackHeroCopy(heroCopyFacts({ ...blank, paramStatus:'confirmed', params:{network:'4G SIM'} }, 'structure')).headline, 'NO WIFI NEEDED');
  assert.equal(fallbackHeroCopy(heroCopyFacts(blank, 'parameter')).headline, 'PRODUCT');
  assert(!heroCopyFacts({ ...blank, name: '4K Camera' }).claims.includes('4K'));
  assert.equal(fallbackHeroCopy(heroCopyFacts({ ...blank, params: { resolution: '4K' }, paramStatus: 'confirmed' }, 'parameter')).headline, '4K');
  assert.equal(fallbackHeroCopy(heroCopyFacts({ ...blank, name: '2K Camera' }, 'parameter')).headline, '2K');
});

test('each pain point is gated by the required product facts', () => {
  const p = product('pain', '室内监控');
  for (const [points, headline, sub] of [
    [['E27'], 'EASY INSTALL', 'E27 Bulb Socket'],
    [['灯泡摄像头'], 'EASY INSTALL', 'Bulb Socket'],
    [['4G SIM'], 'NO WIFI NEEDED', '4G SIM'],
    [['Solar', 'Battery'], 'WIRE-FREE', 'Solar & Battery'],
  ] as const) {
    const copy = fallbackHeroCopy(heroCopyFacts({ ...p, paramStatus:'confirmed', params: Object.fromEntries(points.map((v,i)=>[String(i),v])) }, 'pain'));
    assert.deepEqual([copy.headline, copy.sub], [headline, sub]);
  }
  for (const points of [['Battery'], ['Solar'], ['4G'], ['4G SIM', 'WiFi'], ['Solar', '无电池'], ['不支持 E27']])
    assert.equal(fallbackHeroCopy(heroCopyFacts({ ...p, paramStatus:'confirmed', params: Object.fromEntries(points.map((v,i)=>[String(i),v])) }, 'pain')).headline, 'HOME MONITORING');
});
