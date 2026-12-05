# 独立驾驶舱生产部署

入口：https://cockpit.aicbec.cn，服务器121.196.45.255。与商品工具独立，仅复用授权代码，不访问其服务、不复制其Token、不修改其服务器或CUBE ERP。

生产入口api/dist/cockpit-main.js。本机PostgreSQL、独立登录会话、加密保存的Shopee凭据与自动续期。业务验证本系统会话；Cookie使用HttpOnly/Secure/SameSite，修改请求校验第一方Origin。

私有配置：/etc/yz-cockpit/app.env、shopee-apps.json，不进入Git。NODE_ENV=production，WEB_ORIGIN=https://cockpit.aicbec.cn，COCKPIT_OFFLINE=false，LOCAL_SHOP_SIMULATION=false，API_PORT=4100；数据库及加密设置使用私有文件。不需要TEAM_API_ORIGIN。

应用：cockpit-erp-live（YZ Cube Commerce Hub，App247909，Partner2050880），cockpit-ads-live（webchat test，App220166，Partner2011311）。分别设置COCKPIT_ORDER_APP_ID与COCKPIT_ADS_APP_ID，按用途隔离取数，防止重复订单。正式回调域均为https://cockpit.aicbec.cn。

依赖由prepare-runtime.mjs准备，包含Nest定时任务和Prisma；完成数据库迁移及客户端生成。前端3100、API4100、数据库5432仅监听回环，公网网站使用80/443。systemd服务yz-cockpit-api、yz-cockpit-web，用户yz-cockpit；nginx按域名代理，certbot.timer负责续期。

## 数据读取

只允许指定的订单、结算、退款、商品和广告读取；浏览器不能传任意URL、签名或密钥。参数、日期及列表长度校验，认证后才使用缓存。

订单按15天窗口逐页读取，不再截断为300单；详情每批50单，结算并发4路。退款从page_no=0开始，按15天窗口查询，关联原订单、按申请编号去重。取消金额不重复计入退款；买家付款、商品销售和卖家入账分别展示。缺失结算或无法归属的事后调整保持未知。

广告接入计划设置、计划级日报及小时表现、关联商品。归因回报用同口径归因销售额除以花费；零花费不生成伪造比率。小时增长比较最近两个完整小时；30分钟下降比较同一当地日期的采集快照。平台延迟及首次基线积累在页面显示。

## 后台采集和保存

每分钟检查后台任务，广告最多缓存5分钟，当前月订单每10分钟后台增量同步；页面每分钟更新读取。错误结果缩短缓存至1分钟。

COCKPIT_STATE_FILE指定规则与预警状态文件；COCKPIT_DATA_FILE指定读取结果和快照，默认在前者同目录的live-data.json。重启保留基线。目录仅服务用户及管理员访问，不对公网提供这些文件。

## 投放设置

人工确认后可修改支持类型的真实广告预算和自动出价目标。提交编号去重，提交前核对平台原值、提交后回读确认。结果不明时保留待核对状态并阻止重复写入，不自动重试；记录在状态文件同目录ad-edits.json。

## 验收

真实接口与功能覆盖见specs/cockpit-live-delivery-20261130.md。服务启动、单元测试或无数据返回不能单独证明业务完成。

ui-checks.mjs供ego-browser测试导入，可检查真实表格操作按钮是否被遮挡，以及导航与页面溢出。

订单首次查询返回后台同步进度，页面自动轮询；后续以订单更新时间补读新增/变更，并重读退款关联订单。原始响应留在私有存档，列表只发送必要字段，详情按需查询。后台订单回补不阻塞广告调度。
待付款按用户确认不计原始及实际销售额，保留订单数。缓存版本包含此口径，不使用旧分页或旧口径生成的汇总；旧原始响应仅用于增量核对。


## 卖家后台费用采集（Meta/PAS）

Meta通过本机紫鸟登录态采集，不依赖将卖家Cookie交给服务器。代码见seller-browser.mjs、collect-seller-costs.mjs、sync-seller-costs.mjs。Node 22及现有ziniao/sshpass工具；浏览器端口仅回环。按shop_info严格核对店铺，Meta按完整逐日报表核对，PAS按总数和唯一ID检查分页。原始金额及历史时间不跨店、跨币种或跨期间填充。

本机私有配置包含现有SSH入口与店铺storeId/shopId映射，配置路径在.local，权限600，绝不提交。LaunchAgent每10分钟运行一次，本机或紫鸟关闭时暂停。API查询尚缺Meta的期间会自动登记补采任务；采集后保存，用户刷新即可查看。正式费用详情显示采集时间。

赠金到账与完整额度批次自动读取。实际扣用可通过直接扣款拆分，或零赠金期初、完整批次、官方1:1消费次序及到期前合资格消耗下界证明。两店11月及12月1日已核对；任意自选日期和逐日分摊未确认。服务端gift-proof-inputs.json保存已验证期初及明确日期小时证据（600）；证据不足清除旧计算值。不能直接把余额、到账额、占位0或充值当使用额。完整现状见specs/cockpit-cost-ingestion-20261201.md。
