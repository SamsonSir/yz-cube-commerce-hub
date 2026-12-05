# 原仿真平台Token补迁

2026-11-26：用户明确要求补迁漏掉的仿真平台鉴权配置。使用本地2026-11-13正式交付配置simulation-main，验证对应交付Token的SHA256与配置一致，排除local-simulation开发令牌。

已安装至aibox工具服务器~/yz-cube-tools-deploy/data/integration/clients.json，0600；app.env追加LOCALIZATION_INTEGRATIONS_FILE=/var/lib/yz-cube-tools/integration/clients.json，修改前有同目录私有备份。仅重建本项目app容器，数据库和其他容器保留。

实际使用原Bearer Token通过服务端接口：listing/jobs读取3组；组图图片读取200；shops读取200（当前0家真实连接）；错误/无Token401，带浏览器Origin401；空导入请求400到达参数校验，无商品写入或收费AI调用。Token及原权限范围未更换，原始令牌未写入服务器文件或日志。

迁移打包修复：完整包加入正式鉴权hash配置，不加开发Token；setup自动设置读取路径，ownerEmail随新账号归属映射，但Token hash/id/scope保持不变。原包不回写覆盖，生成新版本。

公网域名/HTTPS尚未配置，不能把服务器内部验证冒充外部仿真平台已联调。对方后续仅更新API基地址，Authorization: Bearer沿用旧值，路径不变。
