import {ensureSellerPage} from './seller-start.mjs';
import {gaps,batch,classify,localDay} from './seller-repair.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {rename,writeFile,readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {collectMeta} from './collect-seller-costs.mjs';

const exec = promisify(execFile);
const release = '/opt/yz-cockpit/current';
const environment = '/etc/yz-cockpit/app.env';
const script = fileURLToPath(import.meta.url);
const service = 'yz-zn-driver.service';
const connections = '/var/lib/yz-zn-connections/stores.json';
const maxPending = 8;
const date = timestamp => new Date(timestamp).toISOString().slice(0, 10);
const key = ({from, to}) => from + ':' + to;
const safeMessage = e => {
  const message = e instanceof Error ? e.message : '';
  return /^(请在对应紫鸟店铺窗口|服务器紫鸟店铺窗口|店铺身份|卖家报表|店铺浏览器|广告流水|费用金额|Meta报表|Meta逐日|已取得|店铺页面)/.test(message)
    ? message : '采集或写入失败，未覆盖既有数据';
};

const mode = process.argv[2];
// Keep the scheduled run independent of the dashboard. Only expose the latest
// current-day result, never seller responses, session data or private errors.
if(mode==='status'){
  process.setgid('yz-cockpit');
  process.setuid('yz-cockpit');
  const [, , , id,state,port,firstMissing]=process.argv;
  if(!/^\d{1,15}$/.test(id)||!['offline','login','saved','partial','failed'].includes(state))throw Error('Invalid status');
  const path='/var/lib/yz-cockpit/seller-sync-'+id+'.json';
  const at=new Date().toISOString();
  const marker='/var/lib/yz-zn-connections/sync-'+id+'.json';
  const signal={state,at,port:Number(port)};
  await writeFile(marker+'.'+process.pid,JSON.stringify(signal),{flag:'wx',mode:0o600});
  await rename(marker+'.'+process.pid,marker);
  const tmp=path+'.'+process.pid;
  await writeFile(tmp,JSON.stringify({state,at,firstMissing:firstMissing||null}),{flag:'wx',mode:0o600});
  await rename(tmp,path);
} else if (mode === 'read') {
  const [, , , port, shopId, from, to] = process.argv;
  try {
    const endpoint = `http://127.0.0.1:${port}/json/version`;
    const browser = await fetch(endpoint, {signal:AbortSignal.timeout(2500)})
      .then(r => r.ok ? r.json() : null)
      .catch(() => null);
    if (typeof browser?.Browser !== 'string') {
      throw Error('服务器紫鸟店铺窗口已断开，请重新打开该店铺');
    }
    await ensureSellerPage(Number(port));
    const bundle = await collectMeta({port:Number(port), shopId, from, to, withWallet:true});
    console.log(JSON.stringify({bundle}));
  } catch (error) {
    console.log(JSON.stringify({error:safeMessage(error)}));
  }
} else if (mode === 'pending' || mode === 'write') {
  process.setgid('yz-cockpit');
  process.setuid('yz-cockpit');
  const require = createRequire(release + '/package.json');
  const store = require('./api/dist/cockpit-cost-ingestion');
  if (mode === 'pending') {
    const {shopCostEvidence}=require('./api/dist/cockpit-costs');
    const stores=JSON.parse(await readFile(connections,'utf8'));
    const backlog={};
    for(const {shopId} of stores){
      if(!/^\d{1,15}$/.test(shopId))throw Error('Invalid id');
      const prior=await readFile('/var/lib/yz-cockpit/seller-sync-'+shopId+'.json','utf8').then(JSON.parse).catch(()=>null);
      backlog[shopId]=gaps(localDay(Date.now()),shopCostEvidence(shopId,'PHP'),prior?.firstMissing);
    }
    console.log(JSON.stringify({pending:store.pendingCostQueries(),backlog}));
  } else {
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    const {bundle:b, shopId, from, to} = JSON.parse(raw);
    if (b.identity?.code !== 0 || String(b.identity.data?.shop_id) !== shopId ||
        b.identity.data.shop_region !== 'PH' || b.shopId !== shopId ||
        b.currency !== 'PHP' || b.from !== from || b.to !== to) {
      throw Error('店铺身份、币种或期间不一致');
    }
    const rows = store.metaObservations(shopId, 'PHP', from, to, b.report, b.collectedAt);
    if (b.wallet) rows.push(store.pasObservations(shopId, 'PHP', from, to, b.wallet, b.collectedAt, b.catalog, b.snapshots, b.priorLedger));
    const receipt=store.saveCostObservations(rows);
    const actual=require('./api/dist/cockpit-costs').costEvidence(shopId,'PHP',from,to);
    console.log(JSON.stringify({receipt,wallet:!!b.wallet,complete:!store.needsCostEvidence(actual)}));
  }
} else {
  const stores = JSON.parse(await readFile(connections, 'utf8'));
  if (!Array.isArray(stores) || new Set(stores.map(s => s.shopId)).size !== stores.length ||
      stores.some(s => !/^\d{1,15}$/.test(s.shopId) || !Number.isInteger(s.port) || s.port < 1024 || s.port > 65535)) {
    throw Error('服务器紫鸟连接记录无效');
  }
  const {stdout:pidText} = await exec('/usr/bin/systemctl', ['show',service,'-p','MainPID','--value']);
  const pid = pidText.trim();
  if (!/^[1-9]\d+$/.test(pid) || pid === '1') throw Error('紫鸟采集服务未运行');
  const node = process.execPath;
  const ingest = [`--env-file=${environment}`,script];
  const {stdout:pendingText} = await exec(node, [...ingest,'pending'], {timeout:10000});
  const {pending,backlog} = JSON.parse(pendingText);
  const today = date(Date.now()+8*3600000);
  const yesterday = date(Date.parse(today)-86400000);
  const week = date(Date.parse(today)-6*86400000);
  const month = today.slice(0,8)+'01';
  const lastEnd = date(Date.parse(month)-86400000);
  for (const {shop,shopId,port} of stores) {
    const standard = [{from:today,to:today},{from:yesterday,to:yesterday},{from:week,to:today},{from:month,to:today},{from:lastEnd.slice(0,8)+'01',to:lastEnd}];
    const requested = batch(pending.filter(q => q.shopId === shopId && q.currency === 'PHP'),Date.now(),maxPending);
    const missing=backlog[shopId]||[];
    const repair=batch(missing.filter(r=>r.from!==yesterday),Date.now(),3);
    console.log(JSON.stringify({shop,missingDays:missing.length,repair:repair.map(r=>r.from)}));
    const ranges = new Map([...standard,...repair,...requested].map(r => [key(r),r]));
    for (const {from,to} of ranges.values()) {
      let outcome='failed';
      try {
        const {stdout} = await exec('/usr/bin/nsenter',['-t',pid,'-n','--','/usr/sbin/runuser','-u','yz-cockpit','--',node,script,'read',String(port),shopId,from,to],{timeout:95000,maxBuffer:16*1024*1024});
        const result = JSON.parse(stdout);
        if (result.error) {
          console.log(JSON.stringify({shop,from,to,state:'skipped',reason:result.error}));
          outcome=classify(result.error);
          if (['offline','login'].includes(outcome)) break;
          continue;
        }
        // Keep the raw seller report inside the server and out of service logs.
        const child = execFile(node,[...ingest,'write'],{timeout:15000,maxBuffer:65536},(error,out) => {
          if (error) console.log(JSON.stringify({shop,from,to,state:'failed',reason:'写入未完成'}));
          else {
            const receipt=JSON.parse(out);
            outcome=receipt.receipt?.saved>0?(receipt.complete?'saved':'partial'):'failed';
            console.log(JSON.stringify({shop,from,to,state:'saved',...receipt}));
          }
        });
        child.stdin.on('error',()=>{});
        child.stdin.end(JSON.stringify({bundle:result.bundle,shopId,from,to}));
        await new Promise(resolve => child.once('close',resolve));
      } catch {
        console.log(JSON.stringify({shop,from,to,state:'failed',reason:'采集未完成，保留已有金额'}));
      } finally {
        if((from===today&&to===today)||['offline','login'].includes(outcome))
          await exec(node,[script,'status',shopId,outcome,String(port),missing[0]?.from||''],{timeout:5000}).catch(()=>console.warn('Could not persist sync status'));
      }
    }
  }
}
