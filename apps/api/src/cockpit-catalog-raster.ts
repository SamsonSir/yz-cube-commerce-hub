import sharp from 'sharp';

const formats = new Set(['jpeg','png','webp','gif','tiff','heif']);
export const originalDecodeError = '原图无法读取，请修复文件后重新扫描';

// The bundled libvips has no BMP loader. Decode Windows uncompressed bitmaps
// into a portable PNG for the existing preview, vision and publishing paths.
async function bitmap(data: Buffer, limit: number) {
  const invalid = () => { throw new Error(originalDecodeError); };
  if (data.length < 54) return invalid();
  const start = data.readUInt32LE(10), header = data.readUInt32LE(14);
  if (header < 40 || start < 14 + header || start > data.length) return invalid();
  const width = data.readInt32LE(18), signedHeight = data.readInt32LE(22), height = Math.abs(signedHeight);
  const bits = data.readUInt16LE(28);
  if (width < 1 || !height || width * height > limit || data.readUInt16LE(26) !== 1 ||
      data.readUInt32LE(30) !== 0 || ![1,4,8,16,24,32].includes(bits)) return invalid();
  const stride = 4 * Math.ceil(width * bits / 32);
  if (stride * height > data.length - start) return invalid();
  const palette = 14 + header;
  const colors = bits < 16 ? data.readUInt32LE(46) || 2 ** bits : 0;
  if (colors > 256 || palette + colors * 4 > start) return invalid();
  const rgb = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const row = start + (signedHeight < 0 ? y : height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const output = 3 * (y * width + x);
      let pixel = row + Math.floor(x * bits / 8);
      if (bits < 16) {
        const index = (data[pixel] >> (8 - bits - (x * bits % 8))) & (2 ** bits - 1);
        if (index >= colors) return invalid();
        pixel = palette + index * 4;
      }
      if (bits === 16) {
        const color = data.readUInt16LE(pixel);
        rgb[output] = (color >> 10 & 31) * 255 / 31;
        rgb[output + 1] = (color >> 5 & 31) * 255 / 31;
        rgb[output + 2] = (color & 31) * 255 / 31;
      } else {
        rgb[output] = data[pixel + 2];
        rgb[output + 1] = data[pixel + 1];
        rgb[output + 2] = data[pixel];
      }
    }
  }
  return sharp(rgb,{raw:{width,height,channels:3}}).png().toBuffer();
}

export async function rasterBytes(data: Buffer, limit = 36e6) {
  if (data[0] === 0x42 && data[1] === 0x4d) {
    if (sharp.format.magick?.input.buffer)
      return sharp(data,{limitInputPixels:limit}).png().toBuffer();
    return bitmap(data,limit);
  }
  const meta = await sharp(data,{limitInputPixels:limit}).metadata();
  if (!formats.has(meta.format) || meta.width * meta.height > limit) throw new Error(originalDecodeError);
  return data;
}

export async function decodeOriginal(data: Buffer) {
  const bytes = await rasterBytes(data);
  // Metadata alone accepts truncated containers. Decode the full first frame,
  // including the final scan lines, before admitting this image to the catalog.
  await sharp(bytes,{limitInputPixels:36e6}).stats();
  return bytes;
}

export async function likelyWhiteBackground(image: Buffer) {
  const {data, info: {width, height, channels}} = await sharp(image).resize(96, 96, {
    fit: 'inside', withoutEnlargement: true,
  }).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject: true});
  let sampled = 0, white = 0;
  const nearWhite = (x: number, y: number) => {
    const offset = (y * width + x) * channels;
    const [r, g, b] = data.subarray(offset, offset + 3);
    return Math.min(r, g, b) >= 239 && Math.max(r, g, b) - Math.min(r, g, b) <= 10;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x > 1 && y > 1 && x < width - 2 && y < height - 2) continue;
      sampled++;
      if (nearWhite(x, y)) white++;
    }
  }
  return white >= sampled * 0.95 &&
    [[0,0], [width-1,0], [0,height-1], [width-1,height-1]].every(([x,y]) => nearWhite(x,y));
}
