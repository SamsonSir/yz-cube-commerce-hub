import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ModulesContainer} from '@nestjs/core';
import {SchedulerRegistry} from '@nestjs/schedule';
import {PrismaClient} from '@prisma/client';
import {randomBytes,scryptSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createCockpitApp} from '../src/cockpit-main';
import {verifyMemberAccess} from './cockpit-member-scenarios';
test('standalone cockpit owns login and database, never uses tool-server sessions or mock data',async()=>{
 const base=new URL(process.env.TEST_DATABASE_URL||process.env.DATABASE_URL!);assert.equal(base.hostname,'127.0.0.1');assert.equal(base.port,'55439');
 const schema='cockpit_test_'+randomBytes(6).toString('hex');const seed=new PrismaClient({datasourceUrl:base.toString()});const previous={...process.env};const root=resolve(__dirname,'../../../.local/test-fixtures');mkdirSync(root,{recursive:true});const dir=mkdtempSync(resolve(root,'cockpit-independent-'));writeFileSync(resolve(dir,'apps.json'),'[]');const password='local-cockpit-only',salt='local-cockpit-salt';let app:Awaited<ReturnType<typeof createCockpitApp>>|undefined;
 try{await seed.$executeRawUnsafe('CREATE SCHEMA "'+schema+'"');base.searchParams.set('schema',schema);Object.assign(process.env,{DATABASE_URL:base.toString(),NODE_ENV:'test',WEB_ORIGIN:'http://127.0.0.1:3100',PUBLIC_API_ORIGIN:'http://127.0.0.1:3100',TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ADMIN_EMAIL:'cockpit-independent@example.test',ADMIN_PASSWORD_HASH:salt+':'+scryptSync(password,salt,64).toString('hex'),SHOPEE_APPS_FILE:resolve(dir,'apps.json'),COCKPIT_STATE_FILE:resolve(dir,'state.json'),COCKPIT_OFFLINE:'false',LOCAL_SHOP_SIMULATION:'false',TEAM_API_ORIGIN:'https://must-not-be-used.invalid'});
 execFileSync(process.execPath,[require.resolve('prisma/build/index.js'),'migrate','deploy','--schema',resolve(__dirname,'../../prisma/schema.prisma')],{env:process.env,stdio:'pipe'});
 app=await createCockpitApp();await app.listen(0,'127.0.0.1');
 const registered=[...app.get(ModulesContainer).values()].some(m=>m.providers.has(SchedulerRegistry));
 assert.equal(registered,process.env.COCKPIT_RELEASE_STANDBY!=='true');if(registered)assert.ok(app.get(SchedulerRegistry).getIntervals().length>0);
 const url=await app.getUrl();const health=await(await fetch(url+'/api/v1/health')).json();assert.equal(health.standalone,true);assert.equal(health.managementOrigin,'http://127.0.0.1:3100');assert.equal((await fetch(url+'/api/v1/shops')).status,401);
 const login=await fetch(url+'/api/v1/auth/login',{method:'POST',headers:{Origin:'http://127.0.0.1:3100','Content-Type':'application/json'},body:JSON.stringify({email:'cockpit-independent@example.test',password})});assert.equal(login.status,201);const cookie=login.headers.getSetCookie().find(c=>c.startsWith('yz_session='))!.split(';')[0];assert.ok(cookie);assert.ok(!cookie.includes('yz_team'));assert.deepEqual(await(await fetch(url+'/api/v1/shops',{headers:{Cookie:cookie}})).json(),[]);
 const sales=await(await fetch(url+'/api/v1/cockpit/sales',{headers:{Cookie:cookie,'x-cockpit-member':'admin'}})).json();assert.equal(sales.mode,'live');assert.equal(sales.sample,false);assert.equal(sales.complete,false);assert.equal(sales.orders.length,0);assert.ok(sales.issues[0].message.includes('授权'));
 await verifyMemberAccess(app,url,cookie);
 const forbidden=await fetch(url+'/api/v1/auth/logout',{method:'POST',headers:{Origin:'https://attacker.invalid',Cookie:cookie}});assert.equal(forbidden.status,403);const logout=await fetch(url+'/api/v1/auth/logout',{method:'POST',headers:{Origin:'http://127.0.0.1:3100',Cookie:cookie}});assert.equal(logout.status,201);assert.equal((await fetch(url+'/api/v1/shops',{headers:{Cookie:cookie}})).status,401);
 }finally{if(app)await app.close();await seed.$executeRawUnsafe('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');await seed.$disconnect();for(const k of Object.keys(process.env))if(!(k in previous))delete process.env[k];Object.assign(process.env,previous);}
});
