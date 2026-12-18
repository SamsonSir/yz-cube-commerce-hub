import {BadRequestException,Body,Controller,Get,Injectable,OnModuleDestroy,Param,Post,Req,UseGuards} from '@nestjs/common';
import {Interval} from '@nestjs/schedule';
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Shops} from './shops';
import {AdminGuard,type AuthRequest} from './auth';
import {ServerSellerBrowser,type SellerInput} from './cockpit-seller-browser';
import {collectSellerCosts} from './cockpit-seller-reports';
import {costEvidencePath} from './cockpit-costs';
import {metaObservations,pasObservations,saveCostObservations,pendingCostQueries} from './cockpit-cost-ingestion';
type Source={shopId:string;enabled:boolean;status:'login_required'|'connected'|'error';lastCollectedAt:string|null;lastAttemptAt:string|null;message:string|null};
const stateFile=()=>resolve(dirname(costEvidencePath()),'seller-sources.json');
type ZiniaoConnection={shopId:string;port:number;openedAt:string};
const ziniaoConnections=()=>{
 const file=process.env.COCKPIT_ZINIAO_CONNECTIONS_FILE||'/var/lib/yz-zn-connections/stores.json';
 if(!existsSync(file))return [];
 const rows:unknown=JSON.parse(readFileSync(file,'utf8'));
 if(!Array.isArray(rows))throw Error('紫鸟店铺连接记录格式无效');
 return rows.filter((row):row is ZiniaoConnection=>typeof row?.shopId==='string'&&/^\d{1,15}$/.test(row.shopId)
  &&Number.isInteger(row.port)&&row.port>1024&&row.port<65536&&Number.isFinite(Date.parse(row.openedAt)));
};
@Injectable()
export class CockpitSellerSources implements OnModuleDestroy{
 private sources:Source[];private browsers=new Map<string,ServerSellerBrowser>();private attached=new Map<string,{connection:ZiniaoConnection;browser:ServerSellerBrowser}>();private running=new Map<string,Promise<any>>();private ticking=false;
 constructor(private shops:Shops){const file=stateFile();this.sources=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):[];if(!Array.isArray(this.sources))throw Error('费用连接状态文件无效');}
 private persist(){const file=stateFile();mkdirSync(dirname(file),{recursive:true,mode:0o700});const temp=file+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(this.sources),{mode:0o600});renameSync(temp,file);}
 private async authorized(shopId:string){if(!/^\d{1,15}$/.test(shopId))throw new BadRequestException('店铺编号无效');const shops=await this.shops.list();const s=shops.find(s=>s.shopId===shopId&&(!process.env.COCKPIT_ORDER_APP_ID||s.appId===process.env.COCKPIT_ORDER_APP_ID));if(!s||s.region!=='PH')throw new BadRequestException('当前费用连接只支持本系统已授权的菲律宾店铺');return s;}
 private source(shopId:string){let s=this.sources.find(s=>s.shopId===shopId);if(!s){s={shopId,enabled:false,status:'login_required',lastCollectedAt:null,lastAttemptAt:null,message:null};this.sources.push(s);this.persist();}return s;}
 private browser(shopId:string){let b=this.browsers.get(shopId);if(!b){b=new ServerSellerBrowser(resolve(dirname(stateFile()),'seller-profiles',shopId),process.env.COCKPIT_CHROME_BIN||'/usr/bin/google-chrome');this.browsers.set(shopId,b);}return b;}
 private collectionBrowser(shopId:string){
  const next=ziniaoConnections().find(row=>row.shopId===shopId);
  if(!next)return this.browser(shopId);
  const current=this.attached.get(shopId);
  if(current?.connection.port===next.port&&current.connection.openedAt===next.openedAt)return current.browser;
  current?.browser.close();
  const browser=new ServerSellerBrowser('','',next.port);
  this.attached.set(shopId,{connection:next,browser});
  return browser;
 }
 async list(){const allowed=await this.shops.list(),ids=new Set(allowed.map(s=>s.shopId));return {execution:'server',localBrowserRequired:false,runtimeInstalled:existsSync(process.env.COCKPIT_CHROME_BIN||'/usr/bin/google-chrome'),sources:this.sources.filter(s=>ids.has(s.shopId)).map(s=>({...s,running:this.running.has(s.shopId)}))};}
 async start(shopId:string){await this.authorized(shopId);const source=this.source(shopId);await this.browser(shopId).open();return {...source,screen:await this.browser(shopId).screen()};}
 async screen(shopId:string){await this.authorized(shopId);if(!this.sources.some(s=>s.shopId===shopId))throw new BadRequestException('请先发起费用连接');return this.browser(shopId).screen();}
 async input(shopId:string,body:SellerInput){await this.authorized(shopId);if(!this.sources.some(s=>s.shopId===shopId))throw new BadRequestException('请先发起费用连接');try{await this.browser(shopId).input(body);}catch(e){throw new BadRequestException(e instanceof Error?e.message:'操作未成功');}return {ok:true};}
 async verify(shopId:string){await this.authorized(shopId);const source=this.source(shopId);try{const r=await this.browser(shopId).read('/api/selleraccount/shop_info/');if(r?.code!==0||String(r.data?.shop_id)!==shopId||r.data?.shop_region!=='PH')throw Error('登录店铺与当前店铺不一致，请使用对应店铺账号');source.enabled=true;source.status='connected';source.message=null;this.persist();return {ok:true,shopId,shopName:r.data.name};}catch(e){source.status='login_required';source.message=e instanceof Error?e.message:'请完成费用后台登录';this.persist();throw new BadRequestException(source.message);}}
 async sync(shopId:string){await this.authorized(shopId);const pending=this.running.get(shopId);if(pending)return pending;const task=this.collect(shopId).finally(()=>this.running.delete(shopId));this.running.set(shopId,task);return task;}
 private async collect(shopId:string){const s=this.source(shopId);if(!s.enabled&&!ziniaoConnections().some(row=>row.shopId===shopId))throw new BadRequestException('请先完成费用后台连接检查');s.lastAttemptAt=new Date().toISOString();this.persist();
  try{const browser=this.collectionBrowser(shopId),date=new Date(Date.now()+28800000).toISOString().slice(0,10),current={from:date.slice(0,8)+'01',to:date},first=new Date(current.from),lastEnd=new Date(first.getTime()-86400000).toISOString().slice(0,10),last={from:lastEnd.slice(0,8)+'01',to:lastEnd};const yesterday=new Date(Date.parse(date)-86400000).toISOString().slice(0,10);const ranges=[...new Map([last,current,{from:yesterday,to:yesterday},{from:date,to:date},...pendingCostQueries().filter(q=>q.shopId===shopId).map(q=>({from:q.from,to:q.to}))].map(r=>[r.from+':'+r.to,r])).values()];const receipts=[];
   for(const range of ranges){const bundle=await collectSellerCosts((p,b)=>browser.read(p,b),shopId,range.from,range.to);const rows=metaObservations(shopId,'PHP',range.from,range.to,bundle.report,bundle.collectedAt);if(bundle.wallet)rows.push(pasObservations(shopId,'PHP',range.from,range.to,bundle.wallet,bundle.collectedAt,bundle.catalog,bundle.snapshots,bundle.priorLedger));const receipt=saveCostObservations(rows);receipts.push({...range,...receipt,walletError:bundle.walletError||null,catalogError:bundle.catalogError||null});}
   const partial=receipts.some(r=>r.walletError||r.catalogError);s.enabled=true;s.lastCollectedAt=new Date().toISOString();s.status=partial?'error':'connected';s.message=partial?'Meta报表已采集，广告流水或赠金额度尚未完整返回':null;this.persist();return {ok:!partial,partial,shopId,collectedAt:s.lastCollectedAt,receipts};
  }catch(e){s.status='error';s.message=e instanceof Error?e.message:'费用后台同步失败';this.persist();throw new BadRequestException(s.message);}}
 @Interval(60000) async tick(){
  if(this.ticking)return;
  this.ticking=true;
  try{
   const ids=new Set([...this.sources.filter(s=>s.enabled).map(s=>s.shopId),...ziniaoConnections().map(row=>row.shopId)]);
   for(const id of ids){
    const entry=this.sources.find(s=>s.shopId===id);
    if(entry?.lastAttemptAt&&Date.now()-Date.parse(entry.lastAttemptAt)<600000)continue;
    try{await this.sync(id);}catch{/* The shop-specific status is recorded by collect. */}
   }
  }finally{this.ticking=false;}
 }
 onModuleDestroy(){for(const browser of this.browsers.values())browser.close();for(const entry of this.attached.values())entry.browser.close();}
}
@Controller('cockpit/cost-sources')
@UseGuards(AdminGuard)
export class CockpitSellerSourceController{
 constructor(private sources:CockpitSellerSources,private shops:Shops){}
 @Get() list(){return this.sources.list();}
 @Post(':shopId/start') start(@Param('shopId') id:string){return this.sources.start(id);}
 @Get(':shopId/screen') screen(@Param('shopId') id:string){return this.sources.screen(id);}
 @Post(':shopId/input') input(@Param('shopId') id:string,@Body() body:SellerInput){if(!body||typeof body.action!=='string')throw new BadRequestException('操作无效');return this.sources.input(id,body);}
 @Post(':shopId/verify') async verify(@Param('shopId') id:string,@Req() req:AuthRequest){
  if(!/^\d{1,15}$/.test(id))throw new BadRequestException('店铺编号无效');
  let result;
  try{result=await this.sources.verify(id);}
  catch(e){await this.shops.audit(req.userId,'COST_SOURCE_VERIFY',id,'FAILED');throw e;}
  await this.shops.audit(req.userId,'COST_SOURCE_VERIFY',id,'SUCCESS');
  return result;
 }
 @Post(':shopId/sync') sync(@Param('shopId') id:string){return this.sources.sync(id);}
}
