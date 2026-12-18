process.env.COCKPIT_OFFLINE = 'true';
process.env.NODE_ENV = 'test';
delete process.env.COCKPIT_COMMERCE_SHOP_ID;
import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { Commerce } from '../src/cockpit-commerce';
import { artworkFamily, excludedArtwork, matchArtwork, preferredArtwork } from '../src/cockpit-asset-matcher';
import { readPrices } from '../src/cockpit-phase-sheet';
import { modelMatchesProduct, type ShopLiveItem } from '../src/cockpit-shop-catalog';
import type { Product } from '../src/cockpit-commerce-types';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { PhaseCatalog } from '../src/cockpit-phase-catalog';
import { digest, missingVisualAction } from '../src/cockpit-catalog';
import { resolvePackageDimensions } from '../src/cockpit-catalog-parameters';
import { priceGrid, autoAssembleSpec } from '../src/cockpit-phase-price';

const real = '/Users/joker/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/qq179369161_39db/msg/file/2026-12/PH产品表(收纳)(1).xlsx';
const sku = 'Y4ST0090305BK';
const fixture = Buffer.from([
  '产品名,Sku,规格名称,箱规长(CM),箱规宽(CM),箱规高(CM),毛重（kg）,总成本,打包费,shopee折后价格,包邮Shopee标价,73店铺价格表',
  `水桶架,${sku},2432 Black,83.5,34.5,2.5,2.1,27.34,5,575,700,650`,
  `"水桶架\n加厚版",${sku}@UP,2432 Black,83.5,34.5,3,2.5,30,5,,750,675`,
  '配件螺丝包,Y4ST018-ST0445SL-LS,螺丝包,,,,,,, ,40,',
].join('\n'));

test('storage price sheets retain exact versions, package dimensions and blank-cost screw packs', () => {
  const [standard, thickened, accessory] = readPrices('storage.csv', fixture);
  assert.deepEqual([standard.dimensions, standard.weight, standard.cost, standard.packFee, standard.normal],
    ['83.5×34.5×2.5cm', 2.1, 27.34, 5, 575]);
  assert.deepEqual([thickened.ids[0], thickened.baseFamily, thickened.version, thickened.normal],
    [`${sku}@UP`, '水桶架', 'Thickened', 675]);
  assert.deepEqual([accessory.accessory, accessory.cost, accessory.normal], [true, 0, 40]);
});

test('storage headers classify non-Y4 variants and broadly named screw packs', () => {
  const rows = readPrices('other-storage.csv',Buffer.from([
    '产品名,Sku,规格名称,总成本,打包费,shopee折后价格',
    '餐边柜,FURN01,原木色,300,25,4500',
    '餐边柜加厚版,FURN01@UP,原木色,350,25,5000',
    '螺丝补充装,FURN01-LS,通用,,,40',
  ].join('\n')));
  assert.deepEqual(rows.map(row => [row.baseFamily,row.version,row.accessory]),[
    ['餐边柜','Standard',false],['餐边柜','Thickened',false],[undefined,undefined,true],
  ]);
});

test('the local PH sheet contains 232 main and 5 accessory SKUs', { skip: !existsSync(real) }, () => {
  const rows = readPrices(real, readFileSync(real));
  assert.equal(rows.filter(row => !row.accessory).length, 232);
  assert.equal(rows.filter(row => row.accessory && row.normal === 40 && row.cost === 0).length, 5);
  assert.equal(rows.filter(row => row.version === 'Thickened').length, 104);
  const standard = rows.find(row => row.ids.includes(sku))!;
  assert.deepEqual([standard.dimensions, standard.weight, standard.cost, standard.packFee, standard.normal],
    ['83.5×34.5×2.5cm', 2.1, 27.34, 5, 575]);
});

test('model matching stops at a genuine SKU delimiter and treats @UP as a distinct SKU', () => {
  const item = {id: 1, title: 'Water jug rack', sku: '', models: []} as unknown as ShopLiveItem;
  const match = (merchantCode: string, modelSku: string) => modelMatchesProduct(
    {name: '水桶架', role: '主商品', merchantCode} as Product,
    item, {id: 1, name: '', sku: modelSku} as ShopLiveItem['models'][number], new Map());
  assert.equal(match(sku, sku), 'exact');
  assert.equal(match(sku, sku + '+64G'), 'exact');
  assert.equal(match(sku, sku + '@UP'), null);
  assert.equal(match(sku, sku + 'EXTRA'), null);
  assert.equal(match(sku + '@UP', sku + '@UP'), 'exact');
  const camera = {name:'监控摄像头',category:'室内监控',family:'监控',code:'CAM',assets:[]} as unknown as Product;
  assert.equal(missingVisualAction(camera).action,'补商品图');
  camera.assets = [{group:'详情图',kind:'selling',source:'browser',path:'监控/海报.jpg',hash:'poster'}];
  assert.equal(missingVisualAction(camera).action,'补商品图');
  camera.assets = [{group:'详情图',kind:'single',source:'browser',path:'监控/原图.jpg',hash:'source'}];
  assert.equal(missingVisualAction(camera).action,'一键抠白底');
});

test('artwork rules exclude competitor files, prefer self-use and leave tied specifications unassigned', () => {
  for (const path of ['不做的品！/a.jpg', '测品首图！！！/a.jpg', '主图-B（偷）/a.jpg', '竞品详情/a.jpg'])
    assert.ok(excludedArtwork(path));
  assert.equal(artworkFamily('产品套图/金属高灶台架'), artworkFamily('不锈钢灶台架带架子-加厚板'));
  const a = {path: 'SKU/SKU-A/白三层243282.jpg'}, b = {path: 'SKU/SKU-B(自用)/白三层243282.jpg'};
  assert.deepEqual(preferredArtwork([a,b]), [b]);
  assert.equal(matchArtwork(sku, '2432 White 三层', [a,b]).asset, b);
  assert.equal(matchArtwork(sku, '2432 White 三层', [b,{path: 'SKU/SKU-B(自用)/三层243282白色.jpg'}]).asset, undefined);
  assert.ok(matchArtwork(sku, '100x40x80 3层 White', [{path:'SKU/3L-100-40-80-white.jpg'}]).confidence > 0.8);
  const tiers = [{path:'sku/sku2/1.6m-2l.jpg'}, {path:'sku/sku2/1.6m-3l.jpg'}];
  assert.equal(matchArtwork(sku, '1.6米三层-灰色', tiers).asset, tiers[1]);
});

test('sheet-first storage joins one version matrix and publishes finished artwork in the scoped shop', async t => {
  const dir = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'multicategory-'));
  process.env.COCKPIT_COMMERCE_DIR = dir;
  const s = new Commerce();
  t.after(async () => {
    s.onModuleDestroy();
    delete process.env.COCKPIT_COMMERCE_DIR;
    await rm(dir, {recursive:true, force:true});
  });
  const settings = s.settingsFor(s.shop);
  s.db.put('shop-identity', s.shop, {name: 'HomeSortMart'});
  assert.equal(settings.read().titlePrefix, 'HomeSortMart');
  settings.setShopScope({revision: settings.read().revision, businessLines: ['收纳家居'], customTitlePrefix: 'HSM'});
  assert.equal(settings.read().titlePrefix, 'HSM');
  const input = {name: 'storage.csv', data: fixture.toString('base64')};
  const preview = await s.catalog.importSheet({...input, preview:true});
  assert.equal(s.catalog.products().length, 0);
  assert.equal((await s.catalog.importSheet({...input, previewToken:preview.previewToken})).count, 3);
  assert.equal(s.catalog.product(sku).dimensions, '83.5×34.5×2.5cm');
  const make = async (group: Product['assets'][number]['group'], color: string) => {
    const bytes = await sharp({create:{width:800,height:800,channels:3,background:color}}).jpeg().toBuffer();
    return { hash: await s.saveImage(bytes), group, source:'phase-generated', path: `${group}.jpg` };
  };
  const [cover, specPhoto, detail] = await Promise.all([make('主图候选','#d0aa99'),make('SKU 规格图','#7f8899'),make('详情图','#555511')]);
  for (const code of [sku, sku + '@UP']) {
    const p = s.catalog.product(code);
    s.catalog.putProduct({...p, name:'Water Jug Rack', params:{material:'Steel'}, paramStatus:'confirmed', assets:[cover,specPhoto,detail]});
  }
  s.catalog.putProduct({...s.catalog.product(sku), code:'camera', merchantCode:'CAMERA', family:'Camera', name:'Security Camera', category:'室内摄像头'});
  const scoped = s.links.catalogCandidates();
  assert.equal(scoped.length, 1);
  assert.deepEqual(new Set(scoped[0].mains), new Set([sku, sku + '@UP']));
  s.db.put('shop-identity', 'sim-ph-2', {name: 'FortCamHub'});
  assert.equal(s.settingsFor('sim-ph-2').read().titlePrefix, 'FortCamHub');
  assert.equal(s.settingsFor('sim-ph-2').read().businessLines, undefined);
  assert.equal(s.links.catalogCandidates({allBusinessLines:'true'}).length, 2);
  const spec = autoAssembleSpec([sku], s.catalog.products(), s.catalog.quotes());
  assert.deepEqual(spec.matrix?.tierNames,['Specification','Version']);
  const grid = priceGrid(s.catalog.products(), spec, settings.read().pricing, s.catalog.quotes());
  assert.deepEqual(grid.rows.map(row=>row.sku),[sku,sku+'@UP']);
  assert.equal(new Set(grid.rows.map(row=>row.original)).size,1);
  assert.equal(grid.tiers[0].options[0].image,specPhoto.hash);
  const draft = await s.links.create({mains:[sku],autoAssemble:true});
  await s.links.waitForPreparation(draft.id);
  const prepared = s.links.detail(draft.id);
  assert.equal(prepared.review.hero?.image,cover.hash);
  assert.equal(prepared.review.hero?.method,'ready');
  assert.ok(prepared.content.title.startsWith('HSM '));
  assert.deepEqual(prepared.issues, []);
  const options = await s.links.content(draft.id,'hero.generate',{revision:prepared.revision,method:'ready'});
  assert.deepEqual(options.content.covers.map(candidate => candidate.image), [cover.hash,specPhoto.hash]);
  const selected = await s.links.content(draft.id,'hero.select',{revision:options.revision,image:specPhoto.hash});
  assert.equal(selected.review.hero?.image,specPhoto.hash);
  await s.links.publish(draft.id, {revision:selected.revision}, 'test');
  await s.queue.run(draft.id);
  assert.equal(s.links.detail(draft.id).status,'live');
});

test('browser folder attaches finished packs to existing Y4ST rows without creating placeholder products', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const catalog = new PhaseCatalog(db, 'shop');
  const input = {name: 'storage.csv', data: fixture.toString('base64')};
  await assert.rejects(catalog.scanBrowser({folder:'水桶架',files:[]}), /先在.*导入价格表/);
  assert.deepEqual(catalog.products(), []);
  await catalog.importSheet(input);
  const standard = catalog.product(sku);
  catalog.putProduct({...standard, dimensions:'90×40×4cm', edited:['dimensions']});
  await catalog.importSheet(input);
  assert.equal(catalog.product(sku).dimensions,'90×40×4cm');
  const shipping = resolvePackageDimensions([{...catalog.product(sku), logisticsReference: {其他参数:'已有'}}]);
  assert.deepEqual(shipping?.dimension,{package_length:90,package_width:40,package_height:4});
  assert.equal(shipping?.estimated,false);
  const folder = '水桶架';
  const bytes = await sharp({create:{width:48,height:48,channels:3,background:'#888888'}}).jpeg().toBuffer();
  const thumbnail = 'data:image/jpeg;base64,' + bytes.toString('base64');
  const files = [
    '主图/主图-A/older.jpg', '主图/主图-B（自用）/preferred.jpg', '主图/主图-B（偷）/excluded.jpg',
    'SKU/SKU-A/黑三层243282.jpg', '详情页/pack.jpg', '竞品详情页/test.jpg',
  ].map(path => ({ path: `${folder}/${path}`, size: 1024, hash: digest(path), thumbnail }));
  const result = await catalog.scanBrowser({folder, files});
  assert.deepEqual(new Set(result.products.map(product => product.id)), new Set([sku,sku+'@UP']));
  for (const product of result.products) {
    assert.ok(product.visualReady);
    assert.deepEqual(product.assets.map(asset => asset.path.split('/').at(-1)).sort(),
      ['pack.jpg','preferred.jpg','黑三层243282.jpg'].sort());
  }
  const moved = files.map(file => file.path.endsWith('preferred.jpg') ? {...file,path:file.path.replace('preferred.jpg','selected.jpg')} : file);
  await catalog.scanBrowser({folder,files:moved});
  assert.equal(catalog.product(sku).assets.find(asset=>asset.group==='主图候选')?.path.split('/').at(-1),'selected.jpg');
  await assert.rejects(catalog.scanBrowser({folder:'不做的品！',files:[]}), /已排除/);
});

test('artwork dimension tolerances and lower packs preserve true ambiguities', () => {
  const asset = (path: string) => ({path});
  const near = asset('SKU/SKU-A/80x50x75.jpg');
  const exact = asset('SKU/SKU-A/80x50x74.jpg');
  const twoDimensions = asset('SKU/SKU-A/80x50白色.jpg');
  assert.equal(matchArtwork(sku,'方桌80*50*74CM',[near]).asset,near);
  assert.equal(matchArtwork(sku,'方桌80*50*74CM',[near,exact]).asset,exact);
  assert.equal(matchArtwork(sku,'方桌80*50*74CM',[twoDimensions]).asset,twoDimensions);
  assert.equal(matchArtwork(sku,'方桌80*50*74CM',[near,twoDimensions]).asset,undefined);
  const drawer = asset('SKU/SKU-A/57抽拉白色.jpg');
  assert.equal(matchArtwork(sku,'2层5728-白色',[drawer]).asset,drawer);
  assert.equal(matchArtwork(sku,'2层4428-白色',[drawer]).asset,undefined);
  const fallback = asset('SKU/SKU-B/基础黑两层243470.jpg');
  assert.equal(matchArtwork(sku,'水桶架2434-黑色',[asset('SKU/SKU-A/黑两层243270.jpg'),fallback]).asset,fallback);
  assert.equal(matchArtwork(sku,'带门65长-白色',[asset('SKU/SKU-A/单层65白色.jpg'),asset('SKU/SKU-A/双层65白色.jpg')]).asset,undefined);
  for (const width of [75,95]) {
    for (const tiers of ['单层','双层'])
      assert.equal(matchArtwork(sku,`${tiers}201沥水架${width}CM`,[asset(`SKU/sku1/${width}cm.jpg`)]).asset,undefined);
  }
});

test('the real twelve Chinese Water Jug Rack variants reach simulated live through browser artwork', {skip: !existsSync(real)}, async t => {
  const dir = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'multicategory-real-'));
  process.env.COCKPIT_COMMERCE_DIR = dir;
  const s = new Commerce();
  t.after(async () => {
    s.onModuleDestroy();
    delete process.env.COCKPIT_COMMERCE_DIR;
    await rm(dir, {recursive:true, force:true});
  });
  const config = s.settingsFor(s.shop), cameraConfig = s.settingsFor('sim-ph-2');
  config.setShopScope({revision:config.read().revision,businessLines:['收纳家居'],customTitlePrefix:'HSM'});
  cameraConfig.setShopScope({revision:cameraConfig.read().revision,businessLines:['3C安防']});
  const data = readFileSync(real);
  const rows = readPrices(real,data).filter(row => row.baseFamily === '水桶架');
  assert.equal(rows.length,12);
  await s.catalog.importSheet({name:'PH收纳.xlsx',data:data.toString('base64')});
  const artworks = await Promise.all(['主图/主图-A/成品主图.jpeg','主图/主图-A/候选主图.jpeg','详情页/商品详情.jpeg',
    ...rows.filter(row => row.version === 'Standard').map(row => `SKU/SKU-A/${row.ids[0]}.jpeg`),
  ].map(async (path, index) => {
    const bytes = await sharp({create:{width:700,height:700,channels:3,background:{r:25+index*23%220,g:50+index*31%200,b:35+index*43%220}}}).jpeg().toBuffer();
    const preview = await sharp(bytes).resize(384).jpeg().toBuffer();
    const thumbnail = await sharp(bytes).resize(96).jpeg().toBuffer();
    return {path:`水桶架/${path}`, hash:digest(bytes), size:bytes.length, bytes,
      preview:'data:image/jpeg;base64,'+preview.toString('base64'),thumbnail:'data:image/jpeg;base64,'+thumbnail.toString('base64')};
  }));
  const scan = await s.catalog.scanBrowser({folder:'水桶架',files:artworks.map(({bytes,...file})=>file)});
  assert.equal(scan.products.length,12);
  assert.ok(scan.products.every(product => product.visualReady && product.thumbnail?.group === 'SKU 规格图' && /[\u3400-\u9fff]/.test(product.optionName)), JSON.stringify(scan.products.map(p=>[p.code,p.visualReady,p.thumbnail?.group,p.optionName])));
  assert.equal((await sharp(await s.displayImage(artworks[0].hash,undefined,true)).metadata()).width,384);
  for (const image of artworks) await s.catalog.saveOriginal(image.hash,image.bytes.toString('base64'));
  const candidates = s.links.catalogCandidates();
  assert.equal(candidates.length,1);
  assert.equal(candidates[0].mains.length,12);
  assert.deepEqual(s.links.catalogCandidates({},'sim-ph-2'),[]);
  const draft = await s.links.create({mains:candidates[0].mains,autoAssemble:true});
  await s.links.waitForPreparation(draft.id);
  const review = s.links.detail(draft.id);
  assert.deepEqual(review.issues,[]);
  assert.ok(/^HSM /.test(review.review.title));
  assert.doesNotMatch(review.review.title, /Camera System|[\u3400-\u9fff]/);
  assert.equal(review.grid.rows.filter(row => row.enabled && !row.placeholder).length,12);
  const parsed = rows.map(row => row.dimensions!.replace('cm','').split('×').map(Number));
  assert.deepEqual(Object.values(review.dimension!),[0,1,2].map(index=>Math.max(...parsed.map(dim=>dim[index]))));
  const options = await s.links.content(draft.id,'hero.generate',{revision:review.revision,method:'ready'});
  const alternate = options.content.covers.find(cover=>cover.image !== review.review.hero?.image)!;
  const selected = await s.links.content(draft.id,'hero.select',{revision:options.revision,image:alternate.image});
  assert.equal(selected.review.hero?.image,alternate.image);
  await s.links.publish(draft.id,{revision:selected.revision},'test');
  await s.queue.run(draft.id);
  assert.equal(s.links.detail(draft.id).status,'live');
});

test('inferBusinessLine classifies non-CCTV 3C items into 3C安防 without colliding with storage furniture', async () => {
  const { inferBusinessLine } = await import('../src/cockpit-catalog');
  for (const sample of [
    { category: '门锁', family: '智能门锁T21', name: '智能门锁T21' },
    { category: '投影仪', family: 'HY320mini投影仪', name: 'HY320mini投影仪' },
    { category: '投影仪', family: 'HY300投影仪', name: 'HY300投影仪' },
    { category: '石英表', family: '石英表', name: '石英表' },
    { category: '运动相机', family: 'Q7', name: 'Q7' },
    { category: '智能眼镜', family: '智能眼镜AG19亮面+AG32哑光', name: '智能眼镜AG32哑光' },
    { category: '加湿器', family: '加湿器', name: '加湿器' },
    { category: '除湿机', family: '除湿器', name: '除湿器' },
    { category: '小风扇', family: '迷你风扇', name: '迷你风扇' },
    { category: '手机支架', family: '支架', name: '升级款手机支架' },
  ]) {
    assert.equal(inferBusinessLine(sample), '3C安防', sample.name);
  }
  for (const sample of [
    { category: '水桶架', family: '水桶架', name: '双层水桶架' },
    { category: '置物架', family: '置物架', name: '厨房置物架', merchantCode: 'Y1ST001' },
    { category: '学习方桌', family: '学习方桌', name: '折叠学习方桌' },
  ]) {
    assert.equal(inferBusinessLine(sample), '收纳家居', sample.name);
  }
  assert.equal(inferBusinessLine({ businessLine: '自定义品类', category: '门锁', family: 'T21', name: '智能门锁T21' }), '自定义品类');
});

test('normalizeBusinessLine & setShopScope normalize legacy aliases and match candidates accurately', async t => {
  const { normalizeBusinessLine, matchesBusinessLines } = await import('../src/cockpit-catalog');
  assert.equal(normalizeBusinessLine('安防3C'), '3C安防');
  assert.equal(normalizeBusinessLine(' 3c安防 '), '3C安防');
  assert.equal(normalizeBusinessLine('家居收纳'), '收纳家居');
  assert.equal(normalizeBusinessLine('自定义品类'), '自定义品类');
  assert.equal(matchesBusinessLines(['安防3C'], '3C安防'), true);
  assert.equal(matchesBusinessLines(['收纳家居'], '3C安防'), false);
  assert.equal(matchesBusinessLines([], '3C安防'), true);

  const dir = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'biz-line-norm-'));
  process.env.COCKPIT_COMMERCE_DIR = dir;
  const s = new Commerce();
  t.after(async () => {
    s.onModuleDestroy();
    delete process.env.COCKPIT_COMMERCE_DIR;
    await rm(dir, { recursive: true, force: true });
  });
  const settings = s.settingsFor(s.shop);
  const updated = settings.setShopScope({ revision: settings.read().revision, businessLines: ['安防3C', '3C安防', '自定义品类'] });
  assert.deepEqual(updated.businessLines, ['3C安防', '自定义品类']);
  const created = s.catalog.create({
    name: '测试挂架',
    type: '主商品',
    category: '置物架',
    businessLine: '家居收纳',
    dimensions: '60×30×80cm',
  });
  assert.equal(created.businessLine, '收纳家居');
  assert.equal(created.dimensions, '60×30×80cm');
});

test('missingOriginals, direct SKU/cover uploads and non-blocking drawing PDFs work cleanly for human storage flow', async t => {
  const { browserIndex } = await import('../src/cockpit-browser-index');
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const catalog = new PhaseCatalog(db, 'shop');
  await catalog.importSheet({ name: 'storage.csv', data: fixture.toString('base64') });
  const img = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#336699' } }).jpeg().toBuffer();
  const prev = await sharp(img).resize(384).webp().toBuffer();
  const hash = digest(img);
  // Corrupt PDF alongside valid image must not abort folder scan.
  const indexed = await browserIndex('水桶架', [
    { path: '水桶架/水桶架2432.pdf', data: Buffer.from('not-a-valid-pdf').toString('base64') },
    { path: '水桶架/主图/封面.jpg', hash, size: img.length, preview: 'data:image/webp;base64,' + prev.toString('base64') },
  ], async () => { throw new Error('corrupt pdf'); });
  assert.equal(indexed.candidate.assets.length, 1);
  assert.ok(indexed.candidate.parameterNotes?.some(n => n.includes('水桶架2432.pdf')));
  await catalog.scanBrowser({
    folder: '水桶架',
    files: [{ path: '水桶架/主图/封面.jpg', hash, size: img.length, preview: 'data:image/webp;base64,' + prev.toString('base64') }],
  });
  assert.deepEqual(catalog.missingOriginals([hash, hash]), { missing: [hash] });
  await catalog.saveOriginal(hash, img.toString('base64'));
  assert.deepEqual(catalog.missingOriginals([hash]), { missing: [] });

  // Direct SKU 规格图 upload on a storage SKU works with zero AI cutout and immediately becomes thumbnail.
  const before = catalog.detail(sku);
  const skuImg = await sharp({ create: { width: 500, height: 500, channels: 3, background: '#884422' } }).jpeg().toBuffer();
  const afterSku = await catalog.addImage(sku, { version: before.version, group: 'SKU 规格图', data: skuImg.toString('base64'), name: '2432-black.jpg' });
  assert.equal(afterSku.thumbnail?.group, 'SKU 规格图');
  assert.match(afterSku.uploadNote || '', /SKU 规格图/);
  const afterCover = await catalog.addImage(sku, { version: afterSku.version, group: '主图候选', data: img.toString('base64'), name: 'cover.jpg' });
  assert.match(afterCover.uploadNote || '', /成品主图/);
});

test('read-only PH artwork audit', {skip: process.env.COCKPIT_STORAGE_AUDIT !== '1'}, async t => {
  const { readdir } = await import('node:fs/promises');
  const { groupFor } = await import('../src/cockpit-catalog');
  const { matchStorageArtwork } = await import('../src/cockpit-asset-matcher');
  const root = '/Volumes/设计部-全品类/全品类—郑岚/收纳图/陈永宗/PH收纳文件/产品套图';
  const rows = readPrices(real, readFileSync(real)).filter(row => !row.accessory);
  async function skuFiles(dir: string): Promise<{path:string}[]> {
    const entries = await readdir(join(root, dir), {withFileTypes:true});
    const found = await Promise.all(entries.map(entry => {
      const path = `${dir}/${entry.name}`;
      if (excludedArtwork(path) || entry.name.startsWith('.')) return [];
      if (entry.isDirectory()) return skuFiles(path);
      return entry.isFile() && groupFor(path) === 'SKU 规格图' ? [{path}] : [];
    }));
    return found.flat();
  }
  const covered = new Set<string>();
  const matched = new Set<string>();
  const folders = (await readdir(root, {withFileTypes:true})).filter(entry => entry.isDirectory() && !excludedArtwork(entry.name));
  const results = await Promise.all(folders.map(async ({name}) => {
    const family = rows.filter(row => artworkFamily(row.baseFamily || row.family) === artworkFamily(name));
    const files = await skuFiles(name);
    const result = matchStorageArtwork(family.map(row => ({code: row.ids[0], sku: row.ids[0], option: row.variant})), files);
    const assigned = result.bindings.filter(binding => binding.asset);
    if (name === '沥水架' || name === '不锈钢沥水架') {
      const ambiguous = new Set(family.filter(row => name === '沥水架' ? /白色/.test(row.variant) : /(?:75|95)CM/i.test(row.variant)).map(row => row.ids[0]));
      assert.ok(assigned.every(binding => !ambiguous.has(binding.code)), `Ambiguous SKU was bound in ${name}`);
    }
    family.forEach(row => covered.add(row.ids[0]));
    assigned.forEach(binding => matched.add(binding.code));
    return `${name} ${assigned.length}/${family.length} (${family.length ? (100 * assigned.length / family.length).toFixed(2) : '0.00'}%)，规格图 ${files.length} 张`;
  }));
  results.forEach(result => t.diagnostic(result));
  t.diagnostic(`全表 ${matched.size}/${rows.length} (${(100 * matched.size / rows.length).toFixed(2)}%)，已有目录 ${matched.size}/${covered.size} (${(100 * matched.size / covered.size).toFixed(2)}%)`);
  assert.equal(folders.length, 15);
});
