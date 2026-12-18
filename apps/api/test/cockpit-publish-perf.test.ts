import assert from 'node:assert/strict';
import test from 'node:test';
import { Commerce } from '../src/cockpit-commerce';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { existingVouchers } from '../src/cockpit-publish-voucher';
import { ShopSettings } from '../src/cockpit-phase-settings';
import { saveShopInventory, type ShopLiveItem } from '../src/cockpit-shop-catalog';
import type { Product } from '../src/cockpit-commerce-types';

function makeProduct(i: number): Product {
  const family = `FAM-${Math.floor(i / 2)}`;
  const model = `SC${100 + i}`;
  return {
    code: `prod-${i}`,
    merchantCode: model,
    name: `${model} Camera`,
    optionName: model,
    family,
    role: '主商品',
    category: '室内监控',
    tags: [],
    cost: 40 + i,
    packFee: 3,
    price: 599 + i * 10,
    weight: 0.45,
    dimensions: '12x10x8cm',
    params: { resolution: '4MP', network: i % 2 ? '4G' : 'WiFi' },
    paramStatus: 'confirmed',
    points: ['Clear Night Vision'],
    packing: ['Camera', 'Adapter'],
    assets: [{ group: '白底图', source: 'demo', hash: `h-${i}`, path: `${family}/white.jpg`, whiteVerified: true }],
    removed: [],
    edited: ['params'],
  };
}

function makeLiveItems(prefix: number, count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    id: prefix * 10000 + idx + 1,
    title: `SC${100 + idx} Security Camera`,
    sku: `SC${100 + idx}`,
    category: 'Home Security',
    status: 'NORMAL',
    price: 1299,
    weight: 0.45,
    images: [] as string[],
    urls: [] as string[],
    models: Array.from({ length: 12 }, (_, m) => ({
      id: (prefix * 10000 + idx) * 100 + m + 1,
      name: `SC${100 + idx}, ${m === 0 ? 'No Card' : `${m * 16}GB`}`,
      sku: `SC${100 + idx}+${m === 0 ? 'NOCARD' : `${m * 16}G`}`,
      price: 1299 + m * 100,
      stock: m < 8 ? 5000 : 0,
    })),
  }));
}

test('publish workbench read paths avoid O(P*L) scans, run fast at realistic scale, and invalidate immediately on write', async (t) => {
  const db = new CommerceStore(':memory:');
  t.after(() => db.close());

  class LocalCommerce extends Commerce {
    override readonly simulated = true;
    override readonly shop = 'sim-ph';
    override get db() {
      return db;
    }
  }
  const s = new LocalCommerce();

  const products = Array.from({ length: 60 }, (_, i) => makeProduct(i));
  for (const p of products) {
    db.put('phase-product/sim-ph', p.code, p);
  }
  saveShopInventory(db, 'sim-ph', 'FortCamHub', makeLiveItems(1, 20));
  saveShopInventory(db, 'sim-ph-2', 'Home Monitor_PH', makeLiveItems(2, 25));

  // Seed 12 open draft links each carrying 400 Shopee leaves to mirror production payload size
  const leaves = Array.from({ length: 400 }, (_, i) => ({ id: 1000 + i, path: `Electronics / Camera / Leaf ${i}` }));
  for (let i = 0; i < 12; i++) {
    const link = await s.links.create({ mains: [products[i * 2].code], targetShopId: 'sim-ph' }, 'sim-ph');
    const raw = db.get<any>('phase-link/sim-ph', link.id)!;
    raw.content.leaves = leaves;
    db.put('phase-link/sim-ph', link.id, raw);
  }

  // Seed 5 cross-family blueprints
  for (let i = 0; i < 5; i++) {
    s.blueprints.create({ mains: [products[i * 4].code, products[i * 4 + 2].code], name: `BP-${i}` }, 'sim-ph');
  }

  // Cold pass across all 5 workbench read endpoints
  const t0 = performance.now();
  const catalogList = s.catalog.list({});
  const links = s.links.list({}, 'sim-ph');
  const candidates = s.links.catalogCandidates({}, 'sim-ph');
  const blueprints = s.blueprints.list('sim-ph');
  const templates = s.templates.report('sim-ph', 'sim-ph-2');
  const coldMs = performance.now() - t0;

  assert.equal(catalogList.length, 60);
  assert.equal(links.length, 12);
  assert.ok(candidates.length > 0);
  assert.equal(blueprints.length, 5);
  assert.equal(templates.items.length, 25);
  assert.ok(coldMs < 300, `expected combined cold workbench reads < 300ms, got ${coldMs.toFixed(1)}ms`);

  // Warm pass (same DB state) should be near-instant
  const t1 = performance.now();
  const blueprints2 = s.blueprints.list('sim-ph');
  const templates2 = s.templates.report('sim-ph', 'sim-ph-2');
  const matches2 = s.shopCatalogMatches('sim-ph');
  const warmMs = performance.now() - t1;
  assert.equal(blueprints2.length, 5);
  assert.equal(templates2.items.length, 25);
  assert.ok(Object.keys(matches2).length === 60);
  assert.ok(warmMs < 20, `expected warm cached reads < 20ms, got ${warmMs.toFixed(1)}ms`);

  // Mutation immediately invalidates stateToken caches
  const tokenBefore = db.stateToken();
  s.blueprints.create({ mains: [products[30].code], name: 'BP-New' }, 'sim-ph');
  assert.notEqual(db.stateToken(), tokenBefore);
  assert.equal(s.blueprints.list('sim-ph').length, 6);
  assert.deepEqual(db.keys('shop-inventory').sort(), ['sim-ph', 'sim-ph-2']);
});

test('existingVouchers hydrates voucher details concurrently and ensureVouchers uses stale-while-revalidate', async (t) => {
  const now = Date.UTC(2026, 11, 17);
  t.mock.timers.enable({ apis: ['Date'], now });

  let active = 0;
  let peak = 0;
  let listCalls = 0;
  const nowSec = Math.floor(now / 1000);
  const platform = {
    get: async (path: string, q?: Record<string, unknown>) => {
      if (path === 'voucher/get_voucher_list') {
        listCalls++;
        return {
          voucher_list: Array.from({ length: 8 }, (_, i) => ({
            voucher_id: 3000 + i,
            voucher_type: 1,
          })),
          more: false,
        };
      }
      if (path === 'voucher/get_voucher') {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 25));
        active--;
        return {
          voucher_id: Number(q?.voucher_id),
          voucher_name: `V-${q?.voucher_id}`,
          voucher_type: 1,
          reward_type: 1,
          discount_amount: 50,
          min_basket_price: 200,
          usage_quantity: 100,
          current_usage: 5,
          start_time: nowSec - 600,
          end_time: nowSec + 7200,
        };
      }
      throw new Error('unexpected path ' + path);
    },
    post: async () => ({}),
  };

  const vouchers = await existingVouchers(platform);
  assert.equal(vouchers.length, 8);
  assert.ok(peak >= 2 && peak <= 6, `expected concurrent voucher hydration (2..6), got peak=${peak}`);

  const db = new CommerceStore(':memory:');
  t.after(() => db.close());
  const settings = new ShopSettings(db, 'shop-1', platform as any);
  const callsBefore = listCalls;
  await settings.ensureVouchers();
  assert.equal(listCalls, callsBefore + 1);

  // Within 5 minutes: served instantly without another Shopee call
  t.mock.timers.tick(120_000);
  await settings.ensureVouchers();
  assert.equal(listCalls, callsBefore + 1);

  // Past 5 minutes: returns immediately (non-blocking) while triggering background refresh
  t.mock.timers.tick(240_000);
  const tStart = performance.now();
  await settings.ensureVouchers();
  const elapsed = performance.now() - tStart;
  assert.ok(elapsed < 20, `expected stale-while-revalidate to return immediately, got ${elapsed.toFixed(1)}ms`);
  // Wait for background refresh to finish cleanly before test ends
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(listCalls, callsBefore + 2);
});
