import {metaObservations,pasObservations,saveCostObservations,requestCostRange} from './cockpit-cost-ingestion';
import {costEvidence,reconcileCosts} from './cockpit-costs';
import {orderMatchesStatus,completedReturn,abnormalOrder} from './cockpit-order-policy';
import {salesAnalytics} from './cockpit-analytics';
import {BadRequestException,Body,Controller,Get,Post,Param,Query,Req,Optional} from '@nestjs/common';
import type {Request} from 'express';
import {CockpitClient} from './cockpit-client';
import {summarizeSales,type SalesOrder} from './cockpit';
import {mutateWorkbench,recordWorkbenchEvents,triggered,effectiveRule,loadWorkbench} from './cockpit-workbench';
import {CockpitFx,displayFxSales,displayFxFinance} from './cockpit-fx';
import {CockpitAdEdits} from './cockpit-ad-edits';
import {CockpitCollector} from './cockpit-collector';
import {localDate,mapLiveOrder} from './cockpit-metrics';
export const liveOrder=mapLiveOrder;
export function listOrder(o:SalesOrder){const {rawOrder,rawEscrow,rawReturns,...row}=o;return {...row,createdAt:typeof rawOrder?.create_time==='number'?rawOrder.create_time:null,items:(Array.isArray(rawOrder?.item_list)?rawOrder.item_list as any[]:[]).map(i=>({itemId:i.item_id,modelId:i.model_id,name:i.item_name||String(i.item_id),sku:i.model_sku||i.item_sku||null,image:typeof i.image_info?.image_url==='string'&&i.image_info.image_url.startsWith('https://')?i.image_info.image_url:null,quantity:i.model_quantity_purchased??null})),returnCompleted:completedReturn(o)};}
function range(q:Record<string,string>){const to=q.to||localDate(Date.now(),'PH'),from=q.from||to.slice(0,8)+'01';for(const d of [from,to])if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)throw new BadRequestException('请选择有效日期');if(from>to||Date.parse(to)-Date.parse(from)>93*86400000)throw new BadRequestException('查询范围需在93天以内');if(to>localDate(Date.now(),'TW'))throw new BadRequestException('结束日期不能晚于今天');return {from,to};}
const problem=(shop:any,e:unknown)=>({shop:shop.shopName||shop.shopId,message:e instanceof Error?e.message:'读取未完成'});
@Controller('cockpit')
export class CockpitLiveController{
 constructor(private client:CockpitClient,private collector:CockpitCollector,private edits:CockpitAdEdits,@Optional() private fx?:CockpitFx){}
 private session(req:Request){return (req as Request&{sessionId:string}).sessionId;}
 private async shops(req:Request,q:Record<string,string>={},purpose:'commerce'|'ads'='commerce'){const appId=purpose==='ads'?process.env.COCKPIT_ADS_APP_ID:process.env.COCKPIT_ORDER_APP_ID;const rows=await this.client.shops(this.session(req));return rows.filter((s:any)=>!appId||s.appId===appId).filter((s:any)=>(!q.shop||s.shopName===q.shop||s.id===q.shop)&&(!q.market||s.region===q.market));}
 @Get('diagnostics') async diagnostics(@Req() req:Request){const connections=await this.client.shops(this.session(req));return {mode:'live',connections:connections.map(s=>({id:s.id,shop:s.shopName||s.shopId,purpose:s.appId===process.env.COCKPIT_ADS_APP_ID?'广告监控':'订单与结算',status:s.status,verifiedAt:s.verifiedAt,lastError:s.lastError})),jobs:this.collector.jobs()};}
 @Get('inbox') async inbox(@Req() req:Request){const shops=await this.shops(req,{},'ads'),names=shops.map(s=>s.shopName||s.shopId),state=loadWorkbench();return {pending:Object.values(state.events).filter(e=>e.source==='live'&&names.includes(e.shop)&&!state.handled[e.id]).length};}
 @Get('replay') replay(){return {mode:'live',from:null,to:null,coverage:'实时平台读取',recordedAt:null};}
 @Get('sales') async sales(@Req() req:Request,@Query() q:Record<string,string>){
  const {from,to}=range(q),allShops=await this.shops(req),shops=allShops.filter(s=>(!q.shop||s.shopName===q.shop||s.id===q.shop)&&(!q.market||s.region===q.market)),orders:SalesOrder[]=[],issues:any[]=[];let complete=true,returnsComplete=true;const collectedAt:string[]=[],syncProgress:any[]=[];
  if(!shops.length){complete=false;issues.push({shop:'订单授权',message:allShops.length?'当前筛选没有对应店铺':'请在店铺管理中完成本系统订单应用的真实店铺授权'});}
  for(const shop of shops){try{const r=await this.collector.salesView(shop,from,to);orders.push(...r.orders);issues.push(...r.issues);complete&&=r.complete;returnsComplete&&=r.returnsComplete;if(r.at)collectedAt.push(r.at);if(r.syncing)syncProgress.push(r.progress);}catch(e){complete=false;returnsComplete=false;issues.push(problem(shop,e));}}
  const base=orders.filter(o=>o.date>=from&&o.date<=to).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id)),search=(q.search||'').toLowerCase();
  const filtered=base.filter(o=>(!q.currency||o.currency===q.currency)&&orderMatchesStatus(o,q.status)&&(!search||`${o.id} ${o.shop} ${(o.rawOrder?.item_list as any[]||[]).map(i=>[i.item_name,i.item_sku,i.model_sku].join(' ')).join(' ')}`.toLowerCase().includes(search)));
  const rateBase=base.filter(o=>!q.currency||o.currency===q.currency);const financePending=rateBase.some(o=>o.net===null),rate=(n:number)=>complete&&rateBase.length?n/rateBase.length:null;
  const rates={count:rateBase.length,cancelRate:rate(rateBase.filter(o=>o.rawOrder?.order_status==='CANCELLED').length),refundRate:returnsComplete&&!financePending?rate(rateBase.filter(o=>(o.refund||0)>0).length):null,returnRate:returnsComplete?rate(rateBase.filter(completedReturn).length):null,exceptionRate:returnsComplete&&!financePending?rate(rateBase.filter(abnormalOrder).length):null};
  const result={mode:'live',historical:false,sample:false,...salesAnalytics(filtered,from,to,rateBase),currencies:[...new Set(base.map(o=>o.currency))],complete,issues,financePending,syncing:syncProgress.length>0,syncProgress,collectedAt:collectedAt.sort()[0]||null,rates,orders:filtered.map(listOrder),groups:[...new Set(filtered.map(o=>o.currency))].map(c=>summarizeSales(filtered.filter(o=>o.currency===c))),shops:[...new Set(filtered.map(o=>o.shop))].map(s=>({shop:s,market:filtered.find(o=>o.shop===s)!.market,...summarizeSales(filtered.filter(o=>o.shop===s))})),availableShops:allShops.filter(s=>!q.market||s.region===q.market).map(s=>s.shopName||s.shopId)};
  if(q.displayCurrency){const quote=await (this.fx||new CockpitFx()).quote(to,q.displayCurrency,result.shops.map(g=>g.currency).filter((c):c is string=>typeof c==='string'));return displayFxSales(result,quote);}return result;
 }
 @Post('cost-observations') async collectCosts(@Req() req:Request,@Body() body:any){
  if(!body||typeof body.shopId!=='string'||typeof body.currency!=='string'||typeof body.collectedAt!=='string'||typeof body.from!=='string'||typeof body.to!=='string')throw new BadRequestException('缺少费用来源与店铺信息');
  const shops=await this.shops(req),shop=shops.find(s=>s.shopId===body.shopId);
  if(!shop||shop.region!=='PH'||body.currency!=='PHP'||body.identity?.code!==0||String(body.identity?.data?.shop_id)!==body.shopId||body.identity?.data?.shop_region!=='PH')throw new BadRequestException('只能同步已授权且站点一致的店铺费用');
  const {from,to}=range({from:body.from,to:body.to});
  const rows=metaObservations(body.shopId,body.currency,from,to,body.report,body.collectedAt);
  if(body.wallet)rows.push(pasObservations(body.shopId,body.currency,from,to,body.wallet,body.collectedAt));
  return {ok:true,...saveCostObservations(rows)};
 }
 @Get('finance') async finance(@Req() req:Request,@Query() q:Record<string,string>){
  const {from,to}=range(q),commerce=await this.shops(req,q),ads=await this.shops(req,{},'ads'),rows:any[]=[],issues:any[]=[];
  for(const shop of commerce){try{
   const currency=({PH:'PHP',MY:'MYR',SG:'SGD',TH:'THB',VN:'VND',ID:'IDR',TW:'TWD',BR:'BRL'} as Record<string,string>)[shop.region];if(q.currency&&q.currency!==currency)continue;
   const sales=await this.collector.salesView(shop,from,to),netSales=sales.complete?summarizeSales(sales.orders).net:null;
   const adShop=ads.find(a=>a.shopId===shop.shopId);let adSpend:number|null=null,daily:any[]=[];
   if(adShop)try{const result=await this.collector.adCosts(adShop,from,to);adSpend=result.adSpend;daily=result.daily;}catch(e){issues.push(problem(shop,e));}
   const evidence=costEvidence(shop.shopId,currency,from,to),costs=reconcileCosts(adSpend,netSales,evidence),orders=(sales.orders as SalesOrder[]).filter(o=>o.status!=='待付款'),commission=orders.length&&orders.every(o=>typeof (o.rawEscrow as any)?.order_income?.order_ams_commission_fee==='number')?orders.reduce((n,o)=>n+Math.round((o.rawEscrow as any).order_income.order_ams_commission_fee*100),0):null;
   if(evidence?.meta===undefined)try{requestCostRange(shop.shopId,currency,from,to);}catch(e){issues.push(problem(shop,e));}
   rows.push({shop:shop.shopName||shop.shopId,market:shop.region,currency,from,to,netSales,commission,...costs,costCollectedAt:evidence?.collectedAt||null,bonusGranted:evidence?.bonusGranted??null,giftIssue:evidence?.giftIssue??null,giftBasis:evidence?.giftBasis??null,giftCollectedAt:evidence?.giftCollectedAt??null,daily,complete:costs.fees!==null&&!costs.conflict,commissionBasis:'订单结算',missing:[...(costs.cash===null?['站内现金花费来源']:[]),...(costs.meta===null?['Meta费用来源']:[])]});
  }catch(e){issues.push(problem(shop,e));}}
  if(q.displayCurrency){const quote=await (this.fx||new CockpitFx()).quote(to,q.displayCurrency,rows.map(r=>r.currency));return {rows:rows.map(r=>displayFxFinance(r,quote)),issues,fx:quote};}return {rows,issues};
 }
 @Get('orders/:sn') async detail(@Req() req:Request,@Param('sn') sn:string,@Query('shop') name:string,@Query('connection') connection:string){if(!/^[A-Za-z0-9]{5,40}$/.test(sn))throw new BadRequestException('订单编号无效');const shops=await this.shops(req),matches=shops.filter(s=>connection?s.id===connection:s.shopName===name);if(matches.length!==1)throw new BadRequestException('请选择对应的已授权店铺');return this.collector.detail(matches[0],sn);}
 private async campaigns(req:Request,q:Record<string,string>){const shops=await this.shops(req,q,'ads'),commerce=await this.shops(req),campaigns:any[]=[],issues:any[]=[];let complete=true;const collectedAt:string[]=[];if(!shops.length){complete=false;issues.push({shop:'广告授权',message:'请在店铺管理中完成本系统广告应用的真实店铺授权'});}for(const shop of shops){try{const erp=commerce.find(s=>s.shopId===shop.shopId),r=await this.collector.ads({...shop,commerceId:erp?.id},q.from,q.to);campaigns.push(...r.campaigns);issues.push(...r.issues);complete&&=r.complete;collectedAt.push(r.at);try{const g:any=await this.collector.shopPerformance({...shop,commerceId:erp?.id},q.from||localDate(Date.now(),shop.region),q.to||localDate(Date.now(),shop.region));if(g.available&&g.campaignId)campaigns.push({id:shop.shopId+':'+g.campaignId,platformId:g.campaignId,connectionId:shop.id,name:g.name||'GMV Max',shop:shop.shopName||shop.shopId,market:shop.region,currency:g.currency,status:'unknown',type:'gms',budget:null,targetRoas:null,productIds:g.items.map((i:any)=>i.item_id),spend:g.spend,gmv:g.gmv,roas:g.roas,hours:g.hours,products:g.items.map((i:any)=>({id:i.item_id,name:i.name||'商品 '+i.item_id,image:i.image||null,spend:typeof i.report?.expense==='number'?Math.round(i.report.expense*100):null,gmv:typeof i.report?.broad_gmv==='number'?Math.round(i.report.broad_gmv*100):null,orders:i.report?.broad_order??null})),previousHourSpend:null,hourSpend:null,previousRoas:null,historical:false,date:g.to,isGms:true,periodHistorical:g.from!==localDate(Date.now(),shop.region)||g.to!==localDate(Date.now(),shop.region)});}catch(e){issues.push(problem(shop,e));}}catch(e){complete=false;issues.push(problem(shop,e));}}return {shops,campaigns,issues,complete,collectedAt:collectedAt.sort()[0]||null};}
 @Get('workbench') async workbench(@Req() req:Request,@Query() q:Record<string,string>){if(q.from||q.to){const r=range({...q,from:q.from||q.to,to:q.to||q.from});if(Date.parse(r.to)-Date.parse(r.from)>30*86400000)throw new BadRequestException('广告单次查询最多31天');q={...q,...r};}const result=await this.campaigns(req,q),state=recordWorkbenchEvents(result.campaigns.filter(c=>!c.periodHistorical),'live'),me=await this.client.me(this.session(req)),names=result.shops.map((s:any)=>s.shopName||s.shopId),options=(await this.shops(req,{market:q.market},'ads')).map(s=>s.shopName||s.shopId);return {mode:'live',source:'live',version:state.version,member:{id:'admin',name:me.email,role:'admin',shops:names,sales:true,commission:true,enabled:true},members:[],shopOptions:options,campaigns:result.campaigns.map(c=>{const {hours,products,...row}=c;return {...row,riskReasons:c.periodHistorical?[]:triggered(c,effectiveRule(state,c.id))};}),costs:[],alerts:Object.values(state.events).filter(a=>a.source==='live'&&names.includes(a.shop)).map(a=>({...a,handled:state.handled[a.id]||null})).sort((a,b)=>b.date.localeCompare(a.date)),rules:state.rules,adjustments:state.adjustments,notifications:null,edits:this.edits.list(result.shops.map(s=>s.id)),today:localDate(Date.now(),'PH'),recordedAt:null,collectedAt:result.collectedAt,collector:this.collector.status(),issues:result.issues,performancePending:!result.complete,trendWarming:result.campaigns.some(c=>!c.periodHistorical&&c.previousRoas===null)};}

 @Get('campaigns/:id') async campaignDetail(@Req() req:Request,@Param('id') id:string,@Query() q:Record<string,string>){
  if(!/^\d{1,15}$/.test(id))throw new BadRequestException('广告计划编号无效');
  const shops=await this.shops(req,{},'ads'),shop=shops.find(s=>s.id===q.connection);if(!shop)throw new BadRequestException('请选择已授权广告店铺');
  const r=range({...q,from:q.from||q.to||localDate(Date.now(),shop.region),to:q.to||q.from||localDate(Date.now(),shop.region)});if(Date.parse(r.to)-Date.parse(r.from)>30*86400000)throw new BadRequestException('广告单次查询最多31天');
  const data=await this.campaigns(req,{shop:shop.shopName||shop.id,from:r.from,to:r.to}),campaign=data.campaigns.find(c=>c.platformId===id&&c.connectionId===shop.id);if(!campaign)throw new BadRequestException('计划不存在或未完整读取');return campaign;
 }
 @Get('shop-performance') async shopPerformance(@Req() req:Request,@Query() q:Record<string,string>){
  const {from,to}=range({...q,from:q.from||q.to||localDate(Date.now(),'PH'),to:q.to||q.from||localDate(Date.now(),'PH')});
  if(Date.parse(to)-Date.parse(from)>30*86400000)throw new BadRequestException('全店推广单次查询最多31天');
  const shops=await this.shops(req,q,'ads'),rows:any[]=[],issues:any[]=[];
  for(const shop of shops)try{rows.push(await this.collector.shopPerformance(shop,from,to));}catch(e){issues.push(problem(shop,e));}
  return {rows,issues,complete:issues.length===0&&rows.every(r=>r.complete)};
 }
 @Post('campaigns/:id/settings') async platformEdit(@Req() req:Request,@Param('id') id:string,@Body() b:any){
  const shops=await this.shops(req,{},'ads'),shop=shops.find(s=>s.id===b?.connectionId);
  if(!shop)throw new BadRequestException('请选择本系统已授权的广告店铺');
  const me=await this.client.me(this.session(req)),result=await this.edits.apply(shop.id,id,me.id,b);
  if(result.status==='CONFIRMED')this.collector.invalidateAds(shop);return result;
 }
 @Post('campaigns/:id/reconcile') async reconcile(@Req() req:Request,@Param('id') id:string,@Body() b:any){
  const shops=await this.shops(req,{},'ads'),shop=shops.find(s=>s.id===b?.connectionId);
  if(!shop)throw new BadRequestException('请选择本系统已授权的广告店铺');
  const me=await this.client.me(this.session(req));return this.edits.reconcile(shop.id,me.id,id);
 }
 @Post('workbench') async write(@Req() req:Request,@Body() b:any){if(!['rule','handle','adjustment'].includes(b?.action))throw new BadRequestException('当前阶段开放规则、预警处理和投放草稿');const {campaigns}=await this.campaigns(req,{}),me=await this.client.me(this.session(req));return mutateWorkbench('admin',{...b,source:'live'},{campaigns,actor:me.email});}
}
