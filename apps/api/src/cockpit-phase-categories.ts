import { fail } from './cockpit-catalog';
import type { Product } from './cockpit-commerce-types';

const paths = [
  'Cameras & Drones > Security Cameras & Systems > IP Cameras',
  'Cameras & Drones > Security Cameras & Systems > CCTV Systems',
  'Computers & Accessories > Peripherals & Accessories > Webcams',
  'Automobiles > Car Electronics > Dash Cams',
  'Mobile & Gadgets > Wearable Devices > Smart Glasses',
  'Cameras & Drones > Action Cameras',
  'Mobile & Gadgets > Accessories > Phone Cameras',
  'Home & Living > Home Organizers > Storage Racks',
  'Home & Living > Furniture > Desks',
  'Home & Living > Kitchenware > Kitchen Racks',
  'Home & Living > Home Care Supplies > Clotheslines & Drying Racks',
  'Home & Living > Furniture > Desks & Tables',
  'Home & Living > Furniture > Wardrobes',
  'Home & Living > Furniture > Bed Frames & Headboards',
  'Home & Living > Furniture > Cupboards & Cabinets',
  'Home & Living > Furniture > Shelves & Racks',
  'Home & Living > Home Organizers > Shoe Storage Boxes',
  'Watches > Women Watches',
  'Home & Living > Safety & Security > Door Hardware & Locks',
  'Home Appliances > Projectors & Accessories > Projectors & Projector Screens',
  'Mobile & Gadgets > Wearable Devices > Smartwatches & Fitness Trackers',
  'Home Appliances > Small Household Appliances > Air Treatment > Dehumidifiers',
  'Home & Living > Home Fragrance & Aromatherapy > Diffusers, Humidifiers & Oil Burners',
  'Computers & Accessories > Peripherals & Accessories > Laptop Stands & Foldable Laptop Desks',
];
export const simulatedCategories = () => [
  { category_id: 1001, has_children: false, display_category_name: 'Cameras' },
  ...paths.map((name, i) => ({
    category_id: 1101 + i,
    has_children: false,
    display_category_name: name,
  })),
];
export type RequiredAttribute = {
  id: number;
  key: string;
  label: string;
  options: string[];
  valueIds?: Record<string, number>;
  aliases?: string[];
  mandatory?: boolean;
  maxValues?: number;
};
const power = {
  id: 21,
  key: 'power',
  label: '供电方式',
  options: ['E27 灯座', '插电', 'Type-C 供电', '太阳能 + 电池', 'DC 12V'],
};
const network = { id: 22, key: 'network', label: '联网方式', options: ['WiFi', '4G', 'WiFi / 4G'] };
const byLeaf: Record<number, RequiredAttribute[]> = {
  1101: [power, network],
  1102: [power, network],
  1103: [
    { id: 23, key: 'resolution', label: '分辨率', options: ['1080P', '2K', '4K', '1080P / 2K / 4K'] },
    { id: 24, key: 'iface', label: '接口', options: ['USB-A', 'Type-C'] },
  ],
  1104: [{ id: 25, key: 'screen', label: '屏幕尺寸', options: ['无屏', '3 英寸', '4.3 英寸'] }],
};
export function simulatedAttributeTree(id: number) {
  if (id === 1001) return [{ attribute_id: 1, name: 'Material', mandatory: true, attribute_value_list: [] }];
  return (byLeaf[id] || []).map((a) => ({
    attribute_id: a.id,
    name: a.label,
    mandatory: true,
    attribute_value_list: a.options.map((name, i) => ({ value_id: i + 1, original_value_name: name })),
  }));
}
export type Leaf = { id: number; path: string };
export type Candidate = Leaf & { confidence: number };
export type Category = {
  id: number | null;
  path: string;
  by: 'exact' | 'ai' | 'learned' | 'you' | 'unsure';
  candidates: Candidate[];
  confidence: number | null;
};
type Data = Record<string, any>;
export function platformLeaves(nodes: Data[]): Leaf[] {
  const paths = new Map(nodes.map((row) => [Number(row.category_id), row]));
  return nodes
    .filter((row) => row.has_children === false)
    .map((row) => {
      const seen = new Set<number>(),
        parts: string[] = [];
      let current: Data | undefined = row;
      while (current) {
        const id = Number(current.category_id);
        if (seen.has(id)) return fail('平台类目树含循环，请重读');
        seen.add(id);
        const name = current.display_category_name || current.original_category_name;
        if (!name) return fail('平台类目缺少名称');
        parts.unshift(name);
        current = paths.get(Number(current.parent_category_id));
      }
      return { id: Number(row.category_id), path: parts.join(' > ') };
    });
}
const helpfulOptionalAttrs = new Set([
  // General & 3C security
  'condition',
  'warranty type',
  'warranty duration',
  'custom product',
  'bundle set',
  'memory card type',
  'build-in battery',
  'built-in battery',
  'corded/ cordless',
  'corded/cordless',
  'item type',
  'security camera features',
  'video capture resolution',
  'region of origin',
  'quantity per pack',
  // Storage & furniture (HomeSortMart 8 real PH categories)
  'material',
  'assembly',
  'style',
  'feature',
  'foldable furniture',
  'desk design',
  'desk shape',
  'table type',
  'table features',
  'desk features',
  'wardrobe door type',
  'number of layers',
  'antique collection',
  'use',
  // Cross-category 3C (watches, door locks, projectors, smartwatches, dehumidifiers/humidifiers)
  'watch movement',
  'watch style',
  'case shape',
  'case material',
  'strap material',
  'waterproof',
  'smart equipment',
  'door hardware & lock type',
  'resolution',
  'projector type',
  'projector features',
  'input connectivity',
  'supported operating system',
  'air purifier features',
]);

type TaxonomyRule = {
  pattern: RegExp;
  exclude?: RegExp;
  ids: number[];
  pathSuffixes: string[];
  secondaryIds?: number[];
  secondarySuffixes?: string[];
};

const deterministicTaxonomyRules: TaxonomyRule[] = [
  // Storage & Furniture — all 8 real HomeSortMart Shopee PH leaf categories
  {
    pattern: /水桶架|饮水机架|沥水架|碗碟[架柜]|灶台架|燃气灶.*架|厨房置物架|water\s*gallon\s*rack|water\s*jug\s*rack|dish\s*(?:rack|cabinet)|gas\s*stove.*rack/i,
    ids: [101224],
    pathSuffixes: ['Kitchenware > Kitchen Racks', 'Home Organizers > Storage Racks'],
    secondaryIds: [101174],
    secondarySuffixes: ['Furniture > Shelves & Racks'],
  },
  {
    pattern: /晾衣[架杆]|展翼.*架|伸缩.*晾|sampayan|drying\s*rack|clothesline/i,
    ids: [101200],
    pathSuffixes: ['Home Care Supplies > Clotheslines & Drying Racks'],
    secondaryIds: [101174],
    secondarySuffixes: ['Furniture > Shelves & Racks'],
  },
  {
    pattern: /折叠桌|转角桌|学习方桌|学习桌|书桌|电脑桌|写字桌|电竞桌|study\s*desk|computer\s*desk|writing\s*table|foldable\s*table|gaming\s*table/i,
    ids: [101169],
    pathSuffixes: ['Furniture > Desks & Tables', 'Furniture > Desks'],
  },
  {
    pattern: /金属衣柜|简易衣柜|衣柜|wardrobe/i,
    ids: [101170],
    pathSuffixes: ['Furniture > Wardrobes'],
    secondaryIds: [101173],
    secondarySuffixes: ['Furniture > Cupboards & Cabinets'],
  },
  {
    pattern: /简易铁架床|铁架床|床架|铁床|bed\s*frame/i,
    ids: [101168],
    pathSuffixes: ['Furniture > Bed Frames & Headboards'],
  },
  {
    pattern: /仿大理石.*柜|台面柜|餐边柜|厨房柜|储物柜|kitchen\s*(?:storage\s*)?cabinet|cupboard|sideboard/i,
    ids: [101173],
    pathSuffixes: ['Furniture > Cupboards & Cabinets'],
    secondaryIds: [101224],
    secondarySuffixes: ['Kitchenware > Kitchen Racks'],
  },
  {
    pattern: /换鞋凳|鞋柜|鞋架|shoe\s*(?:rack|bench|cabinet|storage)/i,
    ids: [101255, 101174],
    pathSuffixes: ['Home Organizers > Shoe Storage Boxes', 'Furniture > Shelves & Racks'],
    secondaryIds: [101174, 101255],
    secondarySuffixes: ['Furniture > Shelves & Racks', 'Home Organizers > Shoe Storage Boxes'],
  },
  {
    pattern: /钢板货架|螺丝.*货架|货架|置物架|储物架|收纳架|层架|metal\s*(?:storage\s*)?rack|storage\s*rack|shelving/i,
    exclude: /水桶架|灶台架|碗碟|沥水|晾衣/i,
    ids: [101174],
    pathSuffixes: ['Furniture > Shelves & Racks', 'Home Organizers > Storage Racks'],
    secondaryIds: [101224],
    secondarySuffixes: ['Kitchenware > Kitchen Racks'],
  },
  // Cross-category 3C — exact Shopee PH leaves verified against Home Monitor_PH & FortCamHub
  {
    pattern: /石英表|quartz\s*(?:analog\s*)?watch|diamond\s*watch/i,
    exclude: /智能手表|smart\s*watch/i,
    ids: [100573],
    pathSuffixes: ['Watches > Women Watches'],
  },
  {
    pattern: /智能门锁|指纹锁|电子门锁|门锁|smart\s*door\s*lock|fingerprint\s*lock/i,
    ids: [101251],
    pathSuffixes: ['Safety & Security > Door Hardware & Locks'],
  },
  {
    pattern: /投影仪|projector/i,
    ids: [100168],
    pathSuffixes: ['Projectors & Accessories > Projectors & Projector Screens'],
  },
  {
    pattern: /智能手表|smart\s*watch/i,
    ids: [100270],
    pathSuffixes: ['Wearable Devices > Smartwatches & Fitness Trackers'],
  },
  {
    pattern: /智能眼镜|smart\s*glasses/i,
    ids: [100273],
    pathSuffixes: ['Wearable Devices > Others', 'Wearable Devices > Smart Glasses'],
  },
  {
    pattern: /除湿器|除湿机|dehumidifier/i,
    ids: [100459],
    pathSuffixes: ['Air Treatment > Dehumidifiers'],
  },
  {
    pattern: /加湿器|humidifier/i,
    ids: [101129],
    pathSuffixes: ['Home Fragrance & Aromatherapy > Diffusers, Humidifiers & Oil Burners'],
  },
  {
    pattern: /运动相机|口袋相机|便携相机|随身相机|action\s*camera|pocket\s*camera/i,
    ids: [101094],
    pathSuffixes: ['Cameras > Action Cameras', 'Cameras & Drones > Action Cameras'],
  },
  {
    pattern: /手机支架|磁吸支架|桌面支架|电脑支架|laptop\s*stand|phone\s*stand/i,
    exclude: /监控|摄像头|camera|cctv/i,
    ids: [101991],
    pathSuffixes: ['Peripherals & Accessories > Laptop Stands & Foldable Laptop Desks'],
  },
];

/** Deterministically match official Shopee PH leaf categories for Storage & cross-category 3C products with 0 LLM cost. */
export function preferredCategoryCandidates(
  product: Pick<Product, 'name' | 'category' | 'family' | 'optionName' | 'businessLine'>,
  leaves: Leaf[],
): Candidate[] {
  if (!leaves.length) return [];
  const label = [product.category, product.family, product.name, product.optionName].filter(Boolean).join(' ');
  const findLeaf = (ids: number[], suffixes: string[]) => {
    for (const id of ids) {
      const hit = leaves.find((l) => l.id === id);
      if (hit) return hit;
    }
    for (const suffix of suffixes) {
      const normSuffix = suffix.toLowerCase();
      const hit = leaves.find((l) => l.path.toLowerCase().endsWith(normSuffix));
      if (hit) return hit;
    }
    return undefined;
  };
  for (const rule of deterministicTaxonomyRules) {
    if (!rule.pattern.test(label)) continue;
    if (rule.exclude && rule.exclude.test(label)) continue;
    const primary = findLeaf(rule.ids, rule.pathSuffixes);
    if (!primary) continue;
    const out: Candidate[] = [{ ...primary, confidence: 95 }];
    if (rule.secondaryIds || rule.secondarySuffixes) {
      const secondary = findLeaf(rule.secondaryIds || [], rule.secondarySuffixes || []);
      if (secondary && secondary.id !== primary.id) out.push({ ...secondary, confidence: 65 });
    }
    return out;
  }
  return [];
}

export function platformAttributes(data: Data, id: number): RequiredAttribute[] {
  const tree = (data.list ?? data.attribute_tree)?.find((r: Data) => Number(r.category_id) === id);
  const attrs = tree?.attribute_tree ?? tree?.attribute_list ?? data.attribute_list;
  if (!Array.isArray(attrs)) return fail('未能读取平台必填属性');
  const results: RequiredAttribute[] = [];
  for (const a of attrs) {
    const isMandatory = Boolean(a.mandatory || a.is_mandatory);
    const label = a.display_attribute_name || a.original_attribute_name || a.name;
    if (!isMandatory) {
      if (!a.attribute_id || !label) continue;
      if (!helpfulOptionalAttrs.has(String(label).trim().toLowerCase())) continue;
    } else if (!a.attribute_id || !label) {
      return fail('平台必填属性资料不完整');
    }
    const entries: [string, number][] = [];
    let invalidOptional = false;
    for (const v of a.attribute_value_list || []) {
      const value = v.display_value_name || v.original_value_name || v.name;
      if (typeof value !== 'string' || !Number.isSafeInteger(v.value_id) || v.value_id <= 0) {
        if (isMandatory) return fail('平台属性选项不完整');
        invalidOptional = true;
        continue;
      }
      entries.push([value, v.value_id]);
    }
    if (!isMandatory && (invalidOptional || !entries.length)) continue;
    results.push({
      id: a.attribute_id,
      key: 'attr_' + a.attribute_id,
      label,
      aliases: [a.original_attribute_name, a.name, label].filter(Boolean),
      options: entries.map(([name]) => name),
      valueIds: Object.fromEntries(entries),
      mandatory: isMandatory,
      maxValues:
        Number(a.attribute_info?.max_value_count ?? a.attribute_info?.max_input_value_number) > 1
          ? Number(a.attribute_info?.max_value_count ?? a.attribute_info?.max_input_value_number)
          : 1,
    });
  }
  return results;
}
export function resolveCategory(
  leaves: Leaf[],
  candidates: Candidate[],
  family: string,
  learned: Record<string, number>,
  override?: number,
): Category {
  const valid = candidates
    .filter(
      (c) =>
        leaves.some((l) => l.id === c.id) &&
        Number.isFinite(c.confidence) &&
        c.confidence >= 0 &&
        c.confidence <= 100,
    )
    .sort((a, b) => b.confidence - a.confidence);
  const manual = leaves.find((l) => l.id === override);
  const known = leaves.find((l) => l.id === learned[family]);
  const normalize = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[>／/|]/g, '>');
  const matches = leaves.filter((l) =>
    [l.path, l.path.split(' > ').at(-1)].some((name) => name && normalize(name) === normalize(family)),
  );
  const exact = matches.length === 1 ? matches[0] : undefined;
  const chosen =
    manual ||
    known ||
    exact ||
    (valid[0]?.confidence >= 85 ? leaves.find((l) => l.id === valid[0].id) : undefined);
  return {
    id: chosen?.id ?? null,
    path: chosen?.path ?? '',
    by: manual ? 'you' : known ? 'learned' : exact ? 'exact' : chosen ? 'ai' : 'unsure',
    candidates: valid,
    confidence: manual || known ? null : exact ? 100 : (valid[0]?.confidence ?? null),
  };
}
// The local product library may use either its Chinese form labels or the English
// recognition keys. A PH attribute still accepts only its own actual value IDs.
const equivalentKeys = [
  ['resolution', 'video resolution', 'camera resolution', 'maximum video resolution', '分辨率'],
  ['power', 'power supply', 'power source', 'power supply type', '供电方式'],
  ['network', 'connectivity', 'connection type', 'connectivity type', '联网方式', '连接方式'],
  ['interface', 'iface', 'interface type', '接口', '接口类型'],
  ['screen size', 'screen', '屏幕尺寸'],
];
const normalized = (s: string) =>
  s.normalize('NFKC').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
// Use confirmed, structured catalog evidence only. A charging port alone does not identify the power source.
function catalogOption(host:Product,keys:Set<string>,options:string[]){
  if(host.paramStatus!=='confirmed')return;
  const p=host.params;
  let option:RegExp|undefined;
  if(keys.has('network')){
    const text=p['网络协议']||'';
    if(/不支持|不含|无此|without|not supported/i.test(text))return;
    const wifi=/wi[- ]?fi/i.test(text),mobile=/(?:4G(?!B)|\bLTE\b)/i.test(text);
    if(wifi===mobile || (wifi&&/4G/i.test(host.name)) || (mobile&&/wi[- ]?fi/i.test(host.name)))return;
    option=wifi?/^wi[- ]?fi$/i:/^4g(?: lte)?$/i;
  }else if(keys.has('power')){
    if(/太阳能|solar/i.test(host.name) && /^[1-9]\d*\s*mAh$/i.test(p['电池容量']||''))
      option=/^(?:太阳能\s*\+\s*电池|solar\s*\+\s*battery)$/i;
    else if(/^DC\s*12V(?:电源接口)?$/i.test(p['电源接口']||'') && /^12V(?:\s*\d+(?:\.\d+)?A)?$/i.test(p['电源电压']||'') &&
      !/太阳能|solar/i.test(host.name))option=/^dc\s*12v$/i;
  }
  const matches=option?options.filter(o=>option.test(o.trim())):[];
  return matches.length===1?matches[0]:undefined;
}
function truthyFact(v: string | undefined) {
  return !!v && /^(?:支持|有|是|√|yes|true|supported)/i.test(v.trim());
}

function optionalAutoValues(
  attribute: RequiredAttribute,
  hosts: Product[],
  hasAccessories = false,
): string[] {
  const key = normalized(attribute.label);
  const primary = hosts[0];
  if (!primary) return [];
  const p = primary.params || {};
  const findOpt = (re: RegExp) => attribute.options.find((o) => re.test(o.trim()));
  const catText = [primary.category, primary.name, primary.family, primary.optionName].filter(Boolean).join(' ');
  const allHostsText = hosts
    .map((h) => [h.name, h.family, h.category, h.optionName, ...Object.values(h.params || {})].filter(Boolean).join(' '))
    .join(' ');
  const isStorage =
    primary.businessLine === '收纳家居' ||
    /^Y\dST/i.test(primary.merchantCode || primary.code) ||
    /水桶架|沥水架|碗碟|晾衣|货架|置物架|收纳架|储物架|书桌|电脑桌|学习方桌|学习桌|折叠桌|转角桌|灶台架|衣柜|铁架床|床架|台面柜|餐边柜|换鞋凳|鞋架/i.test(catText);
  const maxVal = attribute.maxValues || 1;
  const pickList = (patterns: RegExp[]) => {
    const out: string[] = [];
    for (const re of patterns) {
      const hit = findOpt(re);
      if (hit && !out.includes(hit)) out.push(hit);
      if (out.length >= maxVal) break;
    }
    return out;
  };

  if (key === 'condition') return pickList([/^new$/i]);
  if (key === 'warranty type') return pickList([/^no warranty$/i]);
  if (key === 'warranty duration') return pickList([/^no warranty$/i]);
  if (key === 'custom product') return pickList([/^no$/i]);
  if (key === 'bundle set') return pickList([hasAccessories ? /^yes$/i : /^no$/i]);
  if (key === 'region of origin') return pickList([/^mainland china$/i]);
  if (key === 'quantity per pack') return pickList([/^1$/]);
  if (key === 'antique collection') return isStorage ? pickList([/^no$/i]) : [];

  if (key === 'assembly') {
    if (/折叠桌|可折叠写字桌|foldable\s*(?:table|desk)|智能门锁|门锁|smart\s*(?:door\s*)?lock/i.test(catText)) {
      return pickList([/^fully assembled$/i]);
    }
    if (isStorage) return pickList([/^assembly required$/i]);
    return [];
  }

  if (key === 'material') {
    const pats: RegExp[] = [];
    const text = allHostsText;
    if (/木|胡桃|原木|学习方桌|学习桌|折叠桌|转角桌|电脑桌|书桌|wood/i.test(text)) pats.push(/^wood$/i);
    if (/不锈钢|stainless\s*steel/i.test(text)) pats.push(/^stainless steel$/i, /^steel$/i, /^metal$/i);
    if (/铝合金|铝|alumin/i.test(text)) pats.push(/^alumin(?:ium|um)$/i, /^metal$/i);
    if (/碳钢|钢板|镀锌|铁|金属|metal|steel|水桶架|晾衣|货架|衣柜|床架|灶台架|门锁|支架/i.test(text)) {
      pats.push(/^metal$/i, /^steel$/i);
    }
    if (/abs/i.test(text)) pats.push(/^abs$/i);
    if (/塑料|plastic/i.test(text)) pats.push(/^plastic$/i);
    return pickList(pats);
  }

  if (key === 'style') {
    if (isStorage) return pickList([/^modern$/i]);
    return [];
  }

  if (key === 'foldable furniture') {
    if (/折叠|foldable|展翼|x型晾衣架|t型晾衣杆/i.test(catText)) return pickList([/^yes$/i]);
    if (isStorage) return pickList([/^no$/i]);
    return [];
  }

  if (key === 'feature') {
    if (!isStorage) return [];
    const pats: RegExp[] = [];
    if (/折叠|foldable/i.test(allHostsText)) pats.push(/^foldable$/i);
    if (/抽屉|抽拉|drawer/i.test(allHostsText)) pats.push(/^with drawers$/i);
    if (/带轮|滑轮|wheel/i.test(allHostsText)) pats.push(/^with wheel$/i);
    if (/伸缩|可调|调节|adjustable|retractable/i.test(allHostsText)) pats.push(/^adjustable$/i, /^expandable$/i);
    if (/防锈|不锈钢|镀锌|rust/i.test(allHostsText)) pats.push(/^rustproof$/i, /^rust resistant$/i, /^waterproof$/i);
    if (/防风|windproof/i.test(allHostsText)) pats.push(/^windproof$/i);
    pats.push(/^space-saving$/i, /^sturdy$/i, /^stable$/i, /^durable$/i, /^storage$/i, /^waterproof$/i);
    return pickList(pats);
  }

  if (key === 'desk design') {
    if (/学习方桌|学习桌|书桌|study\s*desk/i.test(catText)) return pickList([/^study desk$/i, /^writing desk$/i]);
    if (/折叠桌|写字桌|writing\s*desk/i.test(catText)) return pickList([/^writing desk$/i, /^computer desk$/i]);
    if (/转角桌|电脑桌|电竞桌|computer\s*desk|gaming/i.test(catText)) return pickList([/^computer desk$/i]);
    return [];
  }

  if (key === 'desk shape') {
    if (/转角桌|l型|l-shape|corner/i.test(catText)) return pickList([/^l shape$/i, /^corner$/i]);
    if (/学习方桌|折叠桌|写字桌|书桌/i.test(catText)) return pickList([/^standard$/i]);
    return [];
  }

  if (key === 'table features' || key === 'desk features') {
    if (isStorage && /桌|desk|table/i.test(catText)) return pickList([/^storage$/i, /^shelf$/i]);
    return [];
  }

  if (key === 'wardrobe door type') {
    if (/推拉门|sliding/i.test(allHostsText)) return pickList([/^sliding door$/i]);
    if (/衣柜|wardrobe/i.test(catText)) return pickList([/^regular door$/i]);
    return [];
  }

  if (key === 'number of layers') {
    const layers = new Set<number>();
    for (const h of hosts) {
      const m = [h.optionName, h.name, h.params?.['层数']].filter(Boolean).join(' ').match(/([1-6])\s*(?:层|layer|tier|L\b)/i);
      if (m) layers.add(Number(m[1]));
      else if (/单层/i.test(h.optionName || h.name)) layers.add(1);
      else if (/双层|二层/i.test(h.optionName || h.name)) layers.add(2);
      else if (/三层/i.test(h.optionName || h.name)) layers.add(3);
      else if (/四层/i.test(h.optionName || h.name)) layers.add(4);
      else if (/五层/i.test(h.optionName || h.name)) layers.add(5);
      else if (/六层/i.test(h.optionName || h.name)) layers.add(6);
    }
    if (layers.size === 1) {
      const n = [...layers][0];
      return pickList([new RegExp(`^${n}-layers?$`, 'i')]);
    }
    return [];
  }

  if (key === 'use') {
    if (isStorage && /货架|置物架|水桶架|灶台架|衣柜|晾衣/i.test(catText)) return pickList([/^floor$/i]);
    return [];
  }

  // Cross-category 3C attributes
  if (key === 'watch movement') {
    if (/石英|quartz/i.test(allHostsText)) return pickList([/^quartz$/i]);
    return [];
  }
  if (key === 'watch style') {
    if (/石英表|diamond|fashion|stone|luxury/i.test(allHostsText)) return pickList([/^fashion$/i]);
    if (/运动|sports/i.test(allHostsText)) return pickList([/^sports$/i]);
    return [];
  }
  if (key === 'case shape') {
    const raw = (p.caseShape || p['表盘形状'] || '').trim();
    if (raw) {
      const hit = attribute.options.find((o) => normalized(o) === normalized(raw));
      if (hit) return [hit];
    }
    if (/oval|椭圆/i.test(allHostsText)) return pickList([/^oval$/i]);
    return [];
  }
  if (key === 'case material' || key === 'strap material') {
    const pats: RegExp[] = [];
    if (/stainless\s*steel|不锈钢/i.test(allHostsText)) pats.push(/^stainless steel$/i);
    if (/alloy|合金/i.test(allHostsText)) pats.push(/^alloy$/i);
    if (/silicone|硅胶/i.test(allHostsText)) pats.push(/^silicone$/i);
    if (/leather|真皮|皮/i.test(allHostsText)) pats.push(/^leather$/i, /^pu leather$/i);
    return pickList(pats);
  }
  if (key === 'waterproof') {
    if (/ip6[678]|防水|waterproof/i.test(allHostsText)) return pickList([/^yes$/i]);
    return [];
  }
  if (key === 'smart equipment') {
    if (/智能门锁|smart\s*lock|tuya|智能/i.test(catText)) return pickList([/^yes$/i]);
    return [];
  }
  if (key === 'door hardware & lock type') {
    if (/智能门锁|指纹锁|电子锁|smart\s*(?:door\s*)?lock/i.test(catText)) return pickList([/^electronic lock$/i]);
    return [];
  }
  if (key === 'resolution') {
    if (/\b4k\b/i.test(allHostsText)) return pickList([/^4k uhd$/i, /^4k$/i]);
    if (/\b1080p\b|full\s*hd/i.test(allHostsText)) return pickList([/^full hd$/i, /^1080p$/i]);
    if (/\b720p\b|\bhd\b/i.test(allHostsText)) return pickList([/^hd$/i]);
    return [];
  }
  if (key === 'projector type') {
    if (/投影仪|projector/i.test(catText)) return pickList([/^home use$/i]);
    return [];
  }
  if (key === 'projector features') {
    const pats: RegExp[] = [];
    if (/portable|mini|便携/i.test(allHostsText)) pats.push(/^portable$/i);
    if (/lcd/i.test(allHostsText)) pats.push(/^lcd technology$/i);
    if (/wi[- ]?fi|wireless/i.test(allHostsText)) pats.push(/^wireless$/i);
    return pickList(pats);
  }
  if (key === 'input connectivity') {
    const pats: RegExp[] = [];
    if (/wi[- ]?fi/i.test(allHostsText)) pats.push(/^wifi$/i);
    if (/bluetooth|蓝牙/i.test(allHostsText)) pats.push(/^bluetooth$/i);
    if (/hdmi/i.test(allHostsText)) pats.push(/^hdmi$/i);
    if (/usb/i.test(allHostsText)) pats.push(/^usb$/i);
    return pickList(pats);
  }
  if (key === 'supported operating system') {
    if (/智能手表|smart\s*watch/i.test(catText)) return pickList([/^universal$/i, /^android$/i]);
    return [];
  }
  if (key === 'air purifier features') {
    const pats: RegExp[] = [];
    if (/除湿|dehumidifier/i.test(catText)) pats.push(/^dehumidifier$/i);
    if (/加湿|humidifier/i.test(catText)) pats.push(/^humidifier$/i);
    if (/负离子|ion/i.test(allHostsText)) pats.push(/^ionizer$/i);
    return pickList(pats);
  }

  if (key === 'memory card type') {
    if (p['最大内存卡'] || /监控|cctv|camera|行车记录仪|dash\s*cam|口袋相机|q7|q9/i.test(catText)) {
      return pickList([/^micro\s*sd$/i]);
    }
    return [];
  }
  if (key === 'build in battery' || key === 'built in battery') {
    const bat = (p['电池容量'] || '').trim();
    if (!bat && !/太阳能|solar/i.test(catText)) return [];
    const hasBat = /太阳能|solar/i.test(catText) || (!!bat && !/^(无|没有|none|no)$/i.test(bat));
    return pickList([hasBat ? /^yes$/i : /^no$/i]);
  }
  if (key === 'corded/ cordless' || key === 'corded/cordless') {
    const bat = (p['电池容量'] || '').trim();
    const isCordless = /太阳能|solar/i.test(catText) || (!!bat && !/^(无|没有|none|no)$/i.test(bat));
    return pickList([isCordless ? /^cordless$/i : /^corded$/i]);
  }
  if (key === 'item type') {
    if (/监控|cctv|摄像头|枪球|灯泡|太空人|三镜头|太阳能/i.test(catText)) {
      return pickList([/^cctv camera$/i]);
    }
    return [];
  }
  if (key === 'security camera features') {
    const picks: string[] = [];
    const add = (re: RegExp) => {
      const hit = findOpt(re);
      if (hit && !picks.includes(hit)) picks.push(hit);
    };
    if (truthyFact(p['多设备在线观看']) || truthyFact(p['录像回放']) || /wi[- ]?fi|4g|v380/i.test(catText + ' ' + (p['网络协议'] || ''))) {
      add(/^app support$/i);
    }
    if (truthyFact(p['红外夜视']) || p['红外/白光灯数']) add(/^infrared night vision$/i);
    if (truthyFact(p['双光夜视']) || p['最低照度']) add(/^low light performance$/i);
    if (truthyFact(p['移动侦测']) || truthyFact(p['人员入侵报警'])) add(/^motion detection$/i);
    if (truthyFact(p['语音对讲'])) add(/^audio$/i);
    if (/太阳能|solar/i.test(catText) || (p['电池容量'] && !/^(无|none)$/i.test(p['电池容量'].trim()))) {
      add(/^battery powered$/i);
    }
    if (truthyFact(p['是否含网口'])) add(/^wired$/i);
    return picks.slice(0, attribute.maxValues || 5);
  }
  return [];
}

export function categoryAttributes(
  id: number | null,
  hosts: Product[],
  selected: Record<string, string>,
  official?: RequiredAttribute[],
  hasAccessories = false,
) {
  return (official ?? byLeaf[id || 0] ?? []).map((attribute) => {
    const isMandatory = attribute.mandatory !== false;
    if (!isMandatory) {
      const manual = selected[attribute.key];
      const chosenList = manual
        ? manual.split(',').map((s) => s.trim()).filter((v) => !attribute.options.length || attribute.options.includes(v))
        : optionalAutoValues(attribute, hosts, hasAccessories);
      const value = chosenList.join(', ');
      const valueIdsList = chosenList
        .map((v) => (attribute.valueIds ? attribute.valueIds[v] || 0 : attribute.options.indexOf(v) + 1))
        .filter((vid) => vid > 0);
      return {
        ...attribute,
        mandatory: false,
        value,
        valueId: valueIdsList[0] || 0,
        valueIdsList,
      };
    }
    // A multi-model link can submit only one value for each item-level attribute.
    const options = [...attribute.options].sort((a, b) => b.length - a.length);
    const perModel = hosts.map((host) => {
      const names = [attribute.key, attribute.label, ...(attribute.aliases || [])].map(normalized);
      const keys = new Set([
        ...names,
        ...equivalentKeys.filter((group) => group.some((k) => names.includes(k))).flat(),
      ]);
      const raw = Object.entries(host.params).find(([key]) => keys.has(normalized(key)))?.[1] || '';
      if (!options.length) return raw.trim();
      if(!raw.trim())return catalogOption(host,keys,options);
      return official
        ? options.find((value) => normalized(raw) === normalized(value))
        : options.find((value) => raw.toLowerCase().includes(value.toLowerCase()));
    });
    const values = new Set(perModel);
    const combined = options.find((option) => {
      const parts = option.split(' / ');
      return parts.length === values.size && parts.every((part) => values.has(part));
    });
    const auto = values.size === 1 ? perModel[0] : combined;
    const value = selected[attribute.key] ?? auto ?? '';
    return {
      ...attribute,
      mandatory: true,
      value,
      valueId: attribute.valueIds ? attribute.valueIds[value] || 0 : attribute.options.indexOf(value) + 1,
      valueIdsList: [] as number[],
    };
  });
}
