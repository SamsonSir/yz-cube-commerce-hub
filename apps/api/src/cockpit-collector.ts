import {marketCurrency,minor} from './cockpit-metrics';
import {Injectable} from '@nestjs/common';
import {Interval,Timeout} from '@nestjs/schedule';
import {CollectorStore,type CollectorState} from './cockpit-collector-store';
import {dirname,resolve} from 'node:path';
import {Shops} from './shops';
import {cockpitReadQuery} from './cockpit-read-query';
import {mapLiveOrder,localDate,platformDate,dateBounds,attributedOrders,campaignMetrics,performanceCampaign,campaignDisplayName} from './cockpit-metrics';
import {recordWorkbenchEvents,type Campaign} from './cockpit-workbench';
import type {SalesOrder} from './cockpit';
type Issue={shop:string;message:string};
const storePath=()=>resolve(process.env.COCKPIT_DATA_FILE||resolve(dirname(process.env.COCKPIT_STATE_FILE||resolve(__dirname,'../../../.local/cockpit/workbench.json')),'live-data.json'));
const dayMs=86400000;
const dateString=(time:number)=>new Date(time).toISOString().slice(0,10);
type Entry=CollectorState['entries'][string];
function newerDays(days:Map<string,Entry>,exact?:Entry){
 if(!exact)return true;
 const times=Array.from(days.values(),entry=>entry.at);
 return Math.min(...times)>=exact.at&&Math.max(...times)>exact.at;
}
const cacheVersion='refund-page0-v3-paid-policy';
const fail=(e:unknown)=>e instanceof Error?e.message:'平台读取未完成';
export async function parallelMap<T,R>(rows:T[],limit:number,fn:(row:T)=>Promise<R>){const results:R[]=new Array(rows.length);let index=0;await Promise.all(Array.from({length:Math.min(limit,rows.length)},async()=>{while(index<rows.length){const i=index++;results[i]=await fn(rows[i]);}}));return results;}
@Injectable()
export class CockpitCollector{
 private pending=new Map<string,Promise<any>>();private background=new Map<string,Promise<any>>();private progress=new Map<string,{shop:string;phase:string;loaded:number;total:number}>();private failures=new Map<string,string>();private state:CollectorState;private jobRunning=false;private lastOrderTick=0;
 private readonly store:CollectorStore;
 private readonly changedEntries=new Set<string>();
 private readonly changedPoints=new Set<string>();
 constructor(private shops:Shops){
  try{this.store=new CollectorStore(storePath());this.state=this.store.state;}
  catch(error){throw new Error('驾驶舱采集存档无法读取，请恢复备份后启动',{cause:error});}
 }
 onModuleDestroy(){this.store.close();}
 private persist(jobs=false){
  this.store.save(this.changedEntries,this.changedPoints,jobs);
  this.changedEntries.clear();this.changedPoints.clear();
 }
 private async cached<T>(key:string,ttl:number,load:()=>Promise<T>):Promise<T>{const old=this.state.entries[key];if(old&&Date.now()-old.at<(old.value?.issues?.length?Math.min(ttl,60000):ttl))return structuredClone(old.value);const running=this.pending.get(key);if(running)return structuredClone(await running);const p=load().then(value=>{this.state.entries[key]={at:Date.now(),value};this.changedEntries.add(key);const keys=Object.keys(this.state.entries);if(keys.length>500){keys.sort((a,b)=>this.state.entries[a].at-this.state.entries[b].at);for(const k of keys.slice(0,keys.length-500)){delete this.state.entries[k];this.changedEntries.add(k);}}this.persist();return value;}).finally(()=>this.pending.delete(key));this.pending.set(key,p);return structuredClone(await p);}
 private read(shop:any,operation:string,query:Record<string,string>={}){const {path,query:q,body}=cockpitReadQuery(operation,query);return this.shops.read(shop.id,'SYSTEM',path,q,body) as Promise<any>;}
 private key(shop:any,kind:string,...args:string[]){return JSON.stringify([cacheVersion,shop.id,shop.appId,shop.shopId,kind,...args]);}
 async sales(shop:any,from:string,to:string,lead=0){return this.cached(this.key(shop,'sales',from,to),300000-lead,async()=>{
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
  let processed=0;const mapped=await parallelMap(raws,4,async raw=>{
   // An updated order cannot reuse the old settlement if the new read fails.
   let escrow:any=refresh.has(raw.order_sn)?undefined:snapshots.get(raw.order_sn)?.order.rawEscrow;
   try{if(!escrow)escrow=await this.read(shop,'get_escrow_detail',{order_sn:raw.order_sn});}catch(e){issues.push({shop:shop.shopName,message:'部分订单结算详情读取失败：'+fail(e)});}
   let relatedComplete=returnsComplete;
   const relatedIds=new Set<string>([...(escrow?.return_order_sn_list||[]),...[...returnMap.values()].filter(r=>r.order_sn===raw.order_sn&&r.status==='ACCEPTED').map(r=>r.return_sn)]);
   for(const sn of relatedIds)try{returnMap.set(sn,await this.read(shop,'get_return_detail',{return_sn:sn}));}catch(e){relatedComplete=false;issues.push({shop:shop.shopName,message:'关联退款详情：'+fail(e)});}
   let shipmentConfirmed:boolean|undefined;
   if(raw.order_status==='CANCELLED'){
    shipmentConfirmed=snapshots.get(raw.order_sn)?.order.shipmentConfirmed;
    if(shipmentConfirmed===undefined||refresh.has(raw.order_sn)){
     try{
      const tracking=await this.read(shop,'get_tracking_info',{order_sn:raw.order_sn});
      if(tracking.order_sn===raw.order_sn&&Array.isArray(tracking.tracking_info)){
       shipmentConfirmed=tracking.tracking_info.some((event:any)=>['PICKED_UP','DELIVERED'].includes(event.logistics_status));
      }
     }catch{/* Orders with no confirmed pickup remain outside the verified exception count. */}
    }
   }
   this.progress.set(key,{shop:shop.shopName||shop.shopId,phase:'核对结算与退款',loaded:++processed,total:raws.length});
   return {...mapLiveOrder(raw,shop,escrow,[...returnMap.values()].filter(x=>x.order_sn===raw.order_sn),relatedComplete),shipmentConfirmed,sourceReadAt:observedThrough*1000};
  });orders.push(...mapped);return {orders,issues,complete,returnsComplete:returnsComplete&&mapped.every(x=>x.returnsComplete),at:new Date().toISOString()};
 });}
 private activeSalesRefreshes=0;
 private readonly waitingSalesRefreshes:Array<()=>void>=[];
 private async refreshSales(shop:any,from:string,to:string,lead=0){
  // Each shop can already issue four settlement reads in parallel.
  if(this.activeSalesRefreshes>=3)await new Promise<void>(resume=>this.waitingSalesRefreshes.push(resume));
  else this.activeSalesRefreshes++;
  try{await this.sales(shop,from,to,lead);}
  finally{
   const next=this.waitingSalesRefreshes.shift();
   if(next)next();else this.activeSalesRefreshes--;
  }
 }
 // A query can cut across any number of saved ranges. Pick one authoritative
 // snapshot per calendar day, including days with genuinely zero orders.
 private reportDays(shop:any,kind:'sales'|'ad-costs',from:string,to:string){
  const prefix=this.key(shop,kind).slice(0,-1)+',';
  const days=new Map<string,Entry>();
  const requested:string[]=[];
  for(let t=Date.parse(from),end=Date.parse(to);t<=end;t+=dayMs)requested.push(dateString(t));
  for(const [key,entry] of Object.entries(this.state.entries)){
   if(!key.startsWith(prefix)||!entry.value.complete||entry.value.issues?.length||(kind==='sales'&&!entry.value.returnsComplete))continue;
   const bounds=JSON.parse(key),start=bounds.at(-2),end=bounds.at(-1);
   if(start>to||end<from)continue;
   for(const date of requested){
    if(date<start||date>end)continue;
    const old=days.get(date);
    if(!old||entry.at>old.at)days.set(date,entry);
   }
  }
  if(!days.size||days.size!==requested.length)return;
  return days;
 }
 // Internal readers that only aggregate/project rows can share the published snapshot.
 async salesView(shop:any,from:string,to:string,readOnly=false):Promise<any>{
  const snapshot=(entry:CollectorState['entries'][string])=>readOnly?entry.value:structuredClone(entry.value);
  const key=this.key(shop,'sales',from,to),failure=this.failures.get(key);
  let old=this.state.entries[key];
  const days=this.reportDays(shop,'sales',from,to);
  if(days&&newerDays(days,old)){
   const orders:SalesOrder[]=[];
   for(const entry of new Set(days.values())){
    for(const order of entry.value.orders)if(days.get(order.date)===entry)orders.push(order);
   }
   const oldest=Math.min(...[...days.values()].map(e=>e.at));
   old={at:oldest,value:{orders,complete:true,returnsComplete:true,issues:[],at:new Date(oldest).toISOString()}};
  }
  if(failure){this.failures.delete(key);return {...(old?snapshot(old):{orders:[],returnsComplete:false,at:null}),complete:false,syncing:false,issues:[{shop:shop.shopName||shop.shopId,message:failure}]};}
  if(old&&Date.now()-old.at<(old.value?.issues?.length?60000:300000))return {...snapshot(old),syncing:false};
  if(!this.background.has(key)){
   this.failures.delete(key);
   const job=this.refreshSales(shop,from,to).catch(e=>{this.failures.set(key,fail(e));}).finally(()=>this.background.delete(key));
   this.background.set(key,job);
  }
  return {...(old?snapshot(old):{orders:[],complete:false,returnsComplete:false,at:null,issues:[]}),syncing:true,progress:this.progress.get(key)||{shop:shop.shopName||shop.shopId,phase:'准备同步',loaded:0,total:0}};
 }
 private async packageSizes(shop:any,items:any[]){
  const ids=[...new Set(items.map(i=>i?.item_id).filter(Number.isSafeInteger))];
  const sizes:{id:number;name:string;cm:number[]|null}[]=[];
  for(let i=0;i<ids.length;i+=50){
   const batch=ids.slice(i,i+50);
   try{
    const r=await this.read(shop,'get_item_base_info',{item_id_list:batch.join(',')});
    for(const id of batch){
     const item=r.item_list?.find((x:any)=>x.item_id===id),d=item?.dimension;
     const dims=[d?.package_length,d?.package_width,d?.package_height];
     sizes.push({id,name:item?.item_name||items.find(x=>x.item_id===id)?.item_name||String(id),
      cm:dims.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>0)?dims:null});
    }
   }catch{
    for(const id of batch)sizes.push({id,name:items.find(x=>x.item_id===id)?.item_name||String(id),cm:null});
   }
  }
  return sizes;
 }
 async detail(shop:any,sn:string){
  const d=await this.read(shop,'get_order_detail',{order_sn_list:sn}),raw=d.order_list?.find((x:any)=>x.order_sn===sn);
  if(!raw)throw Error('订单不存在');
  const sizes=this.packageSizes(shop,Array.isArray(raw.item_list)?raw.item_list:[]);
  const cached=Object.entries(this.state.entries).filter(([key])=>key.startsWith('['+JSON.stringify(cacheVersion)+',')).map(([,entry])=>entry).sort((a,b)=>b.at-a.at).flatMap(e=>e.value?.orders||[]).find((o:SalesOrder)=>o.connectionId===shop.id&&o.id===sn);
  const related=new Map<string,any>((cached?.rawReturns||[]).map((r:any)=>[r.return_sn,r]));
  let escrow:any,financeError:string|null=null,returnsComplete=cached?.returnsComplete===true;
  try{
   escrow=await this.read(shop,'get_escrow_detail',{order_sn:sn});
   const ids=new Set<string>([...related.keys(),...(escrow.return_order_sn_list||[])]);
   for(const id of ids)related.set(id,await this.read(shop,'get_return_detail',{return_sn:id}));
  }catch(e){financeError=fail(e);returnsComplete=false;}
  return {...mapLiveOrder(raw,shop,escrow,[...related.values()],returnsComplete),financeError,currentPackageSizes:await sizes};
 }
 private snapshot(c:Pick<Campaign,'id'|'date'|'spend'|'gmv'|'roas'|'previousRoas'>,now=Date.now()){
  const key=c.id,points=(this.state.points[key]||[]).filter(p=>p.at>now-48*3600000),baseline=points.filter(p=>p.date===c.date&&p.roas!==null&&p.at<=now-30*60000&&p.at>=now-36*60000).sort((a,b)=>b.at-a.at)[0];
  c.previousRoas=baseline?.roas??null;
  if(!points.length||now-points[points.length-1].at>=240000)points.push({at:now,date:c.date,spend:c.spend,gmv:c.gmv,roas:c.roas});this.state.points[key]=points;this.changedPoints.add(key);
 }
  private async productCampaignIds(shop: any): Promise<number[]> {
    const ids: number[] = [];
    for (let offset = 0; ; offset += 100) {
      const r = await this.read(shop, 'get_product_level_campaign_id_list', {
        ad_type: 'all',
        offset: String(offset),
        limit: '100',
      });
      if (!Array.isArray(r.campaign_list)) throw Error('平台未返回广告计划列表');
      const found = r.campaign_list.map((x: any) => x.campaign_id);
      if (r.has_next_page && !found.some((x: number) => !ids.includes(x)))
        throw Error('广告分页重复，读取未完成');
      ids.push(...found);
      if (!r.has_next_page) break;
      if (offset >= 99900) throw Error('广告计划过多，请联系管理员检查采集范围');
    }
    return [...new Set(ids)];
  }
 async ads(shop:any,from?:string,to?:string,lead=0,refresh=false,ongoingOnly=false){const today=localDate(Date.now(),shop.region),date=to||today,start=from||date,isCurrent=start===today&&date===today;const report=await this.cached(this.key(shop,ongoingOnly?'ads-ongoing':'ads',start,date),refresh?30000:((start<=today&&date>=today?300000:3600000)-lead),async()=>{
  const ids=await this.productCampaignIds(shop),issues:Issue[]=[],campaigns:Campaign[]=[];let complete=true;

  const returned=new Set<string>(),allStatuses:Record<string,string>={};
  for(let i=0;i<ids.length;i+=100){const batch=[...new Set(ids.slice(i,i+100))],query={campaign_id_list:batch.join(',')};const setting=await this.read(shop,'get_product_level_campaign_setting_info',{...query,info_type_list:'1,2,3,4'});if(!Array.isArray(setting.campaign_list))throw Error('平台未返回计划设置');for(const row of setting.campaign_list){returned.add(String(row.campaign_id));allStatuses[shop.shopId+':'+String(row.campaign_id)]=String(row.common_info?.campaign_status||'unknown');}
   const selected=ongoingOnly?setting.campaign_list.filter((row:any)=>row.common_info?.campaign_status==='ongoing'):setting.campaign_list;
   if(!selected.length)continue;
   const performanceQuery={campaign_id_list:selected.map((row:any)=>String(row.campaign_id)).join(',')};
   let daily:any,hourly:any;try{[daily,hourly]=await Promise.all([this.read(shop,'get_product_campaign_daily_performance',{...performanceQuery,start_date:platformDate(start),end_date:platformDate(date)}),isCurrent?this.read(shop,'get_product_campaign_hourly_performance',{...performanceQuery,performance_date:platformDate(date)}):undefined]);}catch(e){complete=false;issues.push({shop:shop.shopName,message:'广告表现：'+fail(e)});}
   for(const raw of selected){const c=performanceCampaign(raw,shop,date);const d=daily?.campaign_list?.find((x:any)=>x.campaign_id===raw.campaign_id),h=hourly?.campaign_list?.find((x:any)=>x.campaign_id===raw.campaign_id);Object.assign(c,campaignMetrics(d?.metrics_list,h?.metrics_list,date,shop.region));const metrics=(Array.isArray(d?.metrics_list)?d.metrics_list:[]).filter((m:any)=>{const p=String(m.date||'').split('-');const day=`${p[2]}-${p[1]}-${p[0]}`;return day>=start&&day<=date;});c.attributedOrders=attributedOrders(metrics,start,date);const series=metrics.map((m:any)=>({date:String(m.date).split('-').reverse().join('-'),spend:typeof m.expense==='number'?Math.round(m.expense*100):null,gmv:typeof m.broad_gmv==='number'?Math.round(m.broad_gmv*100):null}));if(!isCurrent){const sum=(k:'spend'|'gmv')=>series.length&&series.every((x:any)=>x[k]!==null)?series.reduce((n:number,x:any)=>n+x[k],0):null;c.spend=sum('spend');c.gmv=sum('gmv');c.roas=c.spend!==null&&c.spend>0&&c.gmv!==null?c.gmv/c.spend:null;c.previousHourSpend=null;c.hourSpend=null;c.previousRoas=null;}Object.assign(c,{daily:series,from:start,to:date,periodHistorical:!isCurrent});if(c.spend===null){complete=false;issues.push({shop:shop.shopName,message:'计划 '+c.platformId+' 暂无当天表现返回'});}if(isCurrent)this.snapshot(c);campaigns.push(c);}
  }
  const allSettingsReturned=returned.size===new Set(ids.map(String)).size;
  if(!allSettingsReturned){complete=false;issues.push({shop:shop.shopName,message:'部分广告计划设置未返回'});}
  this.saveCampaignStatuses(shop,allStatuses,allSettingsReturned);
  if(!isCurrent)return {campaigns:campaigns.map(c=>({...c,products:undefined})),issues,complete,at:new Date().toISOString()};
  const productIds=[...new Set(campaigns.flatMap(c=>c.productIds))];
  const metadata=await this.campaignProducts(shop,productIds);
  const products=new Map(metadata.products.map(item=>[item.id,item]));
  const rows=campaigns.map(c=>{
   const linkedProducts=c.productIds.map(id=>products.get(id)!).filter(Boolean);
   return {...c,name:campaignDisplayName(c,linkedProducts),products:linkedProducts};
  });
  issues.push(...metadata.issues);recordWorkbenchEvents(rows,'live');
  return {campaigns:rows,issues,complete,at:new Date().toISOString()};
 });
  return isCurrent?report:{...report,campaigns:this.listProducts(shop,report.campaigns)};
 }
 async campaignProducts(shop:any,ids:number[]){
  const products=new Map<number,{id:number;name:string;image:string|null;status?:string;sku?:string}>();
  const issues:Issue[]=[];
  for(let i=0;i<ids.length;i+=50)try{
   const r=await this.read({...shop,id:shop.commerceId||shop.id},'get_item_base_info',{item_id_list:ids.slice(i,i+50).join(',')});
   for(const item of r.item_list||[])products.set(item.item_id,{id:item.item_id,name:item.item_name,image:item.image?.image_url_list?.[0]||null,status:item.item_status,sku:item.item_sku});
  }catch(e){issues.push({shop:shop.shopName,message:'关联商品：'+fail(e)});}
  if(products.size)this.saveProductCatalog(shop,[...products.values()]);
  const cached=this.productLabelsMap(shop);
  return {products:ids.map(id=>products.get(id)||cached.get(id)||{id,name:'商品 '+id,image:null}),issues};
 }
 async adCosts(shop:any,from:string,to:string,lead=0){return this.cached(this.key(shop,'ad-costs',from,to),300000-lead,async()=>{
  const daily:any[]=[];
  for(let start=Date.parse(from);start<=Date.parse(to);start+=30*86400000){const end=Math.min(Date.parse(to),start+29*86400000),r=await this.read(shop,'get_all_cpc_ads_daily_performance',{start_date:platformDate(new Date(start).toISOString().slice(0,10)),end_date:platformDate(new Date(end).toISOString().slice(0,10))});if(!Array.isArray(r))throw Error('广告费用日报未返回');daily.push(...r);}
  const dates=new Set(daily.map(r=>r.date)),expected=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1,complete=dates.size===expected&&daily.length===expected&&daily.every(r=>{const day=String(r.date).split('-').reverse().join('-');return /^\d{4}-\d{2}-\d{2}$/.test(day)&&day>=from&&day<=to&&Number.isFinite(Date.parse(day))&&dateString(Date.parse(day))===day&&typeof r.expense==='number'&&Number.isFinite(r.expense);});
  return {adSpend:complete?daily.reduce((n,r)=>n+Math.round(r.expense*100),0):null,complete,daily:daily.map(r=>({date:String(r.date).split('-').reverse().join('-'),expense:typeof r.expense==='number'?Math.round(r.expense*100):null,adOrders:Number.isSafeInteger(r.broad_order)&&r.broad_order>=0?r.broad_order:null,adGmv:minor(r.broad_gmv)}))};
 });}
 // Only the interactive fee report opts in to showing a timestamped prior total.
 private costRefreshFailures=new Map<string,{at:number;message:string}>();
 private costRefreshes=new Set<string>();
 async adCostView(shop:any,from:string,to:string){
  const key=this.key(shop,'ad-costs',from,to);
  let entry=this.state.entries[key];
  const days=this.reportDays(shop,'ad-costs',from,to);
  let sharedDays=false;
  if(days&&newerDays(days,entry)){
    const at=Math.min(...[...days.values()].map(e=>e.at));
    const daily:Array<{date:string;expense:number}>=[];
    for(const source of new Set(days.values())){
     for(const row of source.value.daily)if(days.get(row.date)===source)daily.push(row);
    }
    if(daily.length===days.size&&new Set(daily.map(r=>r.date)).size===days.size&&daily.every(r=>Number.isSafeInteger(r.expense))){
     daily.sort((a,b)=>a.date.localeCompare(b.date));
     entry={at,value:{daily,complete:true,adSpend:daily.reduce((sum,r)=>sum+r.expense,0)}};
     sharedDays=true;
    }
  }
  const today=localDate(Date.now(),shop.region);
  const freshDays=sharedDays&&days&&[...days].every(([date,source])=>{
   const age=Date.now()-source.at;
   return age>=0&&age<(date<today?dayMs:300000);
  });
  const age=entry?Date.now()-entry.at:Infinity;
  if(entry?.value.complete&&freshDays&&age>=0){
   return {...entry.value,adReportAt:new Date(entry.at).toISOString(),adReportRefreshing:false,adReportError:null};
  }
  if(!entry?.value.complete||age<0||age>=30*60000){
   const result=await this.adCosts(shop,from,to);
   this.costRefreshFailures.delete(key);
   return {...result,adReportAt:new Date(this.state.entries[key].at).toISOString(),adReportRefreshing:false,adReportError:null};
  }
  const at=new Date(entry.at).toISOString();
  if(age<300000)return {...entry.value,adReportAt:at,adReportRefreshing:false,adReportError:null};
  const failure=this.costRefreshFailures.get(key);
  if(failure&&Date.now()-failure.at<30000)return {...entry.value,adReportAt:at,adReportRefreshing:false,adReportError:failure.message};
  if(!this.costRefreshes.has(key)){
   this.costRefreshes.add(key);
   void this.adCosts(shop,from,to).then(()=>this.costRefreshFailures.delete(key)).catch(error=>{
    this.costRefreshFailures.set(key,{at:Date.now(),message:fail(error)});
    for(const [k,f] of this.costRefreshFailures)if(Date.now()-f.at>30*60000)this.costRefreshFailures.delete(k);
   }).finally(()=>this.costRefreshes.delete(key));
  }
  return {...entry.value,adReportAt:at,adReportRefreshing:true,adReportError:null};
 }
  /** Item-attributed reports only. Never distribute a multi-item campaign total across its products. */
  async productAdDay(
    shop: any,
    date: string,
  ): Promise<{ id: number; report: Record<string, unknown> | null }[]> {
    const gms = await this.shopPerformance(shop, date, date);
    if (gms.available && !('itemsComplete' in gms && gms.itemsComplete))
      throw Error('全店推广商品明细尚未读全');
    const rows: { id: number; report: Record<string, unknown> | null }[] = (gms.items || []).map(
      (i: any) => ({ id: i.item_id, report: i.report || null }),
    );
    const index = await this.cached(this.key(shop, 'product-ad-attribution'), 300000, async () => {
      const ids = await this.productCampaignIds(shop);
      const index: { platformId: number; productIds: number[] }[] = [];
      for (let i = 0; i < ids.length; i += 100) {
        const batch = ids.slice(i, i + 100);
        const result = await this.read(shop, 'get_product_level_campaign_setting_info', {
          campaign_id_list: batch.join(','),
          info_type_list: '1',
        });
        if (
          !Array.isArray(result.campaign_list) ||
          !batch.every((id) => result.campaign_list.some((c: any) => c.campaign_id === id))
        )
          throw Error('商品广告计划设置未读全');
        for (const c of result.campaign_list)
          index.push({ platformId: c.campaign_id, productIds: c.common_info?.item_id_list || [] });
      }
      return index;
    });
    const ordinary = index.filter((c) => String(c.platformId) !== String(gms.campaignId));
    for (let i = 0; i < ordinary.length; i += 100) {
      const campaigns = ordinary.slice(i, i + 100);
      const result = await this.read(shop, 'get_product_campaign_daily_performance', {
        campaign_id_list: campaigns.map((c) => c.platformId).join(','),
        start_date: platformDate(date),
        end_date: platformDate(date),
      });
      if (!Array.isArray(result.campaign_list)) throw Error('平台未返回商品广告日报');
      for (const campaign of campaigns) {
        const series = result.campaign_list.find(
          (c: any) => String(c.campaign_id) === String(campaign.platformId),
        );
        if (!Array.isArray(series?.metrics_list)) {
          if (!campaign.productIds.length) throw Error('普通广告计划日报未读全');
          for (const id of campaign.productIds) rows.push({ id, report: null });
          continue;
        }
        for (const r of series.metrics_list.filter((v: any) => v.date === platformDate(date))) {
          if (campaign.productIds.length === 1) rows.push({ id: campaign.productIds[0], report: r });
          else if (r.expense || r.impression || r.clicks || r.broad_order || r.broad_gmv) {
            if (!campaign.productIds.length) throw Error('广告计划未返回对应商品');
            for (const id of campaign.productIds) rows.push({ id, report: null });
          }
        }
      }
    }
    return rows;
  }
 async shopPerformance(shop:any,from:string,to:string,summary=false,lead=0,refresh=false){return this.cached(this.key(shop,summary?'shop-gmv-summary':'shop-gmv-v2',from,to),refresh?30000:300000-lead,async()=>{
  const q={start_date:platformDate(from),end_date:platformDate(to)};
  const base={shop:shop.shopName||shop.shopId,currency:marketCurrency[shop.region],from,to,at:new Date().toISOString()};
  let orderTotal:number|null=null;let campaignId:string,spend:number|null,gmv:number|null,roas:number|null;
  const entry=!summary?this.state.entries[this.key(shop,'shop-gmv-summary',from,to)]:undefined;
  const prior=entry&&Date.now()-entry.at<(refresh?30000:300000)&&entry.value?.available&&entry.value.complete?entry.value:null;
  if(prior){
   ({campaignId,spend,gmv,roas}=prior);orderTotal=prior.attributedOrders??null;base.at=prior.at;
  }else{
   let result:any;
   try{result=await this.read(shop,'get_gms_campaign_performance',q);}
   catch(e){
    if((e as any)?.diagnostic?.upstreamCode!=='ads_error_product_gms_campaign_not_found')throw e;
    return {...base,campaignId:null,available:false,items:[],complete:true,issues:[],reason:'所选期间平台未找到此类推广计划'};
   }
   if(!result?.campaign_id||!result.report||typeof result.report!=='object')throw Error('平台未返回全店 GMV Max 计划编号或期间报表');
   orderTotal=Number.isSafeInteger(result.report.broad_order)&&result.report.broad_order>=0?result.report.broad_order:null;campaignId=String(result.campaign_id);spend=minor(result.report.expense);gmv=minor(result.report.broad_gmv);
   roas=typeof result.report.broad_roi==='number'&&Number.isFinite(result.report.broad_roi)?result.report.broad_roi:null;
  }
  const idList={campaign_id_list:campaignId};
  const items:any[]=[],issues:string[]=[],seen=new Set<number>();
  let itemsComplete=false;
  if(!summary)try{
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
  const gmsDisplayName=(raw:unknown,fallback:string)=>typeof raw==='string'&&/gmv|gms|全店/i.test(raw)?raw.trim():fallback;
  let name='全店 GMV Max',hoursIssue:string|null=null,hourly=campaignMetrics([],[],to,shop.region);
  if(!summary||isCurrent)try{
   const row=await metrics('get_product_campaign_hourly_performance',{performance_date:platformDate(to)});
   hourly=campaignMetrics([],row.metrics_list,to,shop.region);name=gmsDisplayName(row.ad_name,name);
   if(!hourly.hours.length)throw Error('平台未返回所选日期的分时数据');
  }catch(e){hoursIssue='分时表现未读全：'+fail(e);issues.push(hoursIssue);}
  const daily:NonNullable<Campaign['daily']>=[];
  if(!isCurrent&&!summary){
   try{
    const row=await metrics('get_product_campaign_daily_performance',q);
    name=gmsDisplayName(row.ad_name,name);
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
  const point={id:shop.shopId+':'+campaignId,date:to,spend,gmv,roas,previousRoas:null as number|null};
  if(point.spend===null||point.gmv===null||(point.spend>0&&point.roas===null))issues.push('期间表现的部分金额或回报未返回');
  if(isCurrent)this.snapshot(point);
  return {...base,...point,attributedOrders:orderTotal,campaignId,name,available:true,complete:issues.length===0,issues,items,itemsComplete,itemsDeferred:summary,daily,hours:hourly.hours,hoursIssue,
   periodHistorical:!isCurrent,hourSpend:isCurrent?hourly.hourSpend:null,previousHourSpend:isCurrent?hourly.previousHourSpend:null};
 });}
 private saveProductCatalog(shop:any,items:ReadonlyArray<{id:number;name:string;image:string|null;status?:string;sku?:string}>){
  const key=this.key(shop,'item-catalog');
  const existing=(this.state.entries[key]?.value&&typeof this.state.entries[key].value==='object'?{...this.state.entries[key].value}:{}) as Record<string,{id:number;name:string;image:string|null;sku?:string}>;
  let updated=false;
  for(const item of items){
   if(!Number.isSafeInteger(item.id))continue;
   const usefulName=item.name&&item.name.trim()&&item.name.trim()!=='商品 '+item.id;
   if(!usefulName&&!item.image)continue;
   const prev=existing[String(item.id)];
   const next={id:item.id,name:usefulName?item.name.trim():(prev?.name||'商品 '+item.id),image:item.image??prev?.image??null,...(item.sku?{sku:item.sku}:prev?.sku?{sku:prev.sku}:{})};
   if(!prev||prev.name!==next.name||prev.image!==next.image||prev.sku!==next.sku){existing[String(item.id)]=next;updated=true;}
  }
  if(!updated)return;
  const entries=Object.entries(existing);
  const trimmed=entries.length>2000?Object.fromEntries(entries.slice(-2000)):existing;
  this.state.entries[key]={at:Date.now(),value:trimmed};
  this.changedEntries.add(key);
  this.persist();
 }
 private saveCampaignStatuses(shop:any,statuses:Record<string,string>,complete:boolean){
  const key=this.key(shop,'campaign-status');
  const prev=this.state.entries[key]?.value as {complete?:boolean;statuses?:Record<string,string>}|undefined;
  const merged=complete?statuses:{...(prev?.statuses||{}),...statuses};
  this.state.entries[key]={at:Date.now(),value:{complete,statuses:merged}};
  this.changedEntries.add(key);
 }
 private latestShopEntry(shop:any,kinds:string[]){
  const prefixes=kinds.map(kind=>this.key(shop,kind).slice(0,-1)+',');
  let best:Entry|undefined;
  for(const [k,entry] of Object.entries(this.state.entries)){
   if(!prefixes.some(prefix=>k.startsWith(prefix)))continue;
   if(!best||entry.at>best.at)best=entry;
  }
  return best;
 }
 private productLabelsMap(shop:any){
  const labels=new Map<number,NonNullable<Campaign['products']>[number]>();
  const adsPrefixes=[this.key(shop,'ads').slice(0,-1)+',',this.key(shop,'ads-ongoing').slice(0,-1)+','];
  const adsEntries=Object.entries(this.state.entries)
   .filter(([k])=>adsPrefixes.some(prefix=>k.startsWith(prefix)))
   .sort((a,b)=>a[1].at-b[1].at);
  for(const [,entry] of adsEntries){
   for(const plan of entry.value?.campaigns||[]){
    for(const product of plan.products||[]){
     if(!product||!Number.isSafeInteger(product.id))continue;
     const prev=labels.get(product.id);
     const hasRealName=product.name&&product.name!=='商品 '+product.id;
     if(hasRealName||product.image||!prev)labels.set(product.id,{id:product.id,name:hasRealName?product.name:(prev?.name||product.name),image:product.image??prev?.image??null});
    }
   }
  }
  const catalog=this.state.entries[this.key(shop,'item-catalog')]?.value as Record<string,NonNullable<Campaign['products']>[number]>|undefined;
  if(catalog&&typeof catalog==='object'){
   for(const product of Object.values(catalog)){
    if(!product||!Number.isSafeInteger(product.id))continue;
    const prev=labels.get(product.id);
    const hasRealName=product.name&&product.name!=='商品 '+product.id;
    labels.set(product.id,{id:product.id,name:hasRealName?product.name:(prev?.name||product.name),image:product.image??prev?.image??null});
   }
  }
  return labels;
 }
 campaignStatus(shop:any,campaignId:string):{status:string|null;knownComplete:boolean;gmsActive:boolean;gmsChecked:boolean}{
  const today=localDate(Date.now(),shop.region);
  const snap=this.state.entries[this.key(shop,'campaign-status')]?.value as {complete?:boolean;statuses?:Record<string,string>}|undefined;
  let status:string|null=snap?.statuses?.[campaignId]??null;
  let knownComplete=snap?.complete===true;
  if(status===null&&!snap){
   const todayAds=this.state.entries[this.key(shop,'ads',today,today)]?.value;
   const latestAds=todayAds||this.latestShopEntry(shop,['ads'])?.value;
   const found=latestAds?.campaigns?.find((c:Campaign)=>c.id===campaignId);
   if(found?.status)status=found.status;
   if(latestAds?.complete===true)knownComplete=true;
  }
  const gmsEntry=this.state.entries[this.key(shop,'shop-gmv-summary',today,today)]
   ||this.state.entries[this.key(shop,'shop-gmv-v2',today,today)]
   ||this.latestShopEntry(shop,['shop-gmv-summary','shop-gmv-v2']);
  const gms=gmsEntry?.value;
  const gmsChecked=!!gms&&typeof gms.available==='boolean';
  const gmsActive=!!gms?.available&&(gms.id===campaignId||(!!gms.campaignId&&shop.shopId+':'+String(gms.campaignId)===campaignId));
  return {status,knownComplete,gmsActive,gmsChecked};
 }
 // Reuse catalogue labels for the selected product IDs without loading a detail report per row.
 listProducts(shop:any,campaigns:Campaign[]){
  const labels=this.productLabelsMap(shop);
  return campaigns.map(plan=>{
   const productLabels=plan.productIds.map(id=>labels.get(id)||{id,name:'商品 '+id,image:null});
   return {...plan,name:campaignDisplayName(plan,productLabels),productLabels};
  });
 }
 // Rule and alert lists need plan identities only. Never use these records to apply a platform edit.
 campaignDirectory(shop:any){
  const today=localDate(Date.now(),shop.region);
  const adsEntry=this.state.entries[this.key(shop,'ads',today,today)]
   ||this.state.entries[this.key(shop,'ads-ongoing',today,today)]
   ||this.latestShopEntry(shop,['ads','ads-ongoing']);
  const ads:Campaign[]=adsEntry?.value?.campaigns||[];
  const labels=this.productLabelsMap(shop);
  const gms=(this.state.entries[this.key(shop,'shop-gmv-summary',today,today)]
   ||this.state.entries[this.key(shop,'shop-gmv-v2',today,today)]
   ||this.latestShopEntry(shop,['shop-gmv-summary','shop-gmv-v2']))?.value;
  const gmsDisplayName=(raw:unknown,fallback='全店 GMV Max')=>typeof raw==='string'&&/gmv|gms|全店/i.test(raw)?raw.trim():fallback;
  const rows=ads.map((c:Campaign)=>{
   const ids=Array.isArray(c.productIds)?c.productIds:[];
   const linked=ids.map(id=>c.products?.find(p=>p?.id===id&&p.image)||labels.get(id)||c.products?.find(p=>p?.id===id)||{id,name:'商品 '+id,image:null});
   return {
    id:c.id,platformId:c.platformId,connectionId:shop.id,name:campaignDisplayName(c,linked),shop:c.shop,market:shop.region,currency:c.currency,
    status:c.status,type:c.type,budget:c.budget??null,targetRoas:c.targetRoas??null,spend:c.spend??null,gmv:c.gmv??null,roas:c.roas??null,
    productIds:ids,products:linked,productImage:linked.find(p=>p?.image)?.image??null,
   };
  });
  if(gms?.available&&gms.campaignId&&!rows.some((c:{id:string})=>c.id===gms.id)){
   const statusInfo=this.campaignStatus(shop,gms.id);
   const gmsProducts=(gms.items||[]).map((i:{item_id:number;name?:string;image?:string})=>{
    const cached=labels.get(i.item_id);
    return {id:i.item_id,name:cached?.name||i.name||'商品 '+i.item_id,image:i.image||cached?.image||null};
   });
   const standalone=statusInfo.status===null&&!!adsEntry;
   rows.push({
    id:gms.id,platformId:gms.campaignId,connectionId:shop.id,name:gmsDisplayName(gms.name),shop:gms.shop,market:shop.region,currency:gms.currency,
    status:statusInfo.status||'unknown',...(standalone?{gmsStandalone:true}:{}),type:'gms',budget:null,targetRoas:null,spend:gms.spend??null,gmv:gms.gmv??null,roas:gms.roas??null,
    productIds:(gms.items||[]).map((i:{item_id:number})=>i.item_id),products:gmsProducts,productImage:gmsProducts.find((p:{image:string|null})=>p.image)?.image??null,
   });
  }
  return rows;
 }
 campaignWeekSummary(shop:any){
  const to=localDate(Date.now(),shop.region);
  const from=new Date(Date.parse(to)-6*86400000).toISOString().slice(0,10);
  const out=new Map<string,{from:string;to:string;spend:number|null;gmv:number|null;roas:number|null;orders:number|null}>();
  const adsEntry=this.state.entries[this.key(shop,'ads',from,to)]||this.state.entries[this.key(shop,'ads-ongoing',from,to)];
  for(const c of (adsEntry?.value?.campaigns||[]) as Campaign[]){
   out.set(c.id,{from,to,spend:c.spend??null,gmv:c.gmv??null,roas:c.roas??null,orders:c.attributedOrders??null});
  }
  const gms=(this.state.entries[this.key(shop,'shop-gmv-summary',from,to)]||this.state.entries[this.key(shop,'shop-gmv-v2',from,to)])?.value;
  if(gms?.available&&gms.campaignId){
   const id=gms.id||`${shop.shopId}:${gms.campaignId}`;
   out.set(id,{from,to,spend:gms.spend??null,gmv:gms.gmv??null,roas:gms.roas??null,orders:gms.attributedOrders??null});
  }
  return out;
 }
 invalidateAds(shop:any){const day=localDate(Date.now(),shop.region),key=this.key(shop,'ads',day,day);delete this.state.entries[key];this.changedEntries.add(key);const activeKey=this.key(shop,'ads-ongoing',day,day);delete this.state.entries[activeKey];this.changedEntries.add(activeKey);this.persist();}
 status(){return this.state.lastJob||null;}
 jobs(){return (this.state.jobs||(this.state.lastJob?[this.state.lastJob]:[])).slice(-100).reverse();}
 // Refresh the default report before the interactive cache expires. An open page
 // can keep reading the previous fresh entry during this background request.
 private preparingDefault=false;
 @Timeout(5000)
 async prepareAfterStartup(){await this.prepareDefaultReports();}
 @Interval(240000)
 async prepareDefaultReports(){
  if(this.preparingDefault||(!process.env.COCKPIT_ADS_APP_ID&&!process.env.COCKPIT_ORDER_APP_ID))return;
  this.preparingDefault=true;
  try{
   const shops=await this.shops.list();
   const commerce=shops.filter(s=>s.appId===process.env.COCKPIT_ORDER_APP_ID&&s.environment==='live'&&s.status==='CONNECTED'&&s.region);
   // One complete order snapshot serves both seven-day periods, including month boundaries.
   const prepareSales=async()=>{
    for(const shop of commerce){
     const to=localDate(Date.now(),shop.region!);
     const from=new Date(Date.parse(to)-13*86400000).toISOString().slice(0,10);
     try{await this.refreshSales(shop,from,to,90000);}catch(error){console.warn('驾驶舱预备销售对比失败',shop.shopId,fail(error));}
    }
   };
   const prepareAds=async()=>{
    const ads=shops.filter(s=>s.appId===process.env.COCKPIT_ADS_APP_ID&&s.environment==='live'&&s.status==='CONNECTED'&&s.region);
    for(const shop of ads){
     const to=localDate(Date.now(),shop.region!);
     const from=new Date(Date.parse(to)-6*86400000).toISOString().slice(0,10);
     const tasks=[
      ()=>this.adCosts(shop,to.slice(0,8)+'01',to,90000),
      ()=>this.ads(shop,from,to,90000),
      ()=>this.shopPerformance(shop,from,to,true,90000),
     ];
     for(const task of tasks){
      try{await task();}catch(error){console.warn('驾驶舱预备近7天报表失败',shop.shopId,fail(error));}
     }
    }
   };
   await Promise.all([prepareSales(),prepareAds()]);
  }finally{this.preparingDefault=false;}
 }
 // Prepare closed months off the user request path. Closed orders can still
 // receive a refund, so the interactive reader also revalidates stale snapshots.
 private preparingHistory=false;
 @Timeout(45000)
 async prepareHistoryAfterStartup(){await this.prepareSalesHistory();}
 @Interval(3600000)
 async prepareSalesHistory(){
  if(this.preparingHistory||(!process.env.COCKPIT_ORDER_APP_ID&&!process.env.COCKPIT_ADS_APP_ID))return;
  this.preparingHistory=true;
  try{
   for(const shop of await this.shops.list()){
    if(shop.environment!=='live'||shop.status!=='CONNECTED'||!shop.region)continue;
    const kinds:Array<'sales'|'ad-costs'>=[];
    if(shop.appId===process.env.COCKPIT_ADS_APP_ID)kinds.push('ad-costs');
    if(shop.appId===process.env.COCKPIT_ORDER_APP_ID)kinds.push('sales');
    let end=Date.parse(localDate(Date.now(),shop.region).slice(0,8)+'01')-dayMs;
    for(let i=0;i<2;i++){
     const to=dateString(end),from=to.slice(0,8)+'01';
     for(const kind of kinds){
      const days=this.reportDays(shop,kind,from,to);
      if(days&&[...days.values()].every(e=>Date.now()-e.at<dayMs))continue;
      try{
       if(kind==='sales')await this.refreshSales(shop,from,to);
       else await this.adCosts(shop,from,to);
      }catch(error){console.warn('驾驶舱预备历史报表失败',shop.shopId,kind,fail(error));}
     }
     end=Date.parse(from)-dayMs;
    }
   }
  }finally{this.preparingHistory=false;}
 }
 @Interval(60000)
 async tick(){if(this.jobRunning||process.env.NODE_ENV==='test')return;this.jobRunning=true;const issues:Issue[]=[];try{const shops=await this.shops.list();const commerce=shops.filter(s=>s.appId===process.env.COCKPIT_ORDER_APP_ID),ads=shops.filter(s=>s.appId===process.env.COCKPIT_ADS_APP_ID);for(const shop of ads){
  const erp=commerce.find(x=>x.shopId===shop.shopId),connected={...shop,commerceId:erp?.id},day=localDate(Date.now(),shop.region||'PH');
  let adsOk=false;
  try{const r=await this.ads(connected);adsOk=true;issues.push(...r.issues);}catch(e){issues.push({shop:shop.shopName||shop.shopId,message:fail(e)});}
  try{
   const r=await this.shopPerformance(connected,day,day,true);
   for(const message of r.issues)issues.push({shop:shop.shopName||shop.shopId,message:'全店 GMV Max：'+message});
   if(adsOk&&r.available&&r.campaignId){
    const id=r.id||`${shop.shopId}:${r.campaignId}`;
    const knownStatus=this.campaignStatus(shop,id).status;
    if(knownStatus===null){
     recordWorkbenchEvents([{id,platformId:r.campaignId,connectionId:shop.id,name:r.name,shop:r.shop,market:shop.region||'PH',currency:r.currency,status:'unknown',gmsStandalone:true,type:'gms',budget:null,productIds:[],spend:r.spend,gmv:r.gmv,roas:r.roas,previousHourSpend:r.previousHourSpend,hourSpend:r.hourSpend,previousRoas:r.previousRoas,historical:false,date:day}],'live');
    }
   }
  }catch(e){issues.push({shop:shop.shopName||shop.shopId,message:'全店 GMV Max：'+fail(e)});}
 }if(Date.now()-this.lastOrderTick>=600000){for(const shop of commerce)try{const today=localDate(Date.now(),shop.region||'PH'),r=await this.salesView(shop,today.slice(0,8)+'01',today);issues.push(...r.issues);}catch(e){issues.push({shop:shop.shopName||shop.shopId,message:fail(e)});}this.lastOrderTick=Date.now();}this.state.lastJob={at:new Date().toISOString(),issues};this.state.jobs=[...(this.state.jobs||[]),this.state.lastJob].slice(-200);this.persist(true);}finally{this.jobRunning=false;}}
}
