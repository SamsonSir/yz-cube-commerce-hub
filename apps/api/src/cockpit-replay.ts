import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import type {SalesOrder} from './cockpit';
const directory=()=>process.env.COCKPIT_REPLAY_DIR||resolve(__dirname,'../../../specs/verification/shopee-full-audit-20261027');
export function replayOrders():SalesOrder[]{
 const base=directory(),ordersFile=resolve(base,'live-complex-refund-orders-20261028.json'),incomeFile=resolve(base,'live-complex-refund-escrow-20261028.json');
 if(!existsSync(ordersFile)||!existsSync(incomeFile))return [];
 const orders=JSON.parse(readFileSync(ordersFile,'utf8')),incomes=JSON.parse(readFileSync(incomeFile,'utf8'));
 const metaFile=resolve(base,'live-refund-finance-ui-reconciled-20261028.json');const metadata=existsSync(metaFile)?JSON.parse(readFileSync(metaFile,'utf8')):{};return mapReplay(orders,incomes,metadata.shop_id?`历史店铺 · ${metadata.shop_id}`:'历史店铺（未记录店铺编号）');
}
const minor=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?Math.round(value*100):null;
/** Keep buyer payment, product sales and escrow income separate. Unknown is never zero. */
export function mapReplay(orderCalls:any[],incomeCalls:any[],shop='历史店铺'):SalesOrder[]{
 const income=new Map<string,any>();for(const call of incomeCalls){const body=call.body;if(call.api==='payment/get_escrow_detail'&&!body?.error&&body?.response?.order_sn)income.set(body.response.order_sn,body.response);}
 const unique=new Map<string,SalesOrder>();
 for(const call of orderCalls){if(call.api!=='order/get_order_detail'||call.body?.error)continue;
 for(const order of call.body?.response?.order_list||[]){
  if(typeof order.order_sn!=='string'||!Number.isFinite(order.create_time))continue;
  const escrow=income.get(order.order_sn),finance=escrow?.order_income;
  const gross=order.order_status==='UNPAID'?0:minor(finance?.original_cost_of_goods_sold),refund=['CANCELLED','UNPAID'].includes(order.order_status)?0:finance?.seller_return_refund<0?minor(-finance.seller_return_refund):null;
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(order.create_time*1000));
  unique.set(order.order_sn,{id:order.order_sn,shop,market:'PH',currency:'PHP',date,gross,cancelled:order.order_status==='CANCELLED'?gross:0,refund,returned:order.item_list?.some((i:any)=>i.returned_qty>0)===true,status:({COMPLETED:'已完成',CANCELLED:'已取消',READY_TO_SHIP:'待发货',SHIPPED:'已发货'} as Record<string,string>)[order.order_status]||order.order_status,
   historical:true,buyerPaid:minor(order.total_amount),rawOrder:order,rawEscrow:escrow||null,sourceFiles:['live-complex-refund-orders-20261028.json','live-complex-refund-escrow-20261028.json'],
   // Historical samples do not establish the final post-completion refund amount.
   net:null});
 }}return [...unique.values()].sort((a,b)=>b.date.localeCompare(a.date));
}
export function replayMetadata(){const orders=replayOrders(),dates=orders.map(o=>o.date).sort();return {available:orders.length>0,count:orders.length,recordedAt:'2026-10-28',from:dates[0]||null,to:dates.at(-1)||null,coverage:'历史核验样本，非店铺全量订单；不代表期间真实销售总额或异常比例'};}
