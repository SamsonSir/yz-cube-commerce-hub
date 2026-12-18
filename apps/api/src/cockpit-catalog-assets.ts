import { excludedArtwork } from './cockpit-asset-matcher';
import { specFile, readScanParameters, type ScanParameters } from './cockpit-catalog-parameters';
import { createReadStream } from 'node:fs';
import { readdir, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute, posix } from 'node:path';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { SaxesParser } from 'saxes';
import sharp from 'sharp';
import { rasterBytes } from './cockpit-catalog-raster';
import { decrypt } from './crypto';
import { directoryInfo, fail, groupFor, safePath, type Candidate } from './cockpit-catalog';

export type Entry = { name: string; directory: boolean };
export interface AssetProvider {
  list(path: string): Promise<Entry[]>;
  open(path: string): Promise<Readable>;
}
export class MountProvider implements AssetProvider {
  constructor(private root: string) {}
  private async absolute(path: string) {
    const root = await realpath(this.root),
      target = await realpath(resolve(root, safePath(path, true)));
    const rel = relative(root, target);
    if (isAbsolute(rel) || rel === '..' || rel.startsWith('../')) fail('素材路径超出白名单目录');
    return target;
  }
  async list(path: string) {
    return (await readdir(await this.absolute(path), { withFileTypes: true }))
      .filter((e) => !e.name.startsWith('.') && (e.isDirectory() || e.isFile()))
      .map((e) => ({ name: e.name, directory: e.isDirectory() }));
  }
  async open(path: string) {
    return createReadStream(await this.absolute(path));
  }
}
export class DavProvider implements AssetProvider {
  private root: URL;
  constructor(
    url: string,
    private authorization: string,
    private request: typeof fetch = fetch,
  ) {
    this.root = new URL(url.endsWith('/') ? url : url + '/');
    if (
      this.root.protocol !== 'https:' ||
      this.root.username ||
      this.root.password ||
      this.root.search ||
      this.root.hash
    )
      fail('WebDAV 需要配置 HTTPS 根目录');
  }
  private url(path: string) {
    return new URL(safePath(path, true).split('/').map(encodeURIComponent).join('/'), this.root);
  }
  private async read(url: URL, method: string) {
    const r = await this.request(url, {
      method,
      headers: {
        Authorization: this.authorization,
        ...(method === 'PROPFIND' ? { Depth: '1', 'Content-Type': 'application/xml' } : {}),
      },
      body:
        method === 'PROPFIND'
          ? '<propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>'
          : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    });
    if (!r.ok || !r.body) throw Error('读取 WebDAV 目录或文件失败');
    return r;
  }
  async list(path: string) {
    const url = this.url(path);
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    const r = await this.read(url, 'PROPFIND'),
      entries: Entry[] = [];
    let inHref = false,
      href = '',
      directory = false;
    const parser = new SaxesParser({ xmlns: true });
    parser.on('opentag', (t) => {
      if (t.local === 'response') {
        href = '';
        directory = false;
      }
      if (t.local === 'href') inHref = true;
      if (t.local === 'collection') directory = true;
    });
    parser.on('text', (v) => {
      if (inHref) href += v;
    });
    parser.on('closetag', (t) => {
      if (t.local === 'href') inHref = false;
      if (t.local !== 'response') return;
      const u = new URL(href, url);
      if (u.origin !== url.origin) return;
      const parent = decodeURIComponent(url.pathname),
        child = decodeURIComponent(u.pathname).replace(/\/$/, '');
      if (!child.startsWith(parent)) return;
      const name = child.slice(parent.length);
      if (!name || name.includes('/') || name.startsWith('.')) return;
      entries.push({ name: safePath(name), directory });
    });
    parser.write((await bytes(Readable.fromWeb(r.body as any), 8 * 1024 * 1024)).toString()).close();
    return entries;
  }
  async open(path: string) {
    return Readable.fromWeb((await this.read(this.url(path), 'GET')).body as any);
  }
}
export function sources(): Map<string, AssetProvider> {
  const definitions = JSON.parse(process.env.COCKPIT_ASSET_SOURCES || '[]') as {
    id: string;
    root?: string;
    url?: string;
    encryptedAuthorization?: string;
  }[];
  return new Map(
    definitions.map((v) => [
      v.id,
      v.root
        ? new MountProvider(v.root)
        : new DavProvider(
            v.url!,
            decrypt(
              v.encryptedAuthorization!,
              Buffer.from(process.env.TOKEN_ENCRYPTION_KEY || '', 'base64'),
            ),
          ),
    ]),
  );
}
export async function bytes(stream: Readable, max = 24 * 1024 * 1024) {
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      const b = Buffer.from(chunk);
      size += b.length;
      if (size > max) fail('文件超过本次处理大小上限');
      parts.push(b);
    }
    return Buffer.concat(parts);
  } finally {
    stream.destroy();
  }
}
export async function thumbnail(data: Buffer) {
  return (
    'data:image/webp;base64,' +
    (
      await sharp(await rasterBytes(data,60e6), { limitInputPixels: 60e6 })
        .rotate()
        .resize(120, 120, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 55 })
        .toBuffer()
    ).toString('base64')
  );
}
export const resolution = (path: string) => posix.basename(path)
  .match(/(?:^|[^a-z0-9])(1080p?|[24]k)(?=[^a-z0-9]|$)/i)?.[1]
  .toUpperCase().replace(/^1080$/, '1080P');
// The same original may describe two different webcam resolutions.
export const scanAssetKey = (folder:string,path:string,hash:string) =>
  /webcam|网络摄像头/i.test(folder) ? (resolution(path)||'')+'/'+hash : hash;

export async function scan(provider: AssetProvider, source: string, folder: string, readParameters:ScanParameters = readScanParameters): Promise<Candidate> {
  safePath(folder);
  if (excludedArtwork(folder)) return fail('该目录已排除');
  const draft = directoryInfo(folder),
    seen = new Set<string>();
  let count = 0;
  async function walk(dir: string, depth: number) {
    if (depth > 12) fail('目录超过 12 层');
    for (const entry of await provider.list(dir)) {
      if (entry.name.startsWith('.')) continue;
      safePath(entry.name);
      const path = posix.join(dir, entry.name);
      if (excludedArtwork(path)) continue;
      if (++count > 5000) fail('请分批选择较小的商品目录');
      if (entry.directory) {
        await walk(path, depth + 1);
        continue;
      }
      if (specFile.test(path)) {
        await readParameters(draft, path, await bytes(await provider.open(path), 10 * 1024 * 1024));
        continue;
      }
      const group = groupFor(path);
      if (!group) continue;
      const hash = createHash('sha256');
      let thumb: string | undefined;
      if (group === '视频') {
        for await (const chunk of await provider.open(path)) hash.update(chunk);
      } else {
        const data = await bytes(await provider.open(path));
        hash.update(data);
        // A damaged image still has a fingerprint and an entry in the scan's failure list.
        thumb = await thumbnail(data).catch(() => undefined);
      }
      const key = hash.digest('hex');
      const identity = scanAssetKey(folder,path,key);
      if (!seen.has(identity)) {
        draft.assets.push({ source, path, group, hash: key, thumbnail: thumb,
          ...(group !== '视频' && !thumb ? {previewFailed: true} : {}) });
        seen.add(identity);
      }
    }
  }
  await walk(folder, 0);
  return draft;
}
