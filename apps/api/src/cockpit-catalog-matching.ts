import type { Product } from './cockpit-commerce-types';
import type { SourcePrice } from './cockpit-phase-sheet';

const normal = (s: string) => s.toLowerCase().replace(/[\s－_-]/g, '');
type Choice = { id: string; name: string; code: string };
export type PricePart = {
  key: string;
  label: string;
  accessory: boolean;
  choices: Choice[];
  selected?: string;
  reason?: string;
};
type Part = { key: string; label: string; accessory: boolean; test: (p: Product) => boolean };
const text = (p: Product) => normal([p.name, p.optionName || '', p.code].join(' '));

// Decode the human-readable variant before the codes are separated from their shared directory.
export function directoryVariant(name: string, code: string, index: number, total: number) {
  if (total <= 1) return;
  const capacity = code.match(/(16|32|64|128|256|512)(?:sd|gb)/i)?.[1];
  if (/内存卡/.test(name) && capacity) return { name: capacity + 'GB 内存卡', option: capacity + 'GB' };
  const mps = [...name.matchAll(/(\d+(?:\.\d+)?)\s*MP/gi)].map((m) => m[1] + 'MP');
  if (mps.length === total) {
    const base = name.replace(/(?:\d+(?:\.\d+)?\s*MP[、，,\s]*)+/gi, '').trim();
    return { name: [base, mps[index]].filter(Boolean).join(' '), option: mps[index] };
  }
  const networks = [...name.matchAll(/wi-?fi|4g/gi)].map((m) => (/4g/i.test(m[0]) ? '4G' : 'WiFi'));
  if (networks.length === total) {
    const base = name.replace(/(?:wi-?fi|4g)[、，,\s]*/gi, '').trim();
    const net = /(?:-g|4g)$/i.test(code) ? '4G' : /(?:-w|wi|wifi)$/i.test(code) ? 'WiFi' : networks[index];
    return { name: [base, net].filter(Boolean).join(' '), option: net };
  }
}

function card(size: string): Part {
  return {
    key: 'card/' + size,
    label: size + 'GB 内存卡',
    accessory: true,
    test: (p) =>
      /内存卡|memory|sd/i.test(p.name + p.category + p.code) &&
      new RegExp('(?:^|[^0-9])' + size + '(?:gb?|sd)', 'i').test([p.optionName, p.code, p.name].join(' ')),
  };
}
function cord(family: string, length?: string): Part {
  const target = /灯泡/.test(family)
    ? '灯泡'
    : /太空人/.test(family)
      ? '太空人'
      : /枪球|三镜头/.test(family)
        ? '枪球联动'
        : family;
  return {
    key: 'cord/' + target + '/' + (length || '*'),
    label: target + (length ? ' ' + length + '米' : '') + '延长线',
    accessory: true,
    test: (p) =>
      /延长线/.test(p.name + p.family) &&
      ((p.name + p.family + p.tags.join(' ')).includes(target) || (!length && p.tags.some((t) => /通用|全部/.test(t)))) &&
      (!length || new RegExp('(?:^|[^\\d.])' + length + '(?:米|m)(?!p)', 'i').test(p.name + ' ' + p.family)),
  };
}
function host(family: string, variant: string): Part {
  let label = family;
  let needles: string[] = [family];
  const v = normal(variant);
  if (/单摄灯泡/.test(family)) {
    label = /双摄/.test(v) ? '双摄灯泡' : '单摄灯泡';
    needles = [label];
  } else if (family.includes('太空人') && /\dmp/.test(v)) {
    needles = ['太空人', v.match(/\d+mp/)![0]];
    label = needles.join(' ');
  } else if (/三镜头|太阳能/.test(family) && /wifi|4g/.test(v)) {
    const base = /旋转/.test(v)
      ? (/太阳能/.test(v) ? '可旋转三镜头太阳能' : '可旋转三镜头')
      : /三镜头太阳能/.test(v)
        ? '三镜头太阳能'
        : /三镜头/.test(v)
          ? '三镜头'
          : /双摄/.test(v)
            ? '双摄太阳能'
            : /三画面/.test(v)
              ? '三画面太阳能'
              : '单摄太阳能';
    needles = [base, /wifi/.test(v) ? 'wifi' : '4g'];
    label = needles.join(' ');
  } else if (/^Q\d+$/i.test(family)) {
    const model = family.toUpperCase();
    const res = v === '1080' ? '1080p' : v;
    if (res && res !== normal(model) && /^(720p|1080p|2\.5k|2k|4k|8k)$/i.test(res)) {
      label = `${model} 网络摄像头 ${res.toUpperCase()}`;
      return {
        key: 'host/' + normal(label),
        label,
        accessory: false,
        test(p) {
          const t = text(p);
          if (!t.includes(normal(res))) return false;
          if (t.includes(normal(model))) return true;
          // Legacy model-less webcam fallback ONLY for Q20 when product has no conflicting Q* model code
          return model === 'Q20' && t.includes('网络摄像头') && !/(?:^|[^a-z])q\d+/i.test(t);
        },
      };
    }
    needles = [model];
    label = model;
  } else if (family === '智能眼镜') {
    needles = [v.split(/[磨亮]/)[0]];
    label = family + ' ' + needles[0];
  } else if (/手表/.test(family) && /[a-z]+\d+/i.test(v)) {
    const model = v.match(/[a-z]+\d+/i)![0];
    needles = ['手表', model];
    label = family + ' ' + model.toUpperCase();
  } else if (family === '石英表') {
    needles = ['石英表'];
    label = '石英表';
  } else if (![family, '裸机', '标准版', ''].map(normal).includes(v)) {
    label = family + ' ' + variant;
  }
  return {
    key: (label.startsWith('可旋转三镜头') ? 'host/rotating/' : 'host/') + normal(label),
    label,
    accessory: false,
    test(p) {
      return (
        needles.every((n) => n && text(p).includes(normal(n))) &&
        (needles.length > 1 ||
          needles[0] !== family ||
          label === family ||
          text(p).includes(normal(variant)) ||
          p.name === variant ||
          /裸机|标准版/.test(variant) ||
          /^(枪球联动|流媒体|三摄)$/.test(family))
      );
    },
  };
}
function special(label: string): Part {
  return {
    key: 'part/' + normal(label),
    label,
    accessory: true,
    test: (p) => text(p).includes(normal(label)),
  };
}

export function priceParts(
  row: SourcePrice,
  products: Product[],
  learned: Record<string, string>,
  repeated = false,
): PricePart[] {
  const pieces = row.variant
    .trim()
    .replace(/[-－](16|32|64|128|256|512)gb?$/i, '+$1G')
    .split(/[+＋]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const hostLabel = pieces.shift() || row.family;
  const family = row.family.trim();
  let first: Part;
  if (/内存卡/.test(family) && /^(\d+)gb?$/i.test(hostLabel)) first = card(parseInt(hostLabel).toString());
  else if (/^(ups|sim卡)$/i.test(family)) first = special(/^ups$/i.test(family) ? 'UPS' : 'SIM卡');
  else first = host(family, hostLabel);
  if (/支架/.test(family)) {
    first.accessory = true;
    first.key = 'part/' + normal(first.label);
  }
  if (repeated)
    first = {
      ...first,
      key: first.key + '/row/' + JSON.stringify([row.family, row.variant, row.cost, row.packFee, row.normal]),
      label: first.label + '（同名价格行 ' + row.reference + '）',
    };
  const parts = [
    first,
    ...pieces
      .filter((s) => !(family === '石英表' && /^(?:表盒|调表器)$/.test(s)))
      .map((s) => {
      const mem = s.match(/^(\d+)gb?$/i);
      if (mem) return card(mem[1]);
      const wire = s.match(/^(?:延长)?线(?:[-－]?(\d+(?:\.\d+)?)(?:米|m)?)?$/i);
      if (wire) return cord(family, wire[1]);
      return special(s);
    }),
  ];
  return parts.map((part) => {
    const matchesModel = (p:Product) => {
      if(!part.accessory && p.supplierModel){
        const model=hostLabel.match(/[a-z]{1,6}\d{2,6}[a-z]*/i)?.[0];
        if(model && model.toUpperCase()!==p.supplierModel)return false;
      }
      if(part.accessory || !part.label.includes('三镜头')) return true;
      if(part.key.startsWith('host/rotating/') && !text(p).includes(part.label.includes('wifi')?'wifi':'4g')) return false;
      return ['旋转','太阳能'].every(word=>part.label.includes(word)===text(p).includes(word));
    };
    const compatible = products.filter((p) => !p.archived && matchesModel(p) && (p.role === '配件') === part.accessory);
    const exact = compatible.filter(part.test);
    // A partial family resemblance can suggest an option but cannot automatically become a price.
    const familyWords =
      row.family.match(/[a-z]+[0-9]+|太阳能|镜头|眼镜|灯泡|太空人|网络摄像头|行车记录仪/gi) || [];
    const required = part.label.toLowerCase().match(/太阳能|4g|wifi|\d+mp|\d+k/g) || [];
    const options =
      exact.length || part.accessory || !familyWords.length
        ? exact
        : compatible.filter(
            (p) =>
              familyWords.some((word) => text(p).includes(normal(word))) &&
              required.every((word) => text(p).includes(word)),
          );

    const known = compatible.find(
      (p) => p.code === learned[part.key] && (p.role === '配件') === part.accessory,
    );
    return {
      key: part.key,
      label: part.label,
      accessory: part.accessory,
      choices: options.map((p) => ({ id: p.code, name: p.name, code: p.merchantCode ?? p.code })),
      selected:
        known?.code || ((!repeated || part !== first) && exact.length === 1 ? exact[0].code : undefined),
    };
  });
}
