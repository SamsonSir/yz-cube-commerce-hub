# 中台工具对外交付：代码混淆包

执行 `pnpm build:protected`，在 `output/protected-releases/` 生成带时间的目录和tar.gz。交付经过验证的压缩包，不交付Git仓库。构建不会改动本地可维护源码和冻结原型。构建工具使用固定版本 javascript-obfuscator（仅开发依赖），不调用在线混淆服务。

保护范围：全部自有后端编译JS、Next服务端编译JS、浏览器生产JS，以及交付启动器。保留属性名和导入语义，避免破坏Nest依赖注入及跨模块协议；不启用反调试/console屏蔽。包中不附TS/TSX、source map、开发构建、缓存、测试、Git历史、原始业务样本或本机环境配置。第三方依赖由目标服务器安装，不混淆第三方库。

它是可逆的JavaScript混淆，不是防root逆向的加密。浏览器必须收到可执行前端代码，服务端管理员也能观察运行内存；这份交付提高阅读/还原成本，不承诺不可恢复。底层方案参考 https://github.com/javascript-obfuscator/javascript-obfuscator 。

目标环境：Node22+、PostgreSQL、HTTPS反向代理；依据交付README配置自己的App和密钥。安装阶段需要访问npm registry。为匹配目标Linux架构，安装sharp和Prisma原生依赖必须在目标系统进行。本机验收只覆盖当前宿主，不等于目标Linux已部署。

已有FastMoss内置业务表、历史Shopee核验数据和图片/视频均不随代码交付，目标使用方应自行导入自己的资料。四个商品工具及授权服务使用main生产入口；本地驾驶舱回放和模拟运行器不作为对方生产服务。

验收：检查包内无源码/映射/本机配置，混淆前后函数语义测试，从压缩包解压并实际启动API与前端，验证登录、店铺列表、未登录拒绝和四工具页面。资源消耗及外部AI/Shopee真实写入不在本次验收中。
