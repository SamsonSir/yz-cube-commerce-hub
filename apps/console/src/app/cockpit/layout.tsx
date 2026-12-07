'use client';
import Link from 'next/link';
import {Shell} from '@/components/shell';
import {usePathname} from 'next/navigation';
import {useEffect, useState, type ReactNode} from 'react';
import {api, errorMessage} from '@/lib/api';
import {canOpenWorkspace, CockpitIdentityContext, type CockpitIdentity} from '@/lib/cockpit-access';

type Me = {
  email: string;
  role: string;
  cockpit?: Pick<CockpitIdentity,'role'|'sales'|'commission'|'shops'> & {enabled: boolean};
};

export default function CockpitLayout({children}: {children: ReactNode}) {
  const pathname = usePathname();
  const [identity, setIdentity] = useState<CockpitIdentity | null>(null);
  const [error, setError] = useState('');
  const [retry,setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const health = await api<{cockpitOffline?: boolean; cockpitLive?: boolean}>('/health');
        let current: CockpitIdentity;
        if (health.cockpitOffline && !health.cockpitLive) {
          current = {local:true, email:'本地开发', role:'admin', shops:[], sales:true, commission:true};
        } else {
          const me = await api<Me>('/auth/me');
          if (me.role === 'ADMIN') {
            current = {local:false, email:me.email, role:'admin', shops:[], sales:true, commission:true};
          } else {
            const scope = me.cockpit;
            if (!scope?.enabled || !['operator','finance'].includes(scope.role)) throw Object.assign(Error('当前账号没有经营驾驶舱访问权限。'),{status:403});
            current = {local:false, email:me.email, role:scope.role, shops:scope.shops, sales:scope.sales, commission:scope.commission};
          }
        }
        if (active) { setIdentity(current); setError(''); }
      } catch (e) {
        if (!active) return;
        const status=(e as {status?:number}).status;
        if(status===401||status===403)setIdentity(null);
        if (status === 401) location.replace('/login');
        else setError(errorMessage(e));
      } finally { pending = false; }
    }
    void load();
    const timer = setInterval(load,60000);
    window.addEventListener('focus',load);
    return () => {active=false;clearInterval(timer);window.removeEventListener('focus',load);};
  },[retry]);

  if (!identity) return <main className="content">{error
    ? <p role="alert">{error} <button className="btn btn-outline" onClick={()=>setRetry(n=>n+1)}>重试</button></p>
    : <p role="status">正在读取账号权限…</p>}</main>;
  const section = pathname.split('/')[2] || 'overview';
  if (!canOpenWorkspace(identity, section)) return <main className="content"><h1>没有此页面的访问权限</h1><Link href="/cockpit/ads">返回广告监控</Link></main>;
  const empty = identity.role!=='admin' && identity.shops.length===0;
  const emptySection = (['overview','sales','orders','ads','alerts','rules'] as const).find(name=>name===section)||'ads';
  return <CockpitIdentityContext.Provider key={JSON.stringify(identity)} value={identity}>{empty
    ? <Shell cockpit email={identity.email} active={emptySection}><section className="card"><h1>尚未分配店铺</h1><p>请联系管理员，在用户管理中分配你负责的店铺。</p>
      <button className="btn btn-outline" onClick={()=>setRetry(n=>n+1)}>重新检查</button></section></Shell>
    : children}</CockpitIdentityContext.Provider>;
}
