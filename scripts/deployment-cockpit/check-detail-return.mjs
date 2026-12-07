import assert from 'node:assert/strict';

// Run with an isolated Playwright page against the local console build. Platform
// and identity responses in this context are test fixtures only.
export async function checkDetailReturn(page,baseURL){
 if(!['127.0.0.1','localhost'].includes(new URL(baseURL).hostname))throw Error('请对本机独立测试页运行');
 let email='first@example.test';
 const all=Array.from({length:33},(_,i)=>({id:'shop:'+String(i+100),platformId:String(i+100),connectionId:'connection',name:'测试计划 '+String(i+100),shop:'测试店',market:'PH',currency:'PHP',status:'ongoing',type:'manual',budget:100,productIds:[],spend:i*100,gmv:i*300,roas:3,previousRoas:2,date:'2026-12-01',riskReasons:[]}));
 const orders=all.map((c,i)=>({id:'ORDER'+c.platformId,connectionId:'fixture-shop',shop:c.shop,market:'PH',status:'已完成',currency:'PHP',date:c.date,gross:1000,net:1000,cancelled:0,refund:0,returned:false,items:[]}));
 const events=all.map((c,i)=>({id:'e'+i,campaignId:c.id,campaignName:c.name,shop:c.shop,date:c.date,currency:'PHP',reasons:['超过花费上限'],handled:null}));
 await page.route('**/api/v1/**',async route=>{
  const path=new URL(route.request().url()).pathname.slice('/api/v1'.length);
  const me={email,role:'ADMIN',cockpit:{role:'admin',shops:[],sales:true,commission:true,enabled:true}};
  const data=path==='/health'?{cockpitLive:true}:path==='/auth/me'?me:path==='/cockpit/inbox'?{pending:events.length}:path==='/cockpit/finance'?{rows:[],issues:[]}:path==='/cockpit/replay'?{from:null,to:null}:
   path==='/cockpit/workbench'?{member:{...me.cockpit,name:email},shopOptions:['测试店'],campaigns:all,version:1,rules:[],adjustments:{},costs:[],alerts:events,issues:[],edits:[],members:[],source:'live',today:'2026-12-01'}:
   path.startsWith('/cockpit/campaigns/')?{...all.find(c=>path.endsWith('/'+c.platformId)),hours:[],products:[]}:
   path==='/cockpit/sales'?{orders,complete:true,groups:[{currency:'PHP',count:orders.length,gross:33000,cancelled:0,refund:0,net:33000}],shops:[],availableShops:['测试店'],currencies:['PHP'],rates:{count:orders.length,exceptionRate:0,refundRate:0,returnRate:0,cancelRate:0},products:[{shop:'测试店',id:'product1',name:'测试商品',count:1,refundCount:0,rate:0,change:null}],daily:[]}:
   path.startsWith('/cockpit/orders/')?{...orders.find(o=>path.endsWith('/'+o.id)),rawOrder:{item_list:[]},rawEscrow:null,rawReturns:[]}:null;
  return route.fulfill({status:data?200:404,json:data||{message:'测试中没有这个接口'}});
 });
 const main=page.locator('#main-content');
 const visit=path=>page.goto(new URL(path,baseURL).href);
 async function adRoundTrip(section,back){
  await visit('/cockpit/'+section);
  const search=page.getByRole('searchbox',{name:section==='ads'?'搜索广告':'搜索预警'});
  await search.fill('测试计划');
  await page.getByLabel('站点',{exact:true}).selectOption('PH');
  await page.getByLabel('店铺',{exact:true}).selectOption('测试店');
  if(section==='ads'){
   await page.getByLabel('广告类型').selectOption('manual');
   await main.getByRole('button',{name:/今天花费|期间花费/}).first().click();
  }
  await page.getByLabel('每页条数').selectOption('10');
  await page.getByRole('button',{name:'第 2 页',exact:true}).click();
  const anchor=main.locator('tbody a[href*="/cockpit/ads/detail"]').filter({hasText:'测试计划'}).nth(7);
  await anchor.scrollIntoViewIfNeeded();const label=await anchor.innerText();const y=await main.evaluate(el=>el.scrollTop);
  const sort=new URL(page.url()).searchParams.get('sortAds');
  await anchor.click();await page.getByRole('heading',{name:'广告详情',exact:true}).waitFor();
  const ret=page.getByRole('link',{name:'返回'+(section==='ads'?'广告监控':'预警中心'),exact:true});await ret.waitFor();
  if(back)await page.goBack();else{
   await page.getByLabel('广告计划',{exact:true}).selectOption('shop:102');await page.waitForURL(url=>url.searchParams.get('campaign')==='shop:102');await ret.waitFor();await ret.click();
  }
  await page.waitForFunction(({label})=>document.activeElement?.textContent?.trim()===label,{label});
  assert.equal(await page.getByLabel('店铺',{exact:true}).inputValue(),'测试店');
  if(section==='ads'){assert.equal(await page.getByLabel('广告类型').inputValue(),'manual');assert.ok(sort);assert.equal(new URL(page.url()).searchParams.get('sortAds'),sort);}
  assert.equal(await search.inputValue(),'测试计划');assert.equal(await page.getByLabel('每页条数').inputValue(),'10');
  assert.equal(await page.getByRole('button',{name:'第 2 页',exact:true}).getAttribute('aria-current'),'page');
  assert.ok(Math.abs(await main.evaluate(el=>el.scrollTop)-y)<5);
 }
 await adRoundTrip('ads',false);await adRoundTrip('alerts',true);
 await visit('/cockpit/sales');
 const metric=main.getByRole('link').filter({hasText:'取消金额'}).first();
 await metric.click();await page.getByRole('link',{name:'返回销售分析'}).click();
 await page.waitForFunction(()=>document.activeElement?.textContent?.includes('取消金额'));
 await visit('/cockpit/orders');
 await page.getByLabel('每页条数').selectOption('10');await page.getByRole('button',{name:'第 2 页',exact:true}).click();
 for(const back of [true,false]){
  const button=main.getByRole('button',{name:'订单详情',exact:true}).nth(8);
  await button.scrollIntoViewIfNeeded();const y=await main.evaluate(el=>el.scrollTop),url=page.url();
  await button.click();await page.getByRole('dialog',{name:'虾皮订单详情'}).waitFor();
  if(back){
   await page.goBack();await page.getByRole('dialog').waitFor({state:'hidden'});
   await page.goForward();await page.getByRole('dialog',{name:'虾皮订单详情'}).waitFor();await page.goBack();
  }else await page.getByRole('button',{name:'关闭窗口',exact:true}).click();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('data-action')==='detail');
  assert.equal(new URL(page.url()).pathname,new URL(url).pathname);assert.ok(Math.abs(await main.evaluate(el=>el.scrollTop)-y)<5);
 }
 await main.getByText('商品退款率与变化',{exact:true}).click();
 const product=main.getByRole('link',{name:'查看订单',exact:true}).last();
 await product.click();await page.getByRole('link',{name:'返回订单与退款'}).waitFor();
 await page.waitForFunction(()=>document.querySelector('input[type=search]')?.value==='测试商品');
 await page.getByRole('link',{name:'返回订单与退款'}).click();
 await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='查看订单');
 assert.equal(await page.getByRole('button',{name:'第 2 页',exact:true}).getAttribute('aria-current'),'page');
 await visit('/cockpit/alerts');const first=main.locator('tbody a[href*="/cockpit/ads/detail"]').first();
 await first.click();await page.getByRole('link',{name:'返回预警中心'}).waitFor();const oldUrl=page.url();
 email='second@example.test';await page.goto(oldUrl);await page.getByRole('link',{name:'返回广告监控'}).waitFor();
 assert.equal(await page.getByRole('link',{name:'返回预警中心'}).count(),0);
 return ['销售指标钻取订单及返回','广告页内返回','预警浏览器后退','订单弹窗关闭和浏览器后退','商品退款表钻取订单及返回','跨账号隔离'];
}
