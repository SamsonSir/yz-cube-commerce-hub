# 费用来源状态纠正与操作列修正

> 当前接入状态已更新：Meta已上线自动同步，两店11月赠金扣用通过零期初、完整批次与合资格消耗组合核对；任意历史期间和逐日分摊未确认。以下为历史记录；最新结论见 [费用自动接入](cockpit-cost-ingestion-20261201.md)。

## 费用现状

重新读取原始验证文件，而非仅沿用摘要：

- Meta来源已验证：specs/verification/shopee-full-audit-20261027/live-meta-internal-report-20261028.json明确为Seller Centre internal read API (not OpenAPI)，shop_id 618217104，2026-03-04—03-31 expense_local=13881.84 PHP。live-meta-campaign-reconciled-20261028.json有计划合计三方核对。不能再泛称Meta没有数据来源；尚缺生产采集、卖家后台会话维护及当前月份读数，不是已完成开放平台API接入。
- 赠金余额已验证：live-pas-wallet-split-20261028.json有ads_credit.total/top_up/free/free_detail_v2。历史期间实际使用额仍缺完整期初期末和所有增减项；余额不能冒充消耗。
- 当前驾驶舱finance自动读取广告总消耗及结算内order_ams_commission_fee；赠金、Meta从costEvidence读取服务器核对文件。尚无后台报表自动采集适配器，不能把未接入误称为平台不支持。
- 结算佣金是结算内口径。历史AMS验证曾有独立账单43PHP而结算内佣金为0，故不能将此字段推定为全渠道最终达人净佣金；完整账单及冲回仍是独立范围。

生产说明改为赠金明细及Meta账单尚未自动同步，保留真实已知广告总消耗。不将历史3月样本用于11月或12月，不伪造费用。

## 操作列

根因是公共样式tbody.actions-column最小230px，而驾驶舱仅在手机覆盖。改为驾驶舱所有尺寸104px，多操作纵向排列，不修改商品工具的公共样式。

正式发布：yz-cube-tools-2026-12-01T10-23-48-774Z。本批仅重启驾驶舱Web，API继续运行，店铺授权与投放不变。桌面/390px实测操作列104px、sticky、按钮可点击、无整页横向溢出。
类型检查、正式构建、原型基线及diff空白检查通过。CSS和说明文字改动未扩写单元测试；现场尺寸与点击命中为回归证据。
证据：.agent/runtime/evidence/cockpit-actions-20261201/。
