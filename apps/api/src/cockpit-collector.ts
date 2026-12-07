import {marketCurrency,minor} from './cockpit-metrics';
import {Injectable} from '@nestjs/common';
import {Interval} from '@nestjs/schedule';
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Shops} from './shops';
import {cockpitReadQuery} from './cockpit-read-query';
import {mapLiveOrder,localDate,platformDate,dateBounds,campaignMetrics,performanceCampaign} from './cockpit-metrics';
import {recordWorkbenchEvents,type Campaign} from './cockpit-workbench';
import type {SalesOrder} from './cockpit';
type Issue={shop:string;message:string};
type Point={at:number;date:string;spend:number|null;gmv:number|null;roas:number|null};
type Stored={entries:Record<string,{at:number;value:any}>;points:Record<string,Point[]>;lastJob?:{at:string;issues:Issue[]};jobs?:{at:string;issues:Issue[]}[]};
const storePath=()=>resolve(process.env.COCKPIT_DATA_FILE||resolve(dirname(process.env.COCKPIT_STATE_FILE||resolve(__dirname,'../../../.local/cockpit/workbench.json')),'live-data.json'));
const cacheVersion='refund-page0-v3-paid-policy';
const fail=(e:unknown)=>e instanceof Error?e.message:'平台读取未完成';
export async function parallelMap<T,R>(rows:T[],limit:number,fn:(row:T)=>Promise<R>){const results:R[]=new Array(rows.length);let index=0;await Promise.all(Array.from({length:Math.min(limit,rows.length)},async()=>{while(index<rows.length){const i=index++;results[i]=await fn(rows[i]);}}));return results;}
@Injectable()
export class CockpitCollector{
 private pending=new Map<string,Promise<any>>();private background=new Map<string,Promise<any>>();private progress=new Map<string,{shop:string;phase:string;loaded:number;total:number}>();private failures=new Map<string,string>();private state:Stored;private jobRunning=false;private lastOrderTick=0;
 constructor(private shops:Shops){try{this.state=existsSync(storePath())?JSON.parse(readFileSync(storePath(),'utf8')):{entries:{},points:{}};}catch{throw Error('驾驶舱采集存档无法读取，请恢复备份后启动');}}
 private persist(){const file=storePath();mkdirSync(dirname(file),{recursive:true,mode:0o700});const temp=file+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(this.state),{mode:0o600});renameSync(temp,file);}
 private async cached<T>(key:string,ttl:number,load:()=>Promise<T>):Promise<T>{const old=this.state.entries[key];if(old&&Date.now()-old.at<(old.value?.issues?.length?Math.min(ttl,60000):ttl))return structuredClone(old.value);const running=this.pending.get(key);if(running)return structuredClone(await running);const p=load().then(value=>{this.state.entries[key]={at:Date.now(),value};const keys=Object.keys(this.state.entries);if(keys.length>500){keys.sort((a,b)=>this.state.entries[a].at-this.state.entries[b].at);for(const k of keys.slice(0,keys.length-500))delete this.state.entries[k];}this.persist();return value;}).finally(()=>this.pending.delete(key));this.pending.set(key,p);return structuredClone(await p);}
 private read(shop:any,operation:string,query:Record<string,string>={}){const {path,query:q,body}=cockpitReadQuery(operation,query);return this.shops.read(shop.id,'SYSTEM',path,q,body) as Promise<any>;}
 private key(shop:any,kind:string,...args:string[]){return JSON.stringify([cacheVersion,shop.id,shop.appId,shop.shopId,kind,...args]);}
 async sales(shop:any,from:string,to:string){return this.cached(this.key(shop,'sales',from,to),300000,async()=>{
  const issues:Issue[]=[],ids=new Set<string>(),orders:SalesOrder[]=[],returnMap=new Map<string,any>(),key=this.key(shop,'sales',from,to);
  this.progress.set(key,{shop:shop.shopName||shop.shopId,phase:'读取订单列表',loaded:0,total:0});let complete=true,returnsComplete=true;
  const observedThrough=Math.floor(Date.now()/1000),first=dateBounds(from,shop.region),last=Math.min(dateBounds(to,shop.region)+86399,observedThrough);
  for(let start=first;start<=last;start+=15*86400){let cursor='',pages=0;const cursors=new Set<string>();do{const r=await this.read(shop,'get_order_list',{time_range_field:'create_time',time_from:String(start),time_to:String(Math.min(start+15*86400-1,last)),page_size:'100',...(cursor?{cursor}:{})});if(!Array.isArray(r.order_list))throw Error('平台未返回订单列表');for(const o of r.order_list)ids.add(o.order_sn);cursor=r.more?r.next_cursor:'';if(r.more&&(!cursor||cursors.has(cursor)))throw Error('订单分页游标缺失或重复，未完成全量读取');cursors.add(cursor);if(++pages>=1000&&cursor)throw Error('订单分页超过安全范围，请缩小日期范围');}while(cursor);}
  // Read all return windows through today: later returns belong to the original order cohort.
  const returnLast=Math.floor(Date.now()/1000);
  try{for(let start=first;start<=returnLast;start+=15*86400){let page=0,more=false;const pages=new Set<string>();do{const r=await this.read(shop,'get_return_list',{create_time_from:String(start),create_time_to:String(Math.min(start+15*86400-1,returnLast)),page_no:String(page),page_size:'100'});if(!Array.isArray(r.return))throw Error('平台未返回退款列表');const signature=r.return.map((x:any)=>x.return_sn).join(',');if(r.more&&(!signature||pages.has(signature)))throw Error('退款分页重复，读取未完成');pages.add(signature);for(const v of r.return)if(ids.has(v.order_sn))returnMap.set(v.return_sn,v);more=r.more===true;if(++page>1000&&more)throw Error('退款分页超过安全范围');}while(more);}}catch(e){returnsComplete=false;issues.push({shop:shop.shopName,message:'退款记录：'+fail(e)});}
  const all=[...ids],snapshots=new Map<string,any>();
  for(const entry of Object.values(this.state.entries).sort((a,b)=>b.at-a.at))for(const order of entry.value?.orders||[]){
   if(order.connectionId!==shop.id||!ids.has(order.id)||snapshots.has(order.id)||!order.rawOrder)continue;
   const authorized=new Date(shop.authorizedAt||0).getTime();
   snapshots.set(order.id,{order,since:order.sourceReadAt||(authorized&&entry.at>=authorized?authorized:0)});
  }
  const refresh=new Set(all.filter(id=>!snapshots.has(id)||!snapshots.get(id).since));
  const known=[...snapshots.values()].filter(s=>s.since>0);
  if(known.length){const since=Math.floor(Math.min(...known.map(s=>s.since))/1000)-120;
   for(let start=since;start<=observedThrough;start+=15*86400){let cursor='';const cursors=new Set<string>();do{
    const r=await this.read(shop,'get_order_list',{time_range_field:'update_time',time_from:String(Math.max(0,start)),time_to:String(Math.min(start+15*86400-1,observedThrough)),page_size:'100',...(cursor?{cursor}:{})});
    if(!Array.isArray(r.order_list))throw Error('平台未返回订单变更列表');for(const o of r.order_list)if(ids.has(o.order_sn))refresh.add(o.order_sn);
    cursor=r.more?r.next_cursor:'';if(r.more&&(!cursor||cursors.has(cursor)))throw Error('订单变更分页游标缺失或重复');cursors.add(cursor);
   }while(cursor);}
  }
  for(const r of returnMap.values())refresh.add(r.order_sn);
  const raws:any[]=all.filter(id=>!refresh.has(id)).map(id=>snapshots.get(id).order.rawOrder),changed=[...refresh].filter(id=>ids.has(id));
  this.progress.set(key,{shop:shop.shopName||shop.shopId,phase:'读取订单详情',loaded:raws.length,total:all.length});
  for(let i=0;i<changed.length;i+=50){const r=await this.read(shop,'get_order_detail',{order_sn_list:changed.slice(i,i+50).join(',')});if(!Array.isArray(r.order_list))throw Error('平台未返回订单详情');raws.push(...r.order_list);}
  if(new Set(raws.map(x=>x.order_sn)).size!==ids.size){complete=false;issues.push({shop:shop.shopName,message:'部分订单详情未返回，请刷新重试'});}
  let processed=0;const mapped=await parallelMap(raws,4,async raw=>{let escrow:any=snapshots.get(raw.order_sn)?.order.rawEscrow;try{if(refresh.has(raw.order_sn)||!escrow)escrow=await this.read(shop,'get_escrow_detail',{order_sn:raw.order_sn});}catch(e){issues.push({shop:shop.shopName,message:'部分订单结算详情读取失败：'+fail(e)});}
   let relatedComplete=returnsComplete;
   const relatedIds=new Set<string>([...(escrow?.return_order_sn_list||[]),...[...returnMap.values()].filter(r=>r.order_sn===raw.order_sn&&r.status==='ACCEPTED').map(r=>r.return_sn)]);
   for(const sn of relatedIds)try{returnMap.set(sn,await this.read(shop,'get_return_detail',{return_sn:sn}));}catch(e){relatedComplete=false;issues.push({shop:shop.shopName,message:'关联退款详情：'+fail(e)});}
   this.progress.set(key,{shop:shop.shopName||shop.shopId,phase:'核对结算与退款',loaded:++processed,total:raws.length});
   return {...mapLiveOrder(raw,shop,escrow,[...returnMap.values()].filter(x=>x.order_sn===raw.order_sn),relatedComplete),sourceReadAt:observedThrough*1000};
  });orders.push(...mapped);return {orders,issues,complete,returnsComplete:returnsComplete&&mapped.every(x=>x.returnsComplete),at:new Date().toISOString()};
 });}
 async salesView(shop:any,from:string,to:string):Promise<any>{
  const key=this.key(shop,'sales',from,to),old=this.state.entries[key],failure=this.failures.get(key);
  if(failure){this.failures.delete(key);return {...(old?structuredClone(old.value):{orders:[],returnsComplete:false,at:null}),complete:false,syncing:false,issues:[{shop:shop.shopName||shop.shopId,message:failure}]};}
  if(old&&Date.now()-old.at<(old.value?.issues?.length?60000:300000))return {...structuredClone(old.value),syncing:false};
  if(!this.background.has(key)){
   this.failures.delete(key);
   const job=this.sales(shop,from,to).catch(e=>{this.failures.set(key,fail(e));}).finally(()=>this.background.delete(key));
   this.background.set(key,job);
  }
  return {...(old?structuredClone(old.value):{orders:[],complete:false,returnsComplete:false,at:null,issues:[]}),syncing:true,progress:this.progress.get(key)||{shop:shop.shopName||shop.shopId,phase:'准备同步',loaded:0,total:0}};
 }
 async detail(shop:any,sn:string){
  const d=await this.read(shop,'get_order_detail',{order_sn_list:sn}),raw=d.order_list?.find((x:any)=>x.order_sn===sn);
  if(!raw)throw Error('订单不存在');
  const cached=Object.entries(this.state.entries).filter(([key])=>key.startsWith('['+JSON.stringify(cacheVersion)+',')).map(([,entry])=>entry).sort((a,b)=>b.at-a.at).flatMap(e=>e.value?.orders||[]).find((o:SalesOrder)=>o.connectionId===shop.id&&o.id===sn);
  const related=new Map<string,any>((cached?.rawReturns||[]).map((r:any)=>[r.return_sn,r]));
  let escrow:any,financeError:string|null=null,returnsComplete=cached?.returnsComplete===true;
  try{
   escrow=await this.read(shop,'get_escrow_detail',{order_sn:sn});
   const ids=new Set<string>([...related.keys(),...(escrow.return_order_sn_list||[])]);
   for(const id of ids)related.set(id,await this.read(shop,'get_return_detail',{return_sn:id}));
  }catch(e){financeError=fail(e);returnsComplete=false;}
  return {...mapLiveOrder(raw,shop,escrow,[...related.values()],returnsComplete),financeError};
 }
 private snapshot(c:Pick<Campaign,'id'|'date'|'spend'|'gmv'|'roas'|'previousRoas'>,now=Date.now()){
  const key=c.id,points=(this.state.points[key]||[]).filter(p=>p.at>now-48*3600000),baseline=points.filter(p=>p.date===c.date&&p.roas!==null&&p.at<=now-30*60000&&p.at>=now-36*60000).sort((a,b)=>b.at-a.at)[0];
  c.previousRoas=baseline?.roas??null;
  if(!points.length||now-points[points.length-1].at>=240000)points.push({at:now,date:c.date,spend:c.spend,gmv:c.gmv,roas:c.roas});this.state.points[key]=points;
 }
 async ads(shop:any,from?:string,to?:string){const today=localDate(Date.now(),shop.region),date=to||today,start=from||date,isCurrent=start===today&&date===today;return this.cached(this.key(shop,'ads',start,date),isCurrent?300000:3600000,async()=>{
  const ids:number[]=[],issues:Issue[]=[],campaigns:Campaign[]=[];let complete=true;
  for(let offset=0;;offset+=100){const r=await this.read(shop,'get_product_level_campaign_id_list',{ad_type:'all',offset:String(offset),limit:'100'});if(!Array.isArray(r.campaign_list))throw Error('平台未返回广告计划列表');const found=r.campaign_list.map((x:any)=>x.campaign_id);if(r.has_next_page&&!found.some((x:number)=>!ids.includes(x)))throw Error('广告分页重复，读取未完成');ids.push(...found);if(!r.has_next_page)break;if(offset>=99900)throw Error('广告计划过多，请联系管理员检查采集范围');}
  for(let i=0;i<ids.length;i+=100){const batch=[...new Set(ids.slice(i,i+100))],query={campaign_id_list:batch.join(',')};const setting=await this.read(shop,'get_product_level_campaign_setting_info',{...query,info_type_list:'1,2,3,4'});if(!Array.isArray(setting.campaign_list))throw Error('平台未返回计划设置');let daily:any,hourly:any;try{[daily,hourly]=await Promise.all([this.read(shop,'get_product_campaign_daily_performance',{...query,start_date:platformDate(start),end_date:platformDate(date)}),this.read(shop,'get_product_campaign_hourly_performance',{...query,performance_date:platformDate(date)})]);}catch(e){complete=false;issues.push({shop:shop.shopName,message:'广告表现：'+fail(e)});}
   for(const raw of setting.campaign_list){const c=performanceCampaign(raw,shop,date);const d=daily?.campaign_list?.find((x:any)=>x.campaign_id===raw.campaign_id),h=hourly?.campaign_list?.find((x:any)=>x.campaign_id===raw.campaign_id);Object.assign(c,campaignMetrics(d?.metrics_list,h?.metrics_list,date,shop.region));const metrics=(Array.isArray(d?.metrics_list)?d.metrics_list:[]).filter((m:any)=>{const p=String(m.date||'').split('-');const day=`${p[2]}-${p[1]}-${p[0]}`;return day>=start&&day<=date;});const series=metrics.map((m:any)=>({date:String(m.date).split('-').reverse().join('-'),spend:typeof m.expense==='number'?Math.round(m.expense*100):null,gmv:typeof m.broad_gmv==='number'?Math.round(m.broad_gmv*100):null}));if(!isCurrent){const sum=(k:'spend'|'gmv')=>series.length&&series.every((x:any)=>x[k]!==null)?series.reduce((n:number,x:any)=>n+x[k],0):null;c.spend=sum('spend');c.gmv=sum('gmv');c.roas=c.spend!==null&&c.spend>0&&c.gmv!==null?c.gmv/c.spend:null;c.previousHourSpend=null;c.hourSpend=null;c.previousRoas=null;}Object.assign(c,{daily:series,from:start,to:date,periodHistorical:!isCurrent});if(c.spend===null){complete=false;issues.push({shop:shop.shopName,message:'计划 '+c.platformId+' 暂无当天表现返回'});}if(isCurrent)this.snapshot(c);campaigns.push(c);}
  }
  if(new Set(campaigns.map(c=>c.platformId)).size!==new Set(ids.map(String)).size){complete=false;issues.push({shop:shop.shopName,message:'部分广告计划设置未返回'});}
  const products=new Map<number,any>();const productIds=[...new Set(campaigns.flatMap(c=>c.productIds))];for(let i=0;i<productIds.length;i+=50)try{const r=await this.read({...shop,id:shop.commerceId||shop.id},'get_item_base_info',{item_id_list:productIds.slice(i,i+50).join(',')});for(const item of r.item_list||[])products.set(item.item_id,{id:item.item_id,name:item.item_name,image:item.image?.image_url_list?.[0]||null,status:item.item_status,sku:item.item_sku});}catch(e){issues.push({shop:shop.shopName,message:'关联商品：'+fail(e)});}
  const rows=campaigns.map(c=>({...c,products:c.productIds.map(id=>products.get(id)||{id,name:'商品 '+id,image:null})}));if(isCurrent)recordWorkbenchEvents(rows,'live');return {campaigns:rows,issues,complete,at:new Date().toISOString()};
 });}
 async adCosts(shop:any,from:string,to:string){return this.cached(this.key(shop,'ad-costs',from,to),300000,async()=>{
  const daily:any[]=[];
  for(let start=Date.parse(from);start<=Date.parse(to);start+=30*86400000){const end=Math.min(Date.parse(to),start+29*86400000),r=await this.read(shop,'get_all_cpc_ads_daily_performance',{start_date:platformDate(new Date(start).toISOString().slice(0,10)),end_date:platformDate(new Date(end).toISOString().slice(0,10))});if(!Array.isArray(r))throw Error('广告费用日报未返回');daily.push(...r);}
  const dates=new Set(daily.map(r=>r.date)),expected=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1,complete=dates.size===expected&&daily.length===expected&&daily.every(r=>typeof r.expense==='number'&&Number.isFinite(r.expense));
  return {adSpend:complete?daily.reduce((n,r)=>n+Math.round(r.expense*100),0):null,complete,daily:daily.map(r=>({date:String(r.date).split('-').reverse().join('-'),expense:typeof r.expense==='number'?Math.round(r.expense*100):null}))};
 });}
 async shopPerformance(shop:any,from:string,to:string){return this.cached(this.key(shop,'shop-gmv-v2',from,to),300000,async()=>{
  const q={start_date:platformDate(from),end_date:platformDate(to)};
  const base={shop:shop.shopName||shop.shopId,currency:marketCurrency[shop.region],from,to,at:new Date().toISOString()};
  let result:any;
  try{result=await this.read(shop,'get_gms_campaign_performance',q);}
  catch(e){
   if((e as any)?.diagnostic?.upstreamCode!=='ads_error_product_gms_campaign_not_found')throw e;
   return {...base,campaignId:null,available:false,items:[],complete:true,issues:[],reason:'所选期间平台未找到此类推广计划'};
  }
  if(!result.campaign_id||!result.report||typeof result.report!=='object')throw Error('平台未返回全店 GMV Max 计划编号或期间报表');
  const campaignId=String(result.campaign_id),idList={campaign_id_list:campaignId};
  const items:any[]=[],issues:string[]=[],seen=new Set<number>();
  let itemsComplete=false;
  try{
   for(let offset=0;offset<=99900;offset+=100){
    const page=await this.read(shop,'get_gms_item_performance',{...q,campaign_id:campaignId,offset:String(offset),limit:'100'});
    if(!Array.isArray(page.result_list)||page.has_next_page&&!page.result_list.length)throw Error('平台未完整返回商品分页');
    for(const item of page.result_list){
     if(!Number.isSafeInteger(item.item_id)||seen.has(item.item_id))throw Error('商品编号缺失或分页重复');
     seen.add(item.item_id);items.push(item);
    }
    if(!page.has_next_page){itemsComplete=true;break;}
   }
   if(!itemsComplete)throw Error('商品数量超过读取范围');
  }catch(e){issues.push('商品明细未读全：'+fail(e));}
  const today=localDate(Date.now(),shop.region),isCurrent=from===today&&to===today;
  const metrics=async(operation:string,query:Record<string,string>)=>{
   const data=await this.read(shop,operation,{...idList,...query});
   const row=data.campaign_list?.find((c:any)=>String(c.campaign_id)===campaignId);
   if(!Array.isArray(row?.metrics_list))throw Error('平台未返回该计划明细');
   return row;
  };
  let name='全店 GMV Max',hoursIssue:string|null=null,hourly=campaignMetrics([],[],to,shop.region);
  try{
   const row=await metrics('get_product_campaign_hourly_performance',{performance_date:platformDate(to)});
   hourly=campaignMetrics([],row.metrics_list,to,shop.region);name=row.ad_name||name;
   if(!hourly.hours.length)throw Error('平台未返回所选日期的分时数据');
  }catch(e){hoursIssue='分时表现未读全：'+fail(e);issues.push(hoursIssue);}
  const daily:NonNullable<Campaign['daily']>=[];
  if(!isCurrent){
   try{
    const row=await metrics('get_product_campaign_daily_performance',q);
    name=row.ad_name||name;
    const byDate=new Map<string,any>();
    for(const m of row.metrics_list){
     const date=platformDate(String(m.date));
     if(date<from||date>to)continue;
     if(byDate.has(date))throw Error('平台返回重复日期');
     byDate.set(date,m);
    }
    for(let t=Date.parse(from);t<=Date.parse(to);t+=86400000){
     const date=new Date(t).toISOString().slice(0,10),m=byDate.get(date);
     daily.push({date,spend:minor(m?.expense),gmv:minor(m?.broad_gmv)});
    }
    if(daily.some(d=>d.spend===null||d.gmv===null))throw Error('部分日期或金额缺失');
   }catch(e){issues.push('每日表现未读全：'+fail(e));}
  }
  const report=result.report;
  const point={id:shop.shopId+':'+campaignId,date:to,spend:minor(report.expense),gmv:minor(report.broad_gmv),roas:typeof report.broad_roi==='number'&&Number.isFinite(report.broad_roi)?report.broad_roi:null,previousRoas:null as number|null};
  if(point.spend===null||point.gmv===null||(point.spend>0&&point.roas===null))issues.push('期间表现的部分金额或回报未返回');
  if(isCurrent)this.snapshot(point);
  return {...base,...point,campaignId,name,available:true,complete:issues.length===0,issues,items,itemsComplete,daily,hours:hourly.hours,hoursIssue,
   periodHistorical:!isCurrent,hourSpend:isCurrent?hourly.hourSpend:null,previousHourSpend:isCurrent?hourly.previousHourSpend:null};
 });}
 invalidateAds(shop:any){delete this.state.entries[this.key(shop,'ads',localDate(Date.now(),shop.region),localDate(Date.now(),shop.region))];this.persist();}
 status(){return this.state.lastJob||null;}
 jobs(){return (this.state.jobs||(this.state.lastJob?[this.state.lastJob]:[])).slice(-100).reverse();}
 @Interval(60000)
 async tick(){if(this.jobRunning||process.env.NODE_ENV==='test')return;this.jobRunning=true;const issues:Issue[]=[];try{const shops=await this.shops.list();const commerce=shops.filter(s=>s.appId===process.env.COCKPIT_ORDER_APP_ID),ads=shops.filter(s=>s.appId===process.env.COCKPIT_ADS_APP_ID);for(const shop of ads){
  const erp=commerce.find(x=>x.shopId===shop.shopId),connected={...shop,commerceId:erp?.id},day=localDate(Date.now(),shop.region||'PH');
  try{const r=await this.ads(connected);issues.push(...r.issues);}catch(e){issues.push({shop:shop.shopName||shop.shopId,message:fail(e)});}
  try{const r=await this.shopPerformance(connected,day,day);for(const message of r.issues)issues.push({shop:shop.shopName||shop.shopId,message:'全店 GMV Max：'+message});}catch(e){issues.push({shop:shop.shopName||shop.shopId,message:'全店 GMV Max：'+fail(e)});}
 }if(Date.now()-this.lastOrderTick>=600000){for(const shop of commerce)try{const today=localDate(Date.now(),shop.region||'PH'),r=await this.salesView(shop,today.slice(0,8)+'01',today);issues.push(...r.issues);}catch(e){issues.push({shop:shop.shopName||shop.shopId,message:fail(e)});}this.lastOrderTick=Date.now();}this.state.lastJob={at:new Date().toISOString(),issues};this.state.jobs=[...(this.state.jobs||[]),this.state.lastJob].slice(-200);this.persist();}finally{this.jobRunning=false;}}
}
