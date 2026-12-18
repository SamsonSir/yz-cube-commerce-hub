import type { Product } from './catalog-fields';

export function productVariantLabel(p: Pick<Product, 'name' | 'optionName'> | undefined, fallback = '') {
  if (!p) return fallback;
  return p.optionName && !p.name.includes(p.optionName) ? `${p.name} · ${p.optionName}` : p.name;
}

export type SpecGroup = {
  id: string;
  label: string;
  shortLabel: string;
  image: string;
  rows: any[];
  enabledRows: any[];
  inStockCount: number;
  placeholderCount: number;
};

export function isMatrixLink(detail: any): boolean {
  return !!detail?.spec?.matrix && detail?.grid?.tiers?.length === 2;
}

export function buildSpecGroups(
  detail: any,
  products: Product[],
  imageOfProduct: (p?: Product) => string | undefined = (p) => p?.thumbnail?.hash || '',
): SpecGroup[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  const rows: any[] = detail?.grid?.rows || [];
  if (isMatrixLink(detail)) {
    const tier1: { name: string; options: { name: string; image: string }[] } = detail.grid.tiers[0];
    return tier1.options.map((opt) => {
      const groupRows = rows.filter((r) => r.options?.[0] === opt.name);
      const enabledRows = groupRows.filter((r) => r.enabled);
      const sampleProd = byId.get(groupRows[0]?.main || '');
      const modelHint = sampleProd?.name?.match(/^[A-Za-z]+\d+/)?.[0];
      const label =
        modelHint && !opt.name.toUpperCase().includes(modelHint.toUpperCase())
          ? `${opt.name}（${modelHint}）`
          : opt.name;
      return {
        id: opt.name,
        label,
        shortLabel: opt.name,
        image: opt.image,
        rows: groupRows,
        enabledRows,
        inStockCount: enabledRows.filter((r) => !r.placeholder).length,
        placeholderCount: enabledRows.filter((r) => r.placeholder).length,
      };
    });
  }
  const mains: string[] = detail?.spec?.mains || [];
  return mains.map((id) => {
    const p = byId.get(id);
    const groupRows = rows.filter((r) => r.main === id);
    const enabledRows = groupRows.filter((r) => r.enabled);
    return {
      id,
      label: productVariantLabel(p,id),
      shortLabel: p?.optionName || p?.name || id,
      image: imageOfProduct(p) || '',
      rows: groupRows,
      enabledRows,
      inStockCount: enabledRows.filter((r) => !r.placeholder).length,
      placeholderCount: enabledRows.filter((r) => r.placeholder).length,
    };
  });
}

export function formatSpecRowTitle(row: any, byId: Map<string, Product>, isMatrix: boolean): string {
  if (isMatrix) {
    const base = (row.options || []).join(' / ');
    return row.placeholder ? `${base}（0库存占位）` : base;
  }
  return [row.main, ...(row.parts || [])].map((id: string) => productVariantLabel(byId.get(id),id)).join(' + ');
}
