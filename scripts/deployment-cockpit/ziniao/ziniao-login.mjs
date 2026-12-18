import {startOptions} from './start-options.mjs';
import {seal,unseal,persist,load,disconnected,retryPolicy} from './recovery.mjs';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFile, writeFile, rename} from 'node:fs/promises';
import {browserListFailure, safeCode} from './ziniao-login-result.mjs';

const base = '/cockpit/shops/ziniao-login';
const origin = 'https://cockpit.aicbec.cn';
const stores = [
  {shop:'Home Monitor_PH', shopId:'618217104', browserId:'16454075724688'},
  {shop:'FortCamHub', shopId:'1936610132', browserId:'27916008884419'}
];
const socketPath = '/run/yz-zn-relay/client.sock';
const owner = process.env.YZ_LOGIN_OWNER?.trim().toLowerCase();
if (!owner) throw Error('缺少负责紫鸟连接的中台管理员');
const page = await readFile(new URL('./ziniao-login.html', import.meta.url));
const js = await readFile(new URL('./ziniao-login-ui.js', import.meta.url));
const signInPage = await readFile(new URL('./ziniao-session.html', import.meta.url));
const sessionJs = await readFile(new URL('./ziniao-session.js', import.meta.url));
const config = '/var/lib/yz-zn-connections/stores.json';
const limits = new Map();
let busy = false;
let progress = null;
function reportProgress(message, state='running') {
  progress = {message, state, at:new Date().toISOString()};
  console.info(JSON.stringify({event:'ziniao_connect_progress',...progress}));
}

function runClient(action, account, options = {}, timeout=125000) {
  const payload = JSON.stringify({action, requestId:randomUUID(), ...account, ...options});
  return new Promise((resolve, reject) => {
    const request = http.request({socketPath, path:'/', method:'POST', headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}}, reply => {
      let data = '';
      reply.setEncoding('utf8');
      reply.on('data', chunk => {data += chunk; if (data.length > 4_000_000) request.destroy(Error('响应超出限制'));});
      reply.on('end', () => {try {resolve(JSON.parse(data));} catch {reject(Error('无有效响应'));}});
      reply.on('error', reject);
    });
    const deadline=setTimeout(()=>request.destroy(Error('客户端超时')),timeout);
    request.once('close',()=>clearTimeout(deadline));
    request.on('error', reject);
    request.end(payload);
  });
}

async function connect(account,only) {
  const list = await runClient('getBrowserList',account);
  const failure = browserListFailure(list);
  if (failure) {
    console.info(JSON.stringify({event:'ziniao_browser_list',code:failure.code,reason:failure.reason}));
    return failure.message;
  }
  console.info(JSON.stringify({event:'ziniao_browser_list',code:'0',reason:'received'}));
  reportProgress('企业登录成功，已收到店铺列表。');
  const targets = stores.filter(s=>!only||only.has(s.shopId)).map(store => ({store,match:list.browserList.find(b=>[b.browserId,b.browserOauth,b.id].some(v=>String(v)===store.browserId))}));
  const missing = targets.filter(t=>!t.match);
  if(missing.length) return '企业登录成功。当前可访问列表未匹配到 '+missing.map(t=>t.store.shop).join('、')+' 的已知紫鸟店铺编号。';
  reportProgress('已找到对应店铺，正在准备紫鸟浏览器。');
  const deadline=Date.now()+300000;
  let core;
  do {
    try {core=await runClient('updateCore',account,{},Math.min(125000,Math.max(1000,deadline-Date.now())));}
    catch {
      reportProgress('紫鸟浏览器内核暂未响应，正在重试。');
      await new Promise(resolve=>setTimeout(resolve,2000));
      continue;
    }
    if(String(core.statusCode)==='0')break;
    if(String(core.statusCode)!=='-10000')return '企业登录成功。紫鸟内核未就绪（返回码 '+safeCode(core.statusCode)+'）。';
    reportProgress('紫鸟正在准备浏览器内核，请保持页面打开。');
    await new Promise(resolve=>setTimeout(resolve,2000));
  }while(Date.now()<deadline);
  if(String(core?.statusCode)!=='0')return '企业登录成功，紫鸟浏览器内核准备超时。请稍后再试。';
  const opened=[], messages=[];
  let existing=[];
  try {existing=JSON.parse(await readFile(config,'utf8'));} catch(e){if(e.code!=='ENOENT') throw e;}
  for(const {store,match} of targets){
    reportProgress('正在打开 '+store.shop+'。');
    const selector=match.browserOauth?{browserOauth:match.browserOauth}:{browserId:store.browserId};
    const result=await runClient('startBrowser',account,startOptions(selector));
    const port=Number(result.debuggingPort);
    if(String(result.statusCode)==='0'&&Number.isInteger(port)&&port>0&&port<65536){
      opened.push({...store,port,openedAt:new Date().toISOString()});
      messages.push(store.shop+' 已打开，等待卖家身份和报表核对。');
      const next=[...existing.filter(s=>!opened.some(o=>o.shopId===s.shopId)),...opened];
      const tmp=config+'.'+randomUUID();await writeFile(tmp,JSON.stringify(next),{mode:0o600});await rename(tmp,config);
    }else messages.push(store.shop+' 未打开（返回码 '+safeCode(result.statusCode)+'）。');
  }
  return {message:messages.join('\n'),state:opened.length===targets.length?'connected':'incomplete'};
}
const directory='/var/lib/yz-zn-connections';
const vault=directory+'/recovery.json';
const key=await readFile(process.env.CREDENTIALS_DIRECTORY+'/zn-recovery');
if(key.length!==32)throw Error('恢复密钥不可用');
let settings=await load(vault,{paused:true});
const signals=async()=>Object.fromEntries(await Promise.all(stores.map(async s=>[s.shopId,await load(directory+'/sync-'+s.shopId+'.json')])));
async function save(next){
 await persist(vault,next);settings=next;
}
async function recover(){
 if(busy||settings.paused||!settings.data||Date.now()<settings.next)return;
 const current=await load(config,[]);
 const offline=disconnected(current,await signals(),Date.now());
 if(busy||!offline.length||settings.paused||Date.now()<settings.next)return;
 busy=true;
 let policy;
 try{
  const account=unseal(settings.data,key,owner);
  const status=await connect(account,new Set(offline.map(s=>s.shopId)));
  const success=status?.state==='connected';
  policy=retryPolicy(settings,Date.now(),success,typeof status==='string'&&status.startsWith('紫鸟未返回店铺列表'));
  reportProgress(success?'已重新打开断开的店铺，等待定时采集核实费用。':policy.paused?'自动恢复已暂停，请核对紫鸟登录。':'店铺尚未恢复，将稍后重试。','idle');
 }catch{
  policy=retryPolicy(settings,Date.now(),false);
  reportProgress(policy.paused?'自动恢复已暂停，请核对紫鸟登录。':'紫鸟暂未响应，将稍后重试。','idle');
 }finally{
  try{await save({...settings,...policy});}catch{settings.paused=true;}
  busy=false;
 }
}
setInterval(()=>void recover().catch(()=>console.warn('无法核对恢复状态')),30000).unref();

const server=http.createServer(async(req,res)=>{
  const send=(code,data,type='application/json; charset=utf-8')=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});res.end(Buffer.isBuffer(data)?data:JSON.stringify(typeof data==='string'?{message:data}:data));};
  try{
    if(req.method==='GET' && req.url===base+'/session.js') {
      return send(200,sessionJs,'text/javascript; charset=utf-8');
    }
    const allowed=req.method==='GET'&&(req.url===base||(req.url===base+'/ui.js?v=5'||req.url===base+'/ui.js'||req.url===base+'/ui.js?v=2'||req.url===base+'/ui.js?v=3'||req.url===base+'/ui.js?v=4')||req.url===base+'/progress')||req.method==='POST'&&[base+'/connect',base+'/pause'].includes(req.url);
    if(!allowed)return send(404,'未找到入口');
    if(req.method==='POST'&&(req.headers.origin!==origin||req.headers['content-type']?.split(';')[0]!=='application/json'))return send(403,'请从中台登录页提交');
    const cookie=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('yz_session='));
    const needsSignIn=()=>req.method==='GET' && req.url===base
      ? send(401,signInPage,'text/html; charset=utf-8')
      : send(401,'请先登录经营驾驶舱');
    if(!cookie)return needsSignIn();
    const auth=await fetch('http://127.0.0.1:4100/api/v1/auth/me',{headers:{cookie},redirect:'error',signal:AbortSignal.timeout(5000)});
    if(auth.status===401)return needsSignIn();
    if(!auth.ok)return send(503,'中台暂时无法核对登录状态，请稍后再试。');
    const user=await auth.json();
    if(user.role!=='ADMIN'||user.email?.toLowerCase()!==owner)return send(403,'仅公司指定的中台管理员可以连接紫鸟');
    if(req.method==='GET'&&req.url===base+'/progress'){
      const status=await signals();
      return send(200,{busy,...progress,enabled:!!settings.data&&!settings.paused,shops:stores.map(s=>({name:s.shop,state:status[s.shopId]?.state,at:status[s.shopId]?.at}))});
    }
    if(req.method==='GET')return send(200,req.url===base?page:js,req.url===base?'text/html; charset=utf-8':'text/javascript; charset=utf-8');
    if(busy)return send(409,'已有连接正在处理');
    if(req.url===base+'/pause'){
      busy=true;
      try{await save({...settings,paused:true});reportProgress('已暂停自动恢复，当前店铺窗口不受影响。','idle');return send(200,{ok:true});}
      finally{busy=false;}
    }
    let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>8192)return send(413,'输入太长');chunks.push(chunk);}let raw=Buffer.concat(chunks).toString('utf8');
    let input;try{input=JSON.parse(raw);}catch{return send(400,'输入格式无效');}
    const remember=input?.remember==='yes';
    if(input&&typeof input==='object')delete input.remember;
    if(!input||!['company','username','password'].every(k=>typeof input[k]==='string'&&input[k].length>0&&input[k].length<=(k==='password'?512:160))||Object.keys(input).length!==3)return send(400,'请填写企业名称、用户名和密码');
    input.company=input.company.trim();
    input.username=input.username.trim();
    if(!input.company || !input.username)return send(400,'请填写紫鸟企业名称和用户名');
    if(busy)return send(409,'已有连接正在处理');
    const now=Date.now(),recent=(limits.get(owner)||[]).filter(t=>t>now-300000);
    if(recent.length>=3)return send(429,'请稍后再试');
    limits.set(owner,[...recent,now]);busy=true;
    try{
      reportProgress('正在验证紫鸟企业账号。');
      const result=await connect(input);
      if(typeof result!=='string'){
        const data=remember?seal(input,key,owner):undefined;
        await save({data,paused:!remember,failures:0,next:Date.now()+120000});
      }
      const status=typeof result==='string'?{message:result,state:'incomplete'}:result;
      reportProgress(status.message,status.state);
      return send(200,status);
    }catch{
      const message=(progress?.message||'紫鸟连接未完成')+' 服务器未收到下一步响应。';
      reportProgress(message,'incomplete');
      return send(503,message);
    }finally{busy=false;input=null;raw='';}
  }catch{return send(503,'服务器尚未取得完整的紫鸟响应，请先核对连接状态。');}
});
server.listen(Number(process.env.YZ_LOGIN_PORT || 4189),'127.0.0.1');
