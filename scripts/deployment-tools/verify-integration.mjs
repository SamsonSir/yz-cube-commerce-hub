import {writeFileSync} from 'node:fs';
const base='http://127.0.0.1:4100',token=process.env.VERIFY_INTEGRATION_TOKEN;
try{
 if(!token)throw Error('缺少待验证令牌');
 const headers={Authorization:'Bearer '+token};
 const listing=await fetch(base+'/api/v1/localization/integration/listing/jobs',{headers});if(listing.status!==200)throw Error('原仿真令牌未通过鉴权');
 const data=await listing.json();if(!Array.isArray(data.jobs)||!data.jobs.length)throw Error('原令牌未读取到已迁移资源');
 const first=data.jobs.find(j=>j.slots?.length);if(!first)throw Error('未读取到可用组图');
 const image=await fetch(base+first.slots[0].imagePath,{headers});if(image.status!==200||!image.headers.get('content-type')?.startsWith('image/'))throw Error('仿真图片读取失败');
 const shops=await fetch(base+'/api/v1/localization/integration/shops',{headers});if(shops.status!==200)throw Error('店铺查询鉴权失败');const shopList=await shops.json();
 const missing=await fetch(base+'/api/v1/localization/integration/shops');
 const invalid=await fetch(base+'/api/v1/localization/integration/shops',{headers:{Authorization:'Bearer '+'x'.repeat(43)}});
 const browser=await fetch(base+'/api/v1/localization/integration/shops',{headers:{...headers,Origin:'https://example.invalid'}});
 const validation=await fetch(base+'/api/v1/localization/integration/imports',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'});
 if(missing.status!==401||invalid.status!==401||browser.status!==401||validation.status!==400)throw Error('服务端鉴权或参数校验边界失败');
 const report={originalTokenAccepted:true,listingGroups:data.jobs.length,imageRead:true,shopQueryAccepted:true,connectedShopCount:shopList.length,missingTokenRejected:true,invalidTokenRejected:true,browserOriginRejected:true,importValidationReached:true,productCreated:false,paidAiCalls:false};
 writeFileSync('/app/integration-verification.json',JSON.stringify(report,null,2),{mode:0o600});console.log(JSON.stringify(report));
}catch(e){console.error(e.message);process.exitCode=1;}
