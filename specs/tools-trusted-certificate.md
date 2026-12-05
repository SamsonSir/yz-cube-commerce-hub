# 工具可信证书签发

申请域名yz-tools.aicbec.cn，访问端口保持22229。DNS已解析111.230.150.30，但公网标准80/443为提供方其他站点，不能擅自修改。使用Let's Encrypt DNS-01人工验证；无需变更端口。

客户端官方acme.sh v3.1.7存服务器私有acme-client目录，CA账号/域名私钥存acme-account，未传回本机。已创建待验证订单，尚未签出可信证书；现有IP临时自签入口保留正常使用。

待用户添加TXT `_acme-challenge.yz-tools.aicbec.cn`，具体挑战值以当前订单日志为准。验证通过后执行acme.sh --renew并加原home/config-home/server及manual确认参数。签发后先检查域名、链和notAfter，再运行install-trusted-cert.sh；切换WEB_ORIGIN/PUBLIC_API_ORIGIN至https://yz-tools.aicbec.cn:22229，原IP入口重定向。公网必须不使用-k通过证书验证，并验证登录/资源读取后才能报告完成。

人工DNS模式不能无人值守续期。自动续期需要后续提供DNS API访问或验证委派，未完成前不得声称已自动续期。期限以实际证书为准，不默认90天。

## 实际完成（2026-11-26）

用户完成TXT记录后CA验证成功，签出Let's Encrypt YE2链证书，notAfter为2027-02-24 07:01:42 UTC（台北15:01:42）。已通过域名/有效期/系统根链校验并安装到tls/trusted。nginx配置校验成功，app origin切换至https://yz-tools.aicbec.cn:22229，仅重建本项目app；原IP入口308重定向。公网不使用-k的HTTPS/login、health、原账号登录、Secure Cookie、组图读取及原仿真Bearer Token已验证，具体回执见.agent/runtime/evidence/tools-trusted-certificate/verification.json。

SSH曾返回Exceeded MaxStartups，退避重试后恢复，未调整服务器SSH安全策略。人工DNS续期仍未自动化，不能宣称无人值守续期。

## 2026-11-26 标准HTTPS入口完成

服务器提供方已完成公网标准443转发。正式访问与Shopee回调使用 `https://yz-tools.aicbec.cn`（不带端口）。服务器WEB_ORIGIN、PUBLIC_API_ORIGIN和nginx默认跳转已同步。Shopee CUBE ERP的Live Redirect URL Domain使用同一无端口域名。22229仅为原有直连入口，浏览器工作流应使用标准域名。

FortCamHub（PH，1936610132）已完成正式授权，连接状态CONNECTED；真实在售列表和商品详情均200，共11件。证据：`.agent/runtime/evidence/tools-real-auth/verification.json`。未上架、修改、删除真实商品，未调用收费AI生成。
