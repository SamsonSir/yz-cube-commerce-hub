'use client';
import { fileHash } from './browser-folder-hash';
import { fileData, postCatalogFile } from './browser-folder-transfer';

type LocalFile = { kind: 'file'; name: string; getFile(): Promise<File> };
export type LocalDirectory = {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<LocalDirectory | LocalFile>;
  getDirectoryHandle(name: string): Promise<LocalDirectory>;
  getFileHandle(name: string): Promise<LocalFile>;
  requestPermission?(options: { mode: 'read' }): Promise<PermissionState>;
};
export type BrowserFamily = { name: string; directory?: LocalDirectory; files?: Map<string, File> };
export type BrowserSelection = { name: string; families: BrowserFamily[]; root?: LocalDirectory };
export const imageFile = /\.(?:png|jpe?g|webp|avif|bmp|tiff?)$/i;
export const sheetFile = /\.(?:xlsx?|txt|csv|pdf|docx)$/i;
const videoFile = /\.(?:mp4|mov|webm)$/i;
const supported = (name: string) => imageFile.test(name) || sheetFile.test(name) || videoFile.test(name);
const familiesInTab = new Map<string, BrowserFamily>();
const rootsInTab = new Map<string, LocalDirectory>();
const CATALOG_SCOPE = '__catalog__';
const familyKey = (scope: string, name: string) => JSON.stringify([scope, 'family', name]);
const lastRootKey = (scope: string) => JSON.stringify([scope, 'last']);
const isHidden = (name: string) => name.startsWith('.') || /^(thumbs\.db|desktop\.ini)$/i.test(name);
const hasCode = (name: string) => /(?:Y\dST[A-Z0-9]+|YZ[A-Z0-9]+|\d[A-Z]\d{3,})/i.test(name);

const categoryFolder = (name: string) => name === '产品套图' || /^\d+[-、. ]+.+产品$/.test(name);
const excluded = (name: string) => isHidden(name) || /不做|清仓|测品首图|测品\d+|[（(]偷[）)]|竞品/i.test(name);
const skipFolder = (name: string) => excluded(name) || /^(模板|旧主图|.+[-_]参考|产品实物图|产品说明书[+＋]组装视频)$/.test(name);
const skipPath = (parts: string[]) => parts.some((part, i) => !part || (i === parts.length - 1 ? excluded(part) : skipFolder(part)));
function uniqueFamilies(families: BrowserFamily[]) {
  if (new Set(families.map(f=>f.name)).size !== families.length)
    throw new Error('不同品类有同名商品目录，请区分目录名后再导入');
  return families;
}

function isOneProduct(name: string, childDirs: string[], topFiles: string[]) {
  if (name === '在售产品' || categoryFolder(name) || childDirs.some(categoryFolder)) return false;
  if (hasCode(name)) return true;
  if (childDirs.some(hasCode)) return false;
  if (/Q20|网络摄像头|太空人|内存卡|延长线|灯泡监控|行车记录仪|加湿器/i.test(name)) return true;
  if (topFiles.some((f) => imageFile.test(f) || videoFile.test(f))) return true;
  if (!childDirs.length) return topFiles.some((f) => sheetFile.test(f));
  return childDirs.every((d) => /白底|规格图|详情|主图|视频|参数|素材|sku|detail|white[-_ ]?bg/i.test(d));
}

export const directoryPicker = () =>
  (window as Window & {
    showDirectoryPicker?: (options: { mode: 'read'; id: string }) => Promise<LocalDirectory>;
  }).showDirectoryPicker;

export async function pickDirectory() {
  const pick = directoryPicker();
  if (!pick) throw new Error('请使用文件夹上传');
  return pick.call(window, { mode: 'read', id: 'cockpit-product-catalog' });
}

async function withHandleStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('cockpit-commerce-directories', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('handles');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('handles', mode);
      const result = action(transaction.objectStore('handles'));
      transaction.oncomplete = () => resolve(result.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function rememberedRoot(shop: string): Promise<LocalDirectory | undefined> {
  return rootsInTab.get(CATALOG_SCOPE) || rootsInTab.get(shop) ||
    (await withHandleStore('readonly', (store) => store.get(lastRootKey(CATALOG_SCOPE))).catch(() => undefined)) ||
    (await withHandleStore('readonly', (store) => store.get(lastRootKey(shop))).catch(() => undefined));
}

export async function handleSelection(root: LocalDirectory): Promise<BrowserSelection> {
  if (skipFolder(root.name)) return {name: root.name, root, families: []};
  if (root.requestPermission && (await root.requestPermission({ mode: 'read' })) !== 'granted')
    throw new Error('请允许读取所选文件夹');
  const subdirs: BrowserFamily[] = [], topFiles: string[] = [];
  for await (const entry of root.values()) {
    if (excluded(entry.name)) continue;
    if (entry.kind === 'directory' && skipFolder(entry.name)) continue;
    if (entry.kind === 'directory') subdirs.push({ name: entry.name, directory: entry });
    else topFiles.push(entry.name);
  }
  const single = isOneProduct(root.name, subdirs.map((dir) => dir.name), topFiles);
  if (single) return { name:root.name, root, families:[{name:root.name,directory:root}] };
  const families:BrowserFamily[]=[];
  for(const dir of subdirs){
    if(categoryFolder(dir.name)&&dir.directory){
      for await(const item of dir.directory.values())
        if(item.kind==='directory'&&!isHidden(item.name)&&!skipFolder(item.name))
          families.push({name:item.name,directory:item});
    }else families.push(dir);
  }
  return {name:root.name,root,families:uniqueFamilies(families)};
}

export function inputSelection(files: File[]): BrowserSelection {
  const entries = files.map((file) => ({ parts: file.webkitRelativePath.split('/'), file }))
    .filter(({ parts }) => parts.length > 1 && !skipPath(parts));
  if (!entries.length) throw new Error('所选文件夹中没有可导入的文件');
  const name = entries[0].parts[0];
  const childDirs = new Set(entries.filter((e) => e.parts.length > 2).map((e) => e.parts[1]));
  const topFiles = entries.filter((e) => e.parts.length === 2).map((e) => e.parts[1]);
  const single = isOneProduct(name, [...childDirs], topFiles);
  const families = new Map<string, Map<string, File>>();
  const parents=new Map<string,string>();
  for (const { parts, file } of entries) {
    const relative = single ? parts : parts.slice(categoryFolder(parts[1])?2:1);
    if (relative.length < 2) continue;
    const family = relative[0];
    const parent=parts.slice(0,parts.length-relative.length).join('/');
    if(parents.has(family)&&parents.get(family)!==parent) throw new Error('不同品类有同名商品目录，请区分目录名后再导入');
    parents.set(family,parent);
    if (!families.has(family)) families.set(family, new Map());
    if (supported(file.name)) families.get(family)!.set(relative.join('/'), file);
  }
  return { name, families: Array.from(families, ([name, files]) => ({ name, files })) };
}

export async function rememberSelection(shop: string, selection: BrowserSelection) {
  if (!selection.families.length) throw new Error('所选文件夹中没有商品目录');
  for (const family of selection.families) {
    familiesInTab.set(familyKey(CATALOG_SCOPE, family.name), family);
    if (shop) familiesInTab.set(familyKey(shop, family.name), family);
  }
  const root = selection.root;
  if (!root) {
    rootsInTab.delete(CATALOG_SCOPE);
    if (shop) rootsInTab.delete(shop);
    await withHandleStore('readwrite', (store) => {
      store.delete(lastRootKey(CATALOG_SCOPE));
      return store.delete(lastRootKey(shop));
    }).catch(() => undefined);
    return;
  }
  rootsInTab.set(CATALOG_SCOPE, root);
  if (shop) rootsInTab.set(shop, root);
  // Some browsers allow the picker but cannot persist handles. This tab can still read the folder.
  await withHandleStore('readwrite', (store) => {
    for (const family of selection.families) {
      store.put(family.directory, familyKey(CATALOG_SCOPE, family.name));
      if (shop) store.put(family.directory, familyKey(shop, family.name));
    }
    if (shop) store.put(root, lastRootKey(shop));
    return store.put(root, lastRootKey(CATALOG_SCOPE));
  }).catch(() => undefined);
}

export async function* familyFiles(family: BrowserFamily): AsyncGenerator<{path: string; file: File}> {
  if (skipFolder(family.name)) return;
  if (!family.directory) {
    const files = family.files || new Map<string, File>();
    if (files.size > 5000) throw new Error('请分批选择较小的商品目录');
    for (const [path, file] of files) {
      const parts = path.split('/');
      if (skipPath(parts)) continue;
      if (parts.length > 14) throw new Error('目录超过 12 层');
      yield { path, file };
    }
    return;
  }
  let count = 0;
  async function* visit(dir: LocalDirectory, prefix: string, depth: number): AsyncGenerator<{path: string; file: File}> {
    if (depth > 12) throw new Error('目录超过 12 层');
    for await (const entry of dir.values()) {
      if (entry.kind === 'directory' ? skipFolder(entry.name) : excluded(entry.name)) continue;
      if (++count > 5000) throw new Error('请分批选择较小的商品目录');
      const path = prefix + '/' + entry.name;
      if (entry.kind === 'directory') yield* visit(entry, path, depth + 1);
      else if (supported(entry.name)) yield { path, file: await entry.getFile() };
    }
  }
  yield* visit(family.directory, family.name, 0);
}

let useInputForOriginals = false;
export async function chooseBrowserOriginalFolder(shop: string) {
  if (directoryPicker() && !useInputForOriginals) {
    try {
      const selection = await handleSelection(await pickDirectory());
      await rememberSelection(shop, selection);
      return;
    } catch (e) {
      if (!(e instanceof DOMException && (e.name === 'SecurityError' || e.name === 'NotAllowedError'))) throw e;
      // A fresh click is needed to open a fallback picker after a permission dialog.
      useInputForOriginals = true;
      throw new Error('请再点一次「重新选择本机目录」，使用文件夹上传');
    }
  }
  const files = await new Promise<File[]>((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.setAttribute('webkitdirectory', '');
    input.hidden = true;
    const parent = document.activeElement?.closest('dialog') || document.body;
    parent.append(input);
    input.onchange = () => {
      const files = Array.from(input.files || []);
      input.remove();
      resolve(files);
    };
    input.oncancel = () => {
      input.remove();
      reject(new DOMException('已取消选择', 'AbortError'));
    };
    input.click();
  });
  await rememberSelection(shop, inputSelection(files));
}

export async function uploadBrowserOriginal(
  shop: string,
  asset: { hash: string; path: string },
  progress?: (percent: number) => void,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const parts = asset.path.split('/');
  if (parts.length < 2 || parts.some((s) => !s || s === '.' || s === '..' || /[\\\x00-\x1f]/.test(s)))
    throw new Error('原图路径无效，请重新扫描商品目录');
  const sharedKey = familyKey(CATALOG_SCOPE, parts[0]);
  const shopKey = familyKey(shop, parts[0]);
  const item = familiesInTab.get(sharedKey) || familiesInTab.get(shopKey);
  let file = item?.files?.get(asset.path);
  if (!file) {
    let dir: LocalDirectory | undefined = item?.directory ||
      (await withHandleStore('readonly', (store) => store.get(sharedKey)).catch(() => undefined)) ||
      (await withHandleStore('readonly', (store) => store.get(shopKey)).catch(() => undefined));
    if (!dir) throw new Error('请重新选择包含这张原图的商品文件夹');
    try {
      for (const segment of parts.slice(1, -1)) dir = await dir.getDirectoryHandle(segment);
      file = await (await dir.getFileHandle(parts[parts.length - 1])).getFile();
    } catch {
      throw new Error('无法读取 ' + asset.path + '，请重新选择商品文件夹');
    }
  }
  if (!file.size || file.size > 6 * 1024 * 1024) throw new Error('原图需在 6 MB 以内：' + asset.path);
  if ((await fileHash(file, signal)) !== asset.hash) throw new Error('原图已变化，请返回商品库重新扫描：' + asset.path);
  await postCatalogFile('browser-original', { shop, hash: asset.hash, data: await fileData(file, 6) }, progress, signal);
}
