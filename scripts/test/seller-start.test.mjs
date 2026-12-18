import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ensureSellerPage} from '../deployment-cockpit/seller-start.mjs';
const blank={type:'page',id:'z',url:'about:blank'};
const seller='https://seller.shopee.ph/';
const fixture=(initial,landing=seller)=>{
 let opened=0;
 const request=async(url,options)=>{
  if(options.method==='PUT'){
   assert.equal(url,'http://127.0.0.1:4321/json/new?'+encodeURIComponent(seller));
   opened++;
   return Response.json({id:'a'});
  }
  return Response.json(opened?[blank,{type:'page',id:'a',url:landing,title:'Shopee'}]:initial);
 };
 return {run:()=>ensureSellerPage(4321,request,async()=>{}),count:()=>opened};
};
test('blank server profile opens PH seller center once',async()=>{
 const f=fixture([blank]);await f.run();await f.run();assert.equal(f.count(),1);
});
test('verification and active operator tabs remain untouched',async()=>{
 for(const url of [seller,'https://shopee.ph/verify/ivs','https://accounts.shopee.ph/seller/login']){
  const f=fixture([blank,{...blank,url}]);await f.run();assert.equal(f.count(),0);
 }
 const f=fixture([blank],'https://accounts.shopee.ph/seller/login');
 await assert.rejects(f.run(),/完成虾皮卖家登录/);await f.run();assert.equal(f.count(),1);
});
