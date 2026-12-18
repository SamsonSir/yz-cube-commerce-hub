'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { commerce, useCommerceRole } from './client';
import { uploadBrowserOriginal } from './browser-folder';
import { supplyOriginals } from './original-upload';
import { Alert, BatchProgress, message } from './catalog-fields';

type Original = { path:string; hash:string; source:'browser' };
type Progress = {images:number; recognized:number; failedImages:number; products:number; prepared:number; stages?:Record<string,string>;folder:string; total:number; done:number; failures:{name:string;error:string}[]; originals:Original[]};
export function CatalogPhotoProgress({ refresh, onProcessing, target }: {target:HTMLDivElement|null;onProcessing:(ids:Record<string,string>)=>void;refresh:() => void}) {
  const { shopId, canOperate, ai } = useCommerceRole();
  const [jobs,setJobs] = useState<Progress[]>([]);
  const [error,setError] = useState('');
  const [transfer,setTransfer] = useState('');
  const [blocked,setBlocked] = useState<Original>();
  const attempted = useRef(new Set<string>());
  const paused = useRef(false);
  useEffect(() => {
    if (!shopId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let previous = '';
    const abort = new AbortController();
    attempted.current.clear();
    paused.current = false;
    setBlocked(undefined);
    setTransfer('');
    const poll = async () => {
      try {
        const rows = await commerce<Progress[]>('/products/photo-scans');
        if (!active) return;
        setJobs(rows);
        const stages:Record<string,string>={};
        for(const j of rows) for(const [id,stage] of Object.entries(j.stages||{})){
          const count=j.images>0 && j.recognized<j.images;
          stages[id]=count?stage+' '+j.recognized+'/'+j.images:stage;
        }
        onProcessing(stages);
        if(!rows.some(j=>j.originals.length)) {
          paused.current=false;
          setBlocked(undefined);
          setTransfer('');
          attempted.current.clear();
        }
        const stamp = JSON.stringify(rows.map(j => [j.folder,j.total,j.prepared,j.done===j.total,j.failures.length]));
        if (previous && stamp !== previous) refresh();
        previous = stamp;
        setError('');
        if (canOperate && !paused.current) {
          for (const asset of rows.flatMap(row => row.originals)) {
            if (attempted.current.has(asset.hash)) continue;
            attempted.current.add(asset.hash);
            try {
              await uploadBrowserOriginal(shopId, asset, percent => {
                if (active) setTransfer(asset.path + ' · ' + percent + '%');
              }, abort.signal);
            } catch (err) {
              if (!active) return;
              paused.current = true;
              setBlocked(asset);
              setTransfer(message(err));
              break;
            }
            if (!active) return;
            setTransfer('');
          }
        }
      } catch (err) {
        if (active) setError(message(err));
      } finally {
        if (active) timer = setTimeout(() => void poll(), 2500);
      }
    };
    void poll();
    return () => { active = false; abort.abort(); clearTimeout(timer); };
  }, [shopId, canOperate, refresh, onProcessing]);
  const images=jobs.reduce((n,j)=>n+j.images,0);
  const recognized=jobs.reduce((n,j)=>n+j.recognized,0);
  const failedImages=jobs.reduce((n,j)=>n+j.failedImages,0);
  const products=jobs.reduce((n,j)=>n+j.products,0);
  const prepared=jobs.reduce((n,j)=>n+j.prepared,0);
  const failed=jobs.reduce((n,j)=>n+j.failures.length,0);
  const waiting=jobs.some(j=>j.originals.length);
  const total = jobs.reduce((n,j) => n + j.total,0), done = jobs.reduce((n,j) => n + j.done,0);
  return <>
    {total>0&&<details className="co-scan" data-testid="catalog-photo-progress">
      <summary>
        <strong>{ai.planner?'图片识别':'图片整理'}　{recognized} / {images} 张</strong>
        {images>0&&<BatchProgress label="已完成图片" total={images} done={recognized}/>}
        <span>商品整理 {prepared} / {products} 款</span>
        {waiting&&<b>等待原图</b>}
        {failed>0&&<b>{failedImages>0?failedImages+' 张图片失败 ':''}{failed>failedImages?(failed-failedImages)+' 款整理失败':''}</b>}
        {done===total&&!failed&&<span>已完成</span>}
        <span className="co-scan-toggle">明细</span>
      </summary>
      <div>{[...jobs].sort((a,b)=>Number(!!b.failures.length)-Number(!!a.failures.length)).map(j=><section key={j.folder}>
        <strong>{j.folder}</strong><span>{j.recognized} / {j.images} 张</span>
        <span>{j.failures.length?'有失败项':j.done===j.total?'已完成':Object.values(j.stages||{})[0]||'等待整理'}</span>
        {j.failures.map((f,i)=><small key={i}>{f.name.startsWith('pending-')?j.folder:f.name} · {f.error}</small>)}
        {canOperate&&j.failures.length>0&&<Button variant="outline" onClick={async()=>{
          try{setJobs(await commerce('/products/photo-scans/retry','POST',{folder:j.folder}));}
          catch(e){setError(message(e))}
        }}>重试失败项</Button>}
      </section>)}</div>
    </details>}
    {target && createPortal(<>
    {!ai.planner && <p>识图模型未配置，当前按文件名和目录整理素材。</p>}
    {total > 0 && <details className="co-box" data-testid="photo-scan-progress">
      <summary>{done===total?'已处理':'处理中'} {done} / {total} · 失败 {jobs.reduce((n,j) => n+j.failures.length,0)} 项</summary>
      <BatchProgress label="导入任务进度" total={total} done={done}/>
      {jobs.map(job => <section key={job.folder}>
        <strong>{job.folder} · {job.done} / {job.total}</strong>
        {job.failures.map(i => <p key={i.name}>{i.name.startsWith('pending-')?job.folder:i.name} · {i.error}</p>)}
        {canOperate && job.failures.length > 0 && <Button variant="outline" onClick={async () => {
          try { setJobs(await commerce('/products/photo-scans/retry','POST',{folder:job.folder})); }
          catch (e) { setError(message(e)); }
        }}>重试此目录</Button>}
      </section>)}
    </details>}
    </>,target)}
    {transfer && <small role="status">{transfer}</small>}
    {blocked && <Button variant="outline" onClick={async () => {
      try { await supplyOriginals({shop:shopId, assets:[blocked]}); paused.current = false; setBlocked(undefined); setTransfer(''); }
      catch (e) { setTransfer(message(e)); }
    }}>继续上传原图</Button>}
    <Alert text={error}/>
  </>;
}
