import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allowsMemberRoute,type CockpitScope} from '../src/cockpit-members';

const operator:CockpitScope={role:'operator',enabled:true,name:'运营',shops:['test'],sales:true,commission:true,revision:1};
const root='/api/v1/cockpit/';
test('关闭订单保留经营汇总，详情与默认订单列表同时收紧',()=>{
 const scope={...operator,hiddenMenus:['orders']};
 assert.equal(allowsMemberRoute(scope,'GET',root+'sales',{view:'overview'}),true);
 for(const view of [undefined,'products','orders','other'])assert.equal(allowsMemberRoute(scope,'GET',root+'sales',{view}),false);
 assert.equal(allowsMemberRoute(scope,'GET',root+'orders/123'),false);
});
test('分别鉴权广告监控、规则、预警、消息及保存操作',()=>{
 const scope={...operator,hiddenMenus:['alerts','ads']};
 assert.equal(allowsMemberRoute(scope,'GET',root+'workbench',{section:'rules'}),true);
 assert.equal(allowsMemberRoute(scope,'POST',root+'workbench',{}, {action:'rule'}),true);
 assert.equal(allowsMemberRoute(scope,'GET',root+'workbench',{section:'alerts'}),false);
 assert.equal(allowsMemberRoute(scope,'GET',root+'workbench'),false);
 assert.equal(allowsMemberRoute(scope,'POST',root+'workbench',{}, {action:'handle'}),false);
 assert.equal(allowsMemberRoute(scope,'GET',root+'inbox'),false);
 assert.equal(allowsMemberRoute({...scope,role:'finance'},'POST',root+'workbench',{}, {action:'rule'}),false);
});
test('经营页共享费用汇总，同时遵守成员字段和明细权限',()=>{
 const scope={...operator,hiddenMenus:['marketing','sales']};
 assert.equal(allowsMemberRoute(scope,'GET',root+'finance'),true);
 assert.equal(allowsMemberRoute(scope,'GET',root+'finance',{detail:'plan-spend'}),false);
 assert.equal(allowsMemberRoute({...scope,hiddenMenus:['overview','sales','marketing']},'GET',root+'finance'),false);
 assert.equal(allowsMemberRoute({...operator,sales:false},'GET',root+'sales',{view:'analysis'}),false);
});
test('商品与促销 5 个菜单按 hiddenMenus 精细隔离，不影响其余已开启模块',()=>{
 const commerce=root+'commerce';
 const hidePublish={...operator,hiddenMenus:['publish']};
 assert.equal(allowsMemberRoute(hidePublish,'GET',commerce+'/links'),false);
 assert.equal(allowsMemberRoute(hidePublish,'POST',commerce+'/links'),false);
 assert.equal(allowsMemberRoute(hidePublish,'POST',commerce+'/batch/publish'),false);
 assert.equal(allowsMemberRoute(hidePublish,'GET',commerce+'/products'),true);
 assert.equal(allowsMemberRoute(hidePublish,'GET',commerce+'/marketing'),true);
 const hideProducts={...operator,hiddenMenus:['products']};
 assert.equal(allowsMemberRoute(hideProducts,'GET',commerce+'/products'),false);
 assert.equal(allowsMemberRoute(hideProducts,'POST',commerce+'/products/import'),false);
 assert.equal(allowsMemberRoute(hideProducts,'GET',commerce+'/products/categories'),true);
 assert.equal(allowsMemberRoute(hideProducts,'GET',commerce+'/links'),true);
 const hideCampaigns={...operator,hiddenMenus:['campaigns']};
 assert.equal(allowsMemberRoute(hideCampaigns,'GET',commerce+'/marketing'),false);
 assert.equal(allowsMemberRoute(hideCampaigns,'POST',commerce+'/marketing/apply'),false);
 const hideOptimize={...operator,hiddenMenus:['optimize']};
 assert.equal(allowsMemberRoute(hideOptimize,'GET',commerce+'/optimize'),false);
 assert.equal(allowsMemberRoute(hideOptimize,'GET',commerce+'/optimize/count'),false);
 const hideAllCommerce={...operator,hiddenMenus:['publish','products','campaigns','optimize','store-config']};
 assert.equal(allowsMemberRoute(hideAllCommerce,'GET',commerce),false);
 assert.equal(allowsMemberRoute(hideAllCommerce,'GET',commerce+'/shops'),false);
});
test('店铺组管理员可访问本组店铺与成员接口，禁止全局系统与删建组接口',()=>{
 const gm:CockpitScope={...operator,groupManager:true,managedGroups:['g1']};
 assert.equal(allowsMemberRoute(gm,'GET','/api/v1/shops'),true);
 assert.equal(allowsMemberRoute(gm,'GET','/api/v1/shopee/apps'),true);
 assert.equal(allowsMemberRoute(gm,'GET',root+'members'),true);
 assert.equal(allowsMemberRoute(gm,'POST',root+'members'),true);
 assert.equal(allowsMemberRoute(gm,'PATCH',root+'members/u1'),true);
 assert.equal(allowsMemberRoute(gm,'PATCH',root+'members/shops/11'),true);
 assert.equal(allowsMemberRoute(gm,'PATCH',root+'members/shop-groups/g1'),true);
 assert.equal(allowsMemberRoute(gm,'POST',root+'members/shop-groups'),false);
 assert.equal(allowsMemberRoute(gm,'DELETE',root+'members/shop-groups/g1'),false);
 assert.equal(allowsMemberRoute(gm,'POST','/api/v1/shopee/connect-shop'),false);
 assert.equal(allowsMemberRoute(gm,'GET',root+'diagnostics'),false);
 assert.equal(allowsMemberRoute(gm,'GET',root+'audit'),false);
});
