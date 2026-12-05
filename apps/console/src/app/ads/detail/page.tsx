import {redirect} from 'next/navigation';
export default async function Legacy({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){const q=new URLSearchParams();for(const [k,v] of Object.entries(await searchParams)){if(Array.isArray(v))v.forEach(x=>q.append(k,x));else if(v!==undefined)q.set(k,v);}redirect('/cockpit/ads/detail'+(q.size?'?'+q.toString():''));}
