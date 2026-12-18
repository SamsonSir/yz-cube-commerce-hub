import assert from 'node:assert/strict';
import { test } from 'node:test';
import { photoSources, specAffinity } from '../src/cockpit-catalog-photos';
import type { Asset, Product } from '../src/cockpit-commerce-types';

function shot(path:string, specs:string[], hasOverlay:boolean):Asset {
  return {path, hash:path, source:'browser', group:'主图候选', classification:'planner',
    kind:'single', confidence:92, specs, hasOverlay};
}
function camera(optionName:string, assets:Asset[]):Product {
  return {code:'YZTEST', name:'太空人 '+optionName, optionName, assets, family:'太空人', category:'室内监控',
    role:'主商品', tags:[], cost:null, price:null, weight:null, dimensions:'', params:{}, points:[],
    packing:[], removed:[], edited:[]};
}
test('叠规格字的单机进入候选，同规格干净图优先，其他规格不参与', () => {
  const marked = shot('SKU图/2mp.png',['2MP'],true);
  const clean = shot('主图/正面.png',['2MP'],false);
  const wrong = shot('SKU图/MP3.png',['3MP'],false);
  const p = camera('2MP',[marked,wrong,clean]);
  assert.deepEqual(photoSources(p).map(v=>v.asset.path),[clean.path,marked.path]);
  p.assets = [marked,wrong];
  assert.deepEqual(photoSources(p).map(v=>v.asset.path),[marked.path]);
});
test('2mp 与 MP3 规格名对称，画面规格优先于反写的文件名', () => {
  for (const size of [2,3]) {
    const p = camera(size+'MP',[]);
    const matching = shot('SKU图/MP'+size+'.png',[],true);
    const wrong = shot('SKU图/MP'+(5-size)+'.png',[],true);
    assert.equal(specAffinity(p,matching),1);
    assert.equal(specAffinity(p,wrong),-1);
    assert.equal(specAffinity(p,{...wrong,specs:[size+'MP']}),1);
    p.assets = [matching,wrong];
    assert.equal(photoSources(p)[0].exact,true);
  }
});

test('带 4G 角标的低把握主机需二次看图，补传原图后沿用选择', async t => {
  const sharp = (await import('sharp')).default;
  const {CommerceStore} = await import('../src/cockpit-catalog-store');
  const {PhaseCatalog} = await import('../src/cockpit-phase-catalog');
  const {simulationAi} = await import('../src/cockpit-phase-ai');
  const {digest} = await import('../src/cockpit-catalog');
  const {BrowserOriginalsRequired} = await import('../src/cockpit-browser-originals');
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const family = 'YZSC28-W、YZSC28-G（SC28三镜头WiFi、4G）';
  const bytes = await sharp({create:{width:60,height:45,channels:3,background:'white'}}).png().toBuffer();
  const file = {path:family+'/sku/4g.jpg',size:bytes.length,hash:digest(bytes),
    preview:'data:image/webp;base64,'+(await sharp(bytes).webp().toBuffer()).toString('base64')};
  let choices = 0, cuts = 0;
  const catalog = new PhaseCatalog(db,'ph',undefined,undefined,{...simulationAi,
    async classifyAsset() { return {kind:'single',specs:['4G'],subject:'摄像头',hasOverlay:true,confidence:78}; },
    async chooseSource(_p,shortlist) {
      choices++;
      assert.deepEqual(shortlist.map(a=>a.hash),[file.hash]);
      return file.hash;
    },
    async whiteBackground() { cuts++; return bytes; },
  },true);
  const {products:[wifi,cellular]} = await catalog.scanBrowser({folder:family,files:[file]});
  await catalog.classifyAsset(file.hash,true);
  assert.deepEqual(catalog.detail(wifi.id).photoCandidates,[]);
  await assert.rejects(catalog.finishPhotos(cellular.id,true),BrowserOriginalsRequired);
  assert.deepEqual([choices,cuts],[1,0]);
  await catalog.saveOriginal(file.hash,bytes.toString('base64'));
  assert.equal((await catalog.finishPhotos(cellular.id,true)).photoSource?.hash,file.hash);
  assert.deepEqual([choices,cuts],[1,1]);
});

test('5米 Type-C 只有组合图、两件 16GB 内存卡只有其他容量图时仍缺单品图', () => {
  const cable = {...camera('5米',[]),role:'配件' as const,name:'5米 Type-C 延长线',category:'延长线'};
  cable.assets = [{...shot('SKU图/太空人+线.jpg',[],false),kind:'bundle'}];
  assert.deepEqual(photoSources(cable),[]);
  for (const code of ['16GB-A','16GB-B']) {
    const card = {...camera('16GB',[]),code,role:'配件' as const,name:'16GB 内存卡',category:'内存卡'};
    card.assets = [shot('白底图/SKU-64GB SD CARD-02.jpg',['64GB'],false)];
    assert.deepEqual(photoSources(card),[]);
  }
});
