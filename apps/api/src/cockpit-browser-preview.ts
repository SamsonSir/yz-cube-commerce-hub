import type { Asset } from './cockpit-commerce-types';

// A preview can supply image classification or a small shop-style sample. Publishing and
// image editing must use the original identified by the catalog's content hash.
export function browserThumbnail(asset: Asset): Buffer | undefined {
  const prefix = 'data:image/webp;base64,';
  if (asset.source === 'browser' && asset.thumbnail?.startsWith(prefix))
    return Buffer.from(asset.thumbnail.slice(prefix.length), 'base64');
}
