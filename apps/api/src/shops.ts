import { Injectable, Controller, Get, Post, Param, Body, Req, Res, Query, UseGuards, BadRequestException, NotFoundException, ConflictException, CanActivate, ExecutionContext, UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Response } from 'express';
import { Database } from './database';
import { Config } from './config';
import { AdminGuard, Auth, AuthRequest } from './auth';
import { hash, randomToken, encrypt, decrypt } from './crypto';
import { ShopeeClient, PlatformError, type VideoOperation } from './shopee-client';
const safeSelect = { id:true,appId:true,environment:true,shopId:true,shopName:true,region:true,status:true,accessExpiresAt:true,authorizedAt:true,verifiedAt:true,refreshedAt:true,lastError:true,updatedAt:true } as const;
@Injectable()
export class Shops {
  constructor(private db: Database,private config: Config,private client: ShopeeClient) {}
  async audit(actorId:string,action:string,target:string,result:string) {await this.db.auditLog.create({data:{actorId,action,target,result}});}
  list() {return this.db.shopConnection.findMany({select:safeSelect,orderBy:{authorizedAt:'desc'}});}
  apps() {return this.config.apps.map(({id,name,environment})=>({id,name,environment,required:[process.env.COCKPIT_ORDER_APP_ID,process.env.COCKPIT_ADS_APP_ID].includes(id)}));}
  async guided(shopId:string|undefined,req:Pick<AuthRequest,'userId'|'sessionId'>){
    if(shopId!==undefined&&(typeof shopId!=='string'||!/^[1-9]\d{0,14}$/.test(shopId)))throw new BadRequestException('请填写 Shopee 店铺编号');
    const ids=[...new Set([process.env.COCKPIT_ORDER_APP_ID,process.env.COCKPIT_ADS_APP_ID])];
    if(ids.some(id=>!id||this.config.getApp(id)?.environment!=='live'))throw new BadRequestException('请管理员检查店铺接入配置');
    if(shopId===undefined)return this.start(ids[0]!,req,undefined,true);
    const rows=await this.db.shopConnection.findMany({where:{shopId,environment:'live'}});
    for(const id of ids){
      const row=rows.find(c=>c.appId===id);
      if(!row||row.status==='REAUTH_REQUIRED')return this.start(id!,req,shopId);
    }
    return {complete:true,checking:rows.some(c=>ids.includes(c.appId)&&c.status!=='CONNECTED')};
  }
  async start(appId:string,req:Pick<AuthRequest,'userId'|'sessionId'>,expectedShop?:string,discover=false) {
    const app=this.config.getApp(appId);if(!app)throw new BadRequestException('请选择已配置的App');
    const state=expectedShop?'shop.'+expectedShop+'.'+randomToken():discover?'discover.'+randomToken():randomToken();
    const attempt=await this.db.authorizationAttempt.create({data:{stateHash:hash(state),sessionId:req.sessionId,appId,partnerId:String(app.partnerId),environment:app.environment,expiresAt:new Date(Date.now()+600000)}});
    const redirect=new URL('/api/v1/shopee/callback',this.config.publicApi);redirect.searchParams.set('state',state);
    await this.audit(req.userId,'AUTH_START',appId,'PENDING');
    return {url:this.client.authorizationUrl(app,redirect.toString()),expiresIn:600,attemptId:attempt.id};
  }
  async authorizationStatus(id:string,sessionId:string):Promise<{status:string;shopId?:string;environment?:string}>{
    const attempt=await this.db.authorizationAttempt.findUnique({where:{id}});
    if(!attempt||attempt.sessionId!==sessionId)throw new NotFoundException('授权请求不存在');
    if(attempt.result.startsWith('NEXT:')){
      const next=await this.authorizationStatus(attempt.result.slice(5),sessionId);
      return next;
    }
    const saved=/^TOKEN_SAVED:(\d{1,15})$/.exec(attempt.result);
    if(saved)return {status:'saved',shopId:saved[1],environment:attempt.environment};
    const status=attempt.result==='TOKEN_SAVED'?'saved':attempt.result==='FAILED'?'failed':attempt.expiresAt<=new Date()?'expired':'pending';
    return {status};
  }
  async callback(query:Record<string,unknown>,_req?:AuthRequest) {
    if(typeof query.state!=='string'||query.state.length>100)throw new BadRequestException('授权请求无效');
    const attempt=await this.db.authorizationAttempt.findUnique({where:{stateHash:hash(query.state)}});
    if(!attempt||attempt.expiresAt<=new Date()||attempt.usedAt)throw new BadRequestException('授权链接已过期或已使用，请重新生成');
    // The one-use state delegates only this shop authorization; never transfer a login session.
    const initiator=await this.db.session.findUnique({where:{id:attempt.sessionId},include:{user:true}});
    if(!initiator||initiator.kind!=='WEB'||initiator.expiresAt<=new Date()||initiator.user.role!=='ADMIN')throw new BadRequestException('发起授权的管理员会话已失效，请重新登录并生成链接');
    const actor=initiator.userId;
    if(typeof query.code!=='string'||!query.code||query.code.length>512||typeof query.shop_id!=='string'||!/^\d{1,15}$/.test(query.shop_id)||!Number.isSafeInteger(Number(query.shop_id))||Number(query.shop_id)<=0)throw new BadRequestException('缺少有效店铺授权结果，请重新授权');
    const expectedShop=query.state.startsWith('shop.')?query.state.split('.')[1]:undefined;
    if(expectedShop&&expectedShop!==query.shop_id)throw new BadRequestException('选错店铺，请回到原链接选择正确的店铺');
    const app=this.config.getApp(attempt.appId);if(!app||String(app.partnerId)!==attempt.partnerId||app.environment!==attempt.environment)throw new BadRequestException('App配置已变更，请重新发起授权');
    const claimed=await this.db.authorizationAttempt.updateMany({where:{id:attempt.id,usedAt:null,expiresAt:{gt:new Date()}},data:{usedAt:new Date(),result:'EXCHANGING'}});
    if(claimed.count!==1)throw new BadRequestException('授权回调已处理');
    try {
      const guidedShop=expectedShop|| (query.state.startsWith('discover.')?query.shop_id:undefined);
      const existing=guidedShop?await this.db.shopConnection.findUnique({where:{appId_shopId:{appId:app.id,shopId:guidedShop}}}):null;
      if(existing&&existing.environment===app.environment&&existing.status!=='REAUTH_REQUIRED'){
        const continuation=await this.guided(guidedShop,{sessionId:attempt.sessionId,userId:actor});
        const result='attemptId' in continuation?'NEXT:'+continuation.attemptId:'TOKEN_SAVED:'+guidedShop;
        await this.db.authorizationAttempt.update({where:{id:attempt.id},data:{result}});
        return {connectionId:existing.id,continuation};
      }
      const token=await this.client.exchange(app,query.code,query.shop_id);
      if(token.shop_id_list&&!token.shop_id_list.includes(Number(query.shop_id)))throw new PlatformError('INVALID_RESPONSE');
      const data={partnerId:String(app.partnerId),environment:app.environment,accessTokenCipher:encrypt(token.access_token,this.config.encryptionKey),refreshTokenCipher:encrypt(token.refresh_token,this.config.encryptionKey),accessExpiresAt:new Date(Date.now()+token.expire_in*1000),status:'VERIFY_PENDING',lastError:null,verifiedAt:null,refreshLeaseUntil:null};
      const connection=await this.db.shopConnection.upsert({where:{appId_shopId:{appId:app.id,shopId:query.shop_id}},create:{...data,appId:app.id,shopId:query.shop_id},update:{...data,authorizedAt:new Date(),tokenVersion:{increment:1}}});
      await this.verify(connection.id,actor);
      const continuation=guidedShop?await this.guided(guidedShop,{sessionId:attempt.sessionId,userId:actor}):undefined;
      const next=continuation&&'attemptId' in continuation?continuation.attemptId:null;
      await this.db.authorizationAttempt.update({where:{id:attempt.id},data:{result:next?'NEXT:'+next:'TOKEN_SAVED:'+query.shop_id}});
      await this.audit(actor,'AUTH_COMPLETE',connection.id,'TOKEN_SAVED');
      return {connectionId:connection.id,continuation};
    }catch(e) {
      await this.db.authorizationAttempt.update({where:{id:attempt.id},data:{result:'FAILED'}});
      await this.audit(actor,'AUTH_COMPLETE',app.id,e instanceof PlatformError?e.code:'INTERNAL_ERROR');throw e;
    }
  }
  async verify(id:string,actor:string) {
    const c=await this.db.shopConnection.findUnique({where:{id}});if(!c)throw new NotFoundException('店铺连接不存在');
    const app=this.config.getApp(c.appId);if(!app||app.environment!==c.environment||String(app.partnerId)!==c.partnerId)throw new BadRequestException('App配置缺失或身份不匹配，请恢复配置或重新授权');
    try {
      const info=await this.client.shop(app,decrypt(c.accessTokenCipher,this.config.encryptionKey),c.shopId);
      await this.db.shopConnection.updateMany({where:{id,tokenVersion:c.tokenVersion},data:{...info,status:'CONNECTED',verifiedAt:new Date(),lastError:null}});
      await this.audit(actor,'SHOP_VERIFY',id,'SUCCESS');
      return {ok:true};
    }catch(e) {
      const error=e instanceof PlatformError?e.code:'INTERNAL_ERROR';
      await this.db.shopConnection.updateMany({where:{id,tokenVersion:c.tokenVersion},data:{status:'VERIFY_FAILED',lastError:error}});
      await this.audit(actor,'SHOP_VERIFY',id,error);
      return {ok:false,error};
    }
  }
  async refresh(id:string,actor:string) {
    const c=await this.db.shopConnection.findUnique({where:{id}});if(!c)throw new NotFoundException('店铺连接不存在');
    const app=this.config.getApp(c.appId);if(!app||app.environment!==c.environment||String(app.partnerId)!==c.partnerId)throw new BadRequestException('App配置缺失或身份不匹配，请恢复配置或重新授权');
    const claim=await this.db.shopConnection.updateMany({where:{id,tokenVersion:c.tokenVersion,OR:[{refreshLeaseUntil:null},{refreshLeaseUntil:{lt:new Date()}}]},data:{refreshLeaseUntil:new Date(Date.now()+60000)}});
    if(claim.count!==1)throw new ConflictException('当前正在续期，请稍后刷新');
    try {
      const token=await this.client.refresh(app,decrypt(c.refreshTokenCipher,this.config.encryptionKey),c.shopId);
      await this.db.shopConnection.updateMany({where:{id,tokenVersion:c.tokenVersion},data:{accessTokenCipher:encrypt(token.access_token,this.config.encryptionKey),refreshTokenCipher:encrypt(token.refresh_token,this.config.encryptionKey),accessExpiresAt:new Date(Date.now()+token.expire_in*1000),refreshedAt:new Date(),refreshLeaseUntil:null,tokenVersion:{increment:1},lastError:null,status:'VERIFY_PENDING'}});
      await this.audit(actor,'TOKEN_REFRESH',id,'SUCCESS');const verified=await this.verify(id,actor);return {...verified,tokenRefreshed:true};
    }catch(e) {
      const error=e instanceof PlatformError?e.code:'INTERNAL_ERROR';
      await this.db.shopConnection.updateMany({where:{id,tokenVersion:c.tokenVersion},data:{status:error==='TOKEN_INVALID'?'REAUTH_REQUIRED':'RETRY_PENDING',lastError:error,refreshLeaseUntil:new Date(Date.now()+60000)}});
      await this.audit(actor,'TOKEN_REFRESH',id,error);return {ok:false,error};
    }
  }
  private async connection(id:string,actor:string) {
    let c=await this.db.shopConnection.findUnique({where:{id}});
    if(!c)throw new NotFoundException('店铺连接不存在');
    if(c.status==='REAUTH_REQUIRED')throw new ConflictException('店铺需要管理员重新授权');
    if(c.accessExpiresAt.getTime()<Date.now()+60000){
      try{const r=await this.refresh(id,actor);if(!r.ok)throw new ConflictException('店铺续期未完成');}
      catch(e){if(!(e instanceof ConflictException))throw e;
        // A different request/scheduler may hold the shared renewal lease.
        for(let i=0;i<20;i++) {await new Promise(r=>setTimeout(r,250));const fresh=await this.db.shopConnection.findUniqueOrThrow({where:{id}});if(fresh.tokenVersion!==c.tokenVersion){c=fresh;break;}}
      }
      c=await this.db.shopConnection.findUniqueOrThrow({where:{id}});
      if(c.accessExpiresAt.getTime()<Date.now()+30000)throw new ConflictException('店铺正在续期，请稍后重试');
    }
    const app=this.config.getApp(c.appId);
    if(!app||app.environment!==c.environment||String(app.partnerId)!==c.partnerId)throw new BadRequestException('App配置身份不匹配');
    return {app,token:decrypt(c.accessTokenCipher,this.config.encryptionKey),shopId:c.shopId};
  }
  /** Operator diagnostics are strictly GET-only, including when an access token expires. */
  async readWithoutRefresh(id:string,path:string,query:Record<string,string>) {
    const c=await this.db.shopConnection.findUnique({where:{id}});
    if(!c || c.status!=='CONNECTED' || c.accessExpiresAt.getTime()<=Date.now()+30000)
      throw new ConflictException('店铺授权已到期，请完成续期后重新核实');
    const app=this.config.getApp(c.appId);
    if(!app || app.environment!==c.environment || String(app.partnerId)!==c.partnerId)
      throw new BadRequestException('App配置身份不匹配');
    return this.client.read(app,path,decrypt(c.accessTokenCipher,this.config.encryptionKey),c.shopId,query);
  }
  async read(id:string,actor:string,path:string,query:Record<string,string>,body?:object|FormData) {const c=await this.connection(id,actor);return body===undefined?this.client.read(c.app,path,c.token,c.shopId,query):this.client.write(c.app,path,c.token,c.shopId,body);}
  write(id:string,actor:string,path:string,body:object|FormData){return this.read(id,actor,path,{},body);}
  async video(id:string,actor:string,operation:VideoOperation,input:Record<string,unknown>) {const c=await this.connection(id,actor);return this.client.video(c.app,c.token,c.shopId,operation,input);}
  @Interval(60000)
  async tick() {
    const due=await this.db.shopConnection.findMany({where:{status:{not:'REAUTH_REQUIRED'},accessExpiresAt:{lt:new Date(Date.now()+15*60000)},OR:[{refreshLeaseUntil:null},{refreshLeaseUntil:{lt:new Date()}}]},select:{id:true},take:20});
    for(const c of due)try{await this.refresh(c.id,'SYSTEM');}catch{/* Next tick retries; tokens and status retained. */}
    const stale=await this.db.shopConnection.findMany({where:{status:{in:['CONNECTED','VERIFY_FAILED','VERIFY_PENDING']},accessExpiresAt:{gte:new Date(Date.now()+15*60000)},updatedAt:{lt:new Date(Date.now()-15*60000)}},orderBy:{updatedAt:'asc'},select:{id:true},take:20});
    for(const c of stale){
      try{
        const result=await this.verify(c.id,'SYSTEM');
        if(!result.ok&&result.error==='TOKEN_INVALID')await this.refresh(c.id,'SYSTEM');
      }catch{/* The next scheduled check retries. */}
    }
    await this.db.session.deleteMany({where:{expiresAt:{lt:new Date()}}});
    await this.db.authorizationAttempt.deleteMany({where:{expiresAt:{lt:new Date(Date.now()-86400000)}}});
  }
}
type ShopReadRequest = AuthRequest & { allowedShopIds?: string[] };
@Injectable()
export class ShopReadGuard implements CanActivate {
  constructor(private auth: Auth, private db: Database) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<ShopReadRequest>();
    const s = await this.auth.session(req);
    if (!s) throw new UnauthorizedException('请先登录中台');
    req.userId = s.userId;
    req.sessionId = s.id;
    if (s.user.role === 'ADMIN') return true;
    if (s.user.role === 'COCKPIT_GROUP_MANAGER') {
      const member = await this.db.cockpitMember.findUnique({ where: { userId: s.userId } });
      if (!member?.enabled) throw new ForbiddenException('仅管理员或店铺组管理员可以查看店铺列表');
      const groups = member.shopGroups.length
        ? await this.db.cockpitShopGroup.findMany({ where: { id: { in: member.shopGroups } }, select: { shops: true } })
        : [];
      req.allowedShopIds = [...new Set(groups.flatMap((g) => g.shops))];
      return true;
    }
    throw new ForbiddenException('仅管理员或店铺组管理员可以查看店铺列表');
  }
}
@Controller()
export class ShopsController {
  constructor(private shops:Shops,private auth:Auth,private config:Config,private db:Database) {}
  @Get('shopee/apps') @UseGuards(ShopReadGuard) apps() {return this.shops.apps();}
  @Get('shops') @UseGuards(ShopReadGuard) async list(@Req() req:ShopReadRequest) {
    const rows = await this.shops.list();
    return req.allowedShopIds === undefined ? rows : rows.filter((c) => c.environment === 'live' && req.allowedShopIds!.includes(c.shopId));
  }
  @Post('shopee/connect-shop') @UseGuards(AdminGuard) connectShop(@Body() body:{shopId?:string},@Req() req:AuthRequest){return this.shops.guided(body?.shopId,req);}
  @Post('shopee/authorize') @UseGuards(AdminGuard) authorize(@Body() body:{appId?:unknown},@Req() req:AuthRequest) {if(typeof body?.appId!=='string')throw new BadRequestException('请选择App');return this.shops.start(body.appId,req);}
  @Get('shopee/authorizations/:id') @UseGuards(AdminGuard) authorizationStatus(@Param('id') id:string,@Req() req:AuthRequest){return this.shops.authorizationStatus(id,req.sessionId);}
  @Get('shopee/callback') async callback(@Query() query:Record<string,unknown>,@Req() req:AuthRequest,@Res() res:Response) {
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
    try {
      const result=await this.shops.callback(query);
      if(result?.continuation&&'url' in result.continuation && result.continuation.url)return res.redirect(303,result.continuation.url);
      res.redirect(303,`${this.config.webOrigin}/api/v1/shopee/authorization-result?status=saved`);
    }catch(e){const status=e instanceof BadRequestException&&e.message.startsWith('选错店铺')?'wrong-shop':'failed';res.redirect(303,`${this.config.webOrigin}/api/v1/shopee/authorization-result?status=${status}`);}
  }
  @Get('shopee/authorization-result') authorizationResult(@Query('status') status:string,@Res() res:Response){
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
    const saved=status==='saved';
    return res.type('html').send('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>店铺授权结果</title><body style="font-family:system-ui;max-width:560px;margin:12vh auto;padding:24px"><h1>'+(saved?'授权已接收':status==='wrong-shop'?'选错店铺':'授权未完成')+'</h1><p>'+(saved?'请回到原中台页面刷新店铺列表，确认店铺连接状态。可以关闭当前页面。':status==='wrong-shop'?'请回到中台，从目标店铺继续接入，并在对应店铺的紫鸟窗口打开链接。':'请回到中台重新生成授权链接，并在10分钟内完成。无需在此浏览器登录中台。')+'</p></body></html>');
  }
  @Post('shops/:id/verify') @UseGuards(AdminGuard) verify(@Param('id') id:string,@Req() req:AuthRequest){return this.shops.verify(id,req.userId);}
  @Post('shops/:id/refresh') @UseGuards(AdminGuard) refresh(@Param('id') id:string,@Req() req:AuthRequest){return this.shops.refresh(id,req.userId);}
  @Get('audit-logs') @UseGuards(AdminGuard) logs(@Query('scope') scope?:string,@Query('page') page?:string){
    if(scope!=='authorization')return this.db.auditLog.findMany({take:50,orderBy:{createdAt:'desc'}});
    const n=Number(page||1);
    if(!Number.isSafeInteger(n)||n<1||n>10000)throw new BadRequestException('授权日志页码无效');
    return this.db.auditLog.findMany({where:{action:{in:['AUTH_START','AUTH_COMPLETE','TOKEN_REFRESH','SHOP_VERIFY','COST_SOURCE_VERIFY']}},select:{id:true,createdAt:true,target:true,action:true,result:true},orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(n-1)*25,take:26});
  }
}
