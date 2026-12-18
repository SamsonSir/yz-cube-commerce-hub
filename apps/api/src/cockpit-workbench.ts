import {auditEvent,type CockpitAuditEvent} from './cockpit-audit-store';
import {BadRequestException,Body,ConflictException,Controller,ForbiddenException,Get,Headers,Post,Query} from '@nestjs/common';
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {cockpitOffline} from './cockpit-mode';
import {replayOrders} from './cockpit-replay';
export const DEFAULT_MIN_SPEND=15000;
export const DEFAULT_CONFIRM_COUNT=2;
export const DEFAULT_COOLDOWN_MINUTES=120;
export type Rule={name?:string;shopKey?:string;currency?:string;id:string;campaignId:string|null;enabled:boolean;spendLimit:number|null;minRoas:number|null;minSpend?:number|null;targetRoasRatio?:number|null;confirmCount?:number|null;cooldownMinutes?:number|null;spendGrowth:number;roasDrop:number};
export type Member={id:string;name:string;role:'admin'|'operator'|'finance';shops:string[];sales:boolean;commission:boolean;enabled:boolean};
export type Notifications={recipients:string[];urgent:boolean;repeatMinutes:number;quietStart:string;quietEnd:string;enabled:boolean};
export type AlertObservation={at:string;reasons:string[];minRoas?:number|null;minSpend?:number|null;targetRoas?:number|null;targetRoasRatio?:number|null;spendLimit?:number|null;spend?:number|null;roas?:number|null};
export type AlertEvent={campaignType?:string;productIds?:number[];productImage?:string|null;id:string;source:string;campaignId:string;campaignName:string;shop:string;currency:string;date:string;spend?:number|null;roas?:number|null;latestSpend?:number|null;latestRoas?:number|null;targetRoas?:number|null;latestAt?:string;triggeredAt?:string;severity?:string;reasons:string[];recoveredAt?:string|null;suppressed?:boolean;suppressedReason?:string;history?:AlertObservation[]};
export type ObservationState={reasons:string[];eventId?:string;streak?:number;lastSeenAt?:string;handledAt?:string;handledSpend?:number|null;cooldownUntil?:string};
export type LocalState={audit?:CockpitAuditEvent[];observations?:Record<string,ObservationState>;adjustments:Record<string,{budget:number;targetRoas:number;at:string}>;events:Record<string,AlertEvent>;version:number;rules:Rule[];members:Member[];handled:Record<string,{note:string;at:string;by:string}>;notifications:Notifications};
export type Campaign={attributedOrders?:number|null;gmsStandalone?:boolean;productImage?:string|null;products?:{id:number;name:string;image:string|null}[];hours?:{hour:number;spend:number|null;gmv:number|null;roas:number|null;impressions:number|null;clicks:number|null}[];periodHistorical?:boolean;daily?:{date:string;spend:number|null;gmv:number|null}[];from?:string;to?:string;id:string;platformId?:string;connectionId?:string;biddingMethod?:string;targetRoas?:number|null;name:string;shop:string;market:string;currency:string;status:string;type:string;budget:number|null;productIds:number[];spend:number|null;gmv:number|null;roas:number|null;previousHourSpend:number|null;hourSpend:number|null;previousRoas:number|null;historical:boolean;date:string};
export type Cost={id:string;shop:string;market:string;currency:string;date:string;adSpend:number|null;bonusUsed:number|null;meta:number|null;commission:number|null;netSales:number|null;historical:boolean};
const path=()=>resolve(process.env.COCKPIT_STATE_FILE||resolve(__dirname,'../../../.local/cockpit/workbench.json'));
const dateAt=(now=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
export function initialState():LocalState{return {adjustments:{},events:{},version:0,rules:[{id:'default',campaignId:null,enabled:true,spendLimit:null,minRoas:6,spendGrowth:50,roasDrop:30}],members:[{id:'admin',name:'管理员',role:'admin',shops:[],sales:true,commission:true,enabled:true}],handled:{},notifications:{recipients:[],urgent:false,repeatMinutes:60,quietStart:'22:00',quietEnd:'08:00',enabled:false}};}
export function alertSeverity(reasons:string[],previous?:string){
 if(reasons.includes('当天花费达到上限')||reasons.includes('广告回报低于目标')||reasons.some(r=>r.startsWith('低于计划目标 ROI'))||previous==='P0')return 'P0';
 if(reasons.includes('近30分钟广告回报下降过快'))return 'P1';
 if(reasons.includes('近1小时花费增长过快'))return 'P2';
 return previous==='P2'?'P2':'P1';
}
export function loadWorkbench():LocalState{const s=existsSync(path())?JSON.parse(readFileSync(path(),'utf8')):initialState();const events:LocalState['events']=s.events||{};for(const event of Object.values(events))event.severity=alertSeverity(event.reasons,event.severity);return {...s,adjustments:s.adjustments||{},events};}
export function alertInbox(owner:string,visible:(event:AlertEvent)=>boolean,mark?:{id:unknown}){
 const state=loadWorkbench();
 const events=Object.values(state.events).filter(e=>visible(e)&&e.severity==='P0');
 const receiptDir=path()+'.reads';
 const receiptFile=resolve(receiptDir,encodeURIComponent(owner)+'.json');
 const read=new Set<string>(existsSync(receiptFile)?JSON.parse(readFileSync(receiptFile,'utf8')):[]);
 if(mark){
  if(typeof mark.id!=='string'||!events.some(e=>e.id===mark.id))throw new ForbiddenException('当前账号无法查看这条通知');
  if(!read.has(mark.id)){
   read.add(mark.id);mkdirSync(receiptDir,{recursive:true,mode:0o700});
   const temp=receiptFile+'.'+randomUUID();writeFileSync(temp,JSON.stringify([...read]),{mode:0o600});renameSync(temp,receiptFile);
  }
 }
 const items=events.filter(e=>!state.handled[e.id]&&!e.recoveredAt&&!e.suppressed).sort((a,b)=>((b.latestSpend??b.spend??-1)-(a.latestSpend??a.spend??-1))||(b.triggeredAt||b.date).localeCompare(a.triggeredAt||a.date)).map(e=>({id:e.id,shop:e.shop,date:e.date,title:e.campaignName,reason:e.reasons.join('；'),source:e.source,spend:e.latestSpend??e.spend??null,roas:e.latestRoas??e.roas??null,currency:e.currency,read:read.has(e.id)}));
 return {pending:items.length,unread:items.filter(e=>!e.read).length,items};
}
export function memberContext(id='admin'){const state=loadWorkbench(),member=state.members.find(x=>x.id===id&&x.enabled);if(!member)throw new ForbiddenException('该预览用户已停用或不存在');return {state,member};}
export function effectiveRule(state:LocalState,campaignId:string,shop?:string){
 const shopKey=campaignId.includes(':')?campaignId.split(':')[0]:shop;
 return state.rules.find(r=>r.campaignId===campaignId)
  ||state.rules.find(r=>!!shopKey&&r.shopKey===shopKey)
  ||state.rules.find(r=>r.id==='default')!;
}
const minor=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?Math.round(v*100):null;
export function costMetrics(row:Cost){const cash=row.adSpend===null||row.bonusUsed===null?null:row.adSpend-row.bonusUsed;const fees=cash===null||row.meta===null?null:cash+row.meta;return {cash,fees,rate:fees===null||row.netSales===null||row.netSales<=0||fees<0?null:fees/row.netSales,roi:fees===null||row.netSales===null||row.netSales<0||fees<=0?null:row.netSales/fees};}
export function effectiveMinSpend(r:Rule){
 return r.id==='default'?(r.minSpend===undefined?DEFAULT_MIN_SPEND:r.minSpend):(r.minSpend??null);
}
export function effectiveConfirmCount(r:Rule){
 return r.confirmCount??DEFAULT_CONFIRM_COUNT;
}
export function effectiveCooldownMinutes(r:Rule){
 return r.cooldownMinutes??DEFAULT_COOLDOWN_MINUTES;
}
export function isActiveCampaign(c:Pick<Campaign,'status'|'type'|'gmsStandalone'>){
 return c.status==='ongoing'||(c.type==='gms'&&c.status==='unknown'&&c.gmsStandalone===true);
}
export function triggered(c:Campaign,r:Rule){
 if(!r.enabled||!isActiveCampaign(c))return [];const reasons:string[]=[];
 if(r.id!=='default'&&r.spendLimit!==null&&(!r.shopKey||r.currency===c.currency)&&c.spend!==null&&c.spend>=r.spendLimit)reasons.push('当天花费达到上限');
 const minSpend=effectiveMinSpend(r);
 const spendEligible=minSpend===null||(c.spend!==null&&c.spend>=minSpend);
 const minimum=r.id==='default'?r.minRoas??6:r.minRoas;
 if(spendEligible&&minimum!==null&&c.roas!==null&&c.roas<minimum)reasons.push('广告回报低于目标');
 const ratioPct=r.targetRoasRatio??null;
 if(spendEligible&&ratioPct!==null&&c.targetRoas!=null&&c.targetRoas>0&&c.roas!==null&&c.roas<c.targetRoas*(ratioPct/100))reasons.push(`低于计划目标 ROI 的 ${ratioPct}%`);
 return reasons;
}
export function workbenchData(source:string){
 if(source==='sample'){
  const date=dateAt();const campaigns:Campaign[]=[{id:'sample-ph-1',name:'太阳能摄像头 · 搜索推广',shop:'菲律宾示例店铺',market:'PH',currency:'PHP',status:'ongoing',type:'manual',budget:100000,productIds:[10001],spend:68000,gmv:183600,roas:2.7,previousHourSpend:10000,hourSpend:18000,previousRoas:4.2,historical:false,date},{id:'sample-ph-2',name:'室内看护摄像头 · 商品推广',shop:'菲律宾示例店铺',market:'PH',currency:'PHP',status:'ongoing',type:'auto',budget:60000,productIds:[10002],spend:21000,gmv:126000,roas:6,previousHourSpend:8000,hourSpend:7000,previousRoas:6.2,historical:false,date},{id:'sample-my-1',name:'收纳柜 · 商品推广',shop:'马来西亚示例店铺',market:'MY',currency:'MYR',status:'paused',type:'auto',budget:20000,productIds:[10003],spend:10000,gmv:30000,roas:3,previousHourSpend:1000,hourSpend:4000,previousRoas:5,historical:false,date}];
  const costs:Cost[]=[{id:'sample-cost-ph',shop:campaigns[0].shop,market:'PH',currency:'PHP',date,adSpend:89000,bonusUsed:9000,meta:12000,commission:5000,netSales:460000,historical:false},{id:'sample-cost-my',shop:campaigns[2].shop,market:'MY',currency:'MYR',date,adSpend:10000,bonusUsed:0,meta:2000,commission:1800,netSales:72000,historical:false}];return {campaigns,costs,recordedAt:null as string|null};
 }
 const file=resolve(process.env.COCKPIT_REPLAY_DIR||resolve(__dirname,'../../../specs/verification/shopee-full-audit-20261027'),'live-ads-readonly-20261028.json');
 if(!existsSync(file))return {campaigns:[] as Campaign[],costs:[] as Cost[],recordedAt:null as string|null};
 const doc=JSON.parse(readFileSync(file,'utf8'));const campaigns:Campaign[]=[],costs:Cost[]=[];const seen=new Set<string>();
 for(const group of Object.values(doc.responses) as any[][])for(const entry of group){const body=typeof entry.body==='string'?JSON.parse(entry.body):entry.body;if(body.error)continue;const response=body.response;
  if(entry.api==='ads/get_product_level_campaign_setting_info')for(const c of response?.campaign_list||[]){const id=String(c.campaign_id);if(seen.has(id))continue;seen.add(id);const info=c.common_info;campaigns.push({id,name:info.ad_name||id,shop:`Home Monitor_PH · ${doc.shop_id}`,market:'PH',currency:'PHP',status:info.campaign_status,type:info.ad_type,budget:minor(info.campaign_budget),productIds:info.item_id_list||[],spend:null,gmv:null,roas:null,previousHourSpend:null,hourSpend:null,previousRoas:null,historical:true,date:doc.recorded_at});}
  if(entry.api==='ads/get_all_cpc_ads_daily_performance'&&Array.isArray(response))for(const d of response){const parts=d.date.split('-');costs.push({id:`history-${d.date}`,shop:`Home Monitor_PH · ${doc.shop_id}`,market:'PH',currency:'PHP',date:`${parts[2]}-${parts[1]}-${parts[0]}`,adSpend:minor(d.expense),bonusUsed:null,meta:null,commission:null,netSales:null,historical:true});}
 }
 return {campaigns,costs,recordedAt:String(doc.recorded_at)};
}
function persist(state:LocalState){state.version++;const file=path();mkdirSync(dirname(file),{recursive:true,mode:0o700});const temp=file+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(state,null,2)+'\n',{mode:0o600});renameSync(temp,file);}
export function captureEvents(state:LocalState,campaigns:Campaign[],source:string){
 let changed=false;state.observations||={};
 const now=Date.now(),at=new Date(now).toISOString();
 for(const c of campaigns){
  const rule=effectiveRule(state,c.id,c.shop);
  const reasons=triggered(c,rule),key=`${source}:${c.id}:${c.date}`;
  const previous:ObservationState=state.observations[key]||{reasons:state.events[key]?.reasons||[],eventId:state.events[key]?key:undefined};
  let event=previous.eventId?state.events[previous.eventId]:undefined;
  const shopName=c.shop&&!/^\d+$/.test(c.shop)?c.shop:event?.shop||c.shop;
  const minSpend=effectiveMinSpend(rule);
  const img=c.products?.find(p=>p?.image)?.image??c.productImage??null;

  if(!reasons.length){
   if(event&&!state.handled[event.id]&&!event.recoveredAt&&!event.suppressed){
    event.recoveredAt=at;
    event.latestSpend=c.spend;event.latestRoas=c.roas;event.targetRoas=c.targetRoas??event.targetRoas;event.latestAt=at;event.shop=shopName;
    if(img&&!event.productImage)event.productImage=img;
    event.history=[...(event.history||[]),{at,reasons:[],spend:c.spend,roas:c.roas,targetRoas:c.targetRoas??null}];
    changed=true;
   }else if(event&&state.handled[event.id]&&previous.reasons.length){
    event.history=[...(event.history||[]),{at,reasons:[],spend:c.spend,roas:c.roas,targetRoas:c.targetRoas??null}];
    changed=true;
   }
   if(previous.reasons.length||(previous.streak||0)>0){
    state.observations[key]={...previous,reasons:[],streak:0,lastSeenAt:at};
    changed=true;
   }
   continue;
  }

  const observation:AlertObservation={
   at,reasons:[...reasons],spend:c.spend,roas:c.roas,minSpend,
   minRoas:reasons.includes('广告回报低于目标')?(rule.id==='default'?rule.minRoas??6:rule.minRoas):null,
   targetRoas:c.targetRoas??null,
   targetRoasRatio:reasons.some(r=>r.startsWith('低于计划目标 ROI'))?(rule.targetRoasRatio??null):null,
   spendLimit:reasons.includes('当天花费达到上限')?rule.spendLimit:null,
  };

  if(event&&!state.handled[event.id]&&!event.recoveredAt&&!event.suppressed){
   const added=reasons.filter(r=>!event!.reasons.includes(r));
   const metricsChanged=event.latestSpend!==c.spend||event.latestRoas!==c.roas||(c.targetRoas!=null&&event.targetRoas!==c.targetRoas)||event.shop!==shopName||(!!img&&!event.productImage);
   if(added.length||metricsChanged){
    if(added.length){
     event.reasons=[...new Set([...event.reasons,...reasons])];
     event.severity=alertSeverity(event.reasons,event.severity);
     event.history=[...(event.history||[]),observation];
    }
    event.latestSpend=c.spend;event.latestRoas=c.roas;event.targetRoas=c.targetRoas??event.targetRoas;event.latestAt=at;event.shop=shopName;
    if(img&&!event.productImage)event.productImage=img;
    state.observations[key]={...previous,reasons:[...reasons],eventId:event.id,streak:Math.max(previous.streak||1,1),lastSeenAt:at};
    changed=true;
   }
   continue;
  }

  if(previous.cooldownUntil&&now<Date.parse(previous.cooldownUntil)){
   continue;
  }
  if(previous.handledSpend!=null&&c.spend!=null&&!reasons.includes('当天花费达到上限')){
   const deltaFloor=minSpend&&minSpend>0?minSpend:DEFAULT_MIN_SPEND;
   if(c.spend-previous.handledSpend<deltaFloor)continue;
  }

  const emergency=reasons.includes('当天花费达到上限')||(minSpend!==null&&minSpend>0&&c.spend!==null&&c.spend>=minSpend*2&&(c.gmv===0||c.roas===0));
  const required=source==='live'&&!emergency?Math.max(1,effectiveConfirmCount(rule)):1;
  const elapsed=previous.lastSeenAt?now-Date.parse(previous.lastSeenAt):Infinity;
  const nextStreak=previous.streak&&previous.streak>0?(elapsed>=180000?previous.streak+1:previous.streak):1;
  if(nextStreak<required){
   if(nextStreak!==previous.streak||previous.reasons.join('|')!==reasons.join('|')){
    state.observations[key]={...previous,reasons:[...reasons],streak:nextStreak,lastSeenAt:previous.streak?previous.lastSeenAt:at};
    changed=true;
   }
   continue;
  }

  if(event&&!state.handled[event.id]&&event.recoveredAt&&!event.suppressed){
   event.recoveredAt=null;
   event.reasons=[...reasons];
   event.severity=alertSeverity(reasons,event.severity);
   event.latestSpend=c.spend;event.latestRoas=c.roas;event.targetRoas=c.targetRoas??event.targetRoas;event.latestAt=at;event.shop=shopName;
   if(img&&!event.productImage)event.productImage=img;
   event.history=[...(event.history||[]),observation];
  }else{
   const id=state.events[key]?`${key}:${Object.keys(state.events).length}`:key;
   event={id,source,campaignType:c.type,productIds:c.productIds,productImage:img,campaignId:c.id,campaignName:c.name,shop:shopName,currency:c.currency,date:c.date,spend:c.spend,roas:c.roas,latestSpend:c.spend,latestRoas:c.roas,targetRoas:c.targetRoas??null,latestAt:at,triggeredAt:at,severity:alertSeverity(reasons),reasons:[...reasons],recoveredAt:null,history:[observation]};
   state.events[id]=event;
  }
  state.observations[key]={...previous,reasons:[...reasons],eventId:event.id,streak:nextStreak,lastSeenAt:at,cooldownUntil:undefined};
  changed=true;
 }
 return changed;
}
export function recordWorkbenchEvents(campaigns:Campaign[],source:string){const state=loadWorkbench();if(captureEvents(state,campaigns,source))persist(state);return state;}
export function recordPlatformCooldown(campaignId:string,date:string,currentSpend:number|null,shop?:string){
 const state=loadWorkbench();
 state.observations||={};
 const key=`live:${campaignId}:${date}`;
 const rule=effectiveRule(state,campaignId,shop);
 const cooldownMs=effectiveCooldownMinutes(rule)*60000;
 const now=Date.now(),at=new Date(now).toISOString();
 const prev=state.observations[key]||{reasons:[]};
 state.observations[key]={...prev,streak:0,handledAt:at,handledSpend:currentSpend??prev.handledSpend??null,cooldownUntil:cooldownMs>0?new Date(now+cooldownMs).toISOString():undefined};
 persist(state);
}
function text(v:unknown,max=100){return typeof v==='string'&&v.trim()&&v.trim().length<=max?v.trim():null;}
function amount(v:unknown){if(v===null)return null;if(typeof v!=='number'||!Number.isSafeInteger(v)||v<=0||v>1e12)throw new BadRequestException('金额必须大于0，最多保留两位小数');return v;}
function number(v:unknown,min:number,max:number){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new BadRequestException(`数值应在 ${min} 至 ${max} 之间`);return v;}
type MutationContext={campaigns:Campaign[];actor:string;member?:Member;shopIds?:string[];shopCurrencies?:Record<string,string>};
export function mutateWorkbench(memberId:string,body:any,context?:MutationContext){
 const state=loadWorkbench();
 if(body?.action==='rule'&&body.targets!==undefined){
  if(!Array.isArray(body.targets)||body.targets.length<1||body.targets.length>100||!body.targets.every((id:unknown)=>text(id)))throw new BadRequestException('请选择 1 至 100 个有效店铺或计划');
  if(!['shop','plan'].includes(body.targetKind)||body.inherit===true)throw new BadRequestException('请选择批量设置范围');
  const ids=[...new Set<string>(body.targets)];
  const campaigns=context?.campaigns||workbenchData(body.source==='sample'?'sample':'history').campaigns;
  const currencies=ids.map(id=>body.targetKind==='shop'?(context?context.shopCurrencies?.[id]:campaigns.find(c=>c.shop===id)?.currency):campaigns.find(c=>c.id===id)?.currency);
  if(body.rule?.spendLimit!=null&&(currencies.some(currency=>!currency)||new Set(currencies).size>1))throw new BadRequestException('不同币种请分别设置花费上限');
  for(const id of ids){
   const rule={...body.rule,campaignId:body.targetKind==='plan'?id:null,shopKey:body.targetKind==='shop'?id:undefined};
   applyWorkbenchMutation(state,memberId,{...body,rule},context);
  }
 }else{
  applyWorkbenchMutation(state,memberId,body,context);
 }
 persist(state);
 return {ok:true,version:state.version};
}

function applyWorkbenchMutation(state:LocalState,memberId:string,body:any,context?:MutationContext){
 if(!body||typeof body!=='object')throw new BadRequestException('请提交完整内容');const member=context?.member||state.members.find(m=>m.id===memberId&&m.enabled);if(!member)throw new ForbiddenException('成员已停用或不存在');if(body.version!==state.version)throw new ConflictException('内容已被其他页面修改，请刷新后重试');
 if(!['handle','rule','member','notifications','adjustment'].includes(body.action))throw new BadRequestException('不支持的操作');
 const auditTarget=body.action==='rule'?(body.rule?.campaignId||(body.rule?.shopKey?'shop:'+body.rule.shopKey:'default')):body.action==='handle'?(body.alertId||`${context?'live':body.source==='sample'?'sample':'history'}:${body.campaignId}:${dateAt()}`):body.action==='adjustment'?body.campaignId:body.action==='notifications'?'notifications':body.member?.id||'new';
 const auditValue=()=>body.action==='rule'?state.rules.find(r=>r.id===auditTarget)||null:body.action==='handle'?state.handled[auditTarget]||null:body.action==='adjustment'?state.adjustments[auditTarget]||null:body.action==='notifications'?state.notifications:state.members.find(m=>m.id===auditTarget)||null;
 const auditBefore=structuredClone(auditValue());
 if(!['handle','rule','adjustment'].includes(body.action)&&member.role!=='admin')throw new ForbiddenException('仅管理员可以修改此配置');
 if(body.action==='handle'){if(member.role==='finance')throw new ForbiddenException('财务视角只能查看预警');
  const source=context?'live':body.source==='sample'?'sample':'history',all=context?{campaigns:context.campaigns}:workbenchData(source);captureEvents(state,all.campaigns,source);const key=body.alertId||`${source}:${body.campaignId}:${dateAt()}`,event=state.events[key];if(!event||event.source!==source||member.role!=='admin'&&(context?!context.shopIds?.includes(event.campaignId.split(':')[0]):!member.shops.includes(event.shop)))throw new ForbiddenException('不能处理此店铺的预警');if(state.handled[key])throw new ConflictException('这条预警已经处理，请刷新查看结果');const note=text(body.note,500);if(!note)throw new BadRequestException('请填写处理结果，最多500字');
  const now=Date.now(),at=new Date(now).toISOString();
  state.handled[key]={note,at,by:member.name};
  state.observations||={};
  const obsKey=`${event.source}:${event.campaignId}:${event.date}`;
  const rule=effectiveRule(state,event.campaignId,event.shop);
  const cooldownMs=effectiveCooldownMinutes(rule)*60000;
  const prevObs=state.observations[obsKey]||{reasons:[]};
  state.observations[obsKey]={...prevObs,eventId:event.id,streak:0,handledAt:at,handledSpend:event.latestSpend??event.spend??null,cooldownUntil:cooldownMs>0?new Date(now+cooldownMs).toISOString():undefined};
 }
 if(body.action==='rule'){
  const r=body.rule;
  if(!r||typeof r.enabled!=='boolean')throw new BadRequestException('请填写规则');
  const campaignId=r.campaignId===null?null:text(r.campaignId);
  const shopKey=r.shopKey===undefined?null:text(r.shopKey);
  if(r.campaignId!==null&&!campaignId||r.shopKey!==undefined&&!shopKey||campaignId&&shopKey)throw new BadRequestException('请选择一个有效的规则范围');
  const available=context?.campaigns||workbenchData(body.source==='sample'?'sample':'history').campaigns;
  const campaign=campaignId?available.find(c=>c.id===campaignId):undefined;
  const id=campaignId||(shopKey?'shop:'+shopKey:'default');
  const existingRule=state.rules.find(x=>x.id===id);
  const deletingStalePlan=body.inherit===true&&!!campaignId&&!campaign&&!!existingRule;
  if(campaignId&&!campaign&&!deletingStalePlan)throw new BadRequestException('广告计划不存在');
  if(shopKey&&(context?!context.shopIds?.includes(shopKey):!available.some(c=>c.shop===shopKey)))throw new ForbiddenException('无法设置该店铺的规则');
  const planShopKey=campaignId?.includes(':')?campaignId.split(':')[0]:undefined;
  const allowedShop=campaign?member.shops.includes(campaign.shop):deletingStalePlan?(context?!!planShopKey&&!!context.shopIds?.includes(planShopKey):false):shopKey&&(context?context.shopIds?.includes(shopKey):member.shops.includes(shopKey));
  if(member.role!=='admin'&&(member.role!=='operator'||!allowedShop))throw new ForbiddenException('只能修改自己负责店铺或计划的提醒');
  if(body.inherit===true){
   if(id==='default')throw new BadRequestException('默认规则无法恢复上级');
   state.rules=state.rules.filter(x=>x.id!==id);
  }else{
   if(id==='default'&&(r.spendLimit!==null||r.minRoas==null))throw new BadRequestException('默认规则只需设置最低广告 ROI 与防误报条件');
   const currency=shopKey?(context?context.shopCurrencies?.[shopKey]:available.find(c=>c.shop===shopKey)?.currency):undefined;
   if(shopKey&&r.spendLimit!==null&&!currency)throw new BadRequestException('尚未确定店铺币种，请先仅设置 ROI');
   if(r.name!==undefined&&(typeof r.name!=='string'||r.name.trim().length>60))throw new BadRequestException('规则名称最多 60 个字');
   const name=r.name===undefined?state.rules.find(rule=>rule.id===id)?.name:r.name.trim();
   const minSpend=r.minSpend===undefined?existingRule?.minSpend:(r.minSpend===null||r.minSpend===0?null:amount(r.minSpend));
   const targetRoasRatio=r.targetRoasRatio===undefined?existingRule?.targetRoasRatio:(r.targetRoasRatio===null?null:number(r.targetRoasRatio,10,100));
   let confirmCount=existingRule?.confirmCount;
   if(r.confirmCount!==undefined){
    if(r.confirmCount===null)confirmCount=null;
    else if(!Number.isInteger(r.confirmCount))throw new BadRequestException('连续确认次数应为 1 至 10 的整数');
    else confirmCount=number(r.confirmCount,1,10);
   }
   let cooldownMinutes=existingRule?.cooldownMinutes;
   if(r.cooldownMinutes!==undefined){
    if(r.cooldownMinutes===null)cooldownMinutes=null;
    else if(!Number.isInteger(r.cooldownMinutes))throw new BadRequestException('冷却时间应为 0 至 1440 的整数分钟');
    else cooldownMinutes=number(r.cooldownMinutes,0,1440);
   }
   const next:Rule={id,campaignId,...(name?{name}:{}),...(shopKey?{shopKey,currency}:{}),enabled:r.enabled,spendLimit:amount(r.spendLimit),minRoas:r.minRoas===null?null:number(r.minRoas,0.01,10000),...(minSpend!==undefined?{minSpend}:{}),...(targetRoasRatio!==undefined?{targetRoasRatio}:{}),...(confirmCount!==undefined?{confirmCount}:{}),...(cooldownMinutes!==undefined?{cooldownMinutes}:{}),spendGrowth:number(r.spendGrowth,0.01,10000),roasDrop:number(r.roasDrop,0.01,100)};
   if(id!=='default'&&next.enabled&&next.spendLimit===null&&next.minRoas===null&&next.targetRoasRatio==null)throw new BadRequestException('请设置每日花费上限、最低广告 ROI 或目标 ROI 比例');
   state.rules=[...state.rules.filter(x=>x.id!==id),next].sort((a,b)=>a.id==='default'?-1:b.id==='default'?1:0);
  }
 }
 if(body.action==='adjustment'){const c=(context?.campaigns||workbenchData(body.source==='sample'?'sample':'history').campaigns).find(x=>x.id===body.campaignId);if(!c||member.role!=='admin'&&(member.role!=='operator'||!member.shops.includes(c.shop)))throw new ForbiddenException('不能设置该计划');state.adjustments[c.id]={budget:amount(body.budget)!,targetRoas:number(body.targetRoas,0.01,10000),at:new Date().toISOString()};if(state.adjustments[c.id].budget===null)throw new BadRequestException('请填写预算');}
 if(body.action==='member'){
  const m=body.member,name=text(m?.name,60);if(!name||!['operator','finance'].includes(m.role)||!Array.isArray(m.shops)||!m.shops.every((s:unknown)=>!!text(s))||typeof m.sales!=='boolean'||typeof m.commission!=='boolean'||typeof m.enabled!=='boolean')throw new BadRequestException('请填写姓名、角色和可见范围');if(m.id&&!text(m.id))throw new BadRequestException('成员编号无效');if(m.id==='admin')throw new BadRequestException('不能修改本地管理员');const next:Member={id:m.id?text(m.id)!:randomUUID(),name,role:m.role,shops:[...new Set<string>(m.shops)],sales:m.sales,commission:m.commission,enabled:m.enabled};if(m.id&&!state.members.some(x=>x.id===m.id))throw new BadRequestException('成员不存在');state.members=[...state.members.filter(x=>x.id!==next.id),next];
 }
 if(body.action==='notifications'){
  const n=body.notifications;if(!n||!Array.isArray(n.recipients)||n.recipients.length!==2||new Set(n.recipients.map((x:unknown)=>text(x))).size!==2||n.recipients.some((x:unknown)=>!text(x,100))||typeof n.urgent!=='boolean'||typeof n.enabled!=='boolean'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(n.quietStart)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(n.quietEnd))throw new BadRequestException('请填写两位不同的负责人及有效免打扰时间');if(!Number.isInteger(n.repeatMinutes))throw new BadRequestException('重复间隔必须是整数分钟');state.notifications={recipients:n.recipients.map((x:string)=>x.trim()),urgent:n.urgent,enabled:n.enabled,repeatMinutes:number(n.repeatMinutes,5,1440),quietStart:n.quietStart,quietEnd:n.quietEnd};
 }
 const c=context?.campaigns.find(c=>c.id===(body.rule?.campaignId||body.campaignId));state.audit=[...(state.audit||[]),auditEvent({actor:context?.actor||member.name,action:body.action,target:String(auditTarget),targetName:c?.name,shop:c?.shop,currency:c?.currency,result:'SUCCESS',before:auditBefore,after:structuredClone(auditValue()),source:context?'live':'local'})];

}
@Controller('cockpit/workbench')
export class CockpitWorkbenchController{
 private allowed(){if(!cockpitOffline())throw new ForbiddenException('仅本地离线开发可用');}
 @Get() read(@Query() q:Record<string,string>,@Headers('x-cockpit-member') profile?:string){this.allowed();for(const k of ['from','to'])if(q[k]&&(!/^\d{4}-\d{2}-\d{2}$/.test(q[k])||!Number.isFinite(Date.parse(q[k]))||new Date(q[k]).toISOString().slice(0,10)!==q[k]))throw new BadRequestException('请选择有效日期');if(q.from&&q.to&&q.from>q.to)throw new BadRequestException('开始日期不能晚于结束日期');const {state,member}=memberContext(profile);const source=q.source==='sample'?'sample':'history';let {campaigns,costs,recordedAt}=workbenchData(source);if(captureEvents(state,campaigns,source))persist(state);const shopOptions=[...new Set([...campaigns,...costs,...(source==='history'?replayOrders():[])].filter(x=>!q.market||x.market===q.market).map(x=>x.shop))].filter(s=>member.role==='admin'||member.shops.includes(s));
 campaigns=campaigns.filter(c=>shopOptions.includes(c.shop)&&(!q.shop||c.shop===q.shop)&&(!q.market||c.market===q.market)&&(!q.from||c.date>=q.from)&&(!q.to||c.date<=q.to));costs=costs.filter(c=>shopOptions.includes(c.shop)&&(!q.shop||c.shop===q.shop)&&(!q.market||c.market===q.market)&&(!q.from||c.date>=q.from)&&(!q.to||c.date<=q.to));
 const statusById=new Map(campaigns.map(c=>[c.id,c.status]));
 const alerts=Object.values(state.events).filter(a=>a.source===source&&shopOptions.includes(a.shop)&&(!q.shop||a.shop===q.shop)).map(a=>{const campaignStatus=statusById.get(a.campaignId);const planInactive=!!campaignStatus&&campaignStatus!=='ongoing';return {...a,campaignStatus,planInactive,handled:state.handled[a.id]||null};}).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
 const scopedCosts=costs.map(c=>({...c,commission:member.commission?c.commission:null,netSales:member.sales?c.netSales:null,...costMetrics({...c,netSales:member.sales?c.netSales:null})}));
 return {source,recordedAt,version:state.version,member,members:member.role==='admin'?state.members:[member],shopOptions,ruleShops:shopOptions.map(name=>({key:name,name,currency:campaigns.find(c=>c.shop===name)?.currency})),campaigns:campaigns.map(c=>({...c,riskReasons:triggered(c,effectiveRule(state,c.id,c.shop))})),adjustments:Object.fromEntries(Object.entries(state.adjustments).filter(([id])=>campaigns.some(c=>c.id===id))),alerts,costs:scopedCosts,rules:state.rules.filter(r=>r.shopKey?shopOptions.includes(r.shopKey):r.campaignId===null||campaigns.some(c=>c.id===r.campaignId)),notifications:member.role==='admin'?state.notifications:null,today:dateAt()};
 }
 @Post() write(@Body() b:unknown,@Headers('x-cockpit-member') profile?:string){this.allowed();return mutateWorkbench(profile||'admin',b);}
}
