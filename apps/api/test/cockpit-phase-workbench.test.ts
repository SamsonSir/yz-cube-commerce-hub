process.env.COCKPIT_OFFLINE = 'true';
process.env.NODE_ENV = 'test';
delete process.env.COCKPIT_COMMERCE_SHOP_ID;
import 'reflect-metadata';
import { BadGatewayException } from '@nestjs/common';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { checkBrowserPhotos, request } from './commerce-test-http';
import type { Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Commerce, CommerceAccess } from '../src/cockpit-commerce';
import { allowsMemberRoute } from '../src/cockpit-members';
import { createExamples } from '../src/cockpit-phase-examples';
import type { ExecutionContext } from '@nestjs/common';
import sharp from 'sharp';
import { simulationAi } from '../src/cockpit-phase-ai';
import type { Product } from '../src/cockpit-commerce-types';
import { saveShopInventory } from '../src/cockpit-shop-catalog';

async function setup(t: { after(fn: () => Promise<void>): void }) {
  const dir = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'phase-workbench-'));
  const old = process.env.COCKPIT_COMMERCE_DIR;
  process.env.COCKPIT_COMMERCE_DIR = dir;
  const s = new Commerce();
  t.after(async () => {
    s.onModuleDestroy();
    if (old === undefined) delete process.env.COCKPIT_COMMERCE_DIR;
    else process.env.COCKPIT_COMMERCE_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
  return s;
}
test('three example links reach live through catalog confirmation, local actions, selection, frozen styles and discount retry', async (t) => {
  const s = await setup(t);
  const {
    ids: [space, web, bulb],
  } = await createExamples(s);
  const links = s.links;
  assert.deepEqual((await createExamples(s)).ids, [space, web, bulb]);
  let v = links.detail(space);
  const part = s.catalog.product(v.grid.rows.find(row => row.enabled && row.parts.length)!.parts[0]);
  assert.equal(part.role, '配件');
  s.catalog.putProduct({ ...part, params: {}, paramStatus: 'pending' });
  assert.ok(!links.detail(space).issues.some(issue => issue.key === 'parameters' && issue.keys?.includes(part.code)));
  v = links.detail(space);
  assert.equal(v.status, 'ready', JSON.stringify(v.issues));
  assert.equal(v.summary.promo[0], 829);
  assert.equal(
    Math.min(...v.grid.rows.filter((r) => r.main === 'robot2').map((r) => r.marginAfter!)).toFixed(1),
    '-4.7',
  );
  v = await links.content(space, 'hero.generate', { revision: v.revision, method: 'ai' });
  v = await links.content(space, 'hero.select', { revision: v.revision, image: v.content.covers[1].image });
  v = await links.content(space, 'title.select', { revision: v.revision, kind: '卖点优先' });
  const activeStyle = { ...v.style };
  await links.publish(space, { revision: v.revision }, 'operator-test');
  await s.queue.run(space);
  assert.equal(links.detail(space).status, 'live', JSON.stringify(links.detail(space).progress));
  assert.equal(links.detail(space).readOnly, true);
  // merchantCode is optional: blank-code Q20 webcams auto-generate distinct readable SKUs without blocking on 'code'
  assert.equal(
    links.detail(web).issues.some((i) => i.key === 'code'),
    false,
  );
  assert.deepEqual(
    links.detail(web).grid.rows.map((r) => r.sku),
    ['Q20-1080P', 'Q20-2K', 'Q20-4K'],
  );
  const items = [];
  for (const id of links.detail(web).spec.mains) {
    const p = await s.catalog.recognize(id);
    items.push({ id, version: p.version, params: p.proposedParams, merchantCode: 'DEMO-' + id });
  }
  s.catalog.confirm({ items });
  v = links.detail(web);
  v = await links.content(web, 'category.select', { id: 1103, revision: v.revision });
  assert.ok(v.issues.some((i) => i.key === 'iface'));
  v = await links.content(web, 'attribute.set', { key: 'iface', value: 'USB-A', revision: v.revision });
  assert.equal(v.status, 'ready', JSON.stringify(v.issues));
  await links.publish(web, { revision: v.revision }, 'operator-test');
  await s.queue.run(web);
  assert.equal(links.detail(web).status, 'live');
  v = links.detail(bulb);
  assert.equal(v.summary.count, 40);
  assert.ok(v.issues.some((i) => i.key === 'loss'));
  assert.ok(v.issues.some(i => i.key === 'depth'));
  v = await links.edit(bulb,{revision:v.revision,spec:{original:2149}});
  const row = v.grid.rows.find((r) => r.margin !== null && r.margin < 0)!;
  v = links.row(bulb, {
    action: 'confirmLoss',
    key: row.key,
    signature: row.lossSignature,
    revision: v.revision,
  });
  assert.equal(v.status, 'ready', JSON.stringify(v.issues));
  const c = s.settings.read();
  const preview = links.pricing({ ...c.pricing, floor: 25 });
  assert.equal(preview.after.links, 1);
  assert.ok(preview.after.belowFloor > preview.before.belowFloor);
  assert.throws(() => links.pricing({ ...c.pricing, floor: 25 }, 'old', true), /重新预览/);
  links.pricing({ ...c.pricing, floor: 25 }, preview.token, true);
  assert.equal(links.detail(space).pricing?.floor, c.pricing.floor);
  const repriced = links.detail(bulb);
  assert.equal(repriced.pricing?.floor, 25);
  assert.deepEqual(repriced.summary.original,[2149]);
  assert.ok(repriced.issues.some(i => i.key === 'depth'));
  const revert = links.pricing(c.pricing);
  links.pricing(c.pricing,revert.token,true);
  const oldSnapshot = s.db.get<any>('phase-link/' + s.shop, web);
  const oldWarnings = oldSnapshot.frozen.grid.warnings;
  delete oldSnapshot.frozen.pricing;
  s.db.put('phase-link/' + s.shop, web, oldSnapshot);
  assert.equal(links.detail(web).pricing, undefined);
  assert.deepEqual(links.detail(web).grid.warnings, oldWarnings);
  const { SimulatedCommerce } = await import('../src/cockpit-publish-simulation');
  new SimulatedCommerce(s.db, s.shop).failNext(2);
  await links.publish(bulb, { revision: v.revision }, 'operator-test');
  await s.queue.run(bulb);
  v = links.detail(bulb);
  assert.equal(v.status, 'failed');
  const item = v.itemId;
  v = await links.retry(bulb);
  assert.equal(v.itemId, item);
  assert.equal(v.status, 'live');
  assert.equal(v.receipts?.discount?.models.length, 40);
  for (const r of v.grid.rows) assert.equal(v.estimated?.[r.sku], r.final);
  const style = { id: 'studio-white' };
  assert.equal(links.stylePreview({ style }).frozen, 3);
  assert.deepEqual(
    links.detail(space).platform?.logistics.map((v) => v.id),
    [7001, 7002],
  );
  s.heroStyles.choose(style.id);
  assert.deepEqual(links.detail(space).style, activeStyle);
  const draft = await links.create({ mains: ['robot3'] });
  assert.deepEqual(draft.style, { theme: style.id, layout: 'list' });
  assert.equal(s.catalog.detail('robot3').uses, 2);
});

test('moving a live link only changes its scenario label and preserves frozen promotion receipts', async t => {
  const s = await setup(t);
  const {ids:[id]} = await createExamples(s);
  const initial = s.links.detail(id);
  await s.links.publish(id, {revision:initial.revision}, 'tester');
  const before = await s.queue.run(id);
  const config = s.links.group({revision:s.settings.read().revision, name:'客厅'});
  const groupId = config.groups.at(-1)!.id;
  assert.deepEqual(Object.keys(config.groups.at(-1)!).sort(), ['id','name']);
  s.settings.setDefaultPromotion({revision:config.revision, mode:'original', discountId:null, voucherId:null});
  const current = s.links.detail(id);
  assert.equal(current.promotionMode, 'auto');
  assert.throws(() => s.links.move({ids:[id],groupId,revisions:{[id]:current.revision - 1}}), /资料已更新/);
  s.links.move({ids:[id],groupId,revisions:{[id]:current.revision}});
  assert.equal(s.links.detail(id).group.name, '客厅');
  assert.deepEqual(s.links.detail(id).discount, initial.discount);
  assert.equal(s.links.detail(id).activities?.discountId, before.receipts?.discount?.id);
  assert.deepEqual(s.db.get('job',id), before);
});

test('signed scope overrides preview headers and scopes commerce routes by shop and role', () => {
  const access = new CommerceAccess(),
    path = '/api/v1/cockpit/commerce/links';
  const scope = {
    shops: ['sim-ph'],
    name: '运营',
    role: 'operator' as const,
    enabled: true,
    revision: 1,
    sales: false,
    commission: false,
  };
  const permit = (method: string, shops: string[], query = {}, route = path) =>
    access.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({
          cockpitScope: { ...scope, shops },
          method,
          path: route,
          query,
          headers: { 'x-cockpit-member': 'admin' },
        }),
      }),
    } as unknown as ExecutionContext);
  assert.equal(allowsMemberRoute(scope, 'GET', '/api/v1/cockpit/commerce/config/discounts'), true);
  assert.equal(allowsMemberRoute(scope, 'GET', '/api/v1/cockpit/commerce/config/users'), false);
  assert.equal(allowsMemberRoute(scope, 'GET', '/api/v1/cockpit/commerce/users'), false);
  assert.ok(allowsMemberRoute(scope, 'GET', path));
  assert.ok(permit('GET', ['sim-ph']));
  assert.throws(() => permit('POST', ['sim-ph'], {}, '/api/v1/cockpit/commerce/config/detail-themes'), /权限/);
  assert.throws(() => permit('PATCH', ['sim-ph']), /权限/);
  assert.equal(allowsMemberRoute(scope, 'POST', path), true);
  const root = '/api/v1/cockpit/commerce';
  for (const suffix of ['products/scan','products/import','products/confirm','products/p/recognize','products/p/white','products/p/images','links','links/l/content/title.select','links/l/row','links/l/retry','links/l/publish','batch/publish','batch/move']) {
    assert.ok(allowsMemberRoute(scope,'POST',root+'/'+suffix), suffix);
    assert.equal(allowsMemberRoute({...scope,role:'finance'},'POST',root+'/'+suffix), false);
  }
  assert.ok(allowsMemberRoute(scope,'PATCH',root+'/products/p'));
  assert.ok(allowsMemberRoute(scope,'PATCH',root+'/links/l'));
  assert.ok(allowsMemberRoute(scope,'GET',root+'/config/hero-styles'));
  assert.equal(allowsMemberRoute(scope,'POST',root+'/config/hero-styles/choose'),false);
  assert.equal(allowsMemberRoute(scope,'POST',root+'/members'),false);
  assert.ok(permit('POST', ['sim-ph'], {}, path + '/id/publish'));
  assert.throws(() => permit('POST', [], {}, path + '/id/publish'), /权限/);
  assert.throws(() => permit('GET', []), /权限/);
  assert.throws(() => permit('GET', ['sim-ph'], { shop: 'other' }), /范围/);
});

async function withGateway(t: Parameters<typeof setup>[0], run: (server: Server, commerce: Commerce) => Promise<void>) {
  await setup(t);
  const old = process.env.COCKPIT_OFFLINE;
  process.env.COCKPIT_OFFLINE = 'true';
  const { createTeamApp } = await import('../src/team-main');
  const app = await createTeamApp();
  try {
    await app.init();
    await run(app.getHttpServer(),app.get(Commerce));
  } finally {
    await app.close();
    if (old === undefined) delete process.env.COCKPIT_OFFLINE;
    else process.env.COCKPIT_OFFLINE = old;
  }
}

test('offline HTTP falls back to a thumbnail and returns the required originals before image editing', async (t) => {
  await withGateway(t, async (server) => checkBrowserPhotos(server, 'sim-ph'));
});

test('HTTP refuses to create a link without its first host, bodyless or empty', async (t) => {
  await withGateway(t, async (server) => {
    for (const result of [await request(server, 'POST', '/links'), await request(server, 'POST', '/links', {})]) {
      assert.equal(result.status, 400, JSON.stringify(result.data));
      assert.match(result.data.message, /请先选主商品/);
    }
    assert.deepEqual((await request(server, 'GET', '/links')).data, []);
  });
});

test('HTTP publish exposes background review, failed step and confirmed prices after retry', async (t) => {
  const previous = process.env.COCKPIT_REVIEW_INTERVAL_MS;
  process.env.COCKPIT_REVIEW_INTERVAL_MS = '20';
  try {
    await withGateway(t, async (server) => {
      const examples = await request(server, 'POST', '/simulation/examples');
      assert.equal(examples.status, 201);
      const path = '/links/' + examples.data.ids[0];
      const draft = (await request(server, 'GET', path)).data;
      assert.equal(draft.status, 'ready');
      await request(server, 'POST', '/simulation/fail-next', {step: 2});
      const submitted = await request(server, 'POST', path + '/publish', {revision: draft.revision});
      assert.equal(submitted.status, 201);
      assert.equal(submitted.data.status, 'running');
      let current = submitted.data;
      const deadline = Date.now() + 10000;
      while (current.status === 'running' && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
        current = (await request(server, 'GET', path)).data;
      }
      assert.equal(current.status, 'failed');
      assert.equal(current.progress[1].retryLabel, '重试第②步');
      const retried = await request(server, 'POST', path + '/retry');
      assert.equal(retried.status, 201);
      assert.equal(retried.data.status, 'live');
      assert.equal(retried.data.itemId, current.itemId);
      assert.equal(retried.data.receipts.discount.models.length, draft.summary.count);
      for (const row of draft.grid.rows) assert.equal(retried.data.estimated[row.sku], row.final);
    });
  } finally {
    if (previous === undefined) delete process.env.COCKPIT_REVIEW_INTERVAL_MS;
    else process.env.COCKPIT_REVIEW_INTERVAL_MS = previous;
  }
});

test('offline gateway registers the HTTP workspace, saves a draft and rejects a stale revision', async (t) => {
  await withGateway(t, async (server) => {
    assert.equal((await request(server, 'GET', '')).data.simulated, true);
    assert.equal((await request(server, 'POST', '/simulation/examples')).status, 201);
    const result = await request(server, 'POST', '/links', { name: '待选主商品', mains: ['robot3'] });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    assert.equal(result.data.name, '待选主商品');
    assert.equal(
      (await request(server, 'PATCH', '/links/' + result.data.id, { name: '新名称', revision: 1 })).status,
      200,
    );
    assert.equal(
      (await request(server, 'PATCH', '/links/' + result.data.id, { name: '旧页面', revision: 1 })).status,
      409,
    );
    assert.equal(
      (await request(server, 'GET', '/links?search=' + encodeURIComponent('新名称'))).data.length,
      1,
    );
  });
});

test('legacy default group promotions migrate once and record discarded group-specific campaigns', async t => {
  const s = await setup(t);
  const {defaultPromotion, ...legacy} = s.settings.read();
  const groups = [
    {id:'default', name:'默认组', discountId:44, voucherId:null},
    {id:'old', name:'单独活动', discountId:55, voucherId:66},
    {id:'same', name:'同活动', discountId:44, voucherId:null},
  ];
  s.db.put('phase-config',s.shop,{...legacy,groups});
  const migrated = s.settings.read();
  assert.deepEqual(migrated.defaultPromotion, {mode:'auto',discountId:44,voucherId:null});
  assert.deepEqual(migrated.groups, groups.map(({id,name}) => ({id,name})));
  assert.deepEqual(s.db.get('phase-promotion-migration',s.shop), {previousGroups:[groups[1]]});
  assert.deepEqual(s.settings.read(),migrated);
  assert.deepEqual(s.db.get('phase-promotion-migration',s.shop), {previousGroups:[groups[1]]});
});

test('HTTP restricts store settings to admins and permits publishing only for assigned operators', async (t) => {
  await withGateway(t, async server => {
    const previous = process.env.COCKPIT_STATE_FILE;
    const stateFile = join(process.env.COCKPIT_COMMERCE_DIR!, 'workbench.json');
    const { initialState } = await import('../src/cockpit-workbench');
    const state = initialState();
    for (const [id, shop, role] of [['own','sim-ph','operator'],['other','another','operator'],['finance','sim-ph','finance']] as const) {
      state.members.push({...state.members[0], id, name:id, shops:[shop], role});
    }
    await writeFile(stateFile, JSON.stringify(state));
    process.env.COCKPIT_STATE_FILE = stateFile;
    try {
      const examples = await request(server, 'POST', '/simulation/examples');
      const path = '/links/' + examples.data.ids[0];
      const draft = await request(server, 'GET', path, undefined, 'own');
      assert.equal(draft.status, 200);
      const payload = {revision:draft.data.revision};
      for (const actor of ['other','finance']) assert.equal((await request(server, 'POST', path+'/publish', payload, actor)).status, 403);
      for (const action of ['pricing','style-preview','hero-styles','hero-styles/choose','promotion','default-promotion','group']) {
        assert.equal((await request(server, 'POST', '/config/'+action, {}, 'own')).status, 403);
      }
      assert.equal((await request(server, 'POST', '/simulation/fail-next', {step:2}, 'own')).status, 403);
      const submitted = await request(server, 'POST', path+'/publish', payload, 'own');
      assert.equal(submitted.status, 201, JSON.stringify(submitted.data));
      assert.equal(submitted.data.status, 'running');
    } finally {
      if (previous === undefined) delete process.env.COCKPIT_STATE_FILE;
      else process.env.COCKPIT_STATE_FILE = previous;
    }
  });
});

test('a combination toggle applies to every host in one revision and preserves other combinations',async t=>{
  const s=await setup(t), {ids:[,,id]}=await createExamples(s);
  const before=s.links.detail(id);
  const selected=before.grid.rows.find(r=>r.parts.includes('card32')&&r.parts.length===1)!;
  const body={action:'setCombination',key:selected.key,fields:{enabled:false},revision:before.revision};
  const changed=s.links.row(id,body);
  assert.equal(changed.revision,before.revision+1);
  assert.equal(changed.grid.rows.filter(r=>!r.enabled).length,2);
  assert.equal(changed.grid.rows.filter(r=>r.parts.includes('card32')&&r.parts.length===1&&r.enabled).length,0);
  assert.throws(()=>s.links.row(id,body),/刷新/);
  const restored=s.links.row(id,{...body,fields:{enabled:true},revision:changed.revision});
  assert.equal(restored.summary.count,40);
});


test('offline HTTP serves the optimizer, applies the selected title and reads back the observing version', async (t) => {
  await withGateway(t, async (server, commerce) => {
    const examples = await createExamples(commerce),
      link = examples.ids[0];
    // A preexisting platform item precedes the first locally published link.
    commerce.db.put('simulation/' + commerce.shop + '/item', '1000', {
      item_id: 1000,
      item_status: 'NORMAL',
      item_name: 'Indoor Camera',
      category_id: 1103,
      image: { image_id_list: ['cover', 'detail'] },
    });
    const draft = commerce.links.detail(link);
    await commerce.links.publish(link, { revision: draft.revision }, 'operator');
    await commerce.queue.run(link);
    const id = commerce.links.detail(link).itemId!;
    assert.equal(id, 1001);
    const stats = await request(server, 'GET', '/optimize');
    assert.equal(stats.status, 200);
    assert.equal(stats.data.rows.find((row: { id: number }) => row.id === id).judgment.issue, 'lowimp');
    assert.equal((await request(server, 'GET', '/optimize/count')).data.count, 1);
    const path = '/optimize/' + id;
    const plan = await request(server, 'POST', path + '/analyze', { what: 'title' });
    assert.equal(plan.status, 201, JSON.stringify(plan.data));
    const update = await request(server, 'POST', path + '/apply', { token: plan.data.token, index: 1 });
    assert.equal(update.data.version, 2, JSON.stringify(update.data));
    const changed = (await request(server, 'GET', '/optimize')).data.rows.find(
      (row: { id: number }) => row.id === id,
    );
    assert.equal(changed.title, plan.data.options[1].text);
    assert.equal(changed.judgment.status, 'watch');
    assert.equal((await request(server, 'GET', '/optimize/count')).data.count, 0);
    assert.equal(changed.history[0].before.remote, draft.summary.title);
    const display = commerce.links.detail(link);
    assert.equal(display.content.title, changed.title);
    assert.equal(display.summary.title, changed.title);
    assert.equal(
      commerce.db.get<any>('phase-link/' + commerce.shop, link)?.frozen.review.title,
      draft.summary.title,
    );
  });
});

test('browser folder thumbnails prepare a link; missing originals pause the whole publish selection before enqueue', async (t) => {
  const s = await setup(t);
  const { ids: [first] } = await createExamples(s);
  const { default: sharp } = await import('sharp');
  const { digest } = await import('../src/cockpit-catalog');
  const { thumbnail } = await import('../src/cockpit-catalog-assets');
  const { BrowserOriginalsRequired } = await import('../src/cockpit-browser-originals');
  const original = await sharp({create: {width: 321, height: 210, channels: 3, background: '#baeabc'}}).png().toBuffer();
  const hash = digest(original);
  const host = s.catalog.product('robot3');
  host.assets.push({
    source: 'browser', group: '详情图', path: '机器人/详情图/angle.png', hash,
    thumbnail: await thumbnail(original),
  });
  s.catalog.putProduct(host);
  const draft = await s.links.create({ mains: ['robot3'] });
  await s.links.waitForPreparation(draft.id);
  const second = s.links.detail(draft.id);
  assert.equal(second.status, 'ready');
  assert.ok(second.review.images.includes(hash));
  const selected = { ids: [first, second.id], confirmed: true };
  await assert.rejects(s.links.batch(selected, 'test'), (error) => {
    assert.ok(error instanceof BrowserOriginalsRequired);
    assert.deepEqual((error.getResponse() as {assets: {hash:string}[]}).assets.map(a => a.hash), [hash]);
    return true;
  });
  for (const id of selected.ids) {
    assert.equal(s.db.get('job', id), undefined);
    assert.equal(s.links.detail(id).readOnly, false);
  }
  // Another operator replaces a catalog file between link preparation and first upload.
  s.catalog.putProduct({ ...host, assets: host.assets.filter(asset => asset.hash !== hash) });
  await assert.rejects(s.links.batch(selected, 'test'), (error: { getStatus?: () => number }) =>
    error.getStatus?.() === 400);
  assert.ok(selected.ids.every(id => s.db.get('job', id) === undefined));
  s.catalog.putProduct(host);
  await s.catalog.saveOriginal(hash, original.toString('base64'));
  const result = await s.links.batch(selected, 'test');
  assert.deepEqual(result.published, selected.ids);
  for (const id of selected.ids) {
    await s.queue.run(id);
    assert.equal(s.links.detail(id).status, 'live');
  }
});

test('existing shop vouchers reach the list, published snapshot display and receipts without writing the shop-wide item list', async (t) => {
  const service = await setup(t);
  const {ids: [, , bulb]} = await createExamples(service);
  const links = service.links;
  const initial = await links.display(bulb);
  const draft = await links.edit(bulb,{revision:initial.revision,spec:{original:2149}});
  const bare = draft.grid.rows.find(row => row.promo === 539 && !row.parts.length)!;
  assert.equal(bare.final, 485);
  assert.ok(bare.marginAfter! < bare.margin!);
  const listRow = (await links.displayList({})).find(row => row.id === bulb)!;
  assert.equal(listRow.summary.final[0], 485);
  const ready = links.row(bulb, {revision: draft.revision, action: 'confirmLoss', key: bare.key, signature: bare.lossSignature});
  await links.publish(bulb, {revision: ready.revision}, 'test');
  await service.queue.run(bulb);
  const live = await links.display(bulb);
  assert.equal(live.status, 'live');
  assert.ok(live.receipts?.vouchers?.some(v => v.id === 2701 && v.type === 1 && v.itemIds === undefined));
  assert.ok(!live.receipts?.vouchers?.some(v => v.id === 2702));
  assert.equal(live.estimated?.[bare.sku], 485);
  const upstream = service.db.get<any>('simulation/' + service.shop + '/voucher', '2701');
  service.db.put('simulation/' + service.shop + '/voucher', '2701', { ...upstream, current_usage: upstream.usage_quantity });
  // Page reads reuse the shop voucher list for 30 seconds; the next read after that sees the used-up voucher.
  await service.settings.refreshVouchers();
  const updated = await links.display(bulb);
  assert.equal(updated.grid.rows.find(r => r.key === bare.key)?.final, 539);
  assert.equal(updated.estimated?.[bare.sku], 485);
});

test('a voucher read failure blocks individual and batch publishing until a complete read succeeds', async (t) => {
  const service = await setup(t);
  const {ids: [id]} = await createExamples(service);
  const { SimulatedCommerce } = await import('../src/cockpit-publish-simulation');
  const get = SimulatedCommerce.prototype.get;
  const upstream = t.mock.method(SimulatedCommerce.prototype, 'get', function (this: InstanceType<typeof SimulatedCommerce>, path: string, params?: Record<string, any>) {
    if (path === 'voucher/get_voucher_list') throw new Error('simulated listing failure');
    return get.call(this, path, params);
  });
  const blocked = await service.links.display(id);
  const message = '店铺优惠券读取失败，到手价未含店铺券';
  assert.equal(blocked.status, 'todo');
  assert.ok(blocked.issues.some(i => i.message === message));
  await assert.rejects(service.links.publish(id, {revision: blocked.revision}, 'test'), {message});
  await assert.rejects(service.links.batch({ids: [id]}, 'test'), {message});
  assert.equal(service.db.get('job', id), undefined);
  upstream.mock.restore();
  assert.equal((await service.links.display(id)).status, 'ready');
});

test('binding an existing product voucher preserves its other products and reads each buyer price back at step three', async (t) => {
  const service = await setup(t);
  const {ids: [id]} = await createExamples(service);
  const settings = service.settings;
  const revision = settings.read().revision;
  await assert.rejects(settings.promotion({ kind: 'voucher', platformId: 2702, revision }), /已领完/);
  const registered = await settings.promotion({ kind: 'voucher', platformId: 2703, revision });
  const coupon = registered.coupons.find(v => v.platformId === 2703)!;
  settings.setDefaultPromotion({revision:registered.revision, mode:'auto',
    voucherId:coupon.id, discountId:registered.discounts[0].id});
  const ready = await service.links.display(id);
  assert.equal(ready.status, 'ready');
  await service.links.publish(id, {revision: ready.revision}, 'test');
  await service.queue.run(id);
  const live = await service.links.display(id);
  assert.equal(live.status, 'live');
  const receipt = live.receipts?.vouchers?.find(v => v.id === 2703);
  assert.equal(receipt?.type, 2);
  assert.deepEqual(live.activities?.productVoucherIds, [2703]);
  for (const member of [71, 73, live.itemId!]) assert.ok(receipt?.itemIds?.includes(member));
  for (const row of ready.grid.rows.filter(r => r.enabled)) assert.equal(live.estimated?.[row.sku], row.final);
});

test('Q20 draft follows the family name and any selected white image, and keeps an operator name', async t => {
  const service = await setup(t);
  await createExamples(service);
  const links = service.links;
  const mains = ['web1080P', 'web2K', 'web4K'];
  let link = await links.create({ mains: mains.slice(0, 1) });
  assert.equal(link.name, 'Q20 网络摄像头 1080P');
  link = await links.edit(link.id, { revision: link.revision, spec: { mains } });
  assert.equal(link.name, 'Q20 网络摄像头');
  await links.waitForPreparation(link.id);
  const original = service.catalog.products().find(p => p.code === mains[1])!;
  const other = service.catalog.products().find(p => p.code === mains[2])!;
  const white = other.assets.find(a => a.group === '白底图')!;
  service.catalog.putProduct({ ...original, assets: [white, ...original.assets.filter(a => a.group !== '白底图')] });
  link = links.detail(link.id);
  assert.equal(link.review.hero, undefined);
  assert.match(link.issues.find(i => i.key === 'hero')?.message || '', /白底图.*重新出图/);
  link = await links.content(link.id, 'hero.generate', {revision:link.revision, method:'layout'});
  link = await links.content(link.id, 'hero.select', {revision:link.revision, image:link.content.covers[0].image});
  assert.ok(link.review.hero, '重新排版即使像素相同也应保存新的白底图引用');
  link = await links.edit(link.id, { revision: link.revision, name: '运营自定名称' });
  link = await links.edit(link.id, { revision: link.revision, spec: { mains: mains.slice(0, 2) } });
  assert.equal(link.name, '运营自定名称');
  assert.equal((await links.create({mains})).name, 'Q20 网络摄像头');
});

test('titles start with the shop name once it is known; submitted titles keep what was published', async t => {
  const s = await setup(t);
  const {ids:[space, webcam]} = await createExamples(s);
  assert.equal(s.settings.read().titlePrefix, '');
  const before = s.links.detail(space);
  await s.links.publish(space, {revision:before.revision}, 'tester');
  await s.queue.run(space);
  const draft = s.db.get<any>('phase-link/' + s.shop, webcam);
  delete draft.content.titlePrefix;
  s.db.put('phase-link/' + s.shop, webcam, draft);
  assert.equal((await s.shopIdentity()).name, 'FortCamHub');
  assert.equal(s.settings.read().titlePrefix, 'FortCamHub');
  const view = s.links.detail(webcam);
  assert.equal(view.review.titlePrefix, 'FortCamHub');
  assert.equal(view.content.title, view.review.title);
  assert.ok(view.review.title.startsWith('FortCamHub '));
  assert.equal(view.summary.title, view.review.title);
  assert.equal(s.links.detail(space).review.title, before.review.title);
});

test('a link needs its first host to exist, and only never-submitted drafts can be deleted', async t => {
  const s = await setup(t);
  const { ids: [id] } = await createExamples(s);
  await assert.rejects(() => s.links.create({}), /请先选主商品/);
  await assert.rejects(() => s.links.create({ mains: [] }), /请先选主商品/);
  const draft = await s.links.create({ mains: ['robot3'] });
  assert.throws(() => s.links.remove(draft.id, draft.revision - 1), (e: { status?: number }) => e.status === 409);
  assert.deepEqual(s.links.remove(draft.id, draft.revision), { removed: draft.id });
  assert.ok(!s.links.list({}).some((l: { id: string }) => l.id === draft.id));
  const before = s.links.detail(id);
  await s.links.publish(id, { revision: before.revision }, 'tester');
  await s.queue.run(id);
  const live = s.links.detail(id);
  assert.throws(() => s.links.remove(id, live.revision), /只能查看|不能删除/);
  assert.ok(s.links.list({}).some((l: { id: string }) => l.id === id));
  const route = '/api/v1/cockpit/commerce/links/' + draft.id;
  assert.equal(allowsMemberRoute({ enabled: true, role: 'operator', shops: [], sales: false, commission: false } as never, 'DELETE', route), true);
  assert.equal(allowsMemberRoute({ enabled: true, role: 'finance', shops: [], sales: false, commission: false } as never, 'DELETE', route), false);
});

test('HTTP product list leaves out per-photo previews that the product detail still carries', async (t) => {
  await withGateway(t, async (server, commerce) => {
    assert.equal((await request(server, 'POST', '/simulation/examples')).status, 201);
    const host = commerce.catalog.product('robot3');
    host.assets.push({ source: 'browser', group: '详情图', path: '机器人/详情图/a.png', hash: 'a'.repeat(64), thumbnail: 'data:image/webp;base64,AAAA' });
    commerce.catalog.putProduct(host);
    const list = (await request(server, 'GET', '/products')).data as { id: string; assets: { thumbnail?: string }[] }[];
    assert.ok(list.length && list.every(p => p.assets.every(a => a.thumbnail === undefined)));
    const withPhotos = list.find(p => p.id === 'robot3')!;
    const detail = (await request(server, 'GET', '/products/' + encodeURIComponent(withPhotos.id))).data;
    assert.equal(detail.assets.length, withPhotos.assets.length);
    assert.ok(detail.assets.some((a: { thumbnail?: string }) => a.thumbnail));
  });
});

test('deleting a group moves both local links and manually listed items to default', async (t) => {
  const s = await setup(t);
  const {ids:[id]} = await createExamples(s);
  const created = s.links.group({revision:s.settings.read().revision,name:'待删除'});
  const group = created.groups.find(g=>g.name==='待删除')!;
  s.links.move({ids:[id],groupId:group.id});
  s.settings.moveLive([12345],group.id);
  assert.throws(()=>s.links.group({revision:created.revision,id:group.id,action:'delete',links:0}),/已变动/);
  const after = s.links.group({revision:created.revision,id:group.id,action:'delete',links:1});
  assert.equal(s.links.detail(id).groupId,'default');
  assert.equal(s.settings.liveGroups([{id:12345,title:'Outdoor CCTV',category:''}]).get(12345),'default');
  assert.ok(!after.groups.some(g=>g.id===group.id));
  assert.throws(()=>s.links.group({revision:after.revision,id:'default',action:'delete',links:0}),/默认组不能删除/);
});

test('archiving preserves existing references and excludes the product from new links until restored', async (t) => {
  const s = await setup(t);
  const {ids:[id]} = await createExamples(s);
  const code = s.links.detail(id).spec.mains[0];
  const product = s.catalog.detail(code);
  const archived = s.catalog.edit(code,{version:product.version,fields:{archived:true}});
  assert.ok(!s.catalog.list().some(p=>p.id===code));
  assert.ok(s.catalog.list({archived:'true'}).some(p=>p.id===code));
  const stopped = s.links.detail(id);
  assert.ok(stopped.spec.mains.includes(code));
  assert.deepEqual(stopped.issues.find(issue => issue.key === 'stoppedProduct'), {
    key: 'stoppedProduct', step: 'spec', action: '去调整规格', keys: [code], message: product.name + ' 已停用',
  });
  await assert.rejects(s.links.publish(id, {revision: stopped.revision}, 'tester'), /已停用/);
  await assert.rejects(s.links.create({mains:[code]}),/停用商品/);
  s.catalog.edit(code,{version:archived.version,fields:{archived:false}});
  assert.ok(s.catalog.list().some(p=>p.id===code));
  assert.ok(!s.links.detail(id).issues.some(issue => issue.key === 'stoppedProduct'));
  assert.ok((await s.links.create({mains:[code]})).spec.mains.includes(code));
});

test('legacy detail checklists migrate and new checklists enforce the eight-image budget', async (t) => {
  const s = await setup(t);
  const config = s.settings.read();
  assert.equal(config.requiredThemes!.reduce((n,theme)=>n+(typeof theme==='string'?1:theme.count),0),7);
  s.db.put('phase-config',s.shop,{...config,requiredThemes:['卖点','使用场景']});
  assert.deepEqual(s.settings.read().requiredThemes,[{name:'卖点',count:1},{name:'使用场景',count:1}]);
  assert.throws(()=>s.settings.setRequiredThemes({revision:config.revision,requiredThemes:[
    {name:'核心卖点',count:5},{name:'使用场景',count:4},
  ]}),/最多可设 8 张/);
});


test('creation saves bare and per-host accessory models in one request', async t => {
  const s = await setup(t);
  await createExamples(s);
  const part = s.catalog.product('cable5');
  s.catalog.putProduct({...part, tags: ['2mp']});
  const mains = ['robot3', 'robot2', 'bulb1', 'bulb2'];
  const models = [{main: 'robot2', parts: ['cable5']}, {main: 'bulb2', parts: ['cable10']}];
  const draft = await s.links.create({mains, models});
  assert.deepEqual(draft.spec.models, models);
  for (const main of mains) {
    assert.ok(draft.grid.rows.some(row => row.main === main && !row.parts.length));
    const model = models.find(entry => entry.main === main);
    assert.deepEqual(draft.grid.rows.filter(row => row.main === main && row.parts.length).map(row => row.parts),
      model ? [model.parts] : []);
  }
  await assert.rejects(s.links.create({mains, models: [{main: 'robot3', parts: ['cable5']}]}), /不适用/);
  await s.links.waitForPreparation(draft.id);
});

test('background preparation deduplicates create and initialize while allowing a price edit', async t => {
  const s = await setup(t);
  await createExamples(s);
  const ai = s.ai;
  let started!: () => void;
  let unblock!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  let calls = 0;
  const host = s.catalog.product('robot3');
  s.catalog.putProduct({...host, name: host.name + ' Plus'});
  Object.defineProperty(s, 'ai', {value: {...ai, async copy(...args: Parameters<typeof ai.copy>) {
    calls++;
    started();
    await gate;
    return ai.copy(...args);
  }}});
  const payload = {requestId: randomUUID(), mains: ['robot3']};
  const draft = await s.links.create(payload);
  assert.equal(draft.preparation?.state, 'pending');
  await entered;
  try {
    assert.equal((await s.links.create(payload)).id, draft.id);
    assert.equal((await s.links.content(draft.id, 'initialize', {revision: 0})).preparation?.state, 'pending');
    const saved = s.links.row(draft.id, {
      revision: draft.revision, action: 'edit', key: draft.grid.rows[0].key, fields: {stock: 27},
    });
    assert.equal(saved.grid.rows[0].stock, 27);
  } finally {
    unblock();
  }
  await s.links.waitForPreparation(draft.id);
  const ready = s.links.detail(draft.id);
  assert.equal(ready.preparation, null);
  assert.ok(ready.content.title);
  assert.equal(ready.grid.rows[0].stock, 27);
  assert.equal((await s.links.content(draft.id, 'initialize', {})).preparation, null);
  assert.equal(calls, 1);
});

test('unchanged library images reuse identification across links', async t => {
  const s = await setup(t);
  await createExamples(s);
  const host = s.catalog.product('robot3');
  const detail = s.catalog.product('bulb2').assets.find(a => a.group === '详情图')!;
  const {default: sharp} = await import('sharp');
  const bytes = await sharp({create: {width: 100, height: 92, channels: 3, background: '#4678a4'}}).jpeg().toBuffer();
  s.catalog.putProduct({...host, assets: [...host.assets, {...detail, hash: await s.saveImage(bytes)}]});
  const ai = s.ai;
  let calls = 0;
  Object.defineProperty(s, 'ai', {value: {...ai, async identify(...args: Parameters<typeof ai.identify>) {
    calls++;
    return ai.identify(...args);
  }}});
  const first = await s.links.create({mains: ['robot3']});
  await s.links.waitForPreparation(first.id);
  assert.ok(calls > 0);
  calls = 0;
  const second = await s.links.create({mains: ['robot3']});
  await s.links.waitForPreparation(second.id);
  assert.equal(calls, 0);
  const details = (id: string) => s.links.detail(id).content.details.map(row => [row.image, row.purpose]);
  assert.equal(details(first.id).length, 2);
  assert.deepEqual(details(second.id), details(first.id));
});

test('host changes preserve an edited title, existing details and newly added library images', async t => {
  const s = await setup(t);
  await createExamples(s);
  const draft = await s.links.create({mains: ['robot3']});
  await s.links.waitForPreparation(draft.id);
  const link = s.links.detail(draft.id);
  const original = link.content.details[0];
  const edited = await s.links.content(draft.id, 'title.compose', {
    revision: link.revision, words: ['Two-Way Audio', 'Indoor Camera For Home'],
  });
  const uploaded = await s.links.content(draft.id, 'detail.upload', {
    revision: edited.revision, purpose: '手动上传',
    data: (await s.asset(s.catalog.product('bulb1').assets[0].hash)).toString('base64'),
  });
  const add = await s.links.edit(draft.id, {revision: uploaded.revision, spec: {mains: ['robot3', 'robot2']}});
  assert.equal(add.preparation?.refresh, false);
  await s.links.waitForPreparation(draft.id);
  let changed = s.links.detail(draft.id);
  assert.equal(changed.content.title, edited.content.title);
  assert.equal(changed.review.hero?.image, link.review.hero?.image);
  assert.deepEqual(changed.content.details.slice(0, 2), uploaded.content.details);
  assert.equal(changed.content.details.length, 3);

  const host = s.catalog.product('robot3');
  const additions = ['web2K', 'web4K'].map(code => s.catalog.product(code).assets.find(a => a.group === '详情图')!);
  s.catalog.putProduct({...host, assets: [...host.assets, ...additions]});
  changed = s.links.detail(draft.id);
  assert.deepEqual(changed.newLibraryImages, additions.map(a => a.hash));
  changed = await s.links.content(draft.id, 'detail.library.dismiss', {
    revision: changed.revision, images: [additions[0].hash],
  });
  await s.links.content(draft.id, 'detail.library.add', {
    revision: changed.revision, images: [additions[1].hash],
  });
  await s.links.waitForPreparation(draft.id);
  changed = s.links.detail(draft.id);
  assert.deepEqual(changed.newLibraryImages, []);
  assert.equal(changed.content.details.at(-1)?.image, additions[1].hash);
  assert.deepEqual(changed.content.details[0], original);

  const removed = await s.links.edit(draft.id, {revision: changed.revision, spec: {mains: ['robot2']}});
  assert.equal(removed.preparation, null);
  assert.equal(removed.content.title, edited.content.title);
  assert.deepEqual(removed.content.details.map(row => row.image), [
    uploaded.content.details[1].image,
    s.catalog.product('robot2').assets.find(a => a.group === '详情图')!.hash,
  ]);
});

test('incomplete planner response retries just that part once, persistent errors remain visible', async t => {
  const s = await setup(t);
  await createExamples(s);
  const ai = s.ai;
  const host = s.catalog.product('robot3');
  let calls = 0;
  Object.defineProperty(s, 'ai', {value: {...ai,
    async outline(...args: Parameters<typeof ai.outline>) {
      if (++calls !== 2) throw new BadGatewayException('AI 返回的内容不完整，请重试');
      return ai.outline(...args);
    },
  }});
  for (const n of [1, 2]) {
    s.catalog.putProduct({...host, name: host.name + ' Plus ' + n});
    const draft = await s.links.create({mains: [host.code]});
    await s.links.waitForPreparation(draft.id);
    assert.equal(s.links.detail(draft.id).preparation?.state, n === 1 ? undefined : 'failed');
    assert.equal(calls, n * 2);
  }
});

test('retrying failed content preparation reuses completed AI work', async t => {
  const s = await setup(t);
  await createExamples(s);
  const ai = s.ai;
  const host = s.catalog.product('robot3');
  s.catalog.putProduct({...host, name: host.name + ' Plus'});
  let copyCalls = 0;
  let outlineCalls = 0;
  Object.defineProperty(s, 'ai', {value: {...ai,
    async copy(...args: Parameters<typeof ai.copy>) {
      copyCalls++;
      return ai.copy(...args);
    },
    async outline(...args: Parameters<typeof ai.outline>) {
      if (++outlineCalls === 1) throw Error('temporary test failure');
      return ai.outline(...args);
    },
  }});
  const draft = await s.links.create({mains: [host.code]});
  await s.links.waitForPreparation(draft.id);
  assert.equal(s.links.detail(draft.id).preparation?.state, 'failed');
  for (let i = 0; i < 2; i++)
    assert.equal((await s.links.content(draft.id, 'prepare.retry', {})).preparation?.state, 'pending');
  await s.links.waitForPreparation(draft.id);
  assert.equal(s.links.detail(draft.id).preparation, null);
  assert.equal(outlineCalls, 2);
  assert.equal(copyCalls, 1);
});

test('batch SKU changes validate every row, reject stale/duplicate keys and commit once',async t=>{
  const s=await setup(t), {ids:[,,id]}=await createExamples(s);
  const before=s.links.detail(id), [a,b]=before.grid.rows;
  const first={key:a.key,fields:{stock:15,promo:713}};
  const batch=(last:unknown)=>s.links.row(id,{action:'editMany',revision:before.revision,rows:[first,last]});
  for(const invalid of [first,{key:'absent',fields:{stock:0}},{key:b.key,fields:{stock:-2}},{key:b.key,fields:{lossSignature:'x'}}])
    assert.throws(()=>batch(invalid));
  assert.equal(s.links.detail(id).grid.rows[0].stock,a.stock);
  const updated=batch({key:b.key,fields:{enabled:false}});
  assert.deepEqual([updated.revision,updated.grid.rows[0].stock,updated.grid.rows[0].promo,updated.grid.rows[1].enabled],
    [before.revision+1,15,713,false]);
  assert.throws(()=>batch({key:b.key,fields:{enabled:true}}),/刷新/);
});

test('adding a package to one host leaves existing sales untouched and shared extras off',async t=>{
  const s=await setup(t);
  await createExamples(s);
  const draft=await s.links.create({mains:['robot2','robot3']});
  let before=await s.links.edit(draft.id,{revision:draft.revision,spec:{accessories:['card16']}});
  before=s.links.row(draft.id,{revision:before.revision,action:'edit',key:before.grid.rows[0].key,fields:{enabled:false,stock:13}});
  const after=await s.links.edit(draft.id,{revision:before.revision,standaloneAdditions:true,
    spec:{models:[{main:'robot2',parts:['cable5']}]}});
  const state=(r:typeof after.grid.rows[number])=>[r.key,r.enabled,r.stock,r.promo];
  assert.deepEqual(after.grid.rows.filter(r=>!r.parts.includes('cable5')).map(state),before.grid.rows.map(state));
  assert.deepEqual(after.grid.rows.filter(r=>r.enabled&&r.parts.includes('cable5')).map(r=>[r.main,r.parts]),[['robot2',['cable5']]]);
  assert(after.grid.rows.some(r=>r.parts.length===2&&!r.enabled));
});

test('show the actual specification limit and price ratio as separate actions',async t=>{
  const s=await setup(t);
  await createExamples(s);
  const draft=await s.links.create({mains:['robot2','robot3','bulb1','bulb2']});
  const many=await s.links.edit(draft.id,{revision:draft.revision,spec:{accessories:['card16','card32','card64','card128','cable3','cable5','cable10']}});
  const count=many.issues.find(i=>i.key==='marketLimit');
  assert.equal(count?.step,'spec');
  assert.match(count?.message||'',/80 .*50 .*30/);
  const priced=s.links.row(draft.id,{revision:many.revision,action:'edit',key:many.grid.rows[0].key,fields:{promo:10}});
  assert.ok(priced.issues.some(i=>i.key==='marketRatio'&&i.step==='price'&&i.message.includes('5 倍')));
  assert.ok(priced.issues.some(i=>i.key==='marketLimit'));
});

test('原价草稿以原价算店铺券，列表、核对页一致，建议折扣价仍保留',async t=>{
  const s=await setup(t);
  const {ids:[,,id]}=await createExamples(s);
  const before=await s.links.display(id);
  const draft=await s.links.edit(id,{revision:before.revision,campaignSelection:[],spec:{original:2149}});
  assert.equal(draft.summary.atOriginal,true);
  const row=draft.grid.rows.find(r=>r.promo===539&&!r.parts.length)!;
  assert.ok(row.final>row.promo);
  assert.ok(row.marginAfter!>row.margin!);
  const list=(await s.links.displayList({})).find(l=>l.id===id)!;
  assert.deepEqual(list.summary.final,draft.summary.final);
  assert.equal(list.summary.atOriginal,true);
});

test('来自不同文件夹的同名自动版本显示完整款名，保留手工规格名',async t=>{
  const s=await setup(t);
  await createExamples(s);
  const {priceGrid}=await import('../src/cockpit-phase-price');
  const hosts=['robot2','robot3'].map((id,i)=>({...s.catalog.product(id),name:['户外相机 4G','室内相机 4G'][i],scanVariant:'4G',optionName:'4G',edited:[] as string[]}));
  const spec={mains:hosts.map(p=>p.code)};
  const rows=priceGrid(hosts,spec).rows;
  assert.deepEqual(rows.map(r=>r.options[0]),hosts.map(h=>h.name));
  hosts[0].edited.push('optionName');
  assert.equal(priceGrid(hosts,spec).rows[0].options[0],'4G');
});

async function syncFixture(s: Commerce, code: string, fields: Partial<Product> = {}) {
  const subject = await sharp(Buffer.from('<svg width="220" height="300"><rect width="220" height="300" fill="white"/><rect x="58" y="37" width="104" height="226" rx="14" fill="#234777"/></svg>')).png().toBuffer();
  const gallery = await sharp(subject).tint('#ad773c').png().toBuffer();
  const product: Product = {
    code, merchantCode: code, family: code, name: `${code} 网络摄像头`, role: '主商品', category: '网络摄像头',
    cost: 35, price: 499, packFee: 3, weight: 0.35, dimensions: '', params: { resolution: '1080P', features: 'Wide Angle' },
    paramStatus: 'confirmed', points: ['Wide Angle'], packing: ['USB cable'], tags: [], edited: [], removed: [],
    assets: [
      { group: '白底图', hash: await s.saveImage(subject), path: 'white.png', source: 'phase-generated' },
      { group: '详情图', hash: await s.saveImage(gallery), path: 'gallery.png', source: 'phase-generated' },
    ],
    ...fields,
  };
  s.catalog.putProduct(product);
  return product;
}

function countMediaCalls(s: Commerce) {
  const calls = { backgrounds: [] as number[], detail: 0, identify: 0, copy: 0, outline: 0 };
  const ai: typeof simulationAi = {
    ...simulationAi,
    backgrounds: async (layout, white, style, currentHero, count = 2) => {
      calls.backgrounds.push(count);
      return simulationAi.backgrounds(layout, white, style, currentHero, count);
    },
    async detail(...args) {
      calls.detail++;
      return simulationAi.detail(...args);
    },
    async identify(...args) {
      calls.identify++;
      return simulationAi.identify(...args);
    },
    async copy(...args) {
      calls.copy++;
      return simulationAi.copy(...args);
    },
    async outline(...args) {
      calls.outline++;
      return simulationAi.outline(...args);
    },
  };
  Object.defineProperty(s, 'ai', { value: ai });
  return calls;
}

test('catalog mutations sync eligible drafts without image generation and operators can recover dismissed candidates', async t => {
  await withGateway(t, async (server, s) => {
    const { initialState } = await import('../src/cockpit-workbench');
    const state = initialState();
    for (const [id, shop, role] of [['assigned', 'sim-ph', 'operator'], ['other', 'sim-ph-2', 'operator'], ['finance', 'sim-ph', 'finance']] as const) {
      state.members.push({ ...state.members[0], id, name: id, shops: [shop], role });
    }
    const stateFile = join(process.env.COCKPIT_COMMERCE_DIR!, 'auto-draft-members.json');
    await writeFile(stateFile, JSON.stringify(state));
    const previous = process.env.COCKPIT_STATE_FILE;
    process.env.COCKPIT_STATE_FILE = stateFile;
    try {
      const calls = countMediaCalls(s);
      const ready = await syncFixture(s, 'Q20-1080P');
      const pending = await syncFixture(s, 'Q22', { paramStatus: 'pending', params: {} });
      await syncFixture(s, 'HOME28', { businessLine: '收纳家居' });
      const listed = await syncFixture(s, 'Q28');
      saveShopInventory(s.db, s.shop, 'FortCamHub', [{
        id: 2800, title: listed.name, category: '101100', images: [], urls: [], sku: listed.merchantCode!,
        weight: 0.35, price: 499, hasModel: false, models: [],
      }]);
      const config = await request(server, 'GET', '/config');
      assert.equal(config.data.autoSyncCatalogDrafts, false);
      assert.equal((await request(server, 'PATCH', '/config/shop-scope', { revision: config.data.revision, autoSyncCatalogDrafts: 'true' })).status, 400);
      assert.equal(s.links.list({}).length, 0);
      const enabled = await request(server, 'PATCH', '/config/shop-scope', {
        revision: config.data.revision, autoSyncCatalogDrafts: true, businessLines: ['3C安防'],
      });
      assert.equal(enabled.status, 200, JSON.stringify(enabled.data));
      const [draftId] = s.db.keys('phase-link/' + s.shop);
      await s.links.waitForPreparation(draftId);
      const draft = s.links.detail(draftId);
      assert.equal(draft.preparation, null);
      assert.equal(draft.autoCandidateKey, ready.family);
      assert.deepEqual(draft.spec.mains, [ready.code]);
      assert.equal(s.links.list({}, 'sim-ph-2').length, 0);
      assert.equal(s.links.catalogCandidates({}, s.shop).find(item => item.key === listed.family)?.shopMatch.listingAction, 'already_listed');
      assert.equal((await request(server, 'DELETE', `/links/${draftId}?revision=${draft.revision}`, undefined, 'assigned')).status, 200);
      assert.equal((await request(server, 'GET', '/config')).data.dismissedAutoCount, 1);
      s.catalog.confirm({ items: [{ id: pending.code, version: s.catalog.detail(pending.code).version, params: { resolution: '2K' } }] });
      const ids = s.db.keys('phase-link/' + s.shop);
      assert.equal(ids.length, 1);
      await s.links.waitForPreparation(ids[0]);
      assert.deepEqual(s.links.detail(ids[0]).spec.mains, [pending.code]);
      assert.deepEqual(s.links.syncCatalogDrafts(), {
        created: 0, createdIds: [], skippedDismissed: 1, skippedListed: 1, dismissedCount: 1,
      });
      for (const member of ['other', 'finance']) {
        assert.equal((await request(server, 'POST', '/links?shop=sim-ph', { action: 'syncCatalog', includeDismissed: true }, member)).status, 403);
      }
      const restored = await request(server, 'POST', '/links?shop=sim-ph', { action: 'syncCatalog', includeDismissed: true }, 'assigned');
      assert.equal(restored.status, 201, JSON.stringify(restored.data));
      assert.equal(restored.data.created, 1);
      assert.equal(restored.data.dismissedCount, 0);
      const [restoredId] = restored.data.createdIds;
      await s.links.waitForPreparation(restoredId);
      const recreated = s.links.detail(restoredId);
      s.links.remove(restoredId, recreated.revision);
      assert.equal(s.links.dismissedAutoCount(), 1);
      const manual = await s.links.create({ mains: [ready.code] });
      await s.links.waitForPreparation(manual.id);
      assert.equal(s.links.dismissedAutoCount(), 0);
      const currentManual = s.links.detail(manual.id);
      s.links.remove(manual.id, currentManual.revision);
      assert.equal(s.links.dismissedAutoCount(), 1);
      const alias = await request(server, 'POST', '/links/sync-catalog', { includeDismissed: false });
      assert.equal(alias.status, 201);
      assert.equal(alias.data.skippedDismissed, 1);
      assert.deepEqual(calls.backgrounds, []);
      assert.equal(calls.detail, 0);
    } finally {
      if (previous === undefined) delete process.env.COCKPIT_STATE_FILE;
      else process.env.COCKPIT_STATE_FILE = previous;
    }
  });
});

test('shops reuse shared backgrounds, details and visual planning with explicit single-image regeneration', async t => {
  await withGateway(t, async (server, s) => {
    const calls = countMediaCalls(s);
    const host = await syncFixture(s, 'Q67');
    const action = (draft: { id: string; revision: number; targetShopId: string }, key: string, body = {}) =>
      s.links.content(draft.id, key, { revision: draft.revision, ...body }, draft.targetShopId);
    let a = await s.links.create({ mains: [host.code] });
    await s.links.waitForPreparation(a.id);
    a = s.links.detail(a.id);
    assert.equal(a.preparation, null);
    assert.equal(calls.identify, 1);
    assert.equal(calls.copy, 1);
    assert.equal(calls.outline, 1);
    await assert.rejects(action(a, 'hero.generate', { count: 3 }), /生成 1 或 2 张/);
    a = await action(a, 'hero.generate', { count: 1 });
    assert.deepEqual(calls.backgrounds, [1]);
    assert.equal(a.content.covers.length, 1);
    const coverA = a.content.covers[0].image;
    assert.ok(!a.content.covers[0].reused);
    a = await action(a, 'detail.plan');
    const planned = a.content.outline.find(row => row.key === 'scene' && !row.missing)!;
    assert.ok(planned);
    const detailAction = { rows: [{ purpose: planned.purpose }] };
    a = await action(a, 'detail.generate', detailAction);
    assert.equal(calls.detail, 1);
    const shared = a.content.details.find(detail => detail.purpose === planned.purpose)!;
    assert.ok(s.db.has('phase-shared-image', shared.image));
    assert.ok(!s.db.has('phase-image/' + s.shop, shared.image));

    const sharedAiKind = 'phase-content-ai/shared/simulation';
    const identifyKey = s.db.entries<{ result: unknown }>(sharedAiKind).find(([, entry]) => typeof entry.result === 'string')?.[0];
    assert.ok(identifyKey);
    s.db.put('phase-content-ai/' + s.shop + '/simulation', identifyKey, s.db.get(sharedAiKind, identifyKey));
    s.db.remove(sharedAiKind, identifyKey);
    const legacyDraft = await s.links.create({ mains: [host.code] });
    await s.links.waitForPreparation(legacyDraft.id);
    assert.equal(calls.identify, 1);
    assert.ok(s.db.has(sharedAiKind, identifyKey));

    const shopB = 'sim-ph-2';
    s.db.put('shop-identity', shopB, { name: 'Home Monitor', region: 'PH' });
    let b = await s.links.create({ mains: [host.code] }, shopB);
    await s.links.waitForPreparation(b.id);
    b = s.links.detail(b.id, shopB);
    assert.equal(b.preparation, null);
    assert.equal(calls.identify, 1);
    assert.equal(calls.copy, 1);
    assert.equal(calls.outline, 1);
    assert.equal(calls.detail, 1);
    assert.deepEqual(b.reuseStats, { hasSharedHeroBg: true, sharedDetailPurposes: [planned.purpose], sharedDetailCount: 1 });
    assert.equal(b.content.details.find(detail => detail.purpose === planned.purpose)?.image, shared.image);
    const preview = await request(server, 'GET', `/images/${shared.image}?shop=${shopB}`);
    assert.equal(preview.status, 200);
    assert.ok(s.generated(shared.image)?.length);
    s.requirePublishImages([shared.image]);
    assert.ok(await s.upload(shopB, 'tester', shared.image));
    b = await action(b, 'hero.generate', { count: 1 });
    assert.deepEqual(calls.backgrounds, [1]);
    assert.equal(b.content.covers[0].reused, true);
    assert.notEqual(b.targetShopName, a.targetShopName);
    assert.notEqual(b.content.covers[0].image, coverA);
    b = await action(b, 'detail.plan', { scope: 'all' });
    b = await action(b, 'detail.generate', detailAction);
    assert.equal(b.content.details.find(detail => detail.purpose === planned.purpose)?.image, shared.image);
    assert.equal(calls.detail, 1);
    b = await action(b, 'detail.generate', { ...detailAction, forceRegenerate: true });
    assert.equal(calls.detail, 2);
    b = await action(b, 'hero.generate', { forceRegenerate: true });
    assert.deepEqual(calls.backgrounds, [1, 2]);
    assert.equal(b.content.covers.length, 2);
    const id = b.content.details.find(detail => detail.purpose === planned.purpose)!.id;
    b = await action(b, 'detail.describe', { id });
    await assert.rejects(action(b, 'detail.replace', { id, count: '1' }), /生成 1 或 2 张/);
    b = await action(b, 'detail.replace', { id, count: 1 });
    assert.equal(b.content.replacement?.candidates.length, 1);
    assert.equal(calls.detail, 3);
    b = await action(b, 'detail.replace', { id });
    assert.equal(b.content.replacement?.candidates.length, 2);
    assert.equal(calls.detail, 5);
  });
});
