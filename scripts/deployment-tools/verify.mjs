import {writeFileSync} from 'node:fs';
const base='http://127.0.0.1:4100/api/v1';
try{
 const login=await fetch(base+'/auth/login',{method:'POST',headers:{Origin:process.env.WEB_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({email:process.env.ADMIN_EMAIL,password:process.env.VERIFY_PASSWORD})});
 if(!login.ok)throw Error('服务器登录校验失败');
 const cookie=login.headers.getSetCookie().find(c=>c.startsWith('yz_session='))?.split(';')[0];
 const get=async path=>{const r=await fetch(base+path,{headers:{Cookie:cookie}});if(!r.ok)throw Error('接口检查失败：'+path);return r;};
 const jobs=await(await get('/listing/jobs')).json(),sources=await(await get('/localization/sources')).json(),drafts=await(await get('/localization/drafts')).json(),datasets=await(await get('/localization/selection/datasets')).json(),ai=await(await get('/settings/ai')).json(),video=await(await get('/settings/ai/video')).json();
 if(jobs.length!==3||sources.length!==21||drafts.length!==13||datasets.length!==3)throw Error('资源数量未通过验收');
 let downloads=0;for(const job of jobs){const thumb=await get('/listing/jobs/'+job.id+'/thumbnail');if(!thumb.headers.get('content-type')?.includes('image/jpeg'))throw Error('ARM图片处理校验失败');const bytes=Buffer.from(await(await get('/listing/jobs/'+job.id+'/download')).arrayBuffer());if(bytes[0]!==80||bytes[1]!==75)throw Error('组图下载失败');downloads++;}
 const result={login:true,listingGroups:jobs.length,groupDownloads:downloads,sources:sources.length,drafts:drafts.length,fastmossDatasets:datasets.length,imageKeyRestored:!!ai.image?.hasKey,plannerKeyRestored:!!ai.planner?.hasKey,videoKeyRestored:!!video.hasKey,ossRestored:!!video.hasOssAccessKeyId&&!!video.hasOssAccessKeySecret,unauthenticatedBlocked:(await fetch(base+'/shops')).status===401,aiPaidCalls:false};
 if(!result.imageKeyRestored||!result.plannerKeyRestored||!result.videoKeyRestored||!result.ossRestored||!result.unauthenticatedBlocked)throw Error('配置或权限校验失败');
 await fetch(base+'/auth/logout',{method:'POST',headers:{Origin:process.env.WEB_ORIGIN,Cookie:cookie}});
 writeFileSync('/app/deployment-verification.json',JSON.stringify(result,null,2),{mode:0o600});console.log(JSON.stringify(result));
}catch(error){console.error(error.message);process.exitCode=1;}
