'use client';

import { useState, useId } from 'react';
import { Drawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Actions, Alert, type Product, useAction, message } from './catalog-fields';
import { ProductCell } from './product-cell';
import { commerce } from './client';
import { gaps, type SyncInfo } from './catalog-preparation';

export function matchesAccessory(host:Pick<Product,'name'|'optionName'|'category'|'family'|'id'>, part:Pick<Product,'fits'>) {
  const labels = [host.name, host.optionName, host.category, host.family, host.id].map(v=>v?.toLowerCase() || '');
  return !part.fits.length || part.fits.some(tag=>/通用|全部/.test(tag) || labels.some(label=>label.includes(tag.toLowerCase())));
}

export function Pairings({item, matches, close, edit, editable}:{
  item:Product; matches:Product[]; close:()=>void; edit:(id:string)=>void; editable:boolean;
}) {
  const [query,setQuery]=useState('');
  const accessory=item.type==='配件';
  const rows=matches.filter(p=>[p.name,p.code,p.category,p.optionName].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <Drawer title={accessory?'适用主商品':'可搭配配件'} size="md" onClose={close}>
    <ProductCell title={item.name} meta={[item.code,item.optionName].filter(Boolean).join(' · ')} image={item.thumbnail?.hash}/>
    <p className="co-muted">按配件的适用范围列出使用中的商品。通用配件仍需核对接口、容量和供电要求。</p>
    {editable&&accessory&&<Button variant="outline" onClick={()=>edit(item.id)}>修改适用范围</Button>}
    <input type="search" aria-label="筛选搭配" placeholder="搜索名称、规格或编码" value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="co-pairings">
      {rows.map(p=><div key={p.id}>
        <ProductCell title={p.name} image={p.thumbnail?.hash} meta={[p.code||'自动货号',p.optionName===p.name?'':p.optionName,p.cost==null?'成本待补':'¥'+p.cost.toFixed(2)].filter(Boolean).join(' · ')}/>
        <small>{(accessory?item:p).fits.join('、')||'通用'}</small>
        <Button variant="outline" onClick={()=>edit(p.id)}>{editable&&!accessory?'修改适用范围':'查看资料'}</Button>
      </div>)}
      {!rows.length && <p>没有匹配的{accessory?'主商品':'配件'}。{editable&&!accessory?'可以在配件编辑中设置适用范围。':''}</p>}
    </div>
  </Drawer>;
}

const columns = [
  ['optionName','规格名'],['merchantCode','商品编码'],['cost','成本（¥）'],['weight','发货重量（kg）'],['dimensions','尺寸（cm）'],['packFee','打包费（¥）'],
] as const;
type Key = typeof columns[number][0];
const value=(p:Product,key:Key)=>String(key==='merchantCode'?p.code:p[key]??'');

export function VariantSheet({items,info,close,refresh,add,filling}:{
  filling?:boolean;
  items:Product[]; info?:SyncInfo; close:()=>void; refresh:()=>void; add?:(item:Product)=>void;
}) {
  const formId=useId();
  const [records,setRecords]=useState(items);
  const [states,setStates]=useState<Record<string,string>>({});
  const [dirty,setDirty]=useState(false);
  const {run,busy,error}=useAction();
  const parts=items[0].type==='配件';
  const fields=columns.filter(([key])=>(!filling||key!=='optionName')&&(key!=='packFee'||!parts));
  const save=(form:HTMLFormElement)=>run(async()=>{
    const data=new FormData(form);
    const category=String(data.get('category')||'').trim();
    const group=String(data.get('group')??'keep');
    const seen=new Set<string>();
    for(const [i,p] of records.entries()){
      const code=String(data.get(i+'-merchantCode')||'').trim().toLowerCase();
      if(!code)continue;
      if(seen.has(code))throw Error(p.name+' 的商品编码与其他行重复，请修改后保存');
      seen.add(code);
    }
    const updates=records.map((p,i)=>{
      const fieldsChanged:Record<string,string|number>={};
      for(const [key,label] of fields){
        const entered=String(data.get(i+'-'+key)??'').trim();
        if(entered===value(p,key)) continue;
        if(!entered && key!=='merchantCode' && key!=='dimensions') throw Error(p.name+' 的'+label+'不能清空');
        fieldsChanged[key]=key==='merchantCode'||key==='optionName'||key==='dimensions'?entered:Number(entered);
      }
      if(category && category!==p.category) fieldsChanged.category=category;
      const changeGroup=group!=='keep' && group!==(p.catalogGroup??'');
      return {p,changed:!!Object.keys(fieldsChanged).length||changeGroup,body:{version:p.version,fields:fieldsChanged,...(changeGroup?{groupId:group}:{})}};
    }).filter(u=>u.changed);
    if(!updates.length){setDirty(false);return;}
    let failed=0;
    for(const {p,body} of updates) {
      try {
        const saved=await commerce<Product>('/products/'+encodeURIComponent(p.id),'PATCH',body);
        setRecords(rows=>rows.map(row=>row.id===p.id?saved:row));
        setStates(old=>({...old,[p.id]:'已保存'}));
      } catch(e) {
        failed++;
        setStates(old=>({...old,[p.id]:message(e)}));
      }
    }
    refresh();
    if(failed) throw Error('本次保存 '+(updates.length-failed)+' 件，另有 '+failed+' 件未保存。请检查对应提示，版本发生变化时请重新打开。');
    close();
  });
  return <Drawer title={(filling?'集中补录 · ':'维护规格 · ')+items.length+' 件'} size="lg" onClose={close} busy={busy}
    footer={<Actions>
      {add&&<Button variant="outline" disabled={busy||dirty} onClick={()=>add(items[0])}>新增同款规格</Button>}
      <Button variant="outline" disabled={busy} onClick={close}>取消</Button>
      <Button type="submit" form={formId} disabled={busy||!dirty}>{busy?'正在逐项保存…':'保存修改'}</Button>
    </Actions>}>
    <p className="co-muted">{filling?'可从表格复制多行，从第一个空格粘贴。已有值会跳过。':'只保存改动的项目。'}发货重量含单件包装。</p>
    <Alert text={error}/>
    <form className="co-variant-form" id={formId} onSubmit={e=>{e.preventDefault();save(e.currentTarget)}} onChange={()=>setDirty(true)}>
      <fieldset disabled={busy}>
        {filling?(!parts&&<div className="co-inline"><label>打包费（¥）<input name="commonFee" type="number" min="0" step="any" placeholder="输入金额" onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}/></label>
          <Button type="button" variant="outline" onClick={e=>{
            const form=e.currentTarget.closest('form')!;
            const fee=form.elements.namedItem('commonFee') as HTMLInputElement;
            if(!fee.value||!fee.reportValidity())return;
            for(const input of form.querySelectorAll<HTMLInputElement>('input[name$="-packFee"]'))if(!input.value)input.value=fee.value;
            setDirty(true);
          }}>填入空白打包费</Button></div>):<div className="co-inline">
          <label>统一分类<input maxLength={160} name="category" placeholder="留空保留原分类"/></label>
          {!parts&&info&&<label>统一分组<select name="group" defaultValue="keep">
            <option value="keep">保留原分组</option><option value="">未分组</option>{info.groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
          </select></label>}
        </div>}
        <div className="co-variants"><table><thead><tr><th>商品</th>{fields.map(([key,label])=><th key={key}>{label}</th>)}</tr></thead>
          <tbody>{records.map((p,i)=><tr key={p.id}>
            <th scope="row">{p.name}<small>{filling?gaps(p).filter(g=>['待补成本','缺重量','缺打包费'].includes(g)).join('、'):p.category+' · '+(gaps(p).join('、')||'资料完整')}</small>
              {states[p.id]&&<small role="status">{states[p.id]}</small>}</th>
            {fields.map(([key,label])=>{
              const numeric=key!=='optionName'&&key!=='merchantCode'&&key!=='dimensions';
              return <td key={key}><input aria-label={p.name+' '+label} name={i+'-'+key} readOnly={filling&&!!value(p,key)}
                onPaste={e=>{
                  if(!filling||busy)return;
                  const text=e.clipboardData.getData('text').replace(/\r/g,'').replace(/\n+$/,'');
                  if(!/[\n\t]/.test(text))return;
                  e.preventDefault();
                  const start=fields.findIndex(([k])=>k===key);
                  const cells=text.split('\n').flatMap((line,r)=>line.split('\t').map((cell,c)=>({
                    input:e.currentTarget.form!.elements.namedItem((i+r)+'-'+fields[start+c]?.[0]) as HTMLInputElement|null,
                    cell:cell.trim(),
                  }))).filter(v=>v.cell);
                  if(cells.some(({input,cell})=>!input||(!input.value&&input.type==='number'&&!/^\d+(?:\.\d+)?$/.test(cell)))){
                    e.currentTarget.setCustomValidity('粘贴区域超出表格或金额、重量格式错误，请检查后重新粘贴');
                    e.currentTarget.reportValidity(); e.currentTarget.setCustomValidity('');return;
                  }
                  for(const {input,cell} of cells)if(input&&!input.value)input.value=cell;
                  setDirty(true);
                }}
                type={numeric?'number':'text'} min={numeric?(key==='weight'?0.001:0):undefined} step={numeric?'any':undefined}
                maxLength={key==='merchantCode'?60:160} defaultValue={value(p,key)} placeholder={key==='merchantCode'?'选填':'待补'}/></td>;
            })}
          </tr>)}</tbody></table></div>
      </fieldset>
    </form>
  </Drawer>;
}
