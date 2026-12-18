import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
const url=process.env.SHOP_FLOW_TEST_URL;
test('店铺组换组、离职交接及失败回滚',{skip:!url},async()=>{
 assert.match(url,/^postgresql:\/\/tester@localhost:55647\/postgres\?host=\/.*\/scratch$/);
 const {Database}=await import('../../apps/api/dist/database.js');
 const {CockpitMembers}=await import('../../apps/api/dist/cockpit-members.js');
 const db=new Database({datasourceUrl:url}),service=new CockpitMembers(db),suffix=randomUUID();
 try{
 const [a,b]=['a','b'].map(s=>s+suffix);
 for(const shopId of [a,b])await db.shopConnection.create({data:{shopId,environment:'live',appId:'fixture',partnerId:'fixture',accessTokenCipher:'test',refreshTokenCipher:'test',accessExpiresAt:new Date()}});
 const make=(name,shops)=>db.user.create({data:{email:name+suffix+'@example.invalid',passwordHash:'fixture',role:'COCKPIT_OPERATOR',cockpitMember:{create:{name,shops}}}});
 const one=await make('one',[b]),two=await make('two',[a]),other=await make('other',[b]);
 const admin=await db.user.create({data:{email:suffix+'@example.invalid',passwordHash:'fixture'}});
 const change={id:one.id,revision:1,add:true};
 const group=await service.saveGroup(admin.id,null,{name:suffix,shops:[a],members:[change]});
 assert.deepEqual((await service.scope(one)).shops.sort(),[a,b].sort());
 await assert.rejects(service.saveGroup(admin.id,group.id,{revision:1,name:suffix,shops:[b],members:[{...change,add:false}]}),/刷新/);
 assert.ok((await service.scope(one)).shops.includes(a));
 await service.saveGroup(admin.id,group.id,{revision:1,name:suffix,shops:[b],members:[{...change,revision:2,add:false}]});
 assert.deepEqual((await service.scope(one)).shops,[b]);
 await service.saveShop(admin.id,a,{ownerId:one.id,revision:0,alias:''});
 await db.session.create({data:{userId:one.id,tokenHash:suffix,expiresAt:new Date(Date.now()+60000)}});
 const leave=ownerId=>service.save(admin.id,one.id,{name:'one',role:'operator',revision:3,enabled:false,shops:[b],sales:false,commission:false,handover:[{shopId:a,revision:1,ownerId}]});
 await assert.rejects(leave(other.id),/访问权限/);
 assert.equal((await service.scope(one)).enabled,true);
 await leave(two.id);
 assert.equal((await service.scope(one)).enabled,false);
 assert.equal(await db.session.count({where:{userId:one.id}}),0);
 assert.equal((await db.cockpitShopProfile.findUnique({where:{shopId:a}})).ownerId,two.id);
 assert.deepEqual((await service.scope(two)).shops,[a]);
 }finally{await db.$disconnect()}
});
