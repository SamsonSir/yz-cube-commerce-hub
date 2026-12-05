import {test} from 'node:test';
import assert from 'node:assert/strict';
import {salesAnalytics} from '../src/cockpit-analytics';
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
 const r=salesAnalytics([a,b],'2026-11-01','2026-11-04');assert.equal(r.products[0].count,2);assert.equal(r.products[0].rate,.5);assert.equal(r.products[0].before,0);assert.equal(r.products[0].after,1);assert.equal(r.products[0].change,1);
 const multi=salesAnalytics([order({refund:2000,rawOrder:{item_list:[{item_id:1},{item_id:2}]},rawReturns:[]})],'2026-11-01','2026-11-02');assert.ok(multi.products.every(p=>p.rate===null));
});
test('new risk reasons append to a daily event and create a fresh pending record after earlier handling',()=>{
 const state=initialState(),base={id:'C',name:'A',shop:'S',market:'PH',currency:'PHP',status:'ongoing',type:'manual',budget:10000,productIds:[],spend:5000,gmv:10000,roas:2,previousHourSpend:1000,hourSpend:2000,previousRoas:2,historical:false,date:'2026-11-01'};
 assert.equal(captureEvents(state,[base],'live'),true);const id='live:C:2026-11-01';assert.equal(state.events[id].history?.length,1);assert.equal(captureEvents(state,[base],'live'),false);
 state.handled[id]={note:'已核对',at:new Date().toISOString(),by:'A'};assert.equal(captureEvents(state,[{...base,roas:1}],'live'),true);assert.equal(state.events[id].reasons.length,1);assert.equal(state.events[id].history?.length,1);assert.equal(Object.keys(state.events).length,2);assert.equal(captureEvents(state,[{...base,roas:1}],'live'),false);assert.equal(Object.keys(state.events).filter(k=>!state.handled[k]).length,1);
});

test('a recovered risk recurring on the same day creates a fresh actionable event after handling',()=>{
 const s=initialState(),c={id:'R',name:'A',shop:'S',market:'PH',currency:'PHP',status:'ongoing',type:'manual',budget:10000,productIds:[],spend:5000,gmv:10000,roas:2,previousHourSpend:1000,hourSpend:2000,previousRoas:2,historical:false,date:'2026-11-01'};
 captureEvents(s,[c],'live');const id='live:R:2026-11-01';s.handled[id]={note:'已处理',at:new Date().toISOString(),by:'A'};
 assert.equal(captureEvents(s,[{...c,hourSpend:1000}],'live'),true);assert.deepEqual(s.events[id].history?.at(-1)?.reasons,[]);
 assert.equal(captureEvents(s,[c],'live'),true);assert.equal(Object.keys(s.events).length,2);assert.equal(Object.keys(s.events).filter(k=>!s.handled[k]).length,1);
});

test('product cohort stays independent of the displayed refund-only subset',()=>{
 const paid=order(),refund=order({id:'REFUND',refund:1000,net:9000});const r=salesAnalytics([refund],'2026-11-01','2026-11-02',[paid,refund]);assert.equal(r.orderCounts.total,1);assert.equal(r.products[0].count,2);assert.equal(r.products[0].rate,.5);
});

test('a finalized refund for one item does not make the other product rate unknown',()=>{
 const r=salesAnalytics([order({refund:2000,rawOrder:{item_list:[{item_id:1},{item_id:2}]},rawReturns:[{status:'ACCEPTED',item:[{item_id:1}]}]})],'2026-11-01','2026-11-02');assert.equal(r.products.find(p=>p.id==='1')?.rate,1);assert.equal(r.products.find(p=>p.id==='2')?.rate,0);
});
