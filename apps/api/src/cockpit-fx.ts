import {BadRequestException,Injectable} from '@nestjs/common';
import {existsSync,readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {costEvidencePath} from './cockpit-costs';
export type FxQuote={target:string;requestedDate:string;date:string;source:string;sourceUrl:string;basis:string;rates:Record<string,string>};
type Day={date:string;rates:Record<string,string>};
const sourceUrl='https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml';
export function parseEcbRates(xml:string):Day[]{
 if(xml.length>10000000)throw Error('汇率响应超出范围');const rows:Day[]=[];
 for(const block of xml.matchAll(/<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/g)){
  const rates:Record<string,string>={EUR:'1'};for(const r of block[2].matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]\s*\/>/g)){if(Number(r[2])>0&&Number(r[2])<1e9&&r[2].length<=24)rates[r[1]]=r[2];}
  if(rates.USD&&rates.CNY)rows.push({date:block[1],rates});
 }if(!rows.length)throw Error('官方汇率响应未能核对');return rows.sort((a,b)=>b.date.localeCompare(a.date));
}
export function fxQuote(days:Day[],date:string,target:string,currencies:string[]):FxQuote{
 if(!['USD','CNY'].includes(target)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw new BadRequestException('请选择有效的参考日期和显示币种');
 const day=days.find(d=>d.date<=date);if(!day||Date.parse(date)-Date.parse(day.date)>7*86400000)throw new BadRequestException('所选期间没有及时有效的参考汇率，请使用原币');
 for(const c of [...currencies,target])if(!Object.hasOwn(day.rates,c))throw new BadRequestException(`${c}尚无可核对参考汇率，请使用原币`);
 return {target,requestedDate:date,date:day.date,source:'欧洲中央银行日参考汇率',sourceUrl,basis:'按筛选期末最近公布参考汇率展示折算，非交易或入账汇率',rates:day.rates};
}
function decimal(v:string){if(!/^\d+(?:\.\d{1,12})?$/.test(v)||Number(v)<=0)throw new BadRequestException('参考汇率无效');const [a,b='']=v.split('.');return {n:BigInt(a+b),scale:10n**BigInt(b.length)};}
export function convertFxMinor(amount:number|null|undefined,from:string,q:FxQuote):number|null{
 if(amount==null)return null;if(!Number.isSafeInteger(amount))throw new BadRequestException('折算金额无效');if(from===q.target)return amount;
 if(!Object.hasOwn(q.rates,from)||!Object.hasOwn(q.rates,q.target))throw new BadRequestException('参考汇率缺失');const a=decimal(q.rates[from]),b=decimal(q.rates[q.target]);
 const raw=BigInt(amount),num=(raw<0n?-raw:raw)*b.n*a.scale,den=a.n*b.scale,value=(num*2n+den)/(2n*den),signed=raw<0n?-value:value,result=Number(signed);
 if(!Number.isSafeInteger(result))throw new BadRequestException('折算金额超出范围');return result;
}
@Injectable()
export class CockpitFx{
 private days:Day[]=[];private fetchedAt=0;private pending?:Promise<void>;
 constructor(){const file=resolve(dirname(costEvidencePath()),'fx-reference.json');if(existsSync(file)){const saved=JSON.parse(readFileSync(file,'utf8'));if(Array.isArray(saved.days)){this.days=saved.days;this.fetchedAt=saved.fetchedAt||0;}}}
 async quote(date:string,target:string,currencies:string[]){
  if(Date.now()-this.fetchedAt>12*3600000||!this.days.length){if(!this.pending)this.pending=this.load().finally(()=>{this.pending=undefined;});try{await this.pending;}catch{if(!this.days.length)throw new BadRequestException('官方汇率暂未读取成功，请使用原币');}}
  return fxQuote(this.days,date,target,currencies);
 }
 private async load(){const response=await fetch(sourceUrl,{signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error('官方汇率读取失败');const days=parseEcbRates(await response.text());const file=resolve(dirname(costEvidencePath()),'fx-reference.json');mkdirSync(dirname(file),{recursive:true,mode:0o700});const temp=file+'.'+randomUUID()+'.tmp',fetchedAt=Date.now();writeFileSync(temp,JSON.stringify({days,fetchedAt}),{mode:0o600});renameSync(temp,file);this.days=days;this.fetchedAt=fetchedAt;}
}
const keys=['gross','cancelled','refund','net'] as const;
export function displayFxSales(data:any,q:FxQuote){
 const shops=data.shops.map((s:any)=>({...s,nativeCurrency:s.currency,nativeAmounts:Object.fromEntries(keys.map(k=>[k,s[k]])),currency:q.target,...Object.fromEntries(keys.map(k=>[k,convertFxMinor(s[k],s.currency,q)]))}));
 const groups=[{currency:q.target,...Object.fromEntries(keys.map(k=>[k,shops.some((s:any)=>s[k]==null)?null:shops.reduce((n:number,s:any)=>n+s[k],0)])),count:data.groups.reduce((n:number,g:any)=>n+g.count,0)}];
 const points=new Map<string,any>();for(const group of data.daily||[])for(const p of group.points){const old=points.get(p.date)||{date:p.date,currency:q.target,gross:0,cancelled:0,refund:0,net:0,count:0};for(const k of keys){const v=convertFxMinor(p[k],group.currency,q);old[k]=old[k]===null||v===null?null:old[k]+v;}old.count+=p.count||0;points.set(p.date,old);}
 return {...data,shops,groups,daily:[{currency:q.target,points:[...points.values()].sort((a,b)=>a.date.localeCompare(b.date))}],fx:q};
}
export function displayFxFinance(row:any,q:FxQuote){const value=(k:string)=>convertFxMinor(row[k],row.currency,q),adSpend=value('adSpend'),bonusUsed=value('bonusUsed'),cash=adSpend===null||bonusUsed===null?value('cash'):adSpend-bonusUsed,meta=value('meta'),fees=cash===null||meta===null?null:cash+meta,netSales=value('netSales');return {...row,nativeCurrency:row.currency,nativeAmounts:{adSpend:row.adSpend,bonusUsed:row.bonusUsed,cash:row.cash,meta:row.meta,fees:row.fees,commission:row.commission,netSales:row.netSales},currency:q.target,adSpend,bonusUsed,cash,meta,fees,commission:value('commission'),bonusGranted:value('bonusGranted'),netSales,rate:fees!==null&&fees>=0&&netSales!==null&&netSales>0?fees/netSales:null,roi:fees!==null&&fees>0&&netSales!==null&&netSales>=0?netSales/fees:null,fx:q};}
