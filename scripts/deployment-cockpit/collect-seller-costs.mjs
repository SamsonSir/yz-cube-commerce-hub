import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {connectSellerBrowser} from './seller-browser.mjs';
const day=v=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw Error('日期无效');return v;};
export async function collectMeta({port,shopId,from,to,withWallet=false}){
 day(from);day(to);if(from>to||Date.parse(to)-Date.parse(from)>93*86400000)throw Error('查询不超过93天');
 const browser=await connectSellerBrowser(port);try{
  const identity=await browser.read('/api/selleraccount/shop_info/');
  if(identity.code!==0||String(identity.data?.shop_id)!==shopId||identity.data?.shop_region!=='PH')throw Error('当前紫鸟店铺与待同步店铺不一致');
  const start=Date.parse(from)/1000-8*3600,end=Date.parse(to)/1000-8*3600+86399;
  const query=new URLSearchParams({channel_type:'102',start_time:String(start),end_time:String(end),data_group_by_type:'2'});
  const report=await browser.read('/api/selleradmin/v1/report/account/list?'+query);
  if(report.code!==0||!report.data||!Array.isArray(report.data.adv_list))throw Error('Meta报表未成功返回，不同步费用');
  let wallet,walletError,catalog,catalogError;
  // A current balance only describes the observation day in the shop's time zone.
  const currentDay=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
  const balance=async()=>{
   if(!withWallet||to!==currentDay())return;
   try{
    const r=await browser.read('/api/pas/v1/wallet/get/');
    const c=r?.data?.ads_credit;
    if(r?.code===0&&c)return {at:Date.now(),free:c.free,paid:c.top_up,total:c.total,frozen:c.frozen,overdue:c.overdue};
   }catch{/* The other fee sources remain independently usable. */}
  };
  const before=await balance();
  if(withWallet){try{
   const rows=[];let total;
   for(let offset=0;offset<10000;offset+=100){const response=await browser.read('/api/pas/v1/transaction_history/get/',{start_time:start,end_time:end,transaction_type_list:[],limit:100,offset,new_transaction_log_flag:true});
    if(response.code!==0||!Array.isArray(response.data?.translog_list)||!Number.isInteger(response.data.total))throw Error('广告流水读取未成功');
    if(total!==undefined&&total!==response.data.total)throw Error('广告流水在分页期间发生变化，请重新采集');total=response.data.total;
    rows.push(...response.data.translog_list);if(rows.length===total)break;if(!response.data.translog_list.length||rows.length>total)throw Error('广告流水分页不完整');
   }
   if(rows.length!==total||new Set(rows.map(r=>r.transaction_id)).size!==total)throw Error('广告流水有缺页或重复');wallet={total,rows};
  }catch(error){walletError=error.message;}}
  if(withWallet){try{
   const entries=[];let total;
   for(let offset=0;offset<10000;offset+=100){
    const response=await browser.read('/api/pas/v1/wallet/list_free_ads_credit/',{limit:100,offset});
    const list=response.data?.entry_list??(response.data?.total===0?[]:undefined);
    if(response.code!==0||!Number.isInteger(response.data?.total)||!Array.isArray(list))throw Error('赠金额度批次读取未成功');
    if(total!==undefined&&total!==response.data.total)throw Error('赠金额度批次分页期间变化');total=response.data.total;
    entries.push(...list);if(entries.length===total)break;if(!list.length||entries.length>total)throw Error('赠金额度批次缺页');
   }
   if(entries.length!==total)throw Error('赠金额度批次不完整');catalog={total,entries};
  }catch(error){catalogError=error.message;}}
  const after=before?await balance():undefined;
  const snapshots=before&&after?{shopId,currency:'PHP',before,after}:undefined;
  return {snapshots,wallet,walletError,catalog,catalogError,shopId,currency:'PHP',from,to,collectedAt:new Date().toISOString(),identity:{code:0,data:{shop_id:identity.data.shop_id,shop_region:identity.data.shop_region,name:identity.data.name}},report};
 }finally{browser.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const args=process.argv.slice(2),get=name=>args[args.indexOf(name)+1];for(const name of ['--port','--shop','--from','--to'])if(!args.includes(name))throw Error('缺少参数 '+name);
  const bundle=await collectMeta({port:Number(get('--port')),shopId:get('--shop'),from:get('--from'),to:get('--to')});
  const directory=resolve('.local/cockpit-deployment/seller-costs',bundle.shopId);await mkdir(directory,{recursive:true,mode:0o700});
  const file=resolve(directory,`${bundle.from}-${bundle.to}-${Date.now()}.json`);await writeFile(file,JSON.stringify(bundle),{mode:0o600});
  console.log(JSON.stringify({file,shop:bundle.identity.data.name,from:bundle.from,to:bundle.to,expense:bundle.report.data.expense_local,days:bundle.report.data.adv_list.length}));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
