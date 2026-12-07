'use client';
import {useState} from 'react';
import {Shell} from '@/components/shell';
import {Button} from '@/components/ui/button';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import SalesWorkspace from './sales-workspace';
import {money, Panel} from './prototype-ui';
import {useMarketingFinance} from './use-marketing-finance';
import styles from './cockpit.module.css';

export default function Overview() {
  const identity = useCockpitIdentity();
  if (identity && !identity.sales && identity.commission) return <CommissionOverview email={identity.email}/>;
  return <SalesWorkspace page="overview"/>;
}

const localDay=(date:Date)=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');

function CommissionOverview({email}:{email:string}) {
  const [to,setTo] = useState(()=>localDay(new Date()));
  const [from,setFrom] = useState(()=>to.slice(0,8)+'01');
  const [shop,setShop] = useState('');
  const query = from&&to ? new URLSearchParams({from,to}).toString() : '';
  const {finance,financeError,financeLoading,refreshFinance} = useMarketingFinance(query,true,0);
  const rows = finance.filter(row=>!shop||row.shop===shop);
  const storeNames = [...new Set(finance.map(row=>row.shop))];
  return <Shell cockpit email={email} active="overview" pageHeader={<section className={styles.pageHeader}>
    <div className={styles.title}><h1>经营概览</h1></div>
    <div className={styles.queryBar}><label>店铺<select value={shop} onChange={e=>setShop(e.target.value)}>
      <option value="">全部店铺</option>{storeNames.map(name=><option key={name}>{name}</option>)}
    </select></label><label>开始日期<input type="date" value={from} max={to} onChange={e=>setFrom(e.target.value)}/></label><label>结束日期<input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)}/></label><Button onClick={refreshFinance}>刷新</Button></div>
  </section>}>
    <Panel title="达人佣金">
      {financeError&&<p role="alert" className="message error">{financeError}</p>}
      {rows.length>0?<div className="table-scroll"><table className={styles.table}>
        <thead><tr><th>店铺</th><th>币种</th><th>订单结算达人佣金</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row.shop+' '+row.currency}><td>{row.shop}</td><td>{row.currency}</td><td>{money(row.commission,row.currency)}</td></tr>)}</tbody>
      </table></div>:!financeError&&<p className="muted" role="status">{financeLoading?'正在读取佣金…':'当前期间没有可显示的店铺记录。'}</p>}
    </Panel>
  </Shell>;
}
