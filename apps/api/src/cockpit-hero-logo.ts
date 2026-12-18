import { SaxesParser } from 'saxes';
import sharp from 'sharp';
import { fail } from './cockpit-catalog';

export const logoTreatments = ['outline', 'band', 'tab', 'corner'] as const;
export type HeroLogo = {
  asset?: string;
  highlight?: string;
  treatment?: typeof logoTreatments[number];
};
export const validBrand = (name: string) => /^[a-z0-9][a-z0-9 .&'-]{0,59}$/i.test(name);

export function splitWordmark(name: string, highlight?: string): [string, string, string] {
  const selected = highlight || /[A-Z][a-z0-9]+$/.exec(name)?.[0] || /[ -]([a-z0-9]+)$/i.exec(name)?.[1];
  const start = selected ? name.toLowerCase().lastIndexOf(selected.toLowerCase()) : -1;
  if (start >= 0 && selected && selected.length < name.length)
    return [name.slice(0, start), name.slice(start, start + selected.length), name.slice(start + selected.length)];
  const split = Math.ceil(name.length * .65);
  return [name.slice(0, split), name.slice(split), ''];
}

const tags = new Set('svg g defs path rect circle ellipse line polyline polygon linearGradient radialGradient stop title desc'.split(' '));
const attributes = new Set(('xmlns viewBox width height preserveAspectRatio id version x y x1 y1 x2 y2 rx ry cx cy r fx fy fr ' +
  'd points transform fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin ' +
  'stroke-miterlimit stroke-dasharray stroke-dashoffset opacity gradientUnits gradientTransform spreadMethod offset ' +
  'stop-color stop-opacity').split(' '));

function safeSvg(bytes: Buffer) {
  const invalid = () => { throw new Error('不支持的 SVG 内容'); };
  const parser = new SaxesParser();
  let depth = 0, elements = 0;
  parser.on('error', invalid);
  parser.on('doctype', invalid);
  parser.on('processinginstruction', invalid);
  parser.on('opentag', tag => {
    if (++depth > 48 || ++elements > 4000 || !tags.has(tag.name) || (depth === 1 && tag.name !== 'svg')) invalid();
    for (const [name, value] of Object.entries(tag.attributes)) {
      if (!attributes.has(name)) invalid();
      if (name === 'xmlns' && value !== 'http://www.w3.org/2000/svg') invalid();
      if (['fill', 'stroke', 'stop-color'].includes(name) &&
          !/^(?:[a-z]+|#[a-f\d]{3,8}|rgba?\([\d.,% ]+\)|url\(#[\w.-]+\))$/i.test(value.trim())) invalid();
    }
  });
  parser.on('closetag', () => { depth--; });
  parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close();
}

export async function rasterHeroLogo(input: unknown) {
  const limit = 2 * 1024 * 1024;
  const match = typeof input === 'string' && input.length <= Math.ceil(limit / 3) * 4 + 40
    ? /^data:image\/(png|jpeg|webp|svg\+xml);base64,([A-Za-z0-9+/]+={0,2})$/.exec(input) : null;
  if (!match || match[2].length % 4) return fail('请选择 2 MB 以内的 PNG、SVG、JPG 或 WebP');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > limit) return fail('店铺标志须在 2 MB 以内');
  try {
    const format = match[1] === 'svg+xml' ? 'svg' : match[1];
    if (format === 'svg') safeSvg(bytes);
    // Check each declared raster type before handing it to a decoder.
    if (format === 'jpeg' && bytes.subarray(0, 3).toString('hex') !== 'ffd8ff' ||
        format === 'png' && bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
        format === 'webp' && (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP'))
      throw new Error('图片格式不匹配');
    const image = sharp(bytes, { limitInputPixels: 16e6 });
    const meta = await image.metadata();
    if (meta.format !== format || (meta.pages ?? 1) > 1) throw new Error('图片格式不匹配');
    return await image.rotate().resize(560, 160, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  } catch {
    return fail('标志无法读取。SVG 请使用纯矢量图形及本地图形渐变');
  }
}
