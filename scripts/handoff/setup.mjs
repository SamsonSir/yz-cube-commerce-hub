import {existsSync,readFileSync,writeFileSync,mkdirSync,chmodSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {importResources} from './migration.mjs';
const root=fileURLToPath(new URL('.',import.meta.url));process.chdir(root);
if(Number(process.versions.node.split('.')[0])<22)throw Error('请先安装 Node.js 22 或更新版本');
if(existsSync('.env'))process.loadEnvFile('.env');
const boot=JSON.parse(readFileSync('migration-data/bootstrap-admin.json','utf8'));
const input=createInterface({input:process.stdin,output:process.stdout});
try{
 const ask=async(key,text)=>process.env[key]||(process.stdin.isTTY?await input.question(text):'');
 const domain=await ask('WEB_ORIGIN','访问域名（完整 https:// 地址）：'),database=await ask('DATABASE_URL','PostgreSQL 连接串（建议预先写入 .env）：');
 const origin=new URL(domain);if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error('请填写有效的 HTTPS 域名');
 const db=new URL(database);if(!['postgresql:','postgres:'].includes(db.protocol))throw Error('请填写 PostgreSQL 连接串');
 const dataDir=resolve(process.env.DATA_DIR||'data'),owner=process.env.ADMIN_EMAIL||boot.email;
 importResources(resolve('migration-data'),dataDir,owner,{dryRun:true});
 const env={DATABASE_URL:database,TOKEN_ENCRYPTION_KEY:process.env.TOKEN_ENCRYPTION_KEY||randomBytes(32).toString('base64'),ADMIN_EMAIL:owner,ADMIN_PASSWORD_HASH:process.env.ADMIN_PASSWORD_HASH||boot.passwordHash,WEB_ORIGIN:origin.origin,PUBLIC_API_ORIGIN:process.env.PUBLIC_API_ORIGIN||origin.origin,SHOPEE_APPS_FILE:process.env.SHOPEE_APPS_FILE||resolve(dataDir,'shopee-apps.json'),DATA_DIR:dataDir,LOCALIZATION_INTEGRATIONS_FILE:process.env.LOCALIZATION_INTEGRATIONS_FILE||resolve(dataDir,'integration/clients.json')};
 const quote=v=>'"'+String(v).replaceAll('\\','\\\\').replaceAll('"','\\"')+'"';
 if(!existsSync('.env'))writeFileSync('.env',Object.entries(env).map(([k,v])=>`${k}=${quote(v)}`).join('\n')+'\n',{mode:0o600,flag:'wx'});
 // Existing .env stays intact; unspecified required fields must be explicitly supplied on rerun.
 else{let raw=readFileSync('.env','utf8');for(const [key,value] of Object.entries(env)){const pattern=new RegExp('^'+key+'=(.*)$','m'),match=raw.match(pattern);if(!match)raw+='\n'+key+'='+quote(value);else if(!match[1].trim()||['""',"''"].includes(match[1].trim()))raw=raw.replace(pattern,()=>key+'='+quote(value));}writeFileSync('.env',raw+'\n',{mode:0o600});}
 chmodSync('.env',0o600);mkdirSync(dataDir,{recursive:true,mode:0o700});
 if(!existsSync(env.SHOPEE_APPS_FILE))writeFileSync(env.SHOPEE_APPS_FILE,'[]\n',{mode:0o600,flag:'wx'});
 function run(command,args){const r=spawnSync(command,args,{cwd:root,env:{...process.env,...env},stdio:'inherit',shell:process.platform==='win32'&&command==='npm'});if(r.status!==0)throw Error('部署命令失败，请根据上方日志修正后重跑；不会覆盖不同的业务数据');}
 run('npm',['install','--omit=dev']);run('npm',['run','migrate']);
 const result=importResources(resolve('migration-data'),dataDir,owner);console.log('资源迁移完成：'+JSON.stringify(result));console.log('登录邮箱：'+owner+'；密码沿用本地保存的中台密码。下一步运行 npm start，并配置 HTTPS 反向代理到 127.0.0.1:3100。');
 console.log('Shopee 正式 App 尚需配置，店铺要重新授权。外链图片仍依赖原地址；未调用 AI 接口测试密钥当前有效性。');
}finally{input.close();}
