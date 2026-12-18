'use client';
import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {accessSources,shopLink} from '../shop-access';
import {Button} from '@/components/ui/button';
import {Dialog} from '@/components/dialog';
import {Shell} from '@/components/shell';
import {api, errorMessage} from '@/lib/api';
import {analyticsMenus,canOpenWorkspace,commerceMenus,memberMenus,useCockpitIdentity, type CockpitRole} from '@/lib/cockpit-access';
import {Panel} from '../prototype-ui';
import {Pagination, useTablePagination} from '../pagination';
import Workbench from '../workbench';
import styles from '../cockpit.module.css';
import ui from './members.module.css';

type Member = {
  id:string; email:string; name:string; role:CockpitRole; shops:string[]; shopGroups?:string[]; groupManager?:boolean; crossGroup?:boolean;
  hiddenMenus?:string[]; sales:boolean; commission:boolean; enabled:boolean; revision:number;
};
type Shop = {shopId:string; shopName:string};
type Directory = {profiles?:{revision:number;shopId:string;alias:string;ownerId:string|null}[];members:Member[]; shops:Shop[]; groups?:{id:string;name:string;shops:string[]}[]};
const roles = {admin:'超级管理员', operator:'运营', finance:'财务'};

export default function UsersPage() {
  const identity = useCockpitIdentity();
  if (identity?.local) return <Workbench section="users"/>;
  return <MemberDirectory email={identity?.email || ''}/>;
}

function MemberDirectory({email}:{email:string}) {
  const identity = useCockpitIdentity();
  const isFullAdmin = identity?.role === 'admin';
  const isGroupManager = !!identity?.groupManager && !isFullAdmin;
  const [data,setData] = useState<Directory | null>(null);
  const [edit,setEdit] = useState<Member | 'new' | null>(null);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [revision,setRevision] = useState(0);
  const [busy,setBusy] = useState(false);
  const refresh = useCallback(()=>setRevision(n=>n+1),[]);
  useEffect(()=>{
    const abort = new AbortController();
    setError('');
    api<Directory>('/cockpit/members',{signal:abort.signal}).then(result=>{
      if (!abort.signal.aborted) setData(result);
    }).catch(e=>{if (!abort.signal.aborted) {setError(errorMessage(e));setData(null);}});
    return ()=>abort.abort();
  },[revision]);
  const [query,setQuery]=useState(''), [role,setRole]=useState(''), [status,setStatus]=useState('');
  const [shop,setShop]=useState('');
  const [enabled,setEnabled]=useState(true);
  useEffect(()=>{
    setShop(new URLSearchParams(location.search).get('shopId')||'');
    const reload=()=>{if(!edit)refresh()};
    window.addEventListener('focus',reload);
    return ()=>window.removeEventListener('focus',reload);
  },[edit,refresh]);
  function changeShop(value:string){
    setShop(value);
    const url=new URL(location.href);
    if(value)url.searchParams.set('shopId',value);
    else url.searchParams.delete('shopId');
    history.replaceState(history.state,'',url);
  }
  const [group,setGroup]=useState('');
  useEffect(()=>setGroup(new URLSearchParams(window.location.search).get('shopGroup')||''),[]);
  function changeGroup(value:string){
    setGroup(value);
    const url=new URL(window.location.href);
    if(value)url.searchParams.set('shopGroup',value);
    else url.searchParams.delete('shopGroup');
    window.history.replaceState(window.history.state,'',url);
  }
  const [groupSelection,setGroupSelection]=useState<string[]>([]);
  const [shopSelection,setShopSelection]=useState<string[]>([]);
  const [formRole,setFormRole]=useState<'admin'|'operator'|'finance'|'manager'>('operator');
  function openEditor(member:Member|null){
    setError('');
    setEnabled(member?.enabled??true);
    setFormRole(
      isGroupManager
        ? 'operator'
        : member?.role==='admin'
          ? 'admin'
          : member?.groupManager
            ? 'manager'
            : member?.role==='finance'
              ? 'finance'
              : 'operator'
    );
    const defaultGroups = member
      ? member.shopGroups??[]
      : group&&data?.groups?.some(g=>g.id===group)
        ? [group]
        : isGroupManager&&data?.groups?.length===1
          ? [data.groups[0].id]
          : [];
    setGroupSelection(defaultGroups);
    setShopSelection(member?member.shops:shop&&data?.shops.some(s=>s.shopId===shop)?[shop]:[]);
    setEdit(member??'new');
  }
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>setNotice(''),3500);
    return ()=>clearTimeout(timer);
  },[notice]);
  const shops = new Map(data?.shops.map(s=>[s.shopId,data.profiles?.find(p=>p.shopId===s.shopId)?.alias||s.shopName]));
  const needle=query.trim().toLowerCase();
  const members=(data?.members||[]).filter(m=>(!shop||shops.has(shop)&&accessSources(m,shop,data?.groups??[]).length>0)&&(!group||m.shopGroups?.includes(group))&&(!role||(m.groupManager?'admin':m.role)===role)&&(!status||m.enabled===(status==='enabled'))&&
    (!needle||[m.name,m.email].some(v=>v.toLowerCase().includes(needle))));
  const page = useTablePagination(members.length,JSON.stringify([needle,role,status,group,shop]));
  const close=()=>{if(!busy){setEdit(null);setError('');}};
  const selected = edit && edit!=='new' ? edit : null;

  const owned=selected?data?.profiles?.filter(p=>p.ownerId===selected.id)??[]:[];
  const visibleShopIds=new Set(data?.groups?.filter(g=>groupSelection.includes(g.id)).flatMap(g=>g.shops));
  if(formRole==='operator'||formRole==='finance')for(const id of shopSelection)visibleShopIds.add(id);

  function canEditMember(member:Member){
    if(member.email===email)return false;
    if(isFullAdmin)return member.role!=='admin'||member.revision>0;
    if(isGroupManager)return member.role==='operator'&&!member.groupManager;
    return false;
  }

  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !edit) return;
    const fields = new FormData(event.currentTarget);
    const chosenRole = isGroupManager ? 'operator' : String(fields.get('role') || 'operator');
    const isAdminTarget = chosenRole === 'admin';
    const rawPassword = String(fields.get('password') || '');
    const permissions = {
      name:String(fields.get('name')||'').trim(),
      role:chosenRole,
      hiddenMenus:isAdminTarget?[]:Object.keys(memberMenus).filter(key=>!fields.getAll('menus').includes(key)),
      shops:isAdminTarget||chosenRole==='manager'?[]:fields.getAll('shops'),
      shopGroups:isAdminTarget?[]:fields.getAll('shopGroups'),
      sales:isAdminTarget?true:fields.has('sales'),
      commission:isAdminTarget?true:fields.has('commission'),
      enabled:fields.get('accountState')==='enabled'
    };
    if (!permissions.name) {setError('请填写姓名。');return;}
    if(chosenRole==='manager'&&!permissions.shopGroups.length){setError('请至少选择一个店铺组。');return;}
    if (rawPassword && (rawPassword.length < 12 || rawPassword.length > 128)) {
      setError('密码长度须为 12 至 128 个字符。');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      if (selected) await api('/cockpit/members/'+encodeURIComponent(selected.id),{
        method:'PATCH',body:JSON.stringify({
          ...permissions,
          ...(rawPassword?{password:rawPassword}:{}),
          revision:selected.revision,
          handover:!enabled&&selected.enabled?owned.map(p=>({shopId:p.shopId,revision:p.revision,ownerId:fields.get('owner-'+p.shopId)||null})):undefined
        })
      });
      else await api('/cockpit/members',{
        method:'POST',body:JSON.stringify({...permissions,email:String(fields.get('email')||'').trim(),password:rawPassword})
      });
      setEdit(null);
      setNotice(selected?(rawPassword?'成员权限已保存，密码已重置并要求对方重新登录。':'成员权限已保存。'):'成员账号已创建。');
      refresh();
    } catch(e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function renderMenusCell(member:Member){
    if(member.role==='admin')return '全部菜单';
    const openedAnalytics=Object.entries(analyticsMenus).filter(([key])=>canOpenWorkspace({...member,local:false},key)).map(([,label])=>label);
    const openedCommerce=Object.entries(commerceMenus).filter(([key])=>canOpenWorkspace({...member,local:false},key)).map(([,label])=>label);
    const total=openedAnalytics.length+openedCommerce.length;
    if(!total)return '未开放';
    const summary=`经营与广告 ${openedAnalytics.length}/${Object.keys(analyticsMenus).length} · 商品与促销 ${openedCommerce.length}/${Object.keys(commerceMenus).length}`;
    return <details><summary>{summary}</summary>
      <div className={ui.access}><small>经营与广告：{openedAnalytics.join('、')||'未开放'}</small></div>
      <div className={ui.access}><small>商品与促销：{openedCommerce.join('、')||'未开放'}</small></div>
    </details>;
  }

  return <Shell cockpit active="users" email={email} pageHeader={<section className={styles.pageHeader}><div className={styles.title}><h1>用户管理</h1>{isGroupManager&&<span className="muted">当前为店铺组管理员视角，仅管理所属店铺组内的运营账号</span>}</div></section>}>
    {notice&&<div role="status" className={ui.toast}>{notice}</div>}
    {error&&!edit&&<p role="alert" className="message error">{error}</p>}
    <Panel title={shop?'可访问成员 · '+(shops.get(shop)||'店铺不可用'):'成员与权限'} actions={<>{shop&&<a className="btn btn-outline" href={shopLink(shop)}>查看店铺</a>}{group&&<a className="btn btn-outline" href="/cockpit/shops?view=groups">管理店铺组</a>}<Button variant="outline" onClick={refresh}>刷新</Button><Button disabled={!data} onClick={()=>openEditor(null)}>{isGroupManager?'新增本组运营':'新增成员'}</Button></>}>
      <div className={styles.queryBar+' '+styles.compactQueries}>
        <label>店铺<select value={shop} onChange={e=>changeShop(e.target.value)}><option value="">全部店铺</option>
          {shop&&!shops.has(shop)&&<option value={shop}>{data?'店铺不可用':'读取中…'}</option>}
          {[...shops].map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>店铺组<select value={group} onChange={e=>changeGroup(e.target.value)}>
          <option value="">全部店铺组</option>
          {group&&!data?.groups?.some(g=>g.id===group)&&<option value={group}>{data?'该组不可用':'读取中…'}</option>}
          {data?.groups?.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
        </select></label>
        <label>角色<select value={role} onChange={e=>setRole(e.target.value)}><option value="">全部角色</option>{Object.entries(roles).filter(([key])=>key!=='finance'||data?.members.some(m=>m.role==='finance')).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
        <label>状态<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">全部状态</option><option value="enabled">在职</option><option value="disabled">离职</option></select></label>
        <label>搜索<input type="search" placeholder="姓名或登录邮箱" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <div className={styles.actions}><Button variant="outline" disabled={!shop&&!group&&!role&&!status&&!query} onClick={()=>{changeShop('');changeGroup('');setRole('');setStatus('');setQuery('');}}>重置</Button></div>
      </div>
      <div className="table-scroll"><table className={styles.table}><thead><tr>
        {['成员','角色','可见店铺','可见数据','可用菜单','账号状态','操作'].map(label=><th className={label==="操作"?"actions-column":undefined} key={label}>{label}</th>)}
      </tr></thead><tbody>
        {members.slice(page.start,page.end).map(member=><tr key={member.id}>
          <td className={styles.name}><strong>{member.name}</strong>{member.name!==member.email&&<small>{member.email}</small>}{member.crossGroup&&<small>含其他组权限</small>}</td><td>{member.groupManager?<>{roles.admin}<small>按店铺组</small></>:member.role==='admin'?<>{roles.admin}<small>全部店铺</small></>:roles[member.role]}</td>
          <td className={styles.name}>{!member.enabled?'已停用':member.role==='admin'&&!shop?'全部店铺':(()=>{
            const entries=[...shops].filter(([id])=>!shop||shop===id).map(([id,name])=>({id,name,sources:accessSources(member,id,data?.groups??[])})).filter(item=>item.sources.length);
            if(!entries.length)return '暂无可访问店铺';
            const list=entries.map(({id,name,sources})=><div className={ui.access} key={id}><a href={shopLink(id)}>{name}</a><small>{sources.join('、')}{data?.profiles?.some(p=>p.ownerId===member.id&&p.shopId===id)?' · 负责人':''}</small></div>);
            return entries.length>2?<details><summary>查看 {entries.length} 家店铺</summary>{list}</details>:list;
          })()}</td>
          <td>{member.role==='admin'?'全部数据':[member.sales&&'销售数据',member.commission&&'达人佣金'].filter(Boolean).join('、')||'未授权'}</td>
          <td>{renderMenusCell(member)}</td>
          <td><span className={'badge '+(member.enabled?'good':'')}>{member.enabled?'在职':'离职'}</span></td>
          <td className="actions-column">{canEditMember(member)?<Button variant="outline" onClick={()=>openEditor(member)}>编辑权限</Button>:<span className="muted">{member.email===email?'当前账号':member.role==='admin'?'系统管理员':'只读'}</span>}</td>
        </tr>)}
      </tbody></table></div>
      {!members.length&&!error&&<p className="muted">{data?'没有符合条件的成员':'正在读取成员…'}</p>}
      {members.length>10&&<Pagination {...page} total={members.length}/>}
    </Panel>
    {edit&&data&&<Dialog title={selected?'编辑成员':isGroupManager?'新增本组运营':'新增成员'} className={styles.orderDrawer} onClose={close}>
      <form className={ui.editor} onSubmit={save}>
        <div className={ui.body}>
          <fieldset className={ui.account}><legend>账号信息</legend>
            <label>姓名<input name="name" required maxLength={60} defaultValue={selected?.name}/></label>
            <label>登录邮箱<input name="email" type="email" autoComplete="off" required readOnly={!!selected} defaultValue={selected?.email}/></label>
            {!selected
              ?<label>初始密码<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} placeholder="12 至 128 个字符"/></label>
              :<label>重置密码<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} placeholder="留空不修改；填写后对方须重新登录"/></label>}
            <label>账号状态<select name="accountState" value={enabled?'enabled':'disabled'} onChange={e=>setEnabled(e.target.value==='enabled')}><option value="enabled">在职</option><option value="disabled" disabled={!!(isGroupManager&&selected?.crossGroup)}>离职{isGroupManager&&selected?.crossGroup?'（跨组成员需总管理员办理）':''}</option></select></label>
          </fieldset>
          {isGroupManager&&selected?.crossGroup&&<p className="message" role="status">该运营同时拥有其他店铺组权限，本次保存仅更新你所管分组内的权限，不会影响其他组。</p>}
          {owned.length>0&&<fieldset><legend>{!enabled&&selected?.enabled?'交接店铺':'负责店铺'}</legend>
            {!enabled&&selected?.enabled?<><p>保存后原账号将退出登录。接手人须已有对应店铺权限。</p>
             {owned.map(p=><label key={p.shopId}>{shops.get(p.shopId)||p.shopId}
              <select name={'owner-'+p.shopId}><option value="">暂不分配负责人</option>
               {data.members.filter(m=>m.id!==selected.id&&m.role!=='finance'&&accessSources(m,p.shopId,data.groups??[]).length>0).map(m=><option value={m.id} key={m.id}>{m.name}</option>)}
              </select></label>)}</>:<p>{owned.map(p=>shops.get(p.shopId)||p.shopId).join('、')}</p>}
          </fieldset>}
          <fieldset><legend>角色与操作权限</legend>
            <label>角色<select name="role" value={formRole} disabled={isGroupManager} onChange={e=>setFormRole(e.target.value as typeof formRole)}>
              <option value="operator">运营</option>
              {isFullAdmin&&<option value="manager">超级管理员（按店铺组）</option>}
              {isFullAdmin&&<option value="admin">超级管理员（全部店铺）</option>}
              {isFullAdmin&&selected?.role==='finance'&&<option value="finance">财务（原有角色）</option>}
            </select></label>
            {isGroupManager&&<p>店铺组管理员仅可创建与管理本组内的运营账号。</p>}
            {formRole==='admin'&&<p>全公司超级管理员可访问全部店铺、全部菜单，并管理成员与店铺组。</p>}
            {formRole==='manager'&&!data?.groups?.length&&<p>请先在<a href="/cockpit/shops?view=groups">店铺管理</a>创建店铺组。</p>}
            {formRole==='manager'&&<p>可管理所选店铺组内的店铺信息与运营账号，不能操作其他组或全公司设置。</p>}
          </fieldset>
          {formRole!=='admin'&&!!data?.groups?.length&&<fieldset><legend>店铺组</legend>
            <div className={ui.options}>{data.groups.map(group=><label key={group.id}><input type="checkbox" name="shopGroups" value={group.id} checked={groupSelection.includes(group.id)} onChange={e=>setGroupSelection(e.target.checked?[...groupSelection,group.id]:groupSelection.filter(id=>id!==group.id))}/>{group.name}（{group.shops.length} 家）</label>)}</div>
          </fieldset>}
          {formRole!=='admin'&&formRole!=='finance'&&<p>开启广告监控后，成员可调整授权店铺的广告预算和目标回报。</p>}
          {formRole!=='admin'&&formRole!=='manager'&&<fieldset><legend>单独授权的店铺</legend>
            {!shops.size&&!selected?.shops.length&&<p>暂无已连接店铺。</p>}
            <div className={ui.options}>{Array.from(new Set([...shops.keys(),...(selected?.shops||[])])).map(id=><label key={id}><input type="checkbox" name="shops" value={id} checked={shopSelection.includes(id)} onChange={e=>setShopSelection(e.target.checked?[...shopSelection,id]:shopSelection.filter(value=>value!==id))}/><span>{shops.get(id)||'已断开的店铺'}<small>店铺编号 {id}</small></span></label>)}</div>
          </fieldset>}
          <fieldset><legend>可访问店铺</legend><p>{!enabled?'离职后无法访问店铺':formRole==='admin'?'全部店铺（含后续新增店铺）':[...visibleShopIds].filter(id=>shops.has(id)).map(id=>shops.get(id)).join('、')||'未分配店铺'}</p></fieldset>
          {formRole!=='admin'&&<>
            <fieldset><legend>经营与广告菜单</legend>
              <div className={ui.options}>{Object.entries(analyticsMenus).map(([key,label])=><label key={key}><input type="checkbox" name="menus" value={key} defaultChecked={!selected?.hiddenMenus?.includes(key)}/>{label}</label>)}</div>
            </fieldset>
            <fieldset><legend>商品与促销菜单</legend>
              <div className={ui.options}>{Object.entries(commerceMenus).map(([key,label])=><label key={key}><input type="checkbox" name="menus" value={key} defaultChecked={!selected?.hiddenMenus?.includes(key)}/>{label}</label>)}</div>
              <small>需账号名下至少有 1 家可访问店铺，勾选的商品与促销菜单才会生效。</small>
            </fieldset>
            <fieldset><legend>可见数据</legend>
              <div className={ui.options}><label><input type="checkbox" name="sales" defaultChecked={selected?.sales??false}/>销售数据</label>
              <label><input type="checkbox" name="commission" defaultChecked={selected?.commission??false}/>达人佣金</label></div>
            </fieldset>
          </>}
        </div>
        <footer className={ui.footer}>{error?<p role="alert">{error}</p>:<span role="status">{formRole==='admin'?(enabled?'全部店铺':'离职后停用'):`可见店铺 ${enabled?[...visibleShopIds].filter(id=>shops.has(id)).length:0} 家`}</span>}<Button variant="outline" type="button" disabled={busy} onClick={close}>取消</Button>
          <Button type="submit" disabled={busy||(formRole==='manager'&&!data?.groups?.length)}>{busy?'保存中…':selected?'保存修改':'创建成员'}</Button></footer>
      </form>
    </Dialog>}
  </Shell>;
}
