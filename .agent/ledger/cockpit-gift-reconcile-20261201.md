# 赠金实际扣用继续验证
目标：独立验证交易分拆、历史余额、免费额度批次/消耗明细等路径，取得可闭合的实际使用额后接入驾驶舱。
允许：紫鸟两家店铺只读页面/接口、现有历史证据、apps/api/src/cockpit-cost*及相应测试、scripts/deployment-cockpit和公司项目私有证据、驾驶舱发布。原型与商品工具不动，不改真实广告/充值，不联系外部支持、不新增密钥/权限。
验收：使用同店铺/同币种/同期间真实返回核对，逐日/期间与至少一条独立资金或明细来源闭合；失败、未知值不能算已完成。T2。

允许追加独立的赠金证据核对模块apps/api/src/cockpit-gift-proof.ts及对应测试、采集器只读批次/余额读取；不调整原有经营口径。

允许费用详情附带已核对计算依据（cockpit-live.ts、sales-views.tsx、sales-workspace.tsx），保留原型与经营口径。

## Verification
294 backend + 14 script tests passed; typecheck, protected production build, prototype baseline and diff whitespace check passed. Task-scoped T2 gate passed; whole-workspace gate sees pre-existing unrelated changes. Production release 2026-12-01T13-07-31-638Z. November two-shop fee total 27537889 minor units, gifts 1222839 and 0. Two normal syncs and LaunchAgent exit 0. Real API and UI verified. October remains unknown. Evidence: .agent/runtime/evidence/cockpit-gift-reconcile-20261201/.
Limitations: proof establishes period totals only; future same-day hourly evidence not automatically retrieved; browser cost collector requires local authenticated seller sessions. Failed independent cash reconstruction was not used.
