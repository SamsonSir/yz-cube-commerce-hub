import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { PhaseCatalog } from '../src/cockpit-phase-catalog';
import { digest } from '../src/cockpit-catalog';
import { BrowserOriginalsRequired } from '../src/cockpit-browser-originals';
import { allowsCommerceRoute } from '../src/cockpit-members';

const folder = 'YZ3CSC28-W、YZ3CSC28-G（SC28三镜头WiFi、4G）';
async function picture(dir = folder) {
  const data = await sharp({ create: { width: 300, height: 150, channels: 3, background: '#d2e7ff' } }).png().toBuffer();
  const small = await sharp(data).resize(120, 60).png().toBuffer();
  return {
    data,
    entry: { path: dir + '/主图/相机.png', hash: digest(data), size: data.length, thumbnail: 'data:image/png;base64,' + small.toString('base64') },
  };
}
const sheet = (text: string) => ({ path: folder + '/规格.txt', data: Buffer.from(text).toString('base64') });

test('browser index merges complete multipart folder once, server derives variants and keeps human edits on rescan', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db, 'ph-a');
  const { entry } = await picture();
  const base = { folder, scanId: randomUUID(), parts: 2 };
  const first = { ...base, part: 0, files: [entry] };
  const last = { ...base, part: 1, files: [{ ...entry, path: folder + '/重复.png' }, sheet('重量：约不详\n参考成本：不是金额\n默认售价：509\n颜色：蓝色')] };

  await assert.rejects(cat.scanBrowser(last), /批次/);
  assert.deepEqual(await cat.scanBrowser(first), { products: [] });
  assert.deepEqual(await cat.scanBrowser(first), { products: [] });
  assert.equal(cat.products().length, 0);
  const { products } = await cat.scanBrowser(last);
  assert.equal(products.length, 2);
  assert.match(products[0].name, /WiFi/i);
  assert.match(products[1].name, /4G/);
  assert.equal(products[0].assets.length, 1);
  assert.equal(products[0].assets[0].path, entry.path);
  assert.equal(products[0].assets[0].group, '主图候选');
  assert.equal(products[0].assets[0].source, 'browser');
  assert.match(products[0].assets[0].thumbnail!, /^data:image\/webp;base64,/);
  assert.deepEqual(new Set(products[0].scanNotes), new Set(['重量待补', '参考成本待补']));
  assert.equal(products[1].storePrices.normal, 509);
  assert.deepEqual(await cat.scanBrowser(last), { products });
  assert.equal(cat.products().length, 2);

  const a = products[0];
  cat.edit(a.id, { version: a.version, fields: { price: 600, params: { 颜色: '红色' } } });
  await cat.scanBrowser({ folder, files: [entry, sheet('重量：300g\n默认售价：559\n颜色：黑色')] });
  assert.deepEqual([cat.detail(a.id).storePrices.normal, cat.detail(a.id).params.颜色, cat.detail(a.id).weight], [600, '红色', 0.3]);
  assert.equal(cat.detail(products[1].id).params.颜色, '黑色');
  assert.equal(cat.detail(a.id).assets.length, 1);
  assert.equal(new PhaseCatalog(db, 'ph-b').products().length, 0);
});

test('folder picker and mounted source build the same product index and can rescan each other', async (t) => {
  const scratch = process.env.COCKPIT_TEST_TMP || join(__dirname, '../../../../.local/test-fixtures');
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, 'browser-parity-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const previous = process.env.COCKPIT_ASSET_SOURCES;
  t.after(() => {
    if (previous === undefined) delete process.env.COCKPIT_ASSET_SOURCES;
    else process.env.COCKPIT_ASSET_SOURCES = previous;
  });
  process.env.COCKPIT_ASSET_SOURCES = JSON.stringify([{ id: 'nas', root }]);
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const mounted = new PhaseCatalog(db, 'ph-mounted'), browser = new PhaseCatalog(db, 'ph-browser');
  const sample = await picture();
  const data = await sharp(sample.data).jpeg().toBuffer();
  const entry = {...sample.entry,path:folder+'/主图/SC28.png',hash:digest(data),size:data.length};
  const params = sheet('重量：300g\n参考成本：20\n分辨率：3MP');
  await mkdir(join(root, folder, '主图'), { recursive: true });
  await writeFile(join(root, entry.path), data);
  await writeFile(join(root, params.path), Buffer.from(params.data, 'base64'));
  const local = await mounted.scan('nas', folder);
  const input = { folder, files: [entry, params] };
  const remote = await browser.scanBrowser(input);
  const fields = (row: typeof local.products[number]) => ({
    id: row.id, name: row.name, family: row.family, params: row.params, type: row.type,
    weight: row.weight, cost: row.cost, states: row.states,
    files: row.assets.map(({ group, path, hash }) => ({ group, path, hash })),
  });
  assert.deepEqual(local.products.map(fields), remote.products.map(fields));
  assert.deepEqual(await mounted.raw(local.products[0].assets[0]),data);
  const first = local.products[0];
  mounted.edit(first.id, { version: first.version, fields: { cost: 33 } });
  delete process.env.COCKPIT_ASSET_SOURCES;
  const rescanned = (await mounted.scanBrowser(input)).products[0];
  assert.equal(rescanned.cost, 33);
  assert.equal(rescanned.assets.length, 1);
  assert.equal(rescanned.assets[0].source, 'browser');
  await assert.rejects(mounted.raw(rescanned.assets[0]), BrowserOriginalsRequired);
});

test('originals are requested by hash, scoped to the shop and persisted before the queued batch item resumes', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db, 'ph-a'), other = new PhaseCatalog(db, 'ph-b');
  const { data, entry } = await picture();
  const { products: [p] } = await cat.scanBrowser({ folder, files: [entry] });
  const expected = (error: unknown) => {
    assert.ok(error instanceof BrowserOriginalsRequired);
    assert.equal(error.getStatus(), 428);
    assert.deepEqual(error.getResponse(), {
      code: 'BROWSER_ORIGINAL_REQUIRED', shop: 'ph-a', message: error.message,
      assets: [{ hash: entry.hash, path: entry.path, source: 'browser' }],
    });
    return true;
  };
  assert.equal(cat.original(entry.hash), undefined);
  assert.throws(() => cat.requireOriginals([entry.hash, entry.hash]), expected);
  await assert.rejects(cat.raw(p.assets[0]), expected);
  const job = cat.startBatch({ action: 'white', ids: [p.id] });
  await assert.rejects(cat.nextBatch(job.id), expected);
  assert.equal(cat.batch(job.id).items[0].status, 'queued');
  assert.equal(cat.batch(job.id).done, 0);
  await assert.rejects(cat.saveOriginal(entry.hash, Buffer.from('wrong').toString('base64')), /内容已变化/);
  await assert.rejects(other.saveOriginal(entry.hash, data.toString('base64')), /先扫描/);
  for (let n = 0; n < 2; n++) assert.deepEqual(await cat.saveOriginal(entry.hash, data.toString('base64')), { hash: entry.hash });
  assert.doesNotThrow(() => cat.requireOriginals([entry.hash]));
  assert.deepEqual(await new PhaseCatalog(db, 'ph-a').raw(p.assets[0]), data);
  assert.deepEqual(other.original(entry.hash), undefined);
  assert.equal((await cat.nextBatch(job.id)).items[0].status, 'done');
  assert.equal(cat.detail(p.id).assets.filter((a) => a.group === '白底图').length, 1);
});

test('publishing checks stale hashes before queueing and reuses only this shop’s confirmed or generated image', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db, 'ph');
  const { data, entry } = await picture();
  const { products: [p] } = await cat.scanBrowser({ folder, files: [entry] });
  const changed = await sharp(data).resize(80).png().toBuffer();
  const newer = { ...entry, size: changed.length, hash: digest(changed) };
  await cat.scanBrowser({ folder, files: [newer] });
  assert.throws(() => cat.requirePublishImages([newer.hash, entry.hash]), /替换旧图/);
  assert.throws(() => cat.requirePublishImages([newer.hash]), BrowserOriginalsRequired);
  db.put('image', 'other/' + entry.hash, 'remote-id');
  assert.throws(() => cat.requirePublishImages([entry.hash]), /替换旧图/);
  db.put('image', 'ph/' + entry.hash, 'remote-id');
  assert.doesNotThrow(() => cat.requirePublishImages([entry.hash]));
  db.put('phase-image/ph', newer.hash, changed.toString('base64'));
  assert.doesNotThrow(() => cat.requireOriginals([newer.hash]));
  assert.deepEqual(await cat.raw(cat.detail(p.id).assets[0]), changed);
  assert.doesNotThrow(() => cat.requirePublishImages([newer.hash, entry.hash]));
});

test('browser index and original endpoints validate image format, dimensions, upload sizes and paths', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db, 'ph');
  const { entry, data } = await picture();
  const scan = (asset: Record<string, unknown>) => cat.scanBrowser({ folder, files: [asset] });
  for (const path of [folder + '/../秘密.jpg', '/private/photo.jpg', folder + '/.隐藏/photo.jpg', 'other/photo.jpg'])
    await assert.rejects(scan({ ...entry, path }), /路径|目录/);
  await assert.rejects(scan({ ...entry, hash: 'other' }), /索引/);
  await assert.rejects(scan({ ...entry, path: folder + '/notes.html' }), /索引/);
  await assert.rejects(scan({ ...entry, data: data.toString('base64') }), /索引/);
  await assert.rejects(scan({ ...entry, size: 6 * 1024 * 1024 + 1 }), /6 MB/);
  await assert.rejects(scan({ ...entry, thumbnail: 'data:image/svg+xml;base64,PHN2Zy8+' }), /缩略图/);
  await assert.rejects(scan({ ...entry, thumbnail: 'data:image/webp;base64,' + data.toString('base64') }), /缩略图/);
  await assert.rejects(scan({ ...entry, thumbnail: 'data:image/png;base64,' + data.toString('base64') }), /120/);
  await assert.rejects(scan({ ...entry, thumbnail: undefined }), /缩略图/);
  assert.equal(cat.products().length, 0);
  await scan(entry);
  await assert.rejects(cat.saveOriginal(entry.hash, 'A'.repeat(8 * 1024 * 1024 + 4)), /6 MB/);
  const fake = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>');
  await scan({ ...entry, hash: digest(fake), path: folder + '/伪装.jpg' });
  await assert.rejects(cat.saveOriginal(digest(fake), fake.toString('base64')), /原图无法读取/);
  const route = '/api/v1/cockpit/commerce/products/';
  for (const action of ['browser-scan', 'browser-original']) {
    assert.equal(allowsCommerceRoute('operator', 'POST', route + action), true);
    assert.equal(allowsCommerceRoute('finance', 'POST', route + action), false);
  }
});

test('384px previews persist independently of thumbnails and raw images; invalid inputs are rejected', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db, 'shop-a');
  const { entry, data } = await picture();
  const preview = 'data:image/webp;base64,' + (await sharp(data).webp().toBuffer()).toString('base64');
  const file = { ...entry, thumbnail: undefined, preview };
  const [product] = (await cat.scanBrowser({ folder, files: [file] })).products;
  const asset = product.assets[0];
  assert.equal((await sharp(await new PhaseCatalog(db, 'shop-a').preview(asset)).metadata()).width, 300);
  assert.equal((await sharp(Buffer.from(asset.thumbnail!.split(',')[1], 'base64')).metadata()).width, 120);
  assert.equal(cat.original(entry.hash), undefined);
  assert.ok(!JSON.stringify(product).includes(preview));
  const oversized = await sharp(data).resize(385).webp().toBuffer();
  await assert.rejects(cat.scanBrowser({folder, files: [{ ...file, preview: 'data:image/webp;base64,' + oversized.toString('base64') }]}), /384/);
  await assert.rejects(cat.scanBrowser({folder, files: [{ ...file, preview: 'data:image/svg+xml;base64,PHN2Zy8+' }]}), /预览图/);
});

test('recognition reads the selected product and up to three original spec tables, variant first, and keeps field provenance', async (t) => {
  const { simulationAi } = await import('../src/cockpit-phase-ai');
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  let used: string[] = [];
  const catalog = new PhaseCatalog(db, 'ph', undefined, undefined, {
    ...simulationAi,
    async parameters(_p, _image, tables = []) {
      used = tables.map(t => t.path);
      return {
        product: { ports: 'USB', resolution: 'product body' },
        tables: tables.map((_, i) => ({ resolution: i === 0 ? 'model table' : 'generic table' })),
      };
    },
  });
  const paths = ['SKU/WiFi.png', '参数/WiFi.png', '参数/4G.png', '参数/通用一.png', '参数/通用二.png', '参数/通用三.png'];
  const files = await Promise.all(paths.map(async (path, i) => {
    const raw = await sharp({ create: { width: 300, height: 240, channels: 3, background: {r:0, g:50, b:80+i} } }).png().toBuffer();
    const preview = 'data:image/webp;base64,' + (await sharp(raw).webp().toBuffer()).toString('base64');
    return { raw, entry: { path: folder + '/' + path, hash: digest(raw), size: raw.length, preview } };
  }));
  const [wifi] = (await catalog.scanBrowser({folder, files: [...files.map(f => f.entry), sheet('材质：ABS')]})).products;
  await assert.rejects(catalog.recognize(wifi.id), (err: unknown) => {
    assert.ok(err instanceof BrowserOriginalsRequired);
    const missing = (err.getResponse() as { assets: {path:string}[] }).assets;
    assert.equal(missing.length, 4);
    assert.ok(missing.every(a => !a.path.endsWith('/4G.png')));
    return true;
  });
  for (const { raw, entry } of files) await catalog.saveOriginal(entry.hash, raw.toString('base64'));
  const found = await catalog.recognize(wifi.id);
  assert.equal(used.length, 3);
  assert.ok(used[0].endsWith('参数/WiFi.png'));
  assert.equal(found.proposedParams.resolution, 'model table');
  assert.deepEqual(found.proposedParameterSources, {ports:'产品图', resolution:'参数图'});
  const [confirmed] = catalog.confirm({items:[{id:wifi.id,version:found.version,params:{
    ...found.params,...found.proposedParams,extra:'operator input',
  }}]});
  assert.deepEqual(confirmed.parameterSources,{材质:'规格文件', ports:'产品图', resolution:'参数图', extra:'人工填写'});
});

test('damaged pictures on a mount or in the browser remain per-file failures without suppressing good pictures', async (t) => {
  const { PhotoScanJobs } = await import('../src/cockpit-catalog-photo-jobs');
  const scratch = process.env.COCKPIT_TEST_TMP || join(__dirname, '../../../../.local/test-fixtures');
  await mkdir(scratch, { recursive:true });
  const root = await mkdtemp(join(scratch, 'catalog-decode-'));
  const previous = process.env.COCKPIT_ASSET_SOURCES;
  const db = new CommerceStore(':memory:');
  t.after(async () => {
    if (previous === undefined) delete process.env.COCKPIT_ASSET_SOURCES;
    else process.env.COCKPIT_ASSET_SOURCES = previous;
    db.close();
    await rm(root,{force:true,recursive:true});
  });
  process.env.COCKPIT_ASSET_SOURCES = JSON.stringify([{id:'nas',root}]);
  const { entry, data } = await picture();
  const damaged = Buffer.from('incomplete image');
  const broken = { path:folder + '/坏图.png', hash:digest(damaged), size:damaged.length, previewFailed:true };
  await mkdir(join(root,folder,'主图'),{recursive:true});
  await writeFile(join(root,entry.path),data);
  await writeFile(join(root,broken.path),damaged);
  for (const shop of ['mount','browser']) {
    const catalog = new PhaseCatalog(db,shop);
    const result = shop === 'browser' ? await catalog.scanBrowser({folder,files:[entry,broken]}) : await catalog.scan('nas',folder);
    const product = catalog.detail(result.products[0].id);
    assert.equal(product.assets.find(a => a.hash === broken.hash)?.group,'未使用');
    assert.deepEqual(product.photoCandidates.map(a => a.hash),[entry.hash]);
    const jobs = new PhotoScanJobs(db,shop);
    while (await jobs.next(catalog,false)) { /* Drain the offline queue. */ }
    if (shop === 'browser') {
      assert.deepEqual(jobs.progress()[0].originals.map(a => a.hash),[broken.hash]);
      assert.deepEqual(await catalog.saveOriginal(broken.hash,damaged.toString('base64')),
        {hash:broken.hash,accepted:false,error:'原图无法读取，请修复文件后重新扫描'});
      while (await jobs.next(catalog,false)) {}
    }
    const progress = new PhotoScanJobs(db,shop).progress()[0];
    assert.equal(progress.done,progress.total);
    assert.deepEqual([progress.images,progress.recognized,progress.failedImages],[2,1,1]);
    assert.equal(progress.products,2);
    assert.deepEqual(progress.originals,[]);
    assert.deepEqual(progress.failures,[{name:broken.path,error:shop === 'browser'
      ? '原图无法读取，请修复文件后重新扫描' : '图片无法解码，请修复文件或换成 JPG、PNG、WebP 后重新扫描'}]);
    if (shop === 'browser') {
      await assert.rejects(catalog.scanBrowser({folder,files:[{...broken,preview:'invalid'}]}), /标记无效/);
      await assert.rejects(catalog.scanBrowser({folder,files:[{...broken,hash:'no-hash'}]}), /索引/);
      await assert.rejects(catalog.scanBrowser({folder,files:[{...broken,size:7*1024*1024}]}), /6 MB/);
    }
  }
});

test('SC28.png uploads as JPEG by signature, while a corrupt original releases only its own waiting job', async t => {
  const { PhotoScanJobs } = await import('../src/cockpit-catalog-photo-jobs');
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db,'ph');
  const { entry, data } = await picture();
  const jpeg = await sharp(data).jpeg().toBuffer(), bad = jpeg.subarray(0,120);
  const source = {...entry,hash:digest(jpeg),path:folder+'/白底图/SC28.png',size:jpeg.length,previewFailed:true,thumbnail:undefined};
  const damaged = {...source,hash:digest(bad),path:folder+'/损坏.png',size:bad.length};
  await cat.scanBrowser({folder,files:[damaged,source]});
  const jobs = new PhotoScanJobs(db,'ph');
  while (await jobs.next(cat,false)) {}
  assert.equal(jobs.progress()[0].originals.length,2);
  await assert.rejects(cat.saveOriginal(source.hash,bad.toString('base64')),/内容已变化/);
  assert.equal(jobs.progress()[0].originals.length,2);
  assert.equal((await cat.saveOriginal(damaged.hash,bad.toString('base64'))).accepted,false);
  assert.deepEqual(await cat.saveOriginal(source.hash,jpeg.toString('base64')),{hash:source.hash});
  while (await jobs.next(cat,false)) {}
  const status = jobs.progress()[0];
  assert.equal(status.done,status.total);
  assert.deepEqual(status.originals,[]);
  assert.deepEqual(status.failures.map(a => a.name),[damaged.path]);
  const found = cat.products().flatMap(p=>p.assets).find(a=>a.hash === source.hash)!;
  assert.ok(found.thumbnail);
  assert.equal(found.previewFailed,undefined);
  assert.deepEqual(cat.original(source.hash),jpeg);
  assert.equal((await sharp(await cat.raw(found)).metadata()).format,'jpeg');
});

test('raster originals accept GIF, TIFF, WebP and uncompressed BMP bytes under a different image suffix', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const catalog = new PhaseCatalog(db,'ph');
  const {entry,data} = await picture();
  // 1 x 1 Windows RGB24 bitmap with a padded BGR scanline.
  const bmp = Buffer.alloc(58);
  bmp.write('BM'); bmp.writeUInt32LE(58,2); bmp.writeUInt32LE(54,10); bmp.writeUInt32LE(40,14);
  bmp.writeInt32LE(1,18); bmp.writeInt32LE(1,22); bmp.writeUInt16LE(1,26); bmp.writeUInt16LE(24,28);
  bmp[54] = 30; bmp[55] = 60; bmp[56] = 90;
  const samples = [await sharp(data).gif().toBuffer(), await sharp(data).tiff().toBuffer(),
    await sharp(data).webp().toBuffer(), bmp];
  const files = samples.map((raw,i) => ({...entry,path:folder+'/样图'+i+(i===1?'.gif':'.png'),
    hash:digest(raw),size:raw.length}));
  const [p] = (await catalog.scanBrowser({folder,files})).products;
  for (const [i,raw] of samples.entries()) {
    await catalog.saveOriginal(files[i].hash,raw.toString('base64'));
    assert.deepEqual(catalog.original(files[i].hash),raw);
    const asset = p.assets.find(a=>a.hash===files[i].hash)!;
    const normalized = await catalog.raw(asset);
    const meta = await sharp(normalized).metadata();
    assert.equal(meta.format,['gif','tiff','webp','png'][i]);
    if (i===3) assert.deepEqual([...await sharp(normalized).removeAlpha().raw().toBuffer()],[90,60,30]);
  }
});

test('多品类目录按商品名区分手表和投影仪', async t => {
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  const cat=new PhaseCatalog(db,'ph-a');
  for(const [dir, category] of [['HY320mini投影仪','投影仪'],['HY300投影仪','投影仪'],['石英表','石英表'],['智能手表LC80游泳+LC88生活','智能手表']]){
    const {entry}=await picture(dir);
    const {products}=await cat.scanBrowser({folder:dir,files:[entry]});
    assert.equal(products[0].category,category);
  }
});

test('不同型号共用的无编码目录不能套用单款报价', async t=>{
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  const cat=new PhaseCatalog(db,'ph-a');
  const dir='智能眼镜AG19亮面+AG32哑光';
  const {entry}=await picture(dir);
  await cat.scanBrowser({folder:dir,files:[entry]});
  const data=Buffer.from('产品,产品变体,成本,闪购价格\n智能眼镜,AG19-亮面,116,2199').toString('base64');
  const result=await cat.importSheet({name:'价格.csv',data});
  assert.equal(result.count,0);
  assert.equal(result.pending.length,1);
  assert.equal(cat.products()[0].cost,null);
});

test('相机目录根据机型资料识别，Q20 按分辨率分开并保留混放外观候选图与预警',async t=>{
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  const cat=new PhaseCatalog(db,'ph-a');
  const {entry}=await picture();
  for(const folder of ['Q7','Q9','Q20']){
    const names=folder==='Q20'?['Q20','1080','2K','4K','A13']:[folder,'4K'];
    const files=names.map(name=>({...entry,path:folder+'/SKU/'+name+'.png',hash:digest(Buffer.from(name))}));
    const result=await cat.scanBrowser({folder,files});
    assert.equal(result.products.length,folder==='Q20'?3:1);
    for(const item of result.products){
      assert.equal(item.category,folder==='Q20'?'网络摄像头':'运动相机');
      if(folder==='Q20'){
        assert.match(item.name,/^Q20 网络摄像头 (1080P|2K|4K)$/);
        assert.equal(item.assets.length,3);
        assert(item.assets.some(a=>a.path.includes('A13')));
        assert(item.scanNotes.some(n=>n.includes('混放多款外观')));
      }
    }
  }
});

test('说明书中文参数和识图英文参数按同一字段核对',async()=>{
  const {matchingFactKey}=await import('../src/cockpit-catalog-parameters');
  assert.equal(matchingFactKey('color',['颜色']),'颜色');
  assert.equal(matchingFactKey('lensCount',['镜头数']),'镜头数');
  assert.equal(matchingFactKey('batteryCapacity',['电池容量']),'电池容量');
});

test('规格目录复扫保持身份、手填值和对应价格，拒绝缺版、重复编码和冲突像素',async t=>{
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  const cat=new PhaseCatalog(db,'split-test'),folder='太空人';
  const {entry}=await picture(folder);
  const files=['WiFi','2MP','3mp','128GB'].map(stem=>({...entry,hash:digest(stem),path:folder+'/SKU图/'+stem+'.jpg'}));
  const data=Buffer.from('产品,产品变体,成本,闪购价格\n太空人,3mp,66,1129').toString('base64');
  await cat.importSheet({kind:'prices',name:'产品.csv',data});
  const {products}=await cat.scanBrowser({folder,files});
  assert.deepEqual(products.map(p=>p.name),['太空人 2MP','太空人 3MP']);
  assert.equal(products[1].cost,66);
  assert.ok(products[0].assets.every(a=>!a.path.includes('3mp')));
  const codes=(rows:string)=>({kind:'parameters' as const,name:'编码.csv',data:Buffer.from('商品名称,商品编码\n'+rows).toString('base64')});
  assert.equal((await cat.importSheet(codes('太空人 2MP,YZAAA\n太空人 3MP,yzaaa'))).count,0);
  const map=codes('太空人 2MP,YZAAA\n太空人 3MP,YZBBB');
  assert.equal((await cat.importSheet({...map,preview:true})).count,2);
  assert.equal(cat.detail(products[0].id).code,'');
  assert.equal((await cat.importSheet(map)).count,2);
  assert.equal((await cat.importSheet(map)).count,0);
  const table=Buffer.from('商品编码,YZAAA,YZBBB\n像素,100W,300W\n芯片,AAA,BBB').toString('base64');
  assert.equal((await cat.importSheet({kind:'parameters',name:'功能.csv',data:table})).count,1);
  const p=cat.detail(products[0].id);
  assert.equal(p.params['芯片'],undefined);
  cat.edit(p.id,{version:p.version,fields:{cost:90,optionName:'标准'}});
  const next=await cat.scanBrowser({folder,files:[...files].reverse()});
  assert.equal(next.products[0].id,p.id);
  assert.equal(next.products[0].code,'YZAAA');
  assert.equal(next.products[0].cost,90);
  assert.equal(next.products[0].optionName,'标准');
  assert.equal(cat.list().length,2);
  await assert.rejects(cat.scanBrowser({folder,files:files.slice(0,2)}),/保留原资料/);
});

test('容量、海报、同图改名不拆分；独立网络版本不串图',async t=>{
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  const cat=new PhaseCatalog(db,'network'),folder='户外摄像机';
  const {entry}=await picture(folder);
  const files=['wifi','4g','32GB','64GB','海报5MP'].map(stem=>({...entry,hash:digest(stem),path:folder+'/SKU/'+stem+'.jpg'}));
  assert.equal((await cat.scanBrowser({folder,files:files.slice(2)})).products.length,1);
  assert.equal((await cat.scanBrowser({folder,files:files.map(v=>({...v,hash:entry.hash}))})).products.length,1);
  const {products}=await cat.scanBrowser({folder,files});
  assert.deepEqual(products.map(p=>p.optionName),['WiFi','4G']);
  assert.ok(!products[1].assets.some(a=>a.path.includes('wifi')));
});
