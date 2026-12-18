import { apiHeaders, commerceUploadLimitMessage } from '@/lib/api';

export async function fileData(file: File, limitMb: number): Promise<string> {
  if (file.size > limitMb * 1024 * 1024) throw new Error('请选择 ' + limitMb + ' MB 以内的文件');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  });
}

function currentShopParam(): string {
  if (typeof window === 'undefined') return '';
  const fromUrl = new URLSearchParams(window.location.search).get('shop')?.trim();
  if (fromUrl) return fromUrl;
  try {
    return window.sessionStorage.getItem('commerce-target-shop')?.trim() || '';
  } catch {
    return '';
  }
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new Error('上传已取消')); return; }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('上传已取消'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// Directory indexes and requested originals share the same workspace write lock.
let pending: Promise<unknown> = Promise.resolve();
export function postCatalogFile<T = unknown>(
  route: 'browser-scan' | 'browser-original',
  body: unknown,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<T> {
  const result = pending.then(() => sendWithRetry<T>(route, body, onProgress, signal));
  pending = result.catch(() => {});
  return result;
}

const LOCK_RETRY_DELAYS = [600, 1200, 2000];
async function sendWithRetry<T>(
  route: 'browser-scan' | 'browser-original',
  body: unknown,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await sendCatalogFile<T>(route, body, onProgress, signal);
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status === 409 && attempt < LOCK_RETRY_DELAYS.length) {
        await waitAbortable(LOCK_RETRY_DELAYS[attempt], signal);
        continue;
      }
      throw e;
    }
  }
}

function sendCatalogFile<T>(
  route: 'browser-scan' | 'browser-original',
  body: unknown,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<T> {
  const shop = (body && typeof body === 'object' && typeof (body as { shop?: unknown }).shop === 'string'
    ? (body as { shop: string }).shop.trim()
    : '') || currentShopParam();
  const basePath = '/cockpit/commerce/products/' + route;
  const path = shop ? basePath + '?shop=' + encodeURIComponent(shop) : basePath;
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    signal?.addEventListener('abort', abort, { once: true });
    xhr.onloadend = () => signal?.removeEventListener('abort', abort);
    xhr.open('POST', '/api/v1' + path);
    for (const [key, value] of Object.entries(apiHeaders(basePath))) xhr.setRequestHeader(key, value);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(Math.floor((100 * e.loaded) / e.total));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300 && xhr.response) {
        onProgress?.(100);
        resolve(xhr.response as T);
      } else {
        if (xhr.status === 401) window.dispatchEvent(new Event('session-expired'));
        const err = Object.assign(
          new Error(xhr.status === 413 ? commerceUploadLimitMessage : xhr.response?.message || '上传未完成，请重试'),
          { status: xhr.status },
        );
        reject(err);
      }
    };
    xhr.onerror = () => reject(new Error('上传中断，请重试'));
    xhr.onabort = () => reject(new Error('上传已取消'));
    xhr.send(JSON.stringify(body));
  });
}
