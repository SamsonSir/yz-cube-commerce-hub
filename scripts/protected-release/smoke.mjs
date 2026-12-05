// Owner-side verification only. This file is not included in the delivered archive.
import {spawn,spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,symlinkSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createRequire} from 'node:module';
import {randomBytes,scryptSync} from 'node:crypto';
const root=resolve(import.meta.dirname,'../..'),archive=resolve(process.argv[2]||''),work=resolve(process.argv[3]||'');
if(!archive.endsWith('.tar.gz')||!process.argv[3])throw Error('Pass archive and task scratch directory');
mkdirSync(work,{recursive:true});const unpack=spawnSync('tar',['-xzf',archive,'-C',work]);if(unpack.status!==0)throw Error('Cannot unpack archive');
const packageRoot=resolve(work,archive.split('/').at(-1).replace(/\.tar\.gz$/,''));
const manifest=JSON.parse(readFileSync(resolve(packageRoot,'package.json'),'utf8'));
const requireApi=createRequire(resolve(root,'apps/api/package.json')),requireWeb=createRequire(resolve(root,'apps/console/package.json'));
const modules=resolve(packageRoot,'node_modules');mkdirSync(modules,{recursive:true});
for(const name of Object.keys(manifest.dependencies)){
 let file;try{file=requireApi.resolve(name+'/package.json');}catch{try{file=requireApi.resolve(name);}catch{try{file=requireWeb.resolve(name+'/package.json');}catch{file=requireWeb.resolve(name);}}}
 let dir=dirname(file);for(let i=0;i<15;i++){const manifest=resolve(dir,'package.json');if(existsSync(manifest)&&JSON.parse(readFileSync(manifest,'utf8')).name===name)break;dir=dirname(dir);}
 const target=resolve(modules,name);mkdirSync(dirname(target),{recursive:true});if(!existsSync(target))symlinkSync(dir,target,'dir');
}
const raw=readFileSync(resolve(root,'.env.local'),'utf8'),db=new URL(raw.match(/^DATABASE_URL=(.+)$/m)[1].trim());
if(db.hostname!=='127.0.0.1')throw Error('Smoke test requires local PostgreSQL');
const dbName='yz_commerce_hub_release_smoke',pg=process.env.PG_BIN||'/opt/homebrew/opt/postgresql@16/bin';
const pgEnv={...process.env,PGPASSWORD:decodeURIComponent(db.password)},pgArgs=['-h',db.hostname,'-p',db.port,'-U',decodeURIComponent(db.username)];
const check=spawnSync(resolve(pg,'psql'),[...pgArgs,'-d','postgres','-Atc',`SELECT 1 FROM pg_database WHERE datname='${dbName}'`],{env:pgEnv,encoding:'utf8'});if(check.status!==0)throw Error('Local DB unavailable');
if(check.stdout.trim()!=='1'&&spawnSync(resolve(pg,'createdb'),[...pgArgs,dbName],{env:pgEnv}).status!==0)throw Error('Cannot create isolated smoke DB');
db.pathname='/'+dbName;
const password=randomBytes(24).toString('hex'),salt=randomBytes(16).toString('hex'),env={...process.env,NODE_ENV:'production',DATABASE_URL:db.toString(),TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ADMIN_EMAIL:'protected-smoke-'+randomBytes(4).toString('hex')+'@local.test',ADMIN_PASSWORD_HASH:`${salt}:${scryptSync(password,salt,64).toString('hex')}`,WEB_ORIGIN:'https://protected-smoke.invalid',PUBLIC_API_ORIGIN:'https://protected-smoke.invalid',SHOPEE_APPS_FILE:resolve(work,'empty-apps.json'),API_PORT:'4210',LISTING_DATA_DIR:resolve(work,'listing'),LOCALIZATION_DATA_DIR:resolve(work,'localization'),VIDEO_SETTINGS_DATA_DIR:resolve(work,'video'),VIDEO_JOBS_FILE:resolve(work,'video-jobs.json')};
writeFileSync(env.SHOPEE_APPS_FILE,'[]');
const migration=spawnSync(process.execPath,[requireApi.resolve('prisma/package.json').replace(/package\.json$/,'build/index.js'),'migrate','deploy','--schema',resolve(packageRoot,'api/prisma/schema.prisma')],{cwd:packageRoot,env,encoding:'utf8'});if(migration.status!==0)throw Error('Isolated smoke migration failed');
let logs='';const children=[];const start=(args,cwd)=>{const p=spawn(process.execPath,args,{cwd,env,stdio:['ignore','pipe','pipe']});p.stdout.on('data',c=>logs+=c);p.stderr.on('data',c=>logs+=c);children.push(p);return p;};
try{
 start(['api/dist/main.js'],packageRoot);
 start([resolve(modules,'next/dist/bin/next'),'start','--hostname','127.0.0.1','--port','3210'],resolve(packageRoot,'web'));
 const wait=async url=>{for(let i=0;i<100;i++){try{const r=await fetch(url);if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Protected runtime failed to start');};
 await Promise.all([wait('http://127.0.0.1:4210/api/v1/health'),wait('http://127.0.0.1:3210/login')]);
 const login=await fetch('http://127.0.0.1:4210/api/v1/auth/login',{method:'POST',headers:{Origin:env.WEB_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({email:env.ADMIN_EMAIL,password})});if(!login.ok)throw Error('Protected login failed');
 const cookie=login.headers.getSetCookie().find(c=>c.startsWith('yz_session='))?.split(';')[0];
 if((await fetch('http://127.0.0.1:4210/api/v1/shops',{headers:{Cookie:cookie}})).status!==200)throw Error('Protected shops route failed');
 const routes=['/developer','/tools/selection','/tools/listing','/tools/localization','/tools/short-video','/settings/ai'];
 for(const route of routes)if((await fetch('http://127.0.0.1:3210'+route)).status!==200)throw Error('Protected UI failed: '+route);
 if((await fetch('http://127.0.0.1:4210/api/v1/shops')).status!==401)throw Error('Production auth boundary changed');
 const report={archive,isolatedDatabase:dbName,protectedApiLogin:true,protectedShopList:true,unauthorizedBlocked:true,pages:routes,dependencyMode:'same-host installed runtime dependencies linked into extracted scratch; Linux native installation not exercised'};
 writeFileSync(resolve(root,'.agent/runtime/evidence/protected-release-smoke.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));if(process.env.PROTECTED_SMOKE_HOLD==='true'){process.on('SIGTERM',()=>{for(const p of children)p.kill('SIGTERM');process.exit(0);});await new Promise(()=>{});}
}catch(e){console.error(logs.slice(-4000));throw e;}finally{for(const p of children)p.kill('SIGTERM');}
