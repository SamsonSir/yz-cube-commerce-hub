import {createCipheriv, createDecipheriv, randomBytes, randomUUID} from 'node:crypto';
import {readFile,writeFile,rename} from 'node:fs/promises';

export function seal(account,key,owner){
 const iv=randomBytes(12);
 const cipher=createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(Buffer.from('ziniao-v1:'+owner));
 const payload=Buffer.concat([cipher.update(JSON.stringify(account)),cipher.final()]);
 return [iv,cipher.getAuthTag(),payload].map(b=>b.toString('base64url')).join('.');
}
export function unseal(value,key,owner){
 const [iv,tag,body]=value.split('.').map(s=>Buffer.from(s,'base64url'));
 const decipher=createDecipheriv('aes-256-gcm',key,iv,{authTagLength:16});
 decipher.setAAD(Buffer.from('ziniao-v1:'+owner));
 decipher.setAuthTag(tag);
 return JSON.parse(Buffer.concat([decipher.update(body),decipher.final()]).toString());
}
export async function load(file,otherwise=null){
 try{return JSON.parse(await readFile(file,'utf8'));}
 catch(e){if(e.code==='ENOENT')return otherwise;throw e;}
}
export async function persist(file,record){
 const tmp=file+'.'+randomUUID();
 await writeFile(tmp,JSON.stringify(record),{mode:0o600,flag:'wx'});
 await rename(tmp,file);
}
export function disconnected(stores,signals,now){
 return stores.filter(store=>{
  const signal=signals[store.shopId],at=Date.parse(signal?.at);
  return signal?.state==='offline'&&signal.port===store.port&&at>Date.parse(store.openedAt)&&
    now>=at&&now-at<1800000;
 });
}
export function retryPolicy(previous,now,success,blocked=false){
 const failures=success?0:(previous?.failures||0)+1;
 return {failures,paused:blocked||failures>=3,
   next:now+(success?120000:Math.min(1800000,300000*2**(failures-1)))};
}
