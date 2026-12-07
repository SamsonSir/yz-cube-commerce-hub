// Run on the cockpit server, from the active release, with the service environment.
// node - YYYY-MM-DD YYYY-MM-DD SHOP_ID [SHOP_ID...] < verify-gmv.cjs
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const app = createRequire(resolve('package.json'));
if (process.getuid?.() === 0) {
  process.setgid('yz-cockpit');
  process.setuid('yz-cockpit');
}
const { Database } = app('./api/dist/database');
const { Config } = app('./api/dist/config');
const { Shops } = app('./api/dist/shops');
const { ShopeeClient } = app('./api/dist/shopee-client');
const { cockpitReadQuery } = app('./api/dist/cockpit-read-query');

async function verify() {
  const [from, to, ...ids] = process.argv.slice(2);
  const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
  if (!isDate(from) || !isDate(to) || from > to || Date.parse(to)-Date.parse(from)>30*86400000 || !ids.length || ids.some(id=>!/^\d{1,15}$/.test(id))) {
    throw Error('请指定 1–31 天日期范围和至少一个店铺编号');
  }
  const date = s => s.split('-').reverse().join('-');
  const period = {start_date:date(from),end_date:date(to)};
  const db = new Database();
  try {
    const shops = new Shops(db,new Config(),new ShopeeClient());
    const connections = (await shops.list()).filter(s=>s.appId===process.env.COCKPIT_ADS_APP_ID);
    for (const id of new Set(ids)) {
      const shop = connections.find(s=>s.shopId===id);
      if (!shop) { console.error(id,'未找到广告授权');process.exitCode=1;continue; }
      const read = (operation,q) => {
        const r=cockpitReadQuery(operation,q);
        return shops.read(shop.id,'SYSTEM',r.path,r.query,r.body);
      };
      try {
        const result = await read('get_gms_campaign_performance',period);
        if (!result.campaign_id || !result.report) throw Error('平台未返回期间报表或计划编号');
        const campaignId=String(result.campaign_id);
        const out={shop:shop.shopName,shopId:id,from,to,campaignId,spend:result.report.expense,gmv:result.report.broad_gmv,roas:result.report.broad_roi};
        for (const [name,operation,q] of [
          ['daily','get_product_campaign_daily_performance',period],
          ['hourly','get_product_campaign_hourly_performance',{performance_date:date(to)}],
          ['settings','get_product_level_campaign_setting_info',{info_type_list:'1,2,3,4'}],
        ]) {
          try {
            const reply=await read(operation,{...q,campaign_id_list:campaignId});
            const row=reply.campaign_list?.find(c=>String(c.campaign_id)===campaignId);
            if (!row) throw Error('该计划未返回');
            if(name==='settings')out.settings={status:row.common_info?.campaign_status??null,budget:row.common_info?.campaign_budget??null,targetRoas:row.auto_bidding_info?.roas_target??null};
            else if(Array.isArray(row.metrics_list))out[name]={rows:row.metrics_list.length,spend:row.metrics_list.every(m=>Number.isFinite(m.expense))?row.metrics_list.reduce((a,m)=>a+Math.round(m.expense*100),0)/100:null};
            else throw Error('明细未返回');
          }catch(e){out[name]={error:e.diagnostic?.upstreamCode||e.message};if(name!=='settings')process.exitCode=1;}
        }
        console.log(JSON.stringify(out));
      }catch(e){console.error(id,e.diagnostic?.upstreamCode||e.message);process.exitCode=1;}
    }
  }finally{await db.$disconnect();}
}
verify().catch(e=>{console.error(e.message);process.exitCode=1;});
