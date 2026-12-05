# 多店铺费用接入路径核实

## 本轮范围

只读核对官方主账号说明、开放平台完整目录和授权/续期文档、现有代码，以及已登录两店的账号菜单。未修改店铺绑定、账号权限、旧App或生产授权，不执行重新授权。

## 已确认

1. Shopee官方子账号平台说明允许主账号绑定多家店铺，并在一个浏览器访问已绑定店铺。成员仅能访问主账号分配的店铺/功能，不等于任意账号自动覆盖全部店铺。
2. 官方v2.public.get_access_token请求支持main_account_id，响应支持shop_id_list，文档示例包含多个店铺。适用APP类型包括ERP System与Ads Service。由此可确认平台有主账号/批量授权能力；不是只能单店登录授权。
3. 当前Shops.callback在交换凭据前强制要求query.shop_id；ShopeeClient.exchange只传shop_id；shop_id_list只做包含校验，实际只upsert回调中的一家店铺。主账号回调和多店铺落库没有完整实现，属于本项目代码缺口。
4. 刷新接口要求按shop_id/merchant_id等范围分别续期，刷新凭据一次性使用。批量接入必须验证各店独立续期及并发协调，不能只把同一份凭据复制多条就宣称闭环。
5. 本轮完整公开目录未匹配到Meta/Facebook费用或免费广告额度实际扣用的专用接口名称。这只是公开目录核对结果，不能扩大为平台绝无白名单接口，也不能认为主账号授权会自动赋予后台接口访问能力。

## 当前真实店铺观察

Home Monitor_PH与FortCamHub现有两个卖家会话可成功读取shop_info。账号菜单分别显示z_sweet和fortcamhub，未显示多店切换入口。本轮未取得主账号的已绑定店铺列表，不能据此断言两店已绑定或未绑定同一主账号。shop_info中的is_main_shop等字段属于店铺关系，不能冒充主账号绑定证据。

## 尚未验证

- 两家店是否已归属同一个可用主账号，或可由同一个已有成员账号合法访问。
- 在同一主账号登录会话中，切换两店后Meta报表、广告流水、赠金额度能否分别成功返回；是否有额外权限或验证限制。
- 云端登录保持、切店隔离、会话失效恢复、并发与定时采集是否成立。
- 本系统主账号批量回调、逐店验证、失败明细与独立续期的真实闭环。

已向用户询问现成主账号及已登录窗口，仅需入口，不要求在聊天发送密码或Cookie。此前逐店登录提示暂缓，不继续把逐店登录当正式方案。

## 采用条件

验证成立后按主账号/账号组组织费用连接，再选择其有权限的店铺。后台切店与读报表应串行隔离；每份结果在采集前后核对实际shop_id，防止切店期间串账。不同主账号不能假设一次登录覆盖。更改店铺绑定和成员权限需另行明确授权，本轮不操作。

## 官方依据

- 主账号与多店管理：https://cdngarenanow-a.akamaihd.net/shopee/seller/seller_cms/fc96cb5adee032893965743faa5ac4a0/Introduction%20of%20Sub%20Account%20Platform.pdf （第3、5页）
- 子账号设置指南：https://cdngarenanow-a.akamaihd.net/shopee/seller/seller_cms/1cba423d92c8c769bcd5dd80949c5b71/%5BMY%5D%20-%20%5BUser%20Guide%5D%20Subaccount%20System%20(1).pdf （主账号绑定及成员店铺范围）
- 换取授权凭据：https://open.shopee.com/documents/v2/v2.public.get_access_token?module=104&type=1
- 续期：https://open.shopee.com/documents/v2/v2.public.refresh_access_token?module=104&type=1

核对日期：2026-12-02。文档由官方网页直接读取；不保存示例或真实凭据。
