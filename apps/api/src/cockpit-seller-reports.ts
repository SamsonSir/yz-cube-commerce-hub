import {daysInRange} from './cockpit-cost-ingestion';
export type SellerReader=(path:string,body?:Record<string,unknown>)=>Promise<any>;
/** Same verified report format, independent of any browser vendor or deployment machine. */
export async function collectSellerCosts(read:SellerReader,shopId:string,from:string,to:string){
 daysInRange(from,to);
 const identity=await read('/api/selleraccount/shop_info/');
 if(identity?.code!==0||String(identity.data?.shop_id)!==shopId||identity.data?.shop_region!=='PH')throw Error('请登录对应店铺的菲律宾卖家后台，店铺身份未核对通过');
 const start=Date.parse(from)/1000-28800,end=Date.parse(to)/1000-28800+86399;
 const report=await read('/api/selleradmin/v1/report/account/list?'+new URLSearchParams({channel_type:'102',start_time:String(start),end_time:String(end),data_group_by_type:'2'}));
 if(report?.code!==0||!Array.isArray(report.data?.adv_list))throw Error('Meta费用报表未成功返回，保留已有数据');
 let priorLedger:any,wallet:any,catalog:any,walletError:string|undefined,catalogError:string|undefined;
  // A current balance only describes the observation day in the shop's time zone.
  const currentDay=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
  const balance=async()=>{
   if(to!==currentDay())return;
   try{
    const r=await read('/api/pas/v1/wallet/get/');
    const c=r?.data?.ads_credit;
    if(r?.code===0&&c)return {at:Date.now(),free:c.free,paid:c.top_up,total:c.total,frozen:c.frozen,overdue:c.overdue};
   }catch{/* The other fee sources remain independently usable. */}
  };
  const before=await balance();
 try{wallet=await allPages(read,'/api/pas/v1/transaction_history/get/','translog_list',{start_time:start,end_time:end,transaction_type_list:[],new_transaction_log_flag:true});}catch(e){walletError=e instanceof Error?e.message:'广告流水读取失败';}
 try{const raw=await allPages(read,'/api/pas/v1/wallet/list_free_ads_credit/','entry_list',{});catalog={total:raw.total,entries:raw.rows};}catch(e){catalogError=e instanceof Error?e.message:'额度批次读取失败';}
 if(wallet&&from.slice(-2)!=='01'){
  const month=from.slice(0,8)+'01';
  try{priorLedger=await allPages(read,'/api/pas/v1/transaction_history/get/','translog_list',{start_time:Date.parse(month)/1000-28800,end_time:start-1,transaction_type_list:[],new_transaction_log_flag:true});}catch{/* Direct evidence for the requested period remains usable. */}
 }
 const after=before?await balance():undefined;
  const snapshots=before&&after?{shopId,currency:'PHP',before,after}:undefined;
  return {priorLedger,snapshots,shopId,currency:'PHP',from,to,collectedAt:new Date().toISOString(),identity,report,wallet,catalog,walletError,catalogError};
}
async function allPages(read:SellerReader,path:string,key:string,query:Record<string,unknown>){
 let total:number|undefined;const rows:any[]=[];
 for(let offset=0;offset<10000;offset+=100){
  const r=await read(path,{...query,limit:100,offset});const list=r?.data?.[key]??(r?.data?.total===0?[]:null);
  if(r?.code!==0||!Number.isInteger(r.data?.total)||r.data.total<0||!Array.isArray(list))throw Error('费用明细读取失败');
  if(total!==undefined&&total!==r.data.total)throw Error('分页期间数据变化，请重新同步');total=r.data.total;rows.push(...list);
  if(rows.length===total){if(key==='translog_list'&&new Set(rows.map(r=>r.transaction_id)).size!==total)throw Error('交易明细重复');return {total,rows};}
  if(!list.length||rows.length>total!)throw Error('费用明细分页不完整');
 }
 throw Error('费用明细超过安全分页范围，请缩短期间');
}
