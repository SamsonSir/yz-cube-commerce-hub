# 工具ARM64服务器部署

目标：111.230.150.30公网SSH22227，服务器ai-box，aibox用户（Debian11/aarch64/8GB）。仅用于本次用户指定公司工具部署，不等同于资源清单内个人cloud。

目录：~/yz-cube-tools-deploy；Compose项目yz-cube-tools，与原Immich/仿真容器及网络隔离。

私有完整包SHA256：9a50611efea8506882cdcaa46b9ff92e1ecfeb807eb74d386aa56b1595110b71。原资源和密钥仅在私有目录/数据卷，凭据不写此文档。

部署：PostgreSQL16 Alpine，loopback55440；Node22 Bookworm Slim补充OpenSSL/CA，ARM64原生依赖在目标机安装。app用host network但仅监听127.0.0.1:3100/4100；数据库限制768MB，app2GB。restart unless-stopped，日志轮转。

配置database.env/app.env权限0600，数据库随机独立账号，账号哈希取自迁移包。release为版本目录软链接，data持久目录，postgres独立数据目录。setup使用一次性容器，安装依赖、迁移数据库并导入资源；不得在日志输出env内容。

用户明确本步先完成容器，域名/HTTPS稍后。因此不启动公网代理，不把预留的https://111.230.150.30:22229配置说成可用入口。正式域名确定后更新WEB_ORIGIN/PUBLIC_API_ORIGIN、配置可信证书、启用443反代，再核对Shopee正式App回调与真实授权。当前无真实Shopee App凭据。

运行维护：在该目录sudo docker compose ps/logs。回退仅停止本项目app，保留data/postgres；不得docker compose down -v或清理其他应用。新目标上的实际验证结果写.agent/runtime/evidence/tools-remote-deployment，包含无密钥的状态/数量回执。
