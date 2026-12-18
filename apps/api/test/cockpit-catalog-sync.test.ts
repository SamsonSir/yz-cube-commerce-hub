import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { PhaseCatalog } from '../src/cockpit-phase-catalog';
import { syncCatalog, syncStatus } from '../src/cockpit-catalog-sync';
import { allowsCommerceRoute } from '../src/cockpit-members';

test('sync is incremental, protects operator inputs and keeps missing products', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sync-'));
  const db = new CommerceStore(':memory:');
  const c = new PhaseCatalog(db, 'sample');
  const prev = { ...process.env };
  t.after(async () => {
    db.close();
    process.env = prev;
    await rm(root, { recursive: true, force: true });
  });
  process.env.COCKPIT_CATALOG_SYNC_SOURCE = 'products';
  process.env.COCKPIT_ASSET_SOURCES = JSON.stringify([{ id: 'products', root }]);
  delete process.env.COCKPIT_PRICE_FILE;
  const folder = join(root, 'webcam');
  await mkdir(folder);
  const image = await sharp({ create: { width: 100, height: 100, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  for (const name of ['1080', '2k', '4K']) await writeFile(join(folder, name + '.png'), image);
  assert.equal((await syncCatalog(c))?.added, 3);
  assert.equal(await syncCatalog(c), undefined);
  assert.equal((await syncCatalog(c, true))?.unchanged, 1);
  const first = c.list()[0];
  c.edit(first.id, { version: first.version, fields: { cost: 42, category: '测试品类' } });
  await writeFile(join(folder, 'other.png'), image);
  assert.equal((await syncCatalog(c, true))?.updated, 3);
  assert.equal(c.detail(first.id).cost, 42);
  assert.equal(c.detail(first.id).category, '测试品类');
  assert.equal(c.detail(first.id).costHistory[0].source, '人工填写');
  await rename(folder, join(root, '.missing'));
  assert.deepEqual((await syncCatalog(c, true))?.missing, ['webcam']);
  assert.equal(c.products().length, 3);
  assert.equal(syncStatus(c).history.length, 4);
});
test('batch grouping preserves other fields and rejects stale edits atomically', () => {
  const db = new CommerceStore(':memory:');
  try {
    const c = new PhaseCatalog(db, 'test');
    const rows = ['YZ01', 'YZ02'].map((merchantCode) =>
      c.create({ merchantCode, name: merchantCode, type: '主商品', category: '灯泡' }),
    );
    const items = rows.map((p) => ({ id: p.id, version: p.version, groupId: 'indoor', points: ['高清'] }));
    assert.throws(() => c.assignGroups([items[0], { ...items[1], version: 'stale' }], ['indoor']));
    assert.equal(c.detail(items[0].id).catalogGroup, undefined);
    assert.throws(() => c.assignGroups(items, ['outdoor']));
    c.assignGroups(items, ['indoor']);
    assert.equal(c.detail(items[0].id).catalogGroup, 'indoor');
    assert.deepEqual(c.detail(items[1].id).points, ['高清']);
    for (const name of ['sync', 'suggest', 'assign-groups']) {
      const route = '/api/v1/cockpit/commerce/products/' + name;
      assert.ok(allowsCommerceRoute('operator', 'POST', route));
      assert.ok(!allowsCommerceRoute('viewer', 'POST', route));
    }
  } finally {
    db.close();
  }
});

test('price changes are recorded, manual costs and unresolved files are preserved', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'catalog-prices-'));
  const previous = { ...process.env };
  const db = new CommerceStore(':memory:');
  const catalog = new PhaseCatalog(db, 'cost-check');
  t.after(async () => {
    db.close();
    process.env = previous;
    await rm(root, { recursive: true, force: true });
  });
  process.env.COCKPIT_ASSET_SOURCES = JSON.stringify([{ id: 'demo', root }]);
  process.env.COCKPIT_CATALOG_SYNC_SOURCE = 'demo';
  const prices = join(root, '价格.csv');
  process.env.COCKPIT_PRICE_FILE = prices;
  await mkdir(join(root, 'YZ123'));
  const update = (v: number) =>
    writeFile(prices, '商品编码,商品名称,类型,成本,闪购价格\nYZ123,主机,主机,' + v + ',120');
  await update(32);
  const first = await syncCatalog(catalog, true);
  assert.deepEqual(first?.errors, []);
  assert.equal(first?.prices, 1);
  assert.equal(catalog.detail('YZ123').cost, 32);
  await update(40);
  await syncCatalog(catalog, true);
  const changed = catalog.detail('YZ123');
  assert.equal(changed.costHistory[0].from, 32);
  assert.equal(changed.costHistory[0].to, 40);
  assert.equal(changed.costHistory[0].source, '价格表');
  catalog.edit(changed.id, { version: changed.version, fields: { cost: 43 } });
  await update(42);
  await syncCatalog(catalog, true);
  const kept = catalog.detail('YZ123');
  assert.equal(kept.cost, 43);
  assert.ok(kept.scanNotes.some((n) => n.includes('已保留人工成本')));
  await rename(prices, prices + '.missing');
  assert.ok((await syncCatalog(catalog, true))?.errors.length);
  assert.equal(catalog.detail('YZ123').cost, 43);
});
