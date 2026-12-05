import {readFileSync,existsSync,mkdirSync,writeFileSync,lstatSync,renameSync} from 'node:fs';
import {resolve,dirname,relative,sep} from 'node:path';
import {createHash,createDecipheriv} from 'node:crypto';
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export function configurationSummary(configBytes,key){
 if(key.length!==32)throw Error('迁移配置密钥长度错误');
 const [version,iv,tag,body]=configBytes.toString().split('.');if(version!=='v1')throw Error('迁移配置版本错误');
 const cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64url'));cipher.setAuthTag(Buffer.from(tag,'base64url'));
 const data=JSON.parse(Buffer.concat([cipher.update(Buffer.from(body,'base64url')),cipher.final()]).toString());
 return {readable:true,hasApiKey:!!(data.apiKey||data.planner?.apiKey||data.image?.apiKey),hasStorageCredentials:!!(data.ossAccessKeyId&&data.ossAccessKeySecret)};
}
function owned(value,source,target){if(Array.isArray(value))return value.map(v=>owned(v,source,target));if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,(k==='owner'||k==='ownerEmail')&&v===source?target:owned(v,source,target)]));return value;}
function safe(root,path){if(typeof path!=='string'||!path||path.includes('\\')||path.split('/').some(x=>!x||x==='.'||x==='..'))throw Error('迁移路径无效');const result=resolve(root,path);if(!result.startsWith(resolve(root)+sep))throw Error('迁移路径超出目录');let walk=result;while(walk!==resolve(root)){if(existsSync(walk)&&lstatSync(walk).isSymbolicLink())throw Error('迁移路径不允许符号链接');walk=dirname(walk);}return result;}
export function importResources(seed,dataDir,targetOwner,{dryRun=false}={}){
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetOwner))throw Error('管理员邮箱无效');
 const manifest=JSON.parse(readFileSync(resolve(seed,'manifest.json'),'utf8'));if(manifest.schema!==1||!Array.isArray(manifest.files)||!manifest.sourceOwner)throw Error('迁移清单无效');
 const plan=[];
 for(const item of manifest.files){
  if(!/^(listing\/(jobs\/[^/]+\.json|images\/[^/]+\.(png|jpg|jpeg|webp)|config\.enc|encryption\.key)|localization\/(sources|drafts|tasks|assets|listing-source-analysis)\/[^/]+\.json|integration\/clients\.json|fastmoss\/[^/]+\.xlsx|short-video-settings\/(config\.enc|encryption\.key))$/.test(item.path))throw Error('迁移内容不在允许范围');
  const bytes=readFileSync(safe(seed,item.path));if(digest(bytes)!==item.sha256)throw Error('迁移数据校验失败：'+item.path);
  let output=bytes;if(item.path.endsWith('.json'))output=Buffer.from(JSON.stringify(owned(JSON.parse(bytes.toString()),manifest.sourceOwner,targetOwner)));
  const destination=safe(dataDir,item.path);if(existsSync(destination)&&digest(readFileSync(destination))!==digest(output))throw Error('目标已有不同数据，请停止服务并人工核对，未覆盖：'+item.path);
  plan.push({destination,output,exists:existsSync(destination)});
 }
 // All conflicts/hashes are checked before the first business file is written.
 if(!dryRun){mkdirSync(dataDir,{recursive:true,mode:0o700});for(const file of plan){if(file.exists)continue;mkdirSync(dirname(file.destination),{recursive:true,mode:0o700});writeFileSync(file.destination+'.migration-tmp',file.output,{mode:0o600,flag:'wx'});renameSync(file.destination+'.migration-tmp',file.destination);}
  writeFileSync(resolve(dataDir,'migration-receipt.json'),JSON.stringify({version:1,targetOwner,sourceCreatedAt:manifest.createdAt,importedAt:new Date().toISOString(),files:plan.length,counts:manifest.counts},null,2),{mode:0o600});
 }
 return {files:plan.length,copied:plan.filter(p=>!p.exists).length,alreadyPresent:plan.filter(p=>p.exists).length,counts:manifest.counts};
}
