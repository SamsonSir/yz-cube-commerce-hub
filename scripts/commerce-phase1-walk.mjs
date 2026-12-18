// Run against the local simulator and an unused COCKPIT_COMMERCE_DIR.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';

const from = resolve(process.env.PLAYWRIGHT_FROM || '.');
const localRequire = createRequire((await stat(from)).isDirectory() ? join(from, 'package.json') : from);
const { chromium } = localRequire('playwright');
const base = new URL(process.env.COMMERCE_BASE_URL || 'http://127.0.0.1:3100');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), '请使用本机离线控制台地址');
const shots = process.env.COMMERCE_SHOTS_DIR || resolve('output/ui-pass-n4');
const prefix = '/api/v1/cockpit/commerce';
const oldCopy = [
  '单品',
  '层名',
  '全部角色',
  '上传美工图',
  '类目属性',
  '上传 logo',
  '右上角标',
  '底部条',
  '主图模板',
  '风控',
  '拦截',
  '校验',
  '放行',
  '素材备料',
  '角色与兼容',
  '安全线',
  '固定主商品',
  '原型说明',
  '保存草稿',
  '归档',
  '力度',
  '口径',
  '维度',
];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const context = await browser.newContext({
    baseURL: base.origin,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const errors = [];
  const fixtureId = 'YZDWALK801';
  const whitePath = prefix + '/products/' + fixtureId + '/white';
  const recognizePath = prefix + '/products/' + fixtureId + '/recognize';
  const originalPath = prefix + '/products/browser-original';
  const scanPath = prefix + '/products/browser-scan';
  let rejectedScan = false;
  let interruptedUpload = false;
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // Chrome also logs the original-image handshake as a network error. The folder flow below
    // checks its code, missing hash, transfer and successful replay for this one endpoint.
    const url = m.location().url ? new URL(m.location().url, base) : undefined;
    // The combined console probes for a session in parallel with health. This walk
    // verifies offline mode before navigation and has no live account.
    if (url?.origin === base.origin && url.pathname === '/api/v1/auth/me' &&
        /^Failed to load resource:.*\b401\b/.test(m.text())) return;
    if (url?.origin === base.origin && [whitePath, recognizePath].includes(url.pathname) &&
        /^Failed to load resource:.*\b428\b/.test(m.text()))
      return;
    if (rejectedScan && url?.origin === base.origin && url.pathname === scanPath &&
        /^Failed to load resource:.*\b413\b/.test(m.text()))
      return;
    if (interruptedUpload && url?.origin === base.origin && url.pathname === originalPath &&
        /^Failed to load resource:.*\b503\b/.test(m.text()))
      return;
    if (m.type() === 'error') errors.push(m.text());
  });
  page.setDefaultTimeout(20000);
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base.origin) {
      errors.push('非本机页面请求 ' + url.origin);
      return route.abort();
    }
    return route.continue();
  });
  const health = await context.request.get('/api/v1/health');
  const mode = await health.json();
  assert.ok(mode.cockpitOffline && !mode.cockpitLive, '请启动 COCKPIT_OFFLINE 模式');
  async function api(path, method = 'GET', data) {
    const res = await context.request.fetch(prefix + path, {
      method,
      data,
      headers: { origin: base.origin },
    });
    assert.ok(res.ok(), method + ' ' + path + ' ' + res.status() + ' ' + (res.ok() ? '' : await res.text()));
    return res.json();
  }
  const { simulated, priceFileConfigured, sources } = await api('');
  assert.equal(simulated, true);
  const {
    ids: [space, web, bulb],
  } = await api('/simulation/examples', 'POST', {});
  for (const id of [space, web, bulb])
    assert.equal((await api('/links/' + id)).readOnly, false, '请使用新的模拟数据目录重跑');
  const robot = (await api('/links/' + space)).grid.rows;
  const bare3 = robot.find((r) => r.main === 'robot3' && !r.parts.length);
  const bare2 = robot.find((r) => r.main === 'robot2' && !r.parts.length);
  const cabled2 = robot.find((r) => r.main === 'robot2' && r.parts.includes('cable5'));
  assert.deepEqual([bare3.promo, bare3.final, Number(bare3.margin.toFixed(1))], [1129, 1016, 23.8]);
  assert.deepEqual([bare2.promo, bare2.final, Number(bare2.marginAfter.toFixed(1))], [829, 746, -3.5]);
  assert.deepEqual([cabled2.promo, cabled2.final, Number(cabled2.marginAfter.toFixed(1))], [889, 800, -4.7]);
  await mkdir(shots, { recursive: true });
  const btn = (label, root = page) => root.getByRole('button', { name: label, exact: true });
  const row = (id) => page.getByTestId('link-row-' + id);
  async function step(n) {
    if (n>1 && n<7 && !await page.getByTestId('editor-step-'+n).count()) await page.getByTestId('editor-step-0').click();
    await page.getByTestId('editor-step-' + n).click();
    await page.locator('[data-testid="editor-step-' + n + '"][aria-current="step"]').waitFor();
  }
  async function inspect(label, screenshot = false) {
    const body = (await page.locator('body').innerText()).replaceAll('单品图', ''); // G 轮的素材用途和缺图状态。
    for (const word of oldCopy)
      assert.ok(!body.toLowerCase().includes(word.toLowerCase()), label + ' 出现旧文案 ' + word);
    const overflowing = await page.evaluate(() =>
      [
        document.documentElement,
        document.querySelector('.workspace'),
        document.querySelector('main'),
        ...document.querySelectorAll(
          '.ed-layout,.ed-panel,.cw-table,.co-table-card,.co-card,.opt-page,.opt-table,.opt-dialog',
        ),
        ...document.querySelectorAll('dialog[open]'),
      ]
        .filter(Boolean)
        .filter((e) => e.scrollWidth > e.clientWidth + 2)
        .map((e) => [e.tagName, e.className, e.scrollWidth, e.clientWidth]),
    );
    assert.deepEqual(overflowing, [], label + ' 横向溢出');
    for (const row of await page.locator('.cw-table tr[data-testid]').evaluateAll(rows => rows.map(r => ({
      title: r.querySelector('.cw-name').closest('td').clientWidth,
      gap: r.closest('table').getBoundingClientRect().right - r.lastElementChild.getBoundingClientRect().right,
    })))) {
      assert.ok(row.title >= 180 && Math.abs(row.gap) < 2, label + ' 链接列被挤压或行尾空列 ' + JSON.stringify(row));
    }
    assert.deepEqual(errors, [], label + ' 前端错误');
    if (screenshot) await page.screenshot({ path: join(shots, label + '.png'), animations: 'disabled' });
  }
  async function checkEditorFooter() {
    const result = await page.locator('.ed-panel').evaluate((panel) => {
      for (let node = panel.parentElement; node; node = node.parentElement) {
        if (node.scrollHeight > node.clientHeight && /(auto|scroll)/.test(getComputedStyle(node).overflowY))
          node.scrollTop = node.scrollHeight;
      }
      window.scrollTo(0, document.documentElement.scrollHeight);
      const bar = document.querySelector('.ed-bottom');
      return {
        end: panel.getBoundingClientRect().bottom,
        barTop: bar.getBoundingClientRect().top,
        reserved: parseFloat(getComputedStyle(document.querySelector('.ed-layout')).paddingBottom),
        barHeight: bar.offsetHeight,
      };
    });
    assert.ok(
      result.reserved >= result.barHeight && result.end <= result.barTop + 2,
      '编辑最后一行被底栏遮挡 ' + JSON.stringify(result),
    );
  }
  // Versions of one product share a collapsed row; open them so each version's own row is reachable.
  const versions = async () => {
    await page.locator('.co-catalog-table').waitFor();
    const more = page.getByRole('button', { name: '展开版本' });
    while (await more.count()) await more.first().click();
  };
  const list = async () => {
    await page.goto('/cockpit/publish');
    await row(space).waitFor();
  };
  async function contentReady(id) {
    // Link content is prepared in the background after a link is created or its hosts change.
    for (let i = 0; i < 240; i++) {
      const link = await api('/links/' + id);
      if (!link.preparation) return link;
      assert.notEqual(link.preparation.state, 'failed', id + ' 内容准备失败 ' + (link.preparation.error || ''));
      await page.waitForTimeout(250);
    }
    assert.fail(id + ' 内容准备超时');
  }
  async function mutation(suffix, action) {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith(suffix) && r.request().method() !== 'GET',
      ),
      action(),
    ]);
    assert.ok(
      response.ok(),
      suffix + ' ' + response.status() + ' ' + (response.ok() ? '' : await response.text()),
    );
    const result = await response.json();
    await page.getByText('正在保存…', { exact: true }).waitFor({ state: 'hidden' });
    return result;
  }
  async function published(id) {
    await list();
    await row(id).getByText('在售 · 折扣已生效', { exact: true }).waitFor({ timeout: 120000 });
    const d = await api('/links/' + id);
    assert.equal(d.status, 'live');
    assert.ok(d.progress.every((p) => p.state === 'done'));
    return d;
  }
  async function submit(id) {
    await mutation('/links/' + id + '/publish', () => page.getByTestId('editor-publish').click());
    return published(id);
  }

  await list();
  await page.getByRole('columnheader', { name: '到手价 / 用券后利润率' }).waitFor();

  await row(bulb).getByRole('cell', { name: /₱485.*%/ }).waitFor();
  const search = page.getByRole('searchbox', { name: '搜链接名 / 标题' });
  await search.pressSequentially('Q20', { delay: 70 });
  assert.equal(await search.inputValue(), 'Q20');
  assert.ok(await search.evaluate((e) => document.activeElement === e), '输入搜索后光标应保留');
  assert.equal(await page.locator('[data-testid^="link-row-"]').count(), 1);
  await search.fill('');
  await inspect('01-上架工作台', true);
  await row(space).getByRole('link', { name: '预览' }).click();
  await step(3);
  await mutation('/hero.generate', () => page.getByTestId('hero-ai').click());
  const chosen = await mutation('/hero.select', () => page.getByTestId('hero-candidate-1').click());
  assert.equal(chosen.review.hero.method, 'ai');
  await inspect('02-太空人主图', true);
  await step(5);
  const titled = await mutation('/title.select', () => page.getByTestId('title-candidate-1').click());
  assert.ok(titled.review.titleLength <= 100 && titled.review.titleLength >= 20);
  await step(7);
  await inspect('03-太空人核对', true);
  await list();
  await mutation('/links/' + space + '/publish', () => btn('一键上架', row(space)).click());
  await published(space);

  // Titles start with the shop's own name; the store setting is gone.
  assert.equal((await api('/config')).titlePrefix, 'FortCamHub');
  assert.equal((await api('/links/' + space)).review.title, titled.review.title, '已上架的标题保持提交版本');

  const store = await api('/config');
  const shopCoupon = store.platformVouchers.find(v => v.name === '新店-10%');
  const exhausted = store.platformVouchers.find(v => v.name === '新店-20%');
  const productCoupon = store.platformVouchers.find(v => v.name === '商品专享-15%');
  assert.ok(shopCoupon?.scope === 'shop' && !shopCoupon.cap && !shopCoupon.minimum);
  assert.ok(exhausted?.disabledReason?.includes('已领完'));
  assert.ok(productCoupon?.scope === 'group' && !productCoupon.disabledReason);
  const groupName = 'Q20 优惠券验收';
  const prepared = await api('/config/group', 'POST', {
    revision: store.revision, name: groupName,
  });
  const group = prepared.groups.find(g => g.name === groupName);
  // J 轮：新上架自动加入的活动在「营销活动」页设置，运营可改。
  await page.goto('/cockpit/campaigns');
  const shopRow = page.getByTestId('campaign-voucher-' + shopCoupon.platformId);
  await shopRow.getByText('全店自动生效').waitFor();
  assert.match(await shopRow.innerText(), /无门槛/);
  assert.match(await page.getByTestId('campaign-voucher-' + exhausted.platformId).innerText(), /已领完/);
  const joined = await mutation('/marketing/auto-join', () =>
    page.getByTestId('campaign-voucher-' + productCoupon.platformId).getByRole('switch').click());
  assert.ok(joined.campaigns.find(c => c.id === productCoupon.platformId).autoJoin);
  assert.equal((await api('/config')).defaultPromotion.voucherId, productCoupon.id);
  await inspect('04-营销活动', true);
  const moving = { ids: [web], groupId: group.id };
  await api('/batch/move', 'POST', moving);
  await btn('新建活动').click();
  const activity = page.getByRole('dialog', {name:'新建活动'});
  assert.ok(await activity.evaluate(el=>el.matches('dialog.ui-drawer:modal')));
  await inspect('活动-新建', true);
  await activity.getByText('优惠券',{exact:true}).click();
  await btn('下一步',activity).click();
  await activity.getByLabel('活动名称').fill('模拟活动测算');
  await activity.getByRole('checkbox',{name:/^选择 /}).first().check();
  await activity.getByRole('button',{name:/个 ▾/}).first().click();
  await activity.getByRole('columnheader',{name:'预计到手价',exact:true}).first().waitFor();
  await activity.getByText(/商品 1 · 规格 \d+ · 低于底线/).waitFor();
  await btn('下一步',activity).click();
  await btn('确定并同步',activity).waitFor();
  await page.keyboard.press('Escape');
  await activity.waitFor({state:'hidden'});

  await page.getByRole('button',{name:/规格对应商品库|去对应规格/}).click();
  const mapping = page.getByRole('dialog',{name:'规格对应商品库'});
  assert.ok(await mapping.evaluate(el=>el.matches('dialog.ui-drawer:modal')));
  await mapping.getByText(/用规格编码配对/).waitFor();
  await page.keyboard.press('Escape');
  await mapping.waitFor({state:'hidden'});

  await page.goto('/cockpit/store-config?tab=groups');
  await page.getByRole('button',{name:new RegExp(groupName)}).click();
  await btn('删除组别').click();
  const deleting = page.getByRole('dialog',{name:'删除「'+groupName+'」'});
  await deleting.getByText(/1 条链接.*默认组/).waitFor();
  await mutation('/config/group',()=>btn('确认删除',deleting).click());
  assert.equal((await api('/links/'+web)).groupId,'default');

  await page.goto('/cockpit/store-config?tab=details');
  await page.getByRole('link', {name:'去上架工作台'}).click();
  await page.waitForURL('**/cockpit/publish');
  await page.goto('/cockpit/store-config?tab=details');
  await page.getByText('详情图 7 张 · 加上主图共 8 / 9 张').waitFor();
  await btn('增加使用场景张数').click();
  await page.getByText('详情图 8 张 · 加上主图共 9 / 9 张').waitFor();
  await mutation('/config/detail-themes',()=>btn('保存清单').click());
  assert.equal((await api('/config')).requiredThemes.find(theme=>theme.name==='使用场景').count,3);
  await btn('减少使用场景张数').click();
  await mutation('/config/detail-themes',()=>btn('保存清单').click());
  assert.ok(!(await api('/links/' + space)).coupons.some(c => c.id === productCoupon.id));


  assert.ok((await api('/products/web1080P')).states.includes('编码待补'));
  await page.goto('/cockpit/products');
  await versions();
  const q20 = page.getByTestId('product-row-web1080P');
  await q20.waitFor();
  const dialog = page.getByRole('dialog');
  for (const id of ['web1080P','web2K','web4K']) {
    await btn('编辑', page.getByTestId('product-row-'+id)).click();
    if (!await dialog.locator('.co-parameters').evaluate(d=>d.open)) await dialog.locator('.co-parameters summary').click();
    await dialog.getByRole('button',{name:'AI 识图（1 个型号）'}).click();
    await dialog.getByText('AI 识图待确认',{exact:false}).first().waitFor();
    await dialog.getByText('参数已读过，图片没变').waitFor();
    await dialog.locator('input[name=merchantCode]').fill('WALK-'+id);
    await dialog.getByRole('checkbox',{name:/已核对以上参数/}).check();
    if(id==='web1080P')await inspect('04-Q20参数',true);
    await mutation('/products/'+id,()=>btn('保存',dialog).click());
    await dialog.waitFor({state:'hidden'});
  }
  await list();
  await row(web).getByRole('link', { name: '去补齐' }).click();
  await step(5);
  await page.getByLabel('补一句标题要求').fill('以 FortCamHub 开头、写 1080P/2K/4K');
  const generated = await mutation('/title.generate', () => page.getByTestId('title-more').click());
  assert.equal(generated.content.choices.length, 3);
  for (const choice of generated.content.choices) {
    assert.match(choice.text, /^FortCamHub .*1080P\/2K\/4K/);
    assert.ok(!choice.unmet?.length && Array.from(choice.text).length <= 100);
  }
  await mutation('/title.select', () => page.getByTestId('title-candidate-1').click());
  await btn('自由组合').click();
  await page.getByLabel('自己加词').fill('PH ph');
  await mutation('/title.compose', () => btn('加上').click());
  assert.match(await page.getByTestId('title-repetition').innerText(), /ph/i);
  await mutation('/title.compose', () => page.getByRole('button',{name:/移除第 .* 个词 PH ph/}).click());
  await page.getByLabel('自己加词').fill('PH');
  const composed = await mutation('/title.compose', () => btn('加上').click());
  assert.match(composed.review.title, /^FortCamHub .*1080P\/2K\/4K.* PH$/);
  assert.equal(composed.review.titleLength, Array.from(composed.review.title).length);
  assert.ok(composed.review.titleLength >= 20 && composed.review.titleLength <= 100);
  await step(6);
  await page.getByTestId('activity-gift').waitFor();
  await inspect('05-Q20活动', true);
  await step(7);
  const category = page.getByTestId('review-category');
  await mutation('/category.select', () => category.selectOption('1103'));
  await mutation('/attribute.set', () => page.getByTestId('review-attr-iface').selectOption('USB-A'));
  await inspect('05-Q20核对', true);
  const webLive = await submit(web);
  const productReceipt = webLive.receipts.vouchers.find(v => v.id === productCoupon.platformId);
  assert.equal(productReceipt?.type, 2);
  assert.ok([71, 73, webLive.itemId].every(id => productReceipt.itemIds.includes(id)));
  assert.ok(webLive.receipts.vouchers.some(v => v.id === shopCoupon.platformId && v.type === 1));
  const afterWeb = await api('/config');
  await api('/config/default-promotion', 'POST', {revision:afterWeb.revision, ...afterWeb.defaultPromotion, voucherId:null});
  assert.ok((await api('/links/' + web)).coupons.some(c => c.id === productCoupon.id));

  await row(bulb).getByRole('link', { name: '去补齐' }).click();
  const before = await api('/links/' + bulb),
    cheap = before.grid.rows.find((r) => r.main === 'bulb1' && !r.parts.length);
  assert.equal(before.summary.count, 40);
  // The example's local voucher has a ₱600 minimum. Only the existing shop coupon applies here.
  assert.deepEqual([cheap.promo, cheap.final], [539, 485]);
  assert.ok(cheap.marginAfter < cheap.margin);
  assert.equal(Number(cheap.margin.toFixed(1)), -2.4);
  await step(7);
  await page.getByTestId('review-pricing').waitFor();
  assert.equal(await page.locator('.cc-tasks input[name=promo]').count(),0);
  await inspect('合并价格待办',true);
  assert.equal(await page.getByTestId('editor-publish').isDisabled(), true);
  for (const width of [1440, 1280, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    for (let n = 1; n <= 6; n++) {
      await step(n);
      await inspect(width + '-待上架编辑' + n);
      if (n === 2 || n === 6) await checkEditorFooter();
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await step(2);
  assert.ok(before.issues.some(i => i.key === 'depth'));
  const commonOriginal = page.getByLabel('原价（全部规格）',{exact:true});
  const adjusted = await mutation('/links/' + bulb, async () => {
    await commonOriginal.fill('2149');
    await commonOriginal.press('Enter');
  });
  assert.deepEqual(adjusted.summary.original,[2149]);
  assert.ok(!adjusted.issues.some(i => i.key === 'depth'));
  await inspect('06-灯泡亏本规格', true);
  await mutation('/row', () => page.getByTestId('editor-confirm-loss').first().click());
  await step(7);
  assert.match(await page.getByTestId('review-row-price').innerText(), /到手价\s*₱485/);
  await page.getByTestId('review-row-spec').click();
  await inspect('07-灯泡规格核对', true);
  await page.keyboard.press('Escape');
  const live = await submit(bulb);
  const discount = new Map(live.receipts.discount.models.map((r) => [r.sku, r]));
  assert.equal(discount.size, 40);
  assert.equal(live.receipts.models.length, 40);
  const autoCoupon = live.receipts.vouchers.find(v => v.id === shopCoupon.platformId);
  assert.equal(autoCoupon?.type, 1);
  assert.equal(autoCoupon.itemIds, undefined);
  assert.equal(live.receipts.vouchers.some(v => v.id === exhausted.platformId), false);
  for (const v of live.receipts.vouchers) if (v.type === 2) assert.ok(v.itemIds.includes(live.itemId));
  for (const r of live.grid.rows.filter((r) => r.enabled)) {
    const read = discount.get(r.sku);
    assert.equal(read?.promo, r.promo, r.sku + ' 折扣回读');
    assert.equal(live.receipts.models.find((m) => m.sku === r.sku)?.modelId, read.modelId);
    const net = Math.min(
      read.promo,
      ...live.receipts.vouchers.map(({ terms: v }) =>
        read.promo < v.minimum
          ? read.promo
          : Math.round(
              Math.max(
                0,
                read.promo - (v.percent ? Math.min(read.promo * v.percent, v.cap || Infinity) : v.amount),
              ),
            ),
      ),
    );
    assert.equal(net, r.final, r.sku + ' 券后价');
    assert.equal(live.estimated[r.sku], net, r.sku + ' 平台回读');
  }

  // Several hosts at once: each host decides on its own whether it is also sold with accessories.
  const countBeforeHosts = (await api('/links')).length;
  await btn('+ 新建链接').click();
  await page.waitForURL(/\/cockpit\/publish\/new/);
  const hostPicker = page.getByRole('dialog');
  await hostPicker.getByRole('heading', { name: '从商品库选主商品' }).waitFor();
  await hostPicker.getByRole('button', { name: /太空人 3MP/ }).click();
  await hostPicker.getByRole('button', { name: /太空人 2MP/ }).click();
  const withCord = hostPicker.getByTestId('picker-host-robot2');
  await withCord.getByRole('switch', { name: '加配件一起卖' }).check();
  assert.ok(await btn('加入主商品', hostPicker).isDisabled(), '开了一起卖但没选配件时不能提交');
  await withCord.getByRole('checkbox', { name: '5M Cord' }).check();
  await withCord.getByText('单卖 + 加配件一起卖').waitFor();
  await hostPicker.getByTestId('picker-host-robot3').getByText('单卖', { exact: true }).waitFor();
  await inspect('07a-多个主商品各自加配件', true);
  const [hostRequest] = await Promise.all([
    page.waitForRequest((r) => new URL(r.url()).pathname === prefix + '/links' && r.method() === 'POST'),
    btn('添加商品和套餐', hostPicker).click(),
  ]);
  assert.deepEqual(hostRequest.postDataJSON().mains, ['robot3', 'robot2']);
  assert.deepEqual(hostRequest.postDataJSON().models, [{ main: 'robot2', parts: ['cable5'] }]);
  await page.waitForURL((u) => !u.pathname.endsWith('/new'));
  await page.locator('.ops-live > .ops-buyer .ops-phone').waitFor();
  await page.getByTestId('sell-host-robot2').click();
  await page.locator('.sell-list .ops-pick').last().click();
  await page.locator('.ops-live .ed-kit-items').getByText('5米延长线',{exact:true}).waitFor();
  await inspect('套餐实时联动', true);
  const perHost = decodeURIComponent(new URL(page.url()).pathname.split('/').pop());
  assert.equal((await api('/links')).length, countBeforeHosts + 1, '一次点击只建一条链接');
  const perHostLink = await contentReady(perHost);
  const perHostRows = perHostLink.grid.rows.map((r) => r.main + (r.parts.length ? '+' + r.parts.join('+') : ''));
  for (const name of ['robot3', 'robot2', 'robot2+cable5']) assert.ok(perHostRows.includes(name), '规格缺 ' + name);
  assert.ok(!perHostRows.includes('robot3+cable5'), '单卖的主商品不带配件');
  // A detail image added to 商品库 later is offered to the link, never swapped in on its own.
  const robot2 = await api('/products/robot2');
  const lateDetail = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 180; canvas.height = 420;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f4f1ea'; ctx.fillRect(0, 0, 180, 420);
    ctx.fillStyle = '#2b4f6e'; ctx.fillRect(30, 60, 120, 220);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const withLate = await api('/products/robot2/images', 'POST', { version: robot2.version, group: '详情图', data: lateDetail, name: '后补卖点.png' });
  const lateHash = withLate.assets.find((a) => a.group === '详情图' && !robot2.assets.some((b) => b.hash === a.hash)).hash;
  const detailsBefore = (await api('/links/' + perHost)).content.details.length;
  await step(4);
  const lateNotice = page.getByTestId('new-library-details');
  await lateNotice.getByText('商品库里有 1 张新的详情图').waitFor();
  await inspect('07b-商品库新的详情图', true);
  await mutation('/detail.library.add', () => btn('加进来', lateNotice).click());
  const withLateLink = await contentReady(perHost);
  assert.equal(withLateLink.content.details.length, detailsBefore + 1);
  assert.equal(withLateLink.content.details.at(-1).image, lateHash);
  await page.getByText('· 拖动排序').waitFor();
  await lateNotice.waitFor({ state: 'detached' });
  await api('/products/robot2/images', 'POST', { action: 'remove', version: withLate.version, group: '详情图', hash: lateHash });
  await api('/links/' + perHost + '?revision=' + withLateLink.revision, 'DELETE');
  await list();

  // Create a fourth link through the same controls a new operator uses.
  // Nothing is saved until a host is chosen.
  const countBeforeCreate = (await api('/links')).length;
  await btn('+ 新建链接').click();
  await page.waitForURL(/\/cockpit\/publish\/new/);
  await dialog.getByRole('heading', { name: '从商品库选主商品' }).waitFor();
  assert.equal((await api('/links')).length, countBeforeCreate);
  await dialog.getByRole('button', { name: /太空人 3MP/ }).click();
  await mutation('/api/v1/cockpit/commerce/links', () => btn('加入主商品', dialog).click());
  await page.waitForURL((u) => !u.pathname.endsWith('/new'));
  await page.getByTestId('editor-step-1').waitFor();
  assert.equal(await page.locator('.ed-steps button').count(),3);
  await page.locator('.ed-bottom').getByRole('button',{name:/^(查看准备结果|核对上架)$/}).waitFor();
  await page.getByTestId('editor-step-0').click();
  await page.locator('.ed-prepare').waitFor();
  assert.equal(await page.locator('.ed-task').count(),5);
  assert.equal(await page.getByTestId('editor-publish').count(),0);
  await page.reload();
  await page.locator('.ed-prepare').waitFor();
  await inspect('三阶段-准备概览',true);
  await btn('核对上架').click();
  await page.getByTestId('editor-publish').waitFor();
  await page.getByTestId('buyer-preview').click();
  await page.locator('.ops-buyer .ops-amount').waitFor();
  await page.getByLabel('手机商品预览').waitFor();
  await inspect('买家预览', true);
  await page.getByRole('button',{name:/查看更多/}).click();
  await page.getByRole('button',{name:'好的',exact:true}).click();
  await page.keyboard.press('Escape');
  await step(2);
  await page.getByTestId('pricing-simulator').click();
  await page.getByTestId('pricing-results').waitFor();
  await btn('按利润率定价').click();
  await page.getByTestId('pricing-results').waitFor();
  await inspect('定价模拟器', true);
  await page.keyboard.press('Escape');
  const fourth = decodeURIComponent(new URL(page.url()).pathname.split('/').pop());
  // The link is saved first; title, points and detail images are prepared behind it.
  await contentReady(fourth);
  await api('/simulation/fail-next', 'POST', { step: 2 });
  await list();
  await row(fourth).getByRole('checkbox').check();
  const batch = await mutation('/batch/publish', () => btn('批量上架').click());
  assert.deepEqual(batch.published, [fourth]);
  await list();
  const retry = btn('重试第②步', row(fourth));
  await retry.waitFor({ timeout: 120000 });
  const failed = await api('/links/' + fourth);
  assert.equal(failed.progress[1].state, 'failed');
  await inspect('08-第二步失败', true);
  await mutation('/retry', () => retry.click());
  const recovered = await published(fourth);
  assert.equal(recovered.itemId, failed.itemId);
  assert.deepEqual(recovered.receipts.models, failed.receipts.models);
  await inspect('09-重试后在售', true);

  await page.goto('/cockpit/products');
  const fixtureRoot = await mkdtemp(join(process.env.COMMERCE_WALK_SCRATCH_DIR || shots, 'synthetic-catalog-'));
  const fixture = join(fixtureRoot, '在售产品');
  try {
    const productDir = join(fixture, fixtureId + '（验收摄像头）');
    const pngs = await page.evaluate(() =>
      ['#813f55', '#168b70', '#456585', '#a66410', '#307080', '#528335'].map((color, i) => {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = i === 2 ? 520 : 160;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = color;
        ctx.fillRect(32, 53, 96, 46);
        ctx.fillRect(64, 99, 32, 15);
        ctx.beginPath();
        ctx.arc(i === 0 ? 78 : 92, 75, 12, 0, Math.PI * 2);
        ctx.fillStyle = '#263444';
        ctx.fill();
        if (i === 2) ctx.fillText('产品参数与画面对比', 15, 190);
        return canvas.toDataURL('image/png').split(',')[1];
      }),
    );
    const hashes = pngs.map((data) => createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex'));
    const fixtureFiles = [
      ['SKU', fixtureId + '.png'], ['主图', '侧面.png'], ['白底图', '6.png'],
      ['SKU', '主机+内存卡.png'], ['详情图', '参数表2MP.png'], ['活动', '双十一分享.png'],
    ];
    for (const [i, [folder, filename]] of fixtureFiles.entries()) {
      const directory = join(productDir, folder);
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, filename), Buffer.from(pngs[i], 'base64'));
    }
    // Video scans only index filenames and content hashes. Cross a full set of hash chunk boundaries.
    const video = Buffer.alloc(6 * 1024 * 1024 + 61, 0x6a);
    const videoHash = createHash('sha256').update(video).digest('hex');
    await writeFile(join(productDir, '介绍.mp4'), video);
    await writeFile(join(productDir, '参数.txt'), '参考成本：19\n重量：350g\n分辨率：2MP\n');
    const originalRequests = [];
    const recordOriginal = (request) => {
      if (new URL(request.url()).pathname === originalPath)
        originalRequests.push(request.postDataJSON().hash);
    };
    page.on('request', recordOriginal);
    const activeWhite = p => p.assets.find(a => a.group === '白底图')?.hash;
    const folderName = fixtureId + '（验收摄像头）';
    async function completedFolder() {
      const deadline = Date.now() + 60000;
      let job;
      do {
        job = (await api('/products/photo-scans')).find(j => j.folder === folderName);
        if (job && job.done === job.total) {
          assert.deepEqual(job.failures, [], '合成摄像头逐张分类、自动抠图');
          return job;
        }
        await new Promise(r => setTimeout(r, 300));
      } while (Date.now() < deadline);
      assert.fail('目录未处理完成 ' + JSON.stringify(job));
    }
    // Interrupt the first automatic upload before scanning. The operator must be able to
    // resume it without starting a second scan or pressing the per-product cutout button.
    const originalRoute = (url) => url.origin === base.origin && url.pathname === originalPath;
    await page.route(originalRoute, (route) => {
      interruptedUpload = true;
      return route.fulfill({ status: 503, json: { message: '验收模拟上传中断' } });
    }, { times: 1 });
    const fixtureRow = page.getByTestId('product-row-' + fixtureId);
    const retryFolder = 'YZDWALK803（Type-C延长线）';
    await mkdir(join(fixture, retryFolder));
    await writeFile(join(fixture, retryFolder, '太空人+线.png'), Buffer.from(pngs[3], 'base64'));
    await writeFile(join(fixture, retryFolder, '参数.txt'), '重量：140g\n');
    const scanRoute = (url) => url.origin === base.origin && url.pathname === scanPath;
    await page.route(scanRoute, async (route) => {
      if (!rejectedScan && route.request().postDataJSON().folder === retryFolder) {
        rejectedScan = true;
        return route.fulfill({status: 413, contentType: 'text/html', body: '<html>Request Entity Too Large</html>'});
      }
      return route.fallback();
    });
    async function scanFixture(checkPartial = false) {
      await btn('批量导入').click(); await btn('群晖同步').click(); await btn('扫描群晖目录').click();
      await btn('选择本机文件夹', dialog).waitFor();
      await dialog.getByText('正在读取目录…', { exact: true }).waitFor({ state: 'hidden' });
      assert.equal(await dialog.getByLabel('服务器已连接的商品目录').count(), sources.length ? 1 : 0);
      const [response] = await Promise.all([
        page.waitForResponse((r) => new URL(r.url()).pathname === scanPath && r.request().postDataJSON().folder === folderName),
        page.getByTestId('browser-folder-input').setInputFiles(fixture),
      ]);
      assert.ok(response.ok(), '浏览器目录索引 ' + response.status() + ' ' + (await response.text()).slice(0, 180));
      const index = response.request().postDataJSON();
      const json = JSON.stringify(index);
      assert.ok(Buffer.byteLength(json) < 16 * 1024 * 1024);
      for (const data of pngs) assert.ok(!json.includes(data), '目录索引只传清晰预览及规格');
      const longPreview = index.files.find(f => f.hash === hashes[2]).preview;
      const [width, height] = await page.evaluate(async src => {
        const image = new Image();
        image.src = src;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      }, longPreview);
      assert.equal(height, 384, '长图预览保留大于 120 像素的分类细节');
      assert.ok(width < height / 2);
      if (checkPartial) {
        await dialog.getByText(/服务器上传上限过小，请管理员按发布说明调整/).waitFor();
        await fixtureRow.waitFor({state: 'attached'}); // Successful folder visible before dismissing the failure.
        const retry = await mutation('/products/browser-scan', () => btn('重试失败目录', dialog).click());
        assert.deepEqual(retry.products.map(product => product.id), ['YZDWALK803']);
      }
      await dialog.waitFor({ state: 'hidden' });
      await fixtureRow.waitFor();
      return api('/products/' + fixtureId);
    }
    const initial = await scanFixture(true);
    await page.unroute(scanRoute);
    assert.equal(initial.name, '验收摄像头');
    assert.equal(initial.cost, 19);
    assert.equal(initial.weight, 0.35);
    assert.equal(initial.params['分辨率'], '2MP');
    assert.deepEqual(initial.assets.map((asset) => asset.hash).sort(), [...hashes, videoHash].sort());
    assert.equal(initial.assets.find((asset) => asset.hash === videoHash).group, '视频');
    const resume = btn('继续上传原图');
    await resume.waitFor({timeout:60000});
    assert.equal(interruptedUpload, true);
    const waiting = (await api('/products/photo-scans')).find(j => j.folder === folderName);
    assert.deepEqual(waiting.originals.map(a => a.hash), [hashes[0]]);
    const requestedHash = hashes[0];
    const [uploaded] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === originalPath && r.ok()),
      resume.click(),
    ]);
    assert.equal(uploaded.request().postDataJSON().data, pngs[0]);
    await completedFolder();
    const firstCut = await api('/products/' + fixtureId);
    const expectedUses = [
      ['single', '主图候选'], ['single', '主图候选'], ['selling', '详情图'],
      ['bundle', 'SKU 规格图'], ['parameters', '详情图'], ['unrelated', '未使用'],
    ];
    for (const [i, [kind, group]] of expectedUses.entries()) {
      const asset = firstCut.assets.find(a => a.hash === hashes[i]);
      assert.deepEqual([asset.kind, asset.group, asset.classification], [kind, group, 'planner'], asset.path);
      assert.match(asset.thumbnail, /^data:image\//);
    }
    assert.ok(activeWhite(firstCut));
    assert.equal(firstCut.photoSource.hash, requestedHash);
    assert.deepEqual(firstCut.photoCandidates.map(a => a.hash).sort(), hashes.slice(0, 2).sort());
    assert.equal(firstCut.thumbnail.hash, activeWhite(firstCut));
    const expectedUploads = [requestedHash, requestedHash];
    if (firstCut.paramStatus==='ai') expectedUploads.push(hashes[4]);
    assert.deepEqual(originalRequests, expectedUploads, '仅上传抠图和提取参数所需原图');
    await fixtureRow.locator('.co-open-profile img').waitFor();
    await inspect('13-目录分类与自动抠图', true);
    await fixtureRow.locator('.co-open-profile').click();
    assert.equal(await dialog.getByText(/查看全部素材/).count(), 0);
    assert.equal(await dialog.getByRole('combobox', {name: /素材用途/}).count(), 0);
    const manual = await api('/products/' + fixtureId + '/asset-use', 'POST', {
      hash: hashes[5], kind: 'selling', version: firstCut.version,
    });
    assert.equal(manual.assets.find(a => a.hash === hashes[5]).group, '详情图');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    await btn('编辑',fixtureRow).click();
    await dialog.getByLabel('采购成本（¥）').fill('28');
    await mutation('/products/' + fixtureId, () => btn('保存', dialog).click());
    await scanFixture();
    await completedFolder();
    const rescanned = await api('/products/' + fixtureId);
    assert.equal(rescanned.cost, 28, '复扫保留手工修改的成本');
    assert.equal(rescanned.assets.length, firstCut.assets.length, '复扫没有新增重复素材');
    const kept = rescanned.assets.find(a => a.hash === hashes[5]);
    assert.deepEqual([kept.manualKind, kept.group], ['selling', '详情图'], '人工用途优先于模型缓存');
    assert.equal(activeWhite(rescanned), activeWhite(firstCut));
    assert.deepEqual(originalRequests, expectedUploads, '再次整理沿用原图和白底');
    await fixtureRow.locator('.co-open-profile').click();
    const profile = page.getByRole('dialog', { name: '编辑商品' });
    await profile.getByRole('region', { name: '商品图片' }).getByText('已有白底图').waitFor();
    assert.equal(await profile.getByRole('group', { name: /原图/ }).count(), 0, '资料卡只看图，换原图放在补图里');
    await btn('管理图片', profile).click();
    const photoDrawer = page.getByRole('dialog', { name: /^补图/ });
    const photos = photoDrawer.getByRole('region', { name: '商品白底图' });
    await photos.getByRole('img', { name: '当前白底图' }).waitFor();
    await photos.getByRole('img', { name: '抠图用的原图' }).waitFor();
    await photos.getByText(/从 2 张原图里换一张$/).click();
    const sourcePicker = photos.getByRole('group', { name: '可选的原图' });
    await sourcePicker.getByRole('button', { pressed: true }).waitFor();
    assert.equal(await sourcePicker.getByRole('button').count(), 2);
    assert.equal(await sourcePicker.locator('button[title="6.png"]').count(), 0, '详情长图不列为抠图原图');
    assert.ok(await btn('用这张原图重新抠', photos).isDisabled(), '没换原图时不能重抠');
    const target = firstCut.photoCandidates.find(a => a.hash === hashes[1]).path.split('/').pop();
    await sourcePicker.getByTitle(target).click();
    const [changedResponse, secondResponse] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === prefix + '/products/' + fixtureId && r.request().method() === 'PATCH'),
      page.waitForResponse(r => new URL(r.url()).pathname === whitePath && r.ok()),
      btn('用这张原图重新抠', photos).click(),
    ]);
    const changed = await changedResponse.json();
    assert.equal(changed.photoSource.hash, hashes[1]);
    assert.equal(activeWhite(changed), activeWhite(firstCut));
    const secondCut = await secondResponse.json();
    assert.equal(secondCut.photoSource.hash, hashes[1]);
    assert.deepEqual(originalRequests, [...expectedUploads, hashes[1]]);
    assert.ok(activeWhite(secondCut) && activeWhite(secondCut) !== activeWhite(firstCut));
    assert.equal(secondCut.assets.filter(a => a.group === '白底图').length, 1);
    assert.deepEqual(secondCut.whiteHistory.map(a => a.hash), [activeWhite(firstCut)]);
    await photos.getByText('白底图已更新', { exact: false }).waitFor();
    await photos.getByText(/^以前的白底图/).click();
    const restored = await mutation('/white-restore', () => btn('换回这张', photos).click());
    assert.equal(activeWhite(restored), activeWhite(firstCut));
    assert.deepEqual(restored.whiteHistory.map(a => a.hash), [activeWhite(secondCut)]);
    await inspect('13a-更换原图后还原白底图', true);
    await page.keyboard.press('Escape');
    await photoDrawer.waitFor({ state: 'hidden' });
    await profile.getByRole('region', { name: '商品图片' }).getByText('已有白底图').waitFor();
    let proposal = await api('/products/' + fixtureId);
    if (!proposal.recognitionCached) {
      const params = profile.locator('details.co-parameters');
      if (!(await params.evaluate(el => el.open))) await params.locator('summary').click();
      const [readTable]=await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname===recognizePath&&r.ok()),
        dialog.getByRole('button',{name:/^AI 识图（\d+ 个型号）$/}).click(),
      ]);
      proposal=await readTable.json();
    }
    assert.equal(proposal.proposedParams['分辨率'], '2MP');
    assert.equal(proposal.proposedParameterSources['分辨率'], '规格文件');
    assert.ok(proposal.parameterEvidence['分辨率'].some(v => v.source === '参数图' && v.value === '2MP'));
    assert.equal(proposal.proposedParameterSources['素材尺寸'], '产品图');
    assert.equal(proposal.parameterSources['分辨率'], '规格文件');
    await dialog.getByText('AI 识图待确认', {exact:false}).first().waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    await page.reload();
    await versions();
    await page.getByRole('button',{name:/^配件/}).first().click();
    await versions();
    const cableRow = page.getByTestId('product-row-YZDWALK803');
    await cableRow.getByText(/缺少单品图/).waitFor();
    assert.equal((await api('/products/YZDWALK803')).thumbnail, null, '配件只有组合图时显示缺图');
    assert.equal(await btn('一键抠白底', cableRow).count(), 0);
    const visibleProgress=page.getByTestId('catalog-photo-progress');
    await visibleProgress.locator('summary').waitFor();
    const jobs=await api('/products/photo-scans');
    assert.equal(Number(await visibleProgress.locator('progress').getAttribute('max')),jobs.reduce((n,j)=>n+j.images,0));
    await visibleProgress.locator('summary').click();
    await visibleProgress.locator('section').filter({hasText:retryFolder}).waitFor();
    await visibleProgress.locator('summary').click();
    const progress = page.getByTestId('photo-scan-progress');
    assert.equal(await progress.count(),0);
    await btn('批量导入').click(); await btn('群晖同步').click();
    await progress.locator('summary').first().click();
    const failedCable = progress.locator('section').filter({hasText:retryFolder});
    await failedCable.waitFor();
    assert.equal(await failedCable.getByText(/缺单品图/).count(),0);
    await inspect('13b-刷新后查看逐项任务结果', true);
    page.off('request', recordOriginal);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
  // The picker needs a user gesture in Chrome. Substitute just the OS dialog; enumeration,
  // IndexedDB structured cloning, permission checks and reopening files all use real handles.
  const handleFixture = { root: '句柄复扫验收', family: 'YZDWALK802（目录句柄样品）', id: 'YZDWALK802' };
  await page.addInitScript(({ root }) => {
    if (!sessionStorage.getItem('walk-folder-picker')) return;
    Object.defineProperty(window, 'showDirectoryPicker', {
      configurable: true,
      value: async () => {
        const count = Number(sessionStorage.getItem('walk-folder-picker-count') || 0);
        sessionStorage.setItem('walk-folder-picker-count', String(count + 1));
        return (await navigator.storage.getDirectory()).getDirectoryHandle(root);
      },
    });
  }, handleFixture);
  async function updateHandleSpec(grams) {
    await page.evaluate(async ({ root, family, grams }) => {
      const storage = await navigator.storage.getDirectory();
      const directory = await storage.getDirectoryHandle(root, { create: true });
      const product = await directory.getDirectoryHandle(family, { create: true });
      const spec = await product.getFileHandle('参数.txt', { create: true });
      const writer = await spec.createWritable();
      await writer.write('重量：' + grams + 'g\n');
      await writer.close();
    }, { ...handleFixture, grams });
  }
  await updateHandleSpec(330);
  await page.evaluate(() => sessionStorage.setItem('walk-folder-picker', 'on'));
  await page.reload();
  await btn('批量导入').click(); await btn('群晖同步').click(); await btn('扫描群晖目录').click();
  await mutation('/products/browser-scan', () => btn('选择本机文件夹', dialog).click());
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await api('/products/' + handleFixture.id)).weight, 0.33);
  await updateHandleSpec(470);
  await page.reload(); // Discard every in-memory file handle before the second scan.
  await btn('批量导入').click(); await btn('群晖同步').click(); await btn('扫描群晖目录').click();
  const rescan = btn('重新扫描 · ' + handleFixture.root, dialog);
  await rescan.waitFor();
  await inspect('14-重新扫描上次目录', true);
  await mutation('/products/browser-scan', () => rescan.click());
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await api('/products/' + handleFixture.id)).weight, 0.47, '重新打开上次目录并读取新规格');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('walk-folder-picker-count')), '1');
  await page.evaluate(() => sessionStorage.removeItem('walk-folder-picker'));
  await btn('批量导入').click(); await btn('导入价格表').click();
  assert.equal(await dialog.getByLabel('文件用途').count(),0);
  if (!priceFileConfigured) {
    assert.equal(await btn('预览导入', dialog).isDisabled(), true);
    assert.ok(!(await dialog.innerText()).includes('读取已连接的价格表'));
  }
  const priceCsv =
    '产品,产品变体,成本,打包费,闪购价格\n太空人,3mp+32G,79,4.5,1399\n单摄灯泡,双光源+延长线-7,49,3,609';
  await dialog
    .locator('input[type="file"][aria-label="选择文件"]')
    .setInputFiles({ name: '离线样表.csv', mimeType: 'text/csv', buffer: Buffer.from('\uFEFF' + priceCsv) });
  await btn('预览导入', dialog).click();
  await dialog.getByText('已匹配 1 行，待匹配 0 行，目录外的货 1 行').waitFor();
  await mutation('/products/import', () => btn('确认导入', dialog).click());
  const pendingBadge = page.getByTestId('price-pending');
  await pendingBadge.click();
  await dialog.getByText('目录外的货（1 行）', {exact:true}).click();
  await dialog.locator('.co-match').filter({hasText:'灯泡 7米延长线'}).getByRole('button',{name:'新建配件'}).click();
  await inspect('10-价格表待确认', true);
  await mutation('/products/price-pending/confirm', () => btn('批量确认关联', dialog).click());
  await dialog.getByText(/本次关联 1 行，待匹配 0 行/).waitFor();
  await btn('导入记录', dialog).click();
  await btn('停用导入记录', dialog).click();
  await mutation('/products/price-pending/confirm', () => btn('确认停用').click());
  await dialog.getByRole('button', {name: /^已停用.*1/}).click();
  await btn('恢复导入记录', dialog).click();
  await mutation('/products/price-pending/confirm', () => btn('确认恢复').click());


  await page.goto('/cockpit/optimize');
  const optimizeId = (await api('/links/' + web)).itemId;
  const optRow = page.getByTestId('opt-row-' + optimizeId);
  await optRow.getByText(/^商品库：/).waitFor();
  await btn('AI 分析', optRow).click();
  const optDetail = page.getByRole('dialog', { name: /^AI 分析/ });
  for (const [n, label] of [[1, '查看规格'], [2, '查看价格'], [4, '查看详情图']])
    assert.equal(await optDetail.getByRole('link', { name: label, exact: true }).getAttribute('href'), '/cockpit/publish/' + web + '?step=' + n);
  await optDetail.getByRole('link', { name: '查看营销活动', exact: true }).waitFor();
  await page.getByTestId('opt-apply-0').waitFor();
  await inspect('11-标题优化方案', true);
  const nextVersion = await mutation('/' + optimizeId + '/apply', () =>
    page.getByTestId('opt-apply-0').click(),
  );
  assert.equal(nextVersion.version, 2);
  const updated = (await api('/optimize')).rows.find((r) => r.id === optimizeId);
  assert.equal((await api('/links/' + web)).summary.title, updated.history.at(-1).after.remote);
  await page.getByRole('button', { name: /^观察中/ }).click();
  await btn('看改了什么', optRow).click();
  await dialog.getByText('第 2 版', { exact: false }).first().waitFor();
  await inspect('12-改后观察', true);
  await page.keyboard.press('Escape');

  // Items listed by hand: the optimizer finds the 商品库 product through confirmed SKU mappings.
  const optimizeRoute = '**' + prefix + '/optimize';
  await page.route(optimizeRoute, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    const seed = body.rows.find((r) => r.id === optimizeId);
    const manual = { ...seed, linkId: null, history: [], pending: null, review: undefined,
      judgment: { status: 'todo', issue: 'ctr', reason: '点击率低于同类' } };
    await route.fulfill({ response, json: { ...body, rows: [...body.rows,
      { ...manual, id: 8300002, name: '手动上架·已对应', title: '手动上架·已对应', via: 'sku', productId: fixtureId,
        productName: '验收摄像头', hasWhiteImage: true, mappedModels: 2, modelCount: 3 },
      { ...manual, id: 8300003, name: '手动上架·未对应', title: '手动上架·未对应', via: null, productId: null,
        productName: null, hasWhiteImage: false, mappedModels: 0, modelCount: 3 },
    ] } });
  });
  // These rows exist only in this browser; their analysis request is answered here without the server.
  const fakeAnalysis = '**' + prefix + '/optimize/83000*/analyze';
  await page.route(fakeAnalysis, (route) => route.fulfill({ json: {
    analysis: { summary: '验收用的示例行', variable: 'title', reason: '只看商品库对应', keep: '主图', actions: [] },
    variable: 'title', token: 'walk', options: [],
  } }));
  await page.goto('/cockpit/optimize');
  const mappedRow = page.getByTestId('opt-row-8300002'), unmappedRow = page.getByTestId('opt-row-8300003');
  await mappedRow.getByText('商品库：验收摄像头（对上 2/3 个规格）').waitFor();
  await unmappedRow.getByText('还没对应到商品库').waitFor();
  assert.equal(await mappedRow.getByRole('link').count(), 0, '表格里只留一行说明，跳转放在分析里');
  await inspect('12b-手动上架接商品库', true);
  await btn('AI 分析', mappedRow).click();
  const mappedDetail = page.getByRole('dialog', { name: /手动上架·已对应/ });
  await mappedDetail.getByText('按商品库「验收摄像头」的参数和白底图出方案（3 个规格里对上 2 个）').waitFor();
  await mappedDetail.getByRole('link', { name: '查看营销活动', exact: true }).waitFor();
  assert.equal(await mappedDetail.getByRole('link', { name: '查看规格' }).count(), 0, '手动上架的商品没有上架工作台的跳转');
  await inspect('12c-手动上架分析里的商品库', true);
  await mappedDetail.getByRole('link', { name: '商品资料卡', exact: true }).click();
  await page.waitForURL((u) => u.pathname === '/cockpit/products' && u.searchParams.get('product') === fixtureId);
  await page.getByRole('dialog', { name: /商品资料卡|编辑商品|编辑配件/ }).waitFor();
  await page.goto('/cockpit/optimize');
  await btn('AI 分析', page.getByTestId('opt-row-8300003')).click();
  const unmappedDetail = page.getByRole('dialog', { name: /手动上架·未对应/ });
  await unmappedDetail.getByText('还没在营销活动里对应到商品库，AI 只能看线上标题和主图').waitFor();
  assert.equal(await unmappedDetail.getByRole('link', { name: '商品资料卡' }).count(), 0);
  await unmappedDetail.getByRole('link', { name: '去对应规格', exact: true }).click();
  await page.waitForURL((u) => u.pathname === '/cockpit/campaigns' && u.searchParams.get('tab') === 'sku-map');
  await page.getByRole('dialog', { name: /规格对应商品库/ }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: /规格对应商品库/ }).waitFor({ state: 'detached' });
  await page.waitForURL((u) => !u.searchParams.has('tab'));
  await page.unroute(optimizeRoute);
  await page.unroute(fakeAnalysis);

  await page.goto('/cockpit/products');
  await versions();
  await page.getByRole('button',{name:/^配件/}).first().click();
  await versions();
  const archivedProduct = page.getByTestId('product-row-YZDWALK803');
  await archivedProduct.getByRole('switch').click();
  assert.match(await page.getByRole('dialog').filter({hasText:'历史订单'}).innerText(), /历史订单.*重新扫描|重新扫描.*历史订单/s);
  await mutation('/products/YZDWALK803', () => btn('确认停用').click());
  await archivedProduct.waitFor({state: 'hidden'});
  await page.getByRole('button', {name: /^已停用.*1/}).click();
  await archivedProduct.waitFor();
  await inspect('商品-已停用', true);
  await archivedProduct.getByRole('switch').click();
  await mutation('/products/YZDWALK803', () => btn('确认恢复').click());

  await page.getByRole('button',{name:/^主商品/}).first().click();
  // 新增商品: the form takes the essentials; pictures and parameters follow in the 资料卡.
  await btn('新增商品').click();
  let creator = page.getByRole('dialog', { name: '新增商品' });
  await creator.getByLabel('商品名称').fill('验收新增摄像头');
  await creator.getByLabel('商品编码').fill('WALK-NEW-1');
  await creator.locator('select[name="category"]').selectOption('室内监控');
  await creator.getByLabel('普通店折扣价（₱）').fill('999');
  await inspect('商品-新增商品', true);
  const created = await mutation('/products', () => btn('确认新增', creator).click());
  assert.equal(created.code, 'WALK-NEW-1');
  const newProfile = page.getByRole('dialog', { name: '编辑商品' });
  await newProfile.getByText('下一步：补一张产品图，再读参数').waitFor();
  await inspect('商品-新增后资料卡', true);
  await btn('管理图片', newProfile).click();
  const newPhotos = page.getByRole('dialog', { name: /^补图/ });
  const uploadRegion = newPhotos.getByRole('region', { name: '上传图片' });
  const [whiteShot, colourShot] = await page.evaluate(() => ['#ffffff', '#9fb7c9'].map((background) => {
    const canvas = document.createElement('canvas');
    canvas.width = 240; canvas.height = 240;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = background; ctx.fillRect(0, 0, 240, 240);
    ctx.fillStyle = '#263444'; ctx.fillRect(70, 60, 100, 120);
    return canvas.toDataURL('image/png').split(',')[1];
  }));
  const choose = (name, data) => uploadRegion.locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') });
  await choose('白底.png', whiteShot);
  const whiteUpload = await mutation('/products/' + created.id + '/images', () => btn('添加产品图', uploadRegion).click());
  assert.ok(whiteUpload.assets.some((a) => a.group === '白底图'), '白底的产品图直接当白底图');
  await uploadRegion.getByText('这张已经是白底图，直接用了').waitFor();
  await choose('带背景.png', colourShot);
  const cutUpload = await mutation('/products/' + created.id + '/images', () => btn('添加产品图', uploadRegion).click());
  await uploadRegion.getByText('这张是带背景的原图，已抠好白底').waitFor();
  assert.deepEqual(cutUpload.whiteHistory.map((a) => a.hash), whiteUpload.assets.filter((a) => a.group === '白底图').map((a) => a.hash),
    '带背景的图抠好后，先前的白底图留在以前的白底图里');
  await inspect('商品-补图产品图', true);
  await page.keyboard.press('Escape');
  await newPhotos.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await newProfile.waitFor({ state: 'hidden' });
  await btn('新增商品').click();
  creator = page.getByRole('dialog', { name: '新增商品' });
  await creator.getByLabel('商品名称').fill('重复编码');
  await creator.getByLabel('商品编码').fill('walk-new-1');
  await creator.locator('select[name="category"]').selectOption('室内监控');
  await btn('确认新增', creator).click();
  await creator.getByText('这个商家编码已在商品库使用').waitFor();
  await page.keyboard.press('Escape');
  await creator.waitFor({ state: 'hidden' });
  const conflict = errors.findIndex((e) => e.includes('409'));
  assert.ok(conflict >= 0, '重复编码由服务端拒绝');
  errors.splice(conflict, 1);

  // A live SKU the catalog has no product for: create the product from the SKU map and match it in one go.
  const bulb2 = await api('/products/bulb2');
  await api('/products/bulb2', 'PATCH', { version: bulb2.version, fields: { merchantCode: 'DEMO-bulb2-new' } });
  const lostRow = (await api('/marketing/sku-map')).rows.find((r) => r.sku === 'DEMO-bulb2');
  assert.equal(lostRow.state, 'unmatched');
  await api('/marketing/sku-map/confirm', 'POST', { items: [{ sku: lostRow.sku, itemId: lostRow.itemId, modelId: lostRow.modelId, ids: [] }] });
  await page.goto('/cockpit/campaigns?tab=sku-map');
  const skuDrawer = page.getByRole('dialog', { name: '规格对应商品库' });
  await skuDrawer.getByRole('button', { name: /^已对上/ }).click();
  const lostGroup = skuDrawer.locator('details.cm-sku-group').filter({ hasText: lostRow.name });
  await lostGroup.locator('summary').click();
  const lostLine = lostGroup.getByRole('row').filter({ hasText: lostRow.name });
  await inspect('营销-规格对应缺商品', true);
  await btn('新建商品', lostLine).click();
  const skuCreator = page.getByRole('dialog', { name: '新建商品' });
  await skuCreator.getByText('类型：主商品').waitFor();
  assert.equal(Math.round(await skuCreator.evaluate((el) => el.getBoundingClientRect().width)), 820, '宽抽屉里再开的表单保持自己的宽度');
  assert.equal(await skuCreator.getByLabel('商品编码').inputValue(), 'DEMO-bulb2');
  assert.match(await skuCreator.getByLabel('商品名称').inputValue(), new RegExp(lostRow.name.replace(/[/+]/g, '.')));
  await skuCreator.locator('select[name="category"]').selectOption('室内监控');
  await inspect('营销-规格对应新建商品', true);
  const fromSku = await mutation('/marketing/sku-map/products', () => btn('确认新增', skuCreator).click());
  const skuProfile = page.getByRole('dialog', { name: '商品资料卡' });
  await skuProfile.getByText('下一步：补一张产品图，再读参数').waitFor();
  await page.keyboard.press('Escape');
  await skuProfile.waitFor({ state: 'hidden' });
  const matched = (await api('/marketing/sku-map')).rows.find((r) => r.sku === 'DEMO-bulb2');
  assert.deepEqual([matched.state, matched.ids, matched.source], ['confirmed', [fromSku.id], 'operator']);
  await inspect('营销-规格对应新建后', true);
  await page.keyboard.press('Escape');

  async function captureDrawer(label, size, opener, action) {
    const drawer = page.locator('dialog.ui-drawer[open]');
    await opener.click();
    await drawer.waitFor();
    if (action) await action(drawer);
    assert.equal(await drawer.getAttribute('data-size'), size, label);
    assert.equal(await drawer.getByRole('button', {name: /^关闭/}).count(), 1, label);
    const dimensions = await drawer.evaluate(el => {
      const body = el.querySelector('.ui-drawer-body');
      const footer = el.querySelector('.ui-drawer-footer');
      body.scrollTop = body.scrollHeight;
      const fit = !footer || Math.abs(footer.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom) <= 2;
      body.scrollTop = 0;
      // A scrollable tab strip squeezed by the drawer height shows as a thin bar with a scrollbar.
      const squeezed = [...el.querySelectorAll('.ui-segmented')].filter(n => n.getBoundingClientRect().height < 30).length;
      return {width: el.clientWidth, cap: innerWidth * .94, fit, squeezed};
    });
    assert.equal(dimensions.squeezed, 0, label + ' 切换条被压扁');
    const expectedWidth = Math.min({sm:560, md:820, lg:1120}[size], dimensions.cap);
    assert.ok(Math.abs(dimensions.width - expectedWidth) <= 1 && dimensions.fit, label + JSON.stringify(dimensions));
    await inspect(label, true);
    await drawer.getByRole('button', {name: '关闭窗口'}).click();
    await drawer.waitFor({state: 'hidden'});
  }
  const layoutDraft = await contentReady((await api('/links', 'POST', { name: '抽屉截图验收', mains: ['robot3'] })).id);
  const draftContent = (name, body, revision = layoutDraft.revision) => api('/links/' + layoutDraft.id + '/content/' + name, 'POST', {
    ...body, revision,
  });
  const detailPlan = await draftContent('detail.plan', {scope: 'all'});
  const candidate = detailPlan.content.outline.find(r => !r.missing && detailPlan.review.requiredDetails.includes(r.purpose));
  assert.ok(candidate, '选择一张能生成且对应店铺清单的详情图');
  await draftContent('detail.generate', {rows: [candidate]}, detailPlan.revision);
  // The seeded listings are owned by the workbench. Add a read-only example of a
  // manually listed item to exercise the separate group picker.
  const groupConfig = await api('/config');
  const manualGroup = (await api('/config/group', 'POST', {
    name: '模拟手动上架组', revision: groupConfig.revision,
  })).groups.find(group => group.name === '模拟手动上架组');
  await page.route('**/api/v1/cockpit/commerce/groups/items', async route => {
    const response = await route.fetch();
    assert.ok(response.ok());
    await route.fulfill({response, json: [...await response.json(), {
      itemId: 8300001, title: '手动上架的模拟商品', image: '', linkId: null, groupId: manualGroup.id,
    }]});
  });

  for (const width of [1440, 1280, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    await list();
    await inspect(width + '-工作台', true);
    await row(bulb).getByRole('link', { name: '查看' }).click();
    for (let n = 1; n <= 6; n++) {
      await step(n);
      await inspect(width + '-编辑' + n, true);
      if(n===1){
        assert.equal(await page.locator('.ops-live > .ops-buyer').isVisible(),width>=1200);
        if(width>=1200){
          await page.locator('.ops-live .ops-fold').click();
          assert.equal(await page.locator('.ops-live > .ops-buyer').count(),0);
          await page.locator('.ops-live .ops-fold').click();
        }
      }
      if (n === 4) await page.getByText('店铺清单', {exact:true}).first().waitFor();
    }
    await step(7);
    await captureDrawer(width + '-规格核对', 'lg', page.getByTestId('review-row-spec'));
    await page.getByTestId('review-gallery-0').click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await inspect(width + '-看大图');
    await page.keyboard.press('Escape');
    await page.goto('/cockpit/products');
    await page.locator('.co-catalog-family').first().waitFor();
    assert.equal(await page.getByTestId('product-row-web2K').count(), 0, '同款不同版本默认合成一行');
    await inspect(width + '-商品库', true);
    await page.locator('.co-sort').first().click();
    assert.equal(await page.locator('.co-catalog-family').count(),0);
    assert.equal(await page.locator('th[aria-sort=ascending]').count(),1);
    await page.locator('.co-reset').click();
    await page.locator('.co-catalog-family').first().waitFor();
    await page.locator('.co-catalog-family .co-row-actions').first().getByRole('button',{name:'展开版本'}).waitFor();
    await versions();
    await q20.waitFor();
    await inspect(width + '-商品库-展开版本', true);
    assert.deepEqual((await page.locator('.co-catalog-table th').allTextContents()).map(t=>t.trim()),
      ['商品 / 编码','分类 / 分组','成本 ¥↕','重量 kg↕','资料状态','启用','操作']);
    assert.deepEqual(await page.locator('.co-catalog-tools button:not(.co-price-review)').allTextContents(),['集中补录（4）','新增商品','批量导入']);
    await captureDrawer(width + '-集中补录', 'lg', btn('集中补录（4）'),async d=>{
      assert.equal(await d.locator('.co-variants tbody tr').count(),4);
      assert.equal(await d.locator('.co-variants input[name$="-optionName"]').count(),0);
    });
    assert.ok(await page.locator('.co-catalog-table tbody tr').evaluateAll(rs=>rs.every(r=>r.cells.length===7&&r.querySelectorAll('.co-row-actions>*').length<=3)));
    await captureDrawer(width + '-商品资料卡', 'md', q20.locator('.co-open-profile'), d => d.getByRole('region', {name:'商品图片'}).waitFor());
    const incomplete = page.getByTestId('product-row-' + handleFixture.id);
    await captureDrawer(width + '-缺原图的商品资料卡', 'md', incomplete.locator('.co-open-profile'),
      d => d.getByText('还没有商品图').waitFor());
    await captureDrawer(width + '-修改商品资料', 'md', btn('编辑',q20), async d => {
      await d.getByLabel('采购成本（¥）').waitFor();
      assert.equal(await d.locator('.co-profile-heading,.co-edit-footer .co-disable').count(),0);
      assert.doesNotMatch(await d.innerText(), /使用链接/);
    });
    await btn('批量导入').click(); await btn('群晖同步').click();
    await captureDrawer(width + '-扫描群晖目录', 'md', btn('扫描群晖目录'));
    await btn('批量导入').click();
    await captureDrawer(width + '-导入规格文件', 'md', btn('导入参数或编码'));
    await captureDrawer(width + '-价格表待确认', 'lg', page.getByTestId('price-pending'),
      d => btn('导入记录', d).click());
    await q20.getByRole('checkbox').check();
    await captureDrawer(width + '-批量识图', 'sm', page.getByTestId('catalog-batch-recognize'));
    await captureDrawer(width + '-批量抠白底', 'sm', page.getByTestId('catalog-batch-white'));
    await page.getByRole('group', { name: '商品类型' }).getByRole('button', { name: /^配件/ }).click();
    await versions();
    await page.getByTestId('product-row-card16').waitFor();
    assert.equal(await page.getByRole('columnheader', {name:'参数',exact:true}).count(), 0);
    assert.equal(await page.getByTestId('product-row-card16').getByText('配件', {exact:true}).count(), 0);
    await inspect(width + '-配件', true);
    assert.deepEqual((await page.locator('.co-catalog-table th').allTextContents()).map(t=>t.trim()),
      ['商品 / 编码','分类','成本 ¥↕','重量 kg↕','适用主商品','资料状态','启用','操作']);
    await captureDrawer(width + '-修改配件资料', 'md', btn('编辑',page.getByTestId('product-row-card16')),
      d => d.getByLabel('搜索适用主商品').waitFor());
    await page.goto('/cockpit/optimize');
    await page.getByRole('button', { name: /^观察中/ }).click();
    await optRow.waitFor();
    await inspect(width + '-链接优化', true);
    await captureDrawer(width + '-改后观察', 'lg', btn('看改了什么', optRow));
    await page.goto('/cockpit/campaigns');
    await page.getByRole('heading', { name: '营销活动' }).waitFor();
    await inspect(width + '-营销活动', true);
    await captureDrawer(width + '-规格对应商品库', 'lg', page.getByRole('button',{name:/规格对应商品库|去对应规格/}));
    const discountCampaign = page.getByTestId(/^campaign-discount-/).filter({
      has: page.getByRole('button', {name:'加商品',exact:true})
    }).first();
    await captureDrawer(width + '-活动详情', 'md', btn('详情', discountCampaign));
    await captureDrawer(width + '-加入活动', 'lg', btn('加商品', discountCampaign), async d => {
      await d.getByRole('columnheader', {name:'折扣价（₱）', exact:true}).first().waitFor();
    });
    await list();
    await captureDrawer(width + '-选主商品', 'lg', btn('+ 新建链接'),
      d => d.getByRole('button', {name:/太空人 3MP/}).waitFor());
    await page.goto('/cockpit/publish/' + layoutDraft.id + '?step=1');
    assert.equal(await page.locator('.ed-combos,.ed-tier,.ops-advanced').count(),0);
    await btn('改库存').click();
    const quantity=page.getByLabel('每个套餐库存',{exact:true});
    await quantity.fill('-1');
    assert.ok(await page.locator('.sell-stock button[type=submit]').isDisabled());
    await quantity.fill('0');
    assert.ok(await page.locator('.sell-stock button[type=submit]').isEnabled());
    assert.equal(await page.locator('.sell-plan dialog[open]').count(),0);
    await quantity.press('Escape');
    await captureDrawer(width + '-搭配配件', 'sm', page.getByTestId('add-package'));
    await btn('管理全部商品和配件').click();
    await captureDrawer(width + '-选配件', 'lg', btn('给全部商品加配件'));
    await step(4);
    await page.getByText('店铺清单', {exact:true}).first().waitFor();
    await captureDrawer(width + '-AI替换详情图', 'sm', page.getByRole('button', {name:'AI 换这张',exact:true}).first());
    for (const [tab, header] of [
      ['pricing', '定价'],
      ['details', '详情图必备'],
      ['groups', '商品组别'],
      ['style', '主图风格'],
      ['opt', '优化标准'],
    ]) {
      await page.goto('/cockpit/store-config?tab=' + tab);
      const panel = tab === 'details'
        ? page.getByRole('heading', { name: header, exact: true })
        : tab === 'style'
          ? page.getByRole('region', { name: header })
          : page.getByTestId('config-panel-' + tab);
      await panel.waitFor();
      if (tab === 'style') {
        // Each layout has a labeled template and a smaller search thumbnail.
        const templates = panel.getByRole('img', {name: /模板，含商品占位图$/});
        await templates.first().waitFor();
        assert.equal(await panel.getByRole('article').count(), 4);
        assert.equal(await templates.count(), 4);
        assert.equal(await panel.getByText('搜索缩略图（200 像素）', {exact: true}).count(), 4);
      }
      await inspect(width + '-' + header, true);
      if (tab === 'groups') {
        await captureDrawer(width + '-添加在售商品', 'md', btn('添加在售商品'));
        await captureDrawer(width + '-添加链接', 'md', btn('添加链接'));
      }
    }
  }
  console.log(
    '通过：三条链接在售、40 个规格逐项回读、同一平台商品重试第②步、浏览器选目录与复扫、图片分类、人工改用途、自动抠图与断线续传、价格表目录外分流与缺图建档、标题换版与观察、三个宽度、三步活动测算、规格抽屉、组别归位和详情图张数。截图 ' +
      shots,
  );
} finally {
  await browser.close();
}
