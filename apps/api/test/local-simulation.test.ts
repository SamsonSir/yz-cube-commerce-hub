import {createServer} from 'node:http';
import {once} from 'node:events';
import {createTeamApp} from '../src/team-main';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localShopSimulation,loopbackSimulationOrigin} from '../src/local-simulation';
import {TeamShopClient} from '../src/team-client';
test('simulation opt-in permits only development loopback origins and never production HTTP',()=>{
 const before={...process.env};try{
 process.env.NODE_ENV='development';process.env.LOCAL_SHOP_SIMULATION='true';process.env.TEAM_API_ORIGIN='http://127.0.0.1:4201';
 assert.equal(localShopSimulation(),true);assert.doesNotThrow(()=>new TeamShopClient());
 for(const origin of ['http://localhost:4201','http://127.0.0.1.attacker.test:4201','http://192.168.1.1:4201','http://127.0.0.1:4201/a','http://u:p@127.0.0.1:4201'])assert.equal(loopbackSimulationOrigin(origin),false);
 process.env.NODE_ENV='production';assert.equal(localShopSimulation(),false);assert.equal(loopbackSimulationOrigin('http://127.0.0.1:4202'),false);assert.throws(()=>new TeamShopClient());
 process.env.NODE_ENV='development';delete process.env.LOCAL_SHOP_SIMULATION;assert.throws(()=>new TeamShopClient());
 }finally{for(const key of Object.keys(process.env))if(!(key in before))delete process.env[key];Object.assign(process.env,before);}
});

test('local simulation auto-login stays behind Host/Origin checks and logout can establish a new local session',async()=>{
 const previous={...process.env};let calls=0,logins=0;
 const server=createServer(async(req,res)=>{calls++;res.setHeader('Content-Type','application/json');
  if(req.url==='/api/v1/development/login'){logins++;res.end(JSON.stringify({token:'simulation-fixture',expiresIn:28800}));return;}
  if(req.url==='/api/v1/auth/login'){res.setHeader('Set-Cookie','yz_session=simulation-web; HttpOnly');res.end('{}');return;}
  if(req.url==='/api/v1/shops'){assert.equal(req.headers.cookie,'yz_session=simulation-web');res.end(JSON.stringify([{id:'sim-shop',shopName:'本地模拟'}]));return;}
  res.end('{}');
 });server.listen(0,'127.0.0.1');await once(server,'listening');let app:Awaited<ReturnType<typeof createTeamApp>>|undefined;
 try{
  process.env.NODE_ENV='development';process.env.LOCAL_SHOP_SIMULATION='true';process.env.SIMULATION_ADMIN_EMAIL='local@simulation.test';process.env.SIMULATION_ADMIN_PASSWORD='simulation-only';process.env.TEAM_API_ORIGIN=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  app=await createTeamApp();await app.listen(0,'127.0.0.1');const base=await app.getUrl();
  assert.equal((await fetch(base+'/api/v1/shopee/authorize',{method:'POST',headers:{Origin:'https://attacker.test','Content-Type':'application/json'},body:'{}'})).status,403);assert.equal(calls,0);
  const first=await fetch(base+'/api/v1/shops');assert.equal(first.status,200);assert.ok(!(await first.text()).includes('simulation-web'));assert.equal(logins,1);const cookie=first.headers.get('set-cookie')!.split(';')[0];
  const logout=await fetch(base+'/api/v1/auth/logout',{method:'POST',headers:{Origin:'http://127.0.0.1:3100',Cookie:cookie}});assert.equal(logout.status,201);
  assert.equal((await fetch(base+'/api/v1/shops')).status,200);assert.equal(logins,2);
 }finally{await app?.close();await new Promise<void>(r=>server.close(()=>r()));for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous);}
});
