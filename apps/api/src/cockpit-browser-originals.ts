import { HttpException } from '@nestjs/common';
import type { Asset } from './cockpit-commerce-types';

export class BrowserOriginalsRequired extends HttpException {
  constructor(shop: string, assets: Asset[]) {
    super({
      code: 'BROWSER_ORIGINAL_REQUIRED',
      message: '请从所选商品目录上传本次需要的原图',
      shop,
      assets: assets.map(({ hash, path, source }) => ({ hash, path, source })),
    }, 428);
  }
}
