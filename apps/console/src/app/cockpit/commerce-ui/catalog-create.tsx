'use client';

import { useCallback, useId, useState, type ReactNode, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { Segmented } from '@/components/ui/segmented';
import { Actions, Alert, useAction, useLoad, type Product } from './catalog-fields';
import { commerce, useCommerceRole } from './client';

export type ProductDefaults = {
  name?: string;
  category?: string;
  merchantCode?: string;
  optionName?: string;
  normal?: number;
  no_comm?: number;
  weight?: number;
  dimensions?: string;
};

const amounts = [
  ['cost', '采购成本（¥）'], ['packFee', '打包费（¥）'], ['weight', '发货重量（kg）'],
  ['normal', '普通店折扣价（₱）'], ['no_comm', '免佣店折扣价（₱）'],
] as const;

export function ProductFields({product, values, categories, type, busy, duplicate, clearError, children}: {
  product?: Product; values?: ProductDefaults; categories?: string[]; type:string; busy:boolean;
  duplicate?:boolean; clearError?:()=>void; children?:ReactNode;
}) {
  const id = useId();
  const accessory = type === '配件';
  const references = Object.entries(product?.logisticsReference || {}).filter(([key])=>/重量|毛重|净重|weight/i.test(key));
  const money = (rows: typeof amounts[number][]) => rows.map(([key,label]) => {
    const price = key === 'normal' || key === 'no_comm';
    const value = product ? (price ? product.storePrices[key] : product[key])
      : key === 'cost' || key === 'packFee' ? undefined : values?.[key];
    const missing = product && (key === 'weight' ? !value : key === 'cost' && value == null);
    return <label key={key}>{label}
      <input type="number" step="any" name={key} min={price ? 0.01 : key === 'weight' ? 0.001 : 0}
        placeholder={missing ? '待补充' : '请输入'} defaultValue={value ?? ''} data-missing={missing || undefined}/>
      {key==='weight' && missing && references.length>0 && <span className="co-weight-reference">
        {references.map(([k,v])=><span key={k}>{k} · {v} </span>)}请核对单件包裹重量后填写。
      </span>}
    </label>;
  });
  return <fieldset className="co-product-fields" disabled={busy}>
    <section><h3>基础信息</h3>
      <div className="co-field-pair">
        <label>商品名称<input name="name" required maxLength={160} defaultValue={product?.name ?? values?.name}/></label>
        <label>商品编码（选填）<input name="merchantCode" maxLength={60}
          defaultValue={product?.code ?? values?.merchantCode} placeholder="选填，留空则上架时自动生成货号"
          aria-invalid={duplicate}
          aria-describedby={duplicate ? id : undefined} onChange={()=>{if(duplicate) clearError?.()}}/>
          {duplicate && <small id={id} role="alert">这个商家编码已在商品库使用</small>}
        </label>
        <label>商品分类{categories ? <select name="category" required defaultValue={values?.category ?? ''}>
          <option value="">选择分类</option>
          {categories.map(value=><option key={value}>{value}</option>)}
        </select> : <input name="category" defaultValue={product?.category} placeholder="请输入商品分类" data-missing={!product?.category || undefined}/>}</label>
        {children}
        <label>规格名称<input name="optionName" maxLength={160} defaultValue={product?.optionName ?? values?.optionName}/></label>
      </div>
    </section>
    <section><h3>成本与物流</h3>
      <div className="co-field-pair">
        {money(amounts.slice(0,3).filter(([k])=>!accessory || k!=='packFee'))}
        <label>
          产品 / 包装尺寸（cm）
          <input
            name="dimensions"
            maxLength={80}
            placeholder="例如 21×15.5×21.5cm"
            defaultValue={product?.dimensions ?? values?.dimensions ?? ''}
          />
        </label>
      </div>
    </section>
    {!accessory && <details open={!product}><summary>价格表参考价（选填）</summary>
      <div className="co-field-pair">{money(amounts.slice(3))}</div>
    </details>}
  </fieldset>;
}

export function FitPicker({products,value,onChange,disabled}:{products:Product[];value:string[];onChange:(v:string[])=>void;disabled:boolean}){
  const [search,setSearch]=useState('');
  const q=search.trim().toLowerCase();
  const hosts=products.filter(p=>!p.archived && p.type==='主商品');
  const choices=new Set(hosts.flatMap(p=>[p.name,p.family,p.category]).filter(Boolean));
  const matches=[...choices].filter(name=>name.toLowerCase().includes(q)||hosts.some(p=>p.name===name&&p.code?.toLowerCase().includes(q)));
  return <fieldset className="co-fit-picker" disabled={disabled}>
    <legend>适用主商品</legend>
    <div className="co-inline">
      {value.length?value.map(v=><Button key={v} variant="outline" type="button" aria-label={'去掉 '+v}
        onClick={()=>onChange(value.filter(x=>x!==v))}>{v} ×</Button>):<span>通用，适用于所有主商品</span>}
      {!!value.length&&<Button type="button" variant="outline" onClick={()=>onChange([])}>设为通用</Button>}
    </div>
    <input type="search" placeholder="搜索商品名、编码、同款组或品类" aria-label="搜索适用主商品"
      value={search} onChange={e=>setSearch(e.target.value)}/>
    <div>{matches.map(name=><label key={name}><input type="checkbox" checked={value.includes(name)}
      onChange={e=>onChange(e.target.checked?[...value,name]:value.filter(v=>v!==name))}/>{name}</label>)}
      {!matches.length&&<small>没有匹配的主商品</small>}</div>
  </fieldset>;
}

export function ProductCreate({ initialFamily='', initialType='主商品', title = '新增商品', defaults, loadDefaults, mainOnly, onClose, onCreate, onCreated }: {
  initialFamily?:string; initialType?:'主商品'|'配件';
  title?: string;
  defaults?: ProductDefaults;
  loadDefaults?: () => Promise<ProductDefaults>;
  mainOnly?: boolean;
  onClose: () => void;
  onCreate?: (fields: Record<string, unknown>) => Promise<Product>;
  onCreated: (product: Product) => void;
}) {
  const formId = useId();
  const businessLineListId = useId();
  const { shopBusinessLines, availableBusinessLines } = useCommerceRole();
  const defaultBusinessLine = shopBusinessLines.length === 1 ? shopBusinessLines[0] : '';
  const options = useLoad(useCallback(async () => {
    const [products, categories, values] = await Promise.all([
      commerce<Product[]>('/products'), commerce<string[]>('/products/categories'),
      loadDefaults ? loadDefaults() : Promise.resolve(defaults),
    ]);
    return { products, categories, values };
  }, [defaults, loadDefaults]));
  const { run, busy, error, setError } = useAction();
  const [type, setType] = useState<'主商品' | '配件'>(initialType);
  const [family, setFamily] = useState(initialFamily);
  const [fits, setFits] = useState<string[]>([]);
  const duplicate = error === '这个商家编码已在商品库使用';
  const form = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => {
      const input: Record<string, unknown> = { type, family, fits };
      for (const key of ['name', 'merchantCode', 'category', 'businessLine', 'optionName', 'dimensions']) input[key] = String(fields.get(key) ?? '').trim();
      for (const [key] of amounts) {
        const value = fields.get(key);
        if (value !== null && value !== '') input[key] = Number(value);
      }
      onCreated(await (onCreate ? onCreate(input) : commerce<Product>('/products', 'POST', input)));
    });
  };
  const products = options.data?.products ?? [];
  const families = new Map(products.filter(p => p.type === type && p.family).map(p => [p.family, p.name]));
  const values = options.data?.values;
  return <Drawer size="md" title={title} onClose={onClose} busy={busy}
    footer={<Actions><Button variant="outline" disabled={busy} onClick={onClose}>取消</Button>
      <Button type="submit" form={formId} disabled={busy || !options.data}>{busy ? '正在新增…' : '确认新增'}</Button>
    </Actions>}>
    {options.loading && <p role="status">正在读取商品选项…</p>}
    <Alert text={options.error || (duplicate ? '' : error)} retry={options.error ? options.refresh : undefined}/>
    {options.data && <form className="co-form co-create-form" id={formId} onSubmit={form}>
      {mainOnly ? <p>类型：主商品</p> : <Segmented label="商品类型" value={type} disabled={busy}
        options={[{value:'主商品',label:'主商品'},{value:'配件',label:'配件'}]}
        onChange={value => { setType(value); setFamily(''); setFits([]); }}/>}
      <ProductFields values={values} type={type} categories={options.data.categories} busy={busy}
        duplicate={duplicate} clearError={()=>setError('')}>
        <label>
          经营品类
          <input name="businessLine" list={businessLineListId} maxLength={40} defaultValue={defaultBusinessLine} placeholder="例如 3C安防 / 收纳家居" />
          <datalist id={businessLineListId}>
            {availableBusinessLines.map((line) => <option key={line} value={line} />)}
          </datalist>
        </label>
        <label>同款组<select value={family} onChange={e => setFamily(e.target.value)}>
          <option value="">不加入同款组</option>
          {[...families].map(([value, name]) => <option key={value} value={value}>{name} · {value}</option>)}
        </select></label>
      </ProductFields>
      {type==='配件'&&<FitPicker products={products} value={fits} onChange={setFits} disabled={busy}/>}
    </form>}
  </Drawer>;
}
