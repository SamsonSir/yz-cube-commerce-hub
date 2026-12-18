import { BadRequestException, ConflictException } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { encrypt, decrypt } from './crypto';
import { publicUrl, type ModelConfig } from './listing-engine';
import type { CommerceStore } from './cockpit-catalog-store';

export type Models = Partial<Record<'planner' | 'image', ModelConfig>>;
const valid = (v: ModelConfig | undefined) => !!(v?.baseUrl && v?.model && v?.apiKey);
export class CommerceModels {
  constructor(
    private db: CommerceStore,
    private shop: string,
    private offline: boolean,
    private listingDir = resolve(process.env.LISTING_DATA_DIR || '.local/listing'),
    private key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY || '', 'base64'),
    private validateUrl: typeof publicUrl = publicUrl,
  ) {}
  private read() {
    const path = join(this.listingDir, 'config.enc');
    if (existsSync(path)) {
      try {
        const config = JSON.parse(
          decrypt(readFileSync(path, 'utf8'), readFileSync(join(this.listingDir, 'encryption.key'))),
        ) as Models;
        if (valid(config?.planner) || valid(config?.image)) return { source: 'listing' as const, config };
      } catch {
        // The standalone deployment may not mount the shared decryption key.
        // Continue to this shop's explicitly saved models.
      }
    }
    const ciphertext = this.db.get<string>('phase-models', this.shop);
    if (ciphertext) {
      try {
        return { source: 'cockpit' as const, config: JSON.parse(decrypt(ciphertext, this.key)) as Models };
      } catch {
        return { source: 'cockpit' as const, config: null };
      }
    }
    return { source: 'none' as const, config: null };
  }
  status() {
    if (this.offline)
      return {
        mode: 'offline' as const,
        source: 'simulation' as const,
        configured: true,
        planner: true,
        image: true,
        cutout: true,
      };
    const { source, config } = this.read(),
      planner = valid(config?.planner),
      image = valid(config?.image);
    return {
      mode: 'live' as const,
      source,
      configured: planner && image,
      planner,
      image,
      cutout: image && planner,
    };
  }
  require(kind: 'planner' | 'image') {
    const model = this.read().config?.[kind];
    if (!valid(model)) throw new BadRequestException('AI 未配置，请管理员在店铺配置中设置模型');
    return model!;
  }
  async save(body: Record<string, unknown>) {
    if (this.offline) throw new BadRequestException('当前使用离线模拟模型');
    const old = this.read();
    if (old.source === 'listing')
      throw new ConflictException('正在沿用商品工具的模型配置，请在商品工具中修改');
    if (this.key.length !== 32) throw new BadRequestException('驾驶舱加密配置未就绪，请联系管理员');
    const next: Models = { ...old.config };
    if (!body || (body.planner === undefined && body.image === undefined)) throw new BadRequestException('请填写需要更新的模型');
    for (const kind of ['planner', 'image'] as const) {
      const v = body?.[kind] as Partial<ModelConfig> | null | undefined;
      if (v === undefined) continue;
      if (v === null) {
        delete next[kind];
        continue;
      }
      if (
        !v ||
        typeof v.baseUrl !== 'string' ||
        v.baseUrl.length > 400 ||
        typeof v.model !== 'string' ||
        !v.model.trim() ||
        v.model.length > 150
      )
        throw new BadRequestException('请填写模型地址和名称');
      const url = await this.validateUrl(v.baseUrl.trim());
      const previous = old.config?.[kind];
      const key = v.apiKey || (previous?.baseUrl === url ? previous.apiKey : '');
      if (typeof key !== 'string' || !key.trim() || key.length > 2048 || /[\r\n]/.test(key))
        throw new BadRequestException('请填写该地址的 API 密钥');
      next[kind] = { baseUrl: url, model: v.model.trim(), apiKey: key.trim() };
    }
    if (next.planner || next.image) this.db.put('phase-models', this.shop, encrypt(JSON.stringify(next), this.key));
    else this.db.remove('phase-models', this.shop);
    return this.status();
  }
}
