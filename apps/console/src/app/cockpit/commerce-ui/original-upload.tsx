'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/dialog';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { chooseBrowserOriginalFolder, uploadBrowserOriginal } from './browser-folder';

type OriginalAsset = { hash: string; path: string; source: 'browser' };
type BrowserOriginalRequest = { shop: string; assets: OriginalAsset[] };

export function requiredOriginals(error: unknown): BrowserOriginalRequest | undefined {
  const response = (error as { status?: number; precondition?: Partial<BrowserOriginalRequest> & {code?: string} })?.precondition;
  if (response?.code === 'BROWSER_ORIGINAL_REQUIRED' && typeof response.shop === 'string' &&
      Array.isArray(response.assets) && response.assets.length && response.assets.every(asset =>
        asset?.source === 'browser' && typeof asset.path === 'string' && /^[a-f0-9]{64}$/.test(asset.hash)))
    return { shop: response.shop, assets: response.assets };
}

type Transfer = BrowserOriginalRequest & { id: number; complete: () => void; cancel: (err: Error) => void };

let nextTransferId = 0;

// Dispatch is synchronous so that a request outside a mounted shop never waits for a dialog.
export function supplyOriginals(request: BrowserOriginalRequest) {
  return new Promise<void>((complete, cancel) => {
    const handled = !window.dispatchEvent(new CustomEvent<Transfer>('commerce-originals', {
      cancelable: true, detail: { ...request, id: ++nextTransferId, complete, cancel },
    }));
    if (!handled) cancel(new Error('请重新打开商品库并选择本机目录'));
  });
}

function TransferDialog({ shop, task, finish }: { shop: string; task: Transfer; finish: (task: Transfer, err?: Error) => void }) {
  const [index, setIndex] = useState(0);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const asset = task.assets[index];
  const lookupShop = shop || task.shop;
  useEffect(() => {
    const abort = new AbortController();
    const upload = async () => {
      // Strict Mode mounts effects twice in development. Start after its cleanup.
      await Promise.resolve();
      if (abort.signal.aborted) return;
      try {
        setError('');
        setPercent(0);
        await uploadBrowserOriginal(lookupShop, asset, percent => {
          if (!abort.signal.aborted) setPercent(percent);
        }, abort.signal);
        if (abort.signal.aborted) return;
        if (index + 1 === task.assets.length) finish(task);
        else setIndex(index + 1);
      } catch (e) {
        if (!abort.signal.aborted) setError(errorMessage(e));
      }
    };
    void upload();
    return () => abort.abort();
  }, [task, index, asset, attempt, finish, lookupShop]);
  const retry = async (pick: boolean) => {
    if (pick) {
      setChoosing(true);
      try {
        await chooseBrowserOriginalFolder(lookupShop);
      } catch (e) {
        setError(errorMessage(e));
        return;
      } finally {
        setChoosing(false);
      }
    }
    setAttempt(v => v + 1);
  };
  const cancel = () => finish(task, new Error('已取消本次操作'));
  return (
    <Dialog title="上传所需原图" onClose={cancel}>
      <p>{index + 1} / {task.assets.length} · <span style={{overflowWrap: 'anywhere'}}>{asset.path}</span></p>
      <progress aria-label="原图上传进度" max={100} value={percent} /> <span>{percent}%</span>
      {error && <>
        <p className="message error" role="alert">{error}</p>
        <Button disabled={choosing} onClick={() => void retry(false)}>重试上传</Button>{' '}
        <Button variant="outline" disabled={choosing} onClick={() => void retry(true)}>重新选择本机目录</Button>
      </>}
    </Dialog>
  );
}

export function OriginalUploads({ shop }: { shop: string }) {
  const pending = useRef<Transfer[]>([]);
  const [current, setCurrent] = useState<Transfer>();
  useEffect(() => {
    const accept = (event: Event) => {
      const task = (event as CustomEvent<Transfer>).detail;
      // Catalog originals are shared across shops; the mounted workspace handles any shop's 428 precondition.
      if (event.defaultPrevented) return;
      event.preventDefault();
      pending.current.push(task);
      setCurrent(pending.current[0]);
    };
    window.addEventListener('commerce-originals', accept);
    return () => {
      window.removeEventListener('commerce-originals', accept);
      for (const task of pending.current.splice(0)) task.cancel(new Error('已离开当前商品工作台'));
    };
  }, [shop]);
  const finish = useCallback((task: Transfer, err?: Error) => {
    if (pending.current[0] !== task) return;
    pending.current.shift();
    if (err) task.cancel(err);
    else task.complete();
    setCurrent(pending.current[0]);
  }, []);
  // When multiple actions need the same filename, the next task still needs a fresh transfer state.
  return current ? <TransferDialog key={current.id} shop={shop} task={current} finish={finish} /> : null;
}
