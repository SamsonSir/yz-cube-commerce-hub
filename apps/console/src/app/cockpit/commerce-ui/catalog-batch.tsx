'use client';
import { ProductCell } from './product-cell';
import { Segmented } from '@/components/ui/segmented';
import { useCallback, useState } from 'react';
import {Drawer} from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { commerce } from './client';
import { Actions, Alert, BatchProgress, Modal, type Product, useAction, useLoad } from './catalog-fields';

type PricePart = {
  key: string;
  label: string;
  selected?: string;
  reason?: string;
  accessory: boolean;
  conflicts?: {id:string; name:string; code:string; reference?:string; normal:number; cost:number}[];
  choices: { id: string; name: string; code: string }[];
};
type PriceRow = {
  reference: string;
  family: string;
  variant: string;
  reason: string;
  normal: number;
  cost: number;
  parts: PricePart[];
};
type PriceBatch = {
  name: string;
  version: string;
  archived?:boolean;
  pending: PriceRow[];
  outside: PriceRow[];
};
export function PricePending({
  products,
  onClose,
  onChange,
  canOperate,
}: {
  products: Product[];
  onClose: () => void;
  onChange: () => void;
  canOperate: boolean;
}) {
  const [view, setView] = useState('pending');
  const [picker,setPicker] = useState('');
  const [query,setQuery] = useState('');
  const [archive,setArchive] = useState(false);
  const state = useLoad(useCallback(() => commerce<PriceBatch[]>('/products/price-pending?history=1'), []));
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [tab, setTab] = useState('');
  const [notice, setNotice] = useState('');
  const action = useAction(state.refresh);
  const records = state.data || [];
  const sheets = records.filter(s => view === 'inactive' ? s.archived : !s.archived &&
    (view === 'history' || s.pending.length + s.outside.length > 0));
  const sheet = sheets.find(s => s.name === tab) || sheets[0];
  const actionable = new Set(
    sheet?.pending.flatMap((row) => row.parts.filter((p) => !p.selected).map((p) => p.key)),
  );
  const parts = new Map<string, { part: PricePart; rows: PriceRow[] }>();
  for (const row of [...(sheet?.pending || []), ...(sheet?.outside || [])]) {
    for (const part of row.parts.filter(p=>!p.selected)) {
      const group = parts.get(part.key) || {part,rows:[] as PriceRow[]};
      group.rows.push(row);
      parts.set(part.key,group);
    }
  }
  const choose = (key:string,id:string) => {
    setChoices(old=>({...old,[key]:id}));
    setPicker('');
    setQuery('');
  };
  const byId = new Map(products.map(p=>[p.id,p]));
  const productCell = (p:Product) => {
    const singles = p.assets.filter(a=>a.kind==='single' && a.group==='主图候选' && !a.previewFailed);
    const photo = p.thumbnail || (singles.length===1 ? singles[0] : undefined);
    return <ProductCell title={p.name} image={photo?.thumbnail||photo?.hash}
    photoStatus={!p.thumbnail && photo ? '候选图' : undefined}
    meta={[p.code||'自动货号',p.optionName!==p.name?p.optionName:'',p.cost==null?'成本待补':'成本 ¥'+p.cost].filter(Boolean).join(' · ')}/>;
  };
  const submit = () =>
    action.run(async () => {
      if (!sheet) return;
      const result = await commerce<{ added: number; pending: unknown[]; outside: unknown[] }>(
        '/products/price-pending/confirm',
        'POST',
        {
          name: sheet.name,
          version: sheet.version,
          parts: Object.fromEntries(
            Object.entries(choices)
              .filter(([k, v]) => !!v && parts.has(k))
              .map(([k, v]) => [k, v === ':new' ? null : v]),
          ),
        },
      );
      setNotice('本次关联 ' + result.added + ' 行，待匹配 ' + result.pending.length + ' 行，目录外 ' + result.outside.length + ' 行');
      setChoices({});
      state.refresh();
      onChange();
    });
  const renderParts = (bucket: 'pending' | 'outside') => (
    <div className="co-price-parts">
      {[...parts.values()].filter(({part})=>actionable.has(part.key)===(bucket==='pending')).map(({part,rows})=>{
        const selected = choices[part.key];
        const candidateIds = new Set(part.choices.map(c=>c.id));
        const blocked = new Set(rows.flatMap(r=>r.parts.find(p=>p.key===part.key)?.conflicts?.map(c=>c.id)||[]));
        const compatible = products.filter(p=>!p.archived && (p.type==='配件')===part.accessory && !blocked.has(p.id)
          && (!part.key.startsWith('host/rotating/') || candidateIds.has(p.id)));
        const matches = products.filter(p=>!p.archived && (p.type==='配件')===part.accessory).filter(p=>[p.name,p.code,p.optionName].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
        const candidates = compatible.filter(p=>candidateIds.has(p.id));
        const selectedProduct = byId.get(selected);
        const options = picker===part.key ? matches : candidates.slice(0,3);
        return <section className="co-match" key={part.key}>
          <header><strong>{part.label}</strong><small>{part.accessory?'配件':'主商品'} · 涉及 {rows.length} 行</small></header>
          <div className="co-match-grid">
            <div><h4>价格表原始规格</h4>
              {rows.map(r=>{
                const conflict = r.parts.find(p=>p.key===part.key)?.conflicts?.[0];
                const linked = r.parts.filter(p=>p.selected).map(p=>byId.get(p.selected!)?.code||p.label);
                return <div key={r.reference} className="co-match-row">
                  <strong>{r.variant || r.family}</strong>
                  <small>{r.reference} · 成本 ¥{r.cost} · 售价 ₱{r.normal}</small>
                  {!!linked.length && <small>已匹配 {linked.join(' + ')}</small>}
                  {conflict && <small className="co-conflict">与 {conflict.reference} 冲突 · ₱{conflict.normal} / ¥{conflict.cost}</small>}
                </div>;
              })}
            </div>
            <div><h4>对应{part.accessory?'配件':'主商品'}</h4>
              {!!part.conflicts?.length && <div className="co-conflict">已有价格，不能覆盖
                {part.conflicts.map(c=><div key={c.id}>{byId.has(c.id)?productCell(byId.get(c.id)!):c.name}</div>)}
              </div>}
              {!blocked.size && part.reason && <small>{part.reason}</small>}
              {selected ? <div className="co-match-choice">
                {selectedProduct ? productCell(selectedProduct) : '待新建 · '+part.label}
                <button disabled={action.busy} onClick={()=>choose(part.key,'')}>撤销选择</button>
              </div> : <>
                {picker===part.key && <input type="search" autoFocus aria-label={'搜索 '+part.label}
                  value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索商品名、编码或规格"/>}
                {!options.length && <p className="co-muted">{part.key.startsWith('host/rotating/')?'库内没有旋转、供电和联网规格均相符的型号':'暂无匹配商品'}</p>}
                <div className="co-match-options">{options.map(p=>
                  <button key={p.id} disabled={!canOperate||action.busy||!compatible.includes(p)} onClick={()=>choose(part.key,p.id)}>
                    {productCell(p)}<span>{blocked.has(p.id)?'价格冲突':!compatible.includes(p)?'规格不符':candidateIds.has(p.id)?'选用推荐':'选用'}</span>
                  </button>)}</div>
                {canOperate && <div className="co-inline">
                  {!!products.length && <Button disabled={action.busy} variant="outline" onClick={()=>{setPicker(picker===part.key?'':part.key);setQuery('')}}>
                    {picker===part.key?'收起搜索':'搜索商品'}</Button>}
                  <Button variant="outline" disabled={action.busy} onClick={()=>choose(part.key,':new')}>新建{part.accessory?'配件':'主商品'}</Button>
                </div>}
              </>}
              {rows.length>1 && <small>此选择适用于左侧 {rows.length} 行，其他组件单独匹配。</small>}
            </div>
          </div>
        </section>;
      })}
    </div>
  );
  return (
    <Drawer size="lg" title="价格表待确认" onClose={onClose} busy={action.busy} footer={canOperate && sheet && <Actions>
        <Button variant="outline" disabled={action.busy} onClick={()=>setArchive(true)}>
          {sheet.archived?'恢复导入记录':'停用导入记录'}</Button>
        {!sheet.archived && (
          <Button disabled={action.busy || !Object.values(choices).some(Boolean)} onClick={submit}>
            批量确认关联
          </Button>
        )}
      </Actions>}>
      <Segmented label="价格表记录" value={view} disabled={action.busy}
        onChange={next=>{setView(next);setChoices({});setPicker('');setQuery('');setTab('');setNotice('');}}
        options={[
          {value: 'pending', label: '待确认'},
          {value: 'history', label: '导入记录'},
          {value: 'inactive', label: '已停用', count: records.filter(s => s.archived).length},
        ]} />
      <Alert text={state.error || action.error} retry={state.error ? state.refresh : undefined} />
      {Object.values(choices).some(Boolean) && <p role="status">已选 {Object.values(choices).filter(Boolean).length} 项，其中新建 {Object.values(choices).filter(v=>v===':new').length} 件。确认后写入商品库。</p>}
      {notice && <p role="status">{notice}</p>}
      {state.loading && !state.data && <p>正在读取价格表…</p>}
      {state.data && !sheet && <p className="co-empty">{view === 'inactive' ? '没有已停用的导入记录' : view === 'history' ? '暂无导入记录' : '没有待确认的价格行'}</p>}
      {sheet && (
        <>
          {sheets.length > 1 && (
            <select
              aria-label="价格表"
              value={sheet.name}
              onChange={(e) => {
                setTab(e.target.value);setPicker('');setQuery('');
                setChoices({});
              }}
            >
              {sheets.map((s) => (
                <option key={s.name}>{s.name}</option>
              ))}
            </select>
          )}
          <p>
            {sheet.name} · {sheet.archived ? '暂停核对' : '待匹配'} {sheet.pending.length} 行 · 目录外 {sheet.outside.length} 行
          </p>
          {!sheet.archived && renderParts('pending')}
          {!sheet.archived && sheet.outside.length > 0 && (
            <details>
              <summary>目录外的货（{sheet.outside.length} 行）</summary>
              {renderParts('outside')}
            </details>
          )}
        </>
      )}

      {archive && sheet && <Modal title={(sheet.archived?'恢复':'停用')+'「'+sheet.name+'」'} busy={action.busy} onClose={()=>setArchive(false)}>
        <p>{sheet.archived ? '恢复后可以继续核对这张表的待确认行。'
          : '停用后暂停核对这张表的待确认行，已经写入商品库的价格和成本会保留。可以在「已停用」里恢复。'}</p>
        <Alert text={action.error}/>
        <Actions><Button variant="outline" disabled={action.busy} onClick={()=>setArchive(false)}>取消</Button>
          <Button disabled={action.busy} onClick={()=>action.run(async()=>{
            await commerce('/products/price-pending/confirm','POST',{action:'archive',name:sheet.name,version:sheet.version,archived:!sheet.archived});
            setArchive(false);setChoices({});state.refresh();onChange();
          })}>{sheet.archived?'确认恢复':'确认停用'}</Button></Actions>
      </Modal>}
    </Drawer>
  );
}

type Batch = {
  id: string;
  action: 'recognize' | 'white';
  done: number;
  items: { id: string; name: string; status: string; error?: string }[];
};
export function BatchProducts({
  action,
  products,
  chosen,
  onClose,
  onChange,
  shopKey,
}: {
  action: 'recognize' | 'white';
  products: Product[];
  chosen: string[];
  onClose: () => void;
  onChange: () => void;
  shopKey: string;
}) {
  const [scope, setScope] = useState(chosen.length ? 'chosen' : 'all');
  const [job, setJob] = useState<Batch | null>(null);
  const [restored, setRestored] = useState(false);
  const task = useAction();
  const persist = 'commerce.batch.' + shopKey + '.' + action;
  const load = useLoad(
    useCallback(async () => {
      const id = localStorage.getItem(persist);
      if (!id) return null;
      try {
        const state = await commerce<Batch>('/products/batches/' + encodeURIComponent(id));
        if (state.done === state.items.length) localStorage.removeItem(persist);
        return state;
      } catch (e) {
        if ((e as { status?: number }).status === 400) {
          localStorage.removeItem(persist);
          return null;
        }
        throw e;
      }
    }, [persist]),
  );
  const active = restored ? job : job || load.data;
  const eligible = products.filter((p) =>
    action === 'white' ? !p.assets.some((a) => a.group === '白底图') : ['pending', 'ai'].includes(p.paramStatus) && !p.recognitionCached,
  );
  const selected = action === 'recognize' ? chosen.filter(id => eligible.some(p => p.id === id)) : chosen;
  const start = () =>
    task.run(async () => {
      let next = active;
      if (!next) {
        const requestId = localStorage.getItem(persist) || crypto.randomUUID();
        localStorage.setItem(persist, requestId);
        next = await commerce<Batch>('/products/batches', 'POST', {
          action,
          requestId,
          ...(scope === 'all' ? { all: true } : { ids: selected }),
        });
        setJob(next);
      }
      while (next.done < next.items.length) {
        next = await commerce<Batch>(
          '/products/batches/' + encodeURIComponent(next.id) + '/next',
          'POST',
          {},
        );
        setRestored(true);
        setJob(next);
      }
      localStorage.removeItem(persist);
      onChange();
    });
  const label = action === 'white' ? '抠白底' : '识图';
  return (
    <Drawer size="sm" title={'批量' + label} onClose={onClose} busy={task.busy} footer={<Actions>
        {(!active || active.done < active.items.length) && (
          <Button
            disabled={task.busy || load.loading || (!active && !(scope === 'all' ? eligible : selected).length)}
            onClick={start}
          >
            {task.busy ? '正在处理…' : active ? '继续处理' : '开始' + label}
          </Button>
        )}
      </Actions>}>
      <Alert text={task.error || load.error} retry={load.error ? load.refresh : undefined} />
      {!active && (
        <Segmented label="批量处理范围" value={scope} onChange={setScope} disabled={task.busy}
          options={[
            { value: 'chosen', label: '已选商品', count: selected.length, disabled: !selected.length },
            { value: 'all', label: '全部待处理', count: eligible.length },
          ]} />
      )}
      {!active && !(scope === 'all' ? eligible : selected).length && action === 'recognize' &&
        <p role="status">{products.some(p => p.recognitionCached || p.paramStatus === 'confirmed')
          ? '参数已读过，图片没变' : '没有需要识图的商品'}</p>}
      {active && (
        <section data-testid="batch-progress">
          <h3>
            已处理 {active.done} / {active.items.length}
          </h3>
          <BatchProgress done={active.done} total={active.items.length} label="批量商品处理进度" />
          <div className="co-batch-results">
            {['done', 'failed'].map((s) => (
              <div key={s}>
                <strong>
                  {s === 'done' ? '成功' : '失败'} {active.items.filter((i) => i.status === s).length}
                </strong>
                {active.items
                  .filter((i) => i.status === s)
                  .map((i) => (
                    <p key={i.id}>
                      {i.name}
                      {i.error ? ' · ' + i.error : ''}
                    </p>
                  ))}
              </div>
            ))}
          </div>
        </section>
      )}

    </Drawer>
  );
}
