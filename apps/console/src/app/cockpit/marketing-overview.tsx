'use client';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import {Composition,Metric,Panel,money,percent} from './prototype-ui';
import {marketingCoverage,type MarketingField} from './marketing-totals';
import type {FinanceRow} from './sales-views';
import styles from './cockpit.module.css';

type Props = {
  shops: {shop:string;currency:string}[];
  groups: {currency:string;net:number|null}[];
  finance: FinanceRow[];
  chart?: boolean;
  loading: boolean;
  onCost:(rows:FinanceRow[],title:string)=>void;
};
export function MarketingOverview({shops,groups,finance,chart,loading,onCost}:Props) {
  const commission=useCockpitIdentity()?.commission??false;
  const coverage=marketingCoverage(shops,finance,commission);
  const cards=[
    ['营销费用','fees','现金广告费＋Meta，不含达人佣金'],
    ['营销费用率','rate','营销费用 ÷ 实际销售额'],
    ['经营回报（ROI）','roi','实际销售额 ÷ 营销费用'],
    ['站内广告总消耗','adSpend','平台广告报表，含赠金消耗'],
    ['站外 Meta','meta','卖家后台表现报表'],
    ['达人佣金','commission','订单结算费用，独立列示'],
  ] as const;
  const wait=loading?'读取中…':'待核清';
  function value(group:typeof coverage[number], field:MarketingField|'rate'|'roi') {
    if(field==='rate'||field==='roi'){
      const fees=group.total('fees'),net=groups.find(g=>g.currency===group.currency)?.net;
      if(fees.known!==fees.shops||fees.amount==null||net==null)return wait;
      if(!net||!fees.amount)return '—';
      return field==='rate'?percent(fees.amount/net):(net/fees.amount).toFixed(2);
    }
    const {amount,known,shops:count}=group.total(field);
    if(amount==null)return wait;
    return <>{money(amount,group.currency)}{known<count&&<small>已核实小计（{known}/{count} 家）</small>}</>;
  }
  return <>
    {chart?<Panel title="广告消耗与费用">{coverage.map(group=>{
      const items:[string,number|null][]=(['adSpend','cash','meta'] as const).map((field,i)=>{
        const {known,shops:count,amount}=group.total(field);
        const name=['广告总消耗','现金广告费','站外 Meta'][i];
        return [known>0&&known<count?name+'（已核实小计）':name,amount];
      });
      return <div key={group.currency}>{coverage.length>1&&<h3>{group.currency}</h3>}<Composition items={items} currency={group.currency}/></div>;
    })}</Panel>:<><h2 className={styles.sectionTitle}>营销投入</h2><div className={styles.metricsSix}>
      {cards.filter(([,field])=>commission||field!=='commission').map(([title,field,hint],i)=><Metric key={field} title={title} hint={hint} main={i===0} onClick={()=>onCost(finance,title)}
        value={coverage.length?coverage.map(group=><span key={group.currency} style={{display:'block'}}>{coverage.length>1&&group.currency+' '}{value(group,field)}</span>):wait}/>)}
    </div></>}
    {!loading&&coverage.flatMap(group=>group.missing.map(({shop,fields})=><p key={group.currency+shop} className={styles.inlineNote}>
      {shop}（{group.currency}）待核清：{fields.join('、')}。{fields.includes('营销费用')&&'费用补齐后计算营销费用率和经营回报。'}
    </p>))}
  </>;
}
