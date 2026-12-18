import {BadRequestException} from '@nestjs/common';
const definitions:Record<string,{path:string;fields:string[]}>={
 get_order_list:{path:'order/get_order_list',fields:['time_range_field','time_from','time_to','page_size','cursor']},
 get_tracking_info:{path:'logistics/get_tracking_info',fields:['order_sn']},
 get_order_detail:{path:'order/get_order_detail',fields:['order_sn_list']},
 get_escrow_detail:{path:'payment/get_escrow_detail',fields:['order_sn']},
 get_return_list:{path:'returns/get_return_list',fields:['page_no','page_size','create_time_from','create_time_to','update_time_from','update_time_to']},
 get_return_detail:{path:'returns/get_return_detail',fields:['return_sn']},
 get_product_level_campaign_id_list:{path:'ads/get_product_level_campaign_id_list',fields:['ad_type','offset','limit']},
 get_product_level_campaign_setting_info:{path:'ads/get_product_level_campaign_setting_info',fields:['campaign_id_list','info_type_list']},
 get_all_cpc_ads_daily_performance:{path:'ads/get_all_cpc_ads_daily_performance',fields:['start_date','end_date']},
 get_all_cpc_ads_hourly_performance:{path:'ads/get_all_cpc_ads_hourly_performance',fields:['performance_date']},
 get_product_campaign_daily_performance:{path:'ads/get_product_campaign_daily_performance',fields:['start_date','end_date','campaign_id_list']},
 get_product_campaign_hourly_performance:{path:'ads/get_product_campaign_hourly_performance',fields:['performance_date','campaign_id_list']},
 get_item_base_info:{path:'product/get_item_base_info',fields:['item_id_list']},
 get_gms_campaign_performance:{path:'ads/get_gms_campaign_performance',fields:['start_date','end_date','campaign_id']},
 get_gms_item_performance:{path:'ads/get_gms_item_performance',fields:['start_date','end_date','campaign_id','offset','limit']},
 get_total_balance:{path:'ads/get_total_balance',fields:[]}
};
export function cockpitReadQuery(operation:string,input:Record<string,unknown>){
 const def=definitions[operation];if(!def)throw new BadRequestException('驾驶舱只开放指定的只读接口');const query:Record<string,string>={};
 for(const [k,v] of Object.entries(input)){if(!def.fields.includes(k)||typeof v!=='string'||v.length>2048)throw new BadRequestException('不支持的读取参数');query[k]=v;}
 for(const k of ['time_from','time_to','page_size','page_no','offset','limit','create_time_from','create_time_to'])if(query[k]&&!/^\d{1,12}$/.test(query[k]))throw new BadRequestException('数字参数无效');
 for(const k of ['page_size','limit'])if(query[k]&&(Number(query[k])<1||Number(query[k])>100))throw new BadRequestException('每页需1至100条');
 if(operation==='get_order_list'){if(!['create_time','update_time'].includes(query.time_range_field)||!query.time_from||!query.time_to||Number(query.time_to)<Number(query.time_from)||Number(query.time_to)-Number(query.time_from)>15*86400)throw new BadRequestException('订单查询每段需不超过15天');query.page_size||='100';}
 if(query.order_sn_list&&!/^[A-Za-z0-9]{5,40}(,[A-Za-z0-9]{5,40}){0,49}$/.test(query.order_sn_list))throw new BadRequestException('订单编号无效');
 for(const k of ['order_sn','return_sn'])if(query[k]&&!/^[A-Za-z0-9]{5,40}$/.test(query[k]))throw new BadRequestException('业务编号无效');
 if(operation==='get_order_detail'){if(!query.order_sn_list)throw new BadRequestException('请选择订单');query.response_optional_fields='buyer_username,total_amount,item_list,pay_time,shipping_carrier,estimated_shipping_fee,actual_shipping_fee,actual_shipping_fee_confirmed,order_chargeable_weight_gram,recipient_address,payment_method,cancel_by,cancel_reason,order_status';}
 if(['get_escrow_detail','get_tracking_info'].includes(operation)&&!query.order_sn||operation==='get_return_detail'&&!query.return_sn)throw new BadRequestException('缺少业务编号');
 if(query.item_id_list&&!/^\d{1,15}(,\d{1,15}){0,49}$/.test(query.item_id_list))throw new BadRequestException('商品编号无效');
 if(operation==='get_return_list'&&query.create_time_from&&query.create_time_to&&(Number(query.create_time_to)<Number(query.create_time_from)||Number(query.create_time_to)-Number(query.create_time_from)>15*86400))throw new BadRequestException('退款查询每段需不超过15天');
 if(query.campaign_id_list&&!/^\d{1,15}(,\d{1,15}){0,99}$/.test(query.campaign_id_list))throw new BadRequestException('广告计划编号无效');
 if(query.info_type_list&&!/^[1-4](,[1-4]){0,3}$/.test(query.info_type_list))throw new BadRequestException('广告设置信息类型无效');
 if(query.ad_type&&!['all','auto','manual'].includes(query.ad_type))throw new BadRequestException('广告类型无效');
 if(operation==='get_product_level_campaign_setting_info'&&!query.campaign_id_list)throw new BadRequestException('请选择计划');
 for(const k of ['start_date','end_date','performance_date'])if(query[k]&&!/^\d{2}-\d{2}-\d{4}$/.test(query[k]))throw new BadRequestException('广告日期需日-月-年格式');
 if(operation.startsWith('get_gms_')){if(!query.start_date||!query.end_date)throw new BadRequestException('请选择报表日期');if(query.campaign_id&&!/^\d{1,15}$/.test(query.campaign_id))throw new BadRequestException('广告计划编号无效');return {path:'/api/v2/'+def.path,query:{},body:Object.fromEntries(Object.entries(query).map(([k,v])=>[k,['campaign_id','offset','limit'].includes(k)?Number(v):v]))};}
 return {path:'/api/v2/'+def.path,query,body:undefined};
}
