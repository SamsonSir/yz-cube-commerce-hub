import sharp from 'sharp';
import type { Commerce } from './cockpit-commerce';
import { fail } from './cockpit-catalog';
import type { Product } from './cockpit-commerce-types';

// Deliberately synthetic inventory and artwork. These fixtures never scan a company folder.
export async function createExamples(service:Commerce) {
  const previous=service.db.get<string[]>('phase-examples',service.shop);
  if(previous) return {ids:previous};
  if(service.links.list({}).length || service.catalog.products().length || service.settings.read().revision)
    fail('示例需要空白的模拟店铺目录');
  const now=Math.floor(Date.now()/1000),dates={start:now-60,end:now+86400*30};
  let config=await service.settings.promotion({revision:0,kind:'discount',name:'模拟日常折扣',...dates});
  config=await service.settings.promotion({revision:config.revision,kind:'voucher',scope:'shop',name:'模拟全店券',quantity:500,
    voucher:{minimum:600,percent:0.1,cap:150,amount:0},...dates});
  service.settings.setDefaultPromotion({revision:config.revision,mode:'auto',discountId:config.discounts[0].id,voucherId:null});
  let index=0;
  async function sample(code:string,name:string,optionName:string,category:string,cost:number,price:number,packFee:number,accessory=false) {
    index++;
    const family=category==='网络摄像头'?'Q20':category;
    const blue=70+index*8;
    const draw=async(detail:boolean)=>{
      const svg='<svg width="220" height="300" xmlns="http://www.w3.org/2000/svg"><rect width="220" height="300" fill="'+(detail?'#eef5ff':'white')+'"/><rect x="45" y="48" width="130" height="205" rx="38" fill="rgb(32,88,'+blue+')"/><circle cx="110" cy="108" r="42" fill="#e8efff"/><circle cx="110" cy="108" r="28" fill="#152840"/></svg>';
      const art=category==='网络摄像头' ? svg.replace('x="45" y="48" width="130" height="205"', 'x="8" y="60" width="204" height="100"') : svg;
      const bytes=await sharp(Buffer.from(art)).jpeg().toBuffer();
      const hash=await service.saveImage(bytes);
      return {group:detail?'详情图' as const:'白底图' as const,hash,source:'phase-generated',path:code+(detail?'-detail':'')+'.jpg'};
    };
    const webcam=category==='网络摄像头';
    const p:Product={code,merchantCode:webcam?'':'DEMO-'+code,optionName,name,category,family,cost,price,packFee,
      role:accessory?'配件':'主商品',weight:accessory?.04:.32,dimensions:'',assets:[await draw(false),await draw(true)],removed:[],edited:[],tags:[],
      params:webcam?{resolution:optionName}:{power:'Type-C 供电',network:'WiFi',features:'Two-Way Audio',resolution:optionName},
      points:webcam?['Wide Angle']:['Two-Way Audio'],packing:['USB cable'],paramStatus:webcam?'pending':'confirmed'};
    service.catalog.putProduct(p);return code;
  }
  const space=[await sample('robot3','太空人 3MP','3MP','室内监控',58,1129,4.5),await sample('robot2','太空人 2MP','2MP','室内监控',58,829,4.5)];
  const webcams=[];
  for(const size of ['1080P','2K','4K']) webcams.push(await sample('web'+size,'Q20 网络摄像头 '+size,size,'网络摄像头',22,699,3));
  const bulbs=[await sample('bulb1','单摄灯泡','Single Lens','室内监控',41.5,539,3),await sample('bulb2','双摄灯泡','Dual Lens','室内监控',66.54,1189,3)];
  const accessories=[];
  for(const [i,capacity] of [16,32,64,128].entries()) accessories.push(await sample('card'+capacity,capacity+'G 内存卡',capacity+'GB','内存卡',14+i*6,329+i*100,0,true));
  for(const m of [3,5,10]) accessories.push(await sample('cable'+m,m+'米延长线',m+'M Cord','线材电源',3+m*.25,89,0,true));
  const robot=await service.links.create({name:'太空人',mains:space});
  service.catalog.putQuote({ids:[space[1],'cable5'],cost:63.5,packFee:4.5,normal:889});
  await service.links.edit(robot.id,{revision:robot.revision,spec:{accessories:['cable5']}});
  const webcam=await service.links.create({name:'Q20 网络摄像头',mains:webcams});
  const bulb=await service.links.create({name:'单摄灯泡',mains:bulbs});
  await service.links.edit(bulb.id,{revision:bulb.revision,spec:{accessories}});
  const ids=[robot.id,webcam.id,bulb.id];
  await Promise.all(ids.map(id => service.links.waitForPreparation(id)));
  service.db.put('phase-examples',service.shop,ids);
  return {ids};
}
