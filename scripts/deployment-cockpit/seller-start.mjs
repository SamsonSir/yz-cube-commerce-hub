// A restarted server profile may have a single empty tab even with a valid seller session.
// Leave any existing sign-in, verification or other user-controlled page untouched.
export async function ensureSellerPage(port,request=fetch,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 if(!Number.isInteger(port)||port<1024||port>65535)throw Error('无效的店铺浏览器端口');
 const base='http://127.0.0.1:'+port+'/json/';
 const pages=async()=>{
  const response=await request(base+'list',{redirect:'error',signal:AbortSignal.timeout(3000)});
  if(!response.ok)throw Error('店铺浏览器无法读取窗口');
  return (await response.json()).filter(t=>t.type==='page');
 };
 const tabs=await pages();
 if(tabs.length!==1||tabs[0].url!=='about:blank')return;
 const target='https://seller.shopee.ph/';
 const opened=await request(base+'new?'+encodeURIComponent(target),{method:'PUT',redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!opened.ok)throw Error('店铺浏览器未能打开卖家中心');
 const tab=await opened.json();
 for(let i=0;i<20;i++){
  await wait(500);
  const page=(await pages()).find(t=>t.id===tab.id);
  if(!page||!page.url||page.url==='about:blank')continue;
  if(new URL(page.url).origin!=='https://seller.shopee.ph')break;
  if(page.title&&page.title!=='about:blank'&&i>=3)return;
 }
 throw Error('请在对应紫鸟店铺窗口完成虾皮卖家登录');
}
