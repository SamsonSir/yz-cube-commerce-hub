import {Database} from './database';
import type {ScopedRequest} from './cockpit-members';
import {campaignDisplayName} from './cockpit-metrics';
import {metaObservations,pasObservations,saveCostObservations,requestCostRange,needsCostEvidence} from './cockpit-cost-ingestion';
import {sellerIncidents,sellerSync,adAttribution,costEvidence,shopCostEvidence,reconcileCosts} from './cockpit-costs';
import {orderMatchesStatus,completedReturn,shippedExceptionSummary} from './cockpit-order-policy';
import {matchesProductSearch,salesAnalytics,compareRefundProducts,precedingPeriod,completeProductItems} from './cockpit-analytics';
import {BadRequestException,Body,Controller,Get,Post,Param,Query,Req} from '@nestjs/common';
import type {Request} from 'express';
import {CockpitClient} from './cockpit-client';
import {summarizeSales,type SalesOrder} from './cockpit';
import {mutateWorkbench,recordWorkbenchEvents,recordPlatformCooldown,triggered,effectiveRule,loadWorkbench,alertInbox,isActiveCampaign} from './cockpit-workbench';
import {CockpitAdEdits} from './cockpit-ad-edits';
import {CockpitCollector,parallelMap} from './cockpit-collector';
import {localDate,mapLiveOrder,marketCurrency} from './cockpit-metrics';
export const liveOrder=mapLiveOrder;
export function listOrder(o:SalesOrder){const {rawOrder,rawEscrow,rawReturns,...row}=o;return {...row,createdAt:typeof rawOrder?.create_time==='number'?rawOrder.create_time:null,items:(Array.isArray(rawOrder?.item_list)?rawOrder.item_list as any[]:[]).map(i=>({itemId:i.item_id,modelId:i.model_id,name:i.item_name||String(i.item_id),sku:i.model_sku||i.item_sku||null,image:typeof i.image_info?.image_url==='string'&&i.image_info.image_url.startsWith('https://')?i.image_info.image_url:null,quantity:i.model_quantity_purchased??null})),returnCompleted:completedReturn(o)};}
// Expose only the fields rendered by the order-detail view. New platform
// settlement fields stay private until their meaning has been checked.
function scalarFields(source:unknown, names:string[]) {
 const safe:Record<string,unknown>={};
 if(!source||typeof source!=='object')return safe;
 for(const name of names){const value=(source as Record<string,unknown>)[name];if(['string','number','boolean'].includes(typeof value))safe[name]=value;}
 return safe;
}
export function detailWithoutCommission(order:SalesOrder) {
 const raw=order.rawOrder, escrow=order.rawEscrow, income=escrow?.order_income as Record<string,unknown>|undefined;
 const items=(value:unknown)=>Array.isArray(value)?value.map(i=>({...scalarFields(i,['item_id','model_id','item_name','item_sku','model_name','model_sku','quantity_purchased','model_quantity_purchased','weight','discounted_price','model_discounted_price']),image_info:scalarFields(i?.image_info,['image_url'])})):undefined;
 return {...listOrder(order),
  rawOrder:raw?{...scalarFields(raw,['buyer_username','create_time','pay_time','payment_method','shipping_carrier','tracking_number','total_amount','estimated_shipping_fee','actual_shipping_fee','actual_shipping_fee_confirmed','order_chargeable_weight_gram']),item_list:items(raw.item_list)}:undefined,
  rawEscrow:escrow?{...scalarFields(escrow,['buyer_user_name']),buyer_payment_info:scalarFields(escrow.buyer_payment_info,['merchant_subtotal','seller_voucher','shopee_voucher','shopee_coins_redeemed','shipping_fee','buyer_total_amount']),
   order_income:income?{...scalarFields(income,['buyer_payment_method','escrow_amount','total_adjustment_amount','escrow_amount_after_adjustment','order_chargeable_weight','final_shipping_fee','buyer_paid_shipping_fee','actual_shipping_fee','shopee_shipping_rebate','seller_shipping_discount','reverse_shipping_fee','commission_fee','service_fee','seller_transaction_fee','escrow_tax']),items:items(income.items),order_adjustment:Array.isArray(income.order_adjustment)?income.order_adjustment.map(a=>scalarFields(a,['date','adjustment_reason','amount'])):undefined}:undefined}:null,
  rawReturns:order.rawReturns?.map(r=>scalarFields(r,['return_sn','status','return_solution','logistics_status','refund_amount','amount_before_discount','text_reason','reason']))};
}
function range(q:Record<string,string>){const to=q.to||localDate(Date.now(),'PH'),from=q.from||to.slice(0,8)+'01';for(const d of [from,to])if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)throw new BadRequestException('请选择有效日期');if(from>to||Date.parse(to)-Date.parse(from)>93*86400000)throw new BadRequestException('查询范围需在93天以内');if(to>localDate(Date.now(),'TW'))throw new BadRequestException('结束日期不能晚于今天');return {from,to};}
export function adPeriod(q:Record<string,string>,region:string,now=Date.now()){
 if(!['today','yesterday','7','30','month','lastMonth'].includes(q.period))return {from:q.from,to:q.to};
 const end=new Date(localDate(now,region)+'T00:00:00Z'),start=new Date(end);
 if(q.period==='yesterday'){start.setUTCDate(start.getUTCDate()-1);end.setUTCDate(end.getUTCDate()-1);}
 if(q.period==='7'||q.period==='30')start.setUTCDate(start.getUTCDate()-Number(q.period)+1);
 if(q.period==='month')start.setUTCDate(1);
 if(q.period==='lastMonth'){start.setUTCDate(1);start.setUTCMonth(start.getUTCMonth()-1);end.setUTCDate(0);}
 return {from:start.toISOString().slice(0,10),to:end.toISOString().slice(0,10)};
}
const problem=(shop:any,e:unknown)=>({shop:shop.shopName||shop.shopId,message:e instanceof Error?e.message:'读取未完成'});
function settledAffiliateFees(orders:SalesOrder[],complete:boolean,allowed:boolean){
 if(!allowed||!complete)return null;
 const eligible=orders.filter(order=>order.status!=='待付款');
 const values=eligible.map(order=>(order.rawEscrow as any)?.order_income?.order_ams_commission_fee);
 return values.every(value=>typeof value==='number'&&Number.isFinite(value))
  ?values.reduce((sum,value)=>sum+Math.round(value*100),0):null;
}
function marketingCosts(costs:ReturnType<typeof reconcileCosts>,commission:number|null,netSales:number|null){
 const fees=costs.fees===null||commission===null?null:costs.fees+commission;
 return {...costs,fees,
  rate:fees!==null&&fees>=0&&netSales!==null&&netSales>0?fees/netSales:null,
  roi:fees!==null&&fees>0&&netSales!==null&&netSales>=0?netSales/fees:null};
}
@Controller('cockpit')
export class CockpitLiveController{
 constructor(private client:CockpitClient,private collector:CockpitCollector,private edits:CockpitAdEdits,private db?:Database){}
 private session(req:Request){return (req as Request&{sessionId:string}).sessionId;}
 private async groupShops(id?:string){
  if(!id)return null;
  const group=await this.db?.cockpitShopGroup.findUnique({where:{id},select:{shops:true}});
  return new Set(group?.shops??[]);
 }
 @Get('shop-groups') async reportGroups(@Req() req:Request,@Query('includeShops') includeShops?:string){
  const [shops,groups]=await Promise.all([this.client.shops(this.session(req)),this.db?.cockpitShopGroup.findMany({orderBy:{name:'asc'}})??[]]);
  const allowed=new Set(shops.map(shop=>shop.shopId));
  return {groups:groups.filter(group=>group.shops.some(id=>allowed.has(id))).map(({id,name,shops:groupShops})=>includeShops==='1'?{id,name,shops:groupShops.filter(s=>allowed.has(s))}:{id,name})};
 }
 private async shops(req:Request,q:Record<string,string>={},purpose:'commerce'|'ads'='commerce'){const appId=purpose==='ads'?process.env.COCKPIT_ADS_APP_ID:process.env.COCKPIT_ORDER_APP_ID;const [rows,group]=await Promise.all([this.client.shops(this.session(req)),this.groupShops(q.shopGroup)]);return rows.filter(s=>!group||group.has(s.shopId)).filter((s:any)=>!appId||s.appId===appId).filter((s:any)=>(!q.shop||s.shopName===q.shop||s.id===q.shop)&&(!q.market||s.region===q.market));}
 @Get('diagnostics') async diagnostics(@Req() req:Request){const connections=await this.client.shops(this.session(req));return {mode:'live',connections:connections.map(s=>({id:s.id,shop:s.shopName||s.shopId,purpose:s.appId===process.env.COCKPIT_ADS_APP_ID?'广告监控':'订单与结算',status:s.status,verifiedAt:s.verifiedAt,lastError:s.lastError})),jobs:this.collector.jobs()};}
 private planAlertStatus(shops:any[],campaignId:string,campaignType?:string){
  const owner=shops.find(s=>String(s.shopId)===campaignId.split(':')[0]);
  if(!owner||typeof this.collector.campaignStatus!=='function')return {campaignStatus:undefined as string|undefined,planInactive:false};
  const info=this.collector.campaignStatus(owner,campaignId);
  if(info.status)return {campaignStatus:info.status,planInactive:info.status!=='ongoing'};
  if(info.gmsActive)return {campaignStatus:'unknown',planInactive:false};
  if(campaignType==='gms'&&info.gmsChecked)return {campaignStatus:'ended',planInactive:true};
  if(info.knownComplete&&campaignType!=='gms')return {campaignStatus:'deleted',planInactive:true};
  return {campaignStatus:undefined as string|undefined,planInactive:false};
 }
 private async notifications(req:Request,mark?:{id:unknown}){
  const [shops,me]=await Promise.all([this.shops(req,{},'ads'),this.client.me(this.session(req))]);
  const ids=new Set(shops.map(s=>s.shopId));
  const inbox=alertInbox('live-'+me.id,e=>e.source==='live'&&ids.has(e.campaignId.split(':')[0])&&(mark?.id===e.id||!this.planAlertStatus(shops,e.campaignId,e.campaignType).planInactive),mark);
  return (req as ScopedRequest).cockpitScope?.role==='admin'?{...inbox,collection:sellerIncidents(shops)}:inbox;
 }
 @Get('inbox') inbox(@Req() req:Request){return this.notifications(req);}
 @Post('inbox/read') readNotification(@Req() req:Request,@Body() body:{id?:unknown}){return this.notifications(req,{id:body?.id});}
 @Get('replay') replay(){return {mode:'live',from:null,to:null,coverage:'实时平台读取',recordedAt:null};}
 @Get('sales') async sales(@Req() req:Request,@Query() q:Record<string,string>){
  const {from,to}=range(q),allShops=await this.shops(req,{shopGroup:q.shopGroup}),shops=allShops.filter(s=>(!q.shop||s.shopName===q.shop||s.id===q.shop)&&(!q.market||s.region===q.market)),orders:SalesOrder[]=[],issues:any[]=[];let complete=true,returnsComplete=true;const collectedAt:string[]=[],syncProgress:any[]=[];
  const currentReady=new Set<string>();
  if(!shops.length){complete=false;issues.push({shop:'订单授权',message:allShops.length?'当前筛选没有对应店铺':'请在店铺管理中完成本系统订单应用的真实店铺授权'});}
  for(const shop of shops){try{const r=await this.collector.salesView(shop,from,to,true);if(r.complete&&r.returnsComplete&&completeProductItems(r.orders))currentReady.add(shop.id);for(const order of r.orders)orders.push(order);issues.push(...r.issues);complete&&=r.complete;returnsComplete&&=r.returnsComplete;if(r.at)collectedAt.push(r.at);if(r.syncing)syncProgress.push(r.progress);}catch(e){complete=false;returnsComplete=false;issues.push(problem(shop,e));}}
  if(q.view==='comparison'){
   const grouped=new Map<string,SalesOrder[]>();
   for(const order of orders){
    if(order.date<from||order.date>to||(q.currency&&order.currency!==q.currency))continue;
    const key=JSON.stringify([order.shop,order.currency]);
    let group=grouped.get(key);
    if(!group){group=[];grouped.set(key,group);}
    group.push(order);
   }
   return {shops:[...grouped.values()].map(group=>({shop:group[0].shop,market:group[0].market,...summarizeSales(group)})),
    availableShops:allShops.filter(s=>!q.market||s.region===q.market).map(s=>s.shopName||s.shopId),
    complete,issues,syncing:syncProgress.length>0,collectedAt:collectedAt.sort()[0]||null};
  }
  const base=orders.filter(o=>o.date>=from&&o.date<=to).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id)),search=(q.search||'').toLowerCase();
  const filtered=base.filter(o=>(!q.currency||o.currency===q.currency)&&orderMatchesStatus(o,q.status)&&(matchesProductSearch(o,q.search)??(!search||`${o.id} ${o.shop} ${(o.rawOrder?.item_list as any[]||[]).map(i=>[i.item_name,i.item_sku,i.model_sku].join(' ')).join(' ')}`.toLowerCase().includes(search))));
  const rateBase=base.filter(o=>!q.currency||o.currency===q.currency);const financePending=rateBase.some(o=>o.net===null),rate=(n:number)=>complete&&rateBase.length?n/rateBase.length:null;
  const shipment=shippedExceptionSummary(rateBase);
  const rates={...shipment,count:rateBase.length,cancelRate:rate(rateBase.filter(o=>o.rawOrder?.order_status==='CANCELLED').length),refundRate:returnsComplete&&!financePending?rate(rateBase.filter(o=>(o.refund||0)>0).length):null,returnRate:returnsComplete?rate(rateBase.filter(completedReturn).length):null,exceptionRate:complete&&returnsComplete&&!financePending?shipment.exceptionRate:null};
  const currencyGroups=new Map<string,SalesOrder[]>(),shopGroups=new Map<string,SalesOrder[]>();
  for(const order of filtered){
   for(const [groups,key] of [[currencyGroups,order.currency],[shopGroups,order.shop]] as const){
    const group=groups.get(key);
    if(group)group.push(order);else groups.set(key,[order]);
   }
  }
  let comparison;
  if(q.view==='products'){
   const period=precedingPeriod(from,to),prior:SalesOrder[]=[],ready=new Set<string>();
   await parallelMap(shops,4,async shop=>{
    try{
     const r=await this.collector.salesView(shop,period.from,period.to,true);
     const rows=r.orders.filter((o:SalesOrder)=>o.date>=period.from&&o.date<=period.to&&(!q.currency||o.currency===q.currency));
     prior.push(...rows);
     if(r.complete&&r.returnsComplete&&completeProductItems(rows))ready.add(shop.id);
     if(r.syncing)syncProgress.push(r.progress);
     issues.push(...r.issues);
    }catch(e){issues.push(problem(shop,e));}
   });
   comparison={products:compareRefundProducts(rateBase,prior,currentReady,ready),productPeriod:period};
  }
  const summaryOnly=q.view==='overview'||q.view==='analysis';
  return {mode:'live',historical:false,sample:false,...salesAnalytics(filtered,from,to,summaryOnly||comparison?[]:rateBase),...comparison,currencies:[...new Set(base.map(o=>o.currency))],complete,issues,financePending,syncing:syncProgress.length>0,syncProgress,collectedAt:collectedAt.sort()[0]||null,rates,orders:summaryOnly?[]:filtered.map(listOrder),groups:Array.from(currencyGroups.values(),summarizeSales),shops:Array.from(shopGroups,([shop,group])=>({shop,market:group[0].market,...summarizeSales(group)})),availableShops:allShops.filter(s=>!q.market||s.region===q.market).map(s=>s.shopName||s.shopId)};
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
  const {from,to}=range(q),connections=await this.client.shops(this.session(req)),rows:any[]=[],issues:any[]=[];
  const currencies:Record<string,string>={PH:'PHP',MY:'MYR',SG:'SGD',TH:'THB',VN:'VND',ID:'IDR',TW:'TWD',BR:'BRL'};
  const group=await this.groupShops(q.shopGroup);
  const available=connections.filter(s=>!group||group.has(s.shopId)).filter(s=>(!process.env.COCKPIT_ORDER_APP_ID||s.appId===process.env.COCKPIT_ORDER_APP_ID)&&(!q.market||s.region===q.market)&&(!q.currency||currencies[s.region]===q.currency));
  const commerce=available.filter(s=>!q.shop||s.shopName===q.shop||s.shopId===q.shop||s.id===q.shop);
  const ads=connections.filter(s=>!process.env.COCKPIT_ADS_APP_ID||s.appId===process.env.COCKPIT_ADS_APP_ID);
  if(q.detail==='plan-spend'){
   if(!q.shop||commerce.length!==1||(req as ScopedRequest).cockpitScope?.sales===false)throw new BadRequestException('请选择可查看费用的单个店铺');
   const shop=commerce[0],currency=currencies[shop.region],adShop=ads.find(s=>s.shopId===shop.shopId);
   let amount=0,known=0,total=0,complete=!!adShop;
   // Count plan-period rows because a long finance period uses multiple platform reports.
   if(adShop)for(let start=Date.parse(from);start<=Date.parse(to);start+=31*86400000){
    const segmentFrom=new Date(start).toISOString().slice(0,10);
    const segmentTo=new Date(Math.min(start+30*86400000,Date.parse(to))).toISOString().slice(0,10);
    const result=await this.campaigns(req,{from:segmentFrom,to:segmentTo},[adShop]);
    complete=complete&&result.complete;
    for(const c of result.campaigns.filter(c=>c.currency===currency)){
     total++;
     if(Number.isSafeInteger(c.spend)){known++;amount+=c.spend;}
    }
   }
   return {rows:[{shop:shop.shopName||shop.shopId,currency,planSpend:known||complete?amount:null,known,total,complete:complete&&known===total}],issues:[],availableShops:[]};
  }
  const adByShop=new Map(ads.map(shop=>[shop.shopId,shop]));
  const results=await parallelMap(commerce,4,async shop=>{
   const shopIssues:typeof issues=[];
   try{
   const currency=currencies[shop.region];
   const scope=(req as ScopedRequest).cockpitScope;const sales=await this.collector.salesView(shop,from,to,true),netSales=scope?.sales!==false&&sales.complete?summarizeSales(sales.orders).net:null;
   const adShop=adByShop.get(shop.shopId);let adSpend:number|null=null,daily:any[]=[];
   let freshness:{adReportAt:string|null;adReportRefreshing:boolean;adReportError:string|null}|undefined;
   if(adShop)try{const result=q.snapshot==='1'?await this.collector.adCostView(adShop,from,to):await this.collector.adCosts(adShop,from,to);
    adSpend=result.adSpend;daily=result.daily;
    if(q.snapshot==='1')freshness={adReportAt:result.adReportAt,adReportRefreshing:result.adReportRefreshing,adReportError:result.adReportError};}catch(e){shopIssues.push(problem(shop,e));}
   const evidence=costEvidence(shop.shopId,currency,from,to),orders=sales.orders as SalesOrder[];
   const commission=settledAffiliateFees(orders,sales.complete,scope?.commission!==false);
   const costs=marketingCosts(reconcileCosts(adSpend,netSales,evidence),commission,netSales);
   if(shop.region==='PH'&&needsCostEvidence(evidence))try{requestCostRange(shop.shopId,currency,from,to);}catch(e){shopIssues.push(problem(shop,e));}
   const trend=[];
   if(q.trend==='daily'&&q.shop&&scope?.sales!==false){
    const evidenceFor=shopCostEvidence(shop.shopId,currency);
    for(let day=Date.parse(from);day<=Date.parse(to);day+=86400000){
     const date=new Date(day).toISOString().slice(0,10);
     const reports=daily.filter(entry=>entry.date===date);
     const dayOrders=orders.filter(o=>o.date===date);
     const netSales=sales.complete?summarizeSales(dayOrders).net:null;
     const dayCommission=settledAffiliateFees(dayOrders,sales.complete,scope?.commission!==false);
     const daySpend=reports.length===1?reports[0].expense:null;
     const dayEvidence=evidenceFor(date,date);
     const point=marketingCosts(reconcileCosts(daySpend,netSales,daySpend===0&&dayEvidence?.bonusUsed==null&&!dayEvidence?.freeBalance&&!dayEvidence?.cashSpend&&!dayEvidence?.giftIssue?{...dayEvidence,bonusUsed:0}:dayEvidence),dayCommission,netSales);
     trend.push({date,netSales,adSpend:point.adSpend,bonusUsed:point.bonusUsed,conflict:point.conflict,fees:point.fees,cash:point.cash,meta:point.meta,rate:netSales!=null&&netSales>0&&point.fees!=null?point.fees/netSales:null});
    }
   }
   const attribution=scope?.sales===false?{}:adAttribution(daily,from,to,adSpend);
   const sync=shop.region==='PH'&&scope?.sales!==false?sellerSync(shop.shopId):null;
   return {row:{...attribution,sync,...freshness,...(trend.length?{trend}:{}),shop:shop.shopName||shop.shopId,market:shop.region,currency,from,to,netSales,commission,...costs,costCollectedAt:evidence?.collectedAt||null,bonusGranted:evidence?.bonusGranted??null,giftIssue:evidence?.giftIssue??null,giftBasis:evidence?.giftBasis??null,giftCollectedAt:evidence?.giftCollectedAt??null,daily:daily.map(({date,expense})=>({date,expense})),complete:costs.fees!==null&&!costs.conflict,commissionBasis:'订单结算',missing:[...(costs.cash===null?['站内现金花费来源']:[]),...(costs.meta===null?['Meta费用来源']:[]),...(scope?.commission!==false&&commission===null?['达人佣金结算记录']:[])]},shopIssues};
  }catch(e){shopIssues.push(problem(shop,e));return {row:null,shopIssues};}
  });
  for(const result of results){if(result.row)rows.push(result.row);issues.push(...result.shopIssues);}
  return {rows,issues,availableShops:[...new Set(available.map(s=>s.shopName||s.shopId))]};
 }
 @Get('orders/:sn') async detail(@Req() req:Request,@Param('sn') sn:string,@Query('shop') name:string,@Query('connection') connection:string){if(!/^[A-Za-z0-9]{5,40}$/.test(sn))throw new BadRequestException('订单编号无效');const shops=await this.shops(req),matches=shops.filter(s=>connection?s.id===connection:s.shopName===name);if(matches.length!==1)throw new BadRequestException('请选择对应的已授权店铺');const order=await this.collector.detail(matches[0],sn);return (req as ScopedRequest).cockpitScope?.commission===false?{...detailWithoutCommission(order),currentPackageSizes:order.currentPackageSizes}:order;}
 // Shared by foreground campaign queries, including concurrent sessions.
 private activeAdShops=0;
 private readonly adShopQueue:Array<()=>void>=[];
 private async readAdShop<T>(read:()=>Promise<T>){
  if(this.activeAdShops<4)this.activeAdShops++;
  else await new Promise<void>(resolve=>this.adShopQueue.push(resolve));
  try{return await read();}
  finally{
   const next=this.adShopQueue.shift();
   if(next)next();
   else this.activeAdShops--;
  }
 }
 private async campaigns(req:Request,q:Record<string,string>,selected?:any[],detail=false){
  const [shops,commerce]=await Promise.all([selected||this.shops(req,q,'ads'),this.shops(req)]);
  const commerceByShop=new Map(commerce.map(s=>[s.shopId,s.id]));
  const results=await parallelMap(shops,4,shop=>this.readAdShop(async()=>{
   const campaigns:any[]=[],issues:any[]=[],collectedAt:string[]=[];
   let complete=true,adsOk=false;
   const connected={...shop,commerceId:commerceByShop.get(shop.shopId)},dates=adPeriod(q,shop.region),today=localDate(Date.now(),shop.region);
   try{
    const r=await this.collector.ads(connected,dates.from,dates.to,0,q.refresh==='1',!detail);
    adsOk=true;campaigns.push(...r.campaigns);issues.push(...r.issues);complete&&=r.complete;collectedAt.push(r.at);
   }catch(e){complete=false;issues.push(problem(shop,e));}
   try{
    const g=await this.collector.shopPerformance(connected,dates.from||today,dates.to||today,!detail,0,q.refresh==='1');
    collectedAt.push(g.at);complete&&=g.complete;
    for(const message of g.issues)issues.push({shop:g.shop,message:'全店 GMV Max：'+message});
    if(!g.available||!g.campaignId)return {campaigns,issues,complete,collectedAt};
    const row={id:shop.shopId+':'+g.campaignId,platformId:g.campaignId,connectionId:shop.id,name:g.name,shop:g.shop,market:shop.region,currency:g.currency,status:'unknown',type:'gms',budget:null,targetRoas:null,
     productIds:g.items.map((i:any)=>i.item_id),products:g.items.map((i:any)=>({id:i.item_id,name:i.name||'商品 '+i.item_id,image:i.image||null,spend:typeof i.report?.expense==='number'?Math.round(i.report.expense*100):null,gmv:typeof i.report?.broad_gmv==='number'?Math.round(i.report.broad_gmv*100):null,orders:i.report?.broad_order??null})),
     attributedOrders:'attributedOrders' in g?g.attributedOrders:null,spend:g.spend,gmv:g.gmv,roas:g.roas,hours:g.hours,daily:g.daily,reportIssues:g.issues,itemsComplete:g.itemsComplete,itemsDeferred:g.itemsDeferred,previousHourSpend:g.previousHourSpend,hourSpend:g.hourSpend,previousRoas:g.previousRoas,historical:false,date:g.to,from:g.from,to:g.to,isGms:true,periodHistorical:g.periodHistorical};
    const knownStatus=typeof this.collector.campaignStatus==='function'?this.collector.campaignStatus(shop,row.id).status:null;
    const existing=campaigns.findIndex(c=>c.id===row.id);
    if(existing<0)campaigns.push(adsOk?(knownStatus?{...row,status:knownStatus}:{...row,gmsStandalone:true}):row);
    else campaigns[existing]={...row,name:g.itemsDeferred?(campaigns[existing].name||row.name):row.name,status:campaigns[existing].status||row.status,budget:campaigns[existing].budget??null,targetRoas:campaigns[existing].targetRoas??null};
   }catch(e){complete=false;issues.push({shop:shop.shopName||shop.shopId,message:'全店 GMV Max：'+problem(shop,e).message});}
   return {campaigns,issues,complete,collectedAt};
  }));
  const issues=results.flatMap(r=>r.issues);
  if(!shops.length)issues.push({shop:'广告授权',message:'请在店铺管理中完成本系统广告应用的真实店铺授权'});
  return {shops,campaigns:results.flatMap(r=>r.campaigns),issues,complete:shops.length>0&&results.every(r=>r.complete),
   collectedAt:results.flatMap(r=>r.collectedAt).sort()[0]||null};
 }
 @Get('workbench') async workbench(@Req() req:Request,@Query() q:Record<string,string>){
  if(q.from||q.to){
   const r=range({...q,from:q.from||q.to,to:q.to||q.from});
   if(Date.parse(r.to)-Date.parse(r.from)>30*86400000)throw new BadRequestException('广告单次查询最多31天');
   q={...q,...r};
  }
  const saved=q.section==='rules'||q.section==='alerts';
  const [authorized,me]=await Promise.all([this.shops(req,{market:q.market,shopGroup:q.shopGroup},'ads'),this.client.me(this.session(req))]);
  const shops=authorized.filter(s=>(!q.shop||s.shopName===q.shop||s.id===q.shop)&&(!q.currency||marketCurrency[s.region]===q.currency));
  const result=saved?{shops,campaigns:q.section==='rules'?shops.flatMap(s=>this.collector.campaignDirectory(s)):[],issues:[],complete:true,collectedAt:null}:await this.campaigns(req,q,shops);
  const state=saved?loadWorkbench():recordWorkbenchEvents(result.campaigns.filter(c=>!c.periodHistorical),'live');
  const scope=(req as ScopedRequest).cockpitScope;
  const member={id:me.id,name:scope?.name||me.email,role:scope?.role||'admin',shops:shops.map(s=>s.shopName||s.shopId),sales:scope?.sales??true,commission:scope?.commission??true,enabled:true};
  const shopIds=new Set(shops.map(s=>String(s.shopId)));
  const visible=(id:string)=>shopIds.has(id.split(':')[0]);
  const alertPlans=new Map<string,{type:string;productIds?:number[];productImage?:string|null;products?:{id:number;name:string;image:string|null}[];spend?:number|null;roas?:number|null;targetRoas?:number|null}>();
  const weekSummaries=new Map<string,{from:string;to:string;spend:number|null;gmv:number|null;roas:number|null;orders:number|null}>();
  if(q.section==='alerts'){
   for(const shop of shops){
    for(const plan of this.collector.campaignDirectory(shop))alertPlans.set(plan.id,plan);
    if(typeof this.collector.campaignWeekSummary==='function'){
     for(const [id,summary] of this.collector.campaignWeekSummary(shop))weekSummaries.set(id,summary);
    }
   }
  }
  const alerts=q.section==='rules'?[]:Object.values(state.events).filter(a=>a.source==='live'&&visible(a.campaignId)&&(!q.from||a.date>=q.from)&&(!q.to||a.date<=q.to))
   .map(a=>{
    const plan=alertPlans.get(a.campaignId);
    const owner=shops.find(s=>String(s.shopId)===a.campaignId.split(':')[0]);
    const shopToday=owner?localDate(Date.now(),owner.region):null;
    const campaignType=a.campaignType??plan?.type;
    const statusInfo=this.planAlertStatus(shops,a.campaignId,campaignType);
    const lastObs=a.history?.at(-1);
    const useLivePlan=!!plan&&shopToday===a.date;
    const latestSpend=useLivePlan&&plan.spend!==undefined?plan.spend:(a.latestSpend??lastObs?.spend??a.spend??null);
    const latestRoas=useLivePlan&&plan.roas!==undefined?plan.roas:(a.latestRoas??lastObs?.roas??a.roas??null);
    const targetRoas=plan?.targetRoas??a.targetRoas??lastObs?.targetRoas??null;
    const shopName=owner?.shopName&&(/^\d+$/.test(a.shop)||!a.shop)?owner.shopName:a.shop;
    const weekSummary=weekSummaries.get(a.campaignId)??null;
    return {...a,shop:shopName,connectionId:owner?.id,shopToday,campaignType,productIds:a.productIds??plan?.productIds,
     productImage:a.productImage??plan?.productImage??plan?.products?.find(p=>p?.image)?.image??undefined,
     latestSpend,latestRoas,targetRoas,weekSummary,
     campaignStatus:statusInfo.campaignStatus,planInactive:statusInfo.planInactive,handled:state.handled[a.id]||null};
   }).sort((a,b)=>b.date.localeCompare(a.date)||(b.triggeredAt||'').localeCompare(a.triggeredAt||''));
  return {mode:'live',source:'live',version:state.version,member,members:[],shopOptions:authorized.map(s=>s.shopName||s.shopId),ruleShops:shops.map(s=>({key:String(s.shopId),name:s.shopName||String(s.shopId),currency:marketCurrency[s.region]})),
   currencies:[...new Set(authorized.filter(s=>!q.shop||s.shopName===q.shop||s.id===q.shop).map(s=>marketCurrency[s.region]).filter(Boolean))],
   campaigns:result.campaigns.filter(c=>saved||isActiveCampaign(c)).map(c=>{const {hours,products,productLabels,daily,...row}=c;const mapped=(products||productLabels)?.map(({id,name,image}:any)=>({id,name,image}));const productImage=row.productImage??mapped?.find((p:any)=>p?.image)?.image??null;return {...row,...(productImage?{productImage}:{}),products:mapped,riskReasons:saved||c.periodHistorical?[]:triggered(c,effectiveRule(state,c.id,c.shop))};}),
   costs:[],alerts:scope?.hiddenMenus?.includes('alerts')?[]:alerts,rules:scope?.hiddenMenus?.includes('rules')?[]:state.rules.filter(r=>r.shopKey?shopIds.has(r.shopKey):!r.campaignId||visible(r.campaignId)),adjustments:scope?.hiddenMenus?.includes('ads')?{}:Object.fromEntries(Object.entries(state.adjustments).filter(([id])=>visible(id))),
   notifications:null,edits:saved?[]:this.edits.list(shops.map(s=>s.id)),today:localDate(Date.now(),'PH'),recordedAt:null,collectedAt:result.collectedAt,
   collector:member.role==='admin'?this.collector.status():null,issues:result.issues,performancePending:!result.complete,
   trendWarming:!saved&&result.campaigns.some(c=>!c.periodHistorical&&c.previousRoas===null)};
 }

 @Get('campaigns/:id') async campaignDetail(@Req() req:Request,@Param('id') id:string,@Query() q:Record<string,string>){
  if(!/^\d{1,15}$/.test(id))throw new BadRequestException('广告计划编号无效');
  const shops=await this.shops(req,{},'ads'),shop=shops.find(s=>s.id===q.connection);if(!shop)throw new BadRequestException('请选择已授权广告店铺');
  const r=range({...q,from:q.from||q.to||localDate(Date.now(),shop.region),to:q.to||q.from||localDate(Date.now(),shop.region)});if(Date.parse(r.to)-Date.parse(r.from)>30*86400000)throw new BadRequestException('广告单次查询最多31天');
  const data=await this.campaigns(req,{from:r.from,to:r.to},[shop],true),campaign=data.campaigns.find(c=>c.platformId===id&&c.connectionId===shop.id);if(!campaign)throw new BadRequestException('计划不存在或未完整读取');
  if(campaign.productIds?.length&&(campaign.type==='gms'||campaign.periodHistorical&&!campaign.products)){
   const commerce=(await this.shops(req)).find(s=>s.shopId===shop.shopId);
   const metadata=await this.collector.campaignProducts({...shop,commerceId:commerce?.id},campaign.productIds);
   const labels=new Map(metadata.products.map(item=>[item.id,item]));
   const products=campaign.products?.map((item:any)=>({...item,...labels.get(item.id)}))||metadata.products;
   return {...campaign,name:campaignDisplayName(campaign,products),products,reportIssues:[...campaign.reportIssues||[],...metadata.issues.map(issue=>issue.message)]};
  }
  return campaign;
 }
 @Get('shop-performance') async shopPerformance(@Req() req:Request,@Query() q:Record<string,string>){
  const {from,to}=range({...q,from:q.from||q.to||localDate(Date.now(),'PH'),to:q.to||q.from||localDate(Date.now(),'PH')});
  if(Date.parse(to)-Date.parse(from)>30*86400000)throw new BadRequestException('全店推广单次查询最多31天');
  const shops=await this.shops(req,q,'ads'),rows:any[]=[],issues:any[]=[];
  for(const shop of shops)try{rows.push(await this.collector.shopPerformance(shop,from,to));}catch(e){issues.push(problem(shop,e));}
  return {rows,issues,complete:issues.length===0&&rows.every(r=>r.complete)};
 }
 @Post('campaigns/:id/settings') async platformEdit(@Req() req:Request,@Param('id') id:string,@Body() b:any){
  const shops=await this.shops(req,{},'ads'),shop=shops.find(s=>s.id===b?.connectionId&&s.environment==='live'&&s.status==='CONNECTED'&&s.appId===process.env.COCKPIT_ADS_APP_ID);
  if(!shop)throw new BadRequestException('请选择本系统已授权的广告店铺');
  const me=await this.client.me(this.session(req)),result=await this.edits.apply(shop.id,id,me.id,b);
  if(result.status==='CONFIRMED'){
   const plan=typeof this.collector.campaignDirectory==='function'?this.collector.campaignDirectory(shop).find((c:any)=>c.id===shop.shopId+':'+id):undefined;
   recordPlatformCooldown(shop.shopId+':'+id,localDate(Date.now(),shop.region),plan?.spend??null,shop.shopName||shop.shopId);
   this.collector.invalidateAds(shop);
  }
  return result;
 }
 @Post('campaigns/:id/reconcile') async reconcile(@Req() req:Request,@Param('id') id:string,@Body() b:any){
  const shops=await this.shops(req,{},'ads'),shop=shops.find(s=>s.id===b?.connectionId&&s.environment==='live'&&s.status==='CONNECTED'&&s.appId===process.env.COCKPIT_ADS_APP_ID);
  if(!shop)throw new BadRequestException('请选择本系统已授权的广告店铺');
  const me=await this.client.me(this.session(req));return this.edits.reconcile(shop.id,me.id,id);
 }
 @Post('workbench') async write(@Req() req:Request,@Body() b:any){
  if(!['rule','handle','adjustment'].includes(b?.action))throw new BadRequestException('当前阶段开放规则、预警处理和投放草稿');
  const [shops,me]=await Promise.all([this.shops(req,{},'ads'),this.client.me(this.session(req))]);
  // A handling note belongs to a saved event, even if its plan has since ended.
  const campaignId=b.action==='rule'?b.rule?.campaignId:b.campaignId;
  const planIds=b.action==='rule'&&b.targetKind==='plan'&&Array.isArray(b.targets)&&b.targets.length<=100?b.targets:[campaignId];
  const targetShopIds=new Set(planIds.filter((id:unknown):id is string=>typeof id==='string').map((id:string)=>id.split(':')[0]));
  const target=shops.filter(s=>targetShopIds.has(String(s.shopId)));
  const campaigns=b.action==='handle'||!target.length?[]:(b.action==='rule'&&b.inherit===true?(typeof this.collector.campaignDirectory==='function'?target.flatMap(s=>this.collector.campaignDirectory(s)):[]):(await this.campaigns(req,{},target)).campaigns);
  const scope=(req as ScopedRequest).cockpitScope;
  const member=scope?{...scope,id:me.id,shops:shops.map(s=>s.shopName||s.shopId)}:undefined;
  return mutateWorkbench('admin',{...b,source:'live'},{campaigns,actor:me.email,member,shopIds:shops.map(s=>String(s.shopId)),shopCurrencies:Object.fromEntries(shops.map(s=>[String(s.shopId),marketCurrency[s.region]]))});
 }
}
