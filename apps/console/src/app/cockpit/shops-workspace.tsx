'use client';
import {useEffect,useState} from 'react';
import {accessSources} from './shop-access';
import {Shell} from '@/components/shell';
import {Dialog} from '@/components/dialog';
import {api,errorMessage} from '@/lib/api';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import {ShopAuthorizationLog} from './shop-authorization-log';
import {Panel} from './prototype-ui';
import {cockpitMarkets} from './markets';
import styles from './cockpit.module.css';
import ui from './shops.module.css';
type App={required:boolean;id:string;name:string;environment:string};
type ShopGroup={id:string;name:string;shops:string[];revision:number};
type ShopProfile={shopId:string;ownerId:string|null;alias:string;revision:number};
type ShopGroupDirectory={profiles?:ShopProfile[];members:{shops:string[];revision:number;role:string;id:string;name:string;enabled:boolean;groupManager?:boolean;shopGroups:string[]}[];groups:ShopGroup[];shops:{shopId:string;shopName:string}[]};
type Connection={id:string;shopId:string;shopName:string|null;appId:string;region:string|null;status:string;verifiedAt:string|null;refreshedAt:string|null;lastError:string|null;environment:string};
type Shop={id:string;name:string;market:string;connections:Connection[]};
const when=(v:string|null|undefined)=>v?new Date(v).toLocaleString('zh-CN',{hour12:false}):'—';
function connectionState(shop:Shop,apps:App[]){
 const required=apps.filter(app=>app.required&&app.environment===shop.connections[0].environment);
 if(shop.connections.some(c=>c.status==='REAUTH_REQUIRED'))return {label:'授权失效',action:'恢复授权',tone:'warn'};
 if(required.some(app=>!shop.connections.some(c=>c.appId===app.id)))return {label:'授权未完成',action:'继续授权',tone:'warn'};
 if(shop.connections.every(c=>c.status==='CONNECTED'))return {label:'已授权',action:null,tone:'good'};
 return {label:'检查中',action:null,tone:''};
}
const currencyByMarket: Record<string,string>={PH:'PHP',MY:'MYR',SG:'SGD',TH:'THB',VN:'VND',ID:'IDR',TW:'TWD',BR:'BRL'};
export default function Shops(){
 const identity=useCockpitIdentity();
 const isFullAdmin=!identity||identity.local||identity.role==='admin';
 const [groupEdit,setGroupEdit]=useState<ShopGroup|null>(null);
 const [pendingDeleteGroup,setPendingDeleteGroup]=useState<ShopGroup|null>(null);
 const [directory,setDirectory]=useState<ShopGroupDirectory|null>(null);
 const [focusId,setFocusId]=useState('');
 useEffect(()=>{
  const params=new URLSearchParams(location.search);
  setFocusId(params.get('shopId')||'');
  setShowGroups(params.get('view')==='groups');
 },[]);
 function clearFocus(){
  setFocusId('');
  const url=new URL(location.href);
  url.searchParams.delete('shopId');
  history.replaceState(history.state,'',url);
 }
 const [shopQuery,setShopQuery]=useState('');
 const [owner,setOwner]=useState('');
 const [authStatus,setAuthStatus]=useState('');
 const [groupId,setGroupId]=useState('');
 const [showGroups,setShowGroups]=useState(false);
 const [directoryError,setDirectoryError]=useState('');
 async function refreshGroups(){
  try{
   const result=await api<ShopGroupDirectory>('/cockpit/members');
   setDirectory(result);
   setDirectoryError('');
  }catch(e){
   setDirectory(null);
   setDirectoryError(errorMessage(e));
  }
 }
 function editGroup(group:ShopGroup){
  setError('');
  setShopQuery('');
  setGroupEdit(group);
  setDialog({kind:'shop-groups',data:directory});
 }
 function managers(groups:ShopGroup[]){
  return directory?.members.filter(member=>member.enabled&&member.groupManager&&
   groups.some(group=>member.shopGroups.includes(group.id))).map(member=>member.name).join('、')||'未分配';
 }
 async function saveGroup(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();if(!groupEdit||busy)return;
  const fields=new FormData(event.currentTarget),id=groupEdit.id;
  setBusy(true);setError('');
  try{
   await api('/cockpit/members/shop-groups'+(id?'/'+encodeURIComponent(id):''),{method:id?'PATCH':'POST',body:JSON.stringify({members:groupCandidates.map(m=>({id:m.id,revision:m.revision,add:fields.getAll('members').includes(m.id),before:m.shopGroups.includes(id)})).filter(m=>m.add!==m.before),name:fields.get('name'),shops:isFullAdmin?fields.getAll('shops'):groupEdit.shops,revision:groupEdit.revision})});
   setGroupEdit(null);
   setDialog(null);
   setNotice('店铺组已保存');
   if(groupId==='ungrouped')setGroupId('');
   await refreshGroups();
  }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
 }
 async function confirmDeleteGroup(){
  if(!pendingDeleteGroup||busy)return;
  const target=pendingDeleteGroup;
  setBusy(true);setError('');
  try{
   await api('/cockpit/members/shop-groups/'+encodeURIComponent(target.id)+'?revision='+encodeURIComponent(String(target.revision)),{method:'DELETE'});
   setPendingDeleteGroup(null);
   setNotice(`店铺组「${target.name}」已删除`);
   if(groupId===target.id)setGroupId('');
   await refreshGroups();
  }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
 }
 const [toolsOpen,setToolsOpen]=useState(false);
 const [email,setEmail]=useState(''),[apps,setApps]=useState<App[]>([]),[connections,setConnections]=useState<Connection[]>([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[market,setMarket]=useState(''),[search,setSearch]=useState(''),[simulation,setSimulation]=useState(false),[dialog,setDialog]=useState<{kind:string;shop?:Shop;snapshot?:ShopGroupDirectory;data?:any}|null>(null),[authorization,setAuthorization]=useState<{url:string;attemptId:string;until:number}|null>(null);
 async function load(){setLoading(true);try{const h=await api<{localShopSimulation?:boolean;cockpitOffline?:boolean}>('/health');setSimulation(!!h.localShopSimulation);if(h.cockpitOffline&&!h.localShopSimulation){setEmail('本地开发');return;}const [me,a,c]=await Promise.all([api<{email:string}>('/auth/me'),api<App[]>('/shopee/apps'),api<Connection[]>('/shops')]);void refreshGroups();setEmail(me.email);setApps(a);setConnections(c);return c;}catch(e){if((e as any)?.status===401){window.location.replace('/login?next=/cockpit/shops');return;}setError(errorMessage(e));}finally{setLoading(false);}}
 useEffect(()=>{void load();const focus=()=>void load();window.addEventListener('focus',focus);return()=>window.removeEventListener('focus',focus);},[]);
 useEffect(()=>{if(!authorization)return;let active=true,running=false;const poll=async()=>{if(!active||running)return;if(Date.now()>authorization.until){setAuthorization(null);setError('授权链接已过期，请重新发起。');return;}running=true;try{const r=await api<{status:string;shopId?:string;environment?:string}>('/shopee/authorizations/'+authorization.attemptId);if(!active)return;if(r.status==='saved'){setAuthorization(null);setNotice('授权已保存。');
    const list=await load();const matches=(list??[]).filter(c=>c.shopId===r.shopId&&c.environment===r.environment);
    if(matches.length){const c=matches[0];setDialog({kind:'manage',shop:{id:c.shopId,name:c.shopName||c.shopId,market:c.region||'',connections:matches}});}}else if(['failed','expired'].includes(r.status)){setAuthorization(null);setError('授权未完成，请重新发起。');}}catch(e){if(active)setError(errorMessage(e));}finally{running=false;}};void poll();const t=setInterval(poll,3000);return()=>{active=false;clearInterval(t);};},[authorization]);
 async function authorize(shopId?:string){if(busy)return;setBusy(true);setNotice('');setError('');try{const r=await api<{url:string;attemptId:string;expiresIn:number;complete?:boolean;checking?:boolean}>('/shopee/connect-shop',{method:'POST',body:JSON.stringify({shopId})});if(r.complete){setDialog(null);setNotice(r.checking?'授权已保存，系统正在检查连接。':'店铺已接入。');await load();return;}setAuthorization({...r,until:Date.now()+r.expiresIn*1000});setDialog(null);}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 async function check(connections:Connection[],kind:'verify'|'refresh'){setBusy(true);setError('');try{const results=await Promise.allSettled(connections.map(c=>api<{ok:boolean}>('/shops/'+c.id+'/'+kind,{method:'POST'})));setNotice(results.every(r=>r.status==='fulfilled'&&r.value.ok)?'连接已更新。':'连接检查未通过，请查看授权状态。');await load();setDialog(null);}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 async function tool(kind:string){setBusy(true);setError('');try{const data=await api<any>(kind==='audit'?'/audit-logs':'/cockpit/diagnostics');setDialog({kind,data});}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 const grouped=new Map<string,Shop>();for(const c of connections){const key=c.environment+':'+c.shopId,s=grouped.get(key)||{id:c.shopId,name:c.shopName||c.shopId,market:c.region||'',connections:[]};s.connections.push(c);grouped.set(key,s);}const groupsByShop=new Map<string,ShopGroup[]>();
 for(const group of directory?.groups??[]){
  for(const id of group.shops)groupsByShop.set(id,[...(groupsByShop.get(id)??[]),group]);
 }
 function groupsFor(shop:Shop){
  return shop.connections[0].environment==='live'?groupsByShop.get(shop.id)??[]:[];
 }
 const profiles=new Map(directory?.profiles?.map(profile=>[profile.shopId,profile]));
 const people=new Map(directory?.members.map(member=>[member.id,member]));
 const candidates=directory?.members.filter(member=>member.enabled&&member.role!=='finance')??[];
 function profileFor(shop:Shop){
  return shop.connections[0].environment==='live'?profiles.get(shop.id):undefined;
 }
 const [selected,setSelected]=useState<string[]>([]);
 const groupCandidates=(dialog?.data as ShopGroupDirectory|undefined)?.members?.filter(m=>m.enabled&&m.role==='operator'&&(isFullAdmin||!m.groupManager))??[];
 const snapshot=dialog?.snapshot;
 const operators=snapshot?.members.filter(m=>m.enabled&&m.role==='operator'&&!m.groupManager)??[];
 const [draftOwner,setDraftOwner]=useState('');
 const [direct,setDirect]=useState<string[]>([]);
 const inherited=snapshot?.members.filter(m=>m.enabled&&m.shopGroups.some(id=>selected.includes(id)))??[];
 async function saveProfile(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!dialog?.shop||!snapshot||busy)return;
  const shopId=dialog.shop.id;
  const form=new FormData(event.currentTarget);
  const sources=isFullAdmin?[...snapshot.groups.map(g=>({...g,kind:'group'})),...operators.map(m=>({...m,kind:'member'}))]:operators.map(m=>({...m,kind:'member'}));
  const changes=sources
   .map(({kind,id,revision,shops})=>({kind,id,revision,add:form.getAll(kind).includes(id),before:shops.includes(shopId)}))
   .filter(c=>c.add!==c.before);
  setBusy(true);
  setError('');
  try{
   await api('/cockpit/members/shops/'+encodeURIComponent(dialog.shop.id),{method:'PATCH',body:JSON.stringify({
    changes,alias:form.get('alias'),ownerId:form.get('ownerId')||null,revision:dialog.data?.revision??0
   })});
   setDialog(null);
   setNotice('店铺信息已保存');
   await refreshGroups();
  }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
 }
 const shops=[...grouped.values()].filter(s=>
  (!focusId||s.id===focusId&&s.connections[0].environment==="live")&&(!authStatus||connectionState(s,apps).label===authStatus)&&
  (!owner||(owner==='none'?!profileFor(s)?.ownerId:profileFor(s)?.ownerId===owner))&&
  (!groupId||(groupId==='ungrouped'?directory&&groupsFor(s).length===0:groupsFor(s).some(group=>group.id===groupId)))&&(!market||s.market===market)&&`${s.name} ${s.id} ${profileFor(s)?.alias??""}`.toLowerCase().includes(search.toLowerCase()));
 const pageHeader=<section className={styles.pageHeader}>
 <div className={styles.title}><h1>店铺管理</h1>
  {focusId&&!showGroups&&<button className="btn btn-outline" onClick={clearFocus}>查看全部店铺</button>}
  {showGroups&&<button className="btn btn-outline" onClick={()=>setShowGroups(false)}>← 返回店铺列表</button>}
 </div>{!showGroups&&<div className={styles.queryBar+' '+styles.compactQueries}><label>店铺组<select aria-label="店铺组" value={groupId} disabled={!directory} onChange={e=>setGroupId(e.target.value)}>
  <option value="">全部店铺组</option><option value="ungrouped">未分组</option>
  {directory?.groups.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}
 </select></label><label>站点<select aria-label="站点" value={market} onChange={e=>setMarket(e.target.value)}><option value="">全部站点</option>{cockpitMarkets.map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>负责人<select value={owner} disabled={!directory} onChange={e=>setOwner(e.target.value)}>
  <option value="">全部负责人</option><option value="none">未分配</option>
  {directory?.members.filter(m=>candidates.includes(m)||directory.profiles?.some(profile=>profile.ownerId===m.id)).map(m=><option key={m.id} value={m.id}>{m.name}{!m.enabled?'（离职）':''}</option>)}
 </select></label>
 <label>授权状态<select value={authStatus} onChange={e=>setAuthStatus(e.target.value)}>
  <option value="">全部状态</option>{['已授权','授权未完成','授权失效','检查中'].map(label=><option key={label}>{label}</option>)}
 </select></label>
 <label>店铺<input type="search" aria-label="搜索店铺" placeholder="名称、简称或编号"  value={search} onChange={e=>setSearch(e.target.value)}/></label><div className={styles.actions}><button className="btn btn-outline" onClick={()=>{clearFocus();setOwner('');setAuthStatus('');setMarket('');setSearch('');setGroupId('');}}>重置</button><button className="btn btn-outline" disabled={loading||busy} onClick={()=>void load()}>刷新</button></div></div>}</section>;
 return <Shell cockpit email={email} active="shops" pageHeader={pageHeader} headerContext={simulation?<span>本地模拟授权</span>:null}>
 {error&&!dialog&&!authorization&&<p className="message error" role="alert">{error}</p>}{notice&&!authorization&&<p className="message" role="status">{notice}</p>}
 {directoryError&&<p className="message error" role="alert">店铺组加载失败，{directoryError} <button className="btn btn-outline" onClick={()=>void refreshGroups()}>重试</button></p>}
 {showGroups?<Panel title={directory?`店铺组（${directory.groups.length}）`:"店铺组"} actions={isFullAdmin&&<button className="btn" disabled={!directory||busy} onClick={()=>editGroup({id:'',name:'',shops:[],revision:0})}>新增店铺组</button>}>
  {directory&&<div className="table-scroll"><table className={styles.table}>
   <thead><tr><th>组名</th><th>组内店铺</th><th>组管理员</th><th className="actions-column">操作</th></tr></thead>
   <tbody>{directory.groups.map(group=><tr key={group.id}>
    <th scope="row">{group.name}</th>
    <td>{group.shops.map(id=>directory.shops.find(shop=>shop.shopId===id)?.shopName||id).join('、')||'暂无店铺'}</td>
    <td>{managers([group])}</td>
    <td className="actions-column"><div className={styles.actions}>
     <button className="btn btn-outline" disabled={busy} onClick={()=>editGroup(group)}>编辑</button>
     <a className="btn btn-outline" href={'/cockpit/users?shopGroup='+encodeURIComponent(group.id)}>查看成员</a>
     {isFullAdmin&&<button className="btn btn-outline" disabled={busy} onClick={()=>{setError('');setPendingDeleteGroup(group);}}>删除</button>}
    </div></td>
   </tr>)}</tbody>
  </table>{!directory.groups.length&&<p className={styles.empty}>暂无店铺组</p>}</div>}
 </Panel>:<Panel title={loading?"店铺列表":`店铺列表（${shops.length}）`} actions={<><button className="btn btn-outline" disabled={!directory} onClick={()=>setShowGroups(true)}>管理店铺组</button>{isFullAdmin&&<div className={styles.toolsAnchor} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setToolsOpen(false)}} onKeyDown={e=>{if(e.key==='Escape'){setToolsOpen(false);e.currentTarget.querySelector('button')?.focus()}}}>
 <button className="btn btn-outline" aria-expanded={toolsOpen} aria-controls="shop-admin-tools" onClick={()=>setToolsOpen(v=>!v)}>连接工具 ▾</button>
 {toolsOpen&&<div id="shop-admin-tools" className={styles.toolsMenu}><button onClick={()=>window.location.assign('/cockpit/shops/ziniao-login')}>费用采集</button>{[['authorization-log','授权日志'],['diagnostics','连接诊断'],['sync','同步记录'],['audit','操作记录']].map(([k,l])=><button key={k} disabled={busy} onClick={()=>{setToolsOpen(false);if(k==='authorization-log')setDialog({kind:k});else void tool(k)}}>{l}</button>)}</div>}</div>}{isFullAdmin&&<button className="btn" disabled={loading||busy} onClick={e=>{e.currentTarget.focus();void authorize();}}>添加店铺</button>}</>}><div className="table-scroll"><table className={styles.table}><thead><tr>{['店铺','平台 / 站点','店铺组','负责人','可访问成员','授权状态','操作'].map(h=><th key={h} className={h==='操作'?'actions-column':''}>{h}</th>)}</tr></thead><tbody>{shops.map(shop=>{
  const state=connectionState(shop,apps);
  const groups=groupsFor(shop);
  const profile=profileFor(shop);
  const person=profile?.ownerId?people.get(profile.ownerId):null;
  const readers=directory?.members.filter(member=>accessSources(member,shop.id,groups).length>0);
  const latest=shop.connections.flatMap(c=>[c.verifiedAt,c.refreshedAt]).filter((v):v is string=>!!v).sort().at(-1);
  const canGroup=shop.connections[0].environment==='live'&&directory?.shops.some(s=>s.shopId===shop.id);
  return <tr key={shop.connections[0].environment+':'+shop.id}>
   <td><strong>{profile?.alias||shop.name}</strong><small>{profile?.alias&&shop.name+' · '}{shop.id}</small></td>
   <td>Shopee · {cockpitMarkets.find(([key])=>key===shop.market)?.[1]||shop.market||'未知站点'}{currencyByMarket[shop.market]&&' · '+currencyByMarket[shop.market]}</td>
   <td>{directory?<div className={ui.groups}>
    {groups.map(group=><span className={ui.group} key={group.id}>{group.name}</span>)}
    {!groups.length&&'未分组'}
   </div>:(directoryError?'加载失败':'读取中…')}</td>
   <td>{!directory?'—':person?person.name+(person.enabled?'':'（离职）'):profile?.ownerId?'原负责人已不可用':'未分配'}</td>
   <td>{canGroup&&readers?<a className={ui.group} href={'/cockpit/users?shopId='+encodeURIComponent(shop.id)} aria-label={shop.name+' 可访问成员 '+readers.length+' 人'}>{readers.length} 人 ›</a>:'—'}</td>
   <td><span className={'badge '+state.tone}>{state.label}</span>{latest&&<small>最近检查 {when(latest)}</small>}</td>
   <td className="actions-column"><div className={styles.actions}>
    {canGroup&&<button className="btn btn-outline" disabled={busy} onClick={()=>{setError('');setDraftOwner(profile?.ownerId||'');setDirect(directory?.members.filter(m=>m.enabled&&!m.groupManager&&m.shops.includes(shop.id)).map(m=>m.id)??[]);setSelected(groups.map(g=>g.id));setDialog({kind:'profile',shop,data:profile,snapshot:directory??undefined});}}>编辑</button>}
    {isFullAdmin&&<button className={state.action?'btn':'btn btn-outline'} disabled={busy} onClick={e=>{
    e.currentTarget.focus();
    if(state.action)void authorize(shop.id);
    else setDialog({kind:'manage',shop});
   }}>{state.action||'查看授权'}</button>}</div></td>
  </tr>;
 })}</tbody></table>{!shops.length&&<div className={styles.empty}>{loading?'正在读取店铺…':grouped.size?'没有符合条件的店铺':'暂无已连接店铺'}</div>}</div></Panel>}

 {dialog&&<Dialog title={dialog.kind==='profile'?'编辑店铺':dialog.kind==='shop-groups'?(groupEdit?.id?'编辑店铺组':'新增店铺组'):dialog.kind==='authorization-log'?'授权日志':dialog.kind==='manage'?'店铺连接':dialog.kind==='audit'?'操作记录':dialog.kind==='sync'?'同步记录':'连接诊断'} onClose={()=>{if(!busy)setDialog(null);}}>
 {error&&<p className="message error" role="alert">{error}</p>}
 {dialog.kind==='profile'&&dialog.shop&&<form className={styles.form} onSubmit={saveProfile}>
  <strong>{dialog.shop.name} · {dialog.shop.id}</strong>
  <label>店铺简称<input name="alias" maxLength={60} defaultValue={dialog.data?.alias} placeholder="留空显示平台店铺名"/></label>
  <label>负责人<select name="ownerId" value={draftOwner} onChange={e=>setDraftOwner(e.target.value)}>
   <option value="">未分配</option>
   {dialog.data?.ownerId&&!candidates.some(m=>m.id===dialog.data.ownerId)&&<option value={dialog.data.ownerId}>原负责人已不可用，请重新选择</option>}
   {candidates.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
  </select></label>
  {isFullAdmin?<fieldset className={ui.shopOptions}><legend>所属店铺组</legend>
   {snapshot?.groups.map(g=><label key={g.id}><input type="checkbox" name="group" value={g.id} checked={selected.includes(g.id)} onChange={e=>setSelected(e.target.checked?[...selected,g.id]:selected.filter(id=>id!==g.id))}/>{g.name}</label>)}
   {!snapshot?.groups.length&&<span>暂无分组，可在「管理店铺组」中新建。</span>}
  </fieldset>:<fieldset className={ui.shopOptions}><legend>所属店铺组</legend>
   <p>{snapshot?.groups.filter(g=>selected.includes(g.id)).map(g=>g.name).join('、')||'未分组'}（调整分组归属请联系全公司超级管理员）</p>
  </fieldset>}
  <fieldset className={ui.shopOptions}><legend>直接授权给运营</legend>
   {operators.map(m=><label key={m.id}><input type="checkbox" name="member" value={m.id} checked={direct.includes(m.id)} onChange={e=>setDirect(e.target.checked?[...direct,m.id]:direct.filter(id=>id!==m.id))}/>{m.name}</label>)}
   {!operators.length&&<span>暂无可分配的运营账号</span>}
  </fieldset>
  <small>通过分组可访问本店的成员　{inherited.map(m=>m.name).join('、')||'无'}</small>
  {draftOwner&&!direct.includes(draftOwner)&&!inherited.some(m=>m.id===draftOwner)&&!snapshot?.members.some(m=>m.id===draftOwner&&m.role==='admin')&&<p className="message" role="status">所选负责人还不能查看本店。{operators.some(m=>m.id===draftOwner)?<button type="button" className="btn btn-outline" onClick={()=>setDirect([...direct,draftOwner])}>同时授权给负责人</button>:'请检查成员状态和店铺组。'}</p>}
  <small>全公司超级管理员可访问所有店铺，按组管理员仅可访问所属组。</small>
  <div className={styles.actions}><button type="button" className="btn btn-outline" onClick={()=>setDialog(null)}>取消</button><button className="btn" disabled={busy}>保存</button></div>
 </form>}
 {dialog.kind==='shop-groups'&&<div className={styles.orderStack}>
  {groupEdit&&<form key={groupEdit.id} className={styles.form} onSubmit={saveGroup}>
   <label>组名<input name="name" maxLength={60} defaultValue={groupEdit.name} required/></label>
   {groupEdit.id&&<p className="muted">调整店铺后，组内成员的可见范围会同步更新。</p>}
   <fieldset className={ui.shopOptions}><legend>组内店铺</legend>
    {!isFullAdmin&&<p className="muted">增删组内店铺请联系全公司超级管理员，此处可调整组名与组内运营。</p>}
    {isFullAdmin&&dialog.data.shops.length>6&&<input type="search" aria-label="搜索组内店铺" placeholder="搜索店铺名称或编号" value={shopQuery} onChange={e=>setShopQuery(e.target.value)}/>}
    {(dialog.data as ShopGroupDirectory).shops.filter(shop=>isFullAdmin||groupEdit.shops.includes(shop.shopId)).map(shop=><label key={shop.shopId} hidden={![shop.shopId,shop.shopName].join(' ').toLowerCase().includes(shopQuery.trim().toLowerCase())}>
    <input type="checkbox" name="shops" value={shop.shopId} defaultChecked={groupEdit.shops.includes(shop.shopId)} disabled={!isFullAdmin}/>{shop.shopName}
   </label>)}</fieldset>

   <fieldset className={ui.shopOptions}><legend>组内成员</legend>
    {groupCandidates.map(m=><label key={m.id}><input type="checkbox" name="members" value={m.id} defaultChecked={m.shopGroups.includes(groupEdit.id)}/>{m.name}{m.groupManager?' · 组管理员':''}</label>)}
    {!groupCandidates.length&&<span>暂无在职运营，可先保存分组，再到用户管理新增成员。</span>}
   </fieldset>
   <small>勾选后可访问组内全部店铺。移出本组仍保留其他授权。</small>
   <div className={styles.actions}><button type="button" className="btn btn-outline" onClick={()=>setDialog(null)}>取消</button><button className="btn" disabled={busy||groupEdit.shops.some(id=>!(dialog.data as ShopGroupDirectory).shops.some(shop=>shop.shopId===id))}>保存店铺组</button></div>
   {groupEdit.shops.some(id=>!(dialog.data as ShopGroupDirectory).shops.some(shop=>shop.shopId===id))&&<p role="alert">组内有店铺连接中断，请恢复连接后再编辑。</p>}
  </form>}
 </div>}
 {dialog.kind==='authorization-log'&&<ShopAuthorizationLog apps={apps} connections={connections}/>}
 {dialog.kind==='manage'&&dialog.shop&&(()=>{
  const shop=dialog.shop;
  const state=connectionState(shop,apps);
  return <div className={styles.orderStack}><strong>{shop.name}</strong><span className="muted">{state.label}</span>
   {state.action&&<button className="btn" disabled={busy} onClick={()=>void authorize(shop.id)}>{state.action}</button>}
   <div className={styles.actions}><button className="btn btn-outline" disabled={busy} onClick={()=>void check(shop.connections,'verify')}>检查连接</button><button className="btn btn-outline" disabled={busy} onClick={()=>void check(shop.connections,'refresh')}>更新连接</button></div>
  </div>;})()}
 {dialog.kind==='audit'&&<div className="table-scroll"><table className={styles.table}><thead><tr><th>时间</th><th>操作</th><th>结果</th></tr></thead><tbody>{dialog.data?.map((r:any)=><tr key={r.id}><td>{when(r.createdAt)}</td><td>{({GROUP_MEMBER_ADDED:'加入店铺组',GROUP_MEMBER_REMOVED:'移出店铺组',SHOP_HANDOVER:'交接店铺负责人',SHOP_ACCESS_ADDED:'新增店铺访问范围',SHOP_ACCESS_REMOVED:'移除店铺访问范围',AUTH_START:'发起授权',AUTH_COMPLETE:'保存授权',SHOP_VERIFY:'检查连接',COCKPIT_SHOP_PROFILE_SAVED:'编辑店铺',COCKPIT_SHOP_GROUP_SAVED:'保存店铺组',COCKPIT_SHOP_GROUP_DELETED:'删除店铺组',TOKEN_REFRESH:'更新连接'} as Record<string,string>)[r.action]||r.action}</td><td>{({SUCCESS:'成功',OK:'成功',PENDING:'处理中',FAILED:'失败'} as Record<string,string>)[r.result]||r.result}</td></tr>)}</tbody></table></div>}
 {dialog.kind==='sync'&&<div className="table-scroll"><table className={styles.table}><thead><tr><th>检查时间</th><th>结果</th></tr></thead><tbody>{dialog.data?.jobs?.map((j:any,i:number)=><tr key={i}><td>{when(j.at)}</td><td>{j.issues?.length?j.issues.map((x:any)=>x.shop+'：'+x.message).join('；'):'同步检查正常'}</td></tr>)}</tbody></table>{!dialog.data?.jobs?.length&&<p className="muted">暂无后台同步记录。</p>}</div>}
 {dialog.kind==='diagnostics'&&<div className="table-scroll"><table className={styles.table}><thead><tr><th>店铺</th><th>接入内容</th><th>状态</th><th>最近检查</th></tr></thead><tbody>{dialog.data?.connections?.map((c:any)=><tr key={c.id}><td>{c.shop}</td><td>{c.purpose}</td><td>{c.status==='CONNECTED'?'连接正常':'需检查授权'}</td><td>{when(c.verifiedAt)}</td></tr>)}</tbody></table></div>}
 </Dialog>}
 {pendingDeleteGroup&&<Dialog title="删除店铺组" onClose={()=>{if(!busy){setPendingDeleteGroup(null);setError('');}}}>
  <div className={styles.form}>
   {error&&<p className="message error" role="alert">{error}</p>}
   <p>确认删除店铺组「<strong>{pendingDeleteGroup.name}</strong>」吗？</p>
   <p className="muted">当前包含 {pendingDeleteGroup.shops.length} 家店铺。删除后不会删除店铺和成员账号，仅取消本组绑定；仅靠本组访问店铺的运营将不再看到组内店铺。</p>
   <div className={styles.actions}><button type="button" className="btn btn-outline" disabled={busy} onClick={()=>{setPendingDeleteGroup(null);setError('');}}>取消</button><button type="button" className="btn" disabled={busy} onClick={()=>void confirmDeleteGroup()}>{busy?'删除中…':'确认删除'}</button></div>
  </div>
 </Dialog>}
 {authorization&&<Dialog title={simulation?'模拟店铺授权':'授权店铺'} onClose={()=>setAuthorization(null)}><div className={styles.form}><p>在已登录店铺的浏览器中打开链接，授权后自动更新。</p><label>授权链接<input aria-label="授权链接" readOnly value={authorization.url} onFocus={e=>e.currentTarget.select()}/></label><div className={styles.actions}><button className="btn btn-outline" onClick={()=>void navigator.clipboard.writeText(authorization.url).then(()=>setNotice('链接已复制。')).catch(()=>setError('请选中链接后手动复制。'))}>复制链接</button><button className="btn" onClick={()=>window.open(authorization.url,'_blank','noopener,noreferrer')}>立即授权</button></div>{notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}</div></Dialog>}
 </Shell>;
}
