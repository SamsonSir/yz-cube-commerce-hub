'use client';
import {useEffect,useRef,useState} from 'react';
import {api,errorMessage} from '@/lib/api';
import {interactionActive} from './workspace-filters';
import type {FinanceRow} from './sales-views';

export function useMarketingFinance(query:string, live:boolean, profile:number) {
  const key=JSON.stringify([query,profile]);
  const [result,setResult]=useState<{key:string;rows:FinanceRow[];error:string}|null>(null);
  const refresh=useRef(()=>{});
  useEffect(()=>{
    if(!query)return;
    let active=true, pending=false;
    async function load(){
      if(pending)return;
      pending=true;
      try {
        const data=await api<{rows:FinanceRow[];issues?:{shop:string;message:string}[]}>('/cockpit/finance?'+query);
        if(active)setResult({key,rows:data.rows,error:(data.issues??[]).map(i=>i.shop+'：'+i.message).join('；')});
      } catch(e) {
        if(active)setResult(previous=>({key,rows:(e as {status?:number}).status!==401&&(e as {status?:number}).status!==403&&previous?.key===key?previous.rows:[],error:errorMessage(e)}));
      } finally {pending=false;}
    }
    refresh.current=load;
    void load();
    const timer=live?window.setInterval(()=>{if(!interactionActive())void load();},60000):undefined;
    return ()=>{active=false;refresh.current=()=>{};window.clearInterval(timer);};
  },[query,key,live]);
  const current=result?.key===key?result:null;
  return {finance:current?.rows??[],financeError:current?.error??'',financeLoading:!current,refreshFinance:()=>refresh.current()};
}
