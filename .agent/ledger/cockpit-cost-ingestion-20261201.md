# 费用真实采集接入
主目标：补齐Meta已验证后台报表取数与赠金流水核算，按店铺/币种/日期接入驾驶舱finance。
允许：apps/api/src/cockpit-cost*、cockpit-live.ts及cockpit-main.ts，api/test/cockpit-cost*，scripts/deployment-cockpit/及相关spec；现有卖家登录窗口只读采集和驾驶舱生产发布。
边界：不修改真实店铺经营数据，不改商品工具，不复制卖家Cookie到生产，不新增/轮换密钥或权限，不以旧月份或其他店铺数据填当前费用，不将余额/充值当消耗。接口采集失败保持未知并记录原因。
预测T2；验收需要真实非空Meta与赠金完整组合输入，保存/刷新/按日期筛选回读、失败与过期处理；没有真实证据不能标完成。

本批追加允许路径：驾驶舱sales-views/sales-workspace费用来源说明与采集时间；本机~/Library/LaunchAgents/cn.aicbec.cockpit-seller-costs.plist和项目.local私有配置。已先告知用户后台任务行为；未修改全局规则或工具系统。
结果：Meta两店当期/上月、历史补采与3月非零记录已真实验收；自动任务每10分钟且实际运行通过。赠金原始流水与到账已接入，实际扣用仍未具备完整输入，未声称完成。
验证：289后端+14脚本、类型/构建/原型基线通过；T2；公司项目证据与未完成边界见specs/cockpit-cost-ingestion-20261201.md。
