import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as xlsx from '@e965/xlsx';
import { PhaseCatalog } from '../src/cockpit-phase-catalog';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { simulationAi } from '../src/cockpit-phase-ai';
import { priceGrid } from '../src/cockpit-phase-price';
import { packageDimensions, shippingWeight, extractParameterRows, parameterDocument } from '../src/cockpit-catalog-parameters';
import type { ParameterPlanner } from '../src/cockpit-catalog-parameters';
import sharp from 'sharp';

const folder = 'YZ3CSC28-W、YZ3CSC28-G（SC28三镜头WiFi、4G）';
const codes = ['YZ3CSC28-W','YZ3CSC28-G'];
const book = xlsx.utils.book_new();
xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet([
  ['供应商规格书'],['厂家名称','某某有限公司'],['规格',...codes],['分辨率','2MP','3MP'],['外箱尺寸','50 cm'],
]),'技术');
xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet([
  ['报价','FOB','$23.50'],['MOQ','500'],['付款条件','预付'],['交期','15 天']
]),'报价');
const data:Buffer = xlsx.write(book,{type:'buffer',bookType:'xlsx'});
const file = {path:folder+'/规格.xlsx',data:data.toString('base64')};

test('supplier workbook reads every sheet, isolates models and logistics, rejects commercial fields and refreshes legacy parameters once',async t => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  let calls = 0;
  const extract:ParameterPlanner = async (doc,targets) => {
    calls++;
    assert.deepEqual(doc.sheets.map(s=>s.name),['技术','报价']);
    assert.equal(doc.sheets[1].rows.at(-1)?.[1],'15 天');
    assert.deepEqual(targets.map(t=>t.code),codes);
    return codes.map((code,i)=>({code,fields:{分辨率:i ? '3MP':'2MP',外箱尺寸:'50 cm',
      '__EMPTY_1':'FOB', 供应商:'某某', MOQ:'500',付款条件:'预付',交期:'15 天',备注:'机密',unknown:'$23.50'}}));
  };
  const cat = new PhaseCatalog(db,'test',undefined,undefined,{...simulationAi,parameterFile:extract},true);
  await cat.scanBrowser({folder,files:[]});
  const dirty = cat.product(codes[0]);
  dirty.params = {__EMPTY_1:'供应商',FOB:'$23.50',旧参数:'多余'};
  dirty.parameterSources = {__EMPTY_1:'规格文件',FOB:'规格文件',旧参数:'规格文件'};
  cat.putProduct(dirty);
  const editable = cat.detail(codes[1]);
  cat.edit(editable.id,{version:editable.version,fields:{params:{分辨率:'人工确认结果'}}});
  const first = await cat.scanBrowser({folder,files:[file]});
  assert.deepEqual(first.products[0].params,{分辨率:'2MP'});
  assert.deepEqual(first.products[0].logisticsReference,{外箱尺寸:'50 cm'});
  assert.deepEqual(first.products[1].params,{分辨率:'人工确认结果'});
  assert.equal(first.products[1].paramStatus,'pending');
  assert.deepEqual(first.products[1].parameterEvidence.分辨率,[{source:'规格文件',value:'3MP'}]);
  const second = await cat.scanBrowser({folder,files:[file]});
  assert.deepEqual(second,first);
  assert.equal(calls,1);
});

test('unconfigured planner requires regular two-column tables and routes model sections without contaminating siblings',async t => {
  const db = new CommerceStore(':memory:');
  t.after(()=>db.close());
  const cat = new PhaseCatalog(db,'test');
  const {products} = await cat.scanBrowser({folder,files:[file]});
  assert.ok(products.every(p=>!Object.keys(p.params).length && p.scanNotes.some(n=>n.includes('参数文件需人工核对'))));
  const document = await parameterDocument('规格.txt',Buffer.from('型号：WiFi\n分辨率：2MP\n型号：4G\n分辨率：3MP\n交期：15 天\nFOB：23.5'));
  const reading = await extractParameterRows(document,codes.map((code,i)=>({code,name:i?'SC28 4G':'SC28 WiFi'})));
  assert.deepEqual(reading,{needsReview:false,rows:[{编码:codes[0],分辨率:'2MP'},{编码:codes[1],分辨率:'3MP'}]});
});

test('file wins over parameter chart, single-product image and existing link while each conflicting value stays selectable',async t => {
  const db = new CommerceStore(':memory:');
  t.after(()=>db.close());
  const raw = await sharp({create:{width:20,height:20,channels:3,background:'white'}}).png().toBuffer();
  const cat = new PhaseCatalog(db,'test',undefined,async()=>raw,{
    ...simulationAi,
    async parameters(){return {product:{resolution:'1080P'}, tables:[{resolution:'2K'}]};},
  },false,()=>({resolution:'720P',连接:'USB'}));
  const scan = await cat.scanBrowser({folder,files:[
    {path:folder+'/参数.txt',data:Buffer.from('分辨率：4K').toString('base64')},
  ]});
  const p = cat.product(scan.products[0].id);
  p.assets = [{group:'主图候选',kind:'single',classification:'planner',source:'catalog-generated',hash:'photo',path:'sku/wifi.png',confidence:100}];
  cat.putProduct(p);
  db.put('phase-image/test','photo',raw.toString('base64'));
  const result = await cat.recognize(p.code);
  assert.deepEqual(result.proposedParams,{分辨率:'4K',连接:'USB'});
  assert.deepEqual(result.proposedParameterSources,{分辨率:'规格文件',连接:'店铺已有链接'});
  assert.deepEqual(result.parameterEvidence.分辨率.map(v=>v.value),['4K','720P','1080P','2K']);
  const [chosen] = cat.confirm({items:[{id:p.code,version:result.version,params:{分辨率:'2K'}}]});
  assert.equal(chosen.parameterSources.分辨率,'参数图');
  const again = await cat.scanBrowser({folder,files:[{path:folder+'/参数.txt',data:Buffer.from('分辨率：4K').toString('base64')}]});
  assert.equal(again.products[0].params.分辨率,'2K');
  assert.equal(again.products[0].paramStatus,'confirmed');
});

test('company 功能表 fills every catalog product by code, keeps business rows out and settles without manual entry',async t => {
  const db = new CommerceStore(':memory:');
  t.after(()=>db.close());
  const planner:ParameterPlanner = async () => { throw Error('a product matrix needs no model'); };
  const cat = new PhaseCatalog(db,'test',undefined,undefined,{...simulationAi,parameterFile:planner},true);
  await cat.scanBrowser({folder,files:[]});
  const table = (wifiChip:string) => {
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet([
      ['颜值立方  监控产品功能表'],
      ['产品','图片','=DISPIMG("ID_1",1)','','',''],
      ['','型号','SC28-W','SC28-G','SC02-G','XX99'],
      ['','商品编码','YZ3CSC28-W','yz3csc28-g','未采','YZ3CXX99WI'],
      ['','商品名称','3C-V380三镜头球机-WIFI','3C-V380三镜头球机-4G','',''],
      ['产品配置','芯片',wifiChip,wifiChip+'-4G','',''],
      ['','网络协议','Wi-Fi无线传输','LTE4G 网络\nLTE-FDD:B1/3','',''],
      ['功能项','语音对讲','√','√','√','√'],
      ['','支持蓝牙链接','×','×','',''],
      ['','双光夜视\n（功能解释：白天是彩色画面）','是','是','',''],
      ['产品包装','外盒尺寸/\n产品重量','长：21cm   宽：15.5cm\n重量：0.875kg','长：21cm\n重量：0.875kg','',''],
      ['','配件','防水四件套，螺丝套包，说明书。','防水四件套，电源。','',''],
      ['其他项','生产周期','7天','7天','',''],['','普/敏','普货','普货','',''],['','体积','0.007','0.007','',''],
      ['','重量','0.875','0.875','',''],['','价格','70','78','',''],['','海运（PH)','2.1','2.1','',''],['','空运(（PH)','12','12','',''],
    ]),'在采');
    return (xlsx.write(book,{type:'buffer',bookType:'xlsx'}) as Buffer).toString('base64');
  };
  const preview = await cat.importSheet({kind:'parameters',name:'功能表.xlsx',data:table('XM530'),preview:true});
  assert.deepEqual(preview.matched?.map(m=>m.code),codes);
  assert.deepEqual(preview.unmatched,['YZ3CXX99WI']);
  assert.deepEqual(cat.product(codes[0]).params,{});
  await cat.importSheet({kind:'parameters',name:'功能表.xlsx',data:table('XM530')});
  const wifi = cat.detail(codes[0]), cellular = cat.detail(codes[1]);
  assert.deepEqual(wifi.params,{芯片:'XM530',网络协议:'Wi-Fi无线传输',语音对讲:'支持',支持蓝牙链接:'不支持',双光夜视:'是'});
  assert.equal(cellular.params.网络协议,'LTE4G 网络；LTE-FDD:B1/3');
  assert.deepEqual(cat.product(codes[0]).packing,['防水四件套','螺丝套包','说明书']);
  assert.deepEqual(wifi.logisticsReference,{'外盒尺寸/产品重量':'长：21cm 宽：15.5cm；重量：0.875kg'});
  assert.equal(wifi.parameterSources.芯片,'功能表');
  assert.equal(wifi.paramStatus,'confirmed');
  assert.ok(!wifi.states.includes('参数待确认'));
  assert.equal(wifi.weight,0.875);
  const item=cat.product(codes[0]);
  assert.equal(item.weight,null);
  assert.equal(priceGrid([item],{mains:[item.code]}).rows[0].weight,0.875);
  const kit={...item,logisticsReference:{外盒全套包装重量:'330g',外箱重量:'13.6kg'}};
  assert.equal(shippingWeight(kit),0.33);
  assert.deepEqual(packageDimensions({...kit,logisticsReference:{...kit.logisticsReference,外盒尺寸:'159.5 × 95.5 × 53 mm'}}),
    {package_length:15.95,package_width:9.55,package_height:5.3});
  assert.equal(packageDimensions(item),undefined);
  const fullBox = {...item,logisticsReference:{'外盒尺寸/产品重量':'长：21cm；宽：15.5cm；高：21.5cm；重量：0.875kg'}};
  assert.deepEqual(packageDimensions(fullBox),{package_length:21,package_width:15.5,package_height:21.5});
  assert.equal(shippingWeight({...item,logisticsReference:{'外盒尺寸/产品重量':'长：21cm；重量：0.875kg；重量栏：0.6'}}),null);
  assert.equal(shippingWeight({...kit,weight:0.5}),0.5);
  assert.equal(shippingWeight({...kit,edited:['weight']}),null);
  assert.equal(shippingWeight({...kit,logisticsReference:{外箱重量:'13.6kg',裸机重量:'175g'}}),null);
  assert.equal(shippingWeight({...kit,logisticsReference:{外盒全套包装重量:'330g',单件包装重量:'300g'}}),null);
  assert.equal(shippingWeight({...kit,logisticsReference:{外盒全套包装重量:'330'}}),null);
  // A newer table replaces confirmed values; the operator's own edit is kept and asks for a look.
  cat.edit(cellular.id,{version:cellular.version,fields:{params:{...cellular.params,芯片:'人工核对'}}});
  await cat.importSheet({kind:'parameters',name:'功能表.xlsx',data:table('XM550')});
  assert.equal(cat.detail(codes[0]).params.芯片,'XM550');
  assert.equal(cat.detail(codes[0]).paramStatus,'confirmed');
  const edited = cat.detail(codes[1]);
  assert.equal(edited.params.芯片,'人工核对');
  assert.equal(edited.paramStatus,'pending');
  // A folder rescan with a supplier file does not remove the table's values.
  const rescan = await cat.scanBrowser({folder,files:[{path:folder+'/参数.txt',data:Buffer.from('分辨率：3MP').toString('base64')}]});
  assert.equal(rescan.products[0].params.芯片,'XM550');
  assert.equal(cat.detail(codes[0]).weight,0.875);
  const cleared=cat.clearParameterFile(codes[0],{source:'功能表',version:cat.detail(codes[0]).version});
  assert.equal(cleared.weight,null);
  await assert.rejects(cat.importSheet({kind:'parameters',name:'功能表.xlsx',data:table('XM550'),target:'YZ3CXX00'}));
});

test('供应商多型号目录按证据拆分，复扫更新包装，保留手改且不重复建档',async t=>{
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  const cat=new PhaseCatalog(db,'test');
  const folder='运动手表ZX21游泳+ZX22日常';
  const thumbnail='data:image/png;base64,'+(await sharp({create:{width:20,height:20,channels:3,background:'white'}}).png().toBuffer()).toString('base64');
  const photos=['ZX21','ZX22'].map((v,i)=>({path:folder+'/'+v+'.png',hash:String(i+1).repeat(64),size:2,thumbnail}));
  const file=(weight:string)=>{
    const book=xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet([
      ['产品型号','ZX21','Product model','ZX21'],['防水','IP67'],['重量','整箱重量：19kg\n裸机重量：28g\n包装重量：'+weight],
      ['包装尺寸','外箱尺寸：80*80*60cm\n彩盒尺寸：18*8*3cm'],['供应商','不入库']
    ]),'供应商');
    return {path:folder+'/规格.xlsx',data:xlsx.write(book,{type:'base64',bookType:'xlsx'})};
  };
  const price=Buffer.from('产品,产品变体,成本,闪购价格\n运动手表,ZX21-游泳,77,2199\n运动手表,ZX22-另一款,32,1299').toString('base64');
  await cat.importSheet({name:'价格.csv',data:price});
  const first=await cat.scanBrowser({folder,files:[...photos,file('63g')]});
  const [one,two]=first.products;
  assert.equal(one.weight,.063);
  assert.equal(one.cost,77);
  assert.equal(two.cost,null);
  assert.equal(one.packageDimensions?.package_length,18);
  assert.equal(one.params.防水,'IP67');
  assert.equal(one.params.供应商,undefined);
  assert.equal(two.weight,null);
  assert.deepEqual(two.params,{});
  assert.deepEqual(two.assets.map(a=>a.hash),[photos[1].hash]);
  const next=await cat.scanBrowser({folder,files:[...photos,file('70g')]});
  assert.equal(next.products[0].id,one.id);
  assert.equal(next.products[0].weight,.07);
  cat.edit(one.id,{version:next.products[0].version,fields:{weight:.09}});
  assert.equal((await cat.scanBrowser({folder,files:[...photos,file('80g')]})).products[0].weight,.09);
  assert.equal(cat.products().length,2);
});

test('对比表不把目录外的型号或价格套给同类商品',async t=>{
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  const cat=new PhaseCatalog(db,'test',undefined,undefined,{...simulationAi,async matchPriceRow({candidates}){return {confidence:1,ids:candidates[0].ids}}},true);
  const folder='智能眼镜BE21透明+BE23灰色';
  const thumbnail='data:image/png;base64,'+(await sharp({create:{width:20,height:20,channels:3,background:'white'}}).png().toBuffer()).toString('base64');
  const photos=['透明款','灰色款'].map((v,i)=>({path:folder+'/'+v+'.png',hash:String(i+1).repeat(64),size:2,thumbnail}));
  const book=xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet([
    ['产品名称','眼镜BE21透明','眼镜XX77磨砂'],['SKU','AAA','BBB'],['像素','800万','200万'],['APP','A','B']
  ]),'对比');
  const [one,two]=(await cat.scanBrowser({folder,files:[...photos,{path:folder+'/对比.xls',data:xlsx.write(book,{type:'base64',bookType:'xls'})}]})).products;
  assert.equal(one.params.APP,'A');
  assert.deepEqual(two.params,{});
  assert.match(two.reviewReason,/XX77.*BE23/);
  const data=Buffer.from('产品,产品变体,成本,闪购价格\n智能眼镜,XX77-磨砂,97,2199\n智能眼镜,BE21-透明,116,2199').toString('base64');
  await cat.importSheet({name:'价格.csv',data});
  assert.equal(cat.detail(two.id).cost,null);
  assert.equal(cat.detail(one.id).cost,116);
});

test('没有单品图也可读取同型号参数图，复用识别结果，保留缺图和核对提示',async t=>{
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  let calls=0;
  const cat=new PhaseCatalog(db,'test',undefined,undefined,{...simulationAi,async parameterTable(){
    calls++;return {指纹容量:'40枚',重量:'1kg',报价:'10元'};
  }},true);
  const folder='智能门锁XZ88';
  const raw=await sharp({create:{width:20,height:20,channels:3,background:'white'}}).png().toBuffer();
  const hash='a'.repeat(64);
  const [p]=(await cat.scanBrowser({folder,files:[{path:folder+'/XZ88参数.png',size:raw.length,hash,thumbnail:'data:image/png;base64,'+raw.toString('base64')}]})).products;
  db.put('phase-original/test',hash,raw.toString('base64'));
  const ready=await cat.prepareImport(p.id,true,false);
  assert.deepEqual(ready.proposedParams,{指纹容量:'40枚'});
  assert.equal(ready.weight,null);
  assert.equal(ready.autoParameters,false);
  assert(ready.states.includes('缺单品图'));
  await cat.prepareImport(p.id,true,false);
  assert.equal(calls,1);
});

test('三个同系列型号分批导入，表格列序不影响匹配，缺少独立证据的复扫保留旧资料', async t=>{
  const db=new CommerceStore(':memory:');
  t.after(()=>db.close());
  const cat=new PhaseCatalog(db,'test');
  const folder='无线设备RT-10、RT-11、RT-12';
  const thumbnail='data:image/png;base64,'+(await sharp({create:{width:20,height:20,channels:3,background:'white'}}).png().toBuffer()).toString('base64');
  const photos=['RT-10','RT-11','RT-12'].map((v,i)=>({path:folder+'/'+v+'.png',hash:String(i+1).repeat(64),size:2,thumbnail}));
  const book=xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet([
    ['型号','RT-12','RT-10','RT-11'],['SKU','A','B','C'],['接口','12','10','11']
  ]),'对比');
  const request={folder,scanId:'11111111-2222-4333-8444-555555555555',parts:2};
  await cat.scanBrowser({...request,part:0,files:[{path:folder+'/对比.xlsx',data:xlsx.write(book,{type:'base64',bookType:'xlsx'})}]});
  const out=await cat.scanBrowser({...request,part:1,files:photos});
  assert.deepEqual(out.products.map(p=>p.params.接口),['10','11','12']);
  await assert.rejects(cat.scanBrowser({folder,files:photos.slice(0,2)}),/保留原资料/);
  assert.equal(cat.list().length,3);
});
