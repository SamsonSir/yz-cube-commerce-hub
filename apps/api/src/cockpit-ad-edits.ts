import {BadRequestException,ConflictException,Injectable} from '@nestjs/common';
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Shops} from './shops';
import {PlatformWriteError} from './shopee-client';
type Edit={id:string;connectionId:string;campaignId:string;field:'budget'|'targetRoas';value:number;before:number|null;status:'PENDING'|'CONFIRMED'|'REJECTED'|'UNKNOWN';at:string;by:string;message?:string};
const path=()=>resolve(dirname(process.env.COCKPIT_STATE_FILE||resolve(__dirname,'../../../.local/cockpit/workbench.json')),'ad-edits.json');
@Injectable()
export class CockpitAdEdits{
 private rows:Edit[]=existsSync(path())?JSON.parse(readFileSync(path(),'utf8')):[];
 constructor(private shops:Shops){}
 private persist(){const file=path();mkdirSync(dirname(file),{recursive:true,mode:0o700});const temp=file+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(this.rows),{mode:0o600});renameSync(temp,file);}
 private async setting(connectionId:string,actor:string,campaignId:string){const r:any=await this.shops.read(connectionId,actor,'/api/v2/ads/get_product_level_campaign_setting_info',{campaign_id_list:campaignId,info_type_list:'1,3'});const c=r.campaign_list?.find((x:any)=>String(x.campaign_id)===campaignId);if(!c)throw new BadRequestException('广告计划不存在或已无访问权限');return c;}
 list(shops:string[]){return this.rows.filter(x=>shops.includes(x.connectionId)).map(x=>({...x})).slice(-100);}
 async apply(connectionId:string,campaignId:string,actor:string,input:any){
  if(!/^[0-9a-f-]{36}$/i.test(input.requestId)||!['budget','targetRoas'].includes(input.field)||!Number.isFinite(input.value)||input.value<0||input.value>1e8||Math.abs(input.value*100-Math.round(input.value*100))>1e-6||!Number.isFinite(input.expected))throw new BadRequestException('请核对修改类型、金额和提交编号');
  if(!/^\d{1,15}$/.test(campaignId))throw new BadRequestException('广告计划编号无效');
  const existing=this.rows.find(x=>x.id===input.requestId);if(existing){if(existing.connectionId!==connectionId||existing.campaignId!==campaignId||existing.field!==input.field||existing.value!==input.value)throw new ConflictException('提交编号已用于其他操作');return existing;}
  if(this.rows.some(x=>x.connectionId===connectionId&&x.campaignId===campaignId&&['PENDING','UNKNOWN'].includes(x.status)))throw new ConflictException('此计划有待核对的提交，请先核对结果');
  const current=await this.setting(connectionId,actor,campaignId);if(current.common_info?.ad_type!=='manual')throw new BadRequestException('此类型广告请在虾皮后台修改');
  if(input.field==='targetRoas'&&(!current.auto_bidding_info||current.common_info?.bidding_method!=='auto'))throw new BadRequestException('此计划没有自动出价目标，不支持修改目标回报');
  const claimed=this.rows.find(x=>x.id===input.requestId);if(claimed){if(claimed.connectionId!==connectionId||claimed.campaignId!==campaignId||claimed.field!==input.field||claimed.value!==input.value)throw new ConflictException('提交编号已用于其他操作');return claimed;}
  if(this.rows.some(x=>x.connectionId===connectionId&&x.campaignId===campaignId&&['PENDING','UNKNOWN'].includes(x.status)))throw new ConflictException('此计划有待核对的提交');
  const before=input.field==='budget'?current.common_info.campaign_budget:current.auto_bidding_info.roas_target;
  if(typeof before!=='number'||Math.abs(before-input.expected)>0.00001)throw new ConflictException('平台设置已变化，请刷新计划后重新填写');
  if(Math.abs(before-input.value)<0.00001)return {status:'CONFIRMED',unchanged:true,message:'平台当前值与填写值相同，无需提交'};
  // Claim before the first write; unknown outcomes cannot be silently retried.
  const row:Edit={id:input.requestId,connectionId,campaignId,field:input.field,value:input.value,before,status:'PENDING',at:new Date().toISOString(),by:actor};this.rows.push(row);this.persist();
  try{await this.shops.write(connectionId,actor,'/api/v2/ads/edit_manual_product_ads',{reference_id:row.id,campaign_id:Number(campaignId),edit_action:input.field==='budget'?'change_budget':'change_roas_target',...(input.field==='budget'?{budget:input.value}:{roas_target:input.value})});}
  catch(e){if(e instanceof PlatformWriteError&&!e.uncertain){row.status='REJECTED';row.message='平台拒绝修改，请核对广告类型、预算范围和应用权限';this.persist();return row;}row.status='UNKNOWN';}
  try{const after=await this.setting(connectionId,actor,campaignId),value=input.field==='budget'?after.common_info?.campaign_budget:after.auto_bidding_info?.roas_target;row.status=typeof value==='number'&&Math.abs(value-input.value)<0.00001?'CONFIRMED':'UNKNOWN';}
  catch{row.status='UNKNOWN';}
  row.message=row.status==='CONFIRMED'?'平台设置已重新读取，修改已确认':'提交结果尚未确认，请核对平台结果，暂不重复提交';this.persist();return row;
 }
 async reconcile(connectionId:string,actor:string,id:string){const row=this.rows.find(x=>x.id===id&&x.connectionId===connectionId);if(!row)throw new BadRequestException('未找到该店铺的提交记录');if(!['PENDING','UNKNOWN'].includes(row.status))return row;const after=await this.setting(connectionId,actor,row.campaignId),value=row.field==='budget'?after.common_info?.campaign_budget:after.auto_bidding_info?.roas_target;if(typeof value==='number'&&Math.abs(value-row.value)<0.00001){row.status='CONFIRMED';row.message='已重新读取平台设置并确认';this.persist();}return row;}
}
