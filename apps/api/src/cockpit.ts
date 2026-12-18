import {orderMatchesStatus,completedReturn,shippedExceptionSummary} from './cockpit-order-policy';
import {matchesProductSearch,salesAnalytics,compareRefundProducts,precedingPeriod,completeProductItems} from './cockpit-analytics';
import {memberContext,workbenchData,costMetrics,loadWorkbench,alertInbox} from './cockpit-workbench';
import {replayOrders,replayMetadata} from './cockpit-replay';
import {BadRequestException,Controller,ForbiddenException,Get,Query,Headers,Post,Body} from '@nestjs/common';

import {cockpitOffline} from './cockpit-mode';
export {cockpitOffline} from './cockpit-mode';
export type SalesOrder={id:string;connectionId?:string;shopId?:string;rawReturns?:any[];returnsComplete?:boolean;financeIssue?:string|null;financeBasis?:string;sourceReadAt?:number;shipmentConfirmed?:boolean;financeProvisional?:boolean;shop:string;market:string;currency:string;date:string;gross:number|null;cancelled:number|null;refund:number|null;historical?:boolean;net?:number|null;buyerPaid?:number|null;rawOrder?:Record<string,unknown>;rawEscrow?:Record<string,unknown>|null;sourceFiles?:string[];returnCompleted?:boolean;returned:boolean;status:string};
export const sampleOrders:SalesOrder[]=[
 {id:'SAMPLE-PH-001',shop:'菲律宾示例店铺',market:'PH',currency:'PHP',date:'2026-11-24',gross:128000,cancelled:0,refund:0,returned:false,status:'已完成'},
 {id:'SAMPLE-PH-002',shop:'菲律宾示例店铺',market:'PH',currency:'PHP',date:'2026-11-23',gross:18000,cancelled:18000,refund:0,returned:false,status:'已取消'},
 {id:'SAMPLE-PH-003',shop:'菲律宾示例店铺',market:'PH',currency:'PHP',date:'2026-11-22',gross:26000,cancelled:0,refund:6500,returnCompleted:true,returned:true,status:'部分退款'},
 {id:'SAMPLE-MY-001',shop:'马来西亚示例店铺',market:'MY',currency:'MYR',date:'2026-11-24',gross:9800,cancelled:0,refund:0,returned:false,status:'已完成'},
 {id:'SAMPLE-MY-002',shop:'马来西亚示例店铺',market:'MY',currency:'MYR',date:'2026-11-21',gross:1200,cancelled:0,refund:1200,returned:false,status:'已退款'},
];
/** Monetary input is integer minor units. Refund must exclude already-cancelled value. */
export function summarizeSales(orders:SalesOrder[]){
 const currencies=new Set(orders.map(o=>o.currency));
 if(currencies.size>1)throw new BadRequestException('不同币种不可直接合计');
 for(const o of orders)if([o.gross,o.cancelled,o.refund].some(v=>v!==null&&(!Number.isSafeInteger(v)||v<0))||(o.gross!==null&&o.cancelled!==null&&o.refund!==null&&o.cancelled+o.refund>o.gross))throw new BadRequestException('订单金额不完整或存在重复扣减');
 const sum=(key:'gross'|'cancelled'|'refund')=>orders.some(o=>o[key]===null)?null:orders.reduce((v,o)=>v+(o[key]||0),0);
 const gross=sum('gross'),cancelled=sum('cancelled'),refund=sum('refund');
 const count=orders.length,rate=(n:number)=>count?n/count:null;
 return {currency:orders[0]?.currency||null,gross,cancelled,refund,net:orders.some(o=>o.historical)||gross===null||cancelled===null||refund===null?null:gross-cancelled-refund,count,cancelRate:rate(orders.filter(o=>(o.cancelled||0)>0).length),refundRate:rate(orders.filter(o=>(o.refund||0)>0).length),returnRate:rate(orders.filter(completedReturn).length),...shippedExceptionSummary(orders)};
}
@Controller('cockpit')
export class CockpitController{
 @Get('diagnostics') diagnostics(@Headers('x-cockpit-member') profile?:string){if(!cockpitOffline())throw new ForbiddenException('离线开发模式未开启');memberContext(profile);return {mode:'offline',connections:[],jobs:[]};}
 private notifications(profile?:string,mark?:{id:unknown}){
  if(!cockpitOffline())throw new ForbiddenException('离线开发模式未开启');
  const {member}=memberContext(profile);
  return alertInbox('preview-'+member.id,e=>e.source!=='live'&&(member.role==='admin'||member.shops.includes(e.shop)),mark);
 }
 @Get('inbox') inbox(@Headers('x-cockpit-member') profile?:string){return this.notifications(profile);}
 @Post('inbox/read') readNotification(@Body() body:{id?:unknown},@Headers('x-cockpit-member') profile?:string){return this.notifications(profile,{id:body?.id});}
 @Get('replay') replay(){if(!cockpitOffline())throw new ForbiddenException('离线开发模式未开启');return replayMetadata();}
 @Get('finance') finance(@Query() q:Record<string,string>,@Headers('x-cockpit-member') profile?:string){
  const sales=this.sales({...q,status:'',search:''},profile),{member}=memberContext(profile),availableCosts=workbenchData(q.source==='sample'?'sample':'history').costs.filter(c=>(member.role==='admin'||member.shops.includes(c.shop))&&(!q.market||c.market===q.market)&&(!q.currency||c.currency===q.currency)),costs=availableCosts.filter(c=>(!q.shop||c.shop===q.shop)&&(!q.from||c.date>=q.from)&&(!q.to||c.date<=q.to));
  const rows=[...new Set(costs.map(c=>c.shop))].map(shop=>{const group=costs.filter(c=>c.shop===shop),sum=(k:'adSpend'|'bonusUsed'|'meta'|'commission')=>group.some(c=>c[k]===null)?null:group.reduce((n,c)=>n+c[k]!,0),netSales=member.sales?sales.shops.find(s=>s.shop===shop)?.net??null:null,row={...group[0],adSpend:sum('adSpend'),bonusUsed:sum('bonusUsed'),meta:sum('meta'),commission:member.commission?sum('commission'):null,netSales};const trend=[];
   if(q.trend==='daily'&&q.shop&&member.sales){
    if(Date.parse(q.to)-Date.parse(q.from)>93*86400000)throw new BadRequestException('查询范围需在93天以内');
    for(let day=Date.parse(q.from);day<=Date.parse(q.to);day+=86400000){
     const date=new Date(day).toISOString().slice(0,10),daily=group.filter(r=>r.date===date);
     const salesDay=sales.orders.filter(o=>o.shop===shop&&o.currency===row.currency&&o.date===date);
     const netSales=salesDay.length?summarizeSales(salesDay).net:null;
     const cost=daily.length===1?daily[0]:undefined,values=cost?costMetrics({...cost,netSales}):undefined;
     const fees=values?.fees??null;
     trend.push({date,netSales,fees,cash:values?.cash??null,meta:cost?.meta??null,rate:netSales!=null&&netSales>0&&fees!=null?fees/netSales:null});
    }
   }
   return {...row,...costMetrics(row),from:q.from,to:q.to,...(trend.length?{trend}:{})};});return {rows,issues:[],availableShops:[...new Set(availableCosts.map(c=>c.shop))]};
 }
 @Get('sales') sales(@Query() q:Record<string,string>,@Headers('x-cockpit-member') profile?:string){
  if(!cockpitOffline())throw new ForbiddenException('离线开发模式未开启');
  for(const key of ['from','to'])if(q[key]&&(!/^\d{4}-\d{2}-\d{2}$/.test(q[key])||!Number.isFinite(Date.parse(q[key]))||new Date(q[key]).toISOString().slice(0,10)!==q[key]))throw new BadRequestException('请选择有效日期');
  if(q.from&&q.to&&q.from>q.to)throw new BadRequestException('开始日期不能晚于结束日期');
  const historical=q.source==='history';const source=historical?replayOrders():q.sample==='true'?sampleOrders:[];
  const {member}=memberContext(profile);const scoped=source.filter(o=>member.role==='admin'||member.shops.includes(o.shop));const base=scoped.filter(o=>(!q.market||o.market===q.market)&&(!q.shop||o.shop===q.shop)&&(!q.from||o.date>=q.from)&&(!q.to||o.date<=q.to));
  const rows=base.filter(o=>(!q.currency||o.currency===q.currency)&&orderMatchesStatus(o,q.status)&&(matchesProductSearch(o,q.search)??(!q.search||`${o.id} ${o.shop} ${Array.isArray(o.rawOrder?.item_list)?o.rawOrder.item_list.map((i:any)=>i.item_name||i.item_sku||'').join(' '):''}`.toLowerCase().includes(q.search.toLowerCase()))));
  const rateBase=base.filter(o=>!q.currency||o.currency===q.currency);const denominator=rateBase.length;const rate=(n:number)=>denominator?n/denominator:null;
  const rates={count:denominator,cancelRate:rate(rateBase.filter(o=>(o.cancelled||0)>0).length),refundRate:rate(rateBase.filter(o=>(o.refund||0)>0).length),returnRate:rate(rateBase.filter(completedReturn).length),...shippedExceptionSummary(rateBase)};
  const groups=[...new Set(rows.map(o=>o.currency))].map(currency=>summarizeSales(rows.filter(o=>o.currency===currency)));
  const shops=[...new Set(rows.map(o=>o.shop))].map(shop=>({shop,market:rows.find(o=>o.shop===shop)!.market,...summarizeSales(rows.filter(o=>o.shop===shop))}));
  if(historical){rates.cancelRate=null;rates.refundRate=null;rates.returnRate=null;rates.exceptionRate=null;}
  if(!member.sales)return {historical,replay:historical?replayMetadata():null,rates:{count:0,cancelRate:null,refundRate:null,returnRate:null,exceptionRate:null},mode:'offline',sample:q.sample==='true',orders:[],groups:[],shops:[],availableShops:[],restricted:true};
  let comparison;
  if(q.view==='products'&&q.from&&q.to){
   const period=precedingPeriod(q.from,q.to);
   const previous=scoped.filter(o=>o.date>=period.from&&o.date<=period.to&&(!q.market||o.market===q.market)&&(!q.shop||o.shop===q.shop)&&(!q.currency||o.currency===q.currency));
   const ready=(orders:SalesOrder[])=>new Set([...new Set(orders.map(o=>o.connectionId||o.shop))].filter(shop=>completeProductItems(orders.filter(o=>(o.connectionId||o.shop)===shop))));
   comparison={products:compareRefundProducts(rateBase,previous,ready(rateBase),ready(previous)),productPeriod:period};
  }
  return {...salesAnalytics(rows,q.from||rows.map(o=>o.date).sort()[0]||'',q.to||rows.map(o=>o.date).sort().at(-1)||'',q.view==='overview'||q.view==='analysis'||q.view==='comparison'?[]:rateBase),...comparison,currencies:[...new Set(base.map(o=>o.currency))],historical,replay:historical?replayMetadata():null,rates,mode:'offline',sample:q.sample==='true',orders:rows,groups,shops,availableShops:[...new Set(scoped.filter(o=>!q.market||o.market===q.market).map(o=>o.shop))]};
 }
}
