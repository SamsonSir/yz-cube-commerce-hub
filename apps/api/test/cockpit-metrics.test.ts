import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mapLiveOrder,campaignMetrics} from '../src/cockpit-metrics';
import {summarizeSales} from '../src/cockpit';
const shop={id:'erp-1',shopId:'1',shopName:'Shop',region:'PH'};
const raw={order_sn:'ORDER001',order_status:'COMPLETED',currency:'PHP',create_time:1793448000,total_amount:75};
test('cancellation consumes sales once, even when platform also returns a negative seller adjustment',()=>{
 const o=mapLiveOrder({...raw,order_status:'CANCELLED'},shop,{order_income:{original_cost_of_goods_sold:1299,cost_of_goods_sold:0,seller_return_refund:-1299}},[],true);
 assert.equal(o.cancelled,129900);assert.equal(o.refund,0);assert.equal(o.net,0);assert.equal(summarizeSales([o]).net,0);
});
test('partial refund uses net goods difference, not requested refund or seller compensation',()=>{
 const o=mapLiveOrder(raw,shop,{order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:80,seller_return_refund:5,escrow_amount:60}},[{return_sn:'RR1',status:'ACCEPTED',return_solution:1,refund_amount:30}],true);
 assert.equal(o.refund,2000);assert.equal(o.net,8000);assert.equal(o.returned,false);assert.equal(o.rawReturns?.length,1);
});
test('multiple return applications do not multiply the settled goods refund; cancelled applications do not count',()=>{
 const o=mapLiveOrder(raw,shop,{order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:50}},[{return_sn:'R1',status:'ACCEPTED',return_solution:0},{return_sn:'R2',status:'ACCEPTED',return_solution:1},{return_sn:'R3',status:'CANCELLED',return_solution:0}],true);
 assert.equal(o.refund,5000);assert.equal(o.returned,true);assert.equal(o.net,5000);
});
test('missing escrow, incomplete unpaid finance and non-goods post-settlement adjustments remain unknown',()=>{
 assert.equal(mapLiveOrder(raw,shop).net,null);
 assert.equal(mapLiveOrder({...raw,order_status:'SHIPPED'},shop,{order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:0}}).refund,null);
 const o=mapLiveOrder(raw,shop,{order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:100,total_adjustment_amount:-3}});
 assert.equal(o.net,null);assert.match(o.financeIssue!,/调整/);
});
test('no-return completed order is known zero refund, without treating shipping and fees as sales',()=>{
 const o=mapLiveOrder(raw,shop,{order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:100,escrow_amount:70,seller_return_refund:0}},[],true);
 assert.equal(o.gross,10000);assert.equal(o.refund,0);assert.equal(o.net,10000);assert.equal(o.buyerPaid,7500);
});
test('daily ROAS is weighted from matching-day GMV and spend, never an average of hourly ROAS',()=>{
 const d=campaignMetrics([{date:'30-11-2026',expense:100,broad_gmv:300},{date:'29-11-2026',expense:10000,broad_gmv:0}],[], '2026-11-30','PH',Date.parse('2026-11-30T08:00:00Z'));
 assert.equal(d.spend,10000);assert.equal(d.gmv,30000);assert.equal(d.roas,3);assert.equal(d.previousRoas,null);
});
test('hour trend compares two complete local hours and does not compare the partial current hour',()=>{
 const rows=[{date:'30-11-2026',hour:14,expense:10,broad_gmv:20},{date:'30-11-2026',hour:15,expense:20,broad_gmv:100},{date:'30-11-2026',hour:16,expense:1,broad_gmv:1000}];
 const d=campaignMetrics([{date:'30-11-2026',expense:31,broad_gmv:1120}],rows,'2026-11-30','PH',Date.parse('2026-11-30T08:05:00Z'));
 assert.equal(d.previousHourSpend,1000);assert.equal(d.hourSpend,2000);assert.equal(d.hours.length,3);
});
test('zero expense is not zero ROAS; missing rows are not a fabricated zero-spend day',()=>{
 assert.equal(campaignMetrics([{date:'30-11-2026',expense:0,broad_gmv:0}],[],'2026-11-30','PH').roas,null);
 assert.equal(campaignMetrics([],[],'2026-11-30','PH').spend,null);
});
test('posted post-completion return removes goods value, not the cash adjustment containing shipping and fees',()=>{
 const rr={return_sn:'RRAOC001',status:'ACCEPTED',return_refund_type:'RRAOC',return_solution:0,is_refund_amount_adjusted:false,item:[{item_id:1,model_id:2,amount:1,item_price:1899,refund_amount:1447}],activity:[]};
 const o=mapLiveOrder(raw,shop,{order_income:{original_cost_of_goods_sold:1899,cost_of_goods_sold:1899,items:[{item_id:1,model_id:2,quantity_purchased:1,discounted_price:1899}],order_adjustment:[{amount:-1464.17,adjustment_reason:'Return Refund Adjustment After Order Completed',currency:'PHP'}],total_adjustment_amount:-1464.17}},[rr],true);
 assert.equal(o.refund,189900);assert.equal(o.net,0);assert.equal(o.financeIssue,null);
});
test('ambiguous adjusted buyer refunds and overlapping quantities do not produce an invented goods allocation',()=>{
 const base={original_cost_of_goods_sold:100,cost_of_goods_sold:100,items:[{item_id:1,model_id:2,quantity_purchased:2,discounted_price:100}],order_adjustment:[{amount:-40,adjustment_reason:'Return Refund Adjustment After Order Completed',currency:'PHP'}],total_adjustment_amount:-40};
 const r={return_sn:'RRAOC002',status:'ACCEPTED',return_refund_type:'RRAOC',return_solution:1,is_refund_amount_adjusted:true,item:[{item_id:1,model_id:2,amount:1}],activity:[]};
 assert.equal(mapLiveOrder(raw,shop,{order_income:base},[r],true).net,null);
 assert.equal(mapLiveOrder(raw,shop,{order_income:base},[{...r,is_refund_amount_adjusted:false,item:[{item_id:1,model_id:2,amount:3}]}],true).net,null);
});
test('user-approved unpaid policy keeps the order but excludes its amount from both gross and actual sales',()=>{
 const o=mapLiveOrder({...raw,order_status:'UNPAID'},shop,{order_income:{original_cost_of_goods_sold:199,cost_of_goods_sold:0}},[],true);
 assert.equal(o.gross,0);assert.equal(o.cancelled,0);assert.equal(o.refund,0);assert.equal(o.net,0);assert.equal(o.financeIssue,null);const s=summarizeSales([o]);assert.equal(s.count,1);assert.equal(s.gross,0);assert.equal(s.net,0);
});

test('single-product ads use the real linked title and group ads keep the platform plan name',async()=>{
 const {campaignDisplayName}=await import('../src/cockpit-metrics');
 const plan={type:'manual',name:'平台计划名称',productIds:[42]};
 const products=[{id:42,name:'关联商品标题'},{id:43,name:'另一商品标题'}];
 assert.equal(campaignDisplayName(plan,products),'关联商品标题');
 assert.equal(campaignDisplayName(plan,[{id:42,name:'商品 42'}]),plan.name);
 assert.equal(campaignDisplayName({...plan,productIds:[42,43]},products),plan.name);
 assert.equal(campaignDisplayName({...plan,type:'gms'},products),plan.name);
});

test('confirmed lost parcel refund excludes seller compensation and fails closed for inconsistent evidence',()=>{
 const income={original_cost_of_goods_sold:1799,cost_of_goods_sold:0,seller_return_refund:-1799,
  order_adjustment:[{adjustment_reason:'Compensation as Parcel was Lost',currency:'PHP',amount:1350.94}],
  total_adjustment_amount:1350.94};
 const returns=[{return_refund_type:'RRBOC',status:'ACCEPTED',reason:'NOT_RECEIPT'}];
 const order=mapLiveOrder(raw,shop,{order_income:income},returns,true);
 assert.equal(order.refund,179900);
 assert.equal(order.net,0);
 assert.equal(mapLiveOrder(raw,shop,{order_income:income},[],true).net,null);
 for(const change of [{seller_return_refund:-1750},{total_adjustment_amount:1350},{cost_of_goods_sold:100}]){
  assert.equal(mapLiveOrder(raw,shop,{order_income:{...income,...change}},returns,true).net,null);
 }
});
