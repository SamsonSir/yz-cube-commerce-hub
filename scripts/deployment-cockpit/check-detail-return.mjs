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
  const url=new URL(route.request().url()),path=url.pathname.slice('/api/v1'.length);
  const summary=['analysis','overview','comparison'].includes(url.searchParams.get('view'));
  const me={email,role:'ADMIN',cockpit:{role:'admin',shops:[],sales:true,commission:true,enabled:true}};
  const data=path==='/health'?{cockpitLive:true}:path==='/auth/me'?me:path==='/cockpit/inbox'?{pending:events.length}:path==='/cockpit/finance'?{rows:[{shop:'测试店',currency:'PHP',adSpend:10000,bonusUsed:1000,cash:9000,meta:500,fees:9500,commission:0,netSales:33000,rate:9500/33000,roi:33000/9500}],issues:[]}:path==='/cockpit/replay'?{from:null,to:null}:
   path==='/cockpit/workbench'?{member:{...me.cockpit,name:email},shopOptions:['测试店'],campaigns:all,version:1,rules:[],adjustments:{},costs:[],alerts:events,issues:[],edits:[],members:[],source:'live',today:'2026-12-01'}:
   path.startsWith('/cockpit/campaigns/')?{...all.find(c=>path.endsWith('/'+c.platformId)),hours:[],products:[]}:
   path==='/cockpit/sales'?{orders:summary?[]:orders,orderCounts:{total:orders.length,valid:orders.length},complete:true,groups:[{currency:'PHP',count:orders.length,gross:33000,cancelled:0,refund:0,net:33000}],shops:[{shop:'测试店',currency:'PHP',gross:33000,net:33000,cancelled:0,refund:0}],availableShops:['测试店'],currencies:['PHP'],rates:{count:orders.length,exceptionRate:0,refundRate:0,returnRate:0,cancelRate:0},products:all.map((_,i)=>({shop:'测试店',id:String(i+100),name:'同名测试商品',connectionId:'fixture-shop',currency:'PHP',image:null,count:2,refundCount:1,pendingCount:1,rate:null,refundOrders:[{id:orders[i].id,refund:1000,reason:'商品损坏'}]})),daily:[{currency:'PHP',points:[{date:'2026-12-01',gross:33000,net:33000,cancelled:0,refund:0,count:33,exceptionRate:0}]}]}:
   path.startsWith('/cockpit/orders/')?{...orders.find(o=>path.endsWith('/'+o.id)),rawOrder:{item_list:[{item_name:'订单商品',weight:0.45,model_quantity_purchased:2}]},rawEscrow:{order_income:{final_shipping_fee:-18,order_chargeable_weight:980}},rawReturns:[]}:null;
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
 await visit('/cockpit');
 const dateField=page.getByLabel('时间范围');
 await dateField.selectOption('30');
 const selected=await dateField.locator('option:checked').innerText();
 assert.match(selected,/近30天.*20\d\d/);
 const info=main.getByRole('button',{name:'营销费用率计算说明',exact:true});
 await info.click();await main.getByRole('tooltip').filter({hasText:/95.00/}).waitFor();
 await info.press('Escape');await main.getByRole('tooltip').waitFor({state:'hidden'});
 for(const [metric,heading] of [['实际销售额','实际销售额构成'],['原始销售额','原始成交按店分布']]){
  await main.getByRole('link',{name:new RegExp('^'+metric+' PHP')}).click();
  await main.getByRole('heading',{name:heading}).waitFor();assert.equal(await dateField.inputValue(),'30');
  await page.getByRole('link',{name:'返回经营概览'}).click();
 }
 await main.getByRole('link',{name:'分析店铺',exact:true}).click();
 await main.getByRole('heading',{name:'销售变化'}).waitFor();
 await page.getByRole('button',{name:'导出 Excel'}).waitFor();
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='导出 Excel'&&!b.disabled));
 assert.equal(await main.getByText('所选期间没有订单',{exact:true}).count(),0);
 // A pending report must not resize or wrap the query controls.
 const coordinates=()=>page.locator('header select,header button').evaluateAll(controls=>controls.map(control=>{
  const {x,y,width,height}=control.getBoundingClientRect();
  return [x,y,width,height];
 }));
 const beforeRefresh=await coordinates();
 let release;
 const hold=new Promise(resolve=>{release=resolve;});
 const holdAnalysis=async route=>{await hold;await route.fallback();};
 const analysisQuery=url=>url.pathname.endsWith('/cockpit/sales')&&url.searchParams.get('view')==='analysis';
 await page.route(analysisQuery,holdAnalysis);
 try{
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await page.getByRole('button',{name:'读取中…',exact:true}).waitFor();
  assert.deepEqual(await coordinates(),beforeRefresh);
 }finally{release();await page.unroute(analysisQuery,holdAnalysis);}
 await page.getByRole('button',{name:'刷新',exact:true}).waitFor();
 const efficiency=main.locator('section').filter({has:page.getByRole('heading',{name:'投流花费与回报'})});
 await efficiency.getByRole('link',{name:/95.00/}).click();
 await main.getByRole('heading',{name:'营销费用明细'}).waitFor();
 const row=main.locator('tbody tr').first();
 for(const amount of ['100.00','10.00','90.00','5.00','95.00'])assert.ok((await row.innerText()).includes(amount));
 await page.getByRole('link',{name:'返回店铺经营分析'}).click();
 await efficiency.getByRole('link',{name:'查看当天计划'}).click();
 await page.waitForURL(url=>url.pathname==='/cockpit/ads'&&url.searchParams.get('shop')==='测试店'&&url.searchParams.get('period')==='today');
 await main.locator('tbody a').first().waitFor();
 assert.equal(await page.getByLabel('广告状态',{exact:true}).inputValue(),'ongoing');
 assert.equal(await page.getByLabel('店铺',{exact:true}).inputValue(),'测试店');
 await visit('/cockpit/sales');
 const daily=main.locator('section').filter({has:page.getByRole('heading',{name:'每日销售与异常订单',exact:true})});
 await daily.getByRole('img',{name:/实际销售额/}).waitFor();
 await daily.getByLabel('每日趋势指标').selectOption('exceptionRate');
 const dayLink=daily.getByRole('link',{name:/查看订单/}).first();
 const dayURL=new URL(await dayLink.getAttribute('href'),baseURL);
 assert.equal(dayURL.searchParams.get('status'),'异常');assert.equal(dayURL.searchParams.get('from'),'2026-12-01');
 await daily.getByRole('button',{name:'表格',exact:true}).click();
 const metric=main.locator('a').filter({hasText:/^PHP\s*330\.00$/}).first();
 await metric.click();await page.getByRole('link',{name:'返回店铺经营分析'}).click();
 await page.waitForFunction(()=>document.activeElement?.textContent?.includes('330.00'));
 await visit('/cockpit/orders');
 await page.getByLabel('每页条数').selectOption('10');await page.getByRole('button',{name:'第 2 页',exact:true}).click();
 for(const back of [true,false]){
  const button=main.getByRole('button',{name:'订单详情',exact:true}).nth(8);
  await button.scrollIntoViewIfNeeded();const y=await main.evaluate(el=>el.scrollTop),url=page.url();
  await button.click();
  const drawer=page.getByRole('dialog',{name:'虾皮订单详情'});
  await drawer.waitFor();
  const anchored=await drawer.evaluate(el=>{
   const rect=el.getBoundingClientRect();
   return Math.abs(rect.right-innerWidth)<=1 && rect.top===0 && Math.abs(rect.height-innerHeight)<=1;
  });
  assert.ok(anchored,'订单详情抽屉应贴右侧并占满可视高度');
  const shipping=page.locator('section').filter({has:page.getByRole('heading',{name:'运费明细',exact:true})});
  assert.match(await shipping.last().innerText(),/卖家承担运费（结算）[\s\S]*18\.00[\s\S]*0\.9 kg/);
  if(back){
   await page.goBack();await page.getByRole('dialog').waitFor({state:'hidden'});
   await page.goForward();await page.getByRole('dialog',{name:'虾皮订单详情'}).waitFor();await page.goBack();
  }else await page.getByRole('button',{name:'关闭窗口',exact:true}).click();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('data-action')==='detail');
  assert.equal(new URL(page.url()).pathname,new URL(url).pathname);assert.ok(Math.abs(await main.evaluate(el=>el.scrollTop)-y)<5);
 }
 const productView=main.getByRole('button',{name:'商品退款分析',exact:true});
 await productView.click();
 assert.equal(await main.getByRole('button',{name:'订单详情',exact:true}).count(),0);
 await page.getByLabel('每页条数').selectOption('10');await page.getByRole('button',{name:'第 2 页',exact:true}).click();
 const productRow=main.locator('tbody tr').last();
 const product=productRow.getByRole('button').last();
 await product.click();
 const refunds=page.getByRole('dialog').last();
 await refunds.getByText('商品损坏',{exact:false}).waitFor();
 await refunds.getByRole('button',{name:/ORDER/}).click();
 const detail=page.getByRole('dialog',{name:'虾皮订单详情'});
 await detail.waitFor();
 await detail.getByRole('button',{name:'关闭窗口'}).click();
 await refunds.getByText('商品损坏',{exact:false}).waitFor();
 await refunds.getByRole('button',{name:'关闭窗口'}).click();
 assert.equal(await productView.getAttribute('aria-pressed'),'true');
 assert.equal(await page.getByRole('button',{name:'第 2 页',exact:true}).getAttribute('aria-current'),'page');
 await main.getByRole('button',{name:/^退款率 /}).click();
 assert.equal(await main.getByRole('button',{name:'订单明细',exact:true}).getAttribute('aria-pressed'),'true');
 assert.equal(await main.getByLabel('订单状态').inputValue(),'退款');
 await visit('/cockpit/alerts');const first=main.locator('tbody a[href*="/cockpit/ads/detail"]').first();
 await first.click();await page.getByRole('link',{name:'返回预警中心'}).waitFor();const oldUrl=page.url();
 email='second@example.test';await page.goto(oldUrl);await page.getByRole('link',{name:'返回广告监控'}).waitFor();
 assert.equal(await page.getByRole('link',{name:'返回预警中心'}).count(),0);
 return ['销售指标钻取订单及返回','广告页内返回','预警浏览器后退','订单抽屉关闭和浏览器后退','商品退款表钻取订单及返回','跨账号隔离'];
}
