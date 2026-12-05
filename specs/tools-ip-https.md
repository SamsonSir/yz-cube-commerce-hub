# 工具IP HTTPS临时入口

用户2026-11-26要求立即启用IP访问。目标仍是工具ARM64服务器111.230.150.30（SSH22227），不操作121.196.45.255。

启用本项目nginx容器yz-cube-tools-proxy-1，host network内部80/443，经现有公网端口映射访问22228/22229。HTTP308跳转到HTTPS22229。原app和database保持，不改业务数据和鉴权。

访问：https://111.230.150.30:22229/login 。证书为本机生成90天临时自签证书，SAN为该IP，存于服务器私有tls目录。浏览器会提示不受信任，需手动确认。该方案不代表可信证书或Shopee回调已通过，后续正式域名/可信证书另配置。不得把机器客户端关闭证书校验作为正式对接建议。

app.env原WEB_ORIGIN/PUBLIC_API_ORIGIN即为该HTTPS带端口地址，无需改动。proxy保留Host及X-Forwarded-Proto。后端仍仅loopback4100，前端loopback3100，PostgreSQLloopback55440；无数据库/API端口新增公网暴露。

验收：公网TLS固定服务器公钥后验证/login200、health200、原账号登录201、Secure Cookie、组图读取和退出；无登录401。敏感数据不写验证日志。回退仅docker compose stop proxy，保留证书、配置、app和DB。变更前compose备份为compose.yaml.before-https。
