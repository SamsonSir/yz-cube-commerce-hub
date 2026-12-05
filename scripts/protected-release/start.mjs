import {spawn} from 'node:child_process';
import {existsSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));process.chdir(root);
if(Number(process.versions.node.split('.')[0])<22)throw Error('需要 Node.js 22 或更新版本');
if(existsSync('.env'))process.loadEnvFile('.env');
// Disallow any development bypass in a delivered release.
const data=resolve(process.env.DATA_DIR||'data');mkdirSync(data,{recursive:true,mode:0o700});
const env={...process.env,NODE_ENV:'production',LOCAL_SHOP_SIMULATION:'false',COCKPIT_OFFLINE:'false',API_PORT:'4100',LISTING_DATA_DIR:resolve(data,'listing'),LOCALIZATION_DATA_DIR:resolve(data,'localization'),VIDEO_JOBS_FILE:resolve(data,'short-video-jobs.json'),VIDEO_SETTINGS_DATA_DIR:resolve(data,'short-video-settings'),FASTMOSS_DATA_DIR:resolve(data,'fastmoss')};
for(const key of ['DATABASE_URL','TOKEN_ENCRYPTION_KEY','ADMIN_EMAIL','ADMIN_PASSWORD_HASH','WEB_ORIGIN','PUBLIC_API_ORIGIN','SHOPEE_APPS_FILE'])if(!env[key])throw Error('缺少服务端配置：'+key);
if(!env.WEB_ORIGIN.startsWith('https://')||!env.PUBLIC_API_ORIGIN.startsWith('https://'))throw Error('正式部署需要 HTTPS 域名');
if(!existsSync(env.SHOPEE_APPS_FILE))throw Error('Shopee App配置文件不存在');
const children=[];let stopping=false;
function stop(code=0){if(stopping)return;stopping=true;for(const child of children)child.kill('SIGTERM');setTimeout(()=>process.exit(code),1000).unref();}
for(const [args,cwd] of [[['api/dist/main.js'],root],[['../node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3100'],resolve(root,'web')]]){const child=spawn(process.execPath,args,{cwd,env,stdio:'inherit'});children.push(child);child.on('error',()=>stop(1));child.on('exit',code=>stop(code||0));}
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());
