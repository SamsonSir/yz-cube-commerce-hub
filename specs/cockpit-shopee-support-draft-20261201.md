# Shopee技术支持咨询草稿（未提交）

用途：完成ERP/Ads应用经营驾驶舱的真实数据与投放闭环。仅咨询读取和核算口径，不申请修改其他系统应用。

## 1. 广告消耗的现金/赠金拆分

现有get_total_balance真实返回只有data_timestamp和total_balance。get_all_cpc_ads_daily_performance返回expense等表现指标，未见实际扣用免费额度字段。

请确认：哪个OpenAPI可以取得按日期的实际赠金使用额？若需要组合计算，请给出免费余额期初/期末、发放、消费、过期、撤回、消费退款和其他调整的完整读取入口及事件类型。不能把充值或赠金到账当作消耗。

## 2. Shopee代投Meta实际费用

本土店钱包11月已完整逐页读取。返回transaction_type为字符串枚举；相关SPM_DEDUCT样本为Top up to Buyer Wallet，不能据此归类为Meta实际消耗。

请确认：Shopee代投Meta的按日消费、币种、店铺/活动关联、退款/赠金及消费归属日期应读取什么接口或官方自动化报表？如使用钱包交易，请说明准确类型与description/remarks标识，以及充值和消费的区别。

## 3. GMV Max设置读取和写后核对

get_gms_campaign_performance已经返回真实计划；get_gms_item_performance取得真实商品报表；get_product_campaign_hourly_performance可用同一campaign_id取得小时表现。

该计划不出现在get_product_level_campaign_id_list全量分页中。get_product_level_campaign_setting_info分别尝试info_type_list=1、1,2、1,4，均返回error_param，提示campaign_id_list只接受auto/manual product ad types。

对应request_id：e3e3e7f36189c8ee11ebbdb365b0a800、e3e3e7f36189c8f19d9bc454191a4d00、e3e3e7f36189c8f37f3488cd46a12b00。

请确认：GMV Max当前投放状态、预算、目标回报的读取接口是什么？edit_gms_product_campaign操作后的权威回读接口是什么？是否受卖家类型或额外权限限制？没有当前状态时不能仅凭累计消费推断正在投放。

## 4. 完成后协商/套餐退款的商品销售金额

已核对普通、部分、撤销及完成后退款。新同步样本已取得一笔is_refund_amount_adjusted=true且为RRBOC的已接受退款，商品差额与结算一致；RRAOC协商及activity套餐尚缺真实样本，不将完成前协商样本外推为完成后协商已验收。

请确认：金额重协商或活动套餐的完成后退款，哪组字段表示扣除的商品销售额，且明确排除运费、平台券、金币及平台费用？item.refund_amount、退款总额和order_adjustment.amount之间如何区分买家退款与卖家商品销售调整？请提供可脱离个人信息核对的官方示例或说明。

以上草稿不含Token、Partner Key、密码或客户资料。提交前由用户确认是否对外发送。
