import { ServiceUnavailableException } from '@nestjs/common';
import type { Commerce } from './cockpit-commerce';
import type { Product } from './cockpit-commerce-types';
import { skuParts } from './cockpit-marketing-inventory';
import type { Item } from './cockpit-optimization-source';
import type { Platform } from './cockpit-publish-platform';
import { savedSkuMap, skuMappingFor } from './cockpit-sku-map';

export function optimizationProducts(s: Commerce) {
  const products = s.catalog.products();
  const byCode = new Map(products.map(p => [p.code, p]));
  const bySku = new Map(products.flatMap(p =>
    [p.code, p.merchantCode].filter((key): key is string => !!key).map(key => [key, p] as const)));
  const mappings = savedSkuMap(s.db, s.shop);

  return {
    byCode,
    async match(platform: Platform, item: Item) {
      const response = item.hasModel === false ? { model: [] } :
        await platform.get('product/get_model_list', { item_id: item.id });
      const models = response.model;
      if (item.hasModel && (!Array.isArray(models) || !models.length))
        throw new ServiceUnavailableException('在售规格清单未读全');
      const rows: { model_id: number; model_sku?: string }[] =
        Array.isArray(models) && models.length ? models : [{ model_id: 0, model_sku: item.sku }];
      const counts = new Map<Product, number>();
      let mappedModels = 0;
      for (const model of rows) {
        if (!Number.isSafeInteger(model.model_id))
          throw new ServiceUnavailableException('在售规格编号未读全');
        const sku = String(model.model_sku || item.sku || '');
        const saved = skuMappingFor(mappings, sku, { itemId: item.id, modelId: model.model_id });
        // A confirmed host can ground the analysis even if an accessory has no cost entry.
        const host = saved?.status === 'confirmed' ? byCode.get(saved.ids[0]) :
          skuParts(sku, bySku, products)[0];
        if (host?.role !== '主商品') continue;
        mappedModels++;
        counts.set(host, (counts.get(host) ?? 0) + 1);
      }
      // Map insertion order breaks ties using the live model order.
      const product = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
      return { product, mappedModels, modelCount: rows.length };
    },
  };
}
