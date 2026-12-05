# 驾驶舱原型补齐

主目标：按 specs/cockpit-prototype-audit-20261201.md 逐项完成已批准范围，并记录代码、真实数据和线上验收证据。
验收：概览完整指标、按天趋势与下钻、币种筛选、Excel、查询重置；广告周期看板、当前风险；预警原因留存、规则搜索及操作；测试、类型、构建、原型基线通过。外部授权或未取得的真实字段不得标记完成。
边界：三个隐藏菜单不恢复；不改原型、Listing冻结代码、中台工具服务器、CUBE ERP、实际广告经营数值。无新增付费、权限或密钥。
允许：apps/api/src/cockpit*、apps/api/test/cockpit*、apps/console/src/app/cockpit/**、驾驶舱旧路由、console lib/cockpit*、login落点、scripts/test/cockpit*、specs/cockpit*、apps/api/src/shopee-client.ts中诊断码白名单的单行扩展、本ledger及驾驶舱证据。
预测T2。当前工作区已有改动不重置，不提交无关改动。无迁移、身份权限改动。

本轮新增/触及范围另含共享Dialog的焦点恢复、apps/api/test/cockpit-live.test.ts及兼容路由。原型与冻结文件基线通过。整体工作区存在本轮以前的变动，分开评估；本轮T2范围门禁通过。

当前状态：本轮可独立完成的功能已上线并验收；S10、A09/A11的GMV设置闭环、O10部分特殊变体仍受外部来源/样本约束。用户要求技术工单先不提交，已保留草稿且未发送。未把这些项标成完成。
