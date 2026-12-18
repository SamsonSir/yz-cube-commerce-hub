import {spawn,type ChildProcess} from 'node:child_process';
import {mkdirSync,readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
export type SellerInput={action:'click'|'text'|'key'|'scroll'|'reload';x?:number;y?:number;text?:string;key?:string;delta?:number};
export class ServerSellerBrowser{
 private process?:ChildProcess;private socket?:WebSocket;private serial=0;private pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>();private opening?:Promise<void>;
 constructor(private directory:string,private binary:string,private attachedPort?:number){}
 async open(){if(this.socket?.readyState===WebSocket.OPEN)return;if(this.opening)return this.opening;this.opening=this.start().finally(()=>{this.opening=undefined;});return this.opening;}
 private async start(){
  if(this.attachedPort===undefined){
  mkdirSync(this.directory,{recursive:true,mode:0o700});
  if(!existsSync(this.binary))throw Error('服务器费用采集运行环境尚未安装');
  if(!this.process||this.process.exitCode!==null){this.process=spawn(this.binary,['--headless','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+this.directory,'--window-size=1280,900','https://seller.shopee.ph/'],{stdio:'ignore'});this.process.on('error',()=>{});}
  }
  let target:any;
  for(let i=0;i<60;i++){
   try{const port=this.attachedPort??Number(readFileSync(resolve(this.directory,'DevToolsActivePort'),'utf8').split('\n')[0]);if(Number.isInteger(port)&&port>1024&&port<65536){const r=await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(1000),redirect:'error'});const list:any=await r.json();target=list.find((p:any)=>p.type==='page'&&(this.attachedPort===undefined||String(p.url).startsWith('https://seller.shopee.ph/')));if(target){const u=new URL(target.webSocketDebuggerUrl);if(u.protocol!=='ws:'||u.hostname!=='127.0.0.1'||Number(u.port)!==port||u.username||u.password){target=undefined;throw Error('不允许远程调试地址');}break;}}}catch{}
   if(this.process&&this.process.exitCode!==null)throw Error('服务器费用浏览器启动失败');await new Promise(r=>setTimeout(r,200));
   if(this.attachedPort!==undefined&&!target)await new Promise(r=>setTimeout(r,200));
  }
  if(!target)throw Error('服务器费用浏览器连接超时');
  const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise<void>((ok,bad)=>{ws.onopen=()=>ok();ws.onerror=()=>bad(Error('费用浏览器连接失败'));});this.socket=ws;
  ws.onmessage=e=>{const m=JSON.parse(String(e.data));const p=this.pending.get(m.id);if(p){clearTimeout(p.timer);this.pending.delete(m.id);m.error?p.reject(Error('费用浏览器操作失败')):p.resolve(m.result);}};
  ws.onclose=()=>{for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(Error('费用浏览器连接中断'));}this.pending.clear();};
  if(this.attachedPort!==undefined)return;
  await this.call('Page.enable');await this.call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
 }
 private call(method:string,params:Record<string,unknown>={}):Promise<any>{return new Promise((ok,bad)=>{if(this.socket?.readyState!==WebSocket.OPEN)return bad(Error('费用浏览器未连接'));const id=++this.serial,timer=setTimeout(()=>{this.pending.delete(id);bad(Error('费用浏览器读取超时'));},30000);this.pending.set(id,{resolve:ok,reject:bad,timer});this.socket.send(JSON.stringify({id,method,params}));});}
 private async evaluate(expression:string){const r=await this.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error('卖家页面读取未成功，请检查登录状态');return r.result?.value;}
 async read(path:string,body?:Record<string,unknown>){
  if(!/^\/api\/(selleraccount\/shop_info\/|selleradmin\/v1\/report\/account\/list(?:\?|$)|pas\/v1\/(transaction_history\/get\/|wallet\/(?:list_free_ads_credit|get)\/))/.test(path)||path.includes('://'))throw Error('只允许已核对的费用只读接口');
  await this.open();const r=await this.evaluate(`(async()=>{if(location.origin!=='https://seller.shopee.ph')return {loginRequired:true};const r=await fetch(${JSON.stringify(path)},${JSON.stringify(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:undefined}:{})});let data;try{data=await r.json()}catch{}return {status:r.status,data};})()`);
  if(r?.loginRequired||r?.status!==200||!r.data)throw Error('费用后台登录已失效，请在店铺管理恢复连接');return r.data;
 }
 async screen(){await this.open();const r=await this.call('Page.captureScreenshot',{format:'jpeg',quality:65,fromSurface:true});return {image:'data:image/jpeg;base64,'+r.data,width:1280,height:900};}
 async input(input:SellerInput){
  await this.open();
  if(input.action==='reload'){await this.call('Page.navigate',{url:'https://seller.shopee.ph/'});return;}
  if(input.action==='text'){if(typeof input.text!=='string'||!input.text.length||input.text.length>2000)throw Error('输入内容无效');await this.call('Input.insertText',{text:input.text});return;}
  if(input.action==='key'){const codes:Record<string,number>={Tab:9,Enter:13,Backspace:8,Delete:46,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,Escape:27,SelectAll:65};if(!input.key||!Object.hasOwn(codes,input.key))throw Error('按键不支持');await this.call('Input.dispatchKeyEvent',{type:'keyDown',key:input.key==='SelectAll'?'a':input.key,windowsVirtualKeyCode:codes[input.key],modifiers:input.key==='SelectAll'?2:0});await this.call('Input.dispatchKeyEvent',{type:'keyUp',key:input.key==='SelectAll'?'a':input.key,windowsVirtualKeyCode:codes[input.key],modifiers:input.key==='SelectAll'?2:0});return;}
  if(!Number.isFinite(input.x)||!Number.isFinite(input.y)||input.x!<0||input.x!>1280||input.y!<0||input.y!>900)throw Error('点击位置无效');
  if(input.action==='click'){await this.call('Input.dispatchMouseEvent',{type:'mousePressed',x:input.x,y:input.y,button:'left',clickCount:1});await this.call('Input.dispatchMouseEvent',{type:'mouseReleased',x:input.x,y:input.y,button:'left',clickCount:1});return;}
  if(input.action==='scroll'&&typeof input.delta==='number'&&Math.abs(input.delta)<=900){await this.call('Input.dispatchMouseEvent',{type:'mouseWheel',x:input.x,y:input.y,deltaX:0,deltaY:input.delta});return;}
  throw Error('费用连接操作不支持');
 }
 close(){this.socket?.close();this.process?.kill('SIGTERM');}
}
