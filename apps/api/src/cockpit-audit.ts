import {BadRequestException,CallHandler,Controller,ExecutionContext,Get,Injectable,NestInterceptor,Query,UseGuards} from '@nestjs/common';
import {catchError,mergeMap} from 'rxjs/operators';
import {Database} from './database';
import {Shops} from './shops';
import {AdminGuard,type AuthRequest} from './auth';
import {CockpitAdEdits} from './cockpit-ad-edits';
import {loadWorkbench} from './cockpit-workbench';
import {appendAuditEvent,auditEvents,type CockpitAuditEvent} from './cockpit-audit-store';
@Injectable()
export class CockpitAudit{
 constructor(private db:Database,private shops:Shops,private edits:CockpitAdEdits){}
 async list(q:Record<string,string>){
  const page=Number(q.page||1),size=Number(q.pageSize||20);if(!Number.isSafeInteger(page)||page<1||![10,20,50,100].includes(size)||(q.search||'').length>200)throw new BadRequestException('操作日志筛选无效');
  const [legacy,users,shops]=await Promise.all([this.db.auditLog.findMany({orderBy:{createdAt:'desc'}}),this.db.user.findMany({select:{id:true,email:true}}),this.shops.list()]);
  const actors=new Map(users.map(u=>[u.id,u.email])),detailed=auditEvents(),rules=(loadWorkbench().audit||[]).filter(r=>r.source==='live'),rows:CockpitAuditEvent[]=[...detailed,...rules];
  for(const row of legacy){if(detailed.some(d=>d.action===row.action&&d.target===row.target&&Math.abs(Date.parse(d.at)-row.createdAt.getTime())<5000))continue;rows.push({id:row.id,at:row.createdAt.toISOString(),actor:actors.get(row.actorId)||row.actorId,action:row.action,target:row.target,result:row.result,before:null,after:null,source:'authorization'});}
  for(const row of this.edits.list(shops.map(s=>s.id))){const s=shops.find(s=>s.id===row.connectionId);rows.push({id:'edit:'+row.id,at:row.at,actor:actors.get(row.by)||row.by,action:row.field==='budget'?'platform_budget':'platform_roas',target:row.campaignId,shop:s?.shopName||s?.shopId,currency:s?.region==='PH'?'PHP':undefined,result:row.status,before:{field:row.field,value:row.before},after:{field:row.field,submitted:row.value,confirmed:row.status==='CONFIRMED'?row.value:null},source:'platform'});}
  const search=(q.search||'').toLowerCase(),filtered=rows.filter(r=>(!q.action||r.action===q.action)&&(!search||[r.actor,r.target,r.targetName,r.shop,r.action].join(' ').toLowerCase().includes(search))).sort((a,b)=>b.at.localeCompare(a.at)||a.id.localeCompare(b.id));
  const pages=Math.max(1,Math.ceil(filtered.length/size)),current=Math.min(page,pages);return {rows:filtered.slice((current-1)*size,current*size),total:filtered.length,page:current,pageSize:size,actions:[...new Set(rows.map(r=>r.action))].sort()};
 }
 async actor(req:AuthRequest){if(!req.userId)return '平台授权回调';const user=await this.db.user.findUnique({where:{id:req.userId},select:{email:true}});return user?.email||req.userId;}
 async connections(){return (await this.shops.list()).map(s=>({id:s.id,shopId:s.shopId,shopName:s.shopName,appId:s.appId,status:s.status,region:s.region,authorizedAt:s.authorizedAt,verifiedAt:s.verifiedAt,refreshedAt:s.refreshedAt}));}
}
@Injectable()
export class CockpitAuditInterceptor implements NestInterceptor{
 constructor(private audit:CockpitAudit){}
 async intercept(context:ExecutionContext,next:CallHandler){
  const req=context.switchToHttp().getRequest<AuthRequest>(),path=req.path;
  const kind=path==='/api/v1/shopee/authorize'&&req.method==='POST'?'AUTH_START':path==='/api/v1/shopee/callback'?'AUTH_COMPLETE':/^\/api\/v1\/shops\/[^/]+\/verify$/.test(path)?'SHOP_VERIFY':/^\/api\/v1\/shops\/[^/]+\/refresh$/.test(path)?'TOKEN_REFRESH':null;
  if(!kind)return next.handle();
  const before=await this.audit.connections(),actor=await this.audit.actor(req);const target=kind==='AUTH_START'?typeof req.body?.appId==='string'?req.body.appId.slice(0,100):'app':path.match(/\/shops\/([^/]+)\//)?.[1];
  return next.handle().pipe(mergeMap(async value=>{const after=await this.audit.connections(),changed=after.find(a=>JSON.stringify(a)!==JSON.stringify(before.find(b=>b.id===a.id))),id=target||changed?.id||'shop-authorization';appendAuditEvent({actor,action:kind,target:id,targetName:after.find(s=>s.id===id)?.shopName||undefined,result:'SUCCESS',before:before.find(s=>s.id===id)||null,after:after.find(s=>s.id===id)||null,source:'live'});return value;}),catchError(async error=>{appendAuditEvent({actor,action:kind,target:target||'shop-authorization',result:'FAILED',before:before.find(s=>s.id===target)||null,after:null,source:'live'});throw error;}));
 }
}
@Controller('cockpit/audit')
@UseGuards(AdminGuard)
export class CockpitAuditController{
 constructor(private audit:CockpitAudit){}
 @Get() list(@Query() q:Record<string,string>){return this.audit.list(q);}
}
