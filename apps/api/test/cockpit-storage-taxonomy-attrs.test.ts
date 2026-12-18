import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  categoryAttributes,
  platformAttributes,
  preferredCategoryCandidates,
  type Leaf,
} from '../src/cockpit-phase-categories';
import {
  applyContent,
  emptyContent,
  reviewContent,
  type ContentContext,
} from '../src/cockpit-phase-content';
import { simulationAi } from '../src/cockpit-phase-ai';
import { readPrices } from '../src/cockpit-phase-sheet';
import type { Product } from '../src/cockpit-commerce-types';

const PH_REAL_LEAVES: Leaf[] = [
  { id: 101224, path: 'Home & Living > Kitchenware > Kitchen Racks' },
  { id: 101200, path: 'Home & Living > Home Care Supplies > Clotheslines & Drying Racks' },
  { id: 101169, path: 'Home & Living > Furniture > Desks & Tables' },
  { id: 101170, path: 'Home & Living > Furniture > Wardrobes' },
  { id: 101168, path: 'Home & Living > Furniture > Bed Frames & Headboards' },
  { id: 101173, path: 'Home & Living > Furniture > Cupboards & Cabinets' },
  { id: 101174, path: 'Home & Living > Furniture > Shelves & Racks' },
  { id: 101255, path: 'Home & Living > Home Organizers > Shoe Storage Boxes' },
  { id: 100573, path: 'Watches > Women Watches' },
  { id: 101251, path: 'Home & Living > Safety & Security > Door Hardware & Locks' },
  { id: 100168, path: 'Home Appliances > Projectors & Accessories > Projectors & Projector Screens' },
  { id: 100270, path: 'Mobile & Gadgets > Wearable Devices > Smartwatches & Fitness Trackers' },
  { id: 100273, path: 'Mobile & Gadgets > Wearable Devices > Others' },
  { id: 100459, path: 'Home Appliances > Small Household Appliances > Air Treatment > Dehumidifiers' },
  { id: 101129, path: 'Home & Living > Home Fragrance & Aromatherapy > Diffusers, Humidifiers & Oil Burners' },
  { id: 101094, path: 'Cameras & Drones > Cameras > Action Cameras' },
  { id: 101991, path: 'Computers & Accessories > Peripherals & Accessories > Laptop Stands & Foldable Laptop Desks' },
];

function makeProduct(overrides: Partial<Product>): Product {
  return {
    code: 'P1',
    name: 'Test',
    category: '',
    role: '主商品',
    family: '',
    cost: 10,
    price: 100,
    weight: 1,
    dimensions: '',
    tags: [],
    points: [],
    params: {},
    packing: [],
    assets: [],
    removed: [],
    edited: [],
    paramStatus: 'confirmed',
    ...overrides,
  };
}

test('preferredCategoryCandidates maps all 8 real HomeSortMart storage categories and cross-category 3C leaves', () => {
  const cases: [string, string, number][] = [
    ['水桶架', '水桶架2432-黑色', 101224],
    ['沥水架', '带门65长-黑色', 101224],
    ['不锈钢沥水架', '单层201沥水架65CM', 101224],
    ['碗碟柜', '2层5728-白色', 101224],
    ['灶台架', '80*40*80-3层', 101224],
    ['不锈钢灶台架带架子', '五层80*50*158', 101224],
    ['展翼晾衣架', '1.4米双层-灰色', 101200],
    ['晾衣杆', '单层100*50*150CM', 101200],
    ['不锈钢伸缩晾衣架', '1.0米三杆', 101200],
    ['X型晾衣架', 'X型镀锌管1.6米单杆', 101200],
    ['T型晾衣杆', '不锈钢折叠双杆方管梯子晾衣架150CM', 101200],
    ['折叠桌', '可折叠写字桌80cm', 101169],
    ['转角桌', '左转角桌120CM', 101169],
    ['学习方桌', '方桌80*50*74CM', 101169],
    ['金属衣柜', '双层悬挂透明门50', 101170],
    ['简易铁架床', '拆装款黑色100CM', 101168],
    ['仿大理石玻璃台面柜', '100*40*80三层黑色', 101173],
    ['螺丝钢板货架', '50*30*60-3层白色', 101174],
    ['换鞋凳', '防尘换鞋凳50cm黑色', 101255],
    // Cross-category 3C
    ['石英表', '石英表', 100573],
    ['智能门锁T21', '智能门锁T21', 101251],
    ['HY320mini投影仪', 'HY320mini', 100168],
    ['智能手表', 'LC88', 100270],
    ['智能眼镜', 'AG19', 100273],
    ['除湿器', '1.5L除湿机', 100459],
    ['加湿器', '1L加湿器', 101129],
    ['运动相机', 'Q7', 101094],
    ['手机支架', '磁吸支架', 101991],
  ];
  for (const [family, name, expectedId] of cases) {
    const p = makeProduct({ family, name, category: family });
    const hits = preferredCategoryCandidates(p, PH_REAL_LEAVES);
    assert.ok(hits.length >= 1, `expected leaf match for ${family}`);
    assert.equal(hits[0].id, expectedId, `${family} should map to ${expectedId}, got ${hits[0].id} (${hits[0].path})`);
    assert.ok(hits[0].confidence >= 90);
  }
});

const realStorageExcel =
  '/Users/joker/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/qq179369161_39db/msg/file/2026-12/PH产品表(收纳)(1).xlsx';

test('every main product family in the real PH storage Excel resolves to an exact PH leaf category', { skip: !existsSync(realStorageExcel) }, () => {
  const rows = readPrices(realStorageExcel, readFileSync(realStorageExcel)).filter((r) => !r.accessory);
  assert.ok(rows.length >= 200);
  for (const row of rows) {
    const p = makeProduct({
      code: row.ids[0] || row.reference,
      merchantCode: row.ids[0],
      family: row.baseFamily || row.family,
      name: row.name,
      category: row.baseFamily || row.family,
      optionName: row.variant,
      businessLine: '收纳家居',
    });
    const hits = preferredCategoryCandidates(p, PH_REAL_LEAVES);
    assert.ok(hits.length >= 1 && hits[0].confidence >= 90, `unmatched storage row: ${row.family} / ${row.variant}`);
  }
});

test('high-frequency optional attributes auto-fill accurately for Storage desks/racks and Cross-category 3C (Watch, Lock, Projector)', () => {
  // 1) Storage Desk (101169)
  const deskTree = platformAttributes(
    {
      list: [
        {
          category_id: 101169,
          attribute_tree: [
            { attribute_id: 100730, name: 'Assembly', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 1, name: 'Fully Assembled' }, { value_id: 2, name: 'Assembly Required' }] },
            { attribute_id: 100134, name: 'Material', mandatory: false, attribute_info: { max_value_count: 3 }, attribute_value_list: [{ value_id: 10, name: 'Wood' }, { value_id: 11, name: 'Metal' }, { value_id: 12, name: 'Plastic' }] },
            { attribute_id: 100785, name: 'Foldable Furniture', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 20, name: 'No' }, { value_id: 21, name: 'Yes' }] },
            { attribute_id: 100755, name: 'Desk Design', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 30, name: 'Computer Desk' }, { value_id: 31, name: 'Writing Desk' }, { value_id: 32, name: 'Study Desk' }] },
            { attribute_id: 100757, name: 'Desk Shape', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 40, name: 'Corner' }, { value_id: 41, name: 'L Shape' }, { value_id: 42, name: 'Standard' }] },
            { attribute_id: 100169, name: 'Style', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 50, name: 'Modern' }, { value_id: 51, name: 'Classic' }] },
            { attribute_id: 100037, name: 'Region of Origin', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 60, name: 'Mainland China' }] },
            { attribute_id: 100729, name: 'Antique Collection', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 70, name: 'No' }, { value_id: 71, name: 'Yes' }] },
          ],
        },
      ],
    },
    101169,
  );
  const foldDesk = makeProduct({
    code: 'Y4ST0170423BW',
    merchantCode: 'Y4ST0170423BW',
    family: '折叠桌',
    name: '折叠桌 胡桃木金属架',
    optionName: '可折叠写字桌80cm',
    category: '折叠桌',
    businessLine: '收纳家居',
  });
  const deskAttrs = Object.fromEntries(categoryAttributes(101169, [foldDesk], {}, deskTree).map((a) => [a.label, a.value]));
  assert.equal(deskAttrs['Assembly'], 'Fully Assembled');
  assert.equal(deskAttrs['Foldable Furniture'], 'Yes');
  assert.equal(deskAttrs['Desk Design'], 'Writing Desk');
  assert.equal(deskAttrs['Desk Shape'], 'Standard');
  assert.equal(deskAttrs['Material'], 'Wood, Metal');
  assert.equal(deskAttrs['Style'], 'Modern');
  assert.equal(deskAttrs['Region of Origin'], 'Mainland China');
  assert.equal(deskAttrs['Antique Collection'], 'No');

  // 2) Quartz Watch (100573)
  const watchTree = platformAttributes(
    {
      list: [
        {
          category_id: 100573,
          attribute_tree: [
            { attribute_id: 100233, name: 'Watch Face', mandatory: true, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 1838, name: 'Analog' }, { value_id: 1904, name: 'Digital' }] },
            { attribute_id: 100244, name: 'Watch Movement', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 1935, name: 'Quartz' }, { value_id: 1936, name: 'Others' }] },
            { attribute_id: 100245, name: 'Watch Style', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 1919, name: 'Fashion' }, { value_id: 1920, name: 'Sports' }] },
            { attribute_id: 100235, name: 'Case Shape', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 2001, name: 'Oval' }, { value_id: 2002, name: 'Round' }] },
            { attribute_id: 100037, name: 'Region of Origin', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 60, name: 'Mainland China' }] },
          ],
        },
      ],
    },
    100573,
  );
  const watch = makeProduct({
    code: 'pending-watch',
    name: '石英表',
    category: '石英表',
    params: { displayType: 'Analog', caseShape: 'Oval' },
  });
  const watchAttrs = Object.fromEntries(categoryAttributes(100573, [watch], {}, watchTree).map((a) => [a.label, a.value]));
  assert.equal(watchAttrs['Watch Movement'], 'Quartz');
  assert.equal(watchAttrs['Watch Style'], 'Fashion');
  assert.equal(watchAttrs['Case Shape'], 'Oval');
  assert.equal(watchAttrs['Region of Origin'], 'Mainland China');

  // 3) Smart Door Lock (101251)
  const lockTree = platformAttributes(
    {
      list: [
        {
          category_id: 101251,
          attribute_tree: [
            { attribute_id: 100824, name: 'Smart Equipment', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 1, name: 'No' }, { value_id: 2, name: 'Yes' }] },
            { attribute_id: 100759, name: 'Door Hardware & Lock Type', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 9, name: 'Electronic Lock' }, { value_id: 10, name: 'Padlock' }] },
            { attribute_id: 100730, name: 'Assembly', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 1, name: 'Fully Assembled' }, { value_id: 2, name: 'Assembly Required' }] },
          ],
        },
      ],
    },
    101251,
  );
  const lock = makeProduct({ code: 'pending-t21', name: '智能门锁T21', category: '智能门锁' });
  const lockAttrs = Object.fromEntries(categoryAttributes(101251, [lock], {}, lockTree).map((a) => [a.label, a.value]));
  assert.equal(lockAttrs['Smart Equipment'], 'Yes');
  assert.equal(lockAttrs['Door Hardware & Lock Type'], 'Electronic Lock');
  assert.equal(lockAttrs['Assembly'], 'Fully Assembled');
});

test('attribute.set allows editing and resetting optional attributes to auto values', async () => {
  const watchTree = platformAttributes(
    {
      list: [
        {
          category_id: 100573,
          attribute_tree: [
            { attribute_id: 100233, name: 'Watch Face', mandatory: true, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 1838, name: 'Analog' }] },
            { attribute_id: 100245, name: 'Watch Style', mandatory: false, attribute_info: { max_value_count: 1 }, attribute_value_list: [{ value_id: 1919, name: 'Fashion' }, { value_id: 1920, name: 'Business' }] },
          ],
        },
      ],
    },
    100573,
  );
  const watch = makeProduct({ code: 'pending-watch', name: '石英表', category: '石英表', params: { displayType: 'Analog' } });
  const ctx: ContentContext = {
    hosts: [watch],
    style: { theme: 'v3', layout: 'list' },
    learned: {},
    live: true,
    image: async () => Buffer.alloc(0),
    raw: async () => Buffer.alloc(0),
    saveImage: async () => 'x',
    ai: simulationAi,
  };
  let content = emptyContent();
  content.leaves = [{ id: 100573, path: 'Watches > Women Watches' }];
  content.categoryId = 100573;
  content.attributeTrees = { 100573: watchTree };
  content.title = 'FortCamHub Women Fashion Diamond Quartz Watch Gold-Tone Oval Dial';

  // Auto value starts as Fashion
  assert.equal(reviewContent(content, ctx).optionalAttributes.find((a) => a.key === 'attr_100245')?.value, 'Fashion');

  // Override optional attribute to Business
  content = await applyContent(content, 'attribute.set', { key: 'attr_100245', value: 'Business' }, ctx);
  assert.equal(reviewContent(content, ctx).optionalAttributes.find((a) => a.key === 'attr_100245')?.value, 'Business');

  // Reset optional attribute with empty string -> returns to auto value Fashion
  content = await applyContent(content, 'attribute.set', { key: 'attr_100245', value: '' }, ctx);
  assert.equal(reviewContent(content, ctx).optionalAttributes.find((a) => a.key === 'attr_100245')?.value, 'Fashion');
});
