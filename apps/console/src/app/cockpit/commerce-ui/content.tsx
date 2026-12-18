'use client';
import { Segmented } from '@/components/ui/segmented';

import { Button } from '@/components/ui/button';
import { FilePicker } from '@/components/ui/file-picker';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {Drawer} from '@/components/ui/drawer';
import { Dialog } from '@/components/dialog';
import { ProductReview, ProductEdit, ProductImages } from './catalog';
import { AiNotice } from './ai-settings';
import { assetUrl, commerce, useCommerceRole } from './client';
import { heroLayoutNames, heroStrategyNames } from './hero-styles';
import { buildSpecGroups, isMatrixLink } from './spec-groups';
import './content.css';

interface ContentProps {
  step: number;
  detail: any;
  config: any;
  products: any[];
  readOnly: boolean;
  save: (path: string, method: string, body?: any) => Promise<any>;
  go: (step: number) => void;
  refresh: () => Promise<void>;
  onOpenActivity?: () => void;
}
type GalleryItem = { image: string; label: string; warning?: string };
type DetailImage = {
  id: string;
  image: string;
  purpose: string;
  enabled: boolean;
  warning?: string;
  previous?: { image: string; warning: string };
};
type PlanRow = { key?: string; purpose: string; scene: string; text: string; basis: string; missing: string };
type Cover = {
  image: string;
  version?: number;
  date: string;
  method: 'layout' | 'ai' | 'ready' | 'detail';
  style: { id: string; color: string };
};
type Issue = { key: string; step: string; message: string; action: string; keys?: string[] };
type Actions = {
  action: (name: string, body?: Record<string, unknown>) => Promise<any>;
  run: (label: string, fn: () => Promise<unknown>) => Promise<void>;
  preview: (images: GalleryItem[], index?: number) => void;
  inspect: (product: string, mode?: 'review' | 'edit' | 'image') => void;
  frozen: boolean;
  feedback: { busy: string; error: string };
};
type PaneProps = ContentProps & Actions;
const stepNames: Record<string, number> = { spec: 1, price: 1, hero: 2, detail: 2, title: 3, activity: 4, review: 4 };
const cash = (value: number) => '₱' + value.toLocaleString('en-PH', { maximumFractionDigits: 2 });
const pct = (value: number) => value.toFixed(1) + '%';
const range = (values: number[], format: (n: number) => string) =>
  !values?.length
    ? '—'
    : values[0] === values.at(-1)
      ? format(values[0])
      : format(values[0]) + ' ～ ' + format(values[values.length - 1]);
function day(value: number | string) {
  const d = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('zh-CN', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
}
function ImageAsset({ image, label }: { image: string; label: string }) {
  const [failed, setFailed] = useState('');
  return image && failed !== image ? (
    <img src={assetUrl(image)} alt={label} loading="lazy" onError={() => setFailed(image)} />
  ) : (
    <span className="cc-image-empty">{image ? '图片暂不可用' : '缺图'}</span>
  );
}
function Feedback({ busy, error }: { busy: string; error: string }) {
  return (
    <>
      {busy && <GenerationStatus label={busy} key={busy}/>}
      {error && (
        <p role="alert" className="cc-notice bad">
          {error}
        </p>
      )}
    </>
  );
}
function Gallery({
  images,
  initial,
  onClose,
}: {
  images: GalleryItem[];
  initial: number;
  onClose: () => void;
}) {
  const [i, setI] = useState(initial);
  const move = (delta: number) => setI((index) => (index + delta + images.length) % images.length);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        setI((index) => (index + (e.key === 'ArrowLeft' ? -1 : 1) + images.length) % images.length);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [images.length]);
  return (
    <Dialog title={images[i].label} onClose={onClose}>
      <div className="cc-gallery-view">
        <div className="cc-lightbox-stage">
          <button aria-label="上一张" disabled={images.length === 1} onClick={() => move(-1)}>
            ‹
          </button>
          <ImageAsset image={images[i].image} label={images[i].label} />
          <button aria-label="下一张" disabled={images.length === 1} onClick={() => move(1)}>
            ›
          </button>
        </div>
        {images[i].warning && <p className="cc-flag">{images[i].warning}</p>}
        <div className="cc-gallery-nav">
          {images.map((item, n) => (
            <button key={n} aria-label={'查看' + item.label} aria-pressed={n === i} onClick={() => setI(n)}>
              <ImageAsset image={item.image} label="" />
            </button>
          ))}
        </div>
        <small>
          {i + 1} / {images.length}
        </small>
      </div>
    </Dialog>
  );
}
function Chips({ children }: { children: ReactNode }) {
  return <div className="cc-chips">{children}</div>;
}
type LayoutExample = {
  layout: keyof typeof heroLayoutNames;
  thumbnail: string;
  description: string;
};
function LayoutExamples({strategy, chosen, defaultLayout, disabled, select}: {
  strategy:string; chosen:string; defaultLayout:string; disabled:boolean; select:(layout:string)=>void;
}) {
  const [examples,setExamples] = useState<LayoutExample[]>([]);
  const [attempt,setAttempt] = useState(0);
  const [error,setError] = useState(false);
  useEffect(()=>{
    let active = true;
    setExamples([]);
    setError(false);
    commerce<{cards: LayoutExample[]}>('/config/hero-styles?strategy='+encodeURIComponent(strategy))
      .then(({cards})=>{ if(active) setExamples(cards); })
      .catch(()=>{ if(active) setError(true); });
    return ()=>{active=false;};
  },[strategy,attempt]);
  if(error) return <div className="cc-line"><small>排版预览加载失败，可继续用下方选项。</small>
    <button onClick={()=>setAttempt(a=>a+1)}>重试预览</button></div>;
  if(!examples.length) return <small role="status">正在读取店铺排版示例…</small>;
  const selected = examples.find(card=>card.layout===(chosen||defaultLayout));
  return <div className="cc-layout-picker">
    <div className="cc-layout-cards" role="group" aria-label="选择本链接排版">
      {examples.map(card=><button type="button" key={card.layout} disabled={disabled}
        title={card.description} aria-pressed={card===selected}
        onClick={()=>select(card.layout===defaultLayout?'':card.layout)}>
        <img src={card.thumbnail} width={200} height={200} alt=""/>
        <span>{heroLayoutNames[card.layout]}</span>
        {card.layout===defaultLayout && <small>店铺默认</small>}
      </button>)}
    </div>
    <small>示例使用占位商品。{selected?.description}</small>
  </div>;
}
function Hero(p: PaneProps) {
  const { detail, config, readOnly, frozen, action, run, save, preview } = p,
    c = detail.content;
  const current: Cover | undefined = c.versions.find((v: Cover) => v.version === c.selectedVersion);
  const [writing, setWriting] = useState(false),
    [custom, setCustom] = useState(c.point),
    [pick, setPick] = useState(false),
    [styleOpen, setStyleOpen] = useState(false);
  const first = p.products.find(product => product.id === detail.spec.mains[0]);
  const hasWhite = first?.assets.some((asset: {group: string}) => asset.group === '白底图');
  const hasFinished = first?.assets.some((asset: {group: string; path: string; kind?: string; previewFailed?: boolean}) =>
    ['主图候选', 'SKU 规格图'].includes(asset.group) && !asset.previewFailed && asset.kind !== 'bundle' && !/[+＋]/.test(asset.path.split('/').at(-1) || '')) &&
    (hasWhite || first.visualReady);
  const finishedOnly = !!first && !hasWhite;
  const [imageId, setImageId] = useState<string | null>(null);
  const role = useCommerceRole();
  const setCopy = (point: string, tags: string[]) =>
    run('更新主图文案和标签', async () => {
      await action('copy.set', { point, tags });
      if (current?.method === 'layout' && hasWhite && !scene) {
        const res = await action('hero.generate', { method: 'layout', layout: layout || null, strategy });
        if (res?.content?.covers?.[0]?.image) {
          await action('hero.select', { image: res.content.covers[0].image });
        }
      }
      setPick(false);
    });
  const missing: Issue | undefined = detail.issues.find((i: Issue) => i.key === 'white');
  const style = detail.style || config.style;
  const [layout, setLayout] = useState<string>(c.heroLayout ?? '');
  const [strategy, setStrategy] = useState<string>(c.heroStrategy ?? 'auto');
  const shopLayout = (style.layout ?? 'list') as keyof typeof heroLayoutNames;
  const layoutName = heroLayoutNames[shopLayout];
  const scene = (layout || shopLayout) === 'scene';
  const changed = layout !== (c.heroLayout ?? '') || strategy !== (c.heroStrategy ?? 'auto');
  const usingLayout = detail.review.hero?.method === 'layout' && !changed && !scene;
  const adoptCustom = () => {
    const point = custom.trim();
    if (!point || point === c.point) {
      setWriting(false);
      return;
    }
    void run('正在更新主图文案…', async () => {
      await action('copy.set', { point, tags: c.tags });
      if (current?.method === 'layout' && hasWhite && !scene) {
        const res = await action('hero.generate', { method: 'layout', layout: layout || null, strategy });
        if (res?.content?.covers?.[0]?.image) {
          await action('hero.select', { image: res.content.covers[0].image });
        }
      }
      setPick(false);
      setWriting(false);
    });
  };
  const coverLabel: Record<Cover['method'], string> = {
    ai: 'AI 场景主图',
    layout: '品牌排版图',
    ready: '商品库主图',
    detail: '详情图转封面',
  };
  const [heroCompare, setHeroCompare] = useState(false);
  const hasSharedHeroBg = Boolean(detail.reuseStats?.hasSharedHeroBg);
  const heroCount: 1 | 2 = heroCompare ? 2 : 1;
  const choose = (method: 'ai' | 'layout' | 'ready', forceRegenerate = false) =>
    run(
      method === 'ai'
        ? (!forceRegenerate && hasSharedHeroBg ? '正在复用跨店 AI 背景重绘店标（0 消耗）…' : `AI 正在出 ${heroCount} 张主图…`)
        : method === 'ready'
          ? '正在选取商品库主图…'
          : '正在生成排版图…',
      async () => {
        const result = await action(
          'hero.generate',
          method === 'ready'
            ? { method }
            : method === 'ai'
              ? { method, layout: layout || null, strategy, count: heroCount, forceRegenerate }
              : { method, layout: layout || null, strategy },
        );
        if (method === 'layout' || (method === 'ai' && result.content.covers?.length === 1)) {
          await action('hero.select', { image: result.content.covers[0].image });
          setPick(false);
        } else setPick(true);
      },
    );
  return (
    <>
      {!readOnly && !scene && !finishedOnly && <AiNotice capability="image" />}
      {missing?.action === '一键抠白底' && !readOnly && <AiNotice capability="cutout" />}
      {missing && (
        <div className="cc-notice warn">
          <span>{missing.message}</span>
          {!readOnly && (missing.action === '补商品图' ? <button disabled={frozen} onClick={() => setImageId(missing.keys?.[0] || null)}>补商品图</button> : (
            <button
              disabled={frozen || !role.ai.cutout}
              onClick={() =>
                run('正在抠白底…', () =>
                  save('/products/' + encodeURIComponent(missing.keys![0]) + '/white', 'POST'),
                )
              }
            >
              {role.ai.cutout ? '一键抠白底' : '未配置抠图能力'}
            </button>
          ))}
        </div>
      )}
      {imageId && <ProductImages id={imageId} onClose={() => setImageId(null)} onConfirmed={() => { setImageId(null); void p.refresh(); }} />}
      {!finishedOnly && <div className="cc-style">
        <span>
          店铺默认排版　<b>{layoutName}</b> {detail.readOnly && <small>上架时定下的</small>}
        </span>
        {role.admin && !readOnly && <Link href="/cockpit/store-config?tab=style">换风格</Link>}
      </div>}
      <div className="cc-studio">
        <div className="cc-cover-block">
          {current ? (
            <button
              type="button"
              className="cc-photo"
              onClick={() => preview([{ image: current.image, label: '主图' }])}
              aria-label="查看主图大图"
            >
              <ImageAsset image={current.image} label="主图" />
            </button>
          ) : (
            <div className="cc-photo cc-placeholder">{finishedOnly ? '还没选主图' : '还没出图'}</div>
          )}
          {current && (
            <div className="cc-version">
              第 {current.version} 版 · {coverLabel[current.method]} · {day(current.date)}
            </div>
          )}
          {current && !detail.review.hero && (
            <div className="cc-stale-bar">
              <small className="cc-flag">
                {detail.issues.find((issue: Issue) => issue.key === 'hero')?.message || '主图文案或风格已变更，需刷新'}
              </small>
              {!readOnly && hasWhite && !scene && (
                <button
                  type="button"
                  className="cc-primary"
                  disabled={frozen || !!missing}
                  onClick={() => choose('layout')}
                >
                  按当前文案刷新排版图（免费）
                </button>
              )}
            </div>
          )}
          {c.versions.length > 1 && (
            <details className="cc-history">
              <summary>版本记录（{c.versions.length}）</summary>
              {c.versions
                .slice()
                .reverse()
                .map((v: Cover) => (
                  <button
                    key={v.version}
                    onClick={() => preview([{ image: v.image, label: '第 ' + v.version + ' 版主图' }])}
                  >
                    第 {v.version} 版 · {coverLabel[v.method]} · {day(v.date)}
                  </button>
                ))}
            </details>
          )}
        </div>
        <div className="cc-hero-tools">
          <div className="cc-hero-primary">
            {!readOnly && hasFinished && (
              <button
                className={finishedOnly ? 'cc-primary' : undefined}
                disabled={frozen}
                onClick={() => choose('ready')}
              >
                选商品库主图（0 消耗）
              </button>
            )}
            {!finishedOnly && !readOnly && (
              <>
                <button
                  className={usingLayout ? undefined : 'cc-primary'}
                  data-testid="hero-layout"
                  disabled={frozen || !!missing || usingLayout}
                  onClick={() => choose('layout')}
                >
                  {usingLayout ? '当前为品牌排版图 ✓' : '生成品牌排版图（免费）'}
                </button>
                {!scene && (
                  <>
                    {hasSharedHeroBg && (
                      <button
                        className="cc-primary"
                        data-testid="hero-ai-reuse"
                        disabled={frozen || !!missing}
                        onClick={() => choose('ai', false)}
                      >
                        复用跨店 AI 背景（0 消耗）
                      </button>
                    )}
                    <button
                      data-testid="hero-ai"
                      disabled={frozen || !!missing || !role.ai.image}
                      onClick={() => choose('ai', hasSharedHeroBg)}
                    >
                      {!role.ai.image
                        ? 'AI 未配置'
                        : hasSharedHeroBg
                          ? `AI 重新出图（消耗 ${heroCount} 张）`
                          : current?.method === 'ai'
                            ? `AI 重画（消耗 ${heroCount} 张）`
                            : `AI 场景主图（消耗 ${heroCount} 张）`}
                    </button>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                      <input
                        type="checkbox"
                        disabled={frozen}
                        checked={heroCompare}
                        onChange={(e) => setHeroCompare(e.target.checked)}
                      />
                      对比出 2 张
                    </label>
                  </>
                )}
              </>
            )}
            {!readOnly && !pick && !changed && c.covers.some((v: Cover) => v.method === 'ai' && v.image !== current?.image) && (
              <button className="cc-link" onClick={() => setPick(true)}>
                查看上次候选图
              </button>
            )}
          </div>
          {!finishedOnly && (
            <small className="cc-muted-line">
              主图文案：{c.point || '默认自动生成'}
              {c.tags?.length ? ` · 标签：${c.tags.join(' / ')}` : ''}
              {layout ? ` · 本条排版：${heroLayoutNames[layout as keyof typeof heroLayoutNames] || layout}` : ` · 跟随店铺排版（${layoutName}）`}
            </small>
          )}
          {!finishedOnly && (
            <details
              className="cc-fold"
              open={styleOpen}
              onToggle={(e) => setStyleOpen(e.currentTarget.open)}
            >
              <summary>调整主图文案、标签与排版风格（默认跟随店铺）</summary>
              <div className="cc-fold-body">
                <h3>主图文案</h3>
                {!readOnly && (
                  <button
                    disabled={frozen || !role.ai.planner}
                    onClick={() => run('正在生成主图文案…', () => action('copy.suggest', {}))}
                  >
                    {role.ai.planner ? 'AI 推荐主图文案和标签' : 'AI 未配置'}
                  </button>
                )}
                <Chips>
                  {Array.from(new Set<string>([...c.copy.heads, c.point].filter(Boolean))).map((point) => (
                    <button
                      key={point}
                      aria-pressed={c.point === point}
                      disabled={frozen}
                      onClick={() => setCopy(point, c.tags)}
                    >
                      {point}
                    </button>
                  ))}
                  {!readOnly && (
                    <button
                      className="cc-link"
                      disabled={frozen}
                      onClick={() => {
                        setCustom(c.point);
                        setWriting(!writing);
                      }}
                    >
                      {writing ? '收起' : '自己写'}
                    </button>
                  )}
                </Chips>
                {writing && !readOnly && (
                  <form
                    className="cc-inline"
                    onSubmit={(e) => {
                      e.preventDefault();
                      adoptCustom();
                    }}
                  >
                    <input
                      maxLength={48}
                      aria-label="自定义主图文案"
                      onBlur={adoptCustom}
                      value={custom}
                      onChange={(e) => setCustom(e.target.value)}
                      autoFocus
                    />
                  </form>
                )}
                <h3>
                  功能标签 <small>最多 3 个</small>
                </h3>
                <Chips>
                  {Array.from(new Set<string>([...c.copy.tags, ...c.tags])).map((tag) => (
                    <button
                      key={tag}
                      aria-pressed={c.tags.includes(tag)}
                      disabled={frozen || (!c.tags.includes(tag) && c.tags.length >= 3)}
                      onClick={() =>
                        setCopy(
                          c.point,
                          c.tags.includes(tag) ? c.tags.filter((v: string) => v !== tag) : [...c.tags, tag],
                        )
                      }
                    >
                      {tag}
                    </button>
                  ))}
                  {!c.copy.tags.length && !c.tags.length && <small>暂无功能标签</small>}
                </Chips>
                {!readOnly && (
                  <>
                    <h3>本条排版覆盖</h3>
                    {styleOpen && (
                      <LayoutExamples
                        strategy={strategy}
                        chosen={layout}
                        defaultLayout={shopLayout}
                        disabled={frozen}
                        select={setLayout}
                      />
                    )}
                    <div className="hero-link-options">
                      <label>
                        排版
                        <select aria-label="排版" value={layout} disabled={frozen} onChange={(e) => setLayout(e.target.value)}>
                          <option value="">跟随店铺（{layoutName}）</option>
                          {Object.entries(heroLayoutNames).map(([key, name]) => (
                            <option key={key} value={key}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        策略
                        <select aria-label="策略" value={strategy} disabled={frozen} onChange={(e) => setStrategy(e.target.value)}>
                          {Object.entries(heroStrategyNames).map(([key, name]) => (
                            <option key={key} value={key}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    {scene && !detail.heroSceneReady && <p>先生成场景底图。现在出图会使用主题渐变。</p>}
                  </>
                )}
              </div>
            </details>
          )}
          {pick && !readOnly && (
            <>
              <div className="cc-line">
                <h3>挑一张</h3>
                <button onClick={()=>preview(c.covers.map((v:Cover,i:number)=>({image:v.image,label:'候选主图 '+(i+1)})))}>
                  放大对比
                </button>
              </div>
              <div className="cc-candidates">
                {c.covers.map((v: Cover, i: number) => (
                  <button
                    key={v.image}
                    data-testid={'hero-candidate-' + i}
                    disabled={frozen}
                    onClick={() =>
                      run('选定主图', async () => {
                        await action('hero.select', { image: v.image });
                        setPick(false);
                      })
                    }
                  >
                    <ImageAsset image={v.image} label={'第 ' + (i + 1) + ' 张主图'} />
                    <small>第 {i + 1} 张</small>
                  </button>
                ))}
                <button className="cc-link" onClick={() => setPick(false)}>
                  都不要
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
function moveElement<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
function dataOf(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
}
function Details(p: PaneProps) {
  const { ai } = useCommerceRole();
  const { detail, frozen, readOnly, action, run, preview } = p,
    c = detail.content;
  const rows: DetailImage[] = c.details,
    enabled = rows.filter((d) => d.enabled),
    missing: string[] = detail.review.missingDetails || [],
    required: string[] = detail.review.requiredDetails || [];
  const [scope, setScope] = useState<'all' | 'missing' | null>(null),
    [plan, setPlan] = useState<PlanRow[]>([]);
  const [replacing, setReplacing] = useState(''),
    [scene, setScene] = useState(''),
    [replaceCompare, setReplaceCompare] = useState(false);
  const sharedPurposes = new Set<string>(detail.reuseStats?.sharedDetailPurposes ?? []);
  const [uploading, setUploading] = useState(false),
    [purpose, setPurpose] = useState(''),
    [file, setFile] = useState<File | null>(null);
  const drag = useRef<number | null>(null);
  const openPlan = (mode: 'all' | 'missing', focus?:string) =>
    run('正在整理图单…', async () => {
      const r = await action('detail.plan', { scope: mode });
      const list = r.content.outline as PlanRow[];
      const chosen = focus ? list.filter(row=>row.purpose===focus) : list;
      if(focus && !chosen.length) throw Error('该用途暂时无法补图，请检查商品参数及店铺清单');
      setPlan(chosen);
      setScope(mode);
    });
  const readyPlan = plan.filter((r) => !r.missing);
  const planned = readyPlan.length;
  const localPlanCount = readyPlan.filter((r) => r.key === 'comparison' || r.key === 'dimensions').length;
  const reusedPlanCount = readyPlan.filter(
    (r) => r.key !== 'comparison' && r.key !== 'dimensions' && sharedPurposes.has(r.purpose),
  ).length;
  const billedPlanCount = Math.max(0, planned - localPlanCount - reusedPlanCount);
  const freePlanCount = localPlanCount + reusedPlanCount;
  const overLimit =
    enabled.length + plan.filter((r) => !r.missing && !enabled.some((d) => d.purpose === r.purpose)).length >
    8;
  const persistOrder = (ordered: DetailImage[], on: string[]) =>
    run('正在更新详情图…', () => action('detail.order', { ids: ordered.map((r) => r.id), enabled: on }));
  const move = (from: number, to: number) =>
    persistOrder(
      moveElement(rows, from, to),
      enabled.map((r) => r.id),
    );
  const updateRow = (i: number, key: 'scene' | 'text', value: string) =>
    setPlan((rows) => rows.map((r, n) => (n === i ? { ...r, [key]: value } : r)));
  const propose = (row: DetailImage) =>
    run('正在准备替换画面…', async () => {
      const r = await action('detail.describe', { id: row.id });
      setReplacing(row.id);
      setScene(r.content.replacement.scene);
    });
  const rep = c.replacement?.detailId === replacing ? c.replacement : null;
  const newImages: string[] = detail.newLibraryImages ?? [];
  const upload = (name:string) => { setFile(null);setPurpose(name);setUploading(true); };
  const byPurpose = (row:DetailImage) => {
    const index = required.indexOf(row.purpose);
    return index<0 ? required.length : index;
  };
  const ordered = [...rows].sort((a,b)=>byPurpose(a)-byPurpose(b));
  const gallery = enabled.map((r,i)=>({image:r.image,label:'详情图 '+(i+1)+' · '+r.purpose,warning:r.warning}));
  const missingSlots = missing.filter(name=>!enabled.some(r=>r.purpose===name));
  const incomplete = missing.filter(name=>!missingSlots.includes(name));
  return (
    <>
      {!readOnly && <AiNotice capability={ai.planner ? 'image' : 'planner'} />}
      {!readOnly && newImages.length > 0 && !detail.preparation && (
        <div className="cc-notice" data-testid="new-library-details">
          <div className="cc-line">
            <span>商品库里有 {newImages.length} 张新的详情图</span>
            <span className="cc-new-thumbs">
              {newImages.slice(0, 6).map((hash) => <img key={hash} src={assetUrl(hash)} alt="商品库新的详情图" />)}
            </span>
          </div>
          <div className="cc-line">
            <button disabled={frozen} onClick={() => run('正在添加详情图…',
              () => action('detail.library.add', {images: newImages}))}>加进来</button>
            <button disabled={frozen} onClick={() => run('正在更新…',
              () => action('detail.library.dismiss', {images: newImages}))}>不用了</button>
          </div>
        </div>
      )}
      <div className="cc-line">
        <span>
          已启用 {enabled.length} / 8 张 <small>· 拖动排序</small>
        </span>
        <div className="cc-line">
          <button disabled={!enabled.length} onClick={()=>preview(gallery)}>预览启用图</button>
          {!readOnly && <button disabled={frozen || ordered.every((row,i)=>row===rows[i])}
            onClick={()=>persistOrder(ordered, enabled.map(row=>row.id))}>按店铺清单排序</button>}
        </div>
        {!readOnly && (
          <div>
            <button disabled={frozen || enabled.length >= 8} onClick={()=>upload('')}>＋ 自己上传</button>{' '}
            <button className="cc-primary" disabled={frozen || !ai.planner} onClick={() => openPlan('all')}>
              {ai.planner ? 'AI 按白底图和参数生成一组' : 'AI 未配置'}
            </button>
          </div>
        )}
      </div>
      {!!required.length && <div className="cc-line">
        <small>清单已配图 {required.filter(item => enabled.some(row => row.purpose === item) && !missing.includes(item)).length} / {required.length} 项</small>
        <Link href="/cockpit/store-config?tab=details">查看店铺清单</Link>
      </div>}
      {!!incomplete.length && <div className="cc-notice warn">
        <span>{incomplete.join('、')}已有图片，商品参数仍待核实</span>
        {!readOnly && <button disabled={frozen} onClick={()=>p.inspect(detail.spec.mains[0])}>核对参数</button>}
      </div>}
      {!!missingSlots.length && !scope && <section className="cc-slots" aria-label="待补图片">
        <div className="cc-line">
          <strong>待补 {missingSlots.length} 张</strong>
          {!readOnly && <button disabled={frozen || !ai.planner || enabled.length>=8} onClick={()=>openPlan('missing')}>
            {ai.planner ? '列出缺图图单' : 'AI 未配置'}
          </button>}
        </div>
        {enabled.length>=8 && <small>位置已满。需要补图时，请先取消启用不需要的图片。</small>}
        <div className="cc-slot-items">
          {missingSlots.map(name=>{
            const off = rows.find(d=>d.purpose===name && !d.enabled);
            const full = enabled.length>=8 || frozen;
            return <div key={name}>
              <span>{name}</span>
              {!readOnly && <span>
                {off ? <button disabled={full} onClick={()=>persistOrder(rows,[...enabled.map(r=>r.id),off.id])}>
                  启用已有图</button> :
                  <button disabled={full || !ai.planner} onClick={()=>openPlan('missing',name)}>只补这张</button>}
                <button disabled={full} onClick={()=>upload(name)}>上传</button>
              </span>}
            </div>;
          })}
        </div>
      </section>}
      {scope && !readOnly && (
        <section className="cc-outline">
          <div className="cc-line">
            <b>图单</b>
            <small>AI 根据商品参数和图片提炼核心卖点。可修改场景和图上文案，确认后再出图。</small>
            <Segmented label="出图范围" value={scope} onChange={openPlan} disabled={frozen || !ai.planner}
              options={[{ value: 'missing', label: '只补缺的' }, { value: 'all', label: '整组重出' }]} />
          </div>
          {plan.map((r, i) => (
            <div className="cc-plan-row" key={r.purpose}>
              <strong>
                {i + 1}. {r.purpose}{' '}
                <small className="badge">
                  {r.key === 'comparison' || r.key === 'dimensions'
                    ? '本地排版 · 0 消耗'
                    : sharedPurposes.has(r.purpose)
                      ? '跨店复用 · 0 消耗'
                      : 'AI 生图 · 1 张'}
                </small>
              </strong>
              <label>
                画面
                <input
                  value={r.scene}
                  readOnly={r.key==='comparison' || r.key==='dimensions'}
                  maxLength={300}
                  disabled={frozen}
                  onChange={(e) => updateRow(i, 'scene', e.target.value)}
                />
              </label>
              <label>
                图上写
                <input
                  value={r.text}
                  readOnly={r.key==='comparison' || r.key==='dimensions'}
                  maxLength={100}
                  disabled={frozen}
                  onChange={(e) => updateRow(i, 'text', e.target.value)}
                />
              </label>
              <div className="cc-line">
                <small className={r.missing ? 'cc-flag' : ''}>
                  {r.missing ? '缺材料：' + r.missing : (r.key==='comparison'||r.key==='dimensions'?'按已确认的参数排版，修改请到商品库 · ':'依据　') + r.basis}
                </small>
                <span>
                  <button
                    aria-label={'上移' + r.purpose}
                    disabled={frozen || !i}
                    onClick={() => setPlan(moveElement(plan, i, i - 1))}
                  >
                    ↑
                  </button>{' '}
                  <button
                    aria-label={'下移' + r.purpose}
                    disabled={frozen || i === plan.length - 1}
                    onClick={() => setPlan(moveElement(plan, i, i + 1))}
                  >
                    ↓
                  </button>{' '}
                  <button
                    disabled={frozen}
                    aria-label={'移除' + r.purpose}
                    onClick={() => setPlan(plan.filter((_, j) => j !== i))}
                  >
                    移除
                  </button>
                </span>
              </div>
            </div>
          ))}
          {!plan.length && <p className="cc-empty">现有图片已讲全</p>}
          {overLimit && (
            <p role="alert" className="cc-flag">
              主图和详情图最多 9 张，请减少图单或取消启用部分图片。
            </p>
          )}
          <div className="cc-actions">
            <button
              className="cc-primary"
              disabled={frozen || !ai.planner || (billedPlanCount > 0 && !ai.image) || !planned || overLimit}
              onClick={() =>
                run(
                  billedPlanCount === 0
                    ? `正在免费装配 ${planned} 张详情图…`
                    : `正在生成详情图（AI 生图 ${billedPlanCount} 张）…`,
                  async () => {
                    await action('detail.generate', {
                      rows: plan.map(({ purpose, scene, text }) => ({ purpose, scene, text })),
                    });
                    setScope(null);
                  },
                )
              }
            >
              {billedPlanCount === 0
                ? `确认装配（0 生图消耗 · 免费 ${planned} 张）`
                : freePlanCount > 0
                  ? `确认生成（AI 生图 ${billedPlanCount} 张 · 免费 ${freePlanCount} 张）`
                  : `确认生成（预计 AI 生图 ${billedPlanCount} 张）`}
            </button>
            <button disabled={frozen} onClick={() => setScope(null)}>
              取消
            </button>
          </div>
        </section>
      )}
      {!rows.length && <div className="cc-empty">还没有详情图</div>}
      <div className="cc-detail-grid">
        {rows.map((r, i) => (
          <article
            className={'cc-detail-card' + (r.enabled ? '' : ' off')}
            key={r.id}
            draggable={!frozen}
            onDragStart={(e) => {
              drag.current = i;
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', r.id);
            }}
            onDragEnd={() => {
              drag.current = null;
            }}
            onDragOver={(e) => {
              if (!frozen && drag.current !== null) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (!frozen && drag.current !== null && drag.current !== i) void move(drag.current, i);
              drag.current = null;
            }}
          >
            <button
              className="cc-photo"
              aria-label={'查看详情图 ' + (i + 1)}
              onClick={() =>
                preview(
                  rows.map((d, j) => ({ image: d.image, label: '详情图 ' + (j + 1) + ' · ' + d.purpose })),
                  i,
                )
              }
            >
              <ImageAsset image={r.image} label={'详情图 ' + (i + 1)} />
            </button>
            <div>
              <label>
                <input
                  type="checkbox"
                  checked={r.enabled}
                  disabled={frozen || (!r.enabled && enabled.length >= 8)}
                  onChange={() =>
                    persistOrder(
                      rows,
                      r.enabled
                        ? enabled.filter((e) => e.id !== r.id).map((e) => e.id)
                        : [...enabled.map((e) => e.id), r.id],
                    )
                  }
                />
                启用
              </label>{' '}
              <strong>{r.enabled && (enabled.indexOf(r)+1)+'. '}{r.purpose}</strong>{' '}
              {detail.review.hero?.image === r.image && <small className="cc-hero-badge">封面主图</small>}{' '}
              {required.includes(r.purpose) && <small className="badge">店铺清单{r.enabled ? '' : ' · 未启用'}</small>}
            </div>
            {r.warning && <small className="cc-flag">{r.warning}</small>}
            {!readOnly && (
              <div className="cc-card-actions">
                <button
                  data-testid={'detail-as-hero-' + i}
                  disabled={frozen || detail.review.hero?.image === r.image}
                  onClick={() => run('正在设为封面主图…', () => action('hero.fromDetail', { id: r.id }))}
                >
                  {detail.review.hero?.image === r.image ? '当前主图 ✓' : '设为主图'}
                </button>
                {c.replacement?.detailId===r.id && c.replacement.candidates?.length>0 &&
                  <button disabled={frozen} onClick={()=>{setScene(c.replacement.scene);setReplacing(r.id);}}>查看候选</button>}
                <button disabled={frozen || !ai.planner || !ai.image} onClick={() => propose(r)}>
                  {ai.planner && ai.image ? 'AI 换这张' : 'AI 未配置'}
                </button>
                {r.previous && (
                  <button
                    disabled={frozen}
                    onClick={() => run('还原详情图', () => action('detail.restore', { id: r.id }))}
                  >
                    还原
                  </button>
                )}
                <button
                  disabled={frozen || !i}
                  aria-label={'上移第 ' + (i + 1) + ' 张详情图'}
                  onClick={() => move(i, i - 1)}
                >
                  ↑
                </button>
                <button
                  disabled={frozen || i === rows.length - 1}
                  aria-label={'下移第 ' + (i + 1) + ' 张详情图'}
                  onClick={() => move(i, i + 1)}
                >
                  ↓
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
      {rep && !readOnly && (
        <Drawer size="sm"
          footer={<div className="co-actions" style={{ justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
              <input
                type="checkbox"
                disabled={frozen}
                checked={replaceCompare}
                onChange={(e) => setReplaceCompare(e.target.checked)}
              />
              出 2 张对比
            </label>
            <Button
              className="cc-primary"
              disabled={frozen || !ai.planner || !ai.image || !!rep.missing || !scene.trim()}
              onClick={() =>
                run(`正在出 ${replaceCompare ? 2 : 1} 张…`, () =>
                  action('detail.replace', { id: replacing, scene, count: replaceCompare ? 2 : 1 }),
                )
              }
            >
              {`生成 ${replaceCompare ? 2 : 1} 张（消耗 ${replaceCompare ? 2 : 1} 张）`}
            </Button></div>}
          title={'AI 换这张 · ' + rows.find((d) => d.id === replacing)?.purpose}
          onClose={() => setReplacing('')}
        >
          <div className="cc-content cc-dialog-body">
            <Feedback {...p.feedback} />
            <label>
              画面描述
              <textarea rows={3} maxLength={300} value={scene} onChange={(e) => setScene(e.target.value)} />
            </label>
            <small className={rep.missing ? 'cc-flag' : ''}>{rep.missing || '依据　' + rep.basis}</small>

            <div className="cc-candidates">
              {rep.candidates.map((v: { image: string; warning: string }, i: number) => (
                <button
                  key={v.image}
                  disabled={frozen}
                  onClick={() =>
                    run('正在替换详情图…', async () => {
                      await action('detail.select', { id: replacing, image: v.image });
                      setReplacing('');
                    })
                  }
                >
                  <ImageAsset image={v.image} label={'第 ' + (i + 1) + ' 张候选'} />
                  <small>用第 {i + 1} 张</small>
                  {v.warning && <small className="cc-flag">{v.warning}</small>}
                </button>
              ))}
            </div>
          </div>
        </Drawer>
      )}
      {uploading && !readOnly && (
        <Dialog title="上传详情图" onClose={() => setUploading(false)}>
          <form
            className="cc-content cc-dialog-body"
            onSubmit={(e) => {
              e.preventDefault();
              if (!file || !purpose.trim()) return;
              void run('正在上传详情图…', async () => {
                if (file.size > 6 * 1024 * 1024) throw Error('请选择 6 MB 以内的图片');
                await action('detail.upload', { purpose: purpose.trim(), data: await dataOf(file) });
                setUploading(false);
              });
            }}
          >
            <Feedback {...p.feedback} />
            <label>
              图片主题
              <input
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                maxLength={60}
                list="cc-detail-purposes"
                required
              />
            </label>
            <datalist id="cc-detail-purposes">
              {missing.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </datalist>
            <label>
              图片
              <FilePicker data-testid="detail-upload" label="选择图片" aria-label="选择图片"
                accept="image/jpeg,image/png,image/webp" onFiles={(files) => setFile(files[0] || null)} />
            </label>
            <small>JPG、PNG 或 WebP · 最多 6 MB</small>
            <button className="cc-primary" disabled={frozen || !file || !purpose.trim()}>
              上传
            </button>
          </form>
        </Dialog>
      )}
    </>
  );
}
function TitleRepetition({title}:{title:string}) {
  const terms = title.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const seen = new Set<string>(), repeated = new Set<string>();
  for (const term of terms) {
    if (term.length < 2 || /^(?:and|with|for|of|to|in|the|or|on|de|para|con|sa|ng|[0-9]+)$/.test(term)) continue;
    if (seen.has(term)) repeated.add(term);
    seen.add(term);
  }
  return repeated.size ? <small className="cc-flag" role="status" data-testid="title-repetition">
    标题中有重复词，建议核对 {Array.from(repeated).join('、')}
  </small> : null;
}

function Titles(p: PaneProps) {
  const { ai } = useCommerceRole();
  const { detail, readOnly, frozen, action, run, inspect } = p,
    c = detail.content,
    r = detail.review;
  const [free, setFree] = useState(false),
    [request, setRequest] = useState(''),
    [custom, setCustom] = useState('');
  const drag = useRef<number | null>(null);
  const words: string[] = c.words;
  const compose = (next: string[]) => run('正在更新标题…', () => action('title.compose', { words: next }));
  const pending = detail.issues.find((i: Issue) => i.key === 'parameters');
  return (
    <>
      {!readOnly && <AiNotice capability="planner" />}
      {pending && (
        <div className="cc-notice warn">
          <span>{pending.message}</span>
          {!readOnly && <button onClick={() => inspect(pending.keys[0])}>打开资料卡</button>}
        </div>
      )}
      <div className="cc-title-preview">
        <div className="cc-line">
          <b>商品标题（SEO）</b>
          <small className={r.titleLength < 20 || r.titleLength > 100 ? 'cc-bad' : ''}>
            {r.titleLength} / 100 字符
          </small>
        </div>
        <small>含店铺前缀共 20–100 个字符，建议把核心搜索词放在前面。</small>
        <p data-testid="final-title">{r.title || '还没有标题'}</p>
        <TitleRepetition title={r.title||''}/>
      </div>
      <Segmented label="标题编辑方式" value={free ? 'free' : 'ai'} onChange={value => setFree(value === 'free')}
        options={[{ value: 'ai', label: 'AI 生成' }, { value: 'free', label: '自由组合' }]} />
      {free ? (
        <>
          <h3>
            拼好的词 <small>拖动排序，点 × 去掉</small>
          </h3>
          <div className="cc-wordline">
            {r.titlePrefix && <span title="标题以店铺名开头">{r.titlePrefix}</span>}
            {words.map((w, i) => (
              <span
                key={i}
                draggable={!frozen}
                onDragStart={(e) => {
                  drag.current = i;
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(i));
                }}
                onDragEnd={() => {
                  drag.current = null;
                }}
                onDragOver={(e) => {
                  if (!frozen && drag.current !== null) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!frozen && drag.current !== null && drag.current !== i)
                    void compose(moveElement(words, drag.current, i));
                  drag.current = null;
                }}
              >
                <span
                  tabIndex={readOnly ? -1 : 0}
                  title="按左右方向键调整顺序"
                  onKeyDown={(e) => {
                    const to = i + (e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0);
                    if (!frozen && to !== i && to >= 0 && to < words.length) {
                      e.preventDefault();
                      void compose(moveElement(words, i, to));
                    }
                  }}
                >
                  {w}
                </span>
                {!readOnly && (
                  <button
                    aria-label={'移除第 ' + (i + 1) + ' 个词 ' + w}
                    disabled={frozen}
                    onClick={() => compose(words.filter((_, idx) => idx !== i))}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
            {!words.length && <small>点下面的词加进来</small>}
          </div>
          {(
            [
              ['core', '核心词'],
              ['points', '特性'],
              ['features', '规格'],
              ['scenes', '场景'],
            ] as const
          ).map(([key, label]) => (
            <div className="cc-wordbank" key={key}>
              <b>{label}</b>
              <Chips>
                {(r.wordGroups?.[key] || []).map((w: string) => (
                  <button key={w} disabled={frozen} onClick={() => compose([...words, w])}>
                    {w}
                  </button>
                ))}
              </Chips>
            </div>
          ))}
          {!readOnly && (
            <form
              className="cc-inline"
              onSubmit={(e) => {
                e.preventDefault();
                const w = custom.trim();
                if (w)
                  void run('正在加词…', async () => {
                    await action('title.compose', { words: [...words, w] });
                    setCustom('');
                  });
              }}
            >
              <input
                aria-label="自己加词"
                placeholder="自己加一个词"
                value={custom}
                maxLength={150}
                onChange={(e) => setCustom(e.target.value)}
              />
              <button disabled={frozen || !custom.trim()}>加上</button>
            </form>
          )}
        </>
      ) : (
        <>
          <h3>选一个</h3>
          <div className="cc-titles">
            {c.choices.map((choice: { kind: string; text: string; unmet?: string[] }, i: number) => (
              <button
                key={choice.kind}
                disabled={frozen}
                aria-pressed={c.title === choice.text}
                data-testid={'title-candidate-' + i}
                onClick={() => run('正在选标题…', () => action('title.select', { kind: choice.kind }))}
              >
                <b>{choice.kind}</b>
                <span>{choice.text}</span>
                <small>{Array.from(choice.text).length} 字符</small>
                {!!choice.unmet?.length && <small className="cc-bad">未按要求 · {choice.unmet.join('，')}</small>}
              </button>
            ))}
          </div>
          {!readOnly && (
            <>
              <form
                className="cc-inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (frozen || !ai.planner) return;
                  void run('正在生成标题…', () => action('title.generate', { request: request.trim() }));
                }}
              >
                <input
                  maxLength={200}
                  aria-label="补一句标题要求"
                  placeholder="补一句要求，比如 Night Vision 放前面"
                  value={request}
                  onChange={(e) => setRequest(e.target.value)}
                />
                <button data-testid="title-more" disabled={frozen || !ai.planner}>
                  {!ai.planner ? 'AI 未配置' : !c.choices.length ? '生成 3 条' : '再来 3 条'}
                </button>
              </form>
              <button className="cc-link" onClick={() => setFree(true)}>
                在选中的这条上增删词 ›
              </button>
            </>
          )}
        </>
      )}
    </>
  );
}
function DescriptionAndTaxonomy(p: PaneProps) {
  const { detail, readOnly, frozen, action, run } = p;
  const role = useCommerceRole();
  const r = detail.review;
  const serverDesc: string = r.description || '';
  const [descText, setDescText] = useState(serverDesc);
  const [changeCat, setChangeCat] = useState(false);
  useEffect(() => {
    setDescText(serverDesc);
  }, [serverDesc, detail.revision]);
  const descDirty = descText.trim() !== serverDesc.trim();
  const descHasCjk = /[\u3400-\u9fff]/.test(descText);
  const descSourceLabel =
    r.descriptionSource === 'manual' || r.descriptionEdited
      ? '已手改'
      : r.descriptionSource === 'ai'
        ? 'AI 英文详情'
        : '自动模板';
  const catChoices: { id: number; path: string; confidence?: number }[] =
    r.category?.candidates?.length && !changeCat ? r.category.candidates : detail.content?.leaves || [];

  return (
    <div className="cc-stack">
      <section className="cc-block" aria-label="商品英文描述">
        <div className="cc-line">
          <h3>商品英文描述（上架正文）</h3>
          <small className={Array.from(descText).length > 3000 ? 'cc-bad' : ''}>
            {Array.from(descText).length} / 3000 字符 · {descSourceLabel}
          </small>
        </div>
        <small>上架时自动提交为 Shopee 图文详情正文首段，已按品类自动带出卖点、参数、配件与使用提醒。</small>
        {descHasCjk && (
          <small className="cc-cjk-warn">检测到正文含中文字符，菲律宾站点上架前请先改为英文或用 AI 重新生成。</small>
        )}
        <textarea
          aria-label="商品英文描述"
          data-testid="detail-description"
          rows={10}
          maxLength={3000}
          disabled={readOnly || frozen}
          value={descText}
          onChange={(e) => setDescText(e.target.value)}
          style={{ marginTop: 8, lineHeight: 1.5 }}
        />
        {!readOnly && (
          <div className="cc-line" style={{ marginTop: 8 }}>
            <button
              className="cc-primary"
              disabled={frozen || !descDirty || !descText.trim() || Array.from(descText).length > 3000}
              onClick={() => run('正在保存英文描述…', () => action('detail.description', { text: descText }))}
            >
              保存英文描述
            </button>
            <button
              data-testid="description-ai-generate"
              disabled={frozen || !role.ai.planner}
              onClick={() =>
                run('AI 正在生成英文详情描述（0 图片消耗）…', () =>
                  action('description.generate', { force: true, overwriteManual: true }),
                )
              }
            >
              {!role.ai.planner
                ? 'AI 未配置'
                : r.descriptionSource === 'ai'
                  ? 'AI 重写英文详情（0 图耗）'
                  : 'AI 生成英文详情（0 图耗）'}
            </button>
            {r.descriptionEdited && (
              <button
                className="cc-link"
                disabled={frozen}
                onClick={() => run('正在恢复自动英文描述…', () => action('detail.description', { text: '' }))}
              >
                恢复自动生成
              </button>
            )}
          </div>
        )}
      </section>

      <section className="cc-block" aria-label="菲律宾类目与必填属性">
        <div className="cc-line">
          <h3>菲律宾类目与必填属性</h3>
          {!readOnly && (
            <button disabled={frozen} onClick={() => run('正在读取类目…', () => action('category.refresh', {}))}>
              刷新平台类目
            </button>
          )}
        </div>
        <div className="cc-facts">
          <div className="cc-fact">
            <span>当前类目</span>
            <b>
              {r.category?.path || '待选择'}{' '}
              {r.category?.by === 'ai' ? (
                <small className="cc-good">AI 匹配 · {r.category.confidence}%</small>
              ) : r.category?.by === 'learned' ? (
                <small>同品类已确认</small>
              ) : null}{' '}
              {!readOnly && !!r.category?.id && (
                <button className="cc-link" disabled={frozen} onClick={() => setChangeCat(!changeCat)}>
                  {changeCat ? '收起类目列表' : '更换类目'}
                </button>
              )}
            </b>
          </div>
          {!readOnly && (!r.category?.id || changeCat) && (
            <div className="cc-fact">
              <span>选择类目</span>
              <select
                aria-label="选择菲律宾类目"
                data-testid="step3-category"
                value={r.category?.id ? String(r.category.id) : ''}
                disabled={frozen}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  if (id)
                    void run('正在更新类目…', async () => {
                      await action('category.select', { id });
                      setChangeCat(false);
                    });
                }}
              >
                <option value="">请选择菲律宾叶子类目</option>
                {catChoices.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.path}
                    {l.confidence != null ? `（${l.confidence}%）` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          {(r.requiredAttributes || []).map((a: any) => (
            <div className="cc-fact" key={a.key}>
              <span>{a.label}（必填）</span>
              {readOnly ? (
                <b>{a.value || '待确认'}</b>
              ) : a.options?.length ? (
                <select
                  aria-label={'选择' + a.label}
                  data-testid={'step3-attr-' + a.key}
                  value={a.value || ''}
                  disabled={frozen}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value) void run('正在保存' + a.label + '…', () => action('attribute.set', { key: a.key, value }));
                  }}
                >
                  <option value="">请选择{a.label}</option>
                  {a.options.map((o: string) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <form
                  className="cc-inline"
                  style={{ margin: 0 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const value = String(new FormData(e.currentTarget).get('value') || '').trim();
                    if (value) void run('正在保存' + a.label + '…', () => action('attribute.set', { key: a.key, value }));
                  }}
                >
                  <input
                    name="value"
                    required
                    maxLength={200}
                    aria-label={'填写' + a.label}
                    defaultValue={a.value || ''}
                    disabled={frozen}
                  />
                  <button disabled={frozen}>保存</button>
                </form>
              )}
            </div>
          ))}
          {!!r.category?.id && !(r.requiredAttributes || []).length && (
            <small className="cc-good">当前类目无额外必填属性 ✓</small>
          )}
        </div>
        {(r.optionalAttributes || []).length > 0 && (() => {
          const opts = r.optionalAttributes as any[];
          const filledCount = opts.filter((a) => !!a.value).length;
          const manualMap = detail.content?.values || {};
          return (
            <details className="cc-fold" data-testid="step3-optional-attrs">
              <summary>
                高频搜索属性（已自动回填 {filledCount} / {opts.length} 项，可微调）
              </summary>
              <div className="cc-opt-attr-grid">
                {opts.map((a) => {
                  const isManual = Boolean(manualMap[a.key]);
                  const selectedList: string[] = a.value
                    ? String(a.value)
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean)
                    : [];
                  const isMulti = (a.maxValues || 1) > 1;
                  return (
                    <div className="cc-opt-attr-row" key={a.key}>
                      <div className="cc-opt-attr-head">
                        <span>{a.label}</span>
                        {isManual && (
                          <span className="cc-opt-manual">
                            已手改
                            {!readOnly && (
                              <button
                                type="button"
                                className="cc-link"
                                disabled={frozen}
                                onClick={() =>
                                  run('正在恢复' + a.label + '自动值…', () =>
                                    action('attribute.set', { key: a.key, value: '' }),
                                  )
                                }
                              >
                                恢复自动
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                      {readOnly ? (
                        <b>{a.value || '未填'}</b>
                      ) : isMulti ? (
                        <div className="cc-opt-chips">
                          {(a.options || []).slice(0, 16).map((o: string) => {
                            const active = selectedList.includes(o);
                            return (
                              <button
                                key={o}
                                type="button"
                                aria-pressed={active}
                                disabled={frozen || (!active && selectedList.length >= (a.maxValues || 1))}
                                onClick={() => {
                                  const next = active
                                    ? selectedList.filter((v) => v !== o)
                                    : [...selectedList, o];
                                  void run('正在更新' + a.label + '…', () =>
                                    action('attribute.set', { key: a.key, value: next.join(', ') }),
                                  );
                                }}
                              >
                                {o}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <select
                          aria-label={'选择' + a.label}
                          data-testid={'step3-opt-attr-' + a.key}
                          value={a.value || ''}
                          disabled={frozen}
                          onChange={(e) =>
                            void run('正在更新' + a.label + '…', () =>
                              action('attribute.set', { key: a.key, value: e.target.value }),
                            )
                          }
                        >
                          <option value="">自动（默认/不填）</option>
                          {(a.options || []).map((o: string) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>
            </details>
          );
        })()}
      </section>
    </div>
  );
}

function RowsDialog({
  detail,
  products,
  close,
  go,
}: {
  detail: any;
  products: any[];
  close: () => void;
  go: (n: number) => void;
}) {
  const specGroups = buildSpecGroups(detail, products);
  const [groupId, setGroupId] = useState(specGroups[0]?.id || '');
  const activeGroup = specGroups.find((g) => g.id === groupId) || specGroups[0];
  const rows = activeGroup ? activeGroup.enabledRows : detail.grid.rows.filter((r: any) => r.enabled);
  const issues = detail.grid.issues as { keys: string[]; message: string }[];
  return (
    <Drawer size="lg" title="规格核对" onClose={close} footer={<div className="co-actions">
          <Button variant="outline"
            onClick={() => {
              close();
              go(1);
            }}
          >
            去调整规格与价格
          </Button>
        </div>}>
      <div className="cc-content cc-review-table">
        {specGroups.length > 1 && (
          <Segmented label={isMatrixLink(detail) ? '款式' : '商品型号'} value={activeGroup?.id || ''} onChange={setGroupId}
            options={specGroups.map((g) => ({
              value: g.id,
              label: isMatrixLink(detail) ? g.label : g.shortLabel,
              count: g.enabledRows.length,
            }))} />
        )}
        {detail.summary.original.length === 1 && <p>原价（全部规格） {cash(detail.summary.original[0])}</p>}
        <div className="cc-table-wrap">
          <table>
            <thead>
              <tr>
                {['规格图', '规格', ...(detail.summary.original.length > 1 ? ['原价'] : []), detail.summary.atOriginal?'建议折扣价':'折扣价', '到手价', detail.summary.atOriginal?'建议折扣利润率':'利润率', '用券后利润率', '库存'].map((t) => (
                  <th key={t} scope="col">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r: any) => {
                const problems = issues.filter((i) => i.keys.includes(r.key));
                return (
                  <tr key={r.key} className={problems.length ? 'cc-invalid' : ''}>
                    <td>
                      <ImageAsset image={r.image} label="规格图" />
                    </td>
                    <th scope="row">
                      {r.options.join(' / ') ||
                        activeGroup?.shortLabel ||
                        detail.name}
                      {r.placeholder && <small>0库存占位</small>}
                      {problems.length > 0 && (
                        <small className="cc-bad">{problems.map((i) => i.message).join('、')}</small>
                      )}
                    </th>
                    {detail.summary.original.length > 1 && <td>{cash(r.original)}</td>}
                    <td>{cash(r.promo)}</td>
                    <td>{cash(r.final)}</td>
                    <td className={!r.placeholder && r.margin < 0 ? 'cc-bad' : ''}>{r.placeholder ? '占位' : r.margin == null ? '—' : pct(r.margin)}</td>
                    <td className={!r.placeholder && r.marginAfter < 0 ? 'cc-bad' : ''}>
                      {r.placeholder ? '占位' : r.marginAfter == null ? '—' : pct(r.marginAfter)}
                    </td>
                    <td>{r.placeholder ? '0（占位）' : r.stock}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <p className="cc-empty">该主商品还没有在卖的规格</p>}
        </div>

      </div>
    </Drawer>
  );
}
function Review(p: PaneProps) {
  const { detail: d, readOnly, frozen, action, run, go, preview, products, inspect } = p,
    r = d.review,
    s = d.summary;
  const role = useCommerceRole(),
    [matrix, setMatrix] = useState(false),
    [changeCat, setChangeCat] = useState(false),
    [showDesc, setShowDesc] = useState(false);
  const issues: Issue[] = d.issues;
  const rows = d.grid.rows.filter((v: any) => v.enabled);
  const selectCat = (items: { id: number; path: string; confidence?: number }[]) => (
    <select
      aria-label="选择菲律宾类目"
      data-testid="review-category"
      value=""
      disabled={frozen}
      onChange={(e) => {
        const id = Number(e.target.value);
        if (id)
          void run('正在更新类目…', async () => {
            await action('category.select', { id });
            setChangeCat(false);
          });
      }}
    >
      <option value="">请选择类目</option>
      {items.map((l) => (
        <option key={l.id} value={l.id}>
          {l.path}
          {l.confidence != null ? '（' + l.confidence + '%）' : ''}
        </option>
      ))}
    </select>
  );
  function remedy(i: Issue) {
    if (i.key === 'shopVouchers')
      return <button onClick={() => void p.refresh()}>重新读取店铺券</button>;
    if (readOnly) return null;
    if (i.key==='market')return <button disabled={frozen} onClick={()=>void p.refresh()}>刷新店铺资料</button>;
    if (i.key==='image'){
      const row=rows.find((row:any)=>i.keys?.includes(row.key));
      if(row)return <button disabled={frozen} onClick={()=>inspect(row.main,'image')}>补商品图</button>;
    }
    if (i.key === 'categoryRefresh')
      return (
        <button disabled={frozen} onClick={() => run('正在读取类目…', () => action('category.refresh', {}))}>
          重读菲律宾类目
        </button>
      );
    if (i.key === 'category' || i.key === 'categoryTree')
      return selectCat(r.category.candidates.length ? r.category.candidates : d.content.leaves);
    const attr = r.requiredAttributes.find((a: any) => a.key === i.key);
    if (attr && !attr.options.length)
      return (
        <form
          className="cc-inline"
          onSubmit={(e) => {
            e.preventDefault();
            const value = String(new FormData(e.currentTarget).get('value') || '').trim();
            if (value)
              void run('正在补' + attr.label + '…', () => action('attribute.set', { key: attr.key, value }));
          }}
        >
          <input
            name="value"
            required
            maxLength={200}
            aria-label={'填写' + attr.label}
            defaultValue={attr.value || ''}
            disabled={frozen}
          />
          <button disabled={frozen}>确认</button>
        </form>
      );
    if (attr)
      return (
        <select
          aria-label={'选择' + attr.label}
          data-testid={'review-attr-' + attr.key}
          value={attr.value || ''}
          disabled={frozen}
          onChange={(e) => {
            const value = e.target.value;
            if (value)
              void run('正在补' + attr.label + '…', () => action('attribute.set', { key: attr.key, value }));
          }}
        >
          <option value="">请选择{attr.label}</option>
          {attr.options.map((o: string) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    if (i.key === 'discount' || i.key === 'campaign')
      return (
        <button disabled={frozen} onClick={() => (p.onOpenActivity ? p.onOpenActivity() : go(4))}>
          调整活动
        </button>
      );
    const affected = rows.find((row: any) => i.keys?.includes(row.key)),
      components = affected ? [affected.main, ...affected.parts] : [];
    const id =
      i.key === 'parameters'
        ? i.keys?.[0]
        : i.key === 'code'
          ? components.find((id: string) => !products.find((p) => p.id === id)?.code)
          : undefined;
    if (id)
      return (
        <button data-testid={'review-product-' + id} disabled={frozen} onClick={() => inspect(id)}>
          {i.action}
        </button>
      );
    if (i.key === 'white' && i.keys?.[0])
      return i.action === '补商品图' ? <button disabled={frozen} onClick={() => inspect(i.keys![0], 'image')}>补商品图</button> : !role.ai.cutout ? (
        <AiNotice capability="cutout" />
      ) : (
        <button
          disabled={frozen}
          onClick={() =>
            run('正在抠白底…', () => p.save('/products/' + encodeURIComponent(i.keys![0]) + '/white', 'POST'))
          }
        >
          一键抠白底
        </button>
      );
    if (['image', 'cost', 'weight'].includes(i.key)) {
      const fieldMissing = (q: any) =>
        i.key === 'weight'
          ? !(q.weight > 0)
          : i.key === 'cost'
            ? q.cost == null || ((q.type === '主商品' || d.spec.mains.includes(q.id)) && q.packFee == null)
            : !(q.visualReady ?? q.assets.some((a: any) => a.group==='白底图'));
      const productId = (
        components.length ? components : rows.flatMap((row: any) => [row.main, ...row.parts])
      ).find((id: string) => {
        const q = products.find((p) => p.id === id);
        return q && fieldMissing(q);
      });
      if (productId)
        return (
          <button disabled={frozen} onClick={() => inspect(productId, i.key === 'image' ? 'image' : 'edit')}>
            {i.action}
          </button>
        );
    }
    return (
      <button disabled={frozen} onClick={() => go(stepNames[i.step] || 1)}>
        {i.action || '去处理'}
      </button>
    );
  }
  // Group checks by the operator's next action. Keep the server's original blocking
  // issues and loss confirmation rules intact, including any unknown checks.
  const byId=new Map(products.map(product=>[product.id,product]));
  const productName=(id:string)=>byId.get(id)?.name||id;
  const isMemory=(id:string)=>{
    const item=byId.get(id);
    return item&&/内存卡|memory card|micro sd/i.test([item.name,item.category,item.family].join(' '));
  };
  const conflicts=rows.filter((row:any)=>new Set(row.parts).size!==row.parts.length||row.parts.filter(isMemory).length>1);
  const [selection,setSelection]=useState<{revision:number;keys:string[]}|null>(null);
  const chosen=selection&&selection.revision===d.revision?selection.keys:[];
  const has=(key:string)=>issues.some(i=>i.key===key);
  const affected=(i:Issue)=>rows.filter((row:any)=>i.keys?.includes(row.key));
  const fields=new Map<string,Set<string>>();
  const missing=(id:string,label:string)=>{
    if(!fields.has(id))fields.set(id,new Set());
    fields.get(id)!.add(label);
  };
  const handled=new Set<Issue>();
  for(const i of issues){
    if(!['image','cost','code','weight','parameters'].includes(i.key))continue;
    const ids:string[]=i.key==='parameters'?i.keys||[]:(i.key==='weight'?rows:affected(i)).flatMap((row:any)=>[row.main,...row.parts]);
    for(const id of new Set(ids)){
      const item=byId.get(id);
      if(!item)continue;
      const problems:string[]=[];
      if(i.key==='image'&&!(item.visualReady ?? item.assets?.some((a:any)=>a.group==='白底图')))problems.push('商品图');
      if(i.key==='code'&&!item.code)problems.push('编码');
      if(i.key==='parameters')problems.push('参数');
      if(i.key==='weight'&&!(item.weight>0))problems.push('重量');
      if(i.key==='cost'){
        if(item.cost==null)problems.push('成本');
        if((item.type==='主商品'||d.spec.mains.includes(item.id))&&item.packFee==null)problems.push('打包费');
      }
      if(problems.length)handled.add(i);
      problems.forEach(label=>missing(id,label));
    }
  }
  const pricing=issues.filter(i=>['depth','loss','stock','marketRatio'].includes(i.key));
  const priceRows=new Set(pricing.flatMap(i=>i.keys||[]));
  const priceNotes=[
    has('depth')&&'折扣价不符合要求',has('stock')&&'缺库存',has('loss')&&'亏本待确认'
  ].filter(Boolean).join('、');
  const remaining=issues.filter(i=>!handled.has(i)&&!pricing.includes(i));
  const attributes=remaining.filter(i=>['category','categoryTree','categoryRefresh'].includes(i.key)||r.requiredAttributes.some((a:any)=>a.key===i.key));
  const rest=remaining.filter(i=>!attributes.includes(i));
  const sections=new Map<string,Issue[]>();
  for(const issue of rest){
    const key=['spec','price','hero','detail','title','activity'].includes(issue.step)?issue.step:issue.key;
    if(!sections.has(key))sections.set(key,[]);
    sections.get(key)!.push(issue);
  }
  const canRemove=chosen.length>0&&chosen.length<rows.length;
  const removeChosen=()=>run('正在更新套餐…',async()=>{
    if(!canRemove||selection?.revision!==d.revision)return;
    await p.save('/links/'+encodeURIComponent(d.id)+'/row','POST',{
      revision:d.revision,action:'editMany',rows:chosen.map(key=>({key,fields:{enabled:false}}))
    });
    setSelection(null);
  });
  const blockingIssues = issues.filter((i: any) => i.blocking !== false);
  const reminderIssues = issues.filter((i: any) => i.blocking === false);
  const tasks=<section className="cc-tasks" aria-label="上架待办">
    <h3>{blockingIssues.length?'上架前必须处理':'必须项已通过'}</h3>
    {conflicts.length>0&&<div className="cc-task cc-task-first">
      <div><strong>核对 {conflicts.length} 个重复搭配</strong>
        <small>同一套餐里有重复配件或多张内存卡。先确认要卖哪些，再补图和定价。</small></div>
      <button className="cc-primary" data-testid="review-duplicates" onClick={()=>setSelection({revision:d.revision,keys:[]})}>查看套餐</button>
    </div>}
    {selection&&<Drawer size="md" title="核对重复搭配" busy={!!p.feedback.busy} onClose={()=>setSelection(null)}
      footer={<div className="cc-line">
        <Button variant="outline" disabled={!!p.feedback.busy} onClick={()=>setSelection(null)}>返回</Button>
        {!readOnly&&<Button disabled={frozen||!canRemove} onClick={()=>void removeChosen()}>从草稿取消所选 {chosen.length} 个套餐</Button>}
      </div>}>
      <p>勾选不打算卖的套餐，其他套餐保持不变。</p>
      {p.feedback.error&&<p role="alert">{p.feedback.error}</p>}
      {selection.revision!==d.revision&&<p role="status">内容已更新，请重新勾选。</p>}
      {!readOnly&&<label className="cc-check"><input type="checkbox" disabled={frozen} checked={chosen.length===conflicts.length&&!!chosen.length}
        onChange={e=>setSelection({revision:d.revision,keys:e.target.checked?conflicts.map((row:any)=>row.key):[]})}/>全选重复搭配</label>}
      {chosen.length===rows.length&&<p role="alert">请至少保留一个套餐。</p>}
      {Array.from(new Set<string>(conflicts.map((row:any)=>row.main))).map(id=><section className="cc-duplicate-set" key={id}>
        <h3>{productName(id)}</h3>
        {conflicts.filter((row:any)=>row.main===id).map((row:any)=>{
          const parts=Array.from(new Set<string>(row.parts)).map(pid=>{
            const count=row.parts.filter((part:string)=>part===pid).length;
            return productName(pid)+(count>1?' × '+count:'');
          });
          return <label className="cc-check" key={row.key}>
            {!readOnly&&<input type="checkbox" checked={chosen.includes(row.key)} disabled={frozen} onChange={e=>setSelection({
              revision:d.revision,keys:e.target.checked?[...chosen,row.key]:chosen.filter(key=>key!==row.key)
            })}/>}
            <span>{parts.join(' + ')}<small>{row.options.join(' / ')}</small></span>
          </label>
        })}
      </section>)}
    </Drawer>}
    {fields.size>0&&<details className="cc-task-set" open={!conflicts.length}>
      <summary>补齐 {fields.size} 件商品的资料</summary>
      {Array.from(fields,([id,items])=><div className="cc-task" key={id}>
        <div><strong>{productName(id)}</strong><small>待补或确认　{[...items].join('、')}</small></div>
        {!readOnly&&<div className="cc-line">
          {items.has('商品图')&&<button disabled={frozen} onClick={()=>inspect(id,'image')}>补商品图</button>}
          {[...items].some(v=>!['商品图','参数'].includes(v))&&<button disabled={frozen} onClick={()=>inspect(id,'edit')}>补资料</button>}
          {items.has('参数')&&<button disabled={frozen} onClick={()=>inspect(id)}>核对参数</button>}
        </div>}
      </div>)}
    </details>}
    {attributes.length>0&&<details open className="cc-task-set">
      <summary>确认类目和必填信息</summary>
      {attributes.map((i,n)=><div className="cc-task" key={i.key+n}>
        <span>{r.requiredAttributes.find((a:any)=>a.key===i.key)?.label||i.message}</span>{remedy(i)}
      </div>)}
    </details>}
    {pricing.length>0&&<div className="cc-task" data-testid="review-pricing">
      <div><strong>{priceRows.size?'核对 '+priceRows.size+' 个规格的价格和库存':'核对价格区间'}</strong><small>{has('cost')?'先补成本和打包费，再核价。':priceNotes}</small>{pricing.filter(i=>i.key==='marketRatio').map(i=><small key={i.message}>{i.message}</small>)}</div>
      <button disabled={frozen} onClick={()=>go(1)}>去核价</button>
    </div>}
    {Array.from(sections,([id,list])=>{
      const unique=Array.from(new Map(list.map(i=>[i.key+'-'+i.message,i])).values());
      return <div key={id} className="cc-task-group">
        {unique.map((i,n)=><div className="cc-task" key={n}>
          <span>{i.key==='image'?'套餐缺少规格图，请核对商品图片':i.message}</span>{remedy(i)}
        </div>)}
      </div>
    })}
  </section>;
  const enabledDetails: DetailImage[] = d.content.details.filter((v: DetailImage) => v.enabled);
  const gallery: GalleryItem[] = r.images.map((image: string, i: number) => {
    if (r.hero && i === 0) return { image, label: '主图' };
    const n = i - (r.hero ? 1 : 0),
      selected = enabledDetails[n];
    return {
      image,
      label: '详情图 ' + (n + 1) + (selected?.purpose ? ' · ' + selected.purpose : ''),
      warning: selected?.warning,
    };
  });
  const facts = (label: string, text: ReactNode) => (
    <div className="cc-fact">
      <span>{label}</span>
      <b>{text}</b>
    </div>
  );
  const clickable = (label: string, id: string, text: ReactNode) => (
    <button data-testid={'review-row-' + id} className="cc-fact click" onClick={() => setMatrix(true)}>
      <span>{label}</span>
      <b>{text}</b>
      <small>逐个看 ›</small>
    </button>
  );
  return (
    <>
      {d.preparation?<div className="cc-notice" role="status">
        {d.preparation.state==='pending'?'正在准备图文，完成后自动检查。':d.preparation.error||'图文准备失败'}
        <button onClick={()=>go(0)}>查看准备进度</button>
      </div>:blockingIssues.length||conflicts.length ? tasks : !d.voucherReadError && <div className="cc-notice good">必须项检查已通过（目标店铺：{d.targetShopName || role.shopName}）</div>}
      {reminderIssues.length > 0 && (
        <details className="cc-reminders" open><summary>资料提醒 · {reminderIssues.length} 项（不阻断上架）</summary>
          {reminderIssues.map((i: any, idx: number) => (
            <span key={i.key + idx}>
              {i.message}
            </span>
          ))}
        </details>
      )}
      {s.marginAfter?.[0]<0&&<div className="cc-notice bad">有 {rows.filter((row:any)=>row.marginAfter!=null&&row.marginAfter<0).length} 个规格券后亏本，最低利润率 {pct(s.marginAfter[0])}
        <button onClick={()=>go(1)}>核对价格</button></div>}
      {d.voucherReadError && !issues.some(i => i.key === 'shopVouchers') && (
        <div className="cc-notice bad" role="alert">
          {d.voucherReadError} <button onClick={() => void p.refresh()}>重新读取店铺券</button>
        </div>
      )}
      {d.warnings?.length > 0 && (
        <details className="cc-reminders"><summary>查看价格提醒（不影响上架）</summary>
          {d.warnings.map((w: any) => (
            <span key={w.code}>
              {w.keys.length} 个规格 · {w.message}
            </span>
          ))}
        </details>
      )}
      <div className="cc-facts">
        {facts('目标店铺', `${d.targetShopName || role.shopName}（${d.targetShopId || role.shopId}）`)}
        {d.shopMatch && d.shopMatch.listingAction !== 'unsynced' && facts(
          '店铺匹配',
          d.shopMatch.matchedItemId
            ? `${d.shopMatch.actionLabel} · 已有链接 #${d.shopMatch.matchedItemId}（${d.shopMatch.onSaleModelCount} 在售 / ${d.shopMatch.newModelCount} 待补）`
            : `${d.shopMatch.actionLabel}（${d.shopMatch.newModelCount} 个新规格）`,
        )}
        {facts('标题', <>{r.title || '待选'}　<button className="cc-link" onClick={()=>go(3)}>编辑标题与描述</button><TitleRepetition title={r.title||''}/></>)}
        {clickable(
          '规格',
          'spec',
          (() => {
            const ph = rows.filter((v: any) => v.placeholder).length;
            const totalStock = rows.reduce((n: number, v: any) => n + v.stock, 0);
            return ph > 0
              ? `${s.count} 个（${rows.length - ph} 在售 + ${ph} 占位）· 库存共 ${totalStock}`
              : `${s.count} 个 · 库存共 ${totalStock}`;
          })(),
        )}
        {clickable(
          '价格',
          'price',
          <>
            {s.atOriginal?'原价 '+range(s.original,cash):<><s>{range(s.original, cash)}</s>　→　折扣价 {range(s.promo, cash)}</>}　→　到手价{' '}
            {range(s.final, cash)}
          </>,
        )}
        {clickable(
          '利润率',
          'margin',
          <>
            {!s.atOriginal&&range(s.margin,pct)+' · '}用券后 {range(s.marginAfter, pct)}
          </>,
        )}
      </div>
      <h3>图片 {gallery.length} / 9 张　<button className="cc-link" onClick={()=>go(2)}>调整主图与详情图</button></h3>
      <div className="cc-strip">
        {gallery.map((v, i) => (
          <button
            key={i}
            className="cc-photo"
            aria-label={'查看' + v.label}
            data-testid={'review-gallery-' + i}
            onClick={() => preview(gallery, i)}
          >
            <ImageAsset image={v.image} label={v.label} />
            {v.warning && <span className="cc-image-flag">外观待核对</span>}
          </button>
        ))}
        {!gallery.length && <small>还没有图片</small>}
      </div>
      <div className="cc-promo-bar">
        <div>
          <strong>上架活动方式</strong>
          <small>
            {d.discount
              ? `自动加入折扣：${d.discount.name}（${day(d.discount.start)} ～ ${day(d.discount.end)}）`
              : '默认按原价上架（上架后可在「营销活动」统一配置折扣）'}
            {d.coupons?.length ? ` · 优惠券 ${d.coupons.length} 张` : ''}
          </small>
        </div>
        <div className="cc-line">
          {!readOnly && p.onOpenActivity && (
            <button disabled={frozen} onClick={p.onOpenActivity}>
              本条临时调整活动
            </button>
          )}
          <Link className="cc-link" href="/cockpit/store-config?tab=pricing">
            改店铺默认
          </Link>
        </div>
      </div>
      <h3>类目与发货信息</h3>
      <div className="cc-facts">
        {facts(
          '类目',
          <>
            <span>{r.category.path || '待确认'}</span>{' '}
            {r.category.by === 'ai' ? (
              <small className="cc-good">AI 匹配 · 把握 {r.category.confidence}%</small>
            ) : r.category.by === 'learned' ? (
              <small>同品类已确认</small>
            ) : null}{' '}
            {!readOnly && !!r.category.id && (
              <button className="cc-link" disabled={frozen} onClick={() => setChangeCat(!changeCat)}>
                {changeCat ? '收起' : '换一个'}
              </button>
            )}
            {changeCat && selectCat(d.content.leaves)}
          </>,
        )}
        {r.requiredAttributes.map((a: any) => (
          <div key={a.key}>{a.value&&!readOnly?<div className="cc-fact"><span>{a.label}</span>
            {remedy({key:a.key,step:'review',action:'修改',message:a.label})}</div>:facts(a.label, a.value || '待确认')}</div>
        ))}
        {(r.optionalAttributes || []).some((a: any) => a.value) && (() => {
          const filled = (r.optionalAttributes as any[]).filter((a) => a.value);
          const preview = filled
            .slice(0, 4)
            .map((a) => `${a.label}: ${a.value}`)
            .join(' · ');
          return facts(
            '高频搜索属性',
            <>
              <span>
                已自动回填 {filled.length} 项（{preview}
                {filled.length > 4 ? ' …' : ''}）
              </span>{' '}
              {!readOnly && (
                <button className="cc-link" disabled={frozen} onClick={() => go(3)}>
                  去微调
                </button>
              )}
            </>,
          );
        })()}
        {facts('包裹重量', s.weight != null ? Number(s.weight.toFixed(3)) + ' kg'+(rows.length>1?' · 按最重规格':'') : '待补')}
        {d.dimension && facts('包裹尺寸', `${d.dimension.package_length} × ${d.dimension.package_width} × ${d.dimension.package_height} cm${d.dimensionLabel ? ' · ' + d.dimensionLabel : ''}`)}
        {facts(
          '英文描述',
          <>
            <span>
              {Array.from(r.description || '').length} 字符 ·{' '}
              {r.descriptionSource === 'manual' || r.descriptionEdited
                ? '已手改'
                : r.descriptionSource === 'ai'
                  ? 'AI 英文详情'
                  : '自动模板'}
            </span>{' '}
            <button className="cc-link" onClick={() => setShowDesc(!showDesc)}>
              {showDesc ? '收起正文' : '查看正文'}
            </button>{' '}
            {!readOnly && (
              <button className="cc-link" disabled={frozen} onClick={() => go(3)}>
                去编辑
              </button>
            )}
            {showDesc && (
              <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: '8px 0 0', padding: '10px', background: '#f7f9fc', borderRadius: '6px', maxHeight: '260px', overflow: 'auto' }}>
                {r.description || ''}
              </pre>
            )}
          </>,
        )}
      </div>
      {matrix && <RowsDialog detail={d} products={products} go={go} close={() => setMatrix(false)} />}
    </>
  );
}
function GenerationStatus({label}:{label:string}) {
  const [seconds,setSeconds] = useState(0);
  useEffect(()=>{
    const start = Date.now();
    const timer = window.setInterval(()=>setSeconds(Math.floor((Date.now()-start)/1000)),1000);
    return ()=>window.clearInterval(timer);
  },[]);
  return <div role="status" className="cc-job-status">
    <progress aria-label={label}/><span>{label}</span>
    <small aria-live="off">已等待 {seconds} 秒</small>
  </div>;
}
export function ContentStep(props: ContentProps) {
  const { detail, step, save, readOnly, refresh } = props;
  const [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [product, setProduct] = useState<{ id: string; mode: 'review' | 'edit' | 'image' } | null>(null);
  const [lightbox, setLightbox] = useState<{ images: GalleryItem[]; initial: number } | null>(null);
  const locked = useRef(false);
  async function run(label: string, operation: () => Promise<unknown>) {
    if (locked.current || readOnly) return;
    locked.current = true;
    setBusy(label);
    setError('');
    try {
      await operation();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试');
    } finally {
      locked.current = false;
      setBusy('');
    }
  }
  const actions: Actions = {
    feedback: { busy, error },
    frozen: readOnly || !!busy || !!detail.preparation,
    run,
    action: (name, body = {}) =>
      save('/links/' + encodeURIComponent(detail.id) + '/content/' + name, 'POST', body),
    inspect: (id, mode = 'review') => setProduct({ id, mode }),
    preview: (images, initial = 0) => {
      if (images.length) setLightbox({ images, initial });
    },
  };
  const pane = { ...props, ...actions, frozen: step === 4 ? readOnly || !!busy : actions.frozen };
  const preparation = detail.preparation;
  const preparingThisStep = preparation && (step === 2 || step === 3) && (preparation.refresh || step === 2);
  const ProductDialog =
    product?.mode === 'image' ? ProductImages : product?.mode === 'edit' ? ProductEdit : ProductReview;
  return (
    <section className="cc-content" aria-label={['', '主图与详情图', '标题、描述与类目', '确认上架'][step - 1] || '内容编辑'}>
      {busy && <GenerationStatus label={busy} key={busy}/>}
      {error && (
        <p role="alert" className="cc-notice bad">
          {error}
        </p>
      )}
      {step < 4 && !detail.spec.mains.length ? (
        <div className="cc-empty">先在「规格与价格」里选主商品</div>
      ) : preparingThisStep ? (
        <div className="cc-notice" data-testid="content-preparation">
          {preparation.state === 'pending' ? (
            <GenerationStatus label={preparation.refresh ? '正在准备 SEO 标题、主图文案和详情图…' : '正在准备详情图…'}/>
          ) : (
            <div className="cc-line">
              <span>内容准备未完成{preparation.error ? '：' + preparation.error : ''}，可以重试。</span>
              {!readOnly && <button disabled={!!busy} onClick={() =>
                run('正在重试…', () => actions.action('prepare.retry'))}>重试内容准备</button>}
            </div>
          )}
        </div>
      ) : step === 2 ? (
        <div className="cc-stack">
          <section className="cc-block">
            <div className="cc-line">
              <h3>主图</h3>
              <span className={'badge ' + (detail.steps?.[2]?.ready ? 'good' : 'warn')}>
                {detail.steps?.[2]?.ready ? '已就绪 ✓' : '待处理'}
              </span>
            </div>
            <Hero {...pane} />
          </section>
          <section className="cc-block">
            <div className="cc-line">
              <h3>详情图</h3>
              <span className={'badge ' + (detail.steps?.[3]?.ready ? 'good' : 'warn')}>
                {detail.steps?.[3]?.ready ? '已就绪 ✓' : '待处理'}
              </span>
            </div>
            <Details {...pane} />
          </section>
        </div>
      ) : step === 3 ? (
        <div className="cc-stack">
          <section className="cc-block">
            <Titles {...pane} />
          </section>
          <DescriptionAndTaxonomy {...pane} />
        </div>
      ) : (
        <Review {...pane} />
      )}
      {lightbox && <Gallery {...lightbox} onClose={() => setLightbox(null)} />}
      {product && (
        <ProductDialog
          id={product.id}
          onClose={() => setProduct(null)}
          onConfirmed={() => {
            setProduct(null);
            void refresh().catch((e) => setError(e instanceof Error ? e.message : '链接刷新失败'));
          }}
        />
      )}
    </section>
  );
}
