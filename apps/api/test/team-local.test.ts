import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,request as httpRequest} from 'node:http';
import {once} from 'node:events';
import {createTeamApp} from '../src/team-main';
test('local team gateway hides remote bearer and blocks other hosts/origins and forwards only fixed shop management routes',async()=>{
 process.env.NODE_ENV='test';let remoteCalls=0;
 const provider=createServer(async(req,res)=>{remoteCalls++;let raw='';for await(const c of req)raw+=c;res.setHeader('content-type','application/json');
  if(req.url==='/api/v1/development/login'){assert.equal(JSON.parse(raw).email,'dev@local.test');res.end(JSON.stringify({token:'private-fixture-bearer',expiresIn:3600}));return;}
  if(req.url==='/api/v1/auth/login'){assert.equal(req.headers.origin,process.env.TEAM_API_ORIGIN);assert.equal(req.headers.authorization,undefined);res.setHeader('set-cookie','yz_session=private-fixture-web; HttpOnly');res.end('{}');return;}
  if(req.url==='/api/v1/audit-logs'){assert.equal(req.headers.cookie,'yz_session=private-fixture-web');assert.equal(req.headers.authorization,undefined);res.end(JSON.stringify([{id:'audit-1',action:'SHOP_VERIFY',target:'assigned-shop',result:'SUCCESS',createdAt:'2026-11-17T00:00:00Z',internal:'must-not-expose'}]));return;}
  if(req.url==='/api/v1/shopee/apps'||req.url==='/api/v1/shops'||req.url?.startsWith('/api/v1/shopee/authorizations/')||req.url==='/api/v1/shopee/authorize'||req.url?.match(/^\/api\/v1\/shops\/assigned-shop\/(verify|refresh)$/)){
   assert.equal(req.headers.cookie,'yz_session=private-fixture-web');assert.equal(req.headers.origin,process.env.TEAM_API_ORIGIN);assert.equal(req.headers.authorization,undefined);
   if(req.url==='/api/v1/shopee/authorizations/forbidden'){res.statusCode=403;res.end(JSON.stringify({message:'无权限'}));return;}
   if(req.url==='/api/v1/shopee/apps'){res.end(JSON.stringify([{id:'cube',name:'CUBE ERP',environment:'live'}]));return;}
   if(req.url==='/api/v1/shopee/authorize'){assert.equal(req.method,'POST');assert.deepEqual(JSON.parse(raw),{appId:'cube'});res.end(JSON.stringify({attemptId:'attempt-1',url:'https://partner.shopeemobile.com/authorize',expiresIn:600}));return;}
   if(req.url?.startsWith('/api/v1/shopee/authorizations/')){res.end(JSON.stringify({status:'saved'}));return;}
   res.end(JSON.stringify(req.method==='POST'?{ok:true}:[{id:'assigned-shop',status:'CONNECTED'}]));return;
  }
  assert.equal(req.headers.authorization,'Bearer private-fixture-bearer');assert.equal(req.headers.cookie,undefined);
  res.end(JSON.stringify(req.url?.endsWith('/me')?{email:'dev@local.test',role:'ADMIN'}:[{id:'assigned-shop'}]));
 });provider.listen(0,'127.0.0.1');await once(provider,'listening');process.env.TEAM_API_ORIGIN=`http://127.0.0.1:${(provider.address() as {port:number}).port}`;
 const app=await createTeamApp();await app.listen(0,'127.0.0.1');const base=await app.getUrl();
 const headers={host:new URL(base).host,origin:'http://127.0.0.1:3100','Content-Type':'application/json'};
 try{
  const health=await (await fetch(base+'/api/v1/health',{headers})).json();assert.equal(health.mode,'team-local');assert.equal(health.managementOrigin,process.env.TEAM_API_ORIGIN);assert.ok(!JSON.stringify(health).includes('private-fixture'));
  const offline=process.env.COCKPIT_OFFLINE;try{process.env.COCKPIT_OFFLINE='true';const sales=await fetch(base+'/api/v1/cockpit/sales',{headers});assert.equal(sales.status,200);assert.deepEqual((await sales.json()).orders,[]);assert.equal((await fetch(base+'/api/v1/auth/me',{headers})).status,401);process.env.COCKPIT_OFFLINE='false';assert.equal((await fetch(base+'/api/v1/cockpit/sales',{headers})).status,403);}finally{if(offline===undefined)delete process.env.COCKPIT_OFFLINE;else process.env.COCKPIT_OFFLINE=offline;}
  const previousMode=process.env.LOCALIZATION_LOCAL_MODE;try{process.env.LOCALIZATION_LOCAL_MODE='true';assert.equal((await (await fetch(base+'/api/v1/health',{headers})).json()).localizationWriteEnabled,false);process.env.LOCALIZATION_LOCAL_MODE='false';assert.equal((await (await fetch(base+'/api/v1/health',{headers})).json()).localizationWriteEnabled,true);}finally{if(previousMode===undefined)delete process.env.LOCALIZATION_LOCAL_MODE;else process.env.LOCALIZATION_LOCAL_MODE=previousMode;}
  assert.equal((await fetch(base+'/api/v1/auth/me',{headers})).status,401);assert.equal(remoteCalls,0);
  assert.equal((await fetch(base+'/api/v1/audit-logs',{headers})).status,401);assert.equal(remoteCalls,0);
  assert.equal((await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{...headers,origin:'https://attacker.test'},body:'{}'})).status,403);
  const hostStatus=await new Promise<number|undefined>((resolve,reject)=>{const r=httpRequest(base+'/api/v1/health',{headers:{Host:'attacker.test'}},res=>{res.resume();resolve(res.statusCode);});r.on('error',reject);r.end();});assert.equal(hostStatus,403);
  const login=await fetch(base+'/api/v1/auth/login',{method:'POST',headers,body:JSON.stringify({email:'dev@local.test',password:'fixture-password'})});assert.equal(login.status,201);assert.ok(!(await login.text()).includes('bearer'));
  const cookie=login.headers.get('set-cookie')!;assert.ok(cookie.includes('HttpOnly'));assert.ok(!cookie.includes('private-fixture'));
  const read=await fetch(base+'/api/v1/development/shops',{headers:{...headers,cookie:cookie.split(';')[0]}});assert.equal(read.status,200);assert.ok((await read.text()).includes('assigned-shop'));
  const productUrl=base+'/api/v1/development/shops/assigned-shop/read/get_item_list?offset=0&page_size=20';
  const readHeaders={...headers,cookie:cookie.split(';')[0]};const beforeProducts=remoteCalls;
  await Promise.all([fetch(productUrl,{headers:readHeaders}),fetch(productUrl,{headers:readHeaders})]);assert.equal(remoteCalls,beforeProducts+1);
  await fetch(productUrl,{headers:readHeaders});assert.equal(remoteCalls,beforeProducts+1);
  await fetch(productUrl,{headers:{...readHeaders,'Cache-Control':'no-cache'}});assert.equal(remoteCalls,beforeProducts+2);
  const audit=await fetch(base+'/api/v1/audit-logs',{headers:{...headers,cookie:cookie.split(';')[0]}});assert.equal(audit.status,200);const logs=await audit.json();assert.equal(logs[0].id,'audit-1');assert.equal(logs[0].internal,undefined);assert.ok(!JSON.stringify(logs).includes('private-fixture'));
  assert.equal((await fetch(base+'/api/v1/shopee/apps',{headers})).status,401);
  const apps=await (await fetch(base+'/api/v1/shopee/apps',{headers:readHeaders})).json();assert.equal(apps[0].name,'CUBE ERP');
  assert.equal((await fetch(base+'/api/v1/shopee/authorizations/forbidden',{headers:readHeaders})).status,403);
  const managed=await (await fetch(base+'/api/v1/shops',{headers:readHeaders})).json();assert.equal(managed[0].status,'CONNECTED');
  const auth=await (await fetch(base+'/api/v1/shopee/authorize',{method:'POST',headers:readHeaders,body:JSON.stringify({appId:'cube',callback:'https://attacker.test'})})).json();assert.equal(auth.attemptId,'attempt-1');
  assert.equal((await (await fetch(base+'/api/v1/shopee/authorizations/attempt-1',{headers:readHeaders})).json()).status,'saved');
  for(const kind of ['verify','refresh'])assert.equal((await (await fetch(base+'/api/v1/shops/assigned-shop/'+kind,{method:'POST',headers:readHeaders,body:'{}'})).json()).ok,true);
  assert.equal((await fetch(base+'/api/v1/shopee/authorize',{method:'POST',headers:{...readHeaders,origin:'https://attacker.test'},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/api/v1/shopee/callback',{headers:readHeaders})).status,404);
 }finally{await app.close();provider.close();await once(provider,'close');}
});
