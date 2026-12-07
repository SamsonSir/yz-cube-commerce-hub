export const marketingFields = {
  adSpend: '站内广告总消耗', bonusUsed: '实际使用赠金', cash: '现金广告费',
  meta: '站外 Meta', commission: '达人佣金', fees: '营销费用',
} as const;
export type MarketingField = keyof typeof marketingFields;
type Shop = {shop: string; currency: string};
type Costs = Shop & Record<MarketingField, number | null>;

export function marketingCoverage(shops: Shop[], costs: Costs[], showCommission=true) {
  // An advertising bill can exist even when the sales report has no orders.
  const currencies = [...new Set([...shops, ...costs].map(s => s.currency))];
  return currencies.map(currency => {
    const amounts = new Map(costs.filter(r => r.currency === currency).map(r => [r.shop, r]));
    const names = [...new Set([...shops.filter(s => s.currency === currency).map(s => s.shop), ...amounts.keys()])];
    const missing = names.map(shop => ({
      shop, fields: (Object.keys(marketingFields) as MarketingField[])
        .filter(field => (showCommission || field!=='commission') && amounts.get(shop)?.[field] == null).map(field => marketingFields[field]),
    })).filter(row => row.fields.length > 0);
    function total(field: MarketingField) {
      const known = names.flatMap(shop => {
        const value = amounts.get(shop)?.[field];
        return value == null ? [] : [value];
      });
      return {amount: known.length ? known.reduce((a,b) => a+b, 0) : null, known: known.length, shops: names.length};
    }
    return {currency, missing, total};
  });
}
