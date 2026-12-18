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
  query:string;
};
export function MarketingOverview({shops,groups,finance,chart,loading,query}:Props) {
  const identity=useCockpitIdentity();
  const commission=identity?.commission??false;
  const coverage=marketingCoverage(shops,finance,commission);
  const missing=coverage.flatMap(group=>group.missing);
  const cards=[
    ['营销费用','fees','现金广告费＋站外 Meta＋达人佣金'],
    ['营销费用率','rate','营销费用 ÷ 实际销售额'],
    ['经营回报（ROI）','roi','实际销售额 ÷ 营销费用'],
    ['站内广告总消耗','adSpend','平台广告报表，含赠金消耗'],
    ['站外 Meta','meta','卖家后台表现报表'],
    ['达人佣金','commission','来自订单结算，已计入营销费用'],
  ] as const;
  const wait=loading?'读取中…':'待核对';
  function value(group:typeof coverage[number], field:MarketingField|'rate'|'roi') {
    if(field==='rate'||field==='roi'){
      const fees=group.total('fees'),net=groups.find(g=>g.currency===group.currency)?.net;
      if(fees.known!==fees.shops||fees.amount==null||net==null)return wait;
      if(net<0||fees.amount<0||(field==='rate'?net:fees.amount)===0)return '—';
      return field==='rate'?percent(fees.amount/net):(net/fees.amount).toFixed(2);
    }
    const {amount,known,shops:count}=group.total(field);
    if(amount==null||known!==count)return wait;
    return money(amount,group.currency);
  }
  return <>
    {chart?<Panel title="广告消耗与费用">{coverage.map(group=>{
      const items:[string,number|null][]=(['adSpend','cash','meta'] as const).map((field,i)=>{
        const {known,shops:count,amount}=group.total(field);
        const name=['广告总消耗','现金广告费','站外 Meta'][i];
        return [name,known===count?amount:null];
      });
      return <div key={group.currency}>{coverage.length>1&&<h3>{group.currency}</h3>}<Composition items={items} currency={group.currency} href={i=>{const q=new URLSearchParams(query);q.set('currency',group.currency);q.set('metric',['adSpend','cash','meta'][i]);return '/cockpit/marketing?'+q;}}/></div>;
    })}</Panel>:<><h2 className={styles.sectionTitle}>营销投入</h2><div className={styles.metricsSix}>
      {cards.filter(([,field])=>commission||!['commission','fees','rate','roi'].includes(field)).map(([title,field,hint],i)=><Metric key={field} title={title} hint={hint} main={i===0} formula={field==='fees'?coverage.map(g=>{const part=(k:MarketingField)=>{const v=g.total(k);return v.known===v.shops?money(v.amount,g.currency):'待核对';};return g.currency+'：站内消耗 '+part('adSpend')+' − 实际使用赠金 '+part('bonusUsed')+' + 站外 Meta '+part('meta')+' + 达人佣金 '+part('commission')+'。';}).join(' ')||hint:field==='rate'||field==='roi'?coverage.map(g=>{const f=g.total('fees'),net=groups.find(x=>x.currency===g.currency)?.net;
 const fees=f.known===f.shops?f.amount:null;
 return field==='rate'?'营销费用 '+money(fees,g.currency)+' ÷ 实际销售额 '+money(net,g.currency):'实际销售额 '+money(net,g.currency)+' ÷ 营销费用 '+money(fees,g.currency);
 }).join(' ')||hint:field==='commission'?'按订单结算汇总，计入营销费用及经营回报。':field==='meta'?'取自卖家后台期间表现报表，按店铺和币种汇总。':'平台期间广告消耗包含现金及实际抵扣的赠金。'} href={`/cockpit/marketing?${query}&metric=${field}`}
        value={coverage.length?coverage.map(group=><span key={group.currency} style={{display:'block'}}>{coverage.length>1&&group.currency+' '}{value(group,field)}</span>):wait}/>)}
    </div></>}
    {!loading&&missing.length>0&&<p className={styles.inlineNote}>
      {missing.map(row=><span key={row.shop} style={{display:'block'}}>{row.shop} · 待核对 {row.fields.join('、')}</span>)}
      {identity?.role==='admin'&&finance.some(r=>r.market==='PH'&&(r.meta==null||r.bonusUsed==null))&&<><a className={styles.link} href="/cockpit/shops/ziniao-login">检查紫鸟登录</a> · </>}<a className={styles.link} href={'/cockpit/marketing?'+query}>查看各店费用</a>
    </p>}
  </>;
}
