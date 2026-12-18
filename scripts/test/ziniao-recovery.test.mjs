import {test} from 'node:test';
import assert from 'node:assert/strict';
import {seal,unseal,disconnected,retryPolicy} from '../deployment-cockpit/ziniao/recovery.mjs';
test('only reopen a freshly disconnected store for the exact browser generation',()=>{
 const now=Date.parse('2026-12-13T10:00:00Z'),store={shopId:'2',port:2384,openedAt:new Date(now-20000).toISOString()};
 const eligible=changes=>disconnected([store],{'2':{port:2384,state:'offline',at:new Date(now-1000).toISOString(),...changes}},now);
 assert.deepEqual(eligible({}),[store]);
 for(const patch of [{state:'login'},{state:'failed'},{state:'saved'},{port:2385},{at:store.openedAt},{at:null}])assert.deepEqual(eligible(patch),[]);
 assert.equal(retryPolicy({failures:2},now,false).paused,true);
 assert.equal(retryPolicy({},now,false,true).paused,true);
 assert.equal(retryPolicy({failures:2},now,true).failures,0);
});
test('login envelope is bound to the operator and rejects tampered data',()=>{
 const key=Buffer.alloc(32,3),user={username:'test',password:'fixture-only'};
 const box=seal(user,key,'owner');
 assert.ok(!box.includes('fixture-only'));
 assert.deepEqual(unseal(box,key,'owner'),user);
 assert.throws(()=>unseal(box,key,'other'));
 assert.throws(()=>unseal(box+'AA',key,'owner'));
});
import {gaps,batch,classify,localDay} from '../deployment-cockpit/seller-repair.mjs';
test('PH closed days include missing wallet, missing Meta and unfinished day but not proven zero',()=>{
 const today='2026-12-13';
 const zero={meta:0,bonusUsed:0,collectedAt:'2026-12-12T16:00:00Z',giftCollectedAt:'2026-12-12T16:00:00Z'};
 const dates=gaps(today,day=>day==='2026-12-12'?{...zero,giftCollectedAt:'2026-12-12T15:59:00Z'}:day==='2026-12-11'?null:day==='2026-12-10'?{...zero,meta:null}:day==='2026-12-09'?{...zero,bonusUsed:null}:zero);
 assert.deepEqual(dates.map(r=>r.from),['2026-12-09','2026-12-10','2026-12-11','2026-12-12']);
 assert.equal(localDay(Date.parse(zero.collectedAt)),today);
 assert.equal(new Set([...batch(dates,0,3),...batch(dates,600000,3)]).size,4);
 assert.equal(classify('服务器紫鸟店铺窗口已断开'),'offline');
 assert.equal(classify('请在对应紫鸟店铺窗口完成虾皮卖家登录'),'login');
 assert.equal(classify('店铺身份不符'),'failed');
});
