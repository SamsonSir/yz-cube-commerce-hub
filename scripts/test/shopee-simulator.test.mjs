import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHmac} from 'node:crypto';
import {createShopeeSimulator} from '../shopee-simulator.mjs';
test('simulator requires signatures, confirms authorization, exchanges once and rotates tokens',async()=>{
 const key='local-fixture-only',server=createShopeeSimulator({key});server.listen(0,'127.0.0.1');await once(server,'listening');const origin=`http://127.0.0.1:${server.address().port}`;
 const signed=(path,access='',shop='')=>{const timestamp=String(Math.floor(Date.now()/1000));return origin+path+'?'+new URLSearchParams({timestamp,partner_id:'990001',sign:createHmac('sha256',key).update(`990001${path}${timestamp}${access}${shop}`).digest('hex'),...(access?{access_token:access,shop_id:shop}:{})});};
 const call=(path,body,access='',shop='')=>fetch(signed(path,access,shop),{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
 try{
 assert.equal((await fetch(origin+'/api/v2/shop/auth_partner')).status,403);
 assert.equal((await fetch(signed('/api/v2/shop/auth_partner')+'&redirect='+encodeURIComponent('https://attacker.test'))).status,400);
 const auth=await fetch(signed('/api/v2/shop/auth_partner')+'&redirect='+encodeURIComponent('http://127.0.0.1:3100/api/v1/shopee/callback?state=fixture'));
 const html=await auth.text();assert.ok(html.includes('不是 Shopee 官方页面'));
 const challenge=html.match(/name="challenge" value="([a-f0-9]+)"/)[1];
 const confirmation=await fetch(origin+`/grant?challenge=${challenge}&shop=990001&scenario=ok`,{redirect:'manual'});assert.equal(confirmation.status,303);const callback=new URL(confirmation.headers.get('location'));assert.equal(callback.searchParams.get('state'),'fixture');const code=callback.searchParams.get('code');
 const token=await (await call('/api/v2/auth/token/get',{code,shop_id:990001,partner_id:990001})).json();assert.ok(token.access_token.startsWith('sim-'));
 assert.equal((await (await call('/api/v2/auth/token/get',{code,shop_id:990001,partner_id:990001})).json()).error,'invalid_code');
 assert.equal((await (await call('/api/v2/shop/get_shop_info',null,token.access_token,'990001')).json()).shop_name,'本地模拟店铺 PH');
 const refreshed=await (await call('/api/v2/auth/access_token/get',{refresh_token:token.refresh_token,shop_id:990001,partner_id:990001})).json();assert.notEqual(refreshed.access_token,token.access_token);
 assert.equal((await (await call('/api/v2/shop/get_shop_info',null,token.access_token,'990001')).json()).error,'invalid_access_token');
 assert.equal((await (await call('/api/v2/auth/access_token/get',{refresh_token:token.refresh_token,shop_id:990001,partner_id:990001})).json()).error,'invalid_refresh_token');
 }finally{await new Promise(r=>server.close(r));}
});
