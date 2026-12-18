'use client';
import {PeriodField} from './period-field';
import {useWorkspaceFilters} from './workspace-filters';
import {Shell} from '@/components/shell';
import {Button} from '@/components/ui/button';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import SalesWorkspace from './sales-workspace';
import {money, Panel} from './prototype-ui';
import {ErrorToast} from './error-toast';
import {useMarketingFinance} from './use-marketing-finance';
import styles from './cockpit.module.css';

export default function Overview() {
  const identity = useCockpitIdentity();
  if (identity && !identity.sales && identity.commission) return <CommissionOverview email={identity.email}/>;
  return <SalesWorkspace page="overview"/>;
}

function CommissionOverview({email}:{email:string}) {
  const {filters,ready,update,choosePeriod}=useWorkspaceFilters('7');
  const {shop,market,currency,from,to}=filters;
  const query=ready&&from&&to?new URLSearchParams({from,to,market,currency}).toString():'';
  const {finance,financeError,financeLoading,refreshFinance} = useMarketingFinance(query,true,0);
  const rows = finance.filter(row=>!shop||row.shop===shop);
  const storeNames = [...new Set(finance.map(row=>row.shop))];
  return <Shell cockpit email={email} active="overview" pageHeader={<section className={styles.pageHeader}>
    <div className={styles.title}><h1>经营概览</h1></div>
    <div className={`${styles.queryBar} ${styles.compactQueries}`}><label>店铺<select aria-label="店铺" value={shop} onChange={e=>update({shop:e.target.value})}>
      <option value="">全部店铺</option>{[...new Set([...storeNames,...(shop?[shop]:[])])].map(name=><option key={name}>{name}</option>)}
    </select></label><PeriodField filters={filters} choosePeriod={choosePeriod}/>{filters.period==='custom'&&<><label>开始日期<input type="date" value={from} max={to} onChange={e=>update({from:e.target.value,period:'custom'})}/></label><label>结束日期<input type="date" value={to} min={from} onChange={e=>update({to:e.target.value,period:'custom'})}/></label></>}<Button onClick={refreshFinance}>刷新</Button></div>
  </section>}>
    <Panel title="达人佣金" actions={<a className="btn btn-outline" href={`/cockpit/marketing?${new URLSearchParams(filters)}&metric=commission`}>查看佣金明细</a>}>
      <ErrorToast message={financeError}/>
      {rows.length>0?<div className="table-scroll"><table className={styles.table}>
        <thead><tr><th>店铺</th><th>币种</th><th>订单结算达人佣金</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row.shop+' '+row.currency}><td>{row.shop}</td><td>{row.currency}</td><td>{money(row.commission,row.currency)}</td></tr>)}</tbody>
      </table></div>:!financeError&&<p className="muted" role="status">{financeLoading?'正在读取佣金…':'当前期间没有可显示的店铺记录。'}</p>}
    </Panel>
  </Shell>;
}
