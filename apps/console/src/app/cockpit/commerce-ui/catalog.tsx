'use client';
import { matchesAccessory, Pairings, VariantSheet } from './catalog-operations';
import {catalogState,checks,gaps,includesState,CostRecord,SyncLog,Organize,type SyncInfo} from './catalog-preparation';
import { ProductCreate, ProductFields, FitPicker } from './catalog-create';
import { ProductCell } from './product-cell';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Segmented } from '@/components/ui/segmented';
import { FilePicker } from '@/components/ui/file-picker';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { assetUrl, commerce, useCommerceRole } from './client';
import { BatchProducts, PricePending } from './catalog-batch';
import { CatalogPhotoProgress } from './catalog-photo-progress';
import { BrowserFolderPanel } from './browser-folder-panel';
import { AiNotice } from './ai-settings';
import {Drawer} from '@/components/ui/drawer';
import { type ProductPhoto, type Product, Actions, Alert, Modal, fileData, useAction, useLoad } from './catalog-fields';

const states = ['参数待确认', '待抠白底', '缺单品图', '缺图', '编码待补'];
const labels: Record<string, string> = {
  resolution: '分辨率',
  power: '供电方式',
  network: '联网方式',
  storage: '存储',
  features: '主要功能', night_vision:'夜视', waterproof:'防水', iface:'接口', interface:'接口',
  microphone:'麦克风', screen_size:'屏幕尺寸', lens_count:'镜头数', field_of_view:'视角',
  battery:'电池', battery_life:'续航', weight:'重量', length:'长度', capacity:'容量',
  compatible_models:'适用型号', photo_resolution:'拍照像素', max_storage:'存储上限',
};
const path = (id: string) => '/products/' + encodeURIComponent(id);
const imageOf = (p: Product) => p.thumbnail;
const yuan = (n: number | null) => (n === null ? '待补' : '¥' + n.toFixed(2));

const whiteOf = (p: Product) => p.assets.find((a) => a.group === '白底图');

/** 资料卡只看图：上架出主图用哪一张。抠图、换原图和上传都在「补图」里。 */
function PhotoSummary({ p, onManage }: { p: Product; onManage: () => void }) {
  const { canOperate } = useCommerceRole();
  const white = whiteOf(p), shown = white || (p.visualReady ? p.thumbnail || p.assets.find(a => ['主图候选','SKU 规格图'].includes(a.group) && !a.previewFailed) : p.photoSource || p.thumbnail);
  return (
    <section className="co-photo-summary" aria-label="商品图片">
      {shown ? <img src={assetUrl(shown.hash) || shown.thumbnail} alt={white ? '白底图' : p.visualReady ? '成品图' : '原图'} />
        : <div className="co-photo-empty">还没有商品图</div>}
      <p>
        {white ? <><Badge tone="good">白底图</Badge>上架出主图用这张</>
          : p.visualReady ? <><Badge tone="good">成品图</Badge>上架可直接用作主图</>
          : shown ? <><Badge tone="warn">原图</Badge>还没抠白底</>
          : '先补一张产品单品图'}
      </p>
      {canOperate && <Button variant={shown ? 'outline' : 'default'} onClick={onManage}>补图</Button>}
    </section>
  );
}

export function ProductReview({
  id,
  onClose,
  onConfirmed,
  isNew, info, onArchive, products, initialTab = 'basic',
}: {
  info?:SyncInfo;
  onArchive?:(p:Product)=>void;
  products?:Product[];
  id: string;
  isNew?: boolean;
  initialTab?: 'basic' | 'images' | 'params';
  onClose: () => void;
  onConfirmed: () => void;
}) {
  const { canOperate:allowed, ai, availableBusinessLines } = useCommerceRole();
  const businessLineListId = useId();
  const canOperate=allowed && !products?.find(v=>v.id===id)?.archived;
  const editing=!!onArchive && canOperate;
  const basic=useRef<HTMLFormElement>(null);
  const [fits,setFits]=useState<string[]>();
  const [confirmParams,setConfirmParams]=useState(false);
  const [drafts, setDrafts] = useState<Product[]>([]),
    [current, setCurrent] = useState(id);
  const [sectionTab, setSectionTab] = useState<'basic' | 'images' | 'params'>(initialTab);
  const [auxiliary, setAuxiliary] = useState<'import' | 'image' | 'edit' | null>(null);
  const [removingFile,setRemovingFile] = useState<string>();
  const [editingParams,setEditingParams] = useState(false);
  const imageChanged = useRef(false);
  const chosenParams = useRef<Record<string, Record<string, string>>>({});
  const close = () => imageChanged.current ? onConfirmed() : onClose();
  const load = useCallback(async () => {
    const items = await commerce<Product[]>('/products?archived=all');
    const selected = items.find((p) => p.id === id);
    if (!selected) throw Error('商品不存在');
    const family = !onArchive && selected.family ? items.filter((p) => p.family === selected.family && p.type === selected.type && !!p.archived === !!selected.archived) : [selected];
    // The list leaves out per-photo previews; the dialog reads each version in full.
    return Promise.all(family.map((p) => commerce<Product>(path(p.id)).then(detail=>({...detail,suggestedGroup:p.suggestedGroup}))));
  }, [id,onArchive]);
  const state = useLoad(load);
  const { busy, run, error } = useAction(state.refresh);
  useEffect(() => {
    if (state.data)
      setDrafts(state.data.map((p) => ({ ...p, params: { ...p.params, ...p.proposedParams } })));
  }, [state.data]);
  const p = drafts.find((v) => v.id === current);
  const saved = (d: Product) => state.data?.find((item) => item.id === d.id);
  // Parameters come from the 功能表, 规格文件 or photos; the operator only settles values that disagree.
  const evidenceOf = (d: Product, key: string) => {
    const evidence = [...(d.parameterEvidence?.[key] || [])];
    const kept = saved(d)?.params[key];
    if (kept && !evidence.some((v) => v.value === kept))
      evidence.push({ source: saved(d)?.parameterSources?.[key] || '历史记录', value: kept });
    return evidence;
  };
  const disputed = (d: Product) => Object.keys(d.params).filter((key) => new Set(evidenceOf(d, key).map((v) => v.value)).size > 1);
  const choose = (key: string, value: string) => {
    if (!p) return;
    (chosenParams.current[p.id] ??= {})[key] = value;
    setDrafts((ds) => ds.map((d) => (d.id === p.id ? { ...d, params: { ...d.params, [key]: value } } : d)));
  };
  const updatedParams = (next: Product) => ({ ...next.params, ...next.proposedParams, ...chosenParams.current[next.id] });
  const needingRead = drafts.filter(d => d.paramStatus !== 'confirmed' && !d.recognitionCached &&
    (d.photoCandidates?.length || imageOf(d)));
  const recognize = () =>
    run(async () => {
      // Reading each version individually lets the operator retry after a partial recognition run.
      for (const d of needingRead) {
        const next = await commerce<Product>(path(d.id) + '/recognize', 'POST', {});
        setDrafts((ds) =>
          ds.map((prev) =>
            prev.id === d.id
              ? {
                  ...next,
                  code: prev.code,
                  params: updatedParams(next),
                }
              : prev,
          ),
        );
      }
    });
  const codeChanges=drafts.filter(d=>!saved(d)?.code&&d.code.trim());
  const hasChanges=(d:Product)=>!!chosenParams.current[d.id];
  const unresolved=(d:Product)=>d.paramStatus!=='confirmed'&&disputed(d).some(key=>!chosenParams.current[d.id]?.[key]?.trim());
  const confirm = () =>
    run(async () => {
      const items=drafts.flatMap(d=>{
        const entry={id:d.id,version:d.version};
        const codeChanged=codeChanges.includes(d);
        if(hasChanges(d)||(!drafts.some(hasChanges)&&!codeChanges.length&&d.id===current&&d.paramStatus!=='confirmed')){
          if(unresolved(d)) throw Error('请先选择来源不一致的参数值');
          const params=Object.fromEntries(Object.entries(d.params).filter(([,v])=>v.trim()));
          if(!Object.keys(params).length)throw Error('请先补充商品参数');
          return [{...entry,params,...(codeChanged?{merchantCode:d.code}:{})}];
        }
        return codeChanged?[{...entry,codeOnly:true,merchantCode:d.code,params:{}}]:[];
      });
      if(!items.length)throw Error('请填写商品编码');
      await commerce('/products/confirm','POST',{items});
      onConfirmed();
    });
  const saveProduct=()=>run(async()=>{
    if(!p||!basic.current||!basic.current.reportValidity())return;
    const form=new FormData(basic.current);
    const fields:Record<string,unknown>={};
    const prices:Record<string,number>={};
    for(const [name,old] of Object.entries({name:p.name,optionName:p.optionName,merchantCode:saved(p)?.code,category:p.category,businessLine:p.businessLine,
      dimensions:p.dimensions??'',cost:p.cost,packFee:p.packFee,weight:p.weight,normal:p.storePrices.normal,no_comm:p.storePrices.no_comm})){
      if(!form.has(name))continue;
      const value=String(form.get(name)).trim();
      if(value===String(old??''))continue;
      if(['cost','weight','packFee','normal','no_comm'].includes(name)){
        if(!value)throw Error('请填写修改后的金额或重量');
        if(name==='normal'||name==='no_comm')prices[name]=Number(value);
        else fields[name]=Number(value);
      }else fields[name]=value;
    }
    if(Object.keys(prices).length)fields.storePrices=prices;
    if(p.type==='配件' && fits)fields.fits=fits;
    if(p.type!=='配件'){
      const points=String(form.get('points')??'').split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
      if(form.has('points')&&JSON.stringify(points)!==JSON.stringify(p.points)){
        if(points.length>40||points.some(v=>v.length>160))throw Error('详情图卖点最多 40 条，每条最多 160 个字');
        fields.points=points;
      }
      if(confirmParams||chosenParams.current[p.id]){
        if(unresolved(p))throw Error('请先选择来源不一致的参数值');
        fields.params=Object.fromEntries(Object.entries(p.params).filter(([,v])=>v.trim()));
        if(!Object.keys(fields.params as object).length)throw Error('请至少填写一个有效参数');
      }
    }
    const groupId=form.has('group')?String(form.get('group')):undefined;
    const changed=groupId!==undefined && groupId!==(p.catalogGroup||'');
    if(Object.keys(fields).length||changed)await commerce(path(p.id),'PATCH',{version:p.version,fields,...(changed?{groupId}:{})});
    onConfirmed();
  });
  const reloadAfterFile = async () => {
    if(!p || !editing) return onConfirmed();
    imageChanged.current = true;
    setAuxiliary(null);
    const reload = async()=>{
      const next = await commerce<Product>(path(p.id));
      setDrafts(ds=>ds.map(d=>d.id===p.id?{...next,params:updatedParams(next)}:d));
    };
    if(removingFile) { setRemovingFile(undefined); await reload(); } else await run(reload);
    setConfirmParams(false);
  };
  const code = p && saved(p)?.code;
  const versionLabels = drafts.length > 1 ? familyNames(drafts)?.labels : undefined;
  const missingCode = drafts.filter((d) => !saved(d)?.code);
  const fileSources = ['功能表','规格文件'].filter(source=>p && (
    Object.values(p.parameterSources ?? {}).includes(source) ||
    Object.values(p.parameterEvidence ?? {}).some(entries=>entries.some(entry=>entry.source===source))
  ));
  const codesOnly=!!codeChanges.length&&!drafts.some(hasChanges);
  const settled = !editingParams && !drafts.some(hasChanges) && !missingCode.length && p?.paramStatus==='confirmed';
  const sourceOf = (d: Product, key: string) =>
    chosenParams.current[d.id]?.[key] !== undefined
      ? evidenceOf(d, key).find((v) => v.value === d.params[key])?.source
      : d.proposedParameterSources?.[key] || d.parameterSources?.[key] || evidenceOf(d, key).find((v) => v.value === d.params[key])?.source;
  const activeTab: 'basic' | 'images' | 'params' = p?.type === '配件' && sectionTab === 'params' ? 'basic' : sectionTab;
  return (
    <Drawer size="md" title={editing?(p?.type==='配件'?'配件详情':'商品详情'):'商品资料卡'} onClose={close} busy={busy}
      footer={editing&&p ? (
        activeTab === 'images' ? (
          <div className="co-edit-footer">
            <small className="co-muted">图片变更即时保存</small>
            <Button variant="outline" disabled={busy} onClick={close}>完成</Button>
          </div>
        ) : activeTab === 'params' ? (
          <div className="co-edit-footer">
            <Button variant="outline" disabled={busy} onClick={close}>关闭</Button>
            {!settled && (
              <Button disabled={busy||(!codesOnly&&!drafts.some(hasChanges)&&!!p&&(unresolved(p)||p.paramStatus==='confirmed'||!Object.keys(p.params).length))} onClick={confirm}>
                {codesOnly||(!drafts.some(hasChanges)&&p?.paramStatus==='confirmed')?'保存编码':drafts.some(hasChanges)?'保存参数修改':'确认本款参数'}
              </Button>
            )}
          </div>
        ) : (
          <div className="co-edit-footer">
            <Button variant="outline" disabled={busy} onClick={close}>取消</Button>
            <Button disabled={busy} onClick={saveProduct}>保存基础资料</Button>
          </div>
        )
      ) : p && p.type !== '配件' && canOperate && !settled && <Actions>
        <Button disabled={busy||(!codesOnly&&!drafts.some(hasChanges)&&!!p&&(unresolved(p)||p.paramStatus==='confirmed'||!Object.keys(p.params).length))} onClick={confirm}>
          {codesOnly||(!drafts.some(hasChanges)&&p?.paramStatus==='confirmed')?'保存编码':drafts.some(hasChanges)?'保存选择':'确认本款参数'}
        </Button>
      </Actions>}>
      <Alert text={state.error || error} retry={state.error ? state.refresh : undefined} />
      {state.loading && !p && <p role="status">正在读取商品…</p>}
      {p && (
        <>
          {drafts.length > 1 && (
            <Segmented label="商品版本" value={current} onChange={setCurrent} disabled={busy}
              options={drafts.map((d, i) => ({
                value: d.id,
                label: (versionLabels?.[i] || d.optionName || saved(d)?.code || d.name) + (d.paramStatus !== 'confirmed' || !saved(d)?.code ? ' · 待处理' : ''),
              }))} />
          )}
          {editing && (
            <Segmented
              label="商品详情模块"
              value={activeTab}
              onChange={(v) => setSectionTab(v as 'basic' | 'images' | 'params')}
              disabled={busy}
              options={[
                { value: 'basic', label: '基础与尺寸' },
                { value: 'images', label: whiteOf(p) || p.visualReady ? '图片素材 ✓' : '图片素材 · 待补' },
                ...(p.type !== '配件'
                  ? [{ value: 'params', label: p.paramStatus === 'confirmed' ? '商品参数 ✓' : '商品参数 · 待核对' }]
                  : []),
              ]}
            />
          )}
          {!editing && <div className="co-profile-heading">
            <h3>{p.name}</h3>
            <div className="co-inline">
              <span className="co-muted">{[code && p.name.startsWith(code) ? '' : code || '自动货号', p.category].filter(Boolean).join(' · ')}</span>
              <Badge>{p.type}</Badge>
            </div>
          </div>}
          {!onArchive && !products && canOperate && !p.archived && (
            <Button variant="outline" onClick={()=>setAuxiliary('edit')}>改资料</Button>
          )}
          {editing && activeTab === 'basic' && <>
            <form className="co-form" ref={basic} onSubmit={e=>{e.preventDefault();saveProduct()}}>
              <ProductFields product={p} type={p.type} busy={busy}>
                <label>
                  经营品类
                  <input name="businessLine" list={businessLineListId} maxLength={40} defaultValue={p.businessLine || ''} placeholder="例如 3C安防 / 收纳家居" />
                  <datalist id={businessLineListId}>
                    {availableBusinessLines.map((line) => <option key={line} value={line} />)}
                  </datalist>
                </label>
              </ProductFields>
              {p.type!=='配件'&&<details className="co-points"><summary>详情图卖点 · {p.points.length} 条</summary>
                <label>每行填写一个卖点，仅用于生成详情图<textarea name="points" rows={4} defaultValue={p.points.join('\n')}/></label>
              </details>}
              {p.type==='配件'&&<FitPicker products={products||[]} value={fits??p.fits} onChange={setFits} disabled={busy}/>}
            </form>
            <CostRecord p={p} historyOnly={editing}/>
            {p.scanNotes?.map((note,i)=><p className="co-readiness" key={i}>{note}</p>)}
            {p.type==='配件'&&!whiteOf(p)&&<p className="co-muted">缺图不影响组合定价。合成含该配件的规格图时需提供白底图。</p>}
            {isNew && p.type!=='配件' && <p className="co-muted">下一步：切到「图片素材」补产品图，再去「商品参数」核对参数。</p>}
          </>}
          {editing && activeTab === 'images' && (
            <PhotoManager
              id={p.id}
              onChanged={(next) => {
                imageChanged.current = true;
                setDrafts((ds) =>
                  ds.map((d) => (d.id === next.id ? { ...next, code: d.code, params: updatedParams(next) } : d)),
                );
              }}
            />
          )}
          {(!editing || activeTab === 'params') && (
            <>
              {!editing && <CostRecord p={p} historyOnly={false}/>}
              {!editing && p.scanNotes?.map((note,i)=><p className="co-readiness" key={i}>{note}</p>)}
              {!editing && <p className="co-readiness">{gaps(p).join(' · ')||'资料完整'}{p.type==='配件'?' · 适用于 '+(p.fits.join('、')||'通用'):''}</p>}
              <div className={editing?'co-materials':'co-review-grid'}>
                {!editing && <section className="co-photos"><PhotoSummary p={p} onManage={()=>setAuxiliary('image')}/></section>}
                {p.type !== '配件' && <section className="co-fields">
                  <div className="co-fields">
                    <div className="co-inline">
                      <strong>商品参数</strong>
                      <Badge tone={p.paramStatus==='confirmed'?'good':'warn'}>
                        {p.paramStatus==='ai'?'AI 已识别 · '+Object.keys(p.proposedParams||{}).length+' 项待确认':!Object.keys(p.params).length?'待补充':p.autoParameters?'已自动采用 · '+Object.keys(p.params).length+' 项':p.paramStatus==='confirmed'?'已确认 · '+Object.keys(p.params).length+' 项':'待确认'}
                      </Badge>
                    </div>
                    {!Object.keys(p.params).length && <p className="co-muted">还没有参数，可以上传功能表或规格文件，或用 AI 读取参数图。</p>}
                    {canOperate && <Actions>
                      <Button variant="outline" disabled={busy} onClick={() => setAuxiliary('import')}>导入商品参数</Button>
                      {ai.planner && !!needingRead.length &&
                        <Button variant="outline" disabled={busy} onClick={recognize}>AI 识图（{needingRead.length} 个型号）</Button>}
                      {p.paramStatus !== 'confirmed' && !needingRead.length && drafts.some(d => d.recognitionCached || d.paramStatus === 'confirmed') &&
                        <span role="status">参数已读过，图片没变</span>}
                      {!editingParams && !!Object.keys(p.params).length && <Button variant="outline" disabled={busy} onClick={()=>setEditingParams(true)}>改参数</Button>}
                      {fileSources.map(source=><Button key={source} variant="outline" disabled={busy}
                        onClick={()=>setRemovingFile(source)}>移除{source}资料</Button>)}
                    </Actions>}
                    {p.reviewReason&&<p className="co-muted">{p.reviewReason}</p>}
                    {p.scanNotes?.filter(n => n.startsWith('参数文件')).map(note => <p key={note} className="co-muted">{note}</p>)}
                    {!!Object.keys(p.params).length && (
                      <>
                        {p.paramStatus!=='confirmed' && disputed(p).length > 0 && canOperate && (
                          <div className="co-param-disputes" role="group" aria-label="来源不一致的参数">
                            <strong>这 {disputed(p).length} 项来源说法不一，选一个</strong>
                            {disputed(p).map((key) => (
                              <div key={key}>
                                <span>{labels[key] || key}</span>
                                <div className="co-inline">
                                  {evidenceOf(p, key).map((option) => (
                                    <Button key={option.source + option.value} variant="outline" disabled={busy}
                                      aria-pressed={option.value === chosenParams.current[p.id]?.[key]} onClick={() => choose(key, option.value)}>
                                      {option.source} · {option.value}
                                    </Button>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        <dl className="co-param-list">
                          {Object.entries(p.params).filter(([, v]) => editingParams || v.trim()).map(([key, value]) => (
                            <div key={key}>
                              <dt>{labels[key] || key}</dt>
                              <dd>{editingParams ? <input disabled={busy} aria-label={labels[key] || key} value={value} onChange={e=>choose(key,e.target.value)}/> : value}
                                <small>{sourceOf(p, key) || '历史记录'}</small></dd>
                            </div>
                          ))}
                        </dl>
                      </>
                    )}
                    {Object.entries(p.logisticsReference || {}).length > 0 && <details><summary>物流参考</summary>
                    {Object.entries(p.logisticsReference || {}).map(([key,value]) => <p key={key}>{key} · {value}</p>)}</details>}
                    {!editing && canOperate && missingCode.length > 0 && (
                      <div className="co-family-codes">
                        {missingCode.map((d) => (
                          <label key={d.id}>
                            {drafts.length > 1 ? (d.optionName || d.name) + ' · ' : ''}补商品编码
                            <input
                              data-testid={'product-code-' + d.id}
                              disabled={busy}
                              value={d.code}
                              placeholder="填商品编码"
                              onChange={(e) => setDrafts((ds) => ds.map((v) => (v.id === d.id ? { ...v, code: e.target.value } : v)))}
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                </section>}
              </div>
              {p.type !== '配件' && canOperate && !ai.planner && !Object.keys(p.params).length && <AiNotice capability="planner" />}
            </>
          )}
        </>
      )}
      {p && auxiliary==='edit' && <ProductEdit id={p.id} onClose={()=>setAuxiliary(null)} onConfirmed={onConfirmed}/>}
      {p && auxiliary === 'import' && <ImportSheet products={drafts} onClose={() => setAuxiliary(null)} onDone={reloadAfterFile} targetId={p.id} />}
      {p && auxiliary === 'image' && <PhotoDrawer id={p.id} name={p.name} onClose={() => setAuxiliary(null)} onChanged={next => {
        imageChanged.current = true;
        setDrafts(ds => ds.map(d => d.id === next.id
          ? { ...next, code: d.code, params: updatedParams(next) }
          : d));
      }} />}
      {p && removingFile && <Modal title={'移除「'+p.name+'」的'+removingFile+'资料'} busy={busy} onClose={()=>setRemovingFile(undefined)}>
        <p>此商品会移除来自该文件的参数和核对记录。人工填写及其他来源的参数、已上架商品会保留。草稿如缺少必填参数，需要重新补齐。</p>
        <Alert text={error}/>
        <Actions><Button variant="outline" disabled={busy} onClick={()=>setRemovingFile(undefined)}>取消</Button>
          <Button disabled={busy} onClick={()=>run(async()=>{
            await commerce(path(p.id),'PATCH',{action:'clear-parameter-file',source:removingFile,version:p.version});
            await reloadAfterFile();
          })}>确认移除</Button></Actions>
      </Modal>}
    </Drawer>
  );
}

type PhotoUse = '产品图' | '详情图' | 'SKU 规格图' | '主图候选';
const photoUses: { value: PhotoUse; label: string; hint: string }[] = [
  { value: '产品图', label: '产品图', hint: '白底图可以直接用，带背景的单品图会自动抠白底。' },
  { value: '详情图', label: '详情图', hint: '参数表、卖点长图。读参数会用到；新建上架链接会带上，已建好的链接不会被替换，可以在链接的详情图步骤里选择加进来。' },
];
const storagePhotoUses: { value: PhotoUse; label: string; hint: string }[] = [
  { value: 'SKU 规格图', label: 'SKU 规格图', hint: '直接用作本款规格的缩略图（无需抠白底），适合补齐命名歧义留空的规格图。' },
  { value: '主图候选', label: '成品主图', hint: '直接加入本款上架封面候选（无需抠白底）。' },
  { value: '详情图', label: '详情图', hint: '成品详情长图或尺寸细节图，新建上架链接会自动带上。' },
];
const useLabel = (group: string, storage = false) =>
  group === '主图候选' ? (storage ? '成品主图' : '产品原图') : group;

/** 补图核心面板：可供统一详情抽屉内嵌，也可被独立补图抽屉复用。 */
function PhotoManager({ id, onChanged, onBusy }: {
  id: string; onChanged: (next: Product) => void; onBusy?: (busy: boolean) => void;
}) {
  const { ai } = useCommerceRole();
  const detail = useLoad(useCallback(() => commerce<Product>(path(id)), [id]));
  const { busy, error, run } = useAction(detail.refresh);
  useEffect(() => { onBusy?.(busy); }, [busy, onBusy]);
  const [cutting, setCutting] = useState(false);
  const [whiteNote, setWhiteNote] = useState('');
  const [uploadNote, setUploadNote] = useState('');
  const [pick, setPick] = useState<string>();
  const [use, setUse] = useState<PhotoUse>();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [pickerKey, setPickerKey] = useState(0);
  const [removing, setRemoving] = useState<ProductPhoto>();
  useEffect(() => {
    if (!file) return setPreview('');
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const data = detail.data;
  const isStorage = data?.businessLine === '收纳家居';
  const activePhotoUses = isStorage ? storagePhotoUses : photoUses;
  const apply = (next: Product) => {
    detail.setData(next);
    onChanged(next);
  };
  const white = data ? whiteOf(data) : undefined;
  const skuAssets = data?.assets.filter((a) => a.group === 'SKU 规格图' && !a.previewFailed) ?? [];
  const coverAssets = data?.assets.filter((a) => a.group === '主图候选' && !a.previewFailed) ?? [];
  const detailAssets = data?.assets.filter((a) => a.group === '详情图' && !a.previewFailed) ?? [];
  const candidates = data?.photoCandidates ?? [];
  // The original the current white was cut from; before any cut, the one the system would use.
  const from = white ? white.cutoutSource?.hash : data?.photoSource?.hash;
  const fromPhoto = candidates.find((a) => a.hash === from);
  const chosen = pick ?? from;
  const currentUse: PhotoUse = use && activePhotoUses.some((u) => u.value === use)
    ? use
    : (isStorage ? 'SKU 规格图' : '产品图');
  const uploads = data?.assets.filter((a) => a.source === 'catalog-generated' && a.group !== '白底图') ?? [];
  const cut = (hash?: string) => run(async () => {
    if (!data) return;
    setCutting(true);
    setWhiteNote('');
    try {
      let version = data.version;
      if (hash && hash !== data.photoSource?.hash) {
        const moved = await commerce<Product>(path(id), 'PATCH', { fields: { photoSourceHash: hash }, version });
        apply(moved);
        version = moved.version;
      }
      apply(await commerce<Product>(path(id) + '/white', 'POST', { regenerate: true, version }));
      setPick(undefined);
      setWhiteNote('白底图已更新，旧的那张放进了「以前的白底图」。');
    } finally {
      setCutting(false);
    }
  });
  const restore = (hash: string) => run(async () => {
    if (!data) return;
    apply(await commerce<Product>(path(id) + '/white-restore', 'POST', { hash, version: data.version }));
    setWhiteNote('已换回这张白底图。');
  });
  const upload = () => run(async () => {
    if (!data || !file) return;
    setUploadNote(currentUse === '产品图' ? '正在检查图片，带背景的图会接着抠白底…' : '正在保存图片…');
    const next = await commerce<Product>(path(id) + '/images', 'POST', {
      version: data.version, group: currentUse, data: await fileData(file, 6), name:file.name,
    }).catch(error => { setUploadNote(''); throw error; });
    apply(next);
    setFile(null);
    setPickerKey((k) => k + 1);
    setUploadNote(next.uploadNote ?? (currentUse === '详情图' ? '已添加详情图。' : '已保存图片。'));
  });
  const whiteText = white
    ? white.whiteMethod === 'upload' ? '这张是人工上传的白底图。'
      : white.whiteMethod === 'cutout' ? (fromPhoto ? '这张是从下面这张原图抠出来的：' : '这张是抠图抠出来的白底图。') : '这张是群晖目录里自带的白底图。'
    : data?.photoSource ? '还没抠白底。系统挑了这张原图来抠，不对的话可以在下面换。'
    : '还没有产品原图。在下面上传一张产品单品图，或回商品库导入商品文件夹。';
  const whiteSection = data && (
    <section className="co-photo-block" aria-label="商品白底图">
      <div className="co-photo-head"><h3>白底图</h3><small>上架出主图用这张</small></div>
      <div className="co-white-stage">
        <figure className="co-white-big" aria-busy={cutting}>
          {white ? <img src={assetUrl(white.hash) || white.thumbnail} alt="当前白底图" />
            : data.photoSource ? <img src={assetUrl(data.photoSource.hash) || data.photoSource.thumbnail} alt="原图" />
            : <div className="co-photo-empty">没有图</div>}
          {cutting && <figcaption>正在抠白底…</figcaption>}
        </figure>
        <div className="co-white-side">
          <p>{whiteText}</p>
          {white?.whiteMethod === 'cutout' && fromPhoto &&
            <img className="co-white-from" src={fromPhoto.thumbnail || assetUrl(fromPhoto.hash)} alt="抠图用的原图" />}
          {data.photoSource && (ai.cutout
            ? <Button variant={white ? 'outline' : 'default'} disabled={busy} onClick={() => void cut(from)}>
                {white ? '重新抠白底' : '一键抠白底'}</Button>
            : <span className="co-muted">还没配置抠图能力</span>)}
          <p className="co-photo-status" role="status">{cutting ? '通常要十几秒，请稍等。' : whiteNote}</p>
        </div>
      </div>
      {ai.cutout && candidates.length > 1 && (
        <details className="co-photo-fold">
          <summary>{white ? '原图挑错了？' : '想换一张原图？'}从 {candidates.length} 张原图里换一张</summary>
          <div className="co-source-grid" role="group" aria-label="可选的原图">
            {candidates.map((a, i) => (
              <button type="button" key={a.hash} title={a.path.split('/').pop()}
                aria-label={'第 ' + (i + 1) + ' 张原图' + (a.hash === from ? '（当前）' : '')}
                aria-pressed={chosen === a.hash} disabled={busy} onClick={() => setPick(a.hash)}>
                <img src={a.thumbnail || assetUrl(a.hash)} alt="" />
                {a.hash === from && <span>当前</span>}
              </button>
            ))}
          </div>
          <div className="co-inline">
            <Button disabled={busy || !chosen || chosen === from} onClick={() => void cut(chosen)}>
              {white ? '用这张原图重新抠' : '用这张原图抠白底'}</Button>
            {chosen === from && <small className="co-muted">先点一张别的原图</small>}
          </div>
        </details>
      )}
      {!!data.whiteHistory?.length && (
        <details className="co-photo-fold">
          <summary>以前的白底图（{data.whiteHistory.length}）</summary>
          <div className="co-photo-grid">
            {data.whiteHistory.map((a, i) => (
              <figure key={a.hash}>
                <img src={a.thumbnail || assetUrl(a.hash)} alt={'以前的白底图 ' + (i + 1)} />
                <Button variant="outline" disabled={busy} onClick={() => void restore(a.hash)}>换回这张</Button>
              </figure>
            ))}
          </div>
        </details>
      )}
    </section>
  );
  return (
    <div className="co-fields">
      <Alert text={detail.error || error} retry={detail.error ? detail.refresh : undefined} />
      {!data && !detail.error && <p role="status">正在读取图片…</p>}
      {data && <>
        {isStorage ? (
          <section className="co-photo-block" aria-label="当前已配成品素材">
            <div className="co-photo-head">
              <h3>当前已配素材（成品图）</h3>
              <small>收纳家居直接使用套图成品主图与 SKU 规格图，无需抠白底</small>
            </div>
            <div className="co-white-stage">
              <figure className="co-white-big">
                {skuAssets[0] ? (
                  <img src={skuAssets[0].thumbnail || assetUrl(skuAssets[0].hash)} alt="当前 SKU 规格图" />
                ) : coverAssets[0] ? (
                  <img src={coverAssets[0].thumbnail || assetUrl(coverAssets[0].hash)} alt="系列成品主图" />
                ) : (
                  <div className="co-photo-empty">暂无图片</div>
                )}
              </figure>
              <div className="co-white-side">
                {skuAssets[0] ? (
                  <p>
                    <Badge tone="good">已配 SKU 规格图</Badge>{' '}
                    <span className="co-muted">{skuAssets[0].path.split('/').pop()}</span>
                  </p>
                ) : (
                  <p>
                    <Badge tone="warn">未配单品规格图</Badge>{' '}
                    {coverAssets.length > 0
                      ? '目前仅有系列封面图，建议在下方上传本款对应的「SKU 规格图」。'
                      : '暂无成品图，请在下方上传或在商品库导入套图文件夹。'}
                  </p>
                )}
                <p className="co-muted">
                  成品主图候选 {coverAssets.length} 张 · SKU 规格图 {skuAssets.length} 张 · 详情图 {detailAssets.length} 张
                </p>
              </div>
            </div>
            {coverAssets.length > 0 && (
              <details className="co-photo-fold" open={!skuAssets.length}>
                <summary>查看已配成品主图候选（{coverAssets.length} 张）</summary>
                <div className="co-photo-grid">
                  {coverAssets.slice(0, 12).map((a) => (
                    <figure key={'cover/' + a.hash}>
                      <img src={a.thumbnail || assetUrl(a.hash)} alt={a.path.split('/').pop() || '主图候选'} />
                      <figcaption title={a.path}>{a.path.split('/').pop()}</figcaption>
                    </figure>
                  ))}
                </div>
              </details>
            )}
            {detailAssets.length > 0 && (
              <details className="co-photo-fold">
                <summary>查看已配详情图（{detailAssets.length} 张）</summary>
                <div className="co-photo-grid">
                  {detailAssets.slice(0, 12).map((a) => (
                    <figure key={'detail/' + a.hash}>
                      <img src={a.thumbnail || assetUrl(a.hash)} alt={a.path.split('/').pop() || '详情图'} />
                      <figcaption title={a.path}>{a.path.split('/').pop()}</figcaption>
                    </figure>
                  ))}
                </div>
              </details>
            )}
          </section>
        ) : whiteSection}
        <section className="co-photo-block" aria-label="上传图片">
          <div className="co-photo-head"><h3>上传图片</h3><small>JPG、PNG 或 WebP，最多 6 MB</small></div>
          <Segmented label="图片用途" value={currentUse} disabled={busy}
            onChange={(v) => { setUse(v); setUploadNote(''); }}
            options={activePhotoUses.map((u) => ({ value: u.value, label: u.label }))} />
          <p className="co-muted">{activePhotoUses.find((u) => u.value === currentUse)?.hint}</p>
          <div className="co-upload-row">
            {preview && <img className="co-upload-preview" src={preview} alt="待上传的图片" />}
            <FilePicker key={pickerKey} label="选择图片" aria-label="选择图片" accept="image/jpeg,image/png,image/webp"
              disabled={busy} onFiles={(files) => { setFile(files[0] || null); setUploadNote(''); }} />
            <Button disabled={!file || busy} onClick={() => void upload()}>
              {'添加' + (activePhotoUses.find((u) => u.value === currentUse)?.label || currentUse)}</Button>
          </div>
          {uploadNote && <p className="co-photo-status" role="status">{uploadNote}</p>}
        </section>
        {!isStorage && (coverAssets.length > 0 || skuAssets.length > 0 || detailAssets.length > 0) && (
          <details className="co-photo-fold">
            <summary>目录已扫描素材（主图 {coverAssets.length} · 规格图 {skuAssets.length} · 详情图 {detailAssets.length}）</summary>
            <div className="co-photo-grid">
              {[...skuAssets, ...coverAssets, ...detailAssets].slice(0, 12).map((a) => (
                <figure key={a.group + '/' + a.hash}>
                  <img src={a.thumbnail || assetUrl(a.hash)} alt={a.group} />
                  <figcaption title={a.path}>{a.group}</figcaption>
                </figure>
              ))}
            </div>
          </details>
        )}
        {isStorage && (
          <details className="co-photo-fold">
            <summary>高级：白底图与 AI 抠图（收纳默认无需抠白底）</summary>
            {whiteSection}
          </details>
        )}
        {!!uploads.length && (
          <section className="co-photo-block" aria-label="补传过的图片">
            <div className="co-photo-head"><h3>补传过的图片</h3><small>只能移除在这里补传的图，目录扫描进来的图不受影响</small></div>
            <div className="co-photo-grid">
              {uploads.map((a) => (
                <figure key={a.group + '/' + a.hash}>
                  <img src={a.thumbnail || assetUrl(a.hash)} alt={useLabel(a.group, isStorage)} />
                  <figcaption>{useLabel(a.group, isStorage)}</figcaption>
                  <Button variant="outline" disabled={busy} onClick={() => setRemoving(a)}>移除</Button>
                </figure>
              ))}
            </div>
          </section>
        )}
        {removing && <Modal title={'移除这张' + useLabel(removing.group, isStorage)} onClose={() => setRemoving(undefined)} busy={busy}>
          <p>这张图会从商品库里移除。已经选进链接的图片不受影响。</p>
          <Alert text={error} />
          <Actions><Button variant="outline" disabled={busy} onClick={() => setRemoving(undefined)}>取消</Button>
            <Button disabled={busy} onClick={() => void run(async () => {
              apply(await commerce<Product>(path(id) + '/images', 'POST', { action: 'remove', group: removing.group, hash: removing.hash, version: data.version }));
              setRemoving(undefined);
            })}>确认移除</Button></Actions>
        </Modal>}
      </>}
    </div>
  );
}
function PhotoDrawer({ id, name, onClose, onChanged }: {
  id: string; name?: string; onClose: () => void; onChanged: (next: Product) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Drawer size="sm" title={'补图' + (name ? ' · ' + name : '')} onClose={onClose} busy={busy}>
      <PhotoManager id={id} onChanged={onChanged} onBusy={setBusy} />
    </Drawer>
  );
}
type ProductActionProps = { id: string; onClose: () => void; onConfirmed: () => void };
export function ProductImages({ id, name, onClose, onConfirmed }: ProductActionProps & { name?: string }) {
  const { canOperate } = useCommerceRole();
  const changed = useRef(false);
  if (!canOperate)
    return (
      <Modal title="商品图片" onClose={onClose}>
        <p>当前账号只能查看商品。</p>
      </Modal>
    );
  return <PhotoDrawer id={id} name={name} onChanged={() => { changed.current = true; }}
    onClose={() => (changed.current ? onConfirmed() : onClose())} />;
}
export function ProductEdit({ id, onClose, onConfirmed }: ProductActionProps) {
  const { canOperate } = useCommerceRole();
  const state = useLoad(useCallback(() => commerce<Product>(path(id)), [id])),
    action = useAction();
  const accessory=state.data?.type==='配件';
  const hosts=useLoad(useCallback(()=>accessory?commerce<Product[]>('/products'):Promise.resolve([] as Product[]),[accessory]));
  const [selectedFits,setSelectedFits]=useState<string[]>();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [baseline, setBaseline] = useState<Record<string, string>>({});
  useEffect(() => {
    const p = state.data;
    if (!p) return;
    const original = {
      name: p.name,
      optionName: p.optionName,
      merchantCode: p.code,
      category:p.category,

      cost: p.cost?.toString() || '',
      packFee: p.packFee?.toString() || '',
      weight: p.weight?.toString() || '',
      dimensions: p.dimensions || '',
      normal: p.storePrices.normal?.toString() || '',
      no_comm: p.storePrices.no_comm?.toString() || '',
    };
    setFields(original);
    setBaseline(original);
  }, [state.data]);
  const formId = useId();
  return (
    <Drawer size="sm" title="修改商品资料" busy={action.busy} onClose={onClose}
      footer={canOperate && state.data && <Actions>
        <Button disabled={action.busy} type="submit" form={formId}>确认修改</Button>
      </Actions>}>
      {!state.data && !state.error && <p role="status">正在读取商品…</p>}
      <Alert text={state.error || action.error} retry={state.error ? state.refresh : undefined} />
      {state.data && (
        <form id={formId}
          className="co-form"
          onSubmit={(e) => {
            e.preventDefault();
            void action.run(async () => {
              const out: Record<string, unknown> = {},
                prices: Record<string, number> = {};
              for (const [k, v] of Object.entries(fields)) {
                if (v === baseline[k]) continue;
                if (['cost', 'weight', 'packFee', 'normal', 'no_comm'].includes(k)) {
                  if (v === '') throw Error('请填写修改后的金额或重量');
                  if (k === 'normal' || k === 'no_comm') prices[k] = Number(v);
                  else out[k] = Number(v);
                }
                else out[k] = v;
              }
              if (Object.keys(prices).length) out.storePrices = prices;
              if (accessory&&selectedFits) out.fits=selectedFits;
              await commerce(path(id), 'PATCH', { version: state.data!.version, fields: out });
              onConfirmed();
            });
          }}
        >
          <CostRecord p={state.data}/>
          {accessory&&<FitPicker products={hosts.data||[]} value={selectedFits??state.data.fits}
            onChange={setSelectedFits} disabled={action.busy||!canOperate}/>}
          <div className="co-two-col">
            {Object.entries({
              name: '商品名',
              optionName: '规格名',
              merchantCode: '编码',
              category:'品类',

              cost: '成本 ¥',
              packFee: '打包费 ¥',
              weight: '重量 kg',
              dimensions: '尺寸 cm',
              normal: '普通店折扣价 ₱',
              no_comm: '免佣店折扣价 ₱',
            }).map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  type={['cost', 'weight', 'packFee', 'normal', 'no_comm'].includes(k) ? 'number' : 'text'}
                  min={k === 'weight' ? 0.001 : ['normal', 'no_comm'].includes(k) ? 0.01 : 0}
                  step="any"
                  disabled={!canOperate || action.busy}
                  value={fields[k] || ''}
                  onChange={(e) => setFields({ ...fields, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>

        </form>
      )}
    </Drawer>
  );
}
function Scan({ onClose, onPartialImport, onDone }: {
  onClose: () => void;
  onPartialImport: () => void;
  onDone: () => void;
}) {
  const { shopId } = useCommerceRole();
  const [browserBusy, setBrowserBusy] = useState(false);
  const root = useLoad(useCallback(() => commerce<{ sources: string[] }>(''), []));
  const [source, setSource] = useState(''),
    [selected, setSelected] = useState<string[]>([]),
    [note, setNote] = useState('');
  const effective = source || root.data?.sources[0] || '';
  const folders = useLoad(
    useCallback(
      () =>
        effective
          ? commerce<string[]>('/products/folders?source=' + encodeURIComponent(effective))
          : Promise.resolve([]),
      [effective],
    ),
  );
  const { busy: serverBusy, error, run } = useAction();
  const busy = serverBusy || browserBusy;
  return (
    <Drawer size="md" title="导入商品文件夹" onClose={onClose} busy={busy} footer={<Actions>
        {effective && (
          <Button
            disabled={busy || !selected.length}
            onClick={() =>
              run(async () => {
                const failures: string[] = [];
                for (const [index, folder] of selected.entries()) {
                  setNote('正在扫描 ' + (index + 1) + ' / ' + selected.length + ' · ' + folder);
                  try {
                    await commerce('/products/scan', 'POST', { source: effective, folder });
                    setSelected((s) => s.filter((f) => f !== folder));
                  } catch (e) {
                    failures.push(folder + ' · ' + (e instanceof Error ? e.message : '扫描失败'));
                  }
                }
                if (failures.length) {
                  if (selected.length > failures.length) onPartialImport();
                  setNote(
                    '完成 ' +
                      (selected.length - failures.length) +
                      ' 个，失败 ' +
                      failures.length +
                      ' 个：' +
                      failures.join('；'),
                  );
                } else onDone();
              })
            }
          >
            扫描选中目录
          </Button>
        )}
      </Actions>}>
      <BrowserFolderPanel shop={shopId} disabled={busy} onBusy={setBrowserBusy} onPartialImport={onPartialImport} onDone={onDone} />
      {root.loading ? (
        <p role="status">正在读取目录…</p>
      ) : effective ? (
        <>
          <label>
            服务器已连接的商品目录
            <select
              disabled={busy}
              value={effective}
              onChange={(e) => {
                setSource(e.target.value);
                setSelected([]);
              }}
            >
              {root.data?.sources.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          {folders.loading ? (
            <p role="status">正在读取文件夹…</p>
          ) : (
            <div className="co-picklist">
              {!!folders.data?.length && (
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={selected.length === folders.data.length}
                    onChange={(e) => setSelected(e.target.checked ? [...folders.data!] : [])}
                  />
                  全部文件夹
                </label>
              )}
              {(folders.data || []).map((folder) => (
                <label key={folder}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={selected.includes(folder)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked ? [...selected, folder] : selected.filter((f) => f !== folder),
                      )
                    }
                  />
                  {folder}
                </label>
              ))}
              {!folders.data?.length && !folders.error && <p>没有可扫描的文件夹</p>}
            </div>
          )}
        </>
      ) : null}
      <Alert
        text={root.error || folders.error || error}
        retry={root.error ? root.refresh : folders.error ? folders.refresh : undefined}
      />
      {note && <p role="status">{note}</p>}

    </Drawer>
  );
}
type PriceResult = {
  count: number; pending: ImportRow[]; outside: ImportRow[]; previewToken?: string;
  /** Present for a multi-product 功能表: which catalog products it fills and which of its codes the catalog lacks. */
  codesOnly?:boolean;
  matched?: { code: string; name: string }[]; unmatched?: string[];
};
type ImportRow = { reference: string; family: string; variant: string; normal: number; cost: number };
function ImportSheet({
  kind="parameters", targetId="", products,
  onClose,
  onDone,
}: {
  kind?:"parameters"|"prices"; targetId?:string;
  products: Product[];
  onClose: () => void;
  onDone: () => void;
}) {
  const availability = useLoad(useCallback(() => commerce<{ priceFileConfigured: boolean }>(''), []));
  const [file, setFile] = useState<File | null>(null),
    [target, setTarget] = useState(targetId);
  const [preview, setPreview] = useState<PriceResult | null>(null);
  const { busy, error, run } = useAction(() => setPreview(null));
  const canReadConfiguredFile = kind === 'prices' && availability.data?.priceFileConfigured;
  const submit = (confirm: boolean) =>
    run(async () => {
      if (!file && !canReadConfiguredFile) throw Error('请选择要导入的文件');
      const data = await commerce<PriceResult>('/products/import', 'POST', {
        kind,
        target: target || undefined,
        ...(file ? { name: file.name, data: await fileData(file, 11) } : {}),
        preview: !confirm,
        previewToken: confirm ? preview?.previewToken : undefined,
      });
      if (confirm) await onDone();
      else {
        setPreview(data);
      }
    });
  return (
    <Drawer size="md" title={kind==='prices'?'导入价格表':'导入商品参数'} onClose={onClose} busy={busy} footer={<Actions>
        <Button
          disabled={
            busy ||
            (!file && !canReadConfiguredFile) ||
            (!!preview && !preview.count && !preview.pending.length && !preview.outside.length)
          }
          onClick={() => submit(!!preview)}
        >
          {preview ? '确认导入' : '预览导入'}
        </Button>
      </Actions>}>
      <label>
        文件
        <FilePicker label="选择文件" aria-label="选择文件" disabled={busy}
          accept={kind === 'parameters' ? ".xlsx,.xls,.csv,.txt,.docx,.pdf" : ".xlsx,.xls,.csv"}
          onFiles={(files) => {
            setFile(files[0] || null);
            setPreview(null);
          }} />
      </label>
      {canReadConfiguredFile && !file && <small>未选文件时，读取已连接的价格表。</small>}
      {kind === 'parameters' && <small>功能表按编码匹配。{!target&&'补编码可上传两列表格，表头依次为「商品名称」「商品编码」，名称需与商品库一致。'}</small>}
      {kind === 'parameters' && (
        <label>
          对应商品
          <select
            disabled={busy}
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setPreview(null);
            }}
          >
            <option value="">按文件编码匹配</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.code}
              </option>
            ))}
          </select>
        </label>
      )}
      {preview?.matched && (
        <div className="co-box">
          <h3>匹配结果</h3>
          <p>表里有 {preview.matched.length} 款对上了商品库：{preview.matched.map((m) => preview.codesOnly?m.name+' → '+m.code:m.name).join('、')}</p>
          {!!preview.unmatched?.length && (
            <details>
              <summary>另有 {preview.unmatched.length} 款未匹配或已有资料，已跳过</summary>
              <small>{preview.unmatched.join('、')}</small>
            </details>
          )}
          <small>{preview.codesOnly?'只补空编码，已有编码保持不变。':'导入的参数会标记为「功能表」，有冲突的请在商品资料中核对。'}</small>
        </div>
      )}
      {preview && !preview.matched && (
        <div className="co-box">
          <h3>匹配结果</h3>
          <p>
            已匹配 {preview.count} 行，待匹配 {preview.pending.length} 行{preview.outside.length > 0 && `，目录外的货 ${preview.outside.length} 行`}
          </p>
          {preview.pending.length > 0 && <small>确认导入后，在「价格表待确认」处理剩余行。</small>}
        </div>
      )}
      <Alert text={error} />

    </Drawer>
  );
}

const range = (values: number[]) => {
  if (!values.length) return '—';
  const low = Math.min(...values), high = Math.max(...values);
  return low === high ? yuan(low) : yuan(low) + ' – ' + yuan(high);
};
/** Versions of one product (same scanned folder) share a row; the profile card already tabs between them. */
function families(list: Product[]) {
  const groups = new Map<string, Product[]>();
  for (const p of list) {
    const key = p.family ? p.type + '\n' + p.family : '\n' + p.id;
    groups.set(key, [...(groups.get(key) || []), p]);
  }
  return [...groups.values()];
}
/** The words every version shares name the product; what is left over names each version. */
function familyNames(items: Product[]) {
  if (items.length > 1 && new Set(items.map(p => p.name.trim())).size === 1)
    return { title: items[0].name, labels: items.map(p => p.optionName || p.code) };
  const words = items.map((p) => p.name.trim().split(/\s+/));
  const shared = (pick: (w: string[], i: number) => string) => {
    let n = 0;
    while (words.every((w) => n < w.length - 1 && pick(w, n) === pick(words[0], n))) n++;
    return n;
  };
  const head = shared((w, i) => w[i]), tail = head ? 0 : shared((w, i) => w[w.length - 1 - i]);
  // Items filed together without a shared product name are not versions of one product.
  if (!head && !tail) return null;
  const title = head ? words[0].slice(0, head).join(' ') : words[0].slice(-tail).join(' ');
  const labels = items.map((p, i) => (head ? words[i].slice(head) : words[i].slice(0, -tail)).join(' ') || p.optionName || p.code);
  return { title, labels };
}
export function ProductsView() {
  const { canOperate, ai, shopId, shopName, shopBusinessLines, availableBusinessLines } = useCommerceRole();
  const SHOP_SCOPE = '__shop__';
  const defaultBusinessLine = shopBusinessLines.length === 1
    ? shopBusinessLines[0]
    : shopBusinessLines.length > 1
      ? SHOP_SCOPE
      : '';
  const [shopFilter, setShopFilter] = useState<'' | 'not_listed' | 'on_sale'>('');
  const sync=useLoad(useCallback(()=>commerce<SyncInfo>('/products/sync'),[]));
  const [processing,setProcessing]=useState<Record<string,string>>({});
  const [progressTarget,setProgressTarget]=useState<HTMLDivElement|null>(null);
  const [category,setCategory]=useState('');
  const [businessLine,setBusinessLine]=useState(defaultBusinessLine);
  useEffect(() => {
    setBusinessLine(defaultBusinessLine);
    setCategory('');
    setSelected([]);
  }, [defaultBusinessLine]);
  const [pairing,setPairing]=useState<Product>();
  const [filling,setFilling]=useState(false);
  const [variants,setVariants]=useState<Product[]>([]);
  const [sameFamily,setSameFamily]=useState<Product>();
  const [organizeMode,setOrganizeMode]=useState<'category'|'group'>('category');
  const [arranging,setArranging]=useState<Product[]>([]);
  const [archived,setArchived] = useState(false);
  const [archiveTarget,setArchiveTarget] = useState<Product>();
  const [newProduct,setNewProduct] = useState('');
  const archiveId = archiveTarget && !archiveTarget.archived ? archiveTarget.id : undefined;
  const archiveInfo = useLoad(useCallback(() => archiveId ? commerce<Product>(path(archiveId)) : Promise.resolve(null), [archiveId]));
  const products = useLoad(useCallback(() => commerce<Product[]>('/products?archived=all'), []));
  useEffect(() => {
    const onSynced = () => products.refresh();
    window.addEventListener('commerce-shop-synced', onSynced);
    return () => window.removeEventListener('commerce-shop-synced', onSynced);
  }, [products.refresh]);
  const pending = useLoad(
    useCallback(async () => {
      const sheets = await commerce<{ pending: unknown[] }[]>('/products/price-pending');
      return sheets.reduce((n, s) => n + s.pending.length, 0);
    }, []),
  );
  const [selected, setSelected] = useState<string[]>([]),
    [expanded, setExpanded] = useState<string[]>([]);
  const [type, setType] = useState('主商品'),
    [status, setStatus] = useState(''),
    [search, setSearch] = useState(''),
    [review, setReview] = useState(''),
    [reviewTab, setReviewTab] = useState<'basic' | 'images' | 'params'>('basic'),
    [modal, setModal] = useState(''),
    [returnTo, setReturnTo] = useState('');
  const openProduct = (id: string, tab: 'basic' | 'images' | 'params' = 'basic') => {
    setReviewTab(tab);
    setReview(id);
  };
  const { error, busy, run } = useAction();
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const img = q.get('image') || '';
    const ed = q.get('edit') || '';
    const prod = q.get('product') || q.get('review') || '';
    if (img) openProduct(img, 'images');
    else if (ed) openProduct(ed, 'basic');
    else if (prod) openProduct(prod, 'params');
    const back = q.get('returnTo') || '';
    if (back.startsWith('/cockpit/') && !back.includes('\\')) setReturnTo(back);
  }, []);
  const closeReview = () => {
    setReview('');
    setReviewTab('basic');
    setNewProduct('');
    if (returnTo) {
      location.assign(returnTo);
      return;
    }
    const u = new URL(location.href);
    u.searchParams.delete('product');
    u.searchParams.delete('review');
    u.searchParams.delete('edit');
    u.searchParams.delete('image');
    window.history.replaceState(null, '', u.pathname + u.search);
  };
  const parts=type==='配件';
  const switchType=(value:string)=>{setType(value);setSort('');setStatus('');setSearch('');setCategory('');setSelected([]);setExpanded([])};
  const matchesBusinessLine=(p:Product)=>!businessLine ? true : businessLine === SHOP_SCOPE ? shopBusinessLines.includes(p.businessLine || '') : p.businessLine === businessLine;
  const archivedCount = (products.data || []).filter(p => p.archived && p.type === type && matchesBusinessLine(p)).length;
  const all = (products.data || []).filter(p=>!!p.archived===archived);
  const lineScoped = all.filter(matchesBusinessLine);
  const related=useMemo(()=>{
    const live=(products.data||[]).filter(p=>!p.archived);
    const parts=live.filter(p=>p.type==='配件');
    const pairs=new Map<string,Product[]>(live.map(p=>[p.id,[]]));
    for(const host of live.filter(p=>p.type==='主商品')){
      for(const part of parts)if(matchesAccessory(host,part)){
        pairs.get(host.id)!.push(part);
        pairs.get(part.id)!.push(host);
      }
    }
    return pairs;
  },[products.data]);
  const lineOptions=[...new Set([...availableBusinessLines,...shopBusinessLines,...all.flatMap(p=>p.businessLine?[p.businessLine]:[])])];
  const categories=[...new Set(lineScoped.filter(p=>p.type===type).map(p=>p.category).filter(Boolean))];
  const filtered=lineScoped.filter(p=>(!category||p.category===category)&&(!type||p.type===type)&&(!shopFilter||p.shopMatch?.status===shopFilter)&&[p.name,p.code,p.optionName,p.category,...(p.shopMatch?.matchedSkus||[])].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const viewingShopScope = shopBusinessLines.length > 0 && businessLine === defaultBusinessLine;

  const stateOf=(p:Product)=>catalogState(p,!!processing[p.id]);
  const cards=['',parts?'可搭配':'可上架','自动整理中','需要核对','缺少资料'];
  const matches=(p:Product,k:string)=>!k || (cards.includes(k)||k==='资料完整'
    ? stateOf(p)===k || (k==='资料完整'&&['可搭配','可上架'].includes(stateOf(p))) : includesState(p,k));
  const [sort,setSort]=useState('');
  const hasActiveFilter = !!(search || category || businessLine !== defaultBusinessLine || status || sort || shopFilter);
  const list=filtered.filter(p=>matches(p,status));
  if(sort)list.sort((a,b)=>{const k=sort.startsWith('cost')?'cost':'weight';
    return a[k]==null?b[k]==null?0:1:b[k]==null?-1:(a[k]!-b[k]!)*(sort.endsWith('Asc')?1:-1)});
  const sortBy=(field:string)=>setSort(sort===field+'Asc'?field+'Desc':sort===field+'Desc'?'':field+'Asc');
  const basics=['待补成本','缺重量','缺打包费'];
  const incomplete=list.filter(p=>!processing[p.id]&&gaps(p).some(g=>basics.includes(g)));
  const selection=new Set(selected);
  const chosen=selected.flatMap(id=>all.find(p=>p.type===type&&p.id===id)??[]);
  const visibleCount=list.filter(p=>selection.has(p.id)).length;
  const request=useRef(new Map<string,string>());
  const [creating,setCreating]=useState('');
  const saveDraft=async(items:Product[])=>{
    const mains=items.map(p=>p.id);
    const key=JSON.stringify([shopId,mains]);
    const requestId=request.current.get(key)||crypto.randomUUID();
    request.current.set(key,requestId);
    const link=await commerce<{id:string;status?:string}>('/links','POST',{mains,requestId,targetShopId:shopId,autoAssemble:true});
    return link;
  };
  const draft=(items:Product[],separate=false)=>run(async()=>{
    const shopParam = shopId ? '&shop=' + encodeURIComponent(shopId) : '';
    if(!separate){
      const link=await saveDraft(items);
      const step = link.status === 'ready' ? 4 : 1;
      location.assign('/cockpit/publish/'+encodeURIComponent(link.id)+'?step='+step+shopParam);
      return;
    }
    const done:string[]=[];
    try{
      for(const item of items){
        setCreating('正在建草稿 '+(done.length+1)+' / '+items.length+' · '+item.name);
        done.push((await saveDraft([item])).id);
      }
      const batch=crypto.randomUUID();
      try{sessionStorage.setItem('drafts/'+batch,JSON.stringify(done));}catch{location.assign('/cockpit/publish'+(shopId?'?shop='+encodeURIComponent(shopId):''));return;}
      location.assign('/cockpit/publish?batch='+batch+shopParam);
    }catch(e){
      throw Error('已建 '+done.length+' / '+items.length+' 条。在本页再次点击分别建草稿可继续。'+(e instanceof Error?e.message:''));
    }finally{setCreating('')}
  });
  const showVariants=(items:Product[])=>setVariants(items);
  const refreshCatalog = () => {
    sync.refresh();
    products.refresh();
    pending.refresh();
  };
  const done = () => {
    setModal('');

    refreshCatalog();
  };
  const toggle=(items:Product[],on:boolean)=>{
    const ids=items.map(p=>p.id);
    setSelected(prev=>on?[...new Set([...prev,...ids])]:prev.filter(id=>!ids.includes(id)));
  };
  const row=(items:Product[],title:string,key:string,variant=false,open?:boolean)=>{
    const p=items[0], family=open!==undefined, accessory=p.type==='配件';
    const photo=items.map(imageOf).find(Boolean);
    const scanning=items.some(v=>processing[v.id]);
    const missingBasic=gaps(p).filter(g=>basics.includes(g));
    const otherGaps=gaps(p).filter(g=>!missingBasic.includes(g));
    const hasFiles=items.some(v=>v.assets.some(a=>a.group!=='视频'&&!a.previewFailed));
    const count=items.filter(v=>selection.has(v.id)).length;
    const unique=(values:string[])=>[...new Set(values)].join('、');
    const state=stateOf(p);
    const summary=unique(items.map(v=>stateOf(v)==='自动整理中'?processing[v.id]:stateOf(v)));
    const missing=unique(items.flatMap(v=>gaps(v)));
    const versions=family?familyNames(items)?.labels||[]:[];
    const ready=items.filter(v=>['可上架','可搭配'].includes(stateOf(v))).length;
    const weights=items.flatMap(v=>{const w=v.weight||v.resolvedWeight?.value;return w?[w]:[];});
    const weightHint=!family && !p.weight && p.resolvedWeight ? p.resolvedWeight.label : '';
    const shopMatches=items.map(v=>v.shopMatch).filter(Boolean);
    const onSaleCount=shopMatches.filter(m=>m!.status==='on_sale').length;
    const matchedSkus=[...new Set(shopMatches.flatMap(m=>m!.matchedSkus))];
    const costs=items.flatMap(v=>v.cost==null?[]:[v.cost]);
    const needPhoto=items.some(v=>!(v.visualReady ?? !!whiteOf(v)));
    const missingStorageSkuCount = !accessory && p.businessLine === '收纳家居'
      ? items.filter((v) => v.visualReady && !v.assets.some((a) => a.group === 'SKU 规格图' && !a.previewFailed)).length
      : 0;
    const expand=()=>setExpanded(old=>open?old.filter(k=>k!==key):[...old,key]);
    const details=()=>openProduct(p.id,'basic');
    return <tr key={key} data-testid={(family?'product-family-':'product-row-')+p.id}
      className={family?'co-catalog-family':variant?'co-catalog-variant':undefined}>
      <td><div className="co-catalog-item">
        {canOperate&&!archived&&<input type="checkbox" aria-label={'选择 '+title+(family?' 的全部版本':' '+p.code)}
          checked={count===items.length} ref={el=>{if(el) el.indeterminate=count>0&&count<items.length}}
          onChange={e=>toggle(items,e.target.checked)}/>}
        <button className="co-open-profile" onClick={family?expand:details} aria-expanded={open} aria-label={(family?(open?'收起 '+title+' 的版本':'展开 '+title+' 的版本'):'查看资料 '+title)}>
          <ProductCell title={title} photoStatus={!photo&&hasFiles?(scanning?'待识别':'待选图'):undefined} image={photo?.thumbnail||photo?.hash} size={variant?32:44}
            meta={family?items.length+' 个版本 · '+versions.slice(0,3).join(' / ')+(items.length>3?' …':''):[!variant && p.optionName && !p.name.includes(p.optionName) ? p.optionName : '', p.code || '自动货号'].filter(Boolean).join(' · ')}/>
        </button>
      </div>
      {!archived&&(!family?(accessory||!!related.get(p.id)?.length)&&<button className="co-pair-link" onClick={()=>setPairing(p)}>
        {accessory?'适用':'可搭配'} {related.get(p.id)?.length||0} {accessory?'款主商品':'件配件'}
      </button>:canOperate&&<button className="co-pair-link" onClick={()=>showVariants(items)}>维护规格</button>)}
      </td>
      <td>{unique(items.map(v=>v.category||'待补'))}{!accessory && p.businessLine && <small>{p.businessLine}</small>}</td>
      <td>{costs.length?range(costs):'待补'}</td>
      <td>
        {!weights.length?'待补':Math.min(...weights)===Math.max(...weights)?weights[0]:Math.min(...weights)+' – '+Math.max(...weights)}
        {weightHint && <small title={p.resolvedWeight?.detail}>{weightHint}</small>}
      </td>
      {accessory&&<td>{unique(items.map(v=>v.fits.join('、')||'通用'))}</td>}
      <td>
        {!accessory && !archived && shopMatches.length > 0 && shopMatches[0]!.status !== 'unsynced' && (
          <div style={{ marginBottom: 4 }}>
            <Badge tone={onSaleCount === items.length ? 'good' : onSaleCount > 0 ? 'warn' : 'neutral'}>
              {onSaleCount === items.length
                ? `${shopName} 已在售`
                : onSaleCount > 0
                  ? `${shopName} ${onSaleCount}/${items.length} 在售`
                  : `${shopName} 未在售`}
            </Badge>
            {matchedSkus.length > 0 && (
              <small title={matchedSkus.join('、')}>
                货号：{matchedSkus.slice(0, 2).join('、')}{matchedSkus.length > 2 ? ` 等${matchedSkus.length}个` : ''}
              </small>
            )}
          </div>
        )}
        {family&&!archived?<button className="co-gap-link" onClick={expand} aria-expanded={open}>
        {scanning||!ready?summary:ready+'/'+items.length+(accessory?' 可搭配':' 可上架')}
        {!scanning&&missing&&<small>{items.filter(v=>gaps(v).length).length} 款待补</small>}
        {!scanning&&missingStorageSkuCount>0&&<small style={{ color: '#b45309' }}>{missingStorageSkuCount} 款未配规格图</small>}
      </button>:!archived&&['需要核对','缺少资料'].includes(state)?<div className="co-needs">
         {!!missingBasic.length&&<button title={missingBasic.join('、')} onClick={()=>openProduct(p.id,'basic')}>{missingBasic.length===1?missingBasic[0]:'补 '+missingBasic.length+' 项资料'}</button>}
        {otherGaps.includes('待补图片')&&<button onClick={()=>openProduct(p.id,'images')}>{p.businessLine === '收纳家居' || !hasFiles ? '补商品图' : '补白底图'}</button>}
        {(p.reviewReason||otherGaps.some(g=>g!=='待补图片'))&&<button onClick={()=>openProduct(p.id,'params')}>{p.reviewReason&&/型号|未用于/.test(p.reviewReason)?'核对型号':p.paramStatus==='ai'?'核对参数':otherGaps.includes('待补参数')?'补参数':'核对资料'}</button>}
      </div>:<><Badge tone={['可上架','可搭配'].includes(summary)?'good':'warn'}>{summary}</Badge>{!archived && missingStorageSkuCount > 0 && <div className="co-needs" style={{ marginTop: 4 }}><button onClick={() => openProduct(p.id, 'images')}>未配规格图 · 去补</button></div>}</>}
        {!archived && accessory && needPhoto && <small title="不影响组合定价">{items.some(v=>v.states.includes('缺单品图')||!imageOf(v))?'缺少单品图':'缺白底图'}</small>}</td>
      <td className="co-enabled">{family ? <small>{archived?'已停用':'已启用'}</small> :
        <Switch checked={!p.archived} label={'启用 '+p.name+' '+p.code} disabled={!canOperate||busy||!!archiveTarget}
          onChange={()=>setArchiveTarget(p)}/>}</td>
      <td><div className="co-row-actions">
        {family?<button className="co-expand" aria-expanded={open} onClick={expand}>
          {open?'收起版本':'展开版本'}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </button>:canOperate&&!archived?<>
          <button onClick={details}>编辑</button>
          {(!accessory&&!scanning)&&<button disabled={busy} onClick={()=>void draft([p])}>建草稿</button>}
        </>:<button onClick={details}>查看</button>}
      </div></td>
    </tr>;
  };
  return (
    <div className="co-management">
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <h1>商品库</h1>
        {shopBusinessLines.length > 0 && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#57534e' }}>
            {viewingShopScope ? (
              <>
                <span>
                  当前按 <strong>{shopName}</strong> 经营品类（{shopBusinessLines.join('、')}）筛选
                </span>
                <button
                  type="button"
                  className="co-reset"
                  onClick={() => { setBusinessLine(''); setCategory(''); setSelected([]); }}
                >
                  查看全库
                </button>
              </>
            ) : (
              <>
                <span>
                  当前显示{businessLine ? `「${businessLine}」` : '全库全部品类'}商品
                </span>
                <button
                  type="button"
                  className="co-reset"
                  onClick={() => { setBusinessLine(defaultBusinessLine); setCategory(''); setSelected([]); }}
                >
                  切回 {shopName} 品类（{shopBusinessLines.join('、')}）
                </button>
              </>
            )}
          </div>
        )}
      </div>
      <div className="co-list-head"><Segmented label="商品类型" value={type} onChange={switchType}
        options={['主商品','配件'].map(value=>({value,label:value,count:lineScoped.filter(p=>p.type===value).length}))}/>
      <div hidden={archived}><div className="co-checks" aria-label="商品资料概况">
        {cards.filter(k=>!k||k===status||filtered.some(p=>matches(p,k))).map(k=><button key={k} aria-pressed={status===k} onClick={()=>setStatus(k)}>
          {k||(parts?'全部配件':'全部主商品')}<strong>{filtered.filter(p=>matches(p,k)).length}</strong>
        </button>)}
      </div></div></div>
      <div className="co-toolbar">
        <Segmented label="使用状态" value={archived ? 'inactive' : 'active'}
          onChange={value => {setArchived(value === 'inactive'); setSelected([]); setStatus('');}}
          options={[{value: 'active', label: '使用中'}, {value: 'inactive', label: '已停用', count: archivedCount}]}/>
        <select aria-label="商品状态"  value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">全部状态</option>
          {[...(archived?[]:cards.slice(1)),...checks,...states].filter(k=>!parts||!['待补参数','参数待确认','缺打包费'].includes(k)).map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select aria-label="按经营品类筛选" value={businessLine} onChange={e=>{setBusinessLine(e.target.value);setCategory('');setSelected([]);}}>
          {shopBusinessLines.length > 1 && (
            <option value={SHOP_SCOPE}>{shopName} 本店品类（{shopBusinessLines.join('、')}）</option>
          )}
          <option value="">全部经营品类（全库）</option>
          {lineOptions.map(line=>(
            <option key={line} value={line}>
              {shopBusinessLines.includes(line) ? `${line}（本店）` : line}
            </option>
          ))}
        </select>
        <select aria-label="按商品分类筛选" value={category} onChange={e=>setCategory(e.target.value)}>
          <option value="">全部分类</option>{categories.map(name=><option key={name}>{name}</option>)}
        </select>
        {!parts&&<select aria-label="按目标店铺在售状态筛选" value={shopFilter} onChange={e=>setShopFilter(e.target.value as ''|'not_listed'|'on_sale')}>
          <option value="">{shopName}：全部在售状态</option>
          <option value="not_listed">{shopName}：未在售</option>
          <option value="on_sale">{shopName}：已在售</option>
        </select>}
        <input
          type="search"
          aria-label="搜索商品名或编码"
          placeholder="搜商品名 / 编码 / 店铺货号"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      {hasActiveFilter&&<button className="co-reset" onClick={()=>{setSearch('');setCategory('');setBusinessLine(defaultBusinessLine);setStatus('');setSort('');setShopFilter('')}}>重置 · {list.length} 件</button>}
      </div>
      <div className="co-toolbar co-catalog-tools">
        {canOperate && !archived && chosen.length ? <>
          <strong>已选 {chosen.length} 件{visibleCount<chosen.length&&'（含筛选外 '+(chosen.length-visibleCount)+' 件）'}</strong>
          {!parts&&<Button data-testid="catalog-create-link" disabled={busy||chosen.some(p=>processing[p.id])} onClick={()=>void draft(chosen)}>{chosen.length===1?'建草稿':'合成 1 条草稿'}</Button>}
          {!parts&&chosen.length>1&&<Button variant="outline" disabled={busy||chosen.some(p=>processing[p.id])} onClick={()=>void draft(chosen,true)}>分别建 {chosen.length} 条草稿</Button>}
          {creating&&<span role="status">{creating}</span>}
          <Button data-testid="catalog-batch-edit" variant="outline" onClick={()=>showVariants(chosen)}>维护规格</Button>
          {!parts && <>
            <Button variant="outline" disabled={!sync.data||chosen.length>100} onClick={()=>{setOrganizeMode('category');setArranging(chosen)}}>批量分类</Button>
            {chosen.length>100 && <small>分类每次最多 100 件</small>}
            <Button variant="outline" data-testid="catalog-batch-recognize" disabled={!ai.planner} onClick={()=>setModal('recognize')}>AI 识图</Button>
          </>}
          <Button variant="outline" data-testid="catalog-batch-white" disabled={!ai.cutout} onClick={()=>setModal('white')}>抠白底</Button>
          <Button variant="outline" onClick={()=>setSelected([])}>取消选择</Button>
        </> : <>
          {canOperate && <>
            {!archived&&incomplete.length>0&&<Button variant="outline" onClick={()=>{setFilling(true);showVariants(incomplete)}}>集中补录（{incomplete.length}）</Button>}
            <Button onClick={()=>setModal('create')}>{parts?'新增配件':'新增商品'}</Button>
            <Button variant="outline" onClick={()=>setModal('sources')}>批量导入</Button>
          </>}
          {(!canOperate||!!sync.data?.history[0]?.errors.length)&&<Button className="co-price-review" variant="outline" disabled={!sync.data} onClick={()=>{sync.refresh();setModal('sync')}}>{canOperate?'同步异常':'同步记录'}</Button>}
          <button className="co-price-review" data-testid="price-pending" onClick={()=>setModal('price-pending')}>
            {pending.data?'价格表 · 待匹配 '+pending.data+' 行':'价格表记录'}
          </button>
        </>}
      </div>
      {modal==='sources'&&<Modal title="批量导入" onClose={()=>setModal('')}>
        <div className="co-catalog-menu">
          {(businessLine === '收纳家居' || (!businessLine && shopBusinessLines.length === 1 && shopBusinessLines[0] === '收纳家居')) ? (
            <>
              <p className="co-muted">
                <strong>收纳家居导入顺序：</strong>① 先「导入价格表」建档（自动生成 SKU、成本、箱规尺寸和基础参数）→ ② 再「导入商品文件夹」选「产品套图」目录（自动匹配规格图并上传高清原图）。
              </p>
              <Button onClick={()=>setModal('prices')}>① 导入价格表（建档 / 更新报价）</Button>
              <Button variant="outline" onClick={()=>setModal('scan')}>② 导入商品文件夹（扫套图并传原图）</Button>
              <Button variant="outline" onClick={()=>setModal('parameters')}>导入参数或编码</Button>
              <Button variant="outline" disabled={!sync.data} onClick={()=>{sync.refresh();setModal('sync')}}>群晖同步</Button>
            </>
          ) : (
            <>
              <p className="co-muted">
                <strong>3C 安防导入顺序：</strong>① 先「导入商品文件夹」或「群晖同步」扫描产品图与参数 → ② 再「导入价格表」补齐成本与参考价。
              </p>
              <Button onClick={()=>setModal('scan')}>① 导入商品文件夹</Button>
              <Button variant="outline" onClick={()=>setModal('prices')}>② 导入价格表</Button>
              <Button variant="outline" onClick={()=>setModal('parameters')}>导入参数或编码</Button>
              <Button variant="outline" disabled={!sync.data} onClick={()=>{sync.refresh();setModal('sync')}}>群晖同步</Button>
            </>
          )}
          <a href="/cockpit/campaigns?tab=sku-map">关联店铺在售规格</a>
          {(!!pending.data||!!sync.data?.history[0])&&<div className="co-import-results">
            {sync.data?.history[0]&&<small>上次同步 · 新增 {sync.data.history[0].added} · 更新 {sync.data.history[0].updated} · 未变化 {sync.data.history[0].unchanged} · 异常 {sync.data.history[0].errors.length}</small>}
            {!!pending.data&&<Button variant="outline" onClick={()=>setModal('price-pending')}>核对 {pending.data} 行待匹配报价</Button>}
          </div>}
        </div>
      </Modal>}
      <CatalogPhotoProgress target={progressTarget} refresh={products.refresh} onProcessing={setProcessing}/>
      {canOperate && !ai.planner && <AiNotice capability="planner" />}
      {canOperate && !ai.cutout && <AiNotice capability="cutout" />}
      <Alert
        text={error || products.error || pending.error || sync.error}
        retry={products.error ? products.refresh : pending.error ? pending.refresh : undefined}
      />
      {products.loading && !products.data ? (
        <p role="status" className="co-empty">
          正在读取商品…
        </p>
      ) : (
        <div className="co-table-card card">
          <table className={'co-catalog-table'+(parts?' co-parts':'')}>
            <thead>
              <tr>
                <th scope="col" className="co-catalog-name">
                  {canOperate&&!archived&&<input type="checkbox" aria-label="选择当前商品" checked={!!list.length&&visibleCount===list.length} ref={node=>{if(node)node.indeterminate=visibleCount>0&&visibleCount<list.length}}
                    onChange={e=>toggle(list,e.target.checked)}/>} 商品 / 编码
                </th>
                <th scope="col">分类</th>
                {['cost','weight'].map(k=><th scope="col" key={k} aria-sort={sort===k+'Asc'?'ascending':sort===k+'Desc'?'descending':'none'}>
                  <button className="co-sort" onClick={()=>sortBy(k)}>{k==='cost'?'成本 ¥':'重量 kg'}<span aria-hidden>{sort===k+'Asc'?'↑':sort===k+'Desc'?'↓':'↕'}</span></button>
                </th>)}
                {[...(parts?['适用主商品']:[]),'资料状态','启用','操作'].map(v=><th key={v} scope="col">{v}</th>)}
              </tr>
            </thead>
            <tbody>
              {(sort?list.map(p=>[p]):families(list)).flatMap(items=>{
                const names=items.length>1?familyNames(items):null;
                if(!names)return items.map(p=>row([p],p.name,p.id));
                const key=items[0].type+'\n'+items[0].family,open=expanded.includes(key);
                return [row(items,names.title,key,false,open),...(open?items.map((p,i)=>row([p],names.labels[i],p.id,true)):[])];
              })}
            </tbody>
          </table>
          {!list.length && !products.error && (
            <p className="co-empty">{all.length ? '没有符合条件的商品' : '商品库暂无商品'}</p>
          )}
        </div>
      )}
      {modal==='sync'&&sync.data&&<SyncLog scan={()=>setModal('scan')} mount={setProgressTarget} info={sync.data} close={()=>setModal('')} editable={canOperate} refresh={refreshCatalog}/>}
      {!!arranging.length&&sync.data&&<Organize mode={organizeMode} products={arranging} info={sync.data} ai={!!ai.planner} close={()=>setArranging([])}
        done={()=>{setArranging([]);setSelected([]);refreshCatalog();}}/>}
      {pairing&&<Pairings item={pairing} matches={related.get(pairing.id)||[]} editable={canOperate}
        close={()=>setPairing(undefined)} edit={id=>{setPairing(undefined);setReview(id)}}/>}
      {variants.length>0&&<VariantSheet items={variants} filling={filling} info={sync.data||undefined} close={()=>{setFilling(false);setVariants([])}} refresh={refreshCatalog}
        add={!filling&&variants[0].family&&variants.every(p=>p.family===variants[0].family)?item=>{setVariants([]);setSameFamily(item);setModal('create')}:undefined}/>}
      {modal === 'create' && <ProductCreate initialFamily={sameFamily?.family} title={parts?'新增配件':'新增商品'} initialType={parts?'配件':'主商品'} onClose={() => {setSameFamily(undefined);setModal('')}} onCreated={product => {
        setSameFamily(undefined);
        setModal('');
        setArchived(false);
        switchType(product.type);
        setNewProduct(product.id);
        setReview(product.id);
        products.refresh();
      }}/>}
      {archiveTarget && <Modal title={(archiveTarget.archived?'恢复':'停用')+'「'+archiveTarget.name+'」'}
        busy={busy} onClose={()=>setArchiveTarget(undefined)}>
        <p>{archiveTarget.archived ? '恢复后可以在新链接中选用此商品。'
          : '仅停用该商品版本，不会下架虾皮在售商品。停用后，商品会从使用中的列表和新建链接的选项中移除，重新扫描群晖也不会加回来。历史订单和已有链接的成本照常计算，随时可以在「已停用」里恢复。'}</p>
        {archiveId && (archiveInfo.data?.id === archiveId ?
          !!archiveInfo.data.unfinishedUses &&
            <p>有 {archiveInfo.data.unfinishedUses} 条还没上架的链接用到它，停用后它们在核对上架时会提示。</p>
          : archiveInfo.loading ? <p role="status">正在查看未上架链接…</p> : null)}
        <Alert text={error || (archiveId ? archiveInfo.error : '')} retry={archiveId && archiveInfo.error ? archiveInfo.refresh : undefined}/>
        <Actions><Button variant="outline" disabled={busy} onClick={()=>setArchiveTarget(undefined)}>取消</Button>
          <Button disabled={busy || (!!archiveId && archiveInfo.data?.id !== archiveId)} onClick={()=>run(async()=>{
            await commerce(path(archiveTarget.id),'PATCH',{version:archiveTarget.version,fields:{archived:!archiveTarget.archived}});
            setSelected(ids=>ids.filter(id=>id!==archiveTarget.id));
            setArchiveTarget(undefined);
            if(review)closeReview();
            products.refresh();
          })}>{archiveTarget.archived?'确认恢复':'确认停用'}</Button></Actions>
      </Modal>}
      {review && (newProduct === review || products.data?.some(p => p.id === review)) && (
        <ProductReview
          key={review + ':' + reviewTab} id={review} info={sync.data||undefined} products={products.data||[]}
          initialTab={reviewTab}
          onArchive={canOperate&&!products.data?.find(v=>v.id===review)?.archived?setArchiveTarget:undefined}
          isNew={newProduct === review}
          onClose={closeReview}
          onConfirmed={() => {
            products.refresh();
            closeReview();
          }}
        />
      )}

      {modal === 'scan' && (
        <Scan
          onPartialImport={refreshCatalog}
          onClose={() => {
            setModal('');
            products.refresh();
          }}
          onDone={done}
        />
      )}
      {modal === 'price-pending' && (
        <PricePending
          products={(products.data||[]).filter(p=>!p.archived)}
          onClose={() => setModal('')}
          onChange={refreshCatalog}
          canOperate={canOperate}
        />
      )}
      {(modal === 'recognize' || modal === 'white') && (
        <BatchProducts
          action={modal}
          products={lineScoped.filter(p=>p.type===type&&!p.archived)}
          chosen={chosen.map(p=>p.id)}
          onClose={() => setModal('')}
          onChange={products.refresh}
          shopKey={shopId}
        />
      )}
      {(modal==='parameters'||modal==='prices') && <ImportSheet kind={modal} products={(products.data||[]).filter(p=>!p.archived)} onClose={() => setModal('')} onDone={done} />}
    </div>
  );
}
