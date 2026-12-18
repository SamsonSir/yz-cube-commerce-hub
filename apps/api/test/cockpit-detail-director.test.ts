import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  buildCleanReferenceContext,
  buildDetailDirectorPrompt,
  buildDetailReviewCriteria,
  categoryVisualDna,
  detailScenePool,
  humanizeSpecKey,
  localizedModelTitle,
  localizeSpecValue,
  marketProfile,
} from '../src/cockpit-detail-director';
import { detailPlan, renderDetailFacts, simulationAi, type CommerceAi, type OutlineRow } from '../src/cockpit-phase-ai';
import { applyContent, emptyContent, type ContentContext } from '../src/cockpit-phase-content';
import { LiveCommerceAi } from '../src/cockpit-phase-live-ai';
import { styles } from '../src/cockpit-hero-style';
import type { Product } from '../src/cockpit-commerce-types';

async function sampleWhite(): Promise<Buffer> {
  return sharp(
    Buffer.from(
      '<svg width="400" height="400" xmlns="http://www.w3.org/2000/svg">' +
        '<rect width="400" height="400" fill="#ffffff"/>' +
        '<ellipse cx="200" cy="200" rx="70" ry="95" fill="#d4af37" stroke="#9a7842" stroke-width="6"/>' +
        '<ellipse cx="200" cy="200" rx="52" ry="74" fill="#fffdf8"/>' +
        '</svg>',
    ),
  )
    .jpeg()
    .toBuffer();
}

const watchProduct: Product = {
  code: 'watch-quartz-1',
  name: '石英表',
  family: '石英表',
  category: '石英表',
  optionName: '石英表',
  role: '主商品',
  tags: [],
  cost: 12,
  price: 120,
  weight: 0.12,
  dimensions: '',
  points: [],
  removed: [],
  edited: [],
  paramStatus: 'confirmed',
  params: {
    displayType: 'Analog',
    caseShape: 'Oval',
    caseColor: 'Gold-tone',
    bandColor: 'Gold-tone',
    dialColor: 'White',
    hourMarkers: 'Roman numerals and stick markers',
    embellishments: 'Clear stones on the bezel and bracelet',
  },
  packing: [],
  assets: [{ group: '白底图', source: 'demo', hash: 'w1', path: 'watch/white.jpg' }],
};

test('marketProfile resolves all major Shopee sites with target language and localized headings', () => {
  const ph = marketProfile('PH');
  assert.equal(ph.platform, 'Shopee Philippines');
  assert.equal(ph.language, 'English');
  assert.equal(ph.allowHan, false);
  assert.equal(ph.headings.comparison, 'Specifications');

  const th = marketProfile('th');
  assert.equal(th.platform, 'Shopee Thailand');
  assert.equal(th.language, 'Thai');
  assert.equal(th.languageNative, 'ไทย');
  assert.equal(th.allowHan, false);
  assert.equal(th.headings.comparison, 'ข้อมูลจำเพาะ');

  const vn = marketProfile('VN');
  assert.equal(vn.languageNative, 'Tiếng Việt');
  assert.equal(vn.headings.comparison, 'Thông số kỹ thuật');

  const tw = marketProfile('TW');
  assert.equal(tw.languageNative, '繁體中文');
  assert.equal(tw.allowHan, true);
  assert.equal(tw.headings.comparison, '商品規格');

  const my = marketProfile('MY');
  assert.equal(my.languageNative, 'Bahasa Melayu');
  assert.equal(my.headings.comparison, 'Spesifikasi');

  const myEn = marketProfile('MY', 'English');
  assert.equal(myEn.language, 'English');
  assert.equal(myEn.platform, 'Shopee Malaysia');

  const br = marketProfile('BR');
  assert.equal(br.languageNative, 'Português');
  assert.equal(br.headings.comparison, 'Especificações');

  const mx = marketProfile('MX');
  assert.equal(mx.languageNative, 'Español');
  assert.equal(mx.headings.dimensions, 'Dimensiones');
});

test('categoryVisualDna and detailPlan avoid Desk Setup and blue/yellow CCTV defaults for watches and non-camera categories', () => {
  const watchDna = categoryVisualDna('石英表', '女士金色椭圆石英表');
  assert.equal(watchDna.archetype, 'jewelry_watch');
  assert.equal(watchDna.bg, '#FAF6F0');
  assert.ok(!watchDna.scenes.some((s) => /desk|office/i.test(s)));

  const smartWatchDna = categoryVisualDna('智能手表', 'LC80 智能手表');
  assert.equal(smartWatchDna.archetype, 'smart_wearable');

  const projectorDna = categoryVisualDna('投影仪', 'HY300 Pro');
  assert.equal(projectorDna.archetype, 'smart_living');

  const cardDna = categoryVisualDna('内存卡', '64GB TF卡');
  assert.equal(cardDna.archetype, 'accessory');

  const watchPlan = detailPlan('石英表', '', [
    { name: '核心卖点', count: 2 },
    { name: '使用场景', count: 2 },
    { name: '参数对比', count: 1 },
  ], 'VN', '石英表');
  const scenes = watchPlan.filter((r) => r[1] === 'scene').map((r) => r[2]);
  assert.equal(scenes.length, 2);
  assert.ok(scenes.every((s) => !/desk|office/i.test(s)));
  const comp = watchPlan.find((r) => r[1] === 'comparison');
  assert.equal(comp?.[2], 'Thông số kỹ thuật');

  // Even unknown categories never fall back to Desk Setup and always provide >=8 unique scenes
  const unknownPool = detailScenePool('未知新品类');
  assert.ok(unknownPool.length >= 8);
  assert.ok(!unknownPool.some((s) => /desk setup|home office/i.test(s)));
});

test('buildDetailDirectorPrompt & LiveCommerceAi.detail enforce locked design system, multi-site language, anti-logo rule, and clean context', async () => {
  const row: OutlineRow = {
    purpose: '使用场景',
    key: 'scene',
    scene: '手腕佩戴特写，暖色午后自然光',
    scenePromptEn: 'Close-up editorial lifestyle shot of the gold oval watch worn naturally on a woman wrist near a ceramic cup in warm sunlight',
    text: 'Effortless Everyday Elegance',
    subtext: 'Timeless gold-tone charm',
    basis: 'Gold-tone',
    missing: '',
    visualIdentity: 'Oval gold-tone quartz watch with white dial, Roman numerals, and clear stones along the bezel and bracelet',
  };

  const promptPh = buildDetailDirectorPrompt(row, { region: 'PH', category: '石英表', productName: '石英表' });
  assert.match(promptPh, /Shopee Philippines/);
  assert.match(promptPh, /#FAF6F0/);
  assert.match(promptPh, /NEVER extract, enlarge, repeat/);
  assert.match(promptPh, /NEVER print "Illustrative"/);
  assert.match(promptPh, /NEVER paste an upright floating product cutout/);
  assert.match(promptPh, /ZERO Chinese \/ CJK characters/);
  assert.match(promptPh, /"Effortless Everyday Elegance"/);
  assert.match(promptPh, /"Timeless gold-tone charm"/);
  assert.doesNotMatch(promptPh, /[\u4e00-\u9fff]/);

  const promptTh = buildDetailDirectorPrompt(
    { ...row, text: 'หรูหราทุกวันอย่างมีสไตล์', subtext: '' },
    { region: 'TH', category: '石英表', productName: '石英表' },
  );
  assert.match(promptTh, /Shopee Thailand/);
  assert.match(promptTh, /Thai script/);
  assert.match(promptTh, /"หรูหราทุกวันอย่างมีสไตล์"/);

  const refCtx = buildCleanReferenceContext(row, { region: 'PH' });
  assert.doesNotMatch(refCtx, /HeroStyle|palette|purpose|[\u4e00-\u9fff]/);
  assert.match(refCtx, /Shopee Philippines/);

  const reviewRules = buildDetailReviewCriteria({ region: 'VN', row: { ...row, text: 'Thanh lịch mỗi ngày' } });
  assert.match(reviewRules, /Vietnamese/);
  assert.match(reviewRules, /floating poster header or corner brand logo/);
  assert.match(reviewRules, /Illustrative/);

  // Verify LiveCommerceAi.detail sends pure-string context (not HeroStyle JSON) and multi-site outline/review
  const white = await sampleWhite();
  let capturedPrompt = '';
  let capturedContext = '';
  let capturedReviewCriteria = '';
  let capturedSystem = '';
  const liveAi = new LiveCommerceAi(
    {
      require: (role) => ({ baseUrl: 'https://example.test/v1', apiKey: 'k', model: role }),
      status: () => ({ mode: 'live', source: 'cockpit', configured: true, planner: true, image: true, cutout: true }),
    },
    {
      plan: async () => {
        throw new Error('not used');
      },
      complete: async (_cfg, _path, body) => {
        const parsed = JSON.parse(String(body));
        capturedSystem = parsed.messages[0].content;
        const userInput = JSON.parse(parsed.messages[1].content[0].text);
        return {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  designSystem: {
                    bg: '#FAF6F0',
                    bgGradient: '#F1E8DB',
                    accent: '#9A7842',
                    text: '#2A221B',
                    subtext: '#6E6154',
                    headlineFont: 'Editorial Serif',
                    photographyStyle: 'Warm diffused studio daylight',
                    mood: 'Quiet luxury',
                  },
                  visualIdentity: 'Oval gold-tone quartz watch with white Roman dial',
                  rows: userInput.purposes.map((p: { purpose: string }) => ({
                    purpose: p.purpose,
                    scene: '暖色米白台面实拍',
                    scenePromptEn: 'Editorial macro shot on travertine stone in warm daylight',
                    text: 'Thiết kế tinh tế',
                    subtext: 'Vẻ đẹp thanh lịch hằng ngày',
                    basis: 'Gold-tone',
                    missing: '',
                  })),
                }),
              },
            },
          ],
        };
      },
      generate: async (_cfg, slot, _white, _refs, context) => {
        capturedPrompt = slot.prompt;
        capturedContext = context;
        const out = Buffer.from(white);
        return { bytes: out, mime: 'image/jpeg', output: { width: 800, height: 800, bytes: out.length, mime: 'image/jpeg' } };
      },
      review: async (_cfg, _white, _gen, _mime, criteria) => {
        capturedReviewCriteria = criteria;
        return { verdict: 'pass' as const, issues: [], checkedAt: new Date().toISOString() };
      },
    },
  );

  const outlined = await liveAi.outline(
    watchProduct,
    '',
    [watchProduct],
    [{ name: '核心卖点', count: 1 }, { name: '参数对比', count: 1 }],
    white,
    'VN',
  );
  assert.match(capturedSystem, /Shopee Vietnam/);
  assert.match(capturedSystem, /Tiếng Việt/);
  assert.equal(outlined[0].designSystem?.bg, '#FAF6F0');
  assert.equal(outlined[0].scenePromptEn, 'Editorial macro shot on travertine stone in warm daylight');
  assert.equal(outlined[1].text, 'Thông số kỹ thuật');
  assert.equal(outlined[1].designSystem?.bg, '#FAF6F0');

  await liveAi.detail(white, styles[0], outlined[0], 0, {
    region: 'VN',
    category: watchProduct.category,
    productName: watchProduct.name,
  });
  assert.match(capturedPrompt, /Shopee Vietnam/);
  assert.match(capturedPrompt, /#FAF6F0/);
  assert.doesNotMatch(capturedContext, /^\{/);
  assert.doesNotMatch(capturedContext, /HeroStyle|accentInk|[\u4e00-\u9fff]/);

  assert.equal(await liveAi.review(white, white, { region: 'VN', row: outlined[0] }), '');
  assert.match(capturedReviewCriteria, /Vietnamese/);
});

test('renderDetailFacts renders clean localized single-model & multi-model spec sheets without camelCase or Chinese leakage', async () => {
  assert.equal(humanizeSpecKey('displayType', 'PH'), 'Display');
  assert.equal(humanizeSpecKey('caseShape', 'PH'), 'Case Shape');
  assert.equal(humanizeSpecKey('hourMarkers', 'VN'), 'Vạch giờ');
  assert.equal(humanizeSpecKey('caseShape', 'TW'), '錶殼形狀');
  assert.equal(humanizeSpecKey('customWaterSeal', 'PH'), 'Custom Water Seal');
  assert.equal(localizeSpecValue('太阳能 + 电池', 'PH'), 'Solar + Battery');
  assert.equal(localizedModelTitle('石英表', '石英表', 'PH', 0, 1), 'Quartz Watch & Fashion Accessory');
  assert.equal(localizedModelTitle('SC28三镜头WiFi', '户外监控', 'PH', 0, 2), 'SC28 WiFi');
  assert.equal(localizedModelTitle('石英表', '石英表', 'TW', 0, 1), '石英表');

  const white = await sampleWhite();
  const singleCard = await renderDetailFacts(
    white,
    {
      purpose: '参数对比',
      key: 'comparison',
      scene: '按型号并排展示已确认参数',
      text: 'Specifications',
      basis: 'displayType Analog',
      missing: '',
    },
    watchProduct,
    [watchProduct],
    0,
    'PH',
  );
  const singleMeta = await sharp(singleCard).metadata();
  assert.equal(singleMeta.width, 1000);
  assert.ok((singleMeta.height ?? 0) >= 1000);

  const multiCard = await renderDetailFacts(
    white,
    {
      purpose: '参数对比',
      key: 'comparison',
      scene: '按型号并排展示已确认参数',
      text: 'Thông số kỹ thuật',
      basis: 'resolution 4MP',
      missing: '',
    },
    watchProduct,
    [
      { ...watchProduct, code: 'm1', name: 'SC28三镜头WiFi', optionName: 'SC28 WiFi', params: { resolution: '4MP', network: '无线' } },
      { ...watchProduct, code: 'm2', name: 'SC28三镜头4G', optionName: 'SC28 4G', params: { resolution: '4MP', network: '4G' } },
    ],
    0,
    'VN',
  );
  const multiMeta = await sharp(multiCard).metadata();
  assert.equal(multiMeta.width, 1000);
  assert.ok((multiMeta.height ?? 0) >= 700);
});

test('confirmPlan runs detail generation concurrently while preserving exact slot order and forwarding region', async () => {
  const white = await sampleWhite();
  let active = 0;
  let peakActive = 0;
  const seenRegions: (string | undefined)[] = [];
  const saved = new Map<string, Buffer>();

  const ai: CommerceAi = {
    ...simulationAi,
    async outline(product, point, hosts, requiredThemes, img, region) {
      seenRegions.push(region);
      return simulationAi.outline(product, point, hosts, requiredThemes, img, region);
    },
    async detail(img, style, row, variant, options) {
      seenRegions.push(options?.region);
      active++;
      peakActive = Math.max(peakActive, active);
      await new Promise((r) => setTimeout(r, 45));
      active--;
      return simulationAi.detail(img, style, row, variant, options);
    },
    async review(_w, _g, options) {
      seenRegions.push(options?.region);
      return '';
    },
  };

  const ctx: ContentContext = {
    region: 'VN',
    hosts: [watchProduct],
    requiredThemes: [
      { name: '核心卖点', count: 2 },
      { name: '使用场景', count: 2 },
      { name: '参数对比', count: 1 },
    ],
    style: { theme: 'v1', layout: 'list' },
    learned: {},
    image: async (id) => saved.get(id) ?? white,
    raw: async () => white,
    saveImage: async (bytes) => {
      const id = `img-${saved.size + 1}`;
      saved.set(id, bytes);
      return id;
    },
    ai,
  };

  const planned = await applyContent(emptyContent(), 'detail.plan', { scope: 'all' }, ctx);
  const readyRows = planned.outline.filter((r) => !r.missing).slice(0, 5);
  assert.equal(readyRows.length, 5);

  const generated = await applyContent(planned, 'detail.generate', { rows: readyRows }, ctx);
  assert.deepEqual(
    generated.details.map((d) => d.purpose),
    readyRows.map((r) => r.purpose),
  );
  assert.ok(peakActive >= 2, `expected concurrent detail generation, got peakActive=${peakActive}`);
  assert.ok(peakActive <= 3, `expected concurrency capped at 3, got peakActive=${peakActive}`);
  assert.ok(seenRegions.every((r) => r === 'VN'), `expected all AI calls to receive region VN, got ${seenRegions.join(',')}`);
});
