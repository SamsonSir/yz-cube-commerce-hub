import {validOrder} from './cockpit-order-policy';
import type {SalesOrder} from './cockpit';
import {summarizeSales} from './cockpit';

type RefundOrder = {id:string;refund:number|null;reason:string|null};
type ProductRefunds = {
 id:string;name:string;shop:string;connectionId?:string;currency:string;image:string|null;
 orders:Set<string>;pending:Set<string>;confirmed:Map<string,RefundOrder>;
};

function refundAttribution(o:SalesOrder,id:string,items:any[]){
 if(o.refund===0&&(o.status==='已取消'||o.status==='待付款'))return {attributed:false,pending:false,reason:null};
 const accepted=(o.rawReturns||[]).filter(r=>r.status==='ACCEPTED');
 const onlyProduct=items.every(item=>item?.item_id!=null&&String(item.item_id)===id);
 const applicable=[];
 let missingItemIds=false;
 for(const record of accepted){
  const lines=[...(Array.isArray(record.item)?record.item:[]),...(Array.isArray(record.items)?record.items:[])];
  const unknown=!lines.length||lines.some(line=>line?.item_id==null);
  if(unknown)missingItemIds=true;
  if(lines.some(line=>String(line?.item_id)===id)||(onlyProduct&&unknown))applicable.push(record);
 }
 const positiveOrder=(o.refund??0)>0;
 const attributed=!o.historical&&(
  (positiveOrder&&(applicable.length>0||(onlyProduct&&!accepted.length)))||
  (o.refund==null&&applicable.some(r=>typeof r.refund_amount==='number'&&r.refund_amount>0))
 );
 const pending=!attributed&&(o.historical||o.refund==null||o.returnsComplete===false||
  (positiveOrder&&(!accepted.length||missingItemIds||onlyProduct)));
 const reasons=applicable.flatMap(r=>[r.reason,r.text_reason]).filter((reason):reason is string=>typeof reason==='string'&&!!reason.trim());
 return {attributed,pending,reason:[...new Set(reasons)].join('；')||null};
}

function productRefundReport(orders:SalesOrder[]){
 const products=new Map<string,ProductRefunds>();
 for(const order of orders){
  const items=Array.isArray(order.rawOrder?.item_list)?order.rawOrder.item_list as any[]:[];
  for(const item of items){
   if(item?.item_id==null)continue;
   const id=String(item.item_id),key=JSON.stringify([order.connectionId||order.shop,order.currency,id]);
   let row=products.get(key);
   if(!row){
    row={id,name:item.item_name||id,shop:order.shop,connectionId:order.connectionId,currency:order.currency,image:null,
     orders:new Set(),pending:new Set(),confirmed:new Map()};
    products.set(key,row);
   }
   const image=item.image_info?.image_url;
   if(!row.image&&typeof image==='string'&&image.startsWith('https://'))row.image=image;
   if(row.orders.has(order.id))continue;
   row.orders.add(order.id);
   const {attributed,pending,reason}=refundAttribution(order,id,items);
   if(attributed)row.confirmed.set(order.id,{id:order.id,refund:order.refund,reason});
   else if(pending)row.pending.add(order.id);
  }
 }
 return [...products.values()].map(({orders,pending,confirmed,...product})=>({...product,count:orders.size,pendingCount:pending.size,
  refundCount:confirmed.size,rate:pending.size?null:confirmed.size/orders.size,refundOrders:[...confirmed.values()]}))
  .sort((a,b)=>b.refundCount-a.refundCount||b.count-a.count||a.id.localeCompare(b.id));
}

export function precedingPeriod(from:string,to:string){
 const start=Date.parse(from),end=Date.parse(to),day=86400000;
 const date=(t:number)=>new Date(t).toISOString().slice(0,10);
 return {from:date(start-(end-start+day)),to:date(start-day)};
}

// A missing order, unidentified item or incomplete returns feed can affect the denominator
// or the numerator for any product of that shop.
export function compareRefundProducts(current:SalesOrder[],prior:SalesOrder[],currentReady:Set<string>,priorReady:Set<string>){
 const key=(p:{connectionId?:string;shop:string;currency:string;id:string})=>JSON.stringify([p.connectionId||p.shop,p.currency,p.id]);
 const before=new Map(productRefundReport(prior).map(p=>[key(p),p]));
 const now=new Map(productRefundReport(current).map(p=>[key(p),p]));
 return [...new Set([...now.keys(),...before.keys()])].map(k=>{
  const n=now.get(k),b=before.get(k),p=(n||b)!,shop=p.connectionId||p.shop;
  const rate=currentReady.has(shop)?n?.rate??null:null, priorRate=priorReady.has(shop)?b?.rate??null:null;
  return {...p,count:n?.count??0,refundCount:n?.refundCount??0,pendingCount:n?.pendingCount??0,
   refundOrders:n?.refundOrders??[],rate,priorRate,priorCount:b?.count??0,
   priorRefundCount:b?.refundCount??0,change:rate!==null&&priorRate!==null?rate-priorRate:null,
   priorStatus:!priorReady.has(shop)||b?.pendingCount?'上期记录待核':!b?'上期无订单':null};
 });
}
export function completeProductItems(orders:SalesOrder[]){
 return orders.every(o=>!o.historical&&Array.isArray(o.rawOrder?.item_list)&&o.rawOrder.item_list.length>0&&o.rawOrder.item_list.every((i:any)=>i?.item_id!=null));
}

export function matchesProductSearch(o:SalesOrder,search:string|undefined){
 const refunded=search?.startsWith('退款商品#');
 if(!refunded&&!search?.startsWith('商品#'))return undefined;
 const id=search!.slice(refunded?'退款商品#'.length:'商品#'.length);
 const items=Array.isArray(o.rawOrder?.item_list)?o.rawOrder.item_list as any[]:[];
 return items.some(i=>String(i?.item_id)===id)&&(!refunded||refundAttribution(o,id,items).attributed);
}
export function salesAnalytics(orders:SalesOrder[],from:string,to:string,productOrders:SalesOrder[]=orders){
 const days:string[]=[];for(let at=Date.parse(from);Number.isFinite(at)&&at<=Date.parse(to)&&days.length<94;at+=86400000)days.push(new Date(at).toISOString().slice(0,10));
 const byCurrency=new Map<string,Map<string,SalesOrder[]>>();
 for(const order of orders){
  let dates=byCurrency.get(order.currency);
  if(!dates){dates=new Map();byCurrency.set(order.currency,dates);}
  let day=dates.get(order.date);
  if(!day){day=[];dates.set(order.date,day);}
  day.push(order);
 }
 const daily=Array.from(byCurrency,([currency,dates])=>({currency,points:days.map(date=>({date,...summarizeSales(dates.get(date)||[]),currency}))}));
 const validSales=Array.from(byCurrency,([currency,dates])=>{
  const all=Array.from(dates.values()).flat(), valid=all.filter(validOrder);
  const known=all.every(o=>o.net!=null&&!o.historical&&o.returnsComplete!==false);
  const net=known?valid.reduce((sum,o)=>sum+o.net!,0):null;
  return {currency,count:known?valid.length:null,net,average:net!=null&&valid.length?Math.round(net/valid.length):null};
 });
 return {daily,validSales,orderCounts:{total:orders.length,unpaid:orders.filter(o=>o.status==='待付款').length,cancelled:orders.filter(o=>o.status==='已取消').length,refunded:orders.filter(o=>(o.refund||0)>0).length,valid:orders.some(o=>o.net===null||o.historical)?null:orders.filter(validOrder).length},products:productRefundReport(productOrders)};
}
