import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CockpitController,cockpitOffline,sampleOrders,summarizeSales} from '../src/cockpit';
test('sales uses minor units, avoids overlapping refund deductions and rejects mixed currencies',()=>{
 const ph=sampleOrders.filter(o=>o.currency==='PHP');const result=summarizeSales(ph);
 assert.equal(result.gross,172000);assert.equal(result.net,147500);assert.equal(result.exceptionRate,1/2);assert.equal(result.refundRate,1/3);assert.equal(result.returnRate,1/3);
 assert.throws(()=>summarizeSales(sampleOrders));assert.throws(()=>summarizeSales([{...ph[0],cancelled:100000,refund:50000}]));
 assert.equal(summarizeSales([]).exceptionRate,null);
});
test('offline data is explicitly enabled, empty by default, production cannot bypass authentication',()=>{
 const prev=process.env.COCKPIT_OFFLINE,node=process.env.NODE_ENV;
 try{const controller=new CockpitController();process.env.COCKPIT_OFFLINE='true';process.env.NODE_ENV='production';assert.equal(cockpitOffline(),false);assert.throws(()=>controller.sales({sample:'true'}));
 process.env.NODE_ENV='test';assert.equal(controller.sales({}).orders.length,0);
 const filtered=controller.sales({sample:'true',market:'PH',from:'2026-11-01',to:'2026-11-30',status:'部分退款'});assert.equal(filtered.orders.length,1);assert.equal(filtered.rates.count,3);assert.equal(filtered.rates.exceptionRate,1/2);
 assert.throws(()=>controller.sales({from:'2026-02-31'}));assert.throws(()=>controller.sales({from:'2026-11-30',to:'2026-11-01'}));
 process.env.COCKPIT_OFFLINE='false';assert.throws(()=>controller.sales({}));
 }finally{if(prev===undefined)delete process.env.COCKPIT_OFFLINE;else process.env.COCKPIT_OFFLINE=prev;if(node===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=node;}
});

test('a cancelled order only enters the verified exception list with shipment evidence',async()=>{
 const {abnormalOrder,orderMatchesStatus}=await import('../src/cockpit-order-policy');
 const order={id:'cancelled',shop:'S',market:'PH',currency:'PHP',date:'2026-12-10',
  gross:100,cancelled:100,refund:0,net:0,returned:false,status:'已取消',
  rawOrder:{order_status:'CANCELLED',shipping_carrier:'Carrier',ship_by_date:1796860800}};
 assert.equal(abnormalOrder(order),false);
 assert.equal(orderMatchesStatus(order,'异常'),false);
 assert.equal(orderMatchesStatus({...order,shipmentConfirmed:true},'异常'),true);
});

test('verified return proportion only uses shipped orders, including in-transit COD cancellations',async()=>{
 const {shippedExceptionSummary}=await import('../src/cockpit-order-policy');
 const base={id:'sale',shop:'S',market:'PH',currency:'PHP',date:'2026-12-10',
  gross:100,cancelled:0,refund:0,net:100,returned:false,status:'已完成'};
 const cancelled={...base,id:'cod-cancelled',status:'已取消',cancelled:100,net:0,rawOrder:{order_status:'CANCELLED',payment_method:'COD'}};
 assert.deepEqual(shippedExceptionSummary([base,cancelled,{...base,id:'unpaid',status:'待付款'}]),{shippedCount:1,shippedExceptions:0,exceptionRate:0});
 assert.deepEqual(shippedExceptionSummary([base,{...cancelled,shipmentConfirmed:true}]),{shippedCount:2,shippedExceptions:1,exceptionRate:.5});
 assert.equal(shippedExceptionSummary([cancelled]).exceptionRate,null);
});
