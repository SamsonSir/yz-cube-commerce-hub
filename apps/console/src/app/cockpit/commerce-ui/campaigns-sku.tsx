'use client';
import { ProductCreate } from './catalog-create';
import { ProductReview } from './catalog';
import { Drawer } from '@/components/ui/drawer';
import { Segmented } from '@/components/ui/segmented';
import { ProductCell, listingName } from './product-cell';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {assetUrl,commerce,useCommerceRole} from './client';
import {Actions,Alert,Modal,useAction,useLoad} from './catalog-fields';

type Row = {itemId:number;modelId:number;title:string;image?:string;variantImage?:string;missingProduct?:boolean;sku:string;name:string;state:'exact'|'confirmed'|'suggested'|'unmatched';
  ids:string[];source:'rule'|'ai'|'operator'|null;missing:string[];cost:number|null};
type Item = {code:string;name:string;role:string;cost:number|null;image?:string};
type SkuMap = {rows:Row[];products:Item[];untried:number;ai?:{available:boolean;asked:number;failed:number}};
const tabs = [['todo','待确认'],['none','没配上'],['done','已对上']] as const;
const tabOf = (r:Row) => r.state==='suggested' ? 'todo' : r.state==='unmatched' ? 'none' : 'done';
const keyOf = (r:Row) => r.itemId + '/' + r.modelId;
const refOf = (r:Row) => ({sku:r.sku,itemId:r.itemId,modelId:r.modelId});
const option = (name:string) => name.split(/[-+/|,，]/,1)[0].trim().toLowerCase();
const productName = (title:string, variant:string) => {
  const name = title.trim(), option = variant.trim();
  if (!option || name.toLowerCase().includes(option.toLowerCase())) return name.slice(0,160);
  if (!name || option.toLowerCase().includes(name.toLowerCase())) return option.slice(0,160);
  return name.slice(0, Math.max(0, 159 - option.length)).trimEnd() + ' ' + option.slice(0,159);
};
const sourceText = {rule:'按规则',ai:'AI 建议',operator:'人工'} as const;
// Catalog costs are in yuan, like the catalog page shows them.
const yuan = (n:number) => '¥' + n.toFixed(2);

/** Older listings' model SKUs matched to the catalog: the system proposes, the operator confirms. */
export function SkuMapPanel({close,changed}:{close:()=>void;changed:()=>void}) {
  const {canOperate,shopName} = useCommerceRole();
  const map = useLoad(useCallback(() => commerce<SkuMap>('/marketing/sku-map'), []));
  const action = useAction();
  const [tab,setTab] = useState<'todo'|'none'|'done'>('todo');
  const [edits,setEdits] = useState<Record<string,string[]>>({});
  const suggested = useRef(false);
  const [confirming, setConfirming] = useState<{row:Row;mode:'none'|'reset'|'same';count?:number}>();
  const [creating,setCreating] = useState<Row>();
  const [createdProduct,setCreatedProduct] = useState('');
  const loadDefaults = useCallback(async () => {
    if (!creating) return {};
    const title = listingName(creating.title, shopName);
    // Shopee's original price is the pre-discount figure, not a store price; the operator fills prices in.
    const {weight} = await commerce<{weight?:number | null}>(
      '/marketing/sku-map/product-defaults?itemId=' + creating.itemId + '&modelId=' + creating.modelId,
    );
    return {
      name:productName(title, creating.name),
      category:/dehumidifier|除湿/i.test(title) ? '除湿机' : /humidifier|加湿/i.test(title) ? '加湿器' : undefined,
      optionName:creating.name.trim().slice(0,160),
      merchantCode:creating.sku.trim(),
      weight:weight ?? undefined,
    };
  }, [creating,shopName]);
  const data = map.data;
  // The first visit fills in proposals for every SKU that has none yet.
  useEffect(() => {
    if (!data || suggested.current || !canOperate || !data.untried) return;
    suggested.current = true;
    void action.run(async () => map.setData(await commerce<SkuMap>('/marketing/sku-map/suggest','POST',{})));
  }, [data, canOperate]);
  if (!data) return <Drawer size="lg" title="规格对应商品库" onClose={close}>
    {map.loading && <p role="status">正在读取在售规格…</p>}<Alert text={map.error} retry={map.refresh}/></Drawer>;
  const hosts = data.products.filter(p => p.role==='主商品'), parts = data.products.filter(p => p.role==='配件');
  const name = (code:string) => data.products.find(p => p.code===code)?.name ?? code;
  const idsOf = (r:Row) => edits[keyOf(r)] ?? r.ids;
  // Before confirmation the cost is what the chosen parts add up to; a part without cost is named.
  const costText = (r:Row, ids:string[]) => {
    if (r.state==='exact' || (r.state==='confirmed' && edits[keyOf(r)]===undefined)) return r.cost==null ? '缺成本' : '成本 '+yuan(r.cost);
    if (!ids.length) return '不计成本';
    const items = ids.map(code => data.products.find(p => p.code===code));
    const unknown = items.filter(p => p?.cost==null).map(p => p?.name ?? '');
    return unknown.length ? '确认后仍缺成本：'+unknown.join('、') : '确认后成本约 '+yuan(items.reduce((n,p) => n+(p!.cost ?? 0),0));
  };
  const shown = data.rows.filter(r => tabOf(r)===tab);
  const listingIds = [...new Set(shown.map(r => r.itemId))];
  const confirm = (rows:Row[]) => action.run(async () => {
    map.setData(await commerce<SkuMap>('/marketing/sku-map/confirm','POST',{items:rows.map(r => ({...refOf(r),ids:idsOf(r)}))}));
    setEdits(e => Object.fromEntries(Object.entries(e).filter(([sku]) => !rows.some(r => keyOf(r)===sku))));
    changed();
  });
  const ready = (r:Row) => r.state!=='exact' && (edits[keyOf(r)]!==undefined || r.state==='suggested');
  const submit = (body:object) => action.run(async()=>{
    map.setData(await commerce<SkuMap>('/marketing/sku-map/confirm','POST',body));
    setEdits({});
    setConfirming(undefined);
    changed();
  });
  const count = (t:string) => data.rows.filter(r => tabOf(r)===t).length;
  return <Drawer size="lg" title="规格对应商品库" onClose={close} busy={action.busy} footer={canOperate && tab==='todo' && shown.some(ready) && <Actions>
    <Button disabled={action.busy} onClick={()=>void confirm(shown.filter(ready))}>全部确认（{shown.filter(ready).length}）</Button>
  </Actions>}><div className="cm-form cm-sku">
    <p>系统用规格编码配对。在这里上架的商品会自动写好编码。手动上架的商品可对照图片确认，系统会记住配对结果。</p>
    <p className="cm-sku-summary">{data.rows.length} 个在售规格：{data.rows.filter(r => r.state==='exact').length} 个编码直接对上 · {data.rows.filter(r => r.state==='confirmed').length} 个已确认 · {count('todo')} 个待确认 · {count('none')} 个没配上</p>
    {action.busy && <p role="status">正在处理…</p>}
    {data.ai && !data.ai.available && <p className="co-muted">AI 模型未配置，这次只按规则配对。</p>}
    {!!data.ai?.failed && <p className="co-muted">AI 有 {data.ai.failed} 次没答上来，剩下的请直接选主商品。</p>}
    <Alert text={map.error || action.error}/>
    <Segmented label="规格对应状态" value={tab} onChange={setTab}
      options={tabs.map(([value,label])=>({value,label,count:count(value)}))}/>
    {!shown.length && <p className="co-empty">{tab==='todo' ? '没有待确认的规格' : tab==='none' ? '都配上了' : '还没有对上的规格'}</p>}
    {listingIds.map(itemId => {
      const rows = shown.filter(r => r.itemId===itemId);
      return <details key={itemId} className="cm-sku-group">
        <summary className="cm-heading"><ProductCell image={rows[0].image} title={listingName(rows[0].title,shopName)} meta={rows.length+' 个规格'}/><span className="cm-sku-expand" aria-hidden="true">▾</span></summary><div className="cm-heading">
          {canOperate && rows.some(ready) && <Button variant="outline" disabled={action.busy} onClick={()=>void confirm(rows.filter(ready))}>确认本商品 {rows.filter(ready).length} 个</Button>}</div>
        <table className="cm-table"><thead><tr><th>规格</th><th>店铺规格图</th><th>商品库白底图</th><th>对应商品</th><th>操作</th></tr></thead><tbody>{rows.map(r => {
          const ids = idsOf(r), editable = canOperate && r.state!=='exact';
          const peers = data.rows.filter(other=>other.itemId===r.itemId && other.modelId!==r.modelId &&
            (other.state==='suggested' || other.state==='unmatched') && !!option(r.name) && option(r.name)===option(other.name));
          const mainImage = hosts.find(h=>h.code===ids[0])?.image;
          return <tr key={r.modelId}>
            <td><strong>{r.name}</strong><small>{r.sku || '未填编码'}</small></td>
            <td>{r.variantImage && assetUrl(r.variantImage) ? <img className="co-thumb" src={assetUrl(r.variantImage)} alt="店铺规格图"/> : '缺图'}</td>
            <td>{mainImage ? <img className="co-thumb" src={assetUrl(mainImage)} alt="商品库白底图"/> : '缺图'}</td>
            <td><div className="cm-sku-match">
              {editable ? <select aria-label={r.name+' 对应主商品'} value={ids[0] || ''}
                onChange={e=>setEdits({...edits,[keyOf(r)]:[e.target.value,...ids.slice(1)]})}>
                <option value="" disabled>选主商品</option>
                {hosts.map(h => <option key={h.code} value={h.code}>{h.name}</option>)}
              </select> : <span>{ids.length ? name(ids[0]) : '不在商品库'}</span>}
              {ids.slice(1).map(code => <span key={code} className="co-chip">{name(code)}
                {editable && <button aria-label={'去掉 '+name(code)} onClick={()=>setEdits({...edits,[keyOf(r)]:ids.filter(id => id!==code)})}>×</button>}</span>)}
              {editable && !!ids.length && <select aria-label={r.name+' 加配件'} value="" onChange={e=>e.target.value && setEdits({...edits,[keyOf(r)]:[...ids,e.target.value]})}>
                <option value="">+ 配件</option>{parts.filter(p => !ids.includes(p.code)).map(p => <option key={p.code} value={p.code}>{p.name}</option>)}</select>}
              <small>{r.state==='exact' ? '编码直接对上' : r.source ? sourceText[r.source] : '没配上'}
                {!!r.missing.length && ' · 商品库没有：'+r.missing.join('、')}
                {' · '}{costText(r, ids)}</small>
              {r.state==='unmatched' && <small>{r.missingProduct
                ? <>商品库缺少这个商品，可以直接新建后对应。</>
                : '规格名称没能指向一个商品，请对照图片选择主商品；商品库里确实没有的，先点「不在商品库」，再新建商品。'}</small>}
            </div></td>
            <td><div className="cm-sku-match">
              {editable && ready(r) && <Button variant="outline" disabled={action.busy} onClick={()=>void confirm([r])}>确认</Button>}
              {editable && edits[keyOf(r)]?.[0] && peers.length>0 && <Button variant="outline" onClick={()=>setConfirming({row:r,mode:'same',count:peers.length})}>同选项再配 {peers.length} 个</Button>}
              {/* Only for goods the catalog lacks; otherwise picking the host above avoids a duplicate product. */}
              {editable && ((r.state === 'unmatched' && r.missingProduct) || (r.state === 'confirmed' && !r.ids.length)) &&
                <Button variant="outline" disabled={action.busy} onClick={() => setCreating(r)}>新建商品</Button>}
              {editable && r.state==='unmatched' && <Button variant="outline" onClick={()=>setConfirming({row:r,mode:'none'})}>不在商品库</Button>}
              {editable && r.state!=='unmatched' && <Button variant="outline" onClick={()=>setConfirming({row:r,mode:'reset'})}>清除对应</Button>}
            </div></td>
          </tr>;
        })}</tbody></table>
      </details>;
    })}
    {creating && <ProductCreate title="新建商品" mainOnly loadDefaults={loadDefaults} onClose={() => setCreating(undefined)}
      onCreate={product => commerce('/marketing/sku-map/products', 'POST', {...refOf(creating), product})}
      onCreated={product => {
        setEdits(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => key !== keyOf(creating))));
        setCreating(undefined);
        setCreatedProduct(product.id);
        setTab('done');
        map.refresh();
        changed();
      }}/>}
    {createdProduct && <ProductReview id={createdProduct} isNew onClose={() => setCreatedProduct('')}
      onConfirmed={() => { setCreatedProduct(''); map.refresh(); changed(); }}/>}
    {confirming && <Modal title={confirming.row.name} onClose={()=>setConfirming(undefined)} busy={action.busy}>
      <p>{confirming.mode==='same' ? '将这项主商品也用于另外 '+confirming.count+' 个同名选项，并按各规格的编码重新找配件。'
        : confirming.mode==='reset' ? '清除后会重新按编码查找商品，未对上的规格将暂时缺少成本。'
        : '标记为不在商品库后，这个规格会显示缺成本。之后可以在「已对上」里直接新建这个商品，或重新选商品。'}</p>
      <Alert text={action.error}/>
      <Actions><Button variant="outline" disabled={action.busy} onClick={()=>setConfirming(undefined)}>取消</Button>
        <Button disabled={action.busy} onClick={()=>submit(confirming.mode==='same'
          ? {sameOption:{itemId:confirming.row.itemId,modelId:confirming.row.modelId,main:idsOf(confirming.row)[0],additional:confirming.count}}
          : {items:[{...refOf(confirming.row),ids:[],reset:confirming.mode==='reset'}]})}>确定</Button></Actions>
    </Modal>}
  </div></Drawer>;
}
