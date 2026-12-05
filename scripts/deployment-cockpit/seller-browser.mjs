// The authenticated seller session stays in the local store browser. Never export its cookies.
export async function connectSellerBrowser(port){
 if(!Number.isInteger(port)||port<1024||port>65535)throw Error('请选择本机店铺浏览器端口');
 const targets=await (await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(5000)})).json();
 const target=targets.find(p=>p.type==='page'&&new URL(p.url).hostname==='seller.shopee.ph');
 if(!target)throw Error('请在对应紫鸟店铺窗口完成虾皮卖家登录');
 const address=new URL(target.webSocketDebuggerUrl);if(address.hostname!=='127.0.0.1'||Number(address.port)!==port)throw Error('浏览器地址必须为本机');
 const ws=new WebSocket(address);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});let serial=0;const pending=new Map(),requests=[];
 ws.onmessage=event=>{const m=JSON.parse(event.data);if(!m.id){if(m.method==='Network.requestWillBeSent'){const r=m.params.request,u=new URL(r.url);if(/^\/api\/pas\/v1\/(wallet\/|transaction_history\/)/.test(u.pathname))requests.push({id:m.params.requestId,path:u.pathname,method:r.method,postData:r.postData});}return;}const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
 ws.onclose=()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('店铺浏览器连接断开'));}pending.clear();};
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('店铺浏览器读取超时'));},30000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error('店铺页面读取失败');return r.result?.value;};
 const read=async (path,body)=>{
  if(!path.startsWith('/api/')||path.includes('://')||body&&!['/api/pas/v1/transaction_history/get/','/api/pas/v1/transaction_history/get_csv/','/api/pas/v1/wallet/list_free_ads_credit/'].includes(path))throw Error('只允许当前店铺同源接口');
  const r=await evaluate(`(async()=>{if(location.origin!=='https://seller.shopee.ph')throw Error('卖家登录已失效');const r=await fetch(${JSON.stringify(path)},${body===undefined?'{}':JSON.stringify({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});const text=await r.text();let body;try{body=JSON.parse(text)}catch{};return {status:r.status,body}})()`);
  if(!r||r.status!==200||!r.body)throw Error('卖家报表读取失败，HTTP '+r?.status);return r.body;
 };
 return {read,evaluate,call,requests,close:()=>ws.close()};
}
