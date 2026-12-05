import {createServer} from 'node:http';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
const random=()=>randomBytes(24).toString('hex');
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function createShopeeSimulator({key,partnerId=990001,callbackOrigin='http://127.0.0.1:3100',stateFile}){
 const state=stateFile&&existsSync(stateFile)?JSON.parse(readFileSync(stateFile,'utf8')):{codes:{},tokens:{},refresh:{}};
 const challenges=new Map();
 const save=()=>{if(stateFile){writeFileSync(stateFile+'.tmp',JSON.stringify(state),{mode:0o600});renameSync(stateFile+'.tmp',stateFile);}};
 const issue=(shop,mode)=>{const access_token='sim-access-'+random(),refresh_token='sim-refresh-'+random();state.tokens[access_token]={shop,mode};state.refresh[refresh_token]={shop,mode};save();return {access_token,refresh_token,expire_in:14400,shop_id_list:[Number(shop)]};};
 const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',`default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${new URL(callbackOrigin).origin}; frame-ancestors 'none'`);
  if(req.headers.host!==`127.0.0.1:${server.address().port}`){res.writeHead(403).end();return;}
  const u=new URL(req.url,'http://127.0.0.1');
  const json=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  const html=body=>{res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>本地模拟 Shopee 授权</title><style>body{font:15px system-ui;background:#f6f4ef;color:#242424;max-width:560px;margin:8vh auto;padding:24px}main{background:white;padding:28px;border:1px solid #e4e0d7;border-radius:12px}h1{font-size:22px}label{display:block;margin:20px 0}select,button{font:inherit;padding:10px;border:1px solid #d9cfc5;border-radius:6px}button{background:#7c2529;color:white;cursor:pointer}p{line-height:1.8;color:#78716c}strong{color:#7c2529}</style><main>${body}</main></html>`);};
  if(u.pathname==='/health'){json({ok:true,mode:'local-shopee-simulator'});return;}
  if(u.pathname==='/grant'){
   const challenge=challenges.get(u.searchParams.get('challenge'));challenges.delete(u.searchParams.get('challenge'));
   if(!challenge||challenge.expires<Date.now()){html('<h1>模拟授权链接已过期</h1><p>请返回中台重新生成。</p>');return;}
   const mode=u.searchParams.get('scenario');if(!['ok','denied','invalid','revoked'].includes(mode)){json({error:'invalid_scenario'},400);return;}
   const shop=u.searchParams.get('shop')==='990002'?'990002':'990001';const code=random();state.codes[code]={shop,mode,expires:Date.now()+600000};save();
   const redirect=new URL(challenge.redirect);redirect.searchParams.set('code',code);redirect.searchParams.set('shop_id',shop);res.writeHead(303,{Location:redirect.toString()}).end();return;
  }
  const ts=u.searchParams.get('timestamp'),token=u.searchParams.get('access_token')||'',shop=u.searchParams.get('shop_id')||'';
  const expected=createHmac('sha256',key).update(`${partnerId}${u.pathname}${ts}${token}${shop}`).digest('hex'),sign=u.searchParams.get('sign')||'';
  if(u.searchParams.get('partner_id')!==String(partnerId)||!ts||Math.abs(Date.now()/1000-Number(ts))>600||!/^\d+$/.test(ts)||sign.length!==expected.length||!timingSafeEqual(Buffer.from(sign),Buffer.from(expected))){json({error:'wrong_sign'},403);return;}
  if(u.pathname==='/api/v2/shop/auth_partner'){
   let redirect;try{redirect=new URL(u.searchParams.get('redirect'));if(redirect.origin!==callbackOrigin||redirect.pathname!=='/api/v1/shopee/callback'||!redirect.searchParams.get('state')||redirect.username||redirect.password||redirect.hash)throw Error();}catch{json({error:'invalid_redirect'},400);return;}
   for(const [id,c] of challenges)if(c.expires<Date.now())challenges.delete(id);
   if(challenges.size>=200){json({error:'too_many_attempts'},429);return;}
   const challenge=random();challenges.set(challenge,{redirect:redirect.toString(),expires:Date.now()+600000});
   html(`<h1>授权本地模拟店铺</h1><p><strong>这是本地模拟服务，不是 Shopee 官方页面。</strong><br>只验证中台流程，不会读取或修改真实店铺。</p><form action="/grant"><input type="hidden" name="challenge" value="${escape(challenge)}"><label>模拟店铺 <select name="shop"><option value="990001">本地模拟店铺 PH</option><option value="990002">本地模拟店铺 MY</option></select></label><label>验证场景 <select name="scenario"><option value="ok">正常授权与续期</option><option value="denied">授权成功，但读取店铺无权限</option><option value="invalid">授权失败</option><option value="revoked">授权成功，但续期被拒绝</option></select></label><button type="submit">确认模拟授权</button></form>`);return;
  }
  let raw='';for await(const c of req){raw+=c;if(raw.length>10000){json({error:'body_too_large'},413);return;}}
  let body={};try{body=raw?JSON.parse(raw):{};}catch{json({error:'invalid_json'},400);return;}
  if(u.pathname==='/api/v2/auth/token/get'){
   const grant=state.codes[body.code];if(!grant||grant.expires<Date.now()||grant.shop!==String(body.shop_id)||body.partner_id!==partnerId){json({error:'invalid_code'});return;}
   delete state.codes[body.code];save();if(grant.mode==='invalid'){json({error:'invalid_code'});return;}json(issue(grant.shop,grant.mode));return;
  }
  if(u.pathname==='/api/v2/auth/access_token/get'){
   const grant=state.refresh[body.refresh_token];if(!grant||grant.shop!==String(body.shop_id)||body.partner_id!==partnerId||grant.mode==='revoked'){json({error:'invalid_refresh_token'});return;}
   delete state.refresh[body.refresh_token];for(const [value,t] of Object.entries(state.tokens))if(t.shop===grant.shop)delete state.tokens[value];save();json(issue(grant.shop,grant.mode));return;
  }
  const grant=state.tokens[token];if(!grant||grant.shop!==shop){json({error:'invalid_access_token'});return;}
  if(grant.mode==='denied'){json({error:'permission_denied'});return;}
  if(u.pathname==='/api/v2/shop/get_shop_info'){json({shop_name:`本地模拟店铺 ${shop==='990002'?'MY':'PH'}`,region:shop==='990002'?'MY':'PH'});return;}
  // Unknown operations fail visibly; never claim arbitrary Shopee capabilities are implemented.
  json({error:'simulator_operation_not_implemented'},404);
 });
 return server;
}
