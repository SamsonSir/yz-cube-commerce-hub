import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { PhaseCatalog } from '../src/cockpit-phase-catalog';
import { simulationAi } from '../src/cockpit-phase-ai';
import { digest } from '../src/cockpit-catalog';
import type { PhotoReading } from '../src/cockpit-commerce-types';

async function picture(folder: string, name: string, n: number) {
  const original = await sharp({create:{width:40 + n, height:48,channels:3,background:'#afbec1'}}).png().toBuffer();
  const preview = 'data:image/webp;base64,' + (await sharp(original).webp().toBuffer()).toString('base64');
  return { file:{path:folder + '/' + name,hash:digest(original),size:original.length,preview}, original };
}

test('scan uses visual groups and the persisted reading; manual use survives a rescan', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const folder = 'YZQ700（Q7 摄像头）';
  const entries = await Promise.all(['白底图/Q7.png','套餐.png','白底图/参数.png','大促.png','SKU/正面.png','备选.png']
    .map((path,i) => picture(folder,path,i)));
  let reads = 0, checks = 0;
  const kinds = ['selling','bundle','parameters','unrelated','single','single'] as const;
  const ai = {...simulationAi,
    async classifyAsset(a: {hash:string}):Promise<PhotoReading> {
      reads++;
      return {kind:kinds[entries.findIndex(e => e.file.hash === a.hash)],subject:'摄像头',specs:[],confidence:98};
    },
    async checkWhite() { checks++; },
  };
  const cat = new PhaseCatalog(db,'photo-a',undefined,undefined,ai,true);
  const body = {folder,files:entries.map(e => e.file)};
  const [p] = (await cat.scanBrowser(body)).products;
  await assert.rejects(cat.white(p.id), /分类|确认单品图/);
  for (const e of entries) await cat.classifyAsset(e.file.hash,true);
  const groups = () => cat.detail(p.id).assets.map(a => a.group);
  assert.deepEqual(groups(),['详情图','SKU 规格图','详情图','未使用','主图候选','主图候选']);
  assert.equal(checks,0,'a collage or spec table in a white folder cannot become an approved white');
  assert.equal(cat.detail(p.id).photoCandidates[0]?.path, entries[4].file.path);
  const unused = entries[3].file;
  cat.setAssetUse(p.id,{hash:unused.hash,kind:'parameters',version:cat.detail(p.id).version});
  await cat.scanBrowser(body);
  const resumed = new PhaseCatalog(db,'photo-a',undefined,undefined,ai,true);
  for (const e of entries) await resumed.classifyAsset(e.file.hash,true);
  assert.equal(reads,entries.length);
  assert.equal(resumed.detail(p.id).assets.find(a => a.hash === unused.hash)?.group,'详情图');
  await resumed.saveOriginal(entries[4].file.hash,entries[4].original.toString('base64'));
  const ready = await resumed.finishPhotos(p.id,true);
  assert.equal(ready.thumbnail?.whiteMethod,'cutout');
  assert.equal(ready.thumbnail?.cutoutSource?.hash,entries[4].file.hash);
  assert.equal((await resumed.finishPhotos(p.id,true)).thumbnail?.hash,ready.thumbnail?.hash);
  for (const e of entries) await resumed.saveOriginal(e.file.hash,e.original.toString('base64'));
  const prepared = await resumed.prepareImport(p.id,true,true);
  assert.equal(prepared.paramStatus,'confirmed');
  assert.equal(prepared.autoParameters,true);
  const raw=resumed.product(p.id);
  assert.equal(raw.paramStatus,'ai');
  assert.deepEqual(prepared.params,{...raw.params,...raw.proposedParams});
  assert.equal(resumed.forListing({...raw,name:'另一个型号'}).paramStatus,'ai');
  const withFiles=(names:string[])=>({...raw,assets:[...raw.assets,...names.map(name=>({
    source:'browser',path:folder+'/'+name,hash:name,group:'详情图' as const,
  }))]});
  assert.equal(resumed.forListing(withFiles(['WiFi.jpg','64GB.jpg'])).paramStatus,'confirmed');
  assert.equal(resumed.forListing(withFiles(['WiFi.jpg','4G.jpg'])).paramStatus,'ai');
  assert.equal(resumed.forListing(withFiles(['V380/a.png','爱加/b.png'])).paramStatus,'ai');
  const key=Object.keys(raw.proposedParams!)[0];
  const conflict={...raw,parameterEvidence:{...raw.parameterEvidence,[key]:[
    ...raw.parameterEvidence![key],{source:'规格文件' as const,value:'不同值'}
  ]}};
  assert.equal(resumed.forListing(conflict).paramStatus,'ai');
  assert.equal(resumed.forListing({...raw,assets:raw.assets.filter(a=>a.hash!==raw.photoSourceHash)}).paramStatus,'ai');
  assert.equal(resumed.forListing({...raw,assets:raw.assets.map(a=>({...a,confidence:50}))}).paramStatus,'ai');
  assert.deepEqual(prepared.points,ready.points);
  assert.equal((await resumed.prepareImport(p.id,true,true)).version,prepared.version);
});

test('variant ownership combines OCR and file evidence for capacities, networks and resolutions', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const labels = new Map<string,string>();
  const cat = new PhaseCatalog(db,'variants',undefined,undefined,{...simulationAi,
    async classifyAsset(a) {
      return {kind:labels.has(a.hash) ? 'single' : 'parameters',specs:labels.has(a.hash) ? [labels.get(a.hash)!] : [],
        confidence:99,subject:a.path.includes('内存卡') ? '内存卡' : '摄像头'};
    },async checkWhite() {},
  });
  const families:[string,string[]][] = [
    ['内存卡YZ16SD、YZ32SD、YZ64SD、YZ128SD',['16GB','32GB','64GB','128GB']],
    ['YZSC28-W、YZSC28-G（SC28三镜头WiFi、4G）',['WiFi','4G']],
    ['YZTKR2、YZTKR3（太空人2MP、3MP）',['2MP','3MP']],
  ];
  let seed = 0;
  for (const [family,specs] of families) {
    const photos = await Promise.all(specs.map((v,i) => picture(family,'白底图/' + (i%2 ? v : '样图' + i) + '.png',seed++)));
    const shared = await picture(family,'详情/参数表.png',seed++);
    photos.forEach((e,i) => labels.set(e.file.hash,specs[i]));
    const files = [...photos,shared].map(e => e.file);
    const {products} = await cat.scanBrowser({folder:family,files});
    assert.equal(products.length,specs.length);
    for (const e of photos) await cat.saveOriginal(e.file.hash,e.original.toString('base64'));
    for (const f of files) await cat.classifyAsset(f.hash,true);
    for (const [index,p] of products.entries()) {
      const detail = cat.detail(p.id);
      assert.deepEqual(detail.assets.map(a => a.hash).sort(),[photos[index].file.hash,shared.file.hash].sort());
      assert.equal(detail.thumbnail?.hash,photos[index].file.hash);
      assert.equal(detail.thumbnail?.group,'白底图');
    }
  }
});

test('an accessory with only a bundle or a standalone camera has no source or thumbnail', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const folder = 'YZUPS01（备用电源）';
  const data = await Promise.all(['SKU/主机+UPS.png','白底图/枪球.png'].map((v,i) => picture(folder,v,i)));
  let cutouts = 0;
  const cat = new PhaseCatalog(db,'accessory',undefined,undefined,{...simulationAi,async classifyAsset(a) {
    return {kind:a.path.includes('+') ? 'bundle' : 'single',specs:[],confidence:99,subject:'摄像头'};
  },async whiteBackground() {cutouts++; return Buffer.alloc(0);}});
  const [p] = (await cat.scanBrowser({folder,files:data.map(v => v.file)})).products;
  for (const e of data) await cat.classifyAsset(e.file.hash,true);
  const detail = cat.detail(p.id);
  assert.deepEqual(detail.photoCandidates,[]);
  assert.equal(detail.thumbnail,null);
  assert.ok(detail.states.includes('缺单品图'));
  await assert.rejects(cat.finishPhotos(p.id,true),/缺单品图/);
  assert.equal(cutouts,0);
});

test('OCR can reassign a mislabeled file to its actual variant; an ambiguous shortlist has no catalog thumbnail', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const family = 'YZSC28-W、YZSC28-G（SC28三镜头WiFi、4G）';
  const pics = await Promise.all(['SKU/WiFi.png','SKU/另一个角度.png'].map((v,i) => picture(family,v,i)));
  const cat = new PhaseCatalog(db,'ocr',undefined,undefined,{...simulationAi,async classifyAsset() {
    return {kind:'single',specs:['4G'],confidence:99,subject:'摄像头'};
  },async chooseSource() {throw new Error('源图不是产品单品图，请更换原图');}});
  const {products:[wifi,sim]} = await cat.scanBrowser({folder:family,files:pics.map(v => v.file)});
  for (const f of pics) await cat.classifyAsset(f.file.hash,true);
  assert.deepEqual(cat.detail(wifi.id).assets,[]);
  assert.equal(cat.detail(sim.id).photoCandidates.length,2);
  await assert.rejects(cat.finishPhotos(sim.id,true),/原图/);
  assert.equal(cat.list().find(p => p.id === sim.id)?.thumbnail,null);
});

test('a package image is used only for one completely named first-tier package', async t => {
  const { priceGrid,defaultPricing } = await import('../src/cockpit-phase-price');
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const cat = new PhaseCatalog(db,'package');
  const host = 'YZQ70（网络相机）', cable = 'YZC30（延长线）';
  const photo = await picture(host,'SKU/主机+延长线.png',1);
  const [main] = (await cat.scanBrowser({folder:host,files:[photo.file]})).products;
  const [part] = (await cat.scanBrowser({folder:cable,files:[]})).products;
  const input = {mains:[main.id],accessories:[part.id]};
  const grid = () => priceGrid(cat.products(),input,defaultPricing,[],[]);
  assert.deepEqual(grid().tiers[0].options.map(v => v.image),['',photo.file.hash]);
  const similar = await picture(host,'近照/主机+延长线.png',2);
  await cat.scanBrowser({folder:host,files:[photo.file,similar.file]});
  assert.deepEqual(grid().tiers[0].options.map(v => v.image),['','']);
});

test('existing whites from either import path are checked on original pixels and cache content decisions', async t => {
  const {mkdtemp,mkdir,writeFile,rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {BrowserOriginalsRequired} = await import('../src/cockpit-browser-originals');
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const folder = 'YZQ70（摄像头）';
  const e = await picture(folder,'白底图/相机.png',8);
  let checks = 0, reads = 0;
  const ai = {...simulationAi,async checkWhite(image:Buffer) {
    checks++;
    assert.equal(digest(image),e.file.hash);
  },async classifyAsset() { reads++; return {kind:'single' as const,specs:[],confidence:100,subject:'摄像头'}; }};
  const browser = new PhaseCatalog(db,'browser',undefined,undefined,ai);
  const [p] = (await browser.scanBrowser({folder,files:[e.file]})).products;
  await assert.rejects(browser.classifyAsset(e.file.hash,true),BrowserOriginalsRequired);
  assert.ok(!browser.detail(p.id).assets.some(a => a.group === '白底图'));
  await browser.saveOriginal(e.file.hash,e.original.toString('base64'));
  await browser.classifyAsset(e.file.hash,true);
  assert.equal(browser.detail(p.id).thumbnail?.whiteVerified,true);
  await browser.classifyAsset(e.file.hash,true);
  assert.deepEqual([reads,checks],[1,1]);

  const root = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(),'commerce-photo-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const originalConfig = process.env.COCKPIT_ASSET_SOURCES;
  t.after(() => {
    if (originalConfig === undefined) delete process.env.COCKPIT_ASSET_SOURCES;
    else process.env.COCKPIT_ASSET_SOURCES = originalConfig;
  });
  process.env.COCKPIT_ASSET_SOURCES = JSON.stringify([{id:'test-mount',root}]);
  await mkdir(join(root,folder,'白底图'),{recursive:true});
  await writeFile(join(root,e.file.path),e.original);
  const mount = new PhaseCatalog(db,'mount',undefined,undefined,ai);
  const [mounted] = (await mount.scan('test-mount',folder)).products;
  await mount.classifyAsset(e.file.hash,true);
  assert.equal(mount.detail(mounted.id).thumbnail?.whiteVerified,true);
  assert.deepEqual([reads,checks],[2,2]);
});

test('未配置识图时只按规则整理，启用模型后复扫会看图并替换规则结果', async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const folder = 'YZG210（摄像头）';
  const shot = await picture(folder, 'SKU/YZG210.png', 10);
  const input = {folder, files:[shot.file]};
  let calls = 0;
  const ai = {...simulationAi,
    async classifyAsset():Promise<PhotoReading> {
      calls++;
      return {kind:'selling', specs:[], confidence:93, subject:'摄像头'};
    },
    async whiteBackground():Promise<Buffer> { throw Error('本样本不应进入抠图'); },
  };
  const rules = new PhaseCatalog(db,'shop',undefined,undefined,ai,false);
  const [product] = (await rules.scanBrowser(input)).products;
  await rules.classifyAsset(shot.file.hash,false);
  await rules.finishPhotos(product.id,false);
  assert.equal(rules.detail(product.id).assets[0].classification,'rules');
  assert.equal(calls,0);
  const configured = new PhaseCatalog(db,'shop',undefined,undefined,ai,true);
  await configured.scanBrowser(input);
  await configured.classifyAsset(shot.file.hash,true);
  const detail = configured.detail(product.id);
  assert.equal(detail.assets[0].classification,'planner');
  assert.equal(detail.assets[0].group,'详情图');
  assert.equal(detail.thumbnail,null);
  assert.equal(calls,1);
});

test('没有单品图时只提取对应规格的完整主体，保留原始用途并复用已通过的白底图',async t=>{
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  const folder='便携设备AX21黑色+AX22灰色';
  let checks=0;
  const cat=new PhaseCatalog(db,'cards',undefined,undefined,{...simulationAi,
    async chooseCardSubject(product,card,source,crops){
      checks++;
      assert.equal(card,source);
      assert.equal(crops.length,1);
      assert.equal((await sharp(crops[0]).metadata()).width,800);
      return product.optionName==='AX21'?0:null;
    }});
  const files=await Promise.all(['黑色款','灰色款'].map(async(label,i)=>{
    const raw=await sharp(Buffer.from('<svg width="400" height="400"><rect width="400" height="400" fill="white"/><rect x="55" y="110" width="290" height="158" rx="20" fill="'+(i?'#666':'#222')+'"/><rect x="260" y="300" width="100" height="80" fill="red"/></svg>')).png().toBuffer();
    const hash=digest(raw);
    db.put('phase-original/cards',hash,raw.toString('base64'));
    db.put('phase-photo-reading/cards',hash,{kind:'selling',confidence:98,hasOverlay:true});
    return {path:folder+'/SKU图/'+label+'.png',hash,size:raw.length,preview:'data:image/webp;base64,'+(await sharp(raw).resize(120).webp().toBuffer()).toString('base64')};
  }));
  const [a,b]=(await cat.scanBrowser({folder,files})).products;
  const item=await cat.finishPhotos(a.id,true);
  assert.equal(item.thumbnail?.group,'白底图');
  assert.equal(item.thumbnail?.cutoutSource?.hash,files[0].hash);
  assert.equal(item.assets.find(v=>v.hash===files[0].hash)?.kind,'selling');
  assert.equal(item.photoCandidates.length,0);
  await cat.scanBrowser({folder,files});
  await cat.finishPhotos(a.id,true);
  assert.equal(checks,1);
  await assert.rejects(cat.finishPhotos(b.id,true),/遮挡|核实/);
  assert.equal(cat.detail(b.id).thumbnail,null);
  cat.setAssetUse(a.id,{hash:files[0].hash,version:cat.detail(a.id).version,kind:'unrelated'});
  assert.equal(cat.detail(a.id).thumbnail,null);
});

test('拒绝遮挡主体的赠品标签与并排双商品，分款对比图只提供候选',async()=>{
  const {cardSubjects}=await import('../src/cockpit-catalog-isolate');
  const card=async (extra:string)=>sharp(Buffer.from('<svg width="500" height="500"><rect width="500" height="500" fill="white"/><rect x="60" y="60" width="380" height="130" fill="#333"/>'+extra+'</svg>')).png().toBuffer();
  const obscured=await card('<rect x="360" y="150" width="100" height="80" fill="red"/>');
  assert.equal((await cardSubjects(obscured)).length,0);
  const pair=await card('<rect x="60" y="310" width="380" height="130" fill="#555"/>');
  assert.equal((await cardSubjects(pair)).length,0);
  assert.equal((await cardSubjects(pair,true)).length,2);
});
