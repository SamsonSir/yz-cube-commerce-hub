import type {SalesOrder} from './cockpit';
import {goodsRefund} from './cockpit-refunds';
import {minor} from './cockpit-money';
export {minor} from './cockpit-money';
import type {Campaign} from './cockpit-workbench';
export const marketCurrency:Record<string,string>={PH:'PHP',MY:'MYR',SG:'SGD',TH:'THB',VN:'VND',ID:'IDR',TW:'TWD',BR:'BRL'};
export const marketZone:Record<string,string>={PH:'Asia/Manila',MY:'Asia/Kuala_Lumpur',SG:'Asia/Singapore',TH:'Asia/Bangkok',VN:'Asia/Ho_Chi_Minh',ID:'Asia/Jakarta',TW:'Asia/Taipei',BR:'America/Sao_Paulo'};
const timeZones=[...new Set([...Object.values(marketZone),'UTC'])];
const datesByZone=new Map(timeZones.map(timeZone=>[timeZone,new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'})]));
const hoursByZone=new Map(timeZones.map(timeZone=>[timeZone,new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',hourCycle:'h23'})]));
export const localDate=(time:number,region:string)=>datesByZone.get(marketZone[region]||'UTC')!.format(time);
export const platformDate=(date:string)=>date.split('-').reverse().join('-');
export const localHour=(time:number,region:string)=>Number(hoursByZone.get(marketZone[region]||'UTC')!.format(time));
export function dateBounds(date:string,region:string){const offset=({BR:3,PH:-8,MY:-8,SG:-8,TW:-8,TH:-7,VN:-7,ID:-7} as Record<string,number>)[region];if(offset===undefined)throw Error('该站点时区尚未配置');return Date.parse(date)/1000+offset*3600;}
const statuses:Record<string,string>={COMPLETED:'已完成',CANCELLED:'已取消',READY_TO_SHIP:'待发货',SHIPPED:'已发货',UNPAID:'待付款',PROCESSED:'处理中',TO_CONFIRM_RECEIVE:'待收货',IN_CANCEL:'取消中',TO_RETURN:'退货中'};
export function mapLiveOrder(raw:any,shop:any,escrow?:any,returns:any[]=[],returnsComplete=false):SalesOrder{
 const income=escrow?.order_income,current=minor(income?.cost_of_goods_sold);
 const cancelled=raw.order_status==='CANCELLED',unpaid=raw.order_status==='UNPAID',gross=unpaid?0:minor(income?.original_cost_of_goods_sold);
 // seller_return_refund also appears on cancellations; never subtract it as a second buyer refund.
 const validReturns=returns.filter(r=>r.status!=='CANCELLED');
 const result=goodsRefund(income,validReturns,raw.currency||marketCurrency[shop.region]);
 const refund=cancelled||unpaid?0:(current!==0||raw.order_status==='COMPLETED'||validReturns.length>0)?result.refund:null;
 const returned=validReturns.some(r=>r.return_solution===0),returnCompleted=validReturns.some(r=>r.return_solution===0&&r.logistics_status==='LOGISTICS_DELIVERY_DONE');
 const net=gross===null||refund===null?null:cancelled?0:gross-refund;
 const financeIssue=unpaid?null:!income?'结算详情暂未取得':cancelled?null:result.issue;
 return {id:raw.order_sn,connectionId:shop.id,shopId:shop.shopId,shop:shop.shopName||shop.shopId,market:shop.region,currency:raw.currency||marketCurrency[shop.region],date:localDate(raw.create_time*1000,shop.region),gross,cancelled:cancelled?gross:0,refund,returned,returnCompleted,status:cancelled?'已取消':refund!==null&&refund>0?(net===0?'已退款':'部分退款'):statuses[raw.order_status]||raw.order_status,buyerPaid:minor(raw.total_amount),rawOrder:raw,rawEscrow:escrow||null,rawReturns:returns,returnsComplete,financeIssue,financeBasis:unpaid?'待付款订单不计销售额':result.basis,financeProvisional:!['COMPLETED','CANCELLED'].includes(raw.order_status),net};
}
export type HourMetric={hour:number;spend:number|null;gmv:number|null;roas:number|null;impressions:number|null;clicks:number|null};
export function attributedOrders(rows:{date:string;broad_order?:number}[],from:string,to:string){
 const days=(Date.parse(to)-Date.parse(from))/86400000+1;
 if(!rows.length||rows.length!==days||new Set(rows.map(r=>r.date)).size!==days)return null;
 let count=0;
 for(const r of rows){
  const day=r.date.split('-').reverse().join('-');
  if(day<from||day>to||!Number.isSafeInteger(r.broad_order)||r.broad_order!<0)return null;
  count+=r.broad_order!;
 }
 return count;
}
export function campaignMetrics(daily:any,hourly:any,date:string,region:string,now=Date.now()){
 const day=platformDate(date),rows=(Array.isArray(daily)?daily:[]).filter((x:any)=>x.date===day);
 const sum=(key:string)=>rows.length&&rows.every((x:any)=>typeof x[key]==='number'&&Number.isFinite(x[key]))?minor(rows.reduce((n:number,x:any)=>n+x[key],0)):null;
 const spend=sum('expense'),gmv=sum('broad_gmv'),roas=spend!==null&&spend>0&&gmv!==null?gmv/spend:null;
 const hours:HourMetric[]=(Array.isArray(hourly)?hourly:[]).filter((x:any)=>x.date===day&&Number.isInteger(x.hour)&&x.hour>=0&&x.hour<=23).map((x:any)=>{const spend=minor(x.expense),gmv=minor(x.broad_gmv);return {hour:x.hour,spend,gmv,roas:spend!==null&&spend>0&&gmv!==null?gmv/spend:null,impressions:typeof x.impression==='number'?x.impression:null,clicks:typeof x.clicks==='number'?x.clicks:null};}).sort((a:HourMetric,b:HourMetric)=>a.hour-b.hour);
 const hour=localHour(now,region),last=hours.find(x=>x.hour===hour-1),previous=hours.find(x=>x.hour===hour-2);
 return {spend,gmv,roas,hours,hourSpend:last?.spend??null,previousHourSpend:previous?.spend??null,previousRoas:null,observedAt:new Date(now).toISOString()};
}
export function performanceCampaign(raw:any,shop:any,date:string):Campaign{const c=raw.common_info||{};return {id:shop.shopId+':'+String(raw.campaign_id),platformId:String(raw.campaign_id),connectionId:shop.id,biddingMethod:c.bidding_method,targetRoas:typeof raw.auto_bidding_info?.roas_target==='number'?raw.auto_bidding_info.roas_target:null,name:c.ad_name||String(raw.campaign_id),shop:shop.shopName||shop.shopId,market:shop.region,currency:marketCurrency[shop.region],status:c.campaign_status,type:c.ad_type,budget:minor(c.campaign_budget),productIds:c.item_id_list||[],spend:null,gmv:null,roas:null,hourSpend:null,previousHourSpend:null,previousRoas:null,historical:false,date};}

export function campaignDisplayName(plan:Pick<Campaign,'type'|'name'|'productIds'>,products:ReadonlyArray<{id:number;name:string}>){
 if(plan.type==='gms'||plan.productIds.length!==1)return plan.name;
 const id=plan.productIds[0],name=products.find(product=>product.id===id)?.name?.trim();
 return name&&name!=='商品 '+id?name:plan.name;
}
