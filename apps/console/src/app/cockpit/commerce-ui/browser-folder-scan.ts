import { familyFiles, imageFile, sheetFile, type BrowserFamily } from './browser-folder';
import { fileHash } from './browser-folder-hash';
import { fileData, postCatalogFile } from './browser-folder-transfer';

type IndexedFile = { path: string; hash: string; size: number; preview?: string; previewFailed?: true };
type Sheet = { path: string; file: File };
type Row = IndexedFile | Sheet;
const MiB = 1024 * 1024;

type ScanResponse = {
  products?: {
    id: string;
    visualReady?: boolean;
    assets?: { source?: string; group?: string; hash?: string; path?: string; previewFailed?: boolean }[];
  }[];
  artwork?: {
    bindings?: { code: string; path?: string; confidence?: number }[];
    unmatched?: string[];
  };
};

export type ScanFamilyResult = {
  folder: string;
  productsCount: number;
  visualReadyCount: number;
  skuMatched?: number;
  skuTotal?: number;
  unmatchedSkuPhotos?: number;
  originalsUploaded: number;
  originalsSkipped: number;
  originalsFailed: number;
};

async function previewImage(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 384 / Math.max(image.naturalHeight, image.naturalWidth));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('浏览器无法生成缩略图');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const result = canvas.toDataURL('image/webp', 0.84);
    return result.startsWith('data:image/webp;') ? result : canvas.toDataURL('image/jpeg', 0.84);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function splitIndex(rows: Row[]) {
  const parts: Row[][] = [[]];
  const encoder = new TextEncoder();
  // Keep each batch small (<= 25 files & <= 8 MiB) so progress ticks smoothly and server never stalls;
  // for huge directories (> 1600 files), scale per-part file cap to stay within the 64-part ceiling.
  const maxFilesPerPart = Math.max(25, Math.ceil(rows.length / 60));
  const maxBytesPerPart = 8 * MiB;
  let size = 0;
  for (const row of rows) {
    const sheet = 'file' in row;
    const metadata = sheet ? { path: row.path, data: '' } : row;
    const bytes = encoder.encode(JSON.stringify(metadata)).length + 1 +
      (sheet ? 4 * Math.ceil(row.file.size / 3) : 0);
    const current = parts[parts.length - 1];
    if (current.length > 0 && (current.length >= maxFilesPerPart || size + bytes > maxBytesPerPart)) {
      parts.push([]);
      size = 0;
    }
    parts[parts.length - 1].push(row);
    size += bytes;
  }
  if (parts.length > 64) throw new Error('目录过大，请分批选择较小的商品目录');
  return parts;
}

export async function scanBrowserFamily(
  shop: string,
  family: BrowserFamily,
  status: (message: string) => void,
  skipped: (reason: string) => void,
  signal: AbortSignal,
  options: { uploadOriginals?: boolean } = {},
): Promise<ScanFamilyResult> {
  const rows: Row[] = [];
  const imageFilesByHash = new Map<string, { file: File; path: string }>();
  for await (const { path, file } of familyFiles(family)) {
    signal.throwIfAborted();
    status('正在读取 ' + path);
    if (!file.size) {
      skipped(path + ' · 文件为空');
      continue;
    }
    if (sheetFile.test(path)) {
      if (file.size > 10 * MiB) skipped(path + ' · 规格文件超过 10 MB');
      else rows.push({ path, file });
      continue;
    }
    let preview: string | undefined;
    if (imageFile.test(path)) {
      if (file.size > 6 * MiB) {
        skipped(path + ' · 图片超过 6 MB');
        continue;
      }
      const hash = await fileHash(file, signal);
      if (!imageFilesByHash.has(hash)) imageFilesByHash.set(hash, { file, path });
      try {
        preview = await previewImage(file);
      } catch {
        rows.push({ path, hash, size: file.size, previewFailed: true });
        continue;
      }
      rows.push({ path, hash, size: file.size, preview });
      continue;
    }
    rows.push({ path, hash: await fileHash(file, signal), size: file.size });
  }
  const parts = splitIndex(rows);
  const scanId = parts.length > 1 ? crypto.randomUUID() : undefined;
  let finalResponse: ScanResponse | undefined;
  for (const [part, chunk] of parts.entries()) {
    const label = '正在上传索引 ' + family.name + (parts.length > 1 ? '（' + (part + 1) + '/' + parts.length + '）' : '');
    status(label);
    const files = await Promise.all(chunk.map(async (row) =>
      'file' in row ? { path: row.path, data: await fileData(row.file, 10) } : row,
    ));
    finalResponse = await postCatalogFile<ScanResponse>('browser-scan', {
      shop,
      folder: family.name,
      files,
      ...(scanId ? { scanId, part, parts: parts.length } : {}),
    }, (percent) => status(label + ' · ' + percent + '%'), signal);
  }

  const products = finalResponse?.products ?? [];
  const attachedHashes = new Set<string>();
  for (const product of products) {
    for (const asset of product.assets ?? []) {
      if (asset.source === 'browser' && asset.group !== '视频' && !asset.previewFailed && asset.hash) {
        attachedHashes.add(asset.hash);
      }
    }
  }

  let originalsUploaded = 0;
  let originalsSkipped = 0;
  let originalsFailed = 0;
  if (options.uploadOriginals !== false && attachedHashes.size > 0) {
    const hashes = [...attachedHashes];
    status('正在检查高清原图 · ' + family.name);
    let missingHashes = hashes;
    try {
      const check = await postCatalogFile<{ missing?: string[] }>('browser-original', { shop, hashes }, undefined, signal);
      if (Array.isArray(check?.missing)) missingHashes = check.missing;
    } catch (e) {
      if (signal.aborted) throw e;
    }
    originalsSkipped = Math.max(0, hashes.length - missingHashes.length);
    for (let i = 0; i < missingHashes.length; i++) {
      signal.throwIfAborted();
      const hash = missingHashes[i];
      const local = imageFilesByHash.get(hash);
      if (!local) continue;
      const base = local.path.split('/').pop() || local.path;
      const label = `上传高清原图 ${i + 1}/${missingHashes.length} · ${base}`;
      status(label);
      try {
        const res = await postCatalogFile<{ accepted?: boolean; error?: string }>('browser-original', {
          shop,
          hash,
          data: await fileData(local.file, 6),
        }, (percent) => status(`${label} · ${percent}%`), signal);
        if (res && res.accepted === false) {
          originalsFailed++;
          skipped(`${local.path} · ${res.error || '原图无法读取'}`);
        } else {
          originalsUploaded++;
        }
      } catch (e) {
        if (signal.aborted) throw e;
        originalsFailed++;
        skipped(`${local.path} · 原图上传失败（${e instanceof Error ? e.message : '请稍后重试'}）`);
      }
    }
  }

  const bindings = finalResponse?.artwork?.bindings;
  return {
    folder: family.name,
    productsCount: products.length,
    visualReadyCount: products.filter((p) => p.visualReady).length,
    skuMatched: bindings ? bindings.filter((b) => !!b.path).length : undefined,
    skuTotal: bindings ? bindings.length : undefined,
    unmatchedSkuPhotos: finalResponse?.artwork?.unmatched?.length,
    originalsUploaded,
    originalsSkipped,
    originalsFailed,
  };
}
