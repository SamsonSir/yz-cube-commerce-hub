import { readdir, stat, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { digest, fail, safePath } from './cockpit-catalog';
import type { PhaseCatalog } from './cockpit-phase-catalog';

type Summary = {
  at: string;
  added: number;
  updated: number;
  unchanged: number;
  missing: string[];
  errors: string[];
  prices: number;
  pending: number;
  changed: string[];
};
type Previous = { folders: Record<string, string>; priceKey?: string; history: Summary[] };
const source = () => process.env.COCKPIT_CATALOG_SYNC_SOURCE?.trim();
export const enabled = () => !!source();
export const intervalMinutes = () =>
  Math.max(5, Math.min(1440, Math.floor(Number(process.env.COCKPIT_CATALOG_SYNC_MINUTES) || 60)));

// Only traverse real directories below the mount. Reading file metadata avoids
// re-decoding every original or paying for recognition on every poll.
async function signature(root: string, folder: string) {
  const records: string[] = [];
  let count = 0;
  async function walk(path: string, depth: number) {
    if (depth > 12) fail('目录层级过深');
    for (const entry of await readdir(join(root, path), { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      if (++count > 5000) fail('目录过大');
      const child = join(path, safePath(entry.name));
      if (entry.isDirectory()) await walk(child, depth + 1);
      else if (entry.isFile()) {
        const file = await stat(join(root, child));
        records.push(JSON.stringify([child, file.size, file.mtimeMs, file.ctimeMs]));
      }
    }
  }
  if ((await realpath(join(root, folder))) !== join(root, folder)) fail('不支持目录链接');
  await walk(folder, 0);
  return digest(JSON.stringify(records.sort()));
}
const key = (c: PhaseCatalog) => JSON.stringify([c.shop, source()]);
function load(c: PhaseCatalog): Previous {
  return c.db.get<Previous>('catalog-sync', key(c)) ?? { folders: {}, history: [] };
}
export function syncStatus(c: PhaseCatalog) {
  return { enabled: enabled(), interval: intervalMinutes(), history: load(c).history };
}
export async function syncCatalog(c: PhaseCatalog, manual = false) {
  const id = source() || fail('尚未配置定时同步的商品目录');
  const prior = load(c);
  if (
    !manual &&
    prior.history.length &&
    Date.now() - Date.parse(prior.history[0].at) < intervalMinutes() * 60000
  )
    return;
  const catalogKey = () =>
    digest(
      JSON.stringify(
        c
          .products()
          .map((p) => [p.code, p.merchantCode, p.name, p.optionName])
          .sort(),
      ),
    );
  const report: Summary = {
    at: new Date().toISOString(),
    added: 0,
    updated: 0,
    unchanged: 0,
    missing: [],
    errors: [],
    prices: 0,
    pending: 0,
    changed: [],
  };
  const folders = new Map(Object.entries(prior.folders));
  let priceKey = prior.priceKey;
  try {
    const defs: { id: string; root?: string }[] = JSON.parse(process.env.COCKPIT_ASSET_SOURCES || '[]');
    const matches = defs.filter((d) => d.id === id && d.root);
    if (matches.length !== 1) fail('目录配置不唯一');
    const root = await realpath(matches[0].root!);
    const names = await c.folders(id);
    const current = new Set(names);
    for (const old of folders.keys())
      if (!current.has(old)) {
        report.missing.push(old);
        folders.delete(old); // Forget only the fingerprint. Never remove a product.
      }
    for (const name of names.sort()) {
      try {
        const sig = await signature(root, safePath(name));
        if (sig === folders.get(name)) {
          report.unchanged++;
          continue;
        }
        const before = new Set(c.products().map((p) => p.code));
        const result = await c.scan(id, name);
        for (const p of result.products) before.has(p.id) ? report.updated++ : report.added++;
        report.changed.push(name);
        folders.set(name, sig);
      } catch {
        report.errors.push(name + ' · 请核对商品编码、目录及文件格式');
      }
    }
    const prices = process.env.COCKPIT_PRICE_FILE;
    if (prices && report.errors.length) report.errors.push('部分目录扫描失败，已暂停本轮价格更新');
    if (prices && names.length && !report.errors.length) {
      try {
        if ((await stat(prices)).size > 16 * 1024 * 1024) fail('价格表过大');
        const data = await readFile(prices);
        const priceSignature = () => digest(JSON.stringify([digest(data), catalogKey()]));
        const next = priceSignature();
        if (priceKey !== next || report.changed.length) {
          const input = {
            kind: 'prices' as const,
            data: data.toString('base64'),
            name: prices.split('/').pop(),
          };
          const preview = await c.importSheet({ ...input, preview: true });
          if (!preview.previewToken) fail('请重新预览价格表');
          const applied = await c.importSheet({ ...input, previewToken: preview.previewToken });
          report.prices = applied.count;
          report.pending = applied.pending.length;
          priceKey = priceSignature();
        }
      } catch {
        report.errors.push('价格表 · 请检查表格格式或手动预览匹配结果');
      }
    }
  } catch {
    report.errors.push('无法读取商品目录，请检查群晖挂载与只读配置');
  }
  report.at = new Date().toISOString();
  c.db.put('catalog-sync', key(c), {
    folders: Object.fromEntries(folders),
    priceKey,
    history: [report, ...prior.history].slice(0, 20),
  });
  return report;
}
