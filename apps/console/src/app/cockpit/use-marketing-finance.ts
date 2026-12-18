'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import {createReportCache} from './report-cache';
import {api,errorMessage} from '@/lib/api';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import {workspaceIdentityKey,interactionActive} from './workspace-filters';
import type {FinanceRow} from './sales-views';

type FinanceResult={key:string;rows:FinanceRow[];availableShops:string[];error:string};
export function useMarketingFinance(query:string, live:boolean, profile:number, revision=0) {
  const owner=workspaceIdentityKey(useCockpitIdentity());
  const key=JSON.stringify([owner,query,profile]);
  const cache=useMemo(()=>createReportCache<FinanceResult>(),[owner,profile]);
  const lastKey=useRef('');
  const [result,setResult]=useState<FinanceResult|null>(null);
  const refresh=useRef(()=>{});
  useEffect(()=>{
    if(!query)return;
    const controller=new AbortController();
    let active=true, pending=false;
    let followUp:number|undefined,delay=1500;
    async function load(){
      if(pending)return;
      window.clearTimeout(followUp);
      pending=true;
      try {
        const data=await api<{rows:FinanceRow[];availableShops?:string[];issues?:{shop:string;message:string}[]}>('/cockpit/finance?'+query,{signal:controller.signal});
        if(active){
          const result={key,rows:data.rows,availableShops:data.availableShops??data.rows.map(r=>r.shop),error:(data.issues??[]).map(i=>i.shop+'：'+i.message).join('；')};
          if(!result.error&&!data.rows.some(r=>r.adReportError))cache.save(key,result,data.rows.some(r=>!!r.adReportRefreshing));
          else cache.remove(key);
          setResult(result);
        }
        if(active&&data.rows.some(row=>row.adReportRefreshing&&!row.adReportError)){
          followUp=window.setTimeout(load,delay);
          delay=Math.min(delay*2,15000);
        }else delay=1500;
      } catch(e) {
        if(active){
          const status=(e as {status?:number}).status;
          if(status===401||status===403)cache.clear();
          setResult(previous=>{
            const retained=status===401||status===403?null:(previous?.key===key?previous:cache.read(key)?.value);
            return {key,rows:retained?.rows??[],availableShops:retained?.availableShops??[],error:errorMessage(e)};
          });
        }
      } finally {pending=false;}
    }
    refresh.current=load;
    const cached=cache.read(key);
    if(cached)setResult(cached.value);
    if(lastKey.current===key||!cached?.fresh)void load();
    lastKey.current=key;
    const timer=live?window.setInterval(()=>{if(!interactionActive())void load();},60000):undefined;
    return ()=>{active=false;window.clearTimeout(followUp);controller.abort();refresh.current=()=>{};window.clearInterval(timer);};
  },[query,key,live,cache,revision]);
  const current=result?.key===key?result:cache.read(key)?.value;
  return {finance:current?.rows??[],availableShops:current?.availableShops??[],financeError:current?.error??'',financeLoading:!current,refreshFinance:()=>refresh.current()};
}
