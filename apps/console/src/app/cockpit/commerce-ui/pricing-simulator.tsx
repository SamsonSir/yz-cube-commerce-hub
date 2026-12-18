'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { Segmented } from '@/components/ui/segmented';
import { useCommerceRole } from './client';
import './pricing-simulator.css';

type Row = {
  key: string;
  options: string[];
  promo: number;
  original: number;
  enabled: boolean;
  placeholder?: boolean;
  fee: number;
  feeSource?: string;
  cost: number | null;
  packFee: number | null;
  weight: number | null;
  final: number;
  edited: boolean;
};
type Voucher = {
  start: number;
  end: number;
  percent: number;
  minimum: number;
  cap: number;
  amount: number;
  disabledReason?: string;
};
type Detail = {
  id: string;
  revision: number;
  readOnly: boolean;
  promotionMode?: string;
  discount?: unknown;
  summary?: { atOriginal?: boolean };
  spec: { original?: number };
  pricing?: { fx: number; floor: number; origMult: number; maxOff: number };
  review: { category?: { path?: string } };
  coupons: Voucher[];
  grid: { rows: Row[] };
};
type BatchProps = {
  d: Detail;
  readOnly: boolean;
  save: (path: string, method: string, body: any, localError?: boolean) => Promise<any>;
};

const sites: Record<string, string> = {
  菲律宾: 'PHP',
  马来西亚: 'MYR',
  新加坡: 'SGD',
  泰国: 'THB',
  越南: 'VND',
  台湾: 'TWD',
  巴西: 'BRL',
  墨西哥: 'MXN',
  阿根廷: 'ARS',
};
const fmt = (n: number | null) =>
  n == null || !Number.isFinite(n)
    ? '—'
    : n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const value = (s: string) => (s.trim() === '' ? NaN : Number(s));
const pct = (n: number | null) => (n == null || !Number.isFinite(n) ? '—' : fmt(n * 100) + '%');
const name = (r: Row) => r.options.join(' / ');
const amount = (v?: number | null) => (v == null ? '' : String(v));
const official = 'https://solutions.shopee.cn/sellers/pricing-simulator/';

function after(price: number, vouchers: Voucher[]) {
  return Math.min(
    price,
    ...vouchers.map((v) =>
      price < v.minimum
        ? price
        : Math.round(
            Math.max(0, price - (v.percent ? Math.min(price * v.percent, v.cap || Infinity) : v.amount)),
          ),
    ),
  );
}
const ceil9 = (n: number) => Math.ceil((n + 1) / 10) * 10 - 1;
const ceil999 = (n: number) => {
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n >= 1000) return Math.ceil((n + 1) / 1000) * 1000 - 1;
  if (n >= 100) return Math.ceil((n + 1) / 100) * 100 - 1;
  return ceil9(n);
};

type CalcForm = {
  cost: string;
  domestic: string;
  weight: string;
  fx: string;
  rate: string;
  commission: string;
  trade: string;
  service: string;
  withdraw: string;
  hidden: string;
  buyer: string;
  first: string;
  base: string;
  increment: string;
  charge: string;
  offset: string;
  off: string;
  price: string;
  margin: string;
  profit: string;
};

/** 独立的 Shopee SLS 单件定价试算器：放在「店铺配置 → 定价」里供选品和制表时随时算账，不打断单条上架。 */
export function StandalonePricingCalculator({
  defaultFx = 9.6,
  defaultFloor = 10,
}: {
  defaultFx?: number;
  defaultFloor?: number;
}) {
  const [site, setSite] = useState('菲律宾');
  const [category, setCategory] = useState('');
  const [mode, setMode] = useState('margin');
  const [freight, setFreight] = useState('manual');
  const [split, setSplit] = useState(false);
  const [f, setF] = useState<CalcForm>({
    cost: '50',
    domestic: '3',
    weight: '350',
    fx: amount(defaultFx),
    rate: '25',
    commission: '',
    trade: '0',
    service: '0',
    withdraw: '0',
    hidden: '0',
    buyer: '0',
    first: '',
    base: '',
    increment: '',
    charge: '',
    offset: '0',
    off: '50',
    price: '',
    margin: amount(defaultFloor),
    profit: '15',
  });

  const currency = sites[site];
  const field = (k: keyof CalcForm, label: string) => (
    <label>
      {label}
      <input
        type="number"
        step="any"
        value={f[k]}
        onChange={(e) => setF({ ...f, [k]: e.target.value })}
      />
    </label>
  );

  const weight = value(f.weight),
    first = value(f.first),
    base = value(f.base),
    increment = value(f.increment),
    charge = value(f.charge),
    offset = value(f.offset);
  const steps =
    weight > 0 && first > 0 && increment > 0 ? Math.max(0, Math.ceil((weight - first) / increment)) : NaN;
  const freightCost =
    base >= 0 && charge >= 0 && offset >= 0 ? Math.max(0, base + steps * charge - offset) : NaN;
  const hidden = freight === 'manual' ? value(f.hidden) : freightCost;
  const fx = value(f.fx),
    cost = value(f.cost),
    domestic = value(f.domestic),
    buyer = split ? value(f.buyer) : 0;
  const c = split ? value(f.commission) / 100 : value(f.rate) / 100,
    trade = split ? value(f.trade) / 100 : 0,
    service = split ? value(f.service) / 100 : 0;
  const withdraw = value(f.withdraw) / 100,
    off = value(f.off) / 100;
  const rate = c + trade + service;
  const retained = (1 - rate) * (1 - withdraw),
    fixed = (cost + domestic) * fx + (hidden + buyer * trade) * (1 - withdraw);
  const price =
    mode === 'price'
      ? value(f.price)
      : mode === 'profit'
        ? (fixed + value(f.profit) * fx) / retained
        : fixed / (retained - value(f.margin) / 100);
  const original = price / (1 - off),
    fees = rate * price + buyer * trade,
    income = price - hidden - fees;
  const profit = (income * (1 - withdraw)) / fx - cost - domestic;
  const valid =
    [cost, domestic, hidden, buyer, c, trade, service, withdraw, off].every(
      (n) => Number.isFinite(n) && n >= 0,
    ) &&
    fx > 0 &&
    Number.isFinite(fx) &&
    rate < 1 &&
    withdraw < 1 &&
    off < 1 &&
    Number.isFinite(price) &&
    price > 0 &&
    Number.isFinite(profit);

  return (
    <section className="co-card card ps-tool" data-testid="pricing-simulator">
      <div className="ps-meta">
        <div>
          <h2 style={{ margin: 0 }}>Shopee SLS 单件定价试算器</h2>
          <small>选品核价与制作价格表时使用，仅作试算，不会改动店铺规则或已有草稿。</small>
        </div>
        <a href={official} target="_blank" rel="noreferrer">
          查看官方模拟器与运费表 ↗
        </a>
      </div>
      <div className="ps-fields">
        <label>
          模拟站点
          <select
            value={site}
            onChange={(e) => {
              const nextSite = e.target.value;
              setSite(nextSite);
              setCategory('');
              setSplit(nextSite !== '菲律宾');
              setF({
                ...f,
                price: '',
                fx: nextSite === '菲律宾' ? amount(defaultFx) : '',
                hidden: '0',
                buyer: '0',
                first: '',
                base: '',
                increment: '',
                charge: '',
                offset: '0',
                rate: nextSite === '菲律宾' ? '25' : '',
                trade: '0',
                service: '0',
                commission: '',
              });
            }}
          >
            {Object.keys(sites).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          商品类目（备注）
          <input
            value={category}
            placeholder="例如 CCTV / 收纳架"
            onChange={(e) => setCategory(e.target.value)}
          />
        </label>
        {field('fx', '1 元人民币兑换 ' + currency)}
        <label>
          费用输入
          <select value={split ? 'split' : 'total'} onChange={(e) => setSplit(e.target.value === 'split')}>
            <option value="total">合计费率</option>
            <option value="split">分项费率</option>
          </select>
        </label>
      </div>
      <Segmented
        label="试算方式"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'margin', label: '按利润率定价' },
          { value: 'price', label: '按售价算利润' },
          { value: 'profit', label: '按利润额定价' },
        ]}
      />
      <div className="ps-fields">
        {mode === 'price'
          ? field('price', '折后售价（' + currency + '）')
          : mode === 'profit'
            ? field('profit', '目标净利润（元）')
            : field('margin', '目标净利润率（%）')}
        {field('off', '减价比例（% OFF）')}
        {field('cost', '采购成本（元）')}
        {field('domestic', '境内运费及打包费（元）')}
        <label>
          物流成本
          <select value={freight} onChange={(e) => setFreight(e.target.value)}>
            <option value="manual">直接输入藏价</option>
            <option value="weight">按首重续重估算</option>
          </select>
        </label>
        {field('weight', '包裹重量（克）')}
        {freight === 'manual' ? (
          field('hidden', '跨境藏价（' + currency + '）')
        ) : (
          <>
            {field('first', '首重（克）')}
            {field('base', '首重费用（' + currency + '）')}
            {field('increment', '每续重（克）')}
            {field('charge', '每次续费（' + currency + '）')}
            {field('offset', '买家及平台承担（' + currency + '）')}
            <label>
              预计跨境藏价（{currency}）<output>{fmt(freightCost)}</output>
            </label>
          </>
        )}
        {field('withdraw', '提现费率（%）')}
        {split ? (
          <>
            {field('commission', '佣金（%）')}
            {field('trade', '交易手续费（%）')}
            {field('service', '活动服务费（%）')}
            {field('buyer', '买家运费（' + currency + '）')}
          </>
        ) : (
          field('rate', '平台合计费率（%）')
        )}
      </div>
      {valid ? (
        <dl className="ps-summary" data-testid="pricing-results">
          {[
            ['建议折后价 · ' + currency, fmt(price)],
            ['建议原价（X999）· ' + currency, fmt(ceil999(original))],
            ['净利润 · 元', fmt(profit)],
            ['净利润率', pct((profit * fx) / price)],
            ['平台费用 · ' + currency, fmt(fees)],
            ['订单收入 · ' + currency, fmt(income)],
            ['提现费用 · ' + currency, fmt(income * withdraw)],
            ['理论折前价 · ' + currency, fmt(original)],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p role="status">请核实成本、汇率、物流和费率，确保目标利润率可达且售价大于零。</p>
      )}
    </section>
  );
}

/** 单条草稿的轻量批量调价抽屉：同时兼容「按原价上架」和「折扣活动」模式，并对齐 X999 原价规则。 */
export function BatchPriceDrawer({ d, readOnly, save }: BatchProps) {
  const { shopName } = useCommerceRole();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState('target');
  const [input, setInput] = useState(amount(d.pricing?.floor ?? 10));
  const [round, setRound] = useState('nine');
  const [keys, setKeys] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmed, setConfirmed] = useState('');

  const rows = d.grid.rows.filter((r) => r.enabled && !r.placeholder);
  if (readOnly || rows.length <= 1) return null;

  const atOriginal = !!d.summary?.atOriginal || !d.discount;
  const now = Date.now() / 1000;
  const vouchers = (d.coupons || []).filter((v) => !v.disabledReason && v.start <= now && v.end > now);
  const rule = d.pricing;
  const changed = rows.map((r) => {
    const cost = rule && r.packFee != null && r.cost != null ? (r.packFee + r.cost) * rule.fx : null;
    const n = value(input),
      target = method === 'target';
    const raw = target
      ? cost == null
        ? NaN
        : cost / (1 - r.fee - n / 100)
      : method === 'amount'
        ? r.promo + n
        : method === 'rate'
          ? r.promo * (1 + n / 100)
          : n;
    const valid = Number.isFinite(raw) && raw > 0 && (!target || n >= 0) && (target ? cost != null : true);
    const price = valid
      ? round === 'nine'
        ? ceil9(raw - 1e-9)
        : round === 'integer'
          ? Math.ceil(raw - 1e-9)
          : Math.ceil(raw * 100 - 1e-8) / 100
      : 0;
    const selected = keys.includes(r.key);
    return { r, cost, price, selected };
  });
  const chosen = changed.filter((x) => x.selected && x.price > 0 && x.price !== x.r.promo);
  const maxPromo = Math.max(...changed.map((x) => (x.selected && x.price > 0 ? x.price : x.r.promo)));
  const original = d.spec.original ?? ceil999(maxPromo * (rule?.origMult ?? 2));
  const invalid = changed.some((x) => x.selected && !x.price);
  const problems = changed.some((x) => {
    const price = x.selected ? x.price : x.r.promo;
    return price >= original || price <= 0 || 100 * (original - price) > original * (rule?.maxOff ?? 90) + 1e-8;
  });
  const writes = chosen.map((x) => ({ key: x.r.key, fields: { promo: x.price } }));
  const stamp = JSON.stringify([d.id, d.revision, original, writes, rule]);
  const canApply = !!rule && !readOnly && !d.readOnly && !busy && !!writes.length && !problems && !invalid;
  const close = () => {
    if (!busy) {
      setOpen(false);
      setConfirmed('');
      setError('');
    }
  };

  async function apply() {
    if (!canApply) return;
    if (confirmed !== stamp) {
      setConfirmed(stamp);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await save(
        '/links/' + encodeURIComponent(d.id) + '/row',
        'POST',
        { action: 'editMany', rows: writes, revision: d.revision },
        true,
      );
      setOpen(false);
      setConfirmed('');
      setNotice(`已更新 ${writes.length} 个规格的${atOriginal ? '参考折扣价' : '折扣价'}。`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '价格更新失败，请刷新草稿。');
      setConfirmed('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ps-entry">
      <Button
        variant="outline"
        data-testid="batch-price"
        onClick={() => {
          setOpen(true);
          setKeys(rows.map((r) => r.key));
          setNotice('');
        }}
      >
        {atOriginal ? '批量调参考价' : '批量调折扣价'}
      </Button>
      {notice && <small role="status">{notice}</small>}
      {open && (
        <Drawer
          size="lg"
          title={atOriginal ? '批量调整参考折扣价' : '批量调整规格折扣价'}
          busy={busy}
          onClose={close}
          footer={
            <div className="ps-meta">
              <Button variant="outline" disabled={busy} onClick={close}>
                关闭
              </Button>
              <Button data-testid="pricing-apply" disabled={!canApply} onClick={apply}>
                {busy
                  ? '正在更新…'
                  : confirmed === stamp
                    ? `确认写入 ${writes.length} 个规格`
                    : `预览更改（${writes.length}）`}
              </Button>
            </div>
          }
        >
          <div className="ps-tool" onChangeCapture={() => { setConfirmed(''); setError(''); }}>
            <fieldset disabled={busy} className="ps-batch">
              <strong>
                {shopName} · 菲律宾 PHP · 汇率 1 元兑 {rule?.fx ?? '—'} 比索
              </strong>
              <small>
                {atOriginal
                  ? '当前店铺默认按统一原价上架；这里批量更新各规格的建议折扣价，方便后续上架后直接加活动。'
                  : '按当前店铺定价规则批量调整各规格折扣价，并自动对齐 X999 统一原价。'}
              </small>
              <div className="ps-fields">
                <label>
                  调价方式
                  <select value={method} onChange={(e) => { setMethod(e.target.value); setInput(''); }}>
                    <option value="target">按目标利润率</option>
                    <option value="amount">统一加减金额</option>
                    <option value="rate">按比例增减</option>
                    <option value="fixed">统一折扣价</option>
                  </select>
                </label>
                <label>
                  {method === 'target' ? '目标利润率（%）' : method === 'rate' ? '涨跌幅（%）' : '金额（PHP）'}
                  <input type="number" step="any" value={input} onChange={(e) => setInput(e.target.value)} />
                </label>
                <label>
                  尾数规则
                  <select value={round} onChange={(e) => setRound(e.target.value)}>
                    <option value="nine">向上取尾数 9</option>
                    <option value="integer">向上取整</option>
                    <option value="cent">向上取两位小数</option>
                  </select>
                </label>
                <label>
                  预计统一原价（PHP）
                  <output>{fmt(original)}</output>
                </label>
              </div>
              <div className="ps-grid">
                <table>
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="全选可售规格"
                          checked={changed.every((x) => x.selected)}
                          onChange={(e) => setKeys(e.target.checked ? rows.map((r) => r.key) : [])}
                        />{' '}
                        规格
                      </th>
                      <th>成本含打包 ¥</th>
                      <th>当前{atOriginal ? '参考价' : '折扣价'}</th>
                      <th>新价格</th>
                      <th>利润率</th>
                      <th>用券后价</th>
                      <th>券后利润 ¥</th>
                      <th>券后利润率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changed.map(({ r, price, cost, selected }) => {
                      const promo = selected ? price : r.promo;
                      const final = after(promo, vouchers);
                      const profit = cost != null && final > 0 ? final * (1 - r.fee) - cost : null;
                      return (
                        <tr key={r.key} data-selected={selected}>
                          <th>
                            <label>
                              <input
                                type="checkbox"
                                checked={selected}
                                onChange={(e) =>
                                  setKeys(
                                    e.target.checked ? [...keys, r.key] : keys.filter((k) => k !== r.key),
                                  )
                                }
                              />
                              {name(r)}
                            </label>
                            {r.edited && <small>已手调</small>}
                          </th>
                          <td>{cost == null ? '待补' : fmt(cost / rule!.fx)}</td>
                          <td>{fmt(r.promo)}</td>
                          <td>{promo ? fmt(promo) : '待核实'}</td>
                          <td>{pct(cost != null && promo > 0 ? 1 - r.fee - cost / promo : null)}</td>
                          <td>{promo ? fmt(final) : '—'}</td>
                          <td>{fmt(profit == null ? null : profit / rule!.fx)}</td>
                          <td className={profit != null && profit < 0 ? 'ps-loss' : ''}>
                            {pct(profit != null && final > 0 ? profit / final : null)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {invalid ? (
                <p role="alert">所选规格缺少成本，或输入无效、目标利润率超出范围。</p>
              ) : problems ? (
                <p role="alert">部分价格达到或超过统一原价，或减价超过上限，请先核对统一原价。</p>
              ) : null}
              {confirmed === stamp && (
                <p role="status">即将覆盖所选 {writes.length} 个规格的{atOriginal ? '参考折扣价' : '折扣价'}，不会自动上架。</p>
              )}
              {error && <p role="alert">{error}</p>}
            </fieldset>
          </div>
        </Drawer>
      )}
    </div>
  );
}

/** 保持旧名导出以兼容外部引用，实质为草稿批量调价入口。 */
export const PricingSimulator = BatchPriceDrawer;
