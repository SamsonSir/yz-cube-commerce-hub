# 确认版驾驶舱上线

目标：按用户明确指令将原型还原版本部署到cockpit.aicbec.cn，展示现有授权店铺真实数据。
允许：121.196.45.255上的/opt/yz-cockpit发布目录和yz-cockpit-api/web服务更新、私有配置及状态备份、正式站只读验收、公司项目部署证据及说明。
不做：不修改原型、中台工具及其服务器、Shopee App配置、授权凭据、数据库结构或真实投放；不发送工单。
验收：构建产物完整性核对、服务运行、生产真实模式、两店实时连接检查、七页真实数据和报错检查。
结果：2026-12-01部署yz-cube-tools-2026-12-01T09-45-46-646Z；服务active，真实模式，Home Monitor_PH及FortCamHub连接检查返回ok=true；11月1750单，两店283广告计划。证据见.agent/runtime/evidence/cockpit-deploy-20261201。
