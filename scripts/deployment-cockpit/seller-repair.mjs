const dayMs=86400000;
export const localDay=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
export function gaps(today,read,firstMissing){
 const start=Date.parse(today+'T00:00:00+08:00');
 const normal=start-31*dayMs;
 const oldest=firstMissing?Date.parse(firstMissing+'T00:00:00+08:00'):NaN;
 const from=Number.isFinite(oldest)&&oldest>=Date.parse('2026-01-01')?Math.min(normal,oldest):normal;
 const missing=[];
 for(let time=from;time<start;time+=dayMs){
  const day=localDay(time),row=read(day,day);
  const closed=time+dayMs;
  if(row?.meta==null||row?.bonusUsed==null||!(Date.parse(row?.collectedAt)>=closed)||!(Date.parse(row?.giftCollectedAt)>=closed))
    missing.push({from:day,to:day});
 }
 return missing;
}
export function batch(rows,now,limit){
 if(rows.length<=limit)return rows;
 // Rotate even if a day cannot be reconciled, so later dates are not starved.
 const offset=Math.floor(now/600000)*limit%rows.length;
 return [...rows.slice(offset),...rows.slice(0,offset)].slice(0,limit).sort((a,b)=>a.from.localeCompare(b.from));
}
export function classify(message){
 if(message?.startsWith('服务器紫鸟店铺窗口'))return 'offline';
 if(message?.startsWith('请在对应紫鸟店铺窗口')||/卖家报表读取失败，HTTP 401$/.test(message))return 'login';
 return 'failed';
}
