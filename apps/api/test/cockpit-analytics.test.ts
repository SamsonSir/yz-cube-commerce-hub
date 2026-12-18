import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchesProductSearch,salesAnalytics,precedingPeriod,compareRefundProducts,completeProductItems} from '../src/cockpit-analytics';
import {captureEvents,initialState} from '../src/cockpit-workbench';
import type {SalesOrder} from '../src/cockpit';
const order=(more:Partial<SalesOrder>={}):SalesOrder=>({id:'ORDER001',shop:'S',market:'PH',currency:'PHP',date:'2026-11-01',gross:10000,cancelled:0,refund:0,net:10000,status:'已完成',returned:false,returnsComplete:true,rawOrder:{item_list:[{item_id:1,item_name:'A'}]},...more});
test('daily money stays in original currency, zero days are explicit, unpaid/cancelled/full refunds excluded from valid orders',()=>{
 const a=salesAnalytics([order(),order({id:'U',status:'待付款',gross:0,net:0}),order({id:'C',status:'已取消',cancelled:10000,net:0}),order({id:'R',refund:10000,net:0}),order({id:'MY',currency:'MYR',date:'2026-11-02'})],'2026-11-01','2026-11-03');
 assert.deepEqual(a.orderCounts,{total:5,unpaid:1,cancelled:1,refunded:1,valid:2});assert.equal(a.daily.length,2);assert.equal(a.daily[0].points[0].net,10000);assert.equal(a.daily[0].points[1].net,0);assert.equal(a.daily[1].points[1].net,10000);
 assert.equal(salesAnalytics([order({net:null,refund:null})],'2026-11-01','2026-11-02').orderCounts.valid,null);
});
test('product refund comparison uses distinct orders and never attributes a multi-product refund to every item',()=>{
 const a=order({rawOrder:{item_list:[{item_id:1,item_name:'A'},{item_id:1,item_name:'A'}]}}),b=order({id:'B',date:'2026-11-03',refund:2000,net:8000,rawReturns:[{status:'ACCEPTED',item:[{item_id:1}]}]});
 const r=salesAnalytics([a,b],'2026-11-01','2026-11-04');assert.equal(r.products[0].count,2);assert.equal(r.products[0].rate,.5);assert.equal(r.products[0].pendingCount,0);assert.equal(r.products[0].refundCount,1);
 const multi=salesAnalytics([order({refund:2000,rawOrder:{item_list:[{item_id:1},{item_id:2}]},rawReturns:[]})],'2026-11-01','2026-11-02');assert.ok(multi.products.every(p=>p.rate===null));
});
test('new risk reasons append to a daily event and create a fresh pending record after earlier handling',()=>{
 const state=initialState(),base={id:'C',name:'A',shop:'S',market:'PH',currency:'PHP',status:'ongoing',type:'manual',budget:10000,productIds:[],spend:16000,gmv:32000,roas:2,previousHourSpend:1000,hourSpend:2000,previousRoas:2,historical:false,date:'2026-11-01'};
 state.rules.push({...state.rules[0],id:'C',campaignId:'C',spendLimit:18000,confirmCount:1});
 assert.equal(captureEvents(state,[base],'live'),true);const id='live:C:2026-11-01';assert.equal(state.events[id].history?.length,1);assert.equal(state.events[id].history?.[0].minRoas,6);assert.equal(captureEvents(state,[base],'live'),false);
 state.handled[id]={note:'已核对',at:new Date().toISOString(),by:'A'};assert.equal(captureEvents(state,[{...base,spend:19000}],'live'),true);assert.equal(state.events[id].reasons.length,1);assert.equal(state.events[id].history?.length,1);assert.equal(Object.keys(state.events).length,2);assert.equal(captureEvents(state,[{...base,spend:19000}],'live'),false);assert.equal(Object.keys(state.events).filter(k=>!state.handled[k]).length,1);
});

test('a recovered risk recurring on the same day creates a fresh actionable event after handling',()=>{
 const s=initialState(),c={id:'R',name:'A',shop:'S',market:'PH',currency:'PHP',status:'ongoing',type:'manual',budget:10000,productIds:[],spend:16000,gmv:32000,roas:2,previousHourSpend:1000,hourSpend:2000,previousRoas:2,historical:false,date:'2026-11-01'};
 s.rules[0]={...s.rules[0],confirmCount:1};
 captureEvents(s,[c],'live');const id='live:R:2026-11-01';s.handled[id]={note:'已处理',at:new Date().toISOString(),by:'A'};
 assert.equal(captureEvents(s,[{...c,roas:6}],'live'),true);assert.deepEqual(s.events[id].history?.at(-1)?.reasons,[]);
 assert.equal(captureEvents(s,[c],'live'),true);assert.equal(Object.keys(s.events).length,2);assert.equal(Object.keys(s.events).filter(k=>!stateHandled(s,k)).length,1);
});
function stateHandled(s:ReturnType<typeof initialState>,k:string){return !!s.handled[k];}

test('product cohort stays independent of the displayed refund-only subset',()=>{
 const paid=order(),refund=order({id:'REFUND',refund:1000,net:9000});const r=salesAnalytics([refund],'2026-11-01','2026-11-02',[paid,refund]);assert.equal(r.orderCounts.total,1);assert.equal(r.products[0].count,2);assert.equal(r.products[0].rate,.5);
});

test('a finalized refund for one item does not make the other product rate unknown',()=>{
 const r=salesAnalytics([order({refund:2000,rawOrder:{item_list:[{item_id:1},{item_id:2}]},rawReturns:[{status:'ACCEPTED',item:[{item_id:1}]}]})],'2026-11-01','2026-11-02');assert.equal(r.products.find(p=>p.id==='1')?.rate,1);assert.equal(r.products.find(p=>p.id==='2')?.rate,0);
});

test('product refund drilldown reconciles to the item cohort even when names match',()=>{
 const records=[order({id:'mixed',refund:200,rawOrder:{item_list:[{item_id:1,item_name:'A'},{item_id:2,item_name:'A'}]},rawReturns:[{status:'ACCEPTED',item:[{item_id:2}]}]}),order({id:'single',refund:500}),order({id:'paid'})];
 const report=salesAnalytics(records,'2026-11-01','2026-11-02');
 for(const product of report.products){
  const containing=records.filter(row=>matchesProductSearch(row,'商品#'+product.id));
  assert.equal(containing.length,product.count);
  assert.deepEqual(containing.map(row=>row.id),product.id==='2'?['mixed']:['mixed','single','paid']);
  const matching=records.filter(row=>matchesProductSearch(row,'退款商品#'+product.id));
  assert.equal(matching.length,product.refundCount);
  assert.deepEqual(matching.map(row=>row.id),product.id==='2'?['mixed']:['single']);
 }
});

test('confirmed and pending orders are counted separately across duplicate item variations',()=>{
 const items=[{item_id:1},{item_id:1,image_info:{image_url:'https://example.test/product.png'}}];
 const refund=order({id:'known',refund:300,returnsComplete:false,rawOrder:{item_list:items},rawReturns:[{status:'ACCEPTED',reason:'Damaged',text_reason:'Broken screen',item:[{item_id:1}]}]});
 const unknown=order({id:'unknown',refund:null,rawOrder:{item_list:items}});
 const [p]=salesAnalytics([refund,unknown,order()],'2026-11-01','2026-11-01').products;
 assert.deepEqual([p.count,p.refundCount,p.pendingCount,p.rate,p.image],[3,1,1,null,'https://example.test/product.png']);
 assert.deepEqual(p.refundOrders,[{id:'known',refund:300,reason:'Damaged；Broken screen'}]);
});
test('item-specific accepted refund remains confirmed if total order refund is unknown',()=>{
 const o=order({refund:null,rawOrder:{item_list:[{item_id:1},{item_id:2}]},rawReturns:[{status:'ACCEPTED',refund_amount:8,items:[{item_id:2}],reason:'Damaged'}]});
 const [b,a]=salesAnalytics([o],'2026-11-01','2026-11-01').products;
 assert.equal(b.id,'2');assert.equal(b.refundOrders[0].refund,null);assert.equal(a.pendingCount,1);assert.equal(a.refundOrders.length,0);
});

test('cancelled and unpaid orders with zero refunds do not become pending solely because return lookups were incomplete',()=>{
 const sample=[order({id:'cancel',status:'已取消',returnsComplete:false}),order({id:'unpaid',status:'待付款',returnsComplete:false})];
 const [product]=salesAnalytics(sample,'2026-11-01','2026-11-01').products;
 assert.deepEqual([product.count,product.refundCount,product.pendingCount,product.rate],[2,0,0,0]);
});

test('product period uses the previous equal dates and within-shop denominators',()=>{
 assert.deepEqual(precedingPeriod('2026-12-03','2026-12-09'),{from:'2026-11-26',to:'2026-12-02'});
 const ready=new Set(['S','B']);
 const [a,b]=compareRefundProducts([order({refund:5}),order({shop:'B'})],[order(),order({shop:'B',refund:1})],ready,ready);
 assert.deepEqual([a.change,b.change],[1,-1]);
 const [missing]=compareRefundProducts([order()],[order()],ready,new Set());
 assert.equal(missing.change,null);assert.equal(missing.priorRate,null);
 const [absent]=compareRefundProducts([],[order({refund:6})],ready,ready);
 assert.equal(absent.count,0);assert.equal(absent.change,null);
 assert.equal(completeProductItems([order({historical:true})]),false);
 assert.equal(completeProductItems([order({rawOrder:{}})]),false);
});

import {attributedOrders} from '../src/cockpit-metrics';
test('valid averages use only completed unrefunded orders per currency and distinguish unknown and zero',()=>{
 const report=(...orders:SalesOrder[])=>salesAnalytics(orders,'2026-11-01','2026-11-01').validSales;
 assert.deepEqual(report(order(),order({id:'2',net:20000}),order({id:'3',net:8000,refund:2000}),order({id:'4',status:'待发货'}),order({id:'5',market:'MY',currency:'MYR',net:0})),[
 {currency:'PHP',net:30000,count:2,average:15000},{currency:'MYR',net:0,count:1,average:0}]);
 assert.equal(report(order({net:null}))[0].average,null);
 assert.equal(report(order({status:'已取消'}))[0].average,null);
 assert.equal(report(order({returnsComplete:false}))[0].average,null);
});
test('attribution requires one daily observation per date and preserves zero',()=>{
 const a={date:'01-12-2026',broad_order:0},b={date:'02-12-2026',broad_order:7};
 assert.equal(attributedOrders([a],'2026-12-01','2026-12-01'),0);
 assert.equal(attributedOrders([a,b],'2026-12-01','2026-12-02'),7);
 for(const rows of [[a,a],[b],[a,{date:b.date}]])assert.equal(attributedOrders(rows,'2026-12-01','2026-12-02'),null);
});
import {adAttribution} from '../src/cockpit-costs';
import {dateBounds,localDate} from '../src/cockpit-metrics';
test('store totals require complete daily evidence and keep zero separate from unavailable',()=>{
 const from='2026-12-01',to='2026-12-02';
 const a={date:from,adGmv:400,adOrders:1},b={date:to,adGmv:0,adOrders:0};
 assert.deepEqual(adAttribution([a,b],from,to,100),{adOrders:1,adGmv:400,adRoas:4});
 assert.deepEqual(adAttribution([b],to,to,0),{adOrders:0,adGmv:0,adRoas:null});
 for(const daily of [[a],[b,b],[{date:from},b]])assert.deepEqual(adAttribution(daily,from,to,100),{adOrders:null,adGmv:null,adRoas:null});
 for(const region of ['PH','MY','TH','VN','BR','SG','TW','ID']){
  const start=dateBounds(from,region)*1000;
  assert.equal(localDate(start,region),from);
  assert.equal(localDate(start-1,region),'2026-11-30');
 }
});
