import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {resolve as resolvePath,dirname} from 'node:path';
import {collectMeta} from './collect-seller-costs.mjs';
const args=process.argv.slice(2),configFile=args[args.indexOf('--config')+1];if(!args.includes('--config')||!configFile)throw Error('缺少本机私有采集配置');
const config=JSON.parse(await readFile(resolvePath(configFile),'utf8'));
if(config.ssh?.host!=='121.196.45.255'||config.ssh?.user!=='root'||!config.ssh?.password)throw Error('驾驶舱SSH配置无效');
const quoteShell=s=>"'"+s.replaceAll("'", "'\\''")+"'";
const nodeCommand="cd /opt/yz-cockpit/current && /opt/yz-cockpit/runtime/node-v22.22.2-linux-x64/bin/node --env-file=/etc/yz-cockpit/app.env -e ";
const remote=nodeCommand+quoteShell("process.setgid(\"yz-cockpit\");process.setuid(\"yz-cockpit\");let text=\"\";process.stdin.on(\"data\",x=>text+=x);process.stdin.on(\"end\",()=>{try{const b=JSON.parse(text);if(b.identity?.code!==0||String(b.identity?.data?.shop_id)!==b.shopId||b.identity?.data?.shop_region!==\"PH\")throw Error(\"店铺身份不一致\");const m=require(\"./api/dist/cockpit-cost-ingestion\");const rows=m.metaObservations(b.shopId,b.currency,b.from,b.to,b.report,b.collectedAt);if(b.wallet)rows.push(m.pasObservations(b.shopId,b.currency,b.from,b.to,b.wallet,b.collectedAt,b.catalog,b.snapshots));console.log(JSON.stringify(m.saveCostObservations(rows)));}catch(e){console.error(e.message);process.exitCode=1}})");
const controlPath=resolvePath(dirname(configFile),'sync-ssh.sock');
function ensureSSH(){
 try{execFileSync('ssh',['-S',controlPath,'-O','check','root@121.196.45.255'],{stdio:'ignore'});return;}catch{}
 const r=spawnSync('sshpass',['-e','ssh','-MNf','-S',controlPath,'-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=15','-o','ControlPersist=600','-o','ServerAliveInterval=30','root@121.196.45.255'],{env:{...process.env,SSHPASS:config.ssh.password},stdio:['ignore','pipe','pipe'],encoding:'utf8'});
 if(r.status!==0)throw Error('无法建立驾驶舱同步连接：'+(r.stderr||'').slice(0,300));
}
function sshJSON(command,bundle){return new Promise((resolve,reject)=>{
 const child=spawn('ssh',['-S',controlPath,'-o','BatchMode=yes','-o','ConnectTimeout=15','root@121.196.45.255',command],{stdio:['pipe','pipe','pipe']});let out='',error='';child.stdout.on('data',x=>out+=x);child.stderr.on('data',x=>error+=x);child.on('error',reject);child.on('close',code=>code===0?resolve(JSON.parse(out)):reject(Error('驾驶舱同步失败：'+error.slice(0,500))));child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(bundle));
 });}
function portFor(store){
 const processes=execFileSync('ps',['-axo','pid=,command='],{encoding:'utf8'}).split('\n');
 const item=processes.find(l=>l.includes('/Contents/MacOS/ziniaobrowser')&&!l.includes('--type=')&&l.includes('chrome_'+store.storeId));
 if(!item)throw Error('对应紫鸟店铺未打开');
 const pid=item.trim().split(/\s+/)[0],connections=execFileSync('lsof',['-nP','-a','-p',pid,'-iTCP','-sTCP:LISTEN'],{encoding:'utf8'});
 const ports=[...connections.matchAll(/127\.0\.0\.1:(\d+)\s/g)].map(x=>Number(x[1]));return ports;
}
const date=d=>d.toISOString().slice(0,10);
const requestCommand=nodeCommand+quoteShell("process.setgid(\"yz-cockpit\");process.setuid(\"yz-cockpit\");console.log(JSON.stringify(require(\"./api/dist/cockpit-cost-ingestion\").pendingCostQueries()))");
async function tick(){ensureSSH();const results=[];const queued=await sshJSON(requestCommand,{});const now=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Manila'})),year=now.getFullYear(),month=now.getMonth();const current={from:`${year}-${String(month+1).padStart(2,'0')}-01`,to:`${year}-${String(month+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`};const last={from:date(new Date(Date.UTC(year,month-1,1))),to:date(new Date(Date.UTC(year,month,0)))};
 for(const store of config.stores){let port;try{for(const candidate of portFor(store)){try{const r=await fetch(`http://127.0.0.1:${candidate}/json/version`,{signal:AbortSignal.timeout(2000)});if((await r.json()).Browser){port=candidate;break;}}catch{}}if(!port)throw Error('请用紫鸟自动化模式打开该店铺');
  for(const range of [...new Map([last,current,...queued.filter(r=>r.shopId===store.shopId).map(r=>({from:r.from,to:r.to})),...(args.includes('--backfill')?(store.backfill||[]):[])].map(r=>[r.from+':'+r.to,r])).values()]){
   try{const b=await collectMeta({port,shopId:store.shopId,...range,withWallet:true}),receipt=await sshJSON(remote,b);results.push({shop:store.name,...range,collectedAt:b.collectedAt,expense:b.report.data.expense_local,giftRows:b.wallet?.total??null,giftError:b.walletError||null,...receipt,ok:true});}catch(e){results.push({shop:store.name,...range,ok:false,error:e.message});}
  }
 }catch(e){results.push({shop:store.name,ok:false,error:e.message});}}
 const status={at:new Date().toISOString(),results};const statusFile=resolvePath(dirname(configFile),'cost-sync-status.json');await writeFile(statusFile,JSON.stringify(status,null,2),{mode:0o600});console.log(JSON.stringify(status));return results.every(r=>r.ok);
}
do{const ok=await tick();if(!args.includes('--watch')){if(!ok)process.exitCode=1;break;}await new Promise(r=>setTimeout(r,Math.max(60,config.intervalSeconds||600)*1000));}while(true);
