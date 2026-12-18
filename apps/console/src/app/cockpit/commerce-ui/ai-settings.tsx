'use client';
import { useState } from 'react';
import Link from 'next/link';
import {Button} from '@/components/ui/button';
import {Actions, Modal} from './catalog-fields';
import { errorMessage } from '@/lib/api';
import { commerce, useCommerceRole, type AiStatus } from './client';

type Capability = 'planner' | 'image' | 'cutout';
export function AiNotice({ capability }: { capability: Capability }) {
  const { ai, admin } = useCommerceRole();
  if (ai[capability]) return null;
  return (
    <p className="cc-notice warn" role="status">
      <span>{capability === 'cutout' ? '未配置抠图能力' : 'AI 未配置'}</span>{' '}
      {admin ? (
        <Link href="/cockpit/store-config?tab=ai">去配置模型</Link>
      ) : (
        <span>请管理员在店铺配置中设置模型</span>
      )}
    </p>
  );
}
export function ModelSettings() {
  const { ai, admin } = useCommerceRole(),
    [saved, setSaved] = useState<AiStatus>(ai);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false);
  const [removing,setRemoving] = useState<'planner'|'image'>();
  const modelLabel = (kind:'planner'|'image') => kind==='planner'?'识图与文案模型':'生图模型';
  async function clearModel() {
    if (!removing || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await commerce<AiStatus>('/config/ai','POST',{[removing]:null});
      setSaved(next);
      setRemoving(undefined);
      setDone(true);
      window.dispatchEvent(new CustomEvent('commerce-models',{detail:next}));
    } catch (ex) {setError(errorMessage(ex));}
    finally {setBusy(false);}
  }
  if (!admin) return null;
  return (
    <section className="co-card card co-rule">
      <h2>AI 模型</h2>
      <p>
        {saved.mode === 'offline'
          ? '离线模拟'
          : saved.source === 'listing'
            ? '使用商品工具中的模型配置'
            : saved.configured
              ? '模型已配置'
              : saved.planner || saved.image
                ? '部分模型已配置'
                : 'AI 未配置'}
      </p>
      {saved.source === 'listing' && (
        <p>
          识图与文案 · {saved.planner ? '已配置' : '待配置'}　生图 · {saved.image ? '已配置' : '待配置'}
        </p>
      )}
      {saved.mode === 'live' && saved.source !== 'listing' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const form = e.currentTarget,
              data = new FormData(form);
            setBusy(true);
            setDone(false);
            setError('');
            const model = (k: string) => {
              const entry = {
                baseUrl: data.get(k + 'url'),
                model: data.get(k + 'model'),
                apiKey: data.get(k + 'key'),
              };
              return Object.values(entry).some(Boolean) ? entry : undefined;
            };
            try {
              const next = await commerce<AiStatus>('/config/ai', 'POST', {
                planner: model('planner'),
                image: model('image'),
              });
              setSaved(next);
              form.reset();
              setDone(true);
              window.dispatchEvent(new CustomEvent('commerce-models', { detail: next }));
            } catch (ex) {
              setError(errorMessage(ex));
            } finally {
              setBusy(false);
            }
          }}
        >
          {(['planner', 'image'] as const).map((k) => (
            <fieldset key={k} disabled={busy}>
              <legend>
                {k === 'planner' ? '识图与文案模型' : '生图模型'} · {saved[k] ? '已配置' : '待配置'}
              </legend>
              <label>
                服务地址
                <input type="url" name={k + 'url'} autoComplete="off" placeholder="https://…/v1" />
              </label>
              <label>
                模型名称
                <input name={k + 'model'} maxLength={150} />
              </label>
              <label>
                API 密钥
                <input
                  type="password"
                  name={k + 'key'}
                  autoComplete="new-password"
                  placeholder={saved[k] ? '相同地址可留空' : ''}
                />
              </label>
              {saved[k] && <Button type="button" variant="outline" onClick={()=>setRemoving(k)}>清除{modelLabel(k)}</Button>}
            </fieldset>
          ))}
          {error && (
            <p className="message error" role="alert">
              {error}
            </p>
          )}
          {done && <p role="status">模型配置已更新</p>}
          <button className="btn primary" disabled={busy}>
            {busy ? '正在更新…' : '更新模型配置'}
          </button>
        </form>
      )}
      {removing && <Modal title={'清除'+modelLabel(removing)} onClose={()=>setRemoving(undefined)} busy={busy}>
        <p>此店铺会暂停使用该模型，已有图片和文案会保留。以后可以重新配置。</p>
        {error && <p role="alert">{error}</p>}
        <Actions><Button variant="outline" disabled={busy} onClick={()=>setRemoving(undefined)}>取消</Button>
          <Button disabled={busy} onClick={()=>void clearModel()}>确认清除</Button></Actions>
      </Modal>}
    </section>
  );
}
