import { BadRequestException, Body, CanActivate, ConflictException, Controller, Delete, ExecutionContext, ForbiddenException, Get, Injectable, NotFoundException, Param, Patch, Post, Query, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Prisma, type CockpitMember } from '@prisma/client';
import { AdminGuard, Auth, type AuthRequest } from './auth';
import { Config } from './config';
import { Database } from './database';
import { passwordHash } from './crypto';

const roles = { admin: 'ADMIN', operator: 'COCKPIT_OPERATOR', finance: 'COCKPIT_FINANCE', manager: 'COCKPIT_GROUP_MANAGER' } as const;
const memberRoles = [roles.operator, roles.finance, roles.manager] as const;
type Identity = { id: string; email: string; role: string };
export type CockpitScope = Pick<CockpitMember,'name'|'shops'|'sales'|'commission'|'enabled'|'revision'> & {hiddenMenus?:string[];groupManager?:boolean;managedGroups?:string[];role:'admin'|'operator'|'finance'};
export function scopeFor(user: Identity, profile: CockpitMember | null): CockpitScope | null {
  if (user.role === 'ADMIN') return {name:profile?.name||user.email,role:'admin',shops:[],sales:true,commission:true,enabled:profile?profile.enabled:true,revision:profile?.revision??0};
  const role = user.role === roles.operator || user.role === roles.manager ? 'operator' : user.role === roles.finance ? 'finance' : null;
  if (!profile || !role || profile.userId !== user.id) return null;
  const {name,shops,sales,commission,enabled,revision} = profile;
  return {name,role,shops,sales,commission,enabled,revision,hiddenMenus:profile.hiddenMenus,...(user.role===roles.manager?{groupManager:true,managedGroups:profile.shopGroups??[]}:{})};
}
export async function resolveCockpitScope(db:Pick<Database,'cockpitShopGroup'>,user:Identity,profile:CockpitMember|null){
  const scope=scopeFor(user,profile);
  if(!scope||!profile||scope.role==='admin')return scope;
  if(!profile.shopGroups?.length)return scope.groupManager?{...scope,shops:[],managedGroups:[]}:scope;
  const groups=await db.cockpitShopGroup.findMany({where:{id:{in:profile.shopGroups}},select:{id:true,shops:true}});
  const validGroups=groups.map(group=>group.id);
  return {...scope,shops:[...new Set([...(scope.groupManager?[]:scope.shops),...groups.flatMap(group=>group.shops)])],...(scope.groupManager?{managedGroups:validGroups}:{})};
}
export interface ScopedRequest extends AuthRequest { cockpitScope: CockpitScope }
const commerceBase = '/api/v1/cockpit/commerce';
const commerceMenus = ['publish','products','campaigns','optimize','store-config'] as const;
function allowsCommerceMenu(method: string, route: string, hiddenMenus?: string[]) {
  if (!hiddenMenus?.length) return true;
  const open = (menu: string) => !hiddenMenus.includes(menu);
  if (!commerceMenus.some(open)) return false;
  if (route === '' || route === '/shops' || route === '/shop-catalog' || route === '/shop-catalog/sync' || route === '/live-inventory' || route.startsWith('/images/')) return true;
  if (route.startsWith('/products')) return method === 'GET' && route === '/products/categories' ? open('products') || open('publish') : open('products');
  if (route.startsWith('/links') || route.startsWith('/batch/')) return open('publish');
  if (route.startsWith('/groups/items')) return open('optimize') || open('publish') || open('store-config');
  if (route.startsWith('/marketing')) return open('campaigns');
  if (route.startsWith('/optimize')) return open('optimize');
  if (route === '/config' || route.startsWith('/config/')) {
    if (route === '/config/optimization') return open('optimize') || open('store-config');
    if (method === 'GET' && ['/config','/config/discounts','/config/hero-styles'].includes(route)) return open('store-config') || open('publish') || open('products');
    return open('store-config');
  }
  return true;
}
export function allowsCommerceRoute(role: string, method: string, path: string, hiddenMenus?: string[]) {
  if (role === 'admin') return true;
  const route = path.slice(commerceBase.length);
  if (!path.startsWith(commerceBase)) return false;
  let allowed = false;
  if (method === 'GET') {
    allowed = ['/shops','/shop-catalog','/live-inventory','/optimize','/optimize/count','/config/optimization','/marketing','/marketing/options','/marketing/sku-map','/marketing/sku-map/product-defaults','/groups/items'].includes(route) || /^\/products\/batches\/[^/]+$/.test(route) || /^(?:\/(?:products(?:\/[^/]+)?|links(?:\/[^/]+)?|config(?:\/(?:discounts|hero-styles))?|images\/[^/]+))?$/.test(route);
  } else if (role === 'operator') {
    if (method === 'PATCH') allowed = /^\/(?:products|links)\/[^/]+$/.test(route);
    else if (method === 'DELETE') allowed = /^\/links\/[^/]+$/.test(route);
    else if (method === 'POST') {
      allowed = (
        route === '/shop-catalog/sync' ||
        route === '/links/sync-catalog' ||
        /^\/optimize\/\d+\/(?:analyze|apply|rollback|keep|snooze|discard)$/.test(route) ||
        /^\/products\/(?:photo-scans\/retry|price-pending\/confirm|batches(?:\/[^/]+\/next)?)$/.test(route) ||
        /^\/products\/(?:scan|sync|suggest|assign-groups|browser-scan|browser-original|import|confirm|[^/]+\/(?:recognize|white|white-restore|asset-use|images))$/.test(route) ||
        /^\/links(?:\/[^/]+\/(?:row|publish|retry|content\/[^/]+))?$/.test(route) ||
        /^\/(?:batch\/(?:publish|move)|groups\/items\/move)$/.test(route) ||
        /^\/marketing\/(?:preview|apply|auto-join|sku-map\/(?:suggest|confirm|products))$/.test(route)
      );
    }
  }
  return allowed && allowsCommerceMenu(method, route, hiddenMenus);
}
const configurableMenus = ['overview','sales','orders','marketing','ads','alerts','rules',...commerceMenus];
export function allowsMemberRoute(scope:CockpitScope, method:string, path:string, query:Record<string,unknown>={}, body?:{action?:unknown}) {
  const open=(menu:string)=>!scope.hiddenMenus?.includes(menu);
  const hasReport=(menu:string)=>open(menu)&&(scope.sales || (menu!=='sales' && scope.commission));
  if (!scope.enabled) return false;
  if (scope.role==='admin') return true;
  if (path === commerceBase || path.startsWith(commerceBase + '/')) return allowsCommerceRoute(scope.role, method, path, scope.hiddenMenus);
  const route=path.replace(/^\/api\/v1\//,'');
  if (scope.groupManager) {
    if (method === 'GET' && ['shops','shopee/apps','cockpit/members'].includes(route)) return true;
    if (method === 'POST' && route === 'cockpit/members') return true;
    if (method === 'PATCH' && (/^cockpit\/members\/[^/]+$/.test(route) || /^cockpit\/members\/(?:shops|shop-groups)\/[^/]+$/.test(route))) return true;
  }
  if(method==='GET') {
    if(route==='auth/me'||route==='cockpit/replay'||route==='cockpit/shop-groups') return true;
    if(route==='cockpit/inbox') return open('alerts');
    if(route==='cockpit/workbench') return open(query.section==='rules'?'rules':query.section==='alerts'?'alerts':'ads');
    if(route==='cockpit/shop-performance'||/^cockpit\/campaigns\/\d+$/.test(route)) return open('ads');
    if(route==='cockpit/finance') return query.detail==='plan-spend'?hasReport('marketing'):['overview','sales','marketing'].some(hasReport);
    if(route==='cockpit/sales') return scope.sales && open(query.view==='overview'?'overview':query.view==='analysis'||query.view==='comparison'?'sales':'orders');
    if(/^cockpit\/orders\/[a-zA-Z0-9]+$/.test(route)) return scope.sales&&open('orders');
  }
  if(method!=='POST') return false;
  if(route==='auth/logout') return true;
  if(route==='cockpit/inbox/read') return open('alerts');
  if(/^cockpit\/campaigns\/(?:[0-9]+\/settings|[a-fA-F0-9-]{36}\/reconcile)$/.test(route))
    return scope.role==='operator' && open('ads') && scope.shops.length>0;
  if(route!=='cockpit/workbench'||scope.role!=='operator') return false;
  if(body?.action==='rule') return open('rules');
  if(body?.action==='handle') return open('alerts');
  return body?.action==='adjustment' && open('ads');
}

@Injectable()
export class CockpitMembers {
  constructor(private db:Database) {}
  async scope(user:Identity) {
    return resolveCockpitScope(this.db,user,await this.db.cockpitMember.findUnique({where:{userId:user.id}}));
  }
  async shops() {
    const connections=await this.db.shopConnection.findMany({where:{environment:'live',status:'CONNECTED'},select:{shopId:true,shopName:true},orderBy:{authorizedAt:'desc'}});
    const unique=new Map<string,{shopId:string;shopName:string}>();
    for(const row of connections) if(!unique.has(row.shopId)) unique.set(row.shopId,{shopId:row.shopId,shopName:row.shopName||row.shopId});
    return [...unique.values()];
  }
  groups(){return this.db.cockpitShopGroup.findMany({orderBy:{name:'asc'}});}
  async saveGroup(actor:string,id:string|null,input:unknown,actorScope?:CockpitScope){
    const isManager=!!actorScope?.groupManager&&actorScope.role!=='admin';
    const managedGroups=new Set(actorScope?.managedGroups??[]);
    if(isManager&&(!id||!managedGroups.has(id)))throw new ForbiddenException('只能管理自己所属的店铺组');
    const b=input as {members?:unknown;name?:unknown;shops?:unknown;revision?:unknown}|null;
    if(typeof b?.name!=='string'||!b.name.trim()||b.name.trim().length>60||!Array.isArray(b.shops)||b.shops.length>500)throw new BadRequestException('请填写店铺组名称并核对店铺');
    const allowed=new Set((await this.shops()).map(shop=>shop.shopId));
    if(!b.shops.every(shop=>typeof shop==='string'&&allowed.has(shop)))throw new BadRequestException('店铺组中有未连接的店铺');
    const data={name:b.name.trim(),shops:[...new Set<string>(b.shops)]};
    try{
      return await this.db.$transaction(async tx=>{
        let target=id;
        if(id){
          if(!Number.isSafeInteger(b.revision))throw new BadRequestException('缺少店铺组版本');
          if(isManager){
            const existing=await tx.cockpitShopGroup.findUnique({where:{id}});
            if(!existing)throw new NotFoundException('店铺组不存在');
            if(existing.revision!==Number(b.revision))throw new ConflictException('店铺组已更新，请刷新');
            const sameShops=existing.shops.length===data.shops.length&&existing.shops.every(s=>data.shops.includes(s));
            if(!sameShops)throw new ForbiddenException('店铺组管理员不能增删组内店铺，请联系全公司超级管理员');
          }
          const update=await tx.cockpitShopGroup.updateMany({where:{id,revision:Number(b.revision)},data:{...data,revision:{increment:1}}});
          if(!update.count)throw new ConflictException('店铺组已更新，请刷新');
        }else target=(await tx.cockpitShopGroup.create({data})).id;
        const changes=b.members??[];
        if(!Array.isArray(changes)||changes.length>500)throw new BadRequestException('请核对组内成员');
        for(const change of changes){
          if(!change||typeof change.id!=='string'||typeof change.add!=='boolean'||!Number.isSafeInteger(change.revision))
            throw new BadRequestException('成员信息无效');
          const member=await tx.cockpitMember.findUnique({where:{userId:change.id},include:{user:{select:{role:true}}}});
          const allowedRoles=isManager?[String(roles.operator)]:[String(roles.operator),String(roles.manager)];
          if(!member?.enabled||!allowedRoles.includes(member.user.role)||
             member.revision!==change.revision||member.shopGroups.includes(target!)===change.add)
            throw new ConflictException('成员权限已变化，请刷新后重试');
          const shopGroups=change.add?[...member.shopGroups,target!]:member.shopGroups.filter(g=>g!==target);
          if(!shopGroups.length&&member.user.role===roles.manager)throw new BadRequestException('请先为店铺组管理员分配其他组，再从本组移除');
          if(shopGroups.length>500)throw new BadRequestException('超过成员可分配的组数');
          const saved=await tx.cockpitMember.updateMany({where:{userId:change.id,revision:change.revision,enabled:true},data:{shopGroups,revision:{increment:1}}});
          if(!saved.count)throw new ConflictException('成员信息已更新，请刷新');
          await tx.auditLog.create({data:{actorId:actor,action:change.add?'GROUP_MEMBER_ADDED':'GROUP_MEMBER_REMOVED',target:target+':'+change.id,result:'SUCCESS'}});
        }
        await tx.auditLog.create({data:{actorId:actor,action:'COCKPIT_SHOP_GROUP_SAVED',target:target!,result:'SUCCESS'}});
        return {ok:true,id:target};
      });
    }catch(e){
      if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==='P2002')throw new ConflictException('店铺组名称已存在');
      throw e;
    }
  }
  async deleteGroup(actor:string,id:string,revisionInput:unknown){
    const revision=Number(revisionInput);
    if(!id||!Number.isSafeInteger(revision)||revision<1)throw new BadRequestException('缺少有效的店铺组版本，请刷新后重试');
    return this.db.$transaction(async tx=>{
      const group=await tx.cockpitShopGroup.findUnique({where:{id}});
      if(!group)throw new NotFoundException('店铺组不存在或已删除');
      if(group.revision!==revision)throw new ConflictException('店铺组已更新，请刷新后重试');
      const members=await tx.cockpitMember.findMany({where:{shopGroups:{has:id}},include:{user:{select:{role:true}}}});
      const soleManager=members.find(m=>m.enabled&&m.user.role===roles.manager&&m.shopGroups.filter(g=>g!==id).length===0);
      if(soleManager)throw new BadRequestException(`店铺组管理员「${soleManager.name}」仅绑定了本组，请先为其分配其他店铺组或调整角色后再删除`);
      for(const member of members){
        const nextGroups=member.shopGroups.filter(g=>g!==id);
        const updated=await tx.cockpitMember.updateMany({where:{userId:member.userId,revision:member.revision},data:{shopGroups:nextGroups,revision:{increment:1}}});
        if(!updated.count)throw new ConflictException('组内成员权限已变化，请刷新后重试');
        await tx.auditLog.create({data:{actorId:actor,action:'GROUP_MEMBER_REMOVED',target:id+':'+member.userId,result:'SUCCESS'}});
      }
      const removed=await tx.cockpitShopGroup.deleteMany({where:{id,revision}});
      if(!removed.count)throw new ConflictException('店铺组已更新，请刷新后重试');
      await tx.auditLog.create({data:{actorId:actor,action:'COCKPIT_SHOP_GROUP_DELETED',target:id,result:'SUCCESS'}});
      return {ok:true};
    });
  }
  async saveShop(actor:string,shopId:string,input:unknown,actorScope?:CockpitScope){
    const isManager=!!actorScope?.groupManager&&actorScope.role!=='admin';
    const managedGroups=new Set(actorScope?.managedGroups??[]);
    const allowedShops=new Set(actorScope?.shops??[]);
    if(isManager&&!allowedShops.has(shopId))throw new ForbiddenException('只能编辑自己所属店铺组的店铺');
    const body=input as {changes?:unknown;ownerId?:unknown;alias?:unknown;revision?:unknown}|null;
    if(!body||typeof body.alias!=='string'||body.alias.trim().length>60||
       !(body.ownerId===null||typeof body.ownerId==='string'&&body.ownerId.length>0)||
       !Number.isSafeInteger(body.revision)||Number(body.revision)<0)throw new BadRequestException('请核对负责人和店铺简称');
    const data={alias:body.alias.trim(),ownerId:body.ownerId};
    const conflict=new ConflictException('店铺信息已变更，请刷新后重试');
    try{
      return await this.db.$transaction(async tx=>{
        const connected=await tx.shopConnection.findFirst({where:{shopId,environment:'live',status:'CONNECTED'},select:{id:true}});
        if(!connected)throw new BadRequestException('店铺尚未连接');
        if(data.ownerId){
          const owner=await tx.user.findUnique({where:{id:data.ownerId},select:{role:true,cockpitMember:{select:{enabled:true}}}});
          if(!owner||!(owner.role==='ADMIN'||(owner.role===roles.manager||owner.role===roles.operator)&&owner.cockpitMember?.enabled))
            throw new BadRequestException('请选择在职运营或管理员');
          if(isManager&&owner.role!=='COCKPIT_OPERATOR'&&data.ownerId!==actor)
            throw new ForbiddenException('店铺组管理员只能将本店分配给自己或本组在职运营');
        }
        if(body.revision===0)await tx.cockpitShopProfile.create({data:{shopId,...data}});
        else{
          const result=await tx.cockpitShopProfile.updateMany({where:{shopId,revision:Number(body.revision)},data:{...data,revision:{increment:1}}});
          if(!result.count)throw conflict;
        }
        // Only patch this shop. Never accept replacement lists from a single-shop editor.
        const changes=body.changes??[];
        if(!Array.isArray(changes)||changes.length>500)throw new BadRequestException('请核对分组和访问权限');
        for(const item of changes){
          if(!item||typeof item.id!=='string'||typeof item.add!=='boolean'||!Number.isSafeInteger(item.revision))
            throw new BadRequestException('请刷新后重新选择');
          const {id,revision,add}=item;
          if(isManager&&item.kind==='group')throw new ForbiddenException('店铺组管理员不能调整店铺的分组归属');
          const patch=(shops:string[])=>{
            if(shops.includes(shopId)===add)throw conflict;
            if(add&&shops.length>=500)throw new BadRequestException('已达到店铺数量上限');
            return {shops:add?[...shops,shopId]:shops.filter(s=>s!==shopId),revision:{increment:1}};
          };
          if(item.kind==='group'){
            const group=await tx.cockpitShopGroup.findUnique({where:{id}});
            if(!group||group.revision!==revision)throw conflict;
            if(!(await tx.cockpitShopGroup.updateMany({where:{id,revision},data:patch(group.shops)})).count)throw conflict;
          }else if(item.kind==='member'){
            const member=await tx.cockpitMember.findUnique({where:{userId:id}});
            if(!member||member.revision!==revision)throw conflict;
            const result=await tx.cockpitMember.updateMany({where:{userId:id,revision,enabled:true,user:{role:roles.operator}},data:patch(member.shops)});
            if(!result.count)throw conflict;
          }else throw new BadRequestException('不支持的访问范围');
          await tx.auditLog.create({data:{actorId:actor,action:add?'SHOP_ACCESS_ADDED':'SHOP_ACCESS_REMOVED',target:[shopId,item.kind,id].join(':'),result:'SUCCESS'}});
        }
        await tx.auditLog.create({data:{actorId:actor,action:'COCKPIT_SHOP_PROFILE_SAVED',target:shopId,result:'SUCCESS'}});
        return {ok:true};
      });
    }catch(error){
      if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2002')throw conflict;
      throw error;
    }
  }
  async list(actorScope?:CockpitScope,actorId?:string) {
    const [users,shops,groups,profiles]=await Promise.all([this.db.user.findMany({where:{role:{in:['ADMIN',...memberRoles]}},select:{id:true,email:true,role:true,cockpitMember:true},orderBy:{createdAt:'asc'}}),this.shops(),this.groups(),this.db.cockpitShopProfile.findMany()]);
    const allMembers=users.flatMap(u=>{const p=scopeFor(u,u.cockpitMember);return p?[{id:u.id,email:u.email,...p,shopGroups:u.cockpitMember?.shopGroups??[]}]:[];});
    if(!actorScope||actorScope.role==='admin')return {shops,groups,profiles,members:allMembers};
    const managedGroups=new Set(actorScope.managedGroups??[]);
    const allowedShops=new Set(actorScope.shops);
    const scopedGroups=groups.filter(g=>managedGroups.has(g.id));
    const scopedShops=shops.filter(s=>allowedShops.has(s.shopId));
    const scopedProfiles=profiles.filter(p=>allowedShops.has(p.shopId));
    const scopedMembers=allMembers.filter(m=>{
      if(m.id===actorId)return true;
      if(m.role!=='operator'||m.groupManager)return false;
      return m.shopGroups.some(g=>managedGroups.has(g))||m.shops.some(s=>allowedShops.has(s))||(!m.shopGroups.length&&!m.shops.length);
    }).map(m=>{
      if(m.id===actorId)return m;
      const hasExternal=m.shopGroups.some(g=>!managedGroups.has(g))||m.shops.some(s=>!allowedShops.has(s));
      return {...m,shopGroups:m.shopGroups.filter(g=>managedGroups.has(g)),shops:m.shops.filter(s=>allowedShops.has(s)),...(hasExternal?{crossGroup:true}:{})};
    });
    return {shops:scopedShops,groups:scopedGroups,profiles:scopedProfiles,members:scopedMembers};
  }
  async save(actor:string, id:string|null, input:unknown, actorScope?:CockpitScope) {
    if(!input||typeof input!=='object') throw new BadRequestException('请填写成员信息');
    const b=input as Record<string,unknown>;
    const isManager=!!actorScope?.groupManager&&actorScope.role!=='admin';
    const managedGroups=new Set(actorScope?.managedGroups??[]);
    const allowedShops=new Set(actorScope?.shops??[]);
    if(isManager&&b.role!=='operator') throw new ForbiddenException('店铺组管理员只能管理本组运营账号');
    if(isManager&&id&&id===actor) throw new ForbiddenException('不能修改自己的权限');
    if(typeof b.name!=='string'||!b.name.trim()||b.name.trim().length>60||!(b.role==='operator'||b.role==='manager'||b.role==='admin'||b.role==='finance'&&id!==null)||!Array.isArray(b.shops)||b.shops.length>500||typeof b.enabled!=='boolean'||typeof b.sales!=='boolean'||typeof b.commission!=='boolean') throw new BadRequestException('请核对成员姓名、角色、店铺和字段权限');
    const email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
    if(!id && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)) throw new BadRequestException('请输入有效的工作邮箱');
    if(id && (!Number.isSafeInteger(b.revision)||Number(b.revision)<1)) throw new BadRequestException('缺少成员版本，请刷新');
    const rawPassword=b.password===undefined||b.password===null||b.password===''?undefined:b.password;
    if((!id||rawPassword!==undefined) && (typeof rawPassword!=='string'||rawPassword.length<12||rawPassword.length>128)) throw new BadRequestException('密码长度须为12至128个字符');
    const secret=typeof rawPassword==='string'?passwordHash(rawPassword):undefined;
    const available=new Set((await this.shops()).map(s=>s.shopId));
    if(!b.shops.every((s:unknown)=>typeof s==='string'&&(id!==null||available.has(s)))) throw new BadRequestException('分配范围中有未连接的店铺');
    if(isManager&&b.shops.some((s:unknown)=>typeof s==='string'&&!allowedShops.has(s))) throw new ForbiddenException('不能分配其他店铺组的店铺');
    if(b.hiddenMenus!==undefined && (!Array.isArray(b.hiddenMenus)||!b.hiddenMenus.every(value=>configurableMenus.includes(value)))) throw new BadRequestException('菜单选择无效，请刷新后重试');
    if(b.shopGroups!==undefined){
      if(!Array.isArray(b.shopGroups)||b.shopGroups.length>500||!b.shopGroups.every(gid=>typeof gid==='string'))throw new BadRequestException('请选择有效店铺组');
      const ids=[...new Set<string>(b.shopGroups)];
      if(isManager&&ids.some(gid=>!managedGroups.has(gid)))throw new ForbiddenException('只能分配自己管理的店铺组');
      if(ids.length&&await this.db.cockpitShopGroup.count({where:{id:{in:ids}}})!==ids.length)throw new BadRequestException('店铺组不存在，请刷新');
    }
    if(b.role==='manager'&&(!Array.isArray(b.shopGroups)||!b.shopGroups.length||b.shops.length))throw new BadRequestException('分组管理员须按店铺组授权');
    const isAdminTarget=b.role==='admin';
    const submittedGroups=Array.isArray(b.shopGroups)?[...new Set<string>(b.shopGroups as string[])]:undefined;
    const submittedShops=[...new Set(b.shops as string[])];
    const baseProfile=isAdminTarget
      ?{name:b.name.trim(),shops:[] as string[],shopGroups:[] as string[],hiddenMenus:[] as string[],enabled:b.enabled,sales:true,commission:true}
      :{...(submittedGroups!==undefined?{shopGroups:submittedGroups}:{}),...(Array.isArray(b.hiddenMenus)?{hiddenMenus:[...new Set<string>(b.hiddenMenus as string[])]}:{}),name:b.name.trim(),shops:submittedShops,enabled:b.enabled,sales:b.sales,commission:b.commission};
    const role=roles[b.role as keyof typeof roles];
    try {
      return await this.db.$transaction(async tx=>{
        let userId=id;
        if(!userId) {
          const user=await tx.user.create({data:{email,role,passwordHash:secret!,cockpitMember:{create:baseProfile}}});
          userId=user.id;
        } else {
          const user=await tx.user.findUnique({where:{id:userId},select:{role:true,cockpitMember:{select:{shops:true,shopGroups:true,enabled:true}}}});
          if(!user) throw new NotFoundException('成员不存在');
          // Protect bootstrap root admin (ADMIN with no cockpitMember row) from edits.
          if(user.role==='ADMIN'&&!user.cockpitMember) throw new ForbiddenException('此账号不属于可编辑的驾驶舱成员');
          if(!['ADMIN',...memberRoles].includes(user.role as any)) throw new ForbiddenException('此账号不属于可编辑的驾驶舱成员');
          if(userId===actor&&(!baseProfile.enabled||role!=='ADMIN'))throw new BadRequestException('不能停用或降级当前登录的管理员账号');
          if(isManager&&user.role!==roles.operator) throw new ForbiddenException('店铺组管理员只能管理本组运营账号');
          const existingShops=user.cockpitMember?.shops??[];
          const existingGroups=user.cockpitMember?.shopGroups??[];
          if(isManager){
            const inScope=existingGroups.some(g=>managedGroups.has(g))||existingShops.some(s=>allowedShops.has(s))||(!existingGroups.length&&!existingShops.length);
            if(!inScope) throw new ForbiddenException('不能编辑其他店铺组的成员');
          }
          const externalGroups=isManager?existingGroups.filter(g=>!managedGroups.has(g)):[];
          const externalShops=isManager?existingShops.filter(s=>!allowedShops.has(s)):[];
          if(isManager&&!baseProfile.enabled&&(externalGroups.length>0||externalShops.length>0)){
            throw new ForbiddenException('该运营同时属于其他店铺组，请联系全公司超级管理员办理离职，或仅移出本组权限');
          }
          const profile=isManager
            ?{...baseProfile,shops:[...new Set([...externalShops,...submittedShops])],shopGroups:[...new Set([...externalGroups,...(submittedGroups??existingGroups.filter(g=>managedGroups.has(g)))])]}
            :baseProfile;
          const alreadyAssigned=new Set(existingShops);
          if(profile.shops.some(shop=>!available.has(shop)&&!alreadyAssigned.has(shop))) throw new BadRequestException('无法新增未连接的店铺');
          if(user.role==='ADMIN'&&(role!=='ADMIN'||!profile.enabled)){
            const otherActiveAdmins=await tx.user.count({where:{id:{not:userId},role:'ADMIN',OR:[{cockpitMember:null},{cockpitMember:{enabled:true}}]}});
            if(otherActiveAdmins<1)throw new BadRequestException('系统至少需要保留一位在职的全公司超级管理员');
          }
          const changed=await tx.cockpitMember.updateMany({where:{userId,revision:Number(b.revision)},data:{...profile,revision:{increment:1}}});
          if(!changed.count) throw new ConflictException('成员配置已变化，请刷新后重试');
          await tx.user.update({where:{id:userId},data:{role,...(secret?{passwordHash:secret}:{})}});
          if(!profile.enabled&&b.handover!==undefined){
            if(!Array.isArray(b.handover))throw new BadRequestException('请核对店铺交接信息');
            const owned=await tx.cockpitShopProfile.findMany({where:{ownerId:userId}});
            if(owned.length!==b.handover.length)throw new ConflictException('负责的店铺已变化，请刷新');
            for(const row of b.handover){
              if(!row||!owned.some(p=>p.shopId===row.shopId&&p.revision===row.revision))throw new ConflictException('店铺归属已更新，请刷新');
              if(row.ownerId!==null){
                if(typeof row.ownerId!=='string'||row.ownerId===userId)throw new BadRequestException('请选择其他在职负责人');
                const next=await tx.user.findUnique({where:{id:row.ownerId},include:{cockpitMember:true}});
                const scope=next&&await resolveCockpitScope(tx,next,next.cockpitMember);
                if(!scope?.enabled||!(scope.role==='admin'||scope.role==='operator'&&scope.shops.includes(row.shopId)))
                  throw new BadRequestException('接手人需要已有该店铺的访问权限');
              }
              const saved=await tx.cockpitShopProfile.updateMany({where:{shopId:row.shopId,ownerId:userId,revision:row.revision},data:{ownerId:row.ownerId,revision:{increment:1}}});
              if(!saved.count)throw new ConflictException('店铺负责人已变化，请刷新');
              await tx.auditLog.create({data:{actorId:actor,action:'SHOP_HANDOVER',target:row.shopId+':'+userId+':'+(row.ownerId??'none'),result:'SUCCESS'}});
            }
          }
          if(!profile.enabled || secret) await tx.session.deleteMany({where:{userId}});
        }
        await tx.auditLog.create({data:{actorId:actor,action:id?'COCKPIT_MEMBER_UPDATED':'COCKPIT_MEMBER_CREATED',target:userId,result:'SUCCESS'}});
        return {ok:true,id:userId};
      });
    } catch(e) {
      if(e instanceof Prisma.PrismaClientKnownRequestError && e.code==='P2002') throw new ConflictException('该邮箱已有账号');
      throw e;
    }
  }
}

@Injectable()
export class MemberManagerGuard implements CanActivate {
  constructor(private auth: Auth, private members: CockpitMembers) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<ScopedRequest>();
    const s = await this.auth.session(req);
    if (!s) throw new UnauthorizedException('请先登录中台');
    const scope = req.cockpitScope ?? await this.members.scope(s.user);
    if (!scope?.enabled || (scope.role !== 'admin' && !scope.groupManager))
      throw new ForbiddenException('仅管理员或店铺组管理员可以管理成员与店铺');
    req.userId = s.userId;
    req.sessionId = s.id;
    req.cockpitScope = scope;
    return true;
  }
}

@Injectable()
export class CockpitAuth extends Auth {
  constructor(db:Database,config:Config,private members:CockpitMembers){super(db,config);}
  override async allowed(user:Identity,kind:string) {
    const scope=await this.members.scope(user);
    if(user.role==='ADMIN') return !!scope?.enabled;
    return kind==='WEB' && !!scope?.enabled;
  }
  override async identity(user:Identity) {return {...await super.identity(user),cockpit:await this.members.scope(user)};}
}
@Controller('cockpit/members')
export class CockpitMemberController {
  constructor(private members:CockpitMembers) {}
  @Get() @UseGuards(MemberManagerGuard) list(@Req() req:ScopedRequest){return this.members.list(req.cockpitScope,req.userId);}
  @Patch('shops/:id') @UseGuards(MemberManagerGuard) updateShop(@Req() req:ScopedRequest,@Param('id') id:string,@Body() b:unknown){return this.members.saveShop(req.userId,id,b,req.cockpitScope);}
  @Post('shop-groups') @UseGuards(AdminGuard) createGroup(@Req() req:AuthRequest,@Body() b:unknown){return this.members.saveGroup(req.userId,null,b);}
  @Patch('shop-groups/:id') @UseGuards(MemberManagerGuard) updateGroup(@Req() req:ScopedRequest,@Param('id') id:string,@Body() b:unknown){return this.members.saveGroup(req.userId,id,b,req.cockpitScope);}
  @Delete('shop-groups/:id') @UseGuards(AdminGuard) deleteGroup(@Req() req:AuthRequest,@Param('id') id:string,@Query('revision') revision:string){return this.members.deleteGroup(req.userId,id,revision);}
  @Post() @UseGuards(MemberManagerGuard) create(@Req() req:ScopedRequest,@Body() b:unknown){return this.members.save(req.userId,null,b,req.cockpitScope);}
  @Patch(':id') @UseGuards(MemberManagerGuard) update(@Req() req:ScopedRequest,@Param('id') id:string,@Body() b:unknown){return this.members.save(req.userId,id,b,req.cockpitScope);}
}
