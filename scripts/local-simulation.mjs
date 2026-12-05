import {spawn,spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,writeFileSync,chmodSync} from 'node:fs';
import {resolve} from 'node:path';
import {randomBytes,scryptSync} from 'node:crypto';
import {createServer} from 'node:net';
import {createShopeeSimulator} from './shopee-simulator.mjs';
const root=resolve(import.meta.dirname,'..');process.chdir(root);
if(process.env.NODE_ENV==='production')throw Error('本地模拟模式禁止在生产环境启动');
for(const port of [3100,4100,4201,4202])await new Promise((ok,fail)=>{const s=createServer();s.once('error',()=>fail(Error(`端口 ${port} 已占用，请先停止当前开发进程`)));s.listen(port,'127.0.0.1',()=>s.close(ok));});
const windows=process.platform==='win32',pnpm=windows?'pnpm.cmd':'pnpm';
const run=(file,args,env=process.env)=>{const r=spawnSync(file,args,{cwd:root,env,stdio:'inherit',shell:windows&&file===pnpm});if(r.status!==0)throw Error('本地模拟初始化失败，请检查上方日志');};
run(pnpm,['install','--frozen-lockfile']);
// Reuse the existing dedicated local PostgreSQL setup without editing its credentials/apps.
run(process.execPath,['scripts/local-setup.mjs']);
const directory=resolve('.local/shop-simulation');mkdirSync(directory,{recursive:true,mode:0o700});chmodSync(directory,0o700);
const configFile=resolve(directory,'config.json');
if(!existsSync(configFile)){const password=randomBytes(32).toString('base64url'),salt=randomBytes(16).toString('hex');writeFileSync(configFile,JSON.stringify({email:'simulation@yz-cube.local',password,passwordHash:`${salt}:${scryptSync(password,salt,64).toString('hex')}`,key:randomBytes(32).toString('hex'),encryptionKey:randomBytes(32).toString('base64')}),{mode:0o600});}
const config=JSON.parse(readFileSync(configFile,'utf8'));
const localEnv=readFileSync('.env.local','utf8'),database=new URL(localEnv.match(/^DATABASE_URL=(.+)$/m)[1].trim());
if(database.hostname!=='127.0.0.1'||database.port!=='55439')throw Error('仅允许使用专用本地 PostgreSQL');
const dbName='yz_commerce_hub_simulation',pgBin=process.env.PG_BIN||'/opt/homebrew/opt/postgresql@16/bin';
const pgEnv={...process.env,PGPASSWORD:decodeURIComponent(database.password)},pgArgs=['-h',database.hostname,'-p',database.port,'-U',decodeURIComponent(database.username)];
const result=spawnSync(resolve(pgBin,'psql'),[...pgArgs,'-d','postgres','-Atc',`SELECT 1 FROM pg_database WHERE datname='${dbName}'`],{env:pgEnv,encoding:'utf8'});
if(result.status!==0)throw Error('无法读取本地数据库状态');
if(result.stdout.trim()!=='1')run(resolve(pgBin,'createdb'),[...pgArgs,dbName],pgEnv);
database.pathname='/'+dbName;
const apps=resolve(directory,'apps.json');writeFileSync(apps,JSON.stringify([{id:'local-simulation',name:'本地模拟 ERP（非真实 App）',environment:'sandbox',partnerId:990001,partnerKey:config.key,baseUrl:'http://127.0.0.1:4202'}]),{mode:0o600});
const env={...process.env,NODE_ENV:'development',LOCAL_SHOP_SIMULATION:'true',COCKPIT_OFFLINE:'true',DATABASE_URL:database.toString(),ADMIN_EMAIL:config.email,ADMIN_PASSWORD_HASH:config.passwordHash,TOKEN_ENCRYPTION_KEY:config.encryptionKey,SHOPEE_APPS_FILE:apps,WEB_ORIGIN:'http://127.0.0.1:4201',PUBLIC_API_ORIGIN:'http://127.0.0.1:4201',API_PORT:'4201',TEAM_API_ORIGIN:'http://127.0.0.1:4201',SIMULATION_ADMIN_EMAIL:config.email,SIMULATION_ADMIN_PASSWORD:config.password,LISTING_DATA_DIR:resolve(directory,'listing'),LOCALIZATION_DATA_DIR:resolve(directory,'localization')};
run(pnpm,['--filter','@yz-cube/api','exec','prisma','migrate','deploy'],env);
run(pnpm,['--filter','@yz-cube/api','build'],env);
const provider=createShopeeSimulator({key:config.key,callbackOrigin:'http://127.0.0.1:4201',stateFile:resolve(directory,'provider-state.json')});await new Promise(r=>provider.listen(4202,'127.0.0.1',r));
const children=[];let stopping=false;
function stop(code=0){if(stopping)return;stopping=true;for(const p of children)p.kill('SIGTERM');provider.close();setTimeout(()=>process.exit(code),800).unref();}
for(const [command,args] of [[process.execPath,['apps/api/dist/main.js']],[pnpm,['dev']]]){const child=spawn(command,args,{cwd:root,env,stdio:'inherit',shell:windows&&command===pnpm});children.push(child);child.on('error',()=>stop(1));child.on('exit',code=>stop(code||0));}
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());
console.log('本地模拟模式：http://127.0.0.1:3100/cockpit/shops；原授权服务4201，模拟Shopee 4202。仅本机监听，不访问生产服务器。');
