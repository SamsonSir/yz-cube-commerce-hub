import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { PhaseCatalog } from '../src/cockpit-phase-catalog';
import { simulationAi, type CommerceAi } from '../src/cockpit-phase-ai';
import { PhotoScanJobs } from '../src/cockpit-catalog-photo-jobs';
import { digest } from '../src/cockpit-catalog';
import type { PhotoReading } from '../src/cockpit-commerce-types';

async function sample(folder:string, name:string, width = 48) {
  const data = await sharp({create:{width,height:42,channels:3,background:'#ffffff'}}).png().toBuffer();
  const preview = 'data:image/webp;base64,' + (await sharp(data).webp().toBuffer()).toString('base64');
  return { file:{path:folder+'/'+name,hash:digest(data),size:data.length,preview}, data };
}
const single: PhotoReading = {kind:'single',specs:['32GB'],subject:'内存卡',confidence:99};

test('H rescan upgrades a stale selling decision and a rejected directory white, then reuses the approved original',async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const shop = 'upgrade', folder = 'YZ32SD（32GB内存卡）';
  const original = await sample(folder,'白底图/SKU-32GB SD CARD-01.png');
  let classified = 0, checked = 0, generated = 0;
  const ai: CommerceAi = {...simulationAi,
    async classifyAsset() {classified++;return {...single,confidence:80};},
    async checkWhite(bytes,source) {
      checked++; assert.deepEqual(bytes,original.data); assert.equal(source,undefined);
    },
    async whiteBackground() {generated++;return original.data;},
  };
  const catalog = new PhaseCatalog(db,shop,undefined,undefined,ai,true);
  const input = {folder,files:[original.file]};
  // Write precisely the unversioned records stored by G.
  db.put('phase-photo-reading/'+shop,original.file.hash,{...single,kind:'selling'});
  db.put('phase-photo-white/'+shop,original.file.hash,{ok:false,reason:'白底图上仍有其他品牌标志'});
  const {products:[product]} = await catalog.scanBrowser(input);
  const jobs = new PhotoScanJobs(db,shop);
  await jobs.next(catalog,true);
  assert.equal(jobs.progress()[0].originals[0]?.hash,original.file.hash);
  await catalog.saveOriginal(original.file.hash,original.data.toString('base64'));
  while (await jobs.next(catalog,true)) {}
  assert.deepEqual([classified,checked,generated],[1,1,0]);
  assert.equal(catalog.detail(product.id).thumbnail?.hash,original.file.hash);
  assert.equal(catalog.detail(product.id).thumbnail?.whiteVerified,true);
  await catalog.scanBrowser(input);
  while (await jobs.next(catalog,true)) {}
  assert.deepEqual([classified,checked,generated],[1,1,0]);
});

test('H rescan keeps accepted generated and directory whites, manual uses and manually selected sources without classifying them again',async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const shop = 'kept', folder = 'YZQ700（摄像头）';
  const shot = await sample(folder,'SKU/Q7.png');
  const note = await sample(folder,'其他.png',49);
  const direct = await sample(folder,'白底图/正面.png',50);
  let classified = 0, checked = 0, generated = 0;
  const ai: CommerceAi = {...simulationAi,
    async classifyAsset() {classified++; return {...single,specs:[],subject:'摄像头'};},
    async checkWhite() {checked++;},
    async whiteBackground() {generated++;return Buffer.from(await sharp(shot.data).jpeg().toBuffer());},
  };
  const cat = new PhaseCatalog(db,shop,undefined,undefined,ai,true);
  const input = {folder,files:[shot.file,note.file,direct.file]};
  const {products:[p]} = await cat.scanBrowser(input);
  await cat.saveOriginal(shot.file.hash,shot.data.toString('base64'));
  await cat.saveOriginal(direct.file.hash,direct.data.toString('base64'));
  const reading = {kind:'single',confidence:99,specs:[],subject:'摄像头'};
  db.put('phase-photo-reading/'+shop,shot.file.hash,reading);
  const specific = cat.product(p.id);
  Object.assign(specific.assets.find(a=>a.hash===shot.file.hash)!,reading,{classification:'planner'});
  cat.putProduct(specific);
  await cat.edit(p.id,{version:cat.detail(p.id).version,fields:{photoSourceHash:shot.file.hash}});
  cat.setAssetUse(p.id,{hash:note.file.hash,kind:'parameters',version:cat.detail(p.id).version});
  const approved = await cat.white(p.id);
  db.put('phase-photo-reading/'+shop,direct.file.hash,reading);
  db.put('phase-photo-white/'+shop,direct.file.hash,{ok:true});
  await cat.scanBrowser(input);
  const jobs = new PhotoScanJobs(db,shop);
  while (await jobs.next(cat,true)) {}
  assert.equal(cat.detail(p.id).thumbnail?.hash,approved.thumbnail?.hash);
  assert.equal(cat.detail(p.id).photoSource?.hash,shot.file.hash);
  assert.equal(cat.detail(p.id).assets.find(a=>a.hash===note.file.hash)?.manualKind,'parameters');
  assert.deepEqual([classified,checked,generated],[0,0,1]);
});

test('a changed source gets its own inspection; only a rejected directory original goes through cutout',async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const shop = 'changed', folder = 'YZSC28-G（SC28 三镜头 4G）';
  const first = await sample(folder,'白底图/4G.png',58);
  const changed = await sample(folder,'白底图/4G.png',61);
  const checks:string[] = [], cuts:string[] = [], reads:string[] = [];
  const ai:CommerceAi = {...simulationAi,
    async classifyAsset(asset) {
      reads.push(asset.hash);
      return {kind:'single',specs:['4G'],confidence:94,subject:'摄像头'};
    },
    async checkWhite(bytes, source) {
      assert.equal(source,undefined);
      checks.push(digest(bytes));
      if (digest(bytes) === first.file.hash) throw Error('白底图上仍有叠加文字');
    },
    async whiteBackground(bytes) {
      cuts.push(digest(bytes));
      return sharp(bytes).jpeg().toBuffer();
    },
  };
  const cat = new PhaseCatalog(db,shop,undefined,undefined,ai,true);
  const jobs = new PhotoScanJobs(db,shop);
  for (const shot of [first,first,changed]) {
    const {products:[p]} = await cat.scanBrowser({folder,files:[shot.file]});
    await cat.saveOriginal(shot.file.hash,shot.data.toString('base64'));
    while (await jobs.next(cat,true)) {}
    assert.equal(jobs.progress()[0].failures.length,0);
    const thumbnail = cat.detail(p.id).thumbnail;
    if (shot === changed) assert.equal(thumbnail?.hash,changed.file.hash);
    else assert.equal(thumbnail?.cutoutSource?.hash,first.file.hash);
  }
  assert.deepEqual(checks,[first.file.hash,changed.file.hash]);
  assert.deepEqual(cuts,[first.file.hash]);
  assert.deepEqual(reads,[first.file.hash,changed.file.hash]);
});

test('a manually chosen source without a finished cutout remains selected through the H upgrade',async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const shop = 'picked', folder = 'YZSC28-W（SC28 三镜头 WiFi）';
  const chosen = await sample(folder,'SKU/SC28.png');
  let reads = 0;
  const cat = new PhaseCatalog(db,shop,undefined,undefined,{
    ...simulationAi, async classifyAsset() { reads++;throw Error('manual selection was reclassified'); },
    async chooseSource() { throw Error('manual selection was reranked'); },
  },true);
  const reading = {kind:'single' as const,specs:['WiFi'],confidence:96,subject:'摄像头'};
  db.put('phase-photo-reading/'+shop,chosen.file.hash,reading);
  const input = {folder,files:[chosen.file]};
  const {products:[p]} = await cat.scanBrowser(input);
  await cat.edit(p.id,{version:cat.detail(p.id).version,fields:{photoSourceHash:chosen.file.hash}});
  await cat.scanBrowser(input);
  await cat.classifyAsset(chosen.file.hash,true);
  assert.equal(reads,0);
  assert.equal(cat.detail(p.id).photoSource?.hash,chosen.file.hash);
});

test('the unresolved 2MP sibling upgrades its bundle cache without paying to inspect the proven 3MP source',async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const shop = 'siblings',folder = 'YZTKR2、YZTKR3（太空人2MP、3MP）';
  const two = await sample(folder,'SKU图/2mp.png',66);
  const three = await sample(folder,'SKU图/MP3.png',67);
  const input = {folder,files:[two.file,three.file]};
  const reads:string[] = [], cuts:string[] = [];
  const oldThree: PhotoReading = {kind:'single',confidence:97,specs:['3MP'],subject:'摄像头'};
  db.put('phase-photo-reading/'+shop,three.file.hash,oldThree);
  db.put('phase-photo-reading/'+shop,two.file.hash,{...oldThree,kind:'bundle',specs:['2MP']});
  const cat = new PhaseCatalog(db,shop,undefined,undefined,{...simulationAi,
    async classifyAsset(asset) {reads.push(asset.hash); return {...oldThree,specs:['2MP']};},
    async whiteBackground(bytes) {cuts.push(digest(bytes));return sharp(bytes).jpeg().toBuffer();},
  },true);
  const {products:[model2,model3]} = await cat.scanBrowser(input);
  await cat.saveOriginal(three.file.hash,three.data.toString('base64'));
  const ready = await cat.white(model3.id);
  await cat.scanBrowser(input);
  await cat.saveOriginal(two.file.hash,two.data.toString('base64'));
  const jobs = new PhotoScanJobs(db,shop);
  while (await jobs.next(cat,true)) {}
  assert.deepEqual(jobs.progress()[0].failures,[]);
  assert.deepEqual(reads,[two.file.hash]);
  assert.deepEqual(cuts,[three.file.hash,two.file.hash]);
  assert.equal(cat.detail(model3.id).thumbnail?.hash,ready.thumbnail?.hash);
  assert.equal(cat.detail(model2.id).thumbnail?.cutoutSource?.hash,two.file.hash);
});
