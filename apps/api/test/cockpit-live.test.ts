import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cockpitReadQuery} from '../src/cockpit-bridge';
import {liveOrder} from '../src/cockpit-live';
test('bridge accepts bounded reads only, cannot become a URL or write proxy',()=>{
 const q=cockpitReadQuery('get_order_list',{time_range_field:'create_time',time_from:'100',time_to:'200',page_size:'100'});assert.equal(q.path,'/api/v2/order/get_order_list');assert.throws(()=>cockpitReadQuery('update_budget',{}));assert.throws(()=>cockpitReadQuery('get_order_detail',{order_sn_list:'ABC123',url:'https://attacker.invalid'}));assert.throws(()=>cockpitReadQuery('get_order_list',{time_range_field:'create_time',time_from:'1',time_to:'9999999'}));assert.throws(()=>cockpitReadQuery('get_order_detail',{order_sn_list:'../token'}));assert.throws(()=>cockpitReadQuery('get_escrow_detail',{}));
});
test('live orders preserve actual dates and unknown finance; buyer-paid is never net revenue',()=>{
 const raw={order_sn:'REAL12345',create_time:1793448000,currency:'PHP',order_status:'COMPLETED',total_amount:123.4,item_list:[]},shop={shopName:'Real shop',region:'PH',shopId:'123'};const o=liveOrder(raw,shop);assert.equal(o.buyerPaid,12340);assert.equal(o.gross,null);assert.equal(o.refund,null);assert.equal(o.net,null);assert.equal(o.rawEscrow,null);assert.ok(o.date.startsWith('2026-'));
 const detail=liveOrder(raw,shop,{order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:80,seller_return_refund:-20}});assert.equal(detail.gross,10000);assert.equal(detail.refund,2000);assert.equal(detail.net,8000);
});
test('order lists omit raw customer and financial payloads; detail stays a separate authenticated read',async()=>{
 const {listOrder}=await import('../src/cockpit-live');const raw={order_sn:'LEAN12345',order_status:'COMPLETED',create_time:1793448000,total_amount:100,item_list:[]};
 const row=listOrder(liveOrder(raw,{id:'conn',shopId:'1',shopName:'S',region:'PH'},{order_income:{original_cost_of_goods_sold:100,cost_of_goods_sold:100}},[],true));assert.equal(row.net,10000);assert.equal('rawOrder' in row,false);assert.equal('rawEscrow' in row,false);assert.equal('rawReturns' in row,false);
});

test('campaign list is lean while authenticated detail retains hourly and product data',async()=>{
 const {CockpitLiveController}=await import('../src/cockpit-live');const {mkdirSync,mkdtempSync}=await import('node:fs');const {resolve}=await import('node:path');const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});process.env.COCKPIT_STATE_FILE=resolve(mkdtempSync(resolve(root,'lean-campaign-')),'state.json');
 const oldAds=process.env.COCKPIT_ADS_APP_ID,oldErp=process.env.COCKPIT_ORDER_APP_ID;process.env.COCKPIT_ADS_APP_ID='ads';process.env.COCKPIT_ORDER_APP_ID='erp';
 const shops=[{id:'ads-connection',appId:'ads',shopId:'1',shopName:'S',region:'PH'},{id:'erp-connection',appId:'erp',shopId:'1',shopName:'S',region:'PH'}],campaign={id:'1:123',platformId:'123',connectionId:'ads-connection',periodHistorical:true,date:'2026-11-20',name:'A',shop:'S',market:'PH',currency:'PHP',status:'paused',type:'manual',budget:10000,productIds:[1],spend:100,gmv:200,roas:2,previousHourSpend:null,hourSpend:null,previousRoas:null,historical:false,hours:[{hour:1,spend:100}],products:[{id:1,name:'Product'}]};
 const c=new CockpitLiveController({shops:async()=>shops,me:async()=>({id:'admin',email:'admin@example.com'})} as any,{ads:async()=>({campaigns:[campaign],issues:[],complete:true,at:'2026-11-20'}),status:()=>null} as any,{list:()=>[]} as any),req={sessionId:'s'} as any;
 try{const list=await c.workbench(req,{});assert.equal(list.campaigns.length,1);assert.equal(list.trendWarming,false);assert.equal('hours' in list.campaigns[0],false);assert.equal('products' in list.campaigns[0],false);const d=await c.campaignDetail(req,'123',{connection:'ads-connection',from:'2026-11-20',to:'2026-11-20'});assert.equal(d.hours?.length,1);assert.equal(d.products?.length,1);await assert.rejects(()=>c.campaignDetail(req,'123',{connection:'not-owned'}),/已授权/);}finally{if(oldAds===undefined)delete process.env.COCKPIT_ADS_APP_ID;else process.env.COCKPIT_ADS_APP_ID=oldAds;if(oldErp===undefined)delete process.env.COCKPIT_ORDER_APP_ID;else process.env.COCKPIT_ORDER_APP_ID=oldErp;}
});

test('order thumbnail projection keeps real image and SKU, excludes buyer payload, and never invents missing images',async()=>{
 const {listOrder}=await import('../src/cockpit-live');const raw={order_sn:'IMG12345',create_time:1793448000,currency:'PHP',order_status:'COMPLETED',buyer_username:'private',item_list:[{item_id:1,model_id:2,item_name:'Camera',model_sku:'SKU-A',model_quantity_purchased:2,image_info:{image_url:'https://cf.shopee.ph/file/real_tn'}},{item_id:3,item_name:'No image'},{item_id:4,image_info:{image_url:'javascript:bad'}}]};
 const row=listOrder(liveOrder(raw,{shopName:'S',region:'PH',shopId:'1'}));assert.equal(row.items.length,3);assert.equal(row.items[0].image,'https://cf.shopee.ph/file/real_tn');assert.equal(row.items[0].quantity,2);assert.equal(row.items[0].sku,'SKU-A');assert.equal(row.items[1].image,null);assert.equal(row.items[2].image,null);assert.equal(JSON.stringify(row).includes('buyer_username'),false);
});
