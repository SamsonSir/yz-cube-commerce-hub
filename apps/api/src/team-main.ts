import {BrowserOriginalsRequired} from './cockpit-browser-originals';
import {OptimizationController} from './cockpit-optimization-controller';
import {Optimization} from './cockpit-optimization';
import {CockpitWorkbenchController} from './cockpit-workbench';
import {localShopSimulation,loopbackSimulationOrigin} from './local-simulation';
import {CockpitController,cockpitOffline} from './cockpit';
import {LocalizationCopySuggestionsController,LocalizationCopySuggestionsService} from './localization-copy-suggestions';
import {ListingSourceIntakeController,ListingSourceIntakeService} from './listing-source-intake';
import {LocalizationShopProductsController,LocalizationShopProductsService} from './localization-shop-products';
import {SelectionController} from './tools/selection/controller';
import {SelectionService} from './tools/selection/selection';
import {VideoSettingsController,VideoSettingsService} from './tools/short-video/settings';
import {LocalizationReceiptsController} from './localization-receipts';
import {LocalizationIntegrationController,LocalizationIntegrationGuard,LocalizationIntegrationService,integrationServerRequest} from './localization-integration';
import {safePlatformDiagnostic} from './shopee-client';
import {json} from 'express';
import {LocalizationController,LocalizationService,LocalizationGuard} from './localization';
import {LocalizationPlatform} from './localization-platform';
import {ListingController,ListingService,ListingGuard} from './listing';
import 'reflect-metadata';
import {Module,Controller,Get,Post,Body,Req,Res,Param,Query,UnauthorizedException,HttpException,Catch,ExceptionFilter,ArgumentsHost} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import {randomToken} from './crypto';
import {TeamShopClient} from './team-client';
import {VideoController,VideoService} from './tools/short-video/video';
import type {Request,Response,NextFunction} from 'express';
@Controller()
class TeamLocalController {
 constructor(private team:TeamShopClient){}
 @Get('health') health(){return {ok:true,cockpitOffline:cockpitOffline(),localShopSimulation:localShopSimulation(),mode:'team-local',localizationWriteEnabled:process.env.LOCALIZATION_LOCAL_MODE!=='true',managementOrigin:this.team.managementOrigin};}
 @Post('auth/login') async login(@Body() b:{email?:unknown;password?:unknown},@Res({passthrough:true}) res:Response){
  if(typeof b?.email!=='string'||b.email.length>254||typeof b.password!=='string'||b.password.length>256)throw new UnauthorizedException('请输入中台账号');
  const id=randomToken();await this.team.login(b.email,b.password,id);res.cookie('yz_team',id,{httpOnly:true,sameSite:'strict',path:'/',maxAge:28800000});return {ok:true,home:'/developer'};
 }
 @Get('auth/me') me(@Req() r:Request){return this.team.me(r.cookies?.yz_team);}
 @Post('auth/logout') async logout(@Req() r:Request,@Res({passthrough:true}) res:Response){try{await this.team.logout(r.cookies?.yz_team);}finally{res.clearCookie('yz_team',{path:'/'});}return {ok:true};}
 @Get('audit-logs') auditLogs(@Req() r:Request){return this.team.auditLogs(r.cookies?.yz_team);}
 @Get('development/shops') shops(@Req() r:Request){return this.team.shops(r.cookies?.yz_team);}
 @Get('shopee/apps') apps(@Req() r:Request){return this.team.shopManagement(r.cookies?.yz_team,'apps');}
 @Get('shops') managedShops(@Req() r:Request){return this.team.shopManagement(r.cookies?.yz_team,'shops');}
 @Post('shopee/authorize') authorize(@Req() r:Request,@Body() b:{appId?:unknown}){return this.team.shopManagement(r.cookies?.yz_team,'authorize',undefined,{appId:b?.appId});}
 @Get('shopee/authorizations/:id') authorization(@Req() r:Request,@Param('id') id:string){return this.team.shopManagement(r.cookies?.yz_team,'status',id);}
 @Post('shops/:id/verify') verify(@Req() r:Request,@Param('id') id:string){return this.team.shopManagement(r.cookies?.yz_team,'verify',id);}
 @Post('shops/:id/refresh') refresh(@Req() r:Request,@Param('id') id:string){return this.team.shopManagement(r.cookies?.yz_team,'refresh',id);}
 @Get('development/shops/:id/read/:operation') read(@Req() r:Request,@Param('id') id:string,@Param('operation') op:string,@Query() q:Record<string,string>){return this.team.displayRead(r.cookies?.yz_team,id,op,q,r.headers['cache-control']?.includes('no-cache')===true);}
}
@Catch()
class TeamErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (error instanceof BrowserOriginalsRequired) {
      res.status(error.getStatus()).json(error.getResponse());
      return;
    }
    res.status(error instanceof HttpException ? error.getStatus() : 502).json({
      message: error instanceof HttpException ? error.message : '无法连接团队服务，请检查网络后重试',
      diagnostic: safePlatformDiagnostic(error instanceof HttpException
        ? (error.getResponse() as { diagnostic?: unknown })?.diagnostic : undefined),
    });
  }
}
const commerce = cockpitOffline() ? require('./cockpit-commerce') as typeof import('./cockpit-commerce') : undefined;
@Module({controllers:[...(commerce?[commerce.CommerceController,OptimizationController]:[]),CockpitWorkbenchController,CockpitController,LocalizationCopySuggestionsController,ListingSourceIntakeController,LocalizationShopProductsController,SelectionController,VideoSettingsController,LocalizationIntegrationController,LocalizationReceiptsController,TeamLocalController,ListingController,LocalizationController,VideoController],providers:[...(commerce?[Optimization,commerce.Commerce,commerce.CommerceAccess,commerce.CommerceWrites]:[]),LocalizationCopySuggestionsService,ListingSourceIntakeService,LocalizationShopProductsService,{provide:'VIDEO_SHOP_CLIENT',useExisting:TeamShopClient},SelectionService,VideoSettingsService,LocalizationIntegrationGuard,LocalizationIntegrationService,TeamShopClient,ListingService,ListingGuard,LocalizationService,LocalizationGuard,LocalizationPlatform,VideoService]})
class TeamLocalModule{}
export async function createTeamApp(){
 const app=await NestFactory.create(TeamLocalModule,{logger:['error','warn']});app.use('/api/v1/listing/jobs',json({limit:'30mb'}));app.use('/api/v1/localization',json({limit:'12mb'}));app.use('/api/v1/development/localization',json({limit:'12mb'}));if(commerce)app.use('/api/v1/cockpit/commerce',json({limit:'16mb'}));app.use(json({limit:'100kb'}));app.use(helmet({contentSecurityPolicy:false}));app.use(cookieParser());
 app.use((req:Request,res:Response,next:NextFunction)=>{res.setHeader('Cache-Control','no-store');
  // Strict Host and Origin keep loopback credentials away from other browser origins/DNS rebinding.
  if(req.headers.host!==`127.0.0.1:${req.socket.localPort}`||(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin!=='http://127.0.0.1:3100'&&!integrationServerRequest(req))){res.status(403).json({message:'本地请求来源不允许'});return;}next();});
 // Local simulation uses a real central WEB+DEV session against the isolated loopback backend.
 // This middleware runs only after Host/Origin validation and is absent in production.
 if(localShopSimulation()){
  const team=app.get(TeamShopClient);if(!loopbackSimulationOrigin(team.managementOrigin)||!process.env.SIMULATION_ADMIN_EMAIL||!process.env.SIMULATION_ADMIN_PASSWORD)throw Error('Local simulation requires its isolated loopback backend and generated credentials');let pending:Promise<void>|undefined;let sessionId='',expiresAt=0;
  app.use(async(req:Request,res:Response,next:NextFunction)=>{
   if(req.path==='/api/v1/health')return next();
   if(req.path==='/api/v1/auth/logout'){sessionId='';expiresAt=0;return next();}
   if(expiresAt<=Date.now())sessionId='';
   try{if(!sessionId){if(!pending)pending=(async()=>{const id=randomToken();await team.login(process.env.SIMULATION_ADMIN_EMAIL!,process.env.SIMULATION_ADMIN_PASSWORD!,id);sessionId=id;expiresAt=Date.now()+7*3600000;})().finally(()=>{pending=undefined;});await pending;}
    req.cookies.yz_team=sessionId;res.cookie('yz_team',sessionId,{httpOnly:true,sameSite:'strict',path:'/'});next();
   }catch{res.status(503).json({message:'本地模拟授权服务尚未就绪，请检查 dev:simulation 启动日志'});}
  });
 }
 app.setGlobalPrefix('api/v1');app.useGlobalFilters(new TeamErrors());app.enableShutdownHooks();return app;
}
if(require.main===module)createTeamApp().then(app=>app.listen(4100,'127.0.0.1')).catch(()=>{console.error('本地团队服务启动失败，请检查端口和 TEAM_API_ORIGIN');process.exit(1);});
