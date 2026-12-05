import {existsSync,readFileSync,writeFileSync,mkdirSync,copyFileSync,cpSync,readdirSync,chmodSync,renameSync} from 'node:fs';
import {resolve,dirname,basename,relative} from 'node:path';
import {createHash,randomBytes,scryptSync} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {configurationSummary,digest} from './handoff/migration.mjs';
import {auditRelease,filesUnder,protectJavaScript} from './protected-release/lib.mjs';
const root=resolve(import.meta.dirname,'..');process.chdir(root);
const releases=resolve('output/protected-releases');
const latest=readdirSync(releases).filter(n=>existsSync(resolve(releases,n,'release-manifest.json'))).sort().at(-1);
const base=resolve(process.argv[2]||resolve(releases,latest||'missing'));
if(!existsSync(resolve(base,'release-manifest.json')))throw Error('请指定已验证的混淆程序目录');auditRelease(base);
const recorded=JSON.parse(readFileSync(resolve(base,'release-manifest.json'),'utf8'));for(const f of recorded.files)if(digest(readFileSync(resolve(base,f.path)))!==f.sha256)throw Error('混淆程序校验失败');
const parent=resolve('output/private-handoffs');mkdirSync(parent,{recursive:true,mode:0o700});chmodSync(parent,0o700);
const name='yz-cube-tools-complete-'+new Date().toISOString().replace(/[:.]/g,'-'),stage=resolve(parent,'.building-'+name),destination=resolve(parent,name);mkdirSync(stage,{mode:0o700});cpSync(base,stage,{recursive:true});
const seed=resolve(stage,'migration-data');mkdirSync(seed,{mode:0o700});const files=[];let sourceOwner='';
const counts={listingGroups:0,visibleListingGroups:0,deletedListingGroups:0,listingImages:0,fastmossDatasets:0,productSources:0,productDrafts:0,publishingHistory:0,localizationAssets:0,videoFiles:0};
function ownerOf(x){if(Array.isArray(x)){x.forEach(ownerOf);return;}if(x&&typeof x==='object'){if(x.owner){if(sourceOwner&&sourceOwner!==x.owner)throw Error('发现多个资料所有者，需要明确迁移归属');sourceOwner=x.owner;}Object.values(x).forEach(ownerOf);}}
function add(source,target){const bytes=readFileSync(source);if(target.endsWith('.json'))ownerOf(JSON.parse(bytes.toString()));const dest=resolve(seed,target);mkdirSync(dirname(dest),{recursive:true,mode:0o700});copyFileSync(source,dest);chmodSync(dest,0o600);files.push({path:target,sha256:digest(bytes),bytes:bytes.length});}
const listing=resolve('.local/listing');const images=new Set();
for(const file of readdirSync(resolve(listing,'jobs')).filter(n=>n.endsWith('.json'))){const path=resolve(listing,'jobs',file),job=JSON.parse(readFileSync(path,'utf8'));if(!['done','partial','failed'].includes(job.status))throw Error('尚有生图任务进行中，请完成或停止后打包');add(path,'listing/jobs/'+file);counts.listingGroups++;if(job.deletedAt)counts.deletedListingGroups++;else counts.visibleListingGroups++;
 for(const slot of job.slots||[]){if(!slot.file)continue;if(basename(slot.file)!==slot.file||!slot.file.match(/\.(png|jpe?g|webp)$/i))throw Error('生图资源路径无效');images.add(slot.file);}}
for(const file of images){add(resolve(listing,'images',file),'listing/images/'+file);counts.listingImages++;}
for(const [folder,counter] of [['sources','productSources'],['drafts','productDrafts'],['tasks','publishingHistory'],['assets','localizationAssets'],['listing-source-analysis',null]]){
 const directory=resolve('.local/localization',folder);if(!existsSync(directory))continue;
 for(const file of readdirSync(directory).filter(n=>n.endsWith('.json'))){const path=resolve(directory,file);if(folder==='tasks'&&!['succeeded','failed'].includes(JSON.parse(readFileSync(path,'utf8')).status))throw Error('尚有发布任务进行中，不能迁移');add(path,'localization/'+folder+'/'+file);if(counter)counts[counter]++;}}
for(const file of readdirSync('fastmoss').filter(n=>n.endsWith('.xlsx'))){add(resolve('fastmoss',file),'fastmoss/'+file);counts.fastmossDatasets++;}
const configs={};for(const [local,target] of [['.local/listing','listing'],['.local/short-video-settings','short-video-settings']]){const path=resolve(local);if(existsSync(resolve(path,'config.enc'))){configs[target]=configurationSummary(readFileSync(resolve(path,'config.enc')),readFileSync(resolve(path,'encryption.key')));for(const file of ['config.enc','encryption.key'])add(resolve(path,file),target+'/'+file);}}
const integrationSource=resolve('.local/localization-integration/simulation-client-20261113.json');
if(!existsSync(integrationSource))throw Error('缺少原仿真平台正式鉴权配置，不能生成完整迁移包');
const clients=JSON.parse(readFileSync(integrationSource,'utf8'));
if(!Array.isArray(clients)||clients.length!==1||clients[0].id!=='simulation-main'||clients[0].ownerEmail!==sourceOwner||!clients[0].enabled||!/^[a-f0-9]{64}$/.test(clients[0].tokenSha256))throw Error('原仿真平台配置校验失败');
add(integrationSource,'integration/clients.json');configs.integration={clientId:clients[0].id,originalTokenPreserved:true};
const login=readFileSync('.local/shared-login.txt','utf8'),email=login.match(/账号[：:]\s*(\S+)/)?.[1],password=login.match(/密码[：:]\s*(\S+)/)?.[1];if(!email||!password||email!==sourceOwner)throw Error('本地登录与资源归属不一致，请先核对');
const salt=randomBytes(16).toString('hex');writeFileSync(resolve(seed,'bootstrap-admin.json'),JSON.stringify({email,passwordHash:`${salt}:${scryptSync(password,salt,64).toString('hex')}`}),{mode:0o600});
writeFileSync(resolve(seed,'manifest.json'),JSON.stringify({schema:1,createdAt:new Date().toISOString(),sourceOwner,counts,configs,files,notes:['仅本地存档，不是旧服务器全量备份','无可恢复的真实Shopee Token或App密钥','历史店铺ID仅作历史引用，新环境需重新授权并选择目标店铺','视频任务和本地成品视频未找到','外链图片仍依赖原地址，未复制外链文件']},null,2),{mode:0o600});
for(const file of ['setup.mjs','migration.mjs'])writeFileSync(resolve(stage,file),protectJavaScript(readFileSync(resolve('scripts/handoff',file),'utf8')),{mode:0o600});
writeFileSync(resolve(stage,'README.md'),readFileSync('scripts/handoff/README.md'));
const manifest={...recorded,createdAt:new Date().toISOString(),privateMigrationBundle:true,counts,files:filesUnder(stage).filter(p=>p!==resolve(stage,'release-manifest.json')).map(p=>({path:relative(stage,p),sha256:digest(readFileSync(p))}))};
writeFileSync(resolve(stage,'release-manifest.json'),JSON.stringify(manifest,null,2),{mode:0o600});
if(filesUnder(stage).some(p=>p.endsWith('.map')||/\.(ts|tsx)$/.test(p)))throw Error('交付包包含源代码或source map');
if(filesUnder(stage).some(p=>readFileSync(p).includes(Buffer.from(password))))throw Error('交付包不允许包含明文登录密码');
renameSync(stage,destination);const archive=destination+'.tar.gz';const result=spawnSync('tar',['-czf',archive,'-C',parent,name],{stdio:'inherit'});if(result.status!==0)throw Error('打包失败');chmodSync(archive,0o600);
console.log(JSON.stringify({archive,directory:destination,counts,configs,sha256:digest(readFileSync(archive)),sensitive:true}));
