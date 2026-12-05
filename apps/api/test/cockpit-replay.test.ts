import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mapReplay} from '../src/cockpit-replay';
import {summarizeSales} from '../src/cockpit';
test('replay joins orders by ID, keeps missing money unknown and never infers final sales from escrow',()=>{
 const orders=[{api:'order/get_order_detail',body:{response:{order_list:[{order_sn:'fixture-A',create_time:1787887672,order_status:'COMPLETED',total_amount:100,item_list:[{returned_qty:1}]},{order_sn:'fixture-B',create_time:1787887672,order_status:'COMPLETED',total_amount:50,item_list:[]}]}}}];
 const income=[{api:'payment/get_escrow_detail',body:{response:{order_sn:'fixture-A',order_income:{original_cost_of_goods_sold:120.25,seller_return_refund:-20,escrow_amount:91.33}}}}];
 const before=JSON.stringify(orders);const rows=mapReplay(orders,income);
 assert.equal(rows.length,2);assert.equal(rows[0].gross,12025);assert.equal(rows[0].buyerPaid,10000);assert.equal(rows[0].refund,2000);assert.equal(rows[0].net,null);assert.equal(rows[0].returned,true);
 assert.equal(rows[1].gross,null);assert.equal(rows[1].refund,null);assert.equal(summarizeSales(rows).gross,null);assert.equal(summarizeSales(rows).net,null);assert.equal(JSON.stringify(orders),before);
 assert.equal(mapReplay([orders[0],orders[0]],income).length,2);
});
