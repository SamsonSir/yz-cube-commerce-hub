import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CockpitMembers} from '../src/cockpit-members';
test('单店编辑仅修改目标店，版本过期或角色不符时整笔回滚',async()=>{
 let data={group:['b'],member:['b']};
 const service=new CockpitMembers({$transaction:async(fn:any)=>{
  const draft=structuredClone(data);
  const table=(key:'group'|'member')=>({
   findUnique:async()=>({revision:1,shops:draft[key]}),
   updateMany:async({where,data}:any)=>{
    if(key==='member'&&(!where.enabled||where.user.role!=='COCKPIT_OPERATOR'||where.userId!=='op'))return {count:0};
    draft[key]=data.shops;return {count:1};
   }
  });
  await fn({shopConnection:{findFirst:async()=>({id:'a'})},cockpitShopProfile:{create:async()=>{}},cockpitShopGroup:table('group'),cockpitMember:table('member'),auditLog:{create:async()=>{}}});
  data=draft;
 }} as any);
 const save=(add:boolean,id='op',revision=1)=>service.saveShop('admin','a',{alias:'',ownerId:null,revision:0,changes:[{kind:'group',id:'g',revision:1,add},{kind:'member',id,revision,add}]});
 await assert.rejects(save(true,'op',2));await assert.rejects(save(true,'manager'));
 assert.deepEqual(data,{group:['b'],member:['b']});
 await save(true);assert.deepEqual(data,{group:['b','a'],member:['b','a']});
 await save(false);assert.deepEqual(data,{group:['b'],member:['b']});
});
