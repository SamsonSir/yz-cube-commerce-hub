'use client';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Alert, message } from './catalog-fields';
import {
  directoryPicker, handleSelection, inputSelection, pickDirectory, rememberedRoot, rememberSelection,
  type BrowserFamily, type BrowserSelection, type LocalDirectory,
} from './browser-folder';
import { scanBrowserFamily, type ScanFamilyResult } from './browser-folder-scan';

export function BrowserFolderPanel({ shop, disabled, onBusy, onPartialImport, onDone }: {
  shop: string;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onPartialImport: () => void;
  onDone: () => void;
}) {
  const [previous, setPrevious] = useState<LocalDirectory>();
  const [uploadOriginals, setUploadOriginals] = useState(true);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [issues, setIssues] = useState<string[]>([]);
  const [summaries, setSummaries] = useState<ScanFamilyResult[]>([]);
  const [retry, setRetry] = useState<BrowserFamily[]>([]);
  const [fallback, setFallback] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    let alive = true;
    rememberedRoot(shop).then((root) => { if (alive) setPrevious(root); });
    return () => {
      alive = false;
      active.current?.abort();
    };
  }, [shop]);

  async function importFamilies(families: BrowserFamily[]) {
    const signal = active.current!.signal;
    const failed: BrowserFamily[] = [], details: string[] = [], completed: ScanFamilyResult[] = [];
    setIssues([]);
    setSummaries([]);
    setRetry([]);
    for (const [index, family] of families.entries()) {
      signal.throwIfAborted();
      const prefix = (index + 1) + ' / ' + families.length + ' · ';
      try {
        const result = await scanBrowserFamily(
          shop, family,
          (text) => setProgress(prefix + text),
          (reason) => details.push(reason),
          signal,
          { uploadOriginals },
        );
        completed.push(result);
        setSummaries([...completed]);
      } catch (e) {
        if (signal.aborted) throw e;
        failed.push(family);
        details.push(family.name + ' · ' + message(e));
      }
    }
    signal.throwIfAborted();
    setRetry(failed);
    setIssues(details);
    const imported = families.length - failed.length;
    const hasStorageReport = completed.some((r) => r.skuTotal !== undefined);
    const hasAmbiguous = completed.some((r) => r.skuTotal !== undefined && (r.skuMatched ?? 0) < r.skuTotal);
    const uploadedCount = completed.reduce((sum, r) => sum + r.originalsUploaded, 0);
    const skippedCount = completed.reduce((sum, r) => sum + r.originalsSkipped, 0);
    if (imported > 0) onPartialImport();
    if (!details.length && !hasStorageReport && !failed.length) {
      onDone();
      return;
    }
    const origNote = uploadOriginals
      ? `（高清原图新传 ${uploadedCount} 张${skippedCount ? `，已存在跳过 ${skippedCount} 张` : ''}）`
      : '';
    setProgress(`已完成 ${imported} / ${families.length} 个目录${origNote}${hasAmbiguous ? '，部分规格图因命名歧义留空，请在商品库补图' : ''}`);
  }
  async function run(task: () => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    onBusy(true);
    setError('');
    try {
      await task();
    } catch (e) {
      if (!controller.signal.aborted && !(e instanceof DOMException && e.name === 'AbortError')) setError(message(e));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) onBusy(false);
    }
  }
  async function scan(selection: BrowserSelection) {
    active.current?.signal.throwIfAborted();
    await rememberSelection(shop, selection);
    active.current?.signal.throwIfAborted();
    setPrevious(selection.root);
    await importFamilies(selection.families);
  }
  function choose() {
    if (!directoryPicker() || fallback) {
      input.current?.click();
      return;
    }
    void run(async () => {
      try {
        await scan(await handleSelection(await pickDirectory()));
      } catch (e) {
        if (e instanceof DOMException && (e.name === 'SecurityError' || e.name === 'NotAllowedError')) {
          setFallback(true);
          throw new Error('请再点一次「选择本机文件夹」，使用文件夹上传');
        }
        throw e;
      }
    });
  }
  return (
    <section className="co-box">
      <h3>本机同步文件夹</h3>
      <p className="co-muted">可选整个「PH收纳文件 / 产品套图」、一个品类或单款商品。收纳家居请先导入价格表建档再扫套图。</p>
      <label style={{ display: 'inline-flex', flexDirection: 'row', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
        <input
          type="checkbox"
          disabled={disabled}
          checked={uploadOriginals}
          onChange={(e) => setUploadOriginals(e.target.checked)}
          style={{ width: 15, height: 15, flexShrink: 0, margin: 0 }}
        />
        <span>同步上传已匹配的高清原图（换电脑或断开共享盘也能直接上架，已传过的自动跳过）</span>
      </label>
      <div className="co-inline">
        <Button onClick={choose} disabled={disabled}>选择本机文件夹</Button>
        {previous && (
          <Button variant="outline" disabled={disabled} onClick={() => void run(async () => scan(await handleSelection(previous)))}>
            重新扫描 · {previous.name}
          </Button>
        )}
      </div>
      <input hidden type="file" multiple {...{ webkitdirectory: '' }} ref={input}
        data-testid="browser-folder-input" aria-label="上传本机文件夹" disabled={disabled}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files || []);
          e.currentTarget.value = '';
          if (files.length) void run(async () => scan(inputSelection(files)));
        }}
      />
      {progress && <p role="status">{progress}</p>}
      <Alert text={error} />
      {!!summaries.length && (
        <details open>
          <summary>本次目录匹配汇总（{summaries.length} 个目录）</summary>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
            {summaries.map((item) => {
              const missingSku = item.skuTotal !== undefined ? item.skuTotal - (item.skuMatched ?? 0) : 0;
              return (
                <li key={item.folder}>
                  <strong>{item.folder}</strong>：
                  {item.skuTotal !== undefined
                    ? `${item.skuMatched}/${item.skuTotal} 款对上规格图${missingSku > 0 ? `（${missingSku} 款命名歧义留空，请在商品库补图）` : ''}`
                    : `${item.productsCount} 款商品（${item.visualReadyCount} 款有图）`}
                  {uploadOriginals && (
                    <span className="co-muted">
                      {' · '}原图新传 {item.originalsUploaded} 张
                      {item.originalsSkipped > 0 ? ` / 已有跳过 ${item.originalsSkipped} 张` : ''}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {!!issues.length && (
        <details open={issues.length <= 4}>
          <summary>{issues.length} 项未完成或跳过</summary>
          <ul>{issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>
        </details>
      )}
      {!!retry.length && <Button variant="outline" disabled={disabled} onClick={() => void run(() => importFamilies(retry))}>重试失败目录</Button>}
      {!!summaries.length && !disabled && (
        <div className="co-inline" style={{ marginTop: 8 }}>
          <Button onClick={onDone}>完成并查看商品库</Button>
        </div>
      )}
    </section>
  );
}
