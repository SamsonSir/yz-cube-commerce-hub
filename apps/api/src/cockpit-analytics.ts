import {validOrder} from './cockpit-order-policy';
import type {SalesOrder} from './cockpit';
import {summarizeSales} from './cockpit';

export function salesAnalytics(orders:SalesOrder[],from:string,to:string,productOrders:SalesOrder[]=orders){
 const days:string[]=[];for(let at=Date.parse(from);Number.isFinite(at)&&at<=Date.parse(to)&&days.length<94;at+=86400000)days.push(new Date(at).toISOString().slice(0,10));
 const currencies=[...new Set(orders.map(o=>o.currency))];
 const daily=currencies.map(currency=>({currency,points:days.map(date=>{const rows=orders.filter(o=>o.date===date&&o.currency===currency);return {date,...summarizeSales(rows),currency};})}));
 const midpoint=days[Math.floor(days.length/2)]||to;
 const products=new Map<string,{id:string;name:string;shop:string;currency:string;orders:Set<string>;refunds:Set<string>;early:Set<string>;earlyRefunds:Set<string>;late:Set<string>;lateRefunds:Set<string>;unknown:boolean}>();
 for(const o of productOrders){
  const items=Array.isArray(o.rawOrder?.item_list)?o.rawOrder.item_list as any[]:[];
  for(const item of items){
   if(item.item_id==null)continue;const id=String(item.item_id),key=`${o.connectionId||o.shop}:${id}`,orderKey=o.id;
   let row=products.get(key);if(!row){row={id,name:item.item_name||id,shop:o.shop,currency:o.currency,orders:new Set(),refunds:new Set(),early:new Set(),earlyRefunds:new Set(),late:new Set(),lateRefunds:new Set(),unknown:false};products.set(key,row);}
   row.orders.add(orderKey);const early=o.date<midpoint;(early?row.early:row.late).add(orderKey);
   if(o.refund===null||o.historical||o.returnsComplete===false)row.unknown=true;
   const valid=(o.rawReturns||[]).filter(r=>r.status==='ACCEPTED');
   // Attribute only effective refunds with matching product evidence, never the whole order to every item.
   const matches=valid.some(r=>Array.isArray(r.item)&&r.item.some((i:any)=>String(i.item_id)===id))||valid.some(r=>Array.isArray(r.items)&&r.items.some((i:any)=>String(i.item_id)===id));
   if((o.refund||0)>0&&(matches||new Set(items.map(i=>i.item_id)).size===1)){row.refunds.add(orderKey);(early?row.earlyRefunds:row.lateRefunds).add(orderKey);}
   else if((o.refund||0)>0&&!matches&&!valid.every(r=>(Array.isArray(r.item)&&r.item.length>0)||(Array.isArray(r.items)&&r.items.length>0)))row.unknown=true;
   else if((o.refund||0)>0&&!matches&&valid.length===0)row.unknown=true;
  }
 }
 return {daily,orderCounts:{total:orders.length,unpaid:orders.filter(o=>o.status==='待付款').length,cancelled:orders.filter(o=>o.status==='已取消').length,refunded:orders.filter(o=>(o.refund||0)>0).length,valid:orders.some(o=>o.net===null||o.historical)?null:orders.filter(validOrder).length},products:[...products.values()].map(r=>{const before=r.early.size&&!r.unknown?r.earlyRefunds.size/r.early.size:null,after=r.late.size&&!r.unknown?r.lateRefunds.size/r.late.size:null;return {id:r.id,name:r.name,shop:r.shop,currency:r.currency,count:r.orders.size,refundCount:r.unknown?null:r.refunds.size,rate:r.unknown?null:r.refunds.size/r.orders.size,before,after,change:before===null||after===null?null:after-before};}).sort((a,b)=>(b.change??-Infinity)-(a.change??-Infinity)),comparison:{from,midpoint,to}};
}
