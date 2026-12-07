import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Prisma, type CockpitMember } from '@prisma/client';
import { AdminGuard, Auth, type AuthRequest } from './auth';
import { Config } from './config';
import { Database } from './database';
import { passwordHash } from './crypto';

const roles = { operator: 'COCKPIT_OPERATOR', finance: 'COCKPIT_FINANCE' } as const;
type Identity = { id: string; email: string; role: string };
export type CockpitScope = Pick<CockpitMember,'name'|'shops'|'sales'|'commission'|'enabled'|'revision'> & {role:'admin'|'operator'|'finance'};
export function scopeFor(user: Identity, profile: CockpitMember | null): CockpitScope | null {
  if (user.role === 'ADMIN') return {name:user.email,role:'admin',shops:[],sales:true,commission:true,enabled:true,revision:0};
  const role = user.role === roles.operator ? 'operator' : user.role === roles.finance ? 'finance' : null;
  if (!profile || !role || profile.userId !== user.id) return null;
  const {name,shops,sales,commission,enabled,revision} = profile;
  return {name,role,shops,sales,commission,enabled,revision};
}
export interface ScopedRequest extends AuthRequest { cockpitScope: CockpitScope }
export function allowsMemberRoute(scope:CockpitScope, method:string, path:string) {
  if (!scope.enabled) return false;
  if (scope.role==='admin') return true;
  if (method==='GET' && ['/api/v1/auth/me','/api/v1/cockpit/inbox','/api/v1/cockpit/replay','/api/v1/cockpit/finance','/api/v1/cockpit/workbench','/api/v1/cockpit/shop-performance'].includes(path)) return true;
  if (method==='GET' && /^\/api\/v1\/cockpit\/campaigns\/\d+$/.test(path)) return true;
  if (method==='GET' && scope.sales && (path==='/api/v1/cockpit/sales' || /^\/api\/v1\/cockpit\/orders\/[a-zA-Z0-9]+$/.test(path))) return true;
  if (method==='POST' && path==='/api/v1/auth/logout') return true;
  return method==='POST' && scope.role==='operator' && (path==='/api/v1/cockpit/workbench'||/^\/api\/v1\/cockpit\/campaigns\/\d+\/settings$/.test(path)||/^\/api\/v1\/cockpit\/campaigns\/[a-f\d-]{36}\/reconcile$/i.test(path));
}

@Injectable()
export class CockpitMembers {
  constructor(private db:Database) {}
  async scope(user:Identity) {
    return scopeFor(user,user.role==='ADMIN'?null:await this.db.cockpitMember.findUnique({where:{userId:user.id}}));
  }
  async shops() {
    const connections=await this.db.shopConnection.findMany({where:{environment:'live',status:'CONNECTED'},select:{shopId:true,shopName:true},orderBy:{authorizedAt:'desc'}});
    const unique=new Map<string,{shopId:string;shopName:string}>();
    for(const row of connections) if(!unique.has(row.shopId)) unique.set(row.shopId,{shopId:row.shopId,shopName:row.shopName||row.shopId});
    return [...unique.values()];
  }
  async list() {
    const [users,shops]=await Promise.all([this.db.user.findMany({where:{role:{in:['ADMIN',...Object.values(roles)]}},select:{id:true,email:true,role:true,cockpitMember:true},orderBy:{createdAt:'asc'}}),this.shops()]);
    return {shops,members:users.flatMap(u=>{const p=scopeFor(u,u.cockpitMember);return p?[{id:u.id,email:u.email,...p}]:[];})};
  }
  async save(actor:string, id:string|null, input:unknown) {
    if(!input||typeof input!=='object') throw new BadRequestException('请填写成员信息');
    const b=input as Record<string,unknown>;
    if(typeof b.name!=='string'||!b.name.trim()||b.name.trim().length>60||!(b.role==='operator'||b.role==='finance')||!Array.isArray(b.shops)||b.shops.length>500||typeof b.enabled!=='boolean'||typeof b.sales!=='boolean'||typeof b.commission!=='boolean') throw new BadRequestException('请核对成员姓名、角色、店铺和字段权限');
    const email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
    if(!id && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)) throw new BadRequestException('请输入有效的工作邮箱');
    if(id && (!Number.isSafeInteger(b.revision)||Number(b.revision)<1)) throw new BadRequestException('缺少成员版本，请刷新');
    if((!id||b.password!==undefined) && (typeof b.password!=='string'||b.password.length<12||b.password.length>128)) throw new BadRequestException('密码长度须为12至128个字符');
    const secret=typeof b.password==='string'?passwordHash(b.password):undefined;
    const available=new Set((await this.shops()).map(s=>s.shopId));
    if(!b.shops.every((s:unknown)=>typeof s==='string'&&available.has(s))) throw new BadRequestException('分配范围中有未连接的店铺');
    const profile={name:b.name.trim(),shops:[...new Set(b.shops as string[])],enabled:b.enabled,sales:b.sales,commission:b.commission};
    const role=roles[b.role];
    try {
      return await this.db.$transaction(async tx=>{
        let userId=id;
        if(!userId) {
          const user=await tx.user.create({data:{email,role,passwordHash:secret!,cockpitMember:{create:profile}}});
          userId=user.id;
        } else {
          const user=await tx.user.findUnique({where:{id:userId},select:{role:true}});
          if(!user) throw new NotFoundException('成员不存在');
          if(!Object.values<string>(roles).includes(user.role)) throw new ForbiddenException('此账号不属于可编辑的驾驶舱成员');
          const changed=await tx.cockpitMember.updateMany({where:{userId,revision:Number(b.revision)},data:{...profile,revision:{increment:1}}});
          if(!changed.count) throw new ConflictException('成员配置已变化，请刷新后重试');
          await tx.user.update({where:{id:userId},data:{role,passwordHash:secret}});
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
export class CockpitAuth extends Auth {
  constructor(db:Database,config:Config,private members:CockpitMembers){super(db,config);}
  override async allowed(user:Identity,kind:string) {
    if(user.role==='ADMIN') return true;
    return kind==='WEB' && !!(await this.members.scope(user))?.enabled;
  }
  override async identity(user:Identity) {return {...await super.identity(user),cockpit:await this.members.scope(user)};}
}
@Controller('cockpit/members')
@UseGuards(AdminGuard)
export class CockpitMemberController {
  constructor(private members:CockpitMembers) {}
  @Get() list(){return this.members.list();}
  @Post() create(@Req() req:AuthRequest,@Body() b:unknown){return this.members.save(req.userId,null,b);}
  @Patch(':id') update(@Req() req:AuthRequest,@Param('id') id:string,@Body() b:unknown){return this.members.save(req.userId,id,b);}
}
