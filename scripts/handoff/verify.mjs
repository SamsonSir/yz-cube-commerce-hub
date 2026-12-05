// Private owner-side verification. Never included in the customer package.
import {readFileSync,writeFileSync,mkdirSync,cpSync,existsSync,symlinkSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {spawn,spawnSync} from 'node:child_process';
import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
const root=resolve(import.meta.dirname,'../..');process.chdir(root);const bundle=resolve(process.argv[2]||'');if(!existsSync(resolve(bundle,'migration-data/manifest.json')))throw Error('指定完整私有交付包目录');
// Real encrypted configuration is kept in this private formal validation directory, not scratch.
const work=resolve('.local/handoff-validation',new Date().toISOString().replace(/[:.]/g,'-'));mkdirSync(work,{recursive:true,mode:0o700});
const runtime=resolve(work,'runtime');mkdirSync(runtime,{mode:0o700});cpSync(resolve(bundle,'api'),resolve(runtime,'api'),{recursive:true});cpSync(resolve(bundle,'package.json'),resolve(runtime,'package.json'));
const req=createRequire(resolve(root,'apps/api/package.json')),web=createRequire(resolve(root,'apps/console/package.json')),modules=resolve(runtime,'node_modules');mkdirSync(modules);
for(const name of Object.keys(JSON.parse(readFileSync(resolve(runtime,'package.json'),'utf8')).dependencies)){
 let file;try{file=req.resolve(name+'/package.json');}catch{try{file=req.resolve(name);}catch{try{file=web.resolve(name+'/package.json');}catch{file=web.resolve(name);}}}
 let dir=dirname(file);for(let i=0;i<15;i++){if(existsSync(resolve(dir,'package.json'))&&JSON.parse(readFileSync(resolve(dir,'package.json'),'utf8')).name===name)break;dir=dirname(dir);}const target=resolve(modules,name);mkdirSync(dirname(target),{recursive:true});symlinkSync(dir,target,'dir');
}
const {importResources}=await import(pathToFileURL(resolve(bundle,'migration.mjs')).href);const boot=JSON.parse(readFileSync(resolve(bundle,'migration-data/bootstrap-admin.json'),'utf8'));
const text=readFileSync('.local/shared-login.txt','utf8'),password=text.match(/密码[：:]\s*(\S+)/)?.[1];const [salt,encoded]=boot.passwordHash.split(':');if(!password||!timingSafeEqual(scryptSync(password,salt,64),Buffer.from(encoded,'hex')))throw Error('账号迁移哈希不匹配');
const data=resolve(work,'data');const imported=importResources(resolve(bundle,'migration-data'),data,boot.email);const repeated=importResources(resolve(bundle,'migration-data'),data,boot.email);if(repeated.copied!==0)throw Error('迁移不是幂等的');
const raw=readFileSync('.env.local','utf8'),db=new URL(raw.match(/^DATABASE_URL=(.+)$/m)[1].trim());if(db.hostname!=='127.0.0.1')throw Error('仅允许本地验证数据库');
const pg=process.env.PG_BIN||'/opt/homebrew/opt/postgresql@16/bin',name='yz_commerce_hub_handoff_smoke',pgEnv={...process.env,PGPASSWORD:decodeURIComponent(db.password)},args=['-h',db.hostname,'-p',db.port,'-U',decodeURIComponent(db.username)];
const check=spawnSync(resolve(pg,'psql'),[...args,'-d','postgres','-Atc',`SELECT 1 FROM pg_database WHERE datname='${name}'`],{env:pgEnv,encoding:'utf8'});if(check.status!==0)throw Error('本地数据库不可用');if(check.stdout.trim()!=='1'&&spawnSync(resolve(pg,'createdb'),[...args,name],{env:pgEnv}).status!==0)throw Error('无法建立独立验证数据库');db.pathname='/'+name;
const apps=resolve(work,'empty-apps.json');writeFileSync(apps,'[]',{mode:0o600});
const env={...process.env,NODE_ENV:'production',DATABASE_URL:db.toString(),TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ADMIN_EMAIL:boot.email,ADMIN_PASSWORD_HASH:boot.passwordHash,WEB_ORIGIN:'https://handoff-test.invalid',PUBLIC_API_ORIGIN:'https://handoff-test.invalid',SHOPEE_APPS_FILE:apps,API_PORT:'4212',LISTING_DATA_DIR:resolve(data,'listing'),LOCALIZATION_DATA_DIR:resolve(data,'localization'),VIDEO_SETTINGS_DATA_DIR:resolve(data,'short-video-settings'),VIDEO_JOBS_FILE:resolve(work,'empty-video-jobs.json'),FASTMOSS_DATA_DIR:resolve(data,'fastmoss')};
const migrated=spawnSync(process.execPath,[req.resolve('prisma/package.json').replace(/package\.json$/,'build/index.js'),'migrate','deploy','--schema',resolve(runtime,'api/prisma/schema.prisma')],{cwd:runtime,env,encoding:'utf8'});if(migrated.status!==0)throw Error('验证数据库迁移失败');
let log='';const server=spawn(process.execPath,['api/dist/main.js'],{cwd:runtime,env,stdio:['ignore','pipe','pipe']});server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c);
try{
 for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:4212/api/v1/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 const login=await fetch('http://127.0.0.1:4212/api/v1/auth/login',{method:'POST',headers:{Origin:env.WEB_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({email:boot.email,password})});if(!login.ok)throw Error('原账号密码登录失败');const cookie=login.headers.getSetCookie().find(c=>c.startsWith('yz_session='))?.split(';')[0];
 const get=async path=>{const res=await fetch('http://127.0.0.1:4212/api/v1'+path,{headers:{Cookie:cookie}});if(!res.ok)throw Error('迁移后接口失败：'+path);return res;};
 const jobs=await (await get('/listing/jobs')).json(),sources=await (await get('/localization/sources')).json(),drafts=await (await get('/localization/drafts')).json(),ai=await (await get('/settings/ai')).json(),video=await (await get('/settings/ai/video')).json();
 let downloadedGroups=0;for(const job of jobs){const bytes=Buffer.from(await (await get(`/listing/jobs/${job.id}/download`)).arrayBuffer());if(bytes[0]!==0x50||bytes[1]!==0x4b)throw Error('组图下载失败');downloadedGroups++;}
 const expected=JSON.parse(readFileSync(resolve(bundle,'migration-data/manifest.json'),'utf8')).counts;const datasets=await (await get('/localization/selection/datasets')).json();if(jobs.length!==expected.visibleListingGroups||drafts.length!==13||sources.length!==21||datasets.length!==3)throw Error('迁移后数据数量不一致：'+JSON.stringify({jobs:jobs.length,drafts:drafts.length,sources:sources.length}));
 if(!ai.image?.hasKey||!ai.planner?.hasKey||!video.hasKey||!video.hasOssAccessKeyId||!video.hasOssAccessKeySecret)throw Error('迁移后AI或OSS配置缺失');
 const report={originalLoginWorks:true,visibleListingGroups:jobs.length,archivedListingGroups:expected.listingGroups,fastmossDatasets:datasets.length,groupDownloads:downloadedGroups,productSources:sources.length,productDrafts:drafts.length,imageApiKeyRestored:ai.image?.hasKey===true,plannerApiKeyRestored:ai.planner?.hasKey===true,videoApiKeyRestored:video.hasKey===true,videoStorageCredentialsRestored:video.hasOssAccessKeyId===true&&video.hasOssAccessKeySecret===true,idempotent:true,validationDirectory:work,externalPaidCalls:false};
 mkdirSync('.agent/runtime/evidence',{recursive:true});writeFileSync('.agent/runtime/evidence/handoff-migration-verification.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}catch(e){console.error(log.slice(-2000));throw e;}finally{server.kill('SIGTERM');}
