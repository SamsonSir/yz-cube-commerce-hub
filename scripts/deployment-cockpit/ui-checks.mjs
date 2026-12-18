// Run these checks from ego-browser nodejs with the authenticated cockpit Page.
export async function assertTableActionsClickable(page){
 const result=await page.evaluate(()=>{
  const issues=[];for(const table of document.querySelectorAll('main table,.content table')){
   const container=table.closest('.table-scroll');if(!container)continue;
   for(const button of table.querySelectorAll('tbody .actions-column button')){
    if(button.disabled)continue;button.scrollIntoView({block:'center',inline:'nearest'});
    const r=button.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    if(hit!==button&&!button.contains(hit))issues.push({text:button.textContent,blockedBy:hit?.tagName||'outside viewport',containerHeight:container.clientHeight});
   }
  }return issues;
 });
 if(result.length)throw Error('表格操作按钮无法点击：'+JSON.stringify(result));return {tableActions:'pass'};
}
export async function assertCockpitNavigation(page){
 const data=await page.evaluate(()=>({links:[...document.querySelectorAll('aside a[href^="/cockpit"]')].map(a=>a.getAttribute('href')),overflow:document.documentElement.scrollWidth>innerWidth,hiddenMenus:[...document.querySelectorAll('aside a')].filter(a=>['营销费用','飞书通知'].includes(a.textContent.trim())).map(a=>a.textContent)}));
 if(!['overview','sales','orders','users','publish','products','campaigns','optimize','store-config','ads','rules','alerts','shops'].every(id=>data.links.some(link=>link.split('?')[0]===(id==='overview'?'/cockpit':'/cockpit/'+id)))||data.overflow||data.hiddenMenus.length)throw Error('驾驶舱导航或布局异常：'+JSON.stringify(data));return data;
}

// Exercise after selecting a shop: every report drilldown must retain the scope.
export async function assertReportDrilldownScope(page){
 const result=await page.evaluate(()=>{
  const value=name=>document.querySelector(`select[aria-label="${name}"]`)?.value||'';
  const expected={shop:value('店铺'),currency:value('币种'),market:value('站点')};
  const dates=[...document.querySelectorAll('input[type="date"]')].map(x=>x.value);
  if(dates.length===2){expected.from=dates[0];expected.to=dates[1];}
  const links=[...document.querySelectorAll('main a[href^="/cockpit/orders?"]')];
  const issues=[];for(const a of links){const q=new URL(a.href).searchParams;for(const [key,v] of Object.entries(expected)){
   // A shop row intentionally drills into its own shop; top-level metrics retain the selected shop.
   if(key==='shop'&&a.closest('tr'))continue;
   if(v&&q.get(key)!==v)issues.push({text:a.textContent,key,expected:v,actual:q.get(key)});
  }}return {links:links.length,issues};
 });
 if(!result.links||result.issues.length)throw Error('报表下钻筛选丢失：'+JSON.stringify(result));return result;
}

export async function assertOverviewFinance(page,from,to){
 const results=[];for(const kind of ['sales','finance']){
  const response=await page.fetch(`/api/v1/cockpit/${kind}?${new URLSearchParams({from,to})}`);
  if(!response.ok)throw Error(`${kind}读取失败：${response.status}`);results.push(JSON.parse(response.body));
 }
 const [sales,finance]=results;
 const check=await page.evaluate(({sales,finance})=>{
  const normalize=s=>s.replace(/\s/g,'');
  const main=document.querySelector('main');const text=normalize(main?.textContent||'');const issues=[];
  if(!text.includes(`已完成有效订单${sales.orderCounts.valid}单`))issues.push('已完成订单与接口不一致');
  const totals=finance.rows.reduce((result,r)=>{if(r.adSpend!=null)result[r.currency]=(result[r.currency]||0)+r.adSpend;return result;},{});
  for(const [currency,amount] of Object.entries(totals)){
   const formatted=normalize(new Intl.NumberFormat('zh-CN',{style:'currency',currency}).format(Number(amount)/100));
   if(!text.includes('站内广告总消耗'+formatted))issues.push('已返回广告总消耗未展示：'+currency);
  }
  const headers=[...main.querySelectorAll('table th')].map(x=>x.textContent);
  for(const label of ['原始销售额','取消金额','退款金额','广告总消耗','实际使用赠金','现金广告费','站外 Meta','达人佣金'])if(!headers.includes(label))issues.push('经营对比缺列：'+label);
  return {issues,headers};
 },{sales,finance});
 if(check.issues.length)throw Error(JSON.stringify(check));return {from,to,orders:sales.orders.length,completed:sales.orderCounts.valid,headers:check.headers};
}

// Real nested dialogs: Escape must close the image only, then restore its opener.
export async function assertOrderImagePreview(page){
 await page.waitForSelector('main tbody tr td.actions-column button');
 await page.click('main tbody tr:first-child td.actions-column button');
 await page.waitForSelector('dialog[open] button[aria-label^="放大商品图片"]');
 await page.click('dialog[open] button[aria-label^="放大商品图片"] >> nth=0');
 await page.waitForFunction(()=>document.querySelectorAll('dialog[open]').length===2);
 await page.waitForFunction(()=>{const image=[...document.querySelectorAll('dialog[open] img')].at(-1);return image?.complete&&image.naturalWidth>0;},undefined,{timeout:15000});
 const image=await page.evaluate(()=>{const image=[...document.querySelectorAll('dialog[open] img')].at(-1);return {width:image.naturalWidth,height:image.naturalHeight};});
 await page.press('dialog[open] >> nth=1','Escape');
 const result=await page.evaluate(()=>({dialogs:document.querySelectorAll('dialog[open]').length,focus:document.activeElement?.getAttribute('aria-label')}));
 if(result.dialogs!==1||!result.focus?.startsWith('放大商品图片'))throw Error('图片关闭同时关闭订单或丢失焦点：'+JSON.stringify(result));
 await page.press('dialog[open]','Escape');
 if(await page.evaluate(()=>document.querySelectorAll('dialog[open]').length))throw Error('订单详情未正常关闭');
 return {image,...result};
}

// Orders/ads list only: read-only navigation and page-size changes.
export async function assertStandardPagination(page){
 await page.waitForSelector('select[aria-label="每页条数"]');
 await page.selectOption('select[aria-label="每页条数"]','10');
 await page.waitForFunction(()=>document.querySelector('select[aria-label="每页条数"]')?.value==='10'&&document.querySelector('nav[aria-label="表格分页"] [aria-current="page"]')?.textContent==='1');
 const snapshot=()=>page.evaluate(()=>({page:Number(document.querySelector('nav[aria-label="表格分页"] [aria-current="page"]')?.textContent),rows:document.querySelector('main table')?.querySelectorAll('tbody tr').length||0,first:document.querySelector('main table tbody tr')?.textContent,previousDisabled:document.querySelector('button[aria-label="上一页"]')?.disabled,nextDisabled:document.querySelector('button[aria-label="下一页"]')?.disabled}));
 const first=await snapshot();if(first.rows>10||!first.previousDisabled)throw Error('首页或每页条数异常：'+JSON.stringify(first));
 if(!first.nextDisabled){await page.click('button[aria-label="下一页"]');const second=await snapshot();if(second.page!==2||second.first===first.first)throw Error('翻页未更新列表');
 await page.fill('input[aria-label="跳转页码"]','1');await page.click('nav[aria-label="表格分页"] + form button[type="submit"]');const jumped=await snapshot();if(jumped.page!==1||jumped.first!==first.first)throw Error('跳页未回到正确记录');}
 await page.selectOption('select[aria-label="每页条数"]','50');const fifty=await snapshot();if(fifty.page!==1||fifty.rows>50)throw Error('修改每页条数未重置页码');
 await page.selectOption('select[aria-label="每页条数"]','20');return {first,fifty,pagination:'pass'};
}
