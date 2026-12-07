'use client';
import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {Button} from '@/components/ui/button';
import {Dialog} from '@/components/dialog';
import {Shell} from '@/components/shell';
import {api, errorMessage} from '@/lib/api';
import {useCockpitIdentity, type CockpitRole} from '@/lib/cockpit-access';
import {Panel} from '../prototype-ui';
import {Pagination, useTablePagination} from '../pagination';
import Workbench from '../workbench';
import styles from '../cockpit.module.css';

type Member = {
  id:string; email:string; name:string; role:CockpitRole; shops:string[];
  sales:boolean; commission:boolean; enabled:boolean; revision:number;
};
type Shop = {shopId:string; shopName:string};
type Directory = {members:Member[]; shops:Shop[]};
const roles = {admin:'管理员', operator:'运营', finance:'财务'};

export default function UsersPage() {
  const identity = useCockpitIdentity();
  if (identity?.local) return <Workbench section="users"/>;
  return <MemberDirectory email={identity?.email || ''}/>;
}

function MemberDirectory({email}:{email:string}) {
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
  const members = data?.members || [];
  const shops = new Map(data?.shops.map(s=>[s.shopId,s.shopName]));
  const page = useTablePagination(members.length,'members');
  const selected = edit && edit!=='new' ? edit : null;

  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !edit) return;
    const fields = new FormData(event.currentTarget);
    const permissions = {
      name:String(fields.get('name')||'').trim(), role:fields.get('role'),
      shops:fields.getAll('shops'), sales:fields.has('sales'), commission:fields.has('commission'), enabled:fields.has('enabled')
    };
    if (!permissions.name) {setError('请填写姓名。');return;}
    setBusy(true); setError(''); setNotice('');
    try {
      if (selected) await api('/cockpit/members/'+encodeURIComponent(selected.id),{
        method:'PATCH',body:JSON.stringify({...permissions,revision:selected.revision})
      });
      else await api('/cockpit/members',{
        method:'POST',body:JSON.stringify({...permissions,email:String(fields.get('email')||'').trim(),password:fields.get('password')})
      });
      setEdit(null);
      setNotice(selected?'成员权限已保存。':'成员账号已创建。');
      refresh();
    } catch(e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return <Shell cockpit active="users" email={email} pageHeader={<section className={styles.pageHeader}><div className={styles.title}><h1>用户管理</h1></div></section>}>
    {notice&&<p role="status" className="message">{notice}</p>}
    {error&&!edit&&<p role="alert" className="message error">{error}</p>}
    <Panel title="成员与权限" actions={<><Button variant="outline" onClick={refresh}>刷新</Button><Button disabled={!data} onClick={()=>{setError('');setEdit('new');}}>新增成员</Button></>}>
      <div className="table-scroll"><table className={styles.table}><thead><tr>
        {['成员','角色','可见店铺','销售数据','达人佣金','状态','操作'].map(label=><th key={label}>{label}</th>)}
      </tr></thead><tbody>
        {members.slice(page.start,page.end).map(member=><tr key={member.id}>
          <td>{member.name}<small>{member.email}</small></td><td>{roles[member.role]}</td>
          <td className={styles.name}>{member.role==='admin'?'全部店铺':member.shops.map(id=>shops.get(id)||id).join('、')||'未分配'}</td>
          <td>{member.sales?'可见':'隐藏'}</td><td>{member.commission?'可见':'隐藏'}</td><td>{member.enabled?'已启用':'已停用'}</td>
          <td className="actions-column">{member.role!=='admin'&&<button className="btn btn-outline" onClick={()=>{setError('');setEdit(member);}}>编辑</button>}</td>
        </tr>)}
      </tbody></table></div>
      {!members.length&&!error&&<p className="muted">{data?'暂无成员':'正在读取成员…'}</p>}
      <Pagination {...page} total={members.length}/>
    </Panel>
    {edit&&data&&<Dialog title={selected?'编辑成员':'新增成员'} onClose={()=>{if(!busy){setEdit(null);setError('');refresh();}}}>
      <form className={styles.form} onSubmit={save}>
        <label>姓名<input name="name" required maxLength={60} defaultValue={selected?.name}/></label>
        <label>登录邮箱<input name="email" type="email" autoComplete="off" required readOnly={!!selected} defaultValue={selected?.email}/></label>
        {!selected&&<label>初始密码<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} placeholder="12 至 128 个字符"/></label>}
        <label>角色<select name="role" defaultValue={selected?.role||'operator'}><option value="operator">运营</option><option value="finance">财务</option></select></label>
        <p className="muted">运营可为负责的计划设置提醒、处理预警和保存投放草稿。财务可查看获授权的数据。平台预算和目标回报由管理员提交。</p>
        <fieldset><legend>可见店铺</legend>{!data.shops.length&&<p>暂无已连接店铺。</p>}
          {Array.from(new Set([...shops.keys(),...(selected?.shops||[])])).map(id=><label key={id}><input type="checkbox" name="shops" value={id} disabled={!shops.has(id)} defaultChecked={shops.has(id)&&selected?.shops.includes(id)}/>{shops.get(id)||id+'（已断开）'}</label>)}
        </fieldset>
        <label><input type="checkbox" name="sales" defaultChecked={selected?.sales??false}/>查看销售数据</label>
        <label><input type="checkbox" name="commission" defaultChecked={selected?.commission??false}/>查看达人佣金</label>
        <label><input type="checkbox" name="enabled" defaultChecked={selected?.enabled??true}/>启用成员账号</label>
        {error&&<p role="alert" className="message error">{error}</p>}
        <div className={styles.actions}><Button variant="outline" type="button" disabled={busy} onClick={()=>{setEdit(null);setError('');refresh();}}>取消</Button>
          <Button type="submit" disabled={busy}>{busy?'保存中…':'保存成员'}</Button></div>
      </form>
    </Dialog>}
  </Shell>;
}
