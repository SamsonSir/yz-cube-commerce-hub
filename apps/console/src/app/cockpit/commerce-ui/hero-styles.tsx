'use client';

import { useCallback, useId, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FilePicker } from '@/components/ui/file-picker';
import { Actions, Alert, fileData, Modal, useAction, useLoad } from './catalog-fields';
import { assetUrl, commerce, useCommerceRole } from './client';
import './hero-styles.css';

export const heroLayoutNames = {
  list: '卖点块＋功能清单', banner: '上字中图底条', grid: '大字参数＋功能宫格', scene: '场景大图',
};
export const heroStrategyNames = {
  auto: '自动', parameter: '参数冲击', structure: '结构差异', pain: '痛点解决', scene: '场景价值',
};
const logoTreatments = { outline: '描边框', band: '顶部色带', tab: '左上标签', corner: '小角标' };
const backgroundModes = { auto: '自动', dark: '深色', light: '浅色' };
type Background = keyof typeof backgroundModes;
type Logo = { asset?: string; highlight?: string; treatment?: keyof typeof logoTreatments };
type Selection = { theme: string; layout: keyof typeof heroLayoutNames; background?: Background; logo?: Logo };
type LayoutCard = { layout: Selection['layout']; name: string; description: string; image: string; thumbnail: string };
type Candidate = LayoutCard & { style: { id: string; name: string; description: string } };
type Theme = { id: string; name: string; description: string; color: string; custom: boolean };
type Gallery = { chosen: Selection; selection: Selection; brand: string; defaultHighlight: string; theme: string; color: string; themes: Theme[]; cards: LayoutCard[];
  categories: { name: string; ready: boolean }[] };
type Impact = { drafts: number; regenerate: number; frozen: number; revision: number };
const endpoint = '/config/hero-styles';
const logoTypes = ['image/png', 'image/svg+xml', 'image/jpeg', 'image/webp'];
const referenceTypes = ['image/jpeg', 'image/png', 'image/webp'];

function PreviewCard({ card, chosen, children }: { card: LayoutCard; chosen?: boolean; children?: ReactNode }) {
  const heading = useId();
  return (
    <article className="card hero-style-card" aria-labelledby={heading}>
      <div className="hero-style-card-heading">
        <h3 id={heading}>{card.name}</h3>
        {chosen && <Badge tone="good">当前在用</Badge>}
      </div>
      <p>{card.description}</p>
      <div className="hero-style-previews">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={card.image} width={800} height={800} loading="lazy" alt={card.name + '模板，含商品占位图'} />
        <figure>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={card.thumbnail} width={200} height={200} loading="lazy" alt="" />
          <figcaption>搜索缩略图（200 像素）</figcaption>
        </figure>
      </div>
      {children}
    </article>
  );
}

export function HeroStylesPanel({ onChange }: { onChange?: () => void }) {
  const { admin, ai } = useCommerceRole();
  const [theme, setTheme] = useState('');
  const [strategy, setStrategy] = useState('auto');
  const [color, setColor] = useState('#ffd742');
  const [modeDrafts, setModeDrafts] = useState<Record<string, Background>>({});
  const [logoDraft, setLogoDraft] = useState<Logo>();
  const [highlightDraft, setHighlightDraft] = useState<string>();
  const [category, setCategory] = useState('');
  const load = useLoad(useCallback(() => commerce<Gallery>(endpoint + '?' + new URLSearchParams({
    ...(theme ? { theme } : {}), strategy,
    ...(modeDrafts[theme] ? { background: modeDrafts[theme] } : {}),
    ...(logoDraft ? { logo: JSON.stringify(logoDraft) } : {}),
  })), [theme, strategy, modeDrafts, logoDraft]));
  const logo = logoDraft ?? load.data?.chosen.logo ?? {};
  const brand = load.data?.brand ?? '';
  const highlight = highlightDraft ?? logo.highlight ?? '';
  const validHighlight = !highlight.trim() || (brand.toLowerCase().includes(highlight.trim().toLowerCase()) &&
    brand.length !== highlight.trim().length);
  const logoHint = useId();
  const viewedTheme = theme || load.data?.theme || '';
  const activeTheme = load.data?.themes.find(item => item.id === load.data?.theme);
  const categories = load.data?.categories ?? [];
  const sceneCategory = categories.find(item => item.name === category) ?? categories.find(item => !item.ready) ?? categories[0];
  const action = useAction(load.refresh);
  const [brief, setBrief] = useState('');
  const [reference, setReference] = useState<File>();
  const [pickerKey, setPickerKey] = useState(0);
  const [candidate, setCandidate] = useState<Candidate>();
  const [deleting, setDeleting] = useState<Theme>();
  const [switching, setSwitching] = useState<{ card: LayoutCard; impact: Impact; selection: Selection }>();
  const [generating, setGenerating] = useState(false);
  const briefId = useId();
  const generate = () => action.run(async () => {
    setGenerating(true);
    try {
      const image = reference ? 'data:' + reference.type + ';base64,' + await fileData(reference, 8) : undefined;
      setCandidate(await commerce<Candidate>(endpoint + '/generate', 'POST', { brief: brief.trim(), reference: image, preview: load.data?.selection }));
    } finally {
      setGenerating(false);
    }
  });
  const clearReference = () => {
    setReference(undefined);
    setPickerKey(key => key + 1);
  };
  const canGenerate = ai.planner && !!brief.trim() && !action.busy;
  return (
    <section className="hero-style-panel" aria-label="主图风格">
      <h2>主图风格</h2>
      <Alert text={load.error} retry={load.refresh} />
      {!deleting && !switching && <Alert text={action.error} />}
      {load.data && <div className="card hero-style-controls">
        <div className="hero-style-swatches" role="group" aria-label="主题颜色">
          {load.data.themes.map(item => <button key={item.id} type="button" className="hero-style-swatch"
            disabled={action.busy} aria-pressed={viewedTheme === item.id}
            title={item.description} onClick={() => setTheme(item.id)}>
            <span style={{ backgroundColor: item.color }} aria-hidden="true" />{item.name}
          </button>)}
        </div>
        <form onSubmit={event => { event.preventDefault(); setTheme(color); }}>
          <label>自定义主色 <input type="color" value={color} onChange={event => setColor(event.target.value)} /></label>
          <Button type="submit" variant="outline" disabled={action.busy}>预览颜色</Button>
        </form>
        <label>预览策略 <select value={strategy} onChange={event => setStrategy(event.target.value)} disabled={action.busy}>
          {Object.entries(heroStrategyNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>背景 <select value={modeDrafts[theme] ?? load.data.selection.background ?? 'auto'} disabled={action.busy}
          onChange={event => {
            const mode = event.target.value as Background;
            setTheme(viewedTheme);
            setModeDrafts(previous => ({ ...previous, [viewedTheme]: mode }));
          }}>
          {Object.entries(backgroundModes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        {admin && activeTheme?.custom && load.data.chosen.theme !== activeTheme.id &&
          <Button variant="outline" disabled={action.busy || load.loading} onClick={() => setDeleting(activeTheme)}>删除这套主题</Button>}
      </div>}
      {admin && load.data && <fieldset className="card hero-style-controls" disabled={action.busy}>
        <legend>店铺标志</legend>
        <label>来源 <select value={logo.asset ? 'upload' : 'wordmark'} onChange={() => {
          setLogoDraft({ ...logo, asset: undefined });
        }}>
          <option value="wordmark">店铺名称</option>
          {logo.asset && <option value="upload">已上传的图片</option>}
        </select></label>
        <FilePicker label={logo.asset ? '更换标志图片' : '上传标志图片'} accept={logoTypes.join(',')}
          onFiles={files => {
            const file = files[0];
            if (!file) return;
            void action.run(async () => {
              if (!logoTypes.includes(file.type) || file.size > 2 * 1024 * 1024)
                throw new Error('请选择 2 MB 以内的 PNG、SVG、JPG 或 WebP');
              const image = 'data:' + file.type + ';base64,' + await fileData(file, 2);
              const { asset } = await commerce<{ asset: string }>(endpoint + '/logo', 'POST', { image });
              setLogoDraft({ ...logo, asset });
            });
          }} />
        {!logo.asset && <label>强调部分 <input value={highlight} placeholder={load.data.defaultHighlight} maxLength={60}
          aria-invalid={!validHighlight} aria-describedby={logoHint}
          onChange={event => {
            const value = event.target.value;
            setHighlightDraft(value);
            const part = value.trim();
            if (!part || (brand.toLowerCase().includes(part.toLowerCase()) && part.length < brand.length))
              setLogoDraft({ ...logo, highlight: part || undefined });
          }} /></label>}
        <label>标志样式 <select value={logo.treatment ?? ''} onChange={event =>
          setLogoDraft({ ...logo, treatment: (event.target.value || undefined) as Logo['treatment'] })}>
          <option value="">随模板</option>
          {Object.entries(logoTreatments).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <small id={logoHint}>{validHighlight ? '图片限 2 MB，推荐透明 PNG。' : '请填写店铺名称中的一部分。'}</small>
      </fieldset>}
      <div className="hero-style-gallery" aria-busy={load.loading}>
        {load.loading && <p role="status">正在更新模板…</p>}
        {load.data?.cards.map(card => {
          const current = load.data!.chosen;
          const preview = load.data!.selection;
          const selection = { ...preview, layout: card.layout, background: preview.background ?? 'auto' as const,
            logo: preview.logo ?? {} };
          const chosen = selection.theme === current.theme && card.layout === current.layout;
          const saved = chosen && selection.background === (current.background ?? 'auto') &&
            selection.logo.asset === current.logo?.asset && selection.logo.highlight === current.logo?.highlight &&
            selection.logo.treatment === current.logo?.treatment;
          return (
            <PreviewCard key={card.layout} card={card} chosen={chosen}>
              {admin && (
                <Actions>
                  {!saved && <Button disabled={action.busy || load.loading || !!load.error || !validHighlight} aria-label={'选用' + card.name} onClick={() => void action.run(async () => {
                    const impact = await commerce<Impact>('/config/style-preview', 'POST', { style: selection });
                    setSwitching({ card, impact, selection });
                  })}>{chosen ? '保存当前设置' : '用这套'}</Button>}
                  {card.layout === 'scene' && sceneCategory && <>
                    <label>场景品类 <select value={sceneCategory.name} disabled={action.busy} onChange={e => setCategory(e.target.value)}>
                      {categories.map(item => <option key={item.name} value={item.name}>{item.name}{item.ready ? '（已生成）' : ''}</option>)}
                    </select></label>
                    <Button variant="outline" disabled={action.busy || !ai.image || sceneCategory.ready} onClick={() => void action.run(async () => {
                      setCategory(sceneCategory.name);
                      await commerce(endpoint + '/scene', 'POST', { theme: selection.theme, category: sceneCategory.name });
                      load.refresh();
                    })}>{sceneCategory.ready ? '场景底图已生成' : '生成场景底图'}</Button>
                  </>}
                </Actions>
              )}
            </PreviewCard>
          );
        })}
      </div>
      {admin && (
        <section className="card hero-style-generator" aria-busy={generating}>
          <h3>生成新风格</h3>
          <form onSubmit={event => {
            event.preventDefault();
            if (canGenerate) void generate();
          }}>
            <label htmlFor={briefId}>想要什么风格</label>
            <textarea id={briefId} value={brief} maxLength={500} required disabled={action.busy}
              onChange={event => setBrief(event.target.value)} placeholder="比如：更高级一点，黑白配金色" rows={3} />
            <div className="hero-style-reference">
              <FilePicker key={pickerKey} label="选择参考图（可选）" aria-label="参考图"
                accept={referenceTypes.join(',')} disabled={action.busy} onFiles={files => {
                  const file = files[0];
                  action.setError('');
                  if (!file || file.size > 8 * 1024 * 1024 || !referenceTypes.includes(file.type)) {
                    clearReference();
                    if (file) action.setError('请选择 8 MB 以内的 JPG、PNG 或 WebP');
                    return;
                  }
                  setReference(file);
                }} />
              {reference && <Button type="button" variant="outline" disabled={action.busy} onClick={clearReference}>移除</Button>}
            </div>
            {!ai.planner && <p>配置文字模型后可以生成新风格。</p>}
            <Actions>
              <Button type="submit" disabled={action.busy || !ai.planner}>{generating ? '正在生成…' : '生成'}</Button>
              {generating && <span role="status">正在设计风格并制作样图。</span>}
            </Actions>
          </form>
          {candidate && <PreviewCard card={candidate}>
            <Actions>
              <Button disabled={action.busy} onClick={() => void action.run(async () => {
                await commerce(endpoint, 'POST', { style: candidate.style });
                setTheme(candidate.style.id);
                load.refresh();
                setCandidate(undefined);
              })}>保存这套</Button>
              <Button variant="outline" disabled={!canGenerate} onClick={() => void generate()}>再生成</Button>
              <Button variant="outline" disabled={action.busy} onClick={() => setCandidate(undefined)}>不要了</Button>
            </Actions>
          </PreviewCard>}
        </section>
      )}
      {switching && <Modal title={'全店主图换成「' + switching.card.name + '」'} busy={action.busy} onClose={() => setSwitching(undefined)}>
        <p>{switching.impact.drafts} 条未上架链接将使用新风格，其中 {switching.impact.regenerate} 条需要重新出主图。
          {switching.impact.frozen} 条已提交上架的链接保留原图。</p>
        <Alert text={action.error} />
        <Actions>
          <Button variant="outline" disabled={action.busy} onClick={() => setSwitching(undefined)}>取消</Button>
          <Button disabled={action.busy} onClick={() => void action.run(async () => {
            const { chosen } = await commerce<{ chosen: Selection }>(endpoint + '/choose', 'POST', { style: switching.selection, revision: switching.impact.revision });
            load.setData(current => current && { ...current, chosen });
            setSwitching(undefined);
            onChange?.();
          })}>确认更换</Button>
        </Actions>
      </Modal>}
      {deleting && <Modal title="删除自定义风格" busy={action.busy} onClose={() => setDeleting(undefined)}>
        <p>确定删除「{deleting.name}」？</p>
        <Alert text={action.error} />
        <Actions>
          <Button variant="outline" disabled={action.busy} onClick={() => setDeleting(undefined)}>取消</Button>
          <Button disabled={action.busy} onClick={() => void action.run(async () => {
            await commerce(endpoint + '/' + encodeURIComponent(deleting.id), 'DELETE');
            setTheme('');
            load.refresh();
            setDeleting(undefined);
          })}>确认删除</Button>
        </Actions>
      </Modal>}
    </section>
  );
}
