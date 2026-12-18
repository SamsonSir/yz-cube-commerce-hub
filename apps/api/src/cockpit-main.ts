import {BrowserOriginalsRequired} from './cockpit-browser-originals';
import {OptimizationController} from './cockpit-optimization-controller';
import {Optimization} from './cockpit-optimization';
import {CockpitMemberController,CockpitAuth,CockpitMembers,MemberManagerGuard,allowsMemberRoute,type ScopedRequest} from './cockpit-members';
import 'reflect-metadata';
import {Commerce,CommerceAccess,CommerceController,CommerceWrites} from './cockpit-commerce';
import {Catch,Controller,ExceptionFilter,ArgumentsHost,Get,HttpException,Module,UseGuards} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {ScheduleModule} from '@nestjs/schedule';
import {json,type Request,type Response,type NextFunction} from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import {Auth,AuthController,AdminGuard,type AuthRequest} from './auth';
import {Config} from './config';
import {Database} from './database';
import {Shops,ShopsController,ShopReadGuard} from './shops';
import {ShopeeClient,PlatformError,safePlatformDiagnostic} from './shopee-client';
import {CockpitLiveController} from './cockpit-live';
import {CockpitAudit,CockpitAuditController,CockpitAuditInterceptor} from './cockpit-audit';
import {CockpitFx} from './cockpit-fx';
import {CockpitSellerSources,CockpitSellerSourceController} from './cockpit-seller-source';
import {CockpitAdEdits} from './cockpit-ad-edits';
import {CockpitCollector} from './cockpit-collector';
import {CockpitClient} from './cockpit-client';
import {CockpitProductionClient} from './cockpit-production-client';
@Controller()
class CockpitSystemController{
 constructor(private config:Config){}
 @Get('health') health(){return {ok:true,service:'yz-cockpit',cockpitLive:true,standalone:true,mode:'cockpit-live',managementOrigin:this.config.webOrigin};}
}
@Catch()
class CockpitErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (error instanceof BrowserOriginalsRequired) {
      res.status(error.getStatus()).json(error.getResponse());
      return;
    }
    const status = error instanceof HttpException ? error.getStatus() : error instanceof PlatformError ? 502 : 500;
    res.status(status).json({
      message: error instanceof HttpException ? error.message : error instanceof PlatformError
        ? '虾皮接口读取未完成，请核对应用权限与店铺连接' : '驾驶舱服务暂时不可用',
      code: error instanceof PlatformError ? error.code : undefined,
      diagnostic: error instanceof PlatformError ? safePlatformDiagnostic(error.diagnostic) : undefined,
    });
  }
}
@Module({imports:process.env.COCKPIT_RELEASE_STANDBY==='true'?[]:[ScheduleModule.forRoot()],controllers:[OptimizationController,CommerceController,CockpitMemberController,CockpitSystemController,AuthController,ShopsController,CockpitLiveController,CockpitSellerSourceController,CockpitAuditController],providers:[Optimization,Commerce,CommerceAccess,CommerceWrites,Database,Config,CockpitMembers,MemberManagerGuard,ShopReadGuard,{provide:Auth,useClass:CockpitAuth},AdminGuard,Shops,ShopeeClient,CockpitAudit,CockpitAuditInterceptor,CockpitFx,CockpitSellerSources,CockpitAdEdits,CockpitCollector,CockpitProductionClient,{provide:CockpitClient,useExisting:CockpitProductionClient}]})
class CockpitModule{}
export async function createCockpitApp(){if(process.env.NODE_ENV==='production'&&(process.env.COCKPIT_OFFLINE==='true'||process.env.LOCAL_SHOP_SIMULATION==='true'))throw Error('驾驶舱生产环境禁止离线或模拟模式');const app=await NestFactory.create(CockpitModule,{logger:['error','warn'],bodyParser:false});const auth=app.get(Auth),config=app.get(Config);app.use('/api/v1/cockpit/commerce',json({limit:'16mb'}));app.use(json({limit:'100kb'}));app.use(helmet({contentSecurityPolicy:false}));app.use(cookieParser());app.use((r:Request,s:Response,n:NextFunction)=>{s.setHeader('Cache-Control','no-store');if(!['GET','HEAD','OPTIONS'].includes(r.method)&&r.headers.origin!==config.webOrigin){s.status(403).json({message:'请求来源不允许'});return;}n();});app.use(async(r:AuthRequest,s:Response,n:NextFunction)=>{if(['/api/v1/health','/api/v1/auth/login','/api/v1/shopee/callback','/api/v1/shopee/authorization-result'].includes(r.path))return n();try{const session=await auth.session(r);if(!session){s.status(401).json({message:'请先登录驾驶舱'});return;}const scope=await app.get(CockpitMembers).scope(session.user);if(!scope||!allowsMemberRoute(scope,r.method,r.path,r.query,r.body)){s.status(403).json({message:'当前成员没有此项权限'});return;}(r as ScopedRequest).cockpitScope=scope;r.sessionId=session.id;r.userId=session.userId;n();}catch{s.status(503).json({message:'登录会话读取暂时失败'});}});app.useGlobalInterceptors(app.get(CockpitAuditInterceptor));app.setGlobalPrefix('api/v1');app.useGlobalFilters(new CockpitErrors());app.enableShutdownHooks();return app;}
if(require.main===module)createCockpitApp().then(a=>a.listen(Number(process.env.API_PORT||4100),'127.0.0.1')).catch(()=>{console.error('驾驶舱启动失败，请检查本系统数据库与HTTPS配置');process.exit(1);});
