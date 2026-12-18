import { excludedArtwork } from './cockpit-asset-matcher';
import { specFile, readScanParameters, type ScanParameters } from './cockpit-catalog-parameters';
import sharp from 'sharp';
import { posix } from 'node:path';
import { directoryInfo, fail, groupFor, safePath } from './cockpit-catalog';
import { thumbnail } from './cockpit-catalog-assets';

export const originalLimit = 6 * 1024 * 1024;
export function decodeFile(data: unknown, max: number, message: string) {
  if (typeof data !== 'string' || !data || data.length > Math.ceil(max / 3) * 4) return fail(message);
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > max || bytes.toString('base64') !== data) return fail(message);
  return bytes;
}

async function safePreview(value: unknown) {
  const mime = typeof value === 'string' ? /^data:image\/(jpeg|webp);base64,/.exec(value) : null;
  if (!mime || typeof value !== 'string') return fail('预览图需要 JPG 或 WebP 格式');
  const data = decodeFile(value.slice(mime[0].length), 512 * 1024, '预览图需要在 512 KB 以内');
  try {
    const input = sharp(data, { limitInputPixels: 384 * 384 });
    const meta = await input.metadata();
    if (meta.format === mime[1] && meta.width <= 384 && meta.height <= 384)
      return await input.rotate().webp({ quality: 88 }).toBuffer();
  } catch { /* Reject malformed or incomplete previews. */ }
  return fail('预览图需要是 384 × 384 以内的有效图片');
}

async function safeThumbnail(value: unknown) {
  const mime = typeof value === 'string' ? /^data:image\/(jpeg|png|webp);base64,/.exec(value) : null;
  if (!mime || typeof value !== 'string') return fail('缩略图需要 JPG、PNG 或 WebP 格式');
  const bytes = decodeFile(value.slice(mime[0].length), 64 * 1024, '缩略图需要在 64 KB 以内');
  try {
    const meta = await sharp(bytes, { limitInputPixels: 120 * 120 }).metadata();
    if (meta.format === mime[1] && meta.width <= 120 && meta.height <= 120) return await thumbnail(bytes);
  } catch { /* Return the same input validation error for corrupt images. */ }
  return fail('缩略图需要是 120 × 120 以内的有效图片');
}

export type BrowserIndex = { folder: string; files: unknown; scanId?: string; part?: number; parts?: number };
async function mapBounded<T, R>(items: T[], concurrency: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  }));
  return results;
}
export async function browserIndex(folder: string, files: unknown, readParameters:ScanParameters = readScanParameters) {
  safePath(folder);
  if (excludedArtwork(folder)) return fail('该目录已排除');
  if (folder.includes('/') || folder.startsWith('.') || folder.length > 255) fail('商品文件夹名称无效');
  if (!Array.isArray(files) || files.length > 5000) return fail('每个商品目录最多 5000 个文件');
  const candidate = directoryInfo(folder);
  const paths: string[] = [];
  const previews: Record<string, string> = {};
  type MediaTask = {
    path: string;
    group: NonNullable<ReturnType<typeof groupFor>>;
    hash: string;
    previewFailed?: true;
    preview?: unknown;
    thumbnail?: unknown;
  };
  const specTasks: { path: string; bytes: Buffer }[] = [];
  const mediaTasks: MediaTask[] = [];
  for (const entry of files) {
    if (!entry || typeof entry !== 'object') fail('商品文件索引无效');
    const path = safePath(entry.path);
    const segments = path.split('/');
    if (segments[0] !== folder || segments.length < 2 || segments.length > 14 ||
        segments.some((segment) => segment.startsWith('.') || segment.length > 255)) fail('素材路径不属于所选商品目录');
    paths.push(path);
    if (excludedArtwork(path)) continue;
    if (specFile.test(path)) {
      const bytes = decodeFile(entry.data, 10 * 1024 * 1024, '规格文件需要在 10 MB 以内');
      specTasks.push({ path, bytes });
      continue;
    }
    const group = groupFor(path);
    if (!group || entry.data !== undefined || !Number.isSafeInteger(entry.size) || entry.size <= 0 ||
        typeof entry.hash !== 'string' || !/^[a-f0-9]{64}$/.test(entry.hash))
      return fail('请提交图片或视频的文件索引');
    if (group !== '视频' && entry.size > originalLimit) fail('请选择 6 MB 以内的原图');
    if (entry.previewFailed !== undefined) {
      if (entry.previewFailed !== true || group === '视频' || entry.preview !== undefined || entry.thumbnail !== undefined)
        return fail('图片预览失败标记无效');
      mediaTasks.push({ path, group, hash: entry.hash, previewFailed: true });
      continue;
    }
    if (group === '视频' && (entry.thumbnail !== undefined || entry.preview !== undefined)) fail('视频只需文件索引');
    mediaTasks.push({ path, group, hash: entry.hash, preview: entry.preview, thumbnail: entry.thumbnail });
  }
  if (new Set(paths).size !== paths.length) fail('商品目录中包含重复文件路径');
  for (const { path, bytes } of specTasks) {
    try {
      await readParameters(candidate, path, bytes);
    } catch {
      if (mediaTasks.length > 0 && /\.(pdf|docx)$/i.test(path)) {
        (candidate.parameterNotes ??= []).push('参数文件无法自动读取 · ' + posix.basename(path));
        continue;
      }
      return fail('规格文件无法读取：' + posix.basename(path));
    }
  }
  const processed = await mapBounded(mediaTasks, 4, async (task) => {
    if (task.previewFailed) {
      return { asset: { source: 'browser' as const, path: task.path, group: task.group, hash: task.hash, previewFailed: true as const } };
    }
    const preview = task.preview !== undefined ? await safePreview(task.preview) : undefined;
    const thumb = task.group === '视频' ? undefined : preview ? await thumbnail(preview) : await safeThumbnail(task.thumbnail);
    return {
      asset: { source: 'browser' as const, path: task.path, group: task.group, hash: task.hash, thumbnail: thumb },
      previewBase64: preview ? preview.toString('base64') : undefined,
    };
  });
  for (const item of processed) {
    if (item.previewBase64) previews[item.asset.hash] = item.previewBase64;
    candidate.assets.push(item.asset);
  }
  return { candidate, paths, previews };
}
