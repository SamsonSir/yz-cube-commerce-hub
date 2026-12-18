import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { Product } from '../src/cockpit-commerce-types';
import {
  applyContent,
  defaultStyle,
  emptyContent,
  projectTitles,
  reviewContent,
  type ContentContext,
} from '../src/cockpit-phase-content';
import { resolveCategory } from '../src/cockpit-phase-categories';
import { composeCover } from '../src/cockpit-template';
import { simulationAi } from '../src/cockpit-phase-ai';

async function fixture() {
  const bytes = await sharp({ create: { width: 70, height: 160, channels: 3, background: '#942918' } })
    .png()
    .toBuffer();
  const host: Product = {
    code: 'sample',
    name: 'Webcam 1080P',
    category: '网络摄像头',
    family: 'demo',
    role: '主商品',
    tags: [],
    cost: 50,
    price: 100,
    weight: 0.25,
    dimensions: '',
    params: { resolution: '1080P', features: 'Wide Angle' },
    points: ['Wide Angle'],
    packing: [],
    edited: [],
    removed: [],
    assets: [
      { group: '白底图', source: 'demo', path: 'white.png', hash: 'white' },
      { group: '详情图', source: 'demo', path: '广角画面.png', hash: 'detail' },
    ],
  };
  const images = new Map<string, Buffer>();
  const ctx: ContentContext = {
    ai: simulationAi,
    hosts: [host],
    style: { ...defaultStyle },
    learned: {},
    raw: async () => bytes,
    image: async (id) => images.get(id) || bytes,
    saveImage: async (value) => {
      const key = createHash('sha256').update(value).digest('hex');
      images.set(key, value);
      return key;
    },
  };
  const content = await applyContent(emptyContent(), 'initialize', {}, ctx);
  return { bytes, host, ctx, content, images };
}
test('PH leaf matches exactly before model scores, at 85 percent directly, and below threshold requires a choice', () => {
  const leaf = { id: 10, path: 'Computer > Camera' };
  const pick = (confidence: number, cat = '监控') =>
    resolveCategory([leaf], [{ ...leaf, confidence }], cat, {});
  assert.equal(pick(84).id, null);
  assert.equal(pick(84).candidates.length, 1);
  assert.equal(pick(85).id, 10);
  assert.equal(pick(0, 'Camera').by, 'exact');
  assert.equal(resolveCategory([leaf], [{ id: 20, path: 'forged', confidence: 100 }], '监控', {}).id, null);
});
test('low confidence Q20 choice remembers only the same shop family and required attributes follow catalog confirmations', async () => {
  const { ctx, content, host } = await fixture();
  let view = reviewContent(content, ctx);
  assert.equal(view.category.confidence, 72);
  assert.ok(view.issues.some((i) => i.key === 'category'));
  const c = await applyContent(content, 'category.select', { id: 1103 }, ctx);
  view = reviewContent(c, ctx);
  assert.deepEqual(
    view.issues.map((i) => i.key),
    ['iface'],
  );
  assert.equal(reviewContent(content, ctx).category.by, 'learned');
  assert.equal(reviewContent(content, { ...ctx, learned: {} }).category.by, 'unsure');
  const filled = await applyContent(c, 'attribute.set', { key: 'iface', value: 'USB-A' }, ctx);
  assert.equal(reviewContent(filled, ctx).issues.length, 0);
  host.params.resolution = '2K';
  assert.equal(reviewContent(filled, ctx).requiredAttributes[0].value, '2K');
  await assert.rejects(applyContent(c, 'attribute.set', { key: 'iface', value: 'HDMI' }, ctx));
  ctx.hosts = ['1080P', '2K', '4K'].map((resolution, i) => ({
    ...host,
    code: 'test-' + i,
    params: { resolution },
  }));
  assert.equal(reviewContent(filled, ctx).requiredAttributes[0].value, '1080P / 2K / 4K');
});
test('layout and AI versioning preserve white subject and reject stale copy and shop style', async () => {
  const { ctx, content, images } = await fixture();
  assert.equal(content.versions[0].method, 'layout');
  const frozen = structuredClone(reviewContent(content, ctx));
  const ai = await applyContent(content, 'hero.generate', { method: 'ai' }, ctx);
  assert.equal(new Set(ai.covers.map((v) => v.image)).size, 2);
  for (const candidate of ai.covers) {
    const img = images.get(candidate.image)!;
    assert.deepEqual([(await sharp(img).metadata()).width, candidate.shape], [800, 'vertical']);
    assert.ok(img.byteLength < 2 * 1024 * 1024);
    const pixel = await sharp(img).extract({ left: 520, top: 400, width: 1, height: 1 }).raw().toBuffer();
    assert.ok(pixel[0] > 130 && pixel[1] < 50);
  }
  const selected = await applyContent(ai, 'hero.select', { image: ai.covers[1].image }, ctx);
  assert.deepEqual(
    selected.versions.map((v) => [v.version, v.method]),
    [
      [1, 'layout'],
      [2, 'ai'],
    ],
  );
  ctx.style = { id: 'studio-white' };
  assert.equal(reviewContent(selected, ctx).hero, undefined);
  assert.deepEqual(frozen.hero?.style, defaultStyle);
  await assert.rejects(applyContent(ai, 'hero.select', { image: ai.covers[0].image }, ctx));
  await assert.rejects(applyContent(content, 'copy.set', { point: 'Test', tags: ['1', '2', '3', '4'] }, ctx));
});
test('SEO titles count Unicode characters independently of cover copy', async () => {
  const { ctx, content } = await fixture();
  for (const [n, invalid] of [
    [19, true],
    [20, false],
    [100, false],
    [101, true],
  ] as const) {
    const title = content.point + '🚗'.repeat(n - Array.from(content.point).length);
    const c = await applyContent(content, 'title.compose', { words: [title] }, ctx);
    assert.equal(
      reviewContent(c, ctx).issues.some((i) => i.key === 'title'),
      invalid,
    );
  }
  const c = await applyContent(content, 'title.compose', { words: ['A'.repeat(45), content.point] }, ctx);
  assert.equal(reviewContent(c, ctx).issues.some(i => i.step === 'title'), false);
  ctx.hosts[0].points = [];
  const manual = await applyContent(content, 'title.compose', {words:['Custom Webcam', 'for Office Meetings']}, ctx);
  const planned = await applyContent(manual, 'detail.plan', {scope:'all'}, ctx);
  const changed = await applyContent(planned, 'copy.set', {point:'Separate Headline', tags:['Cover Only']}, ctx);
  ctx.heroRender = async ({copy}) => {
    assert.equal(copy.headline, 'Separate Headline');
    assert.deepEqual(copy.points, ['Cover Only']);
    return 'edited-cover';
  };
  const rendered = await applyContent(changed, 'hero.generate', {method:'layout'}, ctx);
  assert.equal(rendered.covers[0].image, 'edited-cover');
  assert.equal(changed.title, 'Custom Webcam for Office Meetings');
  assert.deepEqual(reviewContent(changed, ctx).wordGroups, reviewContent(manual, ctx).wordGroups);
  assert.equal(reviewContent(changed, ctx).issues.some(i => i.step === 'title'), false);
  const row = changed.outline.find(r => !r.missing && r.key === 'selling-point')!;
  assert.ok(row);
  const withDetail = await applyContent(changed, 'detail.generate', {rows:[{...row,text:'Edited Detail'}]}, ctx);
  assert.equal(withDetail.outline[0].text,'Edited Detail');
  assert.equal(withDetail.title, manual.title);
  const next = await applyContent(content, 'title.generate', { request: 'USB 放前面' }, ctx);
  assert.deepEqual(
    next.choices.map((v) => v.kind),
    ['搜索词优先', '卖点优先', '场景优先'],
  );
  assert.ok(next.choices.some((t) => t.text.includes('USB')));
  assert.ok(next.choices.some((t, i) => t.text !== content.choices[i].text));
  const chosen = await applyContent(content, 'title.select', { kind: '卖点优先' }, ctx);
  assert.ok(chosen.words.includes('Wide Angle'));
  assert.equal(chosen.words.join(' '), chosen.title);
});
test('detail outline requires confirmation, carries evidence, supports replacement, restore, ordering and image checks', async () => {
  const { ctx, content, bytes } = await fixture();
  ctx.requiredThemes = ['卖点','使用场景'];
  await assert.rejects(applyContent(content, 'detail.generate', { rows: [{ purpose: '规格怎么选' }] }, ctx));
  const plan = await applyContent(content, 'detail.plan', {}, ctx);
  assert.ok(!plan.outline.some((r) => r.purpose === '广角画面'));
  assert.ok(plan.outline.find((r) => r.key === 'power')?.missing);
  const generated = await applyContent(
    plan,
    'detail.generate',
    { rows: plan.outline.map((r) => ({ purpose: r.purpose })) },
    ctx,
  );
  assert.equal(generated.details.length, 5);
  assert.ok(generated.details.every((d) => !d.warning));
  const original = generated.details[0];
  const described = await applyContent(generated, 'detail.describe', { id: original.id }, ctx);
  assert.ok(described.replacement?.basis);
  const preview = await applyContent(
    described,
    'detail.replace',
    { id: original.id, scene: 'Office desk' },
    ctx,
  );
  assert.equal(preview.replacement?.candidates.length, 2);
  const selected = await applyContent(
    preview,
    'detail.select',
    { id: original.id, image: preview.replacement?.candidates[1].image },
    ctx,
  );
  assert.equal(selected.details[0].previous?.image, original.image);
  const restored = await applyContent(selected, 'detail.restore', { id: original.id }, ctx);
  assert.equal(restored.details[0].image, original.image);
  const ids = restored.details.map((d) => d.id).reverse();
  const moved = await applyContent(restored, 'detail.order', { ids, enabled: [ids[0]] }, ctx);
  assert.equal(reviewContent(moved, ctx).images.length, 2);
  await assert.rejects(applyContent(moved, 'detail.order', { ids, enabled: Array(9).fill(ids[0]) }, ctx));
  const mismatch = await sharp({
    create: { width: 800, height: 800, channels: 3, background: '#33ff33' },
  })
    .png()
    .toBuffer();
  assert.match(await simulationAi.review(bytes, mismatch), /差异/);
});

test('square white or transparent photos use visible product shape for layout and appearance review', async () => {
  for (const [height, width, expected] of [
    [35, 155, 'horizontal'],
    [155, 35, 'vertical'],
  ] as const) {
    for (const background of ['white', 'transparent']) {
      const image = await sharp(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240">' +
            '<rect width="240" height="240" fill="' +
            background +
            '"/>' +
            '<rect x="37" y="55" width="' +
            width +
            '" height="' +
            height +
            '" rx="14" fill="#aa3034"/></svg>',
        ),
      )
        .png()
        .toBuffer();
      const cover = await composeCover(image, defaultStyle, { headline: 'Product Detail', name: '', points: ['Lens'] });
      assert.equal(cover.shape, expected);
      assert.equal(await simulationAi.review(image, cover.bytes), '');
    }
  }
});

test('changed sources invalidate the proposed detail plan; changing hosts continues the cover version history', async () => {
  const { content, ctx, host } = await fixture();
  const planned = await applyContent(content, 'detail.plan', { scope: 'all' }, ctx);
  host.params.resolution = '4K';
  await assert.rejects(
    applyContent(planned, 'detail.generate', { rows: [{ purpose: '清晰度对比' }] }, ctx),
    /图单依据已变/,
  );
  ctx.hosts = [{ ...host, code: 'replacement' }];
  const next = await applyContent(content, 'initialize', {}, ctx);
  assert.deepEqual(
    next.versions.map((v) => [v.version, v.product]),
    [
      [1, host.code],
      [2, 'replacement'],
    ],
  );
  assert.equal(reviewContent(next, ctx).hero?.version, 2);
});

test('uploaded gallery artwork is decoded locally, labeled, and counted against the same eight-detail limit', async () => {
  const { content, ctx, bytes, images } = await fixture();
  ctx.requiredThemes = ['卖点', {name: '使用场景', count: 2}];
  assert.deepEqual(reviewContent(content, ctx).requiredDetails, ['卖点', '使用场景', '使用场景（2）']);
  const purpose = '清晰度对比';
  assert.ok(reviewContent(content, ctx).missingDetails.includes(purpose));
  const updated = await applyContent(
    content,
    'detail.upload',
    { purpose, data: bytes.toString('base64') },
    ctx,
  );
  const added = updated.details.at(-1)!;
  assert.equal(added.purpose, purpose);
  assert.ok(added.enabled && !reviewContent(updated, ctx).missingDetails.includes(purpose));
  assert.equal((await sharp(images.get(added.image)).metadata()).format, 'jpeg');
  await assert.rejects(
    applyContent(content, 'detail.upload', { purpose, data: Buffer.from('<svg/>').toString('base64') }, ctx),
  );
  await assert.rejects(
    applyContent(content, 'detail.upload', { purpose: ' ', data: bytes.toString('base64') }, ctx),
  );
  const full = {
    ...updated,
    details: Array.from({ length: 8 }, (_, i) => ({ ...added, id: String(i) })),
  };
  await assert.rejects(
    applyContent(full, 'detail.upload', { purpose, data: bytes.toString('base64') }, ctx),
    /最多 9 张/,
  );
});

test('production initialization without configured AI uses the store leaf tree, preserves manual choices and emits actual platform value IDs', async () => {
  const { ctx, host } = await fixture();
  ctx.live = true;
  ctx.plannerReady = false;
  const calls: string[] = [];
  ctx.platform = {
    get: async (path) => {
      calls.push(path);
      return path.endsWith('/get_category')
        ? {
            category_list: [
              { category_id: 81, display_category_name: 'Computer', has_children: true },
              {
                category_id: 1001,
                parent_category_id: 81,
                display_category_name: 'Webcam',
                has_children: false,
              },
            ],
          }
        : {
            list: [
              {
                category_id: 1001,
                attribute_tree: [
                  {
                    attribute_id: 99,
                    original_attribute_name: 'Camera Resolution',
                    mandatory: true,
                    attribute_value_list: [{ value_id: 72002, original_value_name: '1080P' }],
                  },
                  {
                    attribute_id: 109,
                    display_attribute_name: '型号',
                    mandatory: true,
                    attribute_value_list: [],
                  },
                ],
              },
            ],
          };
    },
  };
  const unconfigured = new Proxy(simulationAi, {
    get() {
      throw Error('unexpected model call');
    },
  });
  ctx.ai = unconfigured;
  const draft = await applyContent(emptyContent(), 'initialize', {}, ctx);
  assert.deepEqual(draft.leaves, [{ id: 1001, path: 'Computer > Webcam' }]);
  assert.equal(draft.title, '');
  assert.ok(draft.versions.length);
  assert(draft.details.length);
  const selected = await applyContent(draft, 'category.select', { id: 1001 }, ctx);
  assert.deepEqual(calls, ['product/get_category', 'product/get_attribute_tree']);
  const done = await applyContent(selected, 'attribute.set', { key: 'attr_109', value: 'M2' }, ctx);
  assert.deepEqual(reviewContent(done, ctx).attributes, [
    { attribute_id: 99, attribute_value_list: [{ value_id: 72002 }] },
    { attribute_id: 109, attribute_value_list: [{ value_id: 0, original_value_name: 'M2' }] },
  ]);
  host.params.resolution = '4K';
  assert(reviewContent(done, ctx).issues.some((i) => i.key === 'attr_99'));
});

test('v3 renders a headline panel, a separate name and three feature rows in both product layouts', async () => {
  for (const [w, h] of [
    [60, 150],
    [160, 55],
  ]) {
    const wide = w > h;
    const white = await sharp({ create: { width: w, height: h, channels: 3, background: '#d53930' } })
      .png()
      .toBuffer();
    const draw = (name: string, tags: string[]) =>
      composeCover(white, defaultStyle, { headline: 'USB Input', sub: 'USB Power', name, points: tags });
    const cover = await draw('Home Camera', ['Wide Angle', 'USB', '1080P']);
    const baseline = await draw('', ['Wide Angle', 'USB', '1080P']);
    const countDiff = async (left: number, top: number, width: number, height: number) => {
      const region = { left, top, width, height };
      const a = await sharp(cover.bytes).extract(region).raw().toBuffer(),
        b = await sharp(baseline.bytes).extract(region).raw().toBuffer();
      let count = 0;
      for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 25) count++;
      return count;
    };
    assert((await countDiff(34, wide ? 237 : 274, wide ? 370 : 312, 43)) > 100);
    const yellow = await sharp(cover.bytes)
      .extract({ left: 44, top: wide ? 109 : 166, width: 1, height: 1 })
      .raw()
      .toBuffer();
    assert(yellow[0] > 230 && yellow[1] > 175 && yellow[2] < 140);
    const removed = await draw('Home Camera', []);
    assert(!cover.bytes.equals(removed.bytes));
    assert(cover.bytes.length < 2000000);
  }
});

test('Q20 title choices cover every selected model and apply the configured prefix in automatic and free composition', async () => {
  const {ctx, host, content} = await fixture();
  ctx.hosts = ['1080P', '2K', '4K'].map(optionName => ({...host, optionName, name: 'Q20 网络摄像头 ' + optionName}));
  ctx.titlePrefix = 'fortcamhub';
  const requested = '以 fortcamhub 开头、写 1080P/2K/4K';
  const generated = await applyContent(content, 'title.generate', {request: requested}, ctx);
  assert.equal(generated.choices.length, 3);
  for (const choice of generated.choices) {
    assert.match(choice.text, /^fortcamhub /);
    assert.ok(choice.text.includes('1080P/2K/4K'));
    assert.equal(choice.unmet, undefined);
  }
  const selected = await applyContent(generated, 'title.select', {kind:'卖点优先'}, ctx);
  assert.equal(selected.words.includes('fortcamhub'), false);
  assert.equal(selected.title, generated.choices[1].text);
  const composed = await applyContent(selected, 'title.compose', {words:['FortCamHub Wide Angle', 'a'.repeat(81)]}, ctx);
  assert.equal(composed.title, 'fortcamhub Wide Angle ' + 'a'.repeat(81));
  assert.deepEqual(composed.words, ['Wide Angle','a'.repeat(81)]);
  assert.ok(reviewContent(composed, ctx).issues.some(i => i.key === 'title'));
  assert.equal(reviewContent(composed, ctx).titleLength, Array.from(composed.title).length);
  ctx.titlePrefix = 'New Shop';
  projectTitles(selected, ctx);
  assert.match(selected.title, /^New Shop /);
  assert.ok(!selected.title.includes('fortcamhub'));
  assert.ok(selected.choices.every(v => v.unmet?.some(reason => reason.includes('fortcamhub'))));
  assert.ok(!content.title.startsWith('fortcamhub'));
});

test('retry a noncompliant set once, retain good choices, and label each still unmet operator constraint', async () => {
  const {ctx, host, content} = await fixture();
  ctx.hosts = ['1080P', '2K', '4K'].map(optionName => ({...host, optionName}));
  const feedbacks: (string[] | undefined)[] = [];
  const kinds = ['搜索词优先','卖点优先','场景优先'];
  ctx.ai = {...ctx.ai, titles: async (_hosts, _point, request, _round, rules, feedback) => {
    assert.equal(request, '以 fortcamhub 开头，必须包含 USB-A');
    assert.deepEqual(rules.variants, ['1080P','2K','4K']);
    feedbacks.push(feedback);
    const values = ['fortcamhub Wide Angle USB-A 1080P/2K/4K Webcam',
      feedback ? 'fortcamhub Wide Angle Webcam USB-A 1080P/2K/4K' : 'Wide Angle Webcam Zoom 1080P',
      'Wide Angle Video Conference Webcam 1080P'];
    return values.map((text, i) => ({kind:kinds[i], text}));
  }};
  const next = await applyContent(content, 'title.generate', {request:'以 fortcamhub 开头，必须包含 USB-A'}, ctx);
  assert.equal(feedbacks.length, 2);
  assert.ok(feedbacks[1]?.some(s => s.includes('USB-A')));
  assert.ok(!next.choices[0].unmet && !next.choices[1].unmet);
  assert.deepEqual(next.choices[2].unmet, ['开头须为 fortcamhub','缺少 2K','缺少 4K','缺少 USB-A']);
});

test('required detail themes lead in shop order and unsupported themes skip image generation', async () => {
  const {ctx, content} = await fixture();
  ctx.requiredThemes = ['使用场景', '潜水深度', '卖点', '清晰度对比'];
  const plan = await applyContent(content, 'detail.plan', {scope:'all'}, ctx);
  assert.deepEqual(plan.outline.slice(0,4).map(row => row.purpose),ctx.requiredThemes);
  assert.equal(plan.outline.filter(row => row.purpose === '清晰度对比').length,1);
  assert.ok(plan.outline[0].basis);
  assert.ok(plan.outline[1].missing);
  assert.ok(Object.values(ctx.hosts[0].params).includes(plan.outline[2].basis));
  const generated = await applyContent(plan, 'detail.generate', {rows:plan.outline.slice(0,3)},ctx);
  assert.ok(!generated.details.some(row => row.purpose === '潜水深度'));
  assert.ok(generated.details.some(row => row.purpose === '使用场景'));
  ctx.requiredThemes.reverse();
  await assert.rejects(applyContent(plan,'detail.generate',{rows:plan.outline.slice(0,1)},ctx), /依据已变/);
});

test('detail checklist gives distinct scenes and flags missing dimensions', async () => {
  const {simulationAi, detailPlan, renderDetailFacts} = await import('../src/cockpit-phase-ai');
  const plan = detailPlan('室内监控','Clear View',[{name:'使用场景',count:4},{name:'尺寸',count:1}]);
  assert.equal(new Set(plan.filter(row=>row[1]==='scene').map(row=>row[2])).size,4);
  assert.equal(plan.filter(row=>row[1]==='dimensions').length,1);
  const {host, bytes} = await fixture();
  const product = {...host, category:'室内监控', params:{resolution:'3MP'}};
  const rows = await simulationAi.outline(product,'Clear View',[product],[{name:'尺寸',count:1},{name:'参数对比',count:1}]);
  assert.match(rows[0].missing,/尺寸/);
  assert.match(rows[1].basis,/3MP/);
  const card = await renderDetailFacts(bytes,rows[1],product,[product,{...product,name:'Second model',params:{resolution:'4MP'}}],0);
  assert.equal((await sharp(card).metadata()).width,1000);
});


test('a link can override layout and strategy and resume following its shop', async () => {
  const { ctx, content } = await fixture();
  const overridden = await applyContent(content, 'hero.generate', { method: 'layout', layout: 'grid', strategy: 'scene' }, ctx);
  assert.equal(overridden.heroLayout, 'grid');
  assert.equal(overridden.heroStrategy, 'scene');
  const selected = await applyContent(overridden, 'hero.select', { image: overridden.covers[0].image }, ctx);
  const changedShop = { ...ctx, style: { theme: 'v3', layout: 'banner' as const } };
  assert.equal(reviewContent(selected, changedShop).hero?.image, overridden.covers[0].image);
  const following = await applyContent(selected, 'hero.generate', { method: 'layout', layout: null, strategy: 'auto' }, changedShop);
  assert.equal(following.heroLayout, undefined);
  assert.equal(following.covers[0].strategy, 'auto');
  assert.deepEqual(following.covers[0].style, changedShop.style);
  assert.equal(reviewContent(following, changedShop).hero, undefined);
  await assert.rejects(applyContent(content, 'hero.generate', { method: 'layout', layout: 'other' }, ctx), /不支持/);
});

test('平台属性按已确认的协议和供电证据匹配，保留手改，不把充电口当供电方式',async()=>{
  const {categoryAttributes}=await import('../src/cockpit-phase-categories');
  const {host}=await fixture();
  const camera:Product={...host,name:'太阳能相机 WiFi',paramStatus:'confirmed',params:{网络协议:'Wi-Fi无线传输',电池容量:'8000mAh',电源接口:'Type-C'}};
  const attrs=[{key:'network',id:1,label:'Connectivity',options:['WiFi','4G','WiFi / 4G'],valueIds:{WiFi:9,'4G':10,'WiFi / 4G':11}},
    {key:'power',id:2,label:'Power Source',options:['太阳能 + 电池','DC 12V','Type-C']}];
  const read=(ps:Product[],selected={})=>categoryAttributes(1,ps,selected,attrs);
  assert.deepEqual(read([camera]).map(a=>a.valueId),[9,1]);
  assert.equal(read([camera],{network:'4G'})[0].valueId,10);
  assert.deepEqual(read([{...camera,paramStatus:'pending'}]).map(a=>a.valueId),[0,0]);
  const mobile={...camera,name:'摄像机 4G',params:{网络协议:'LTE4G 网络',电源接口:'DC12V电源接口',电源电压:'12V 2A'}};
  assert.deepEqual(read([mobile]).map(a=>a.valueId),[10,2]);
  assert.deepEqual(read([camera,mobile]).map(a=>a.valueId),[11,0]);
  assert.deepEqual(read([{...camera,params:{网络协议:'WiFi / 4G',电源接口:'Type-C'}}]).map(a=>a.valueId),[0,0]);
});
