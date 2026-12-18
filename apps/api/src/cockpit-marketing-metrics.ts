import type { SalesOrder } from './cockpit';
import type { MarketingPlan } from './cockpit-marketing-platform';
import { afterVoucher } from './cockpit-publish-matrix';
import type { Voucher } from './cockpit-commerce-types';

export type MarketingModel = {
  sku: string; name: string; modelId: number; original: number; promo: number;
  cost: number | null; packFee: number | null; fee: number; fx: number;
  image?: string;
  accessoryCode?: string;
};
export type MarketingLink = {
  id: string; name: string; itemId: number; groupId: string; groupName: string;
  category: string; models: MarketingModel[];
  /** The listing's cover on Shopee, so operators can tell listings apart at a glance. */
  image?: string;
};
export const modelRef = (item: number, model: number) => item + '/' + model;
const marginAt = (model: MarketingModel, price: number, extra = 0) =>
  model.cost == null || model.packFee == null || price <= 0 ? null :
    100 * (1 - model.fee - ((model.cost + model.packFee) * model.fx + extra) / price);

export function measureCampaign(links: MarketingLink[], plansFor: (link:MarketingLink) => MarketingPlan[],
  inventory: MarketingLink[], shopVouchers: Voucher[], floor: number, prices: Record<string,number> = {}) {
  const models = new Map(inventory.flatMap(link => link.models.map(m => [modelRef(link.itemId,m.modelId), m] as const)));
  const addOns = new Map<string,{name:string;price:number;margin:number|null}>();
  const rows = links.flatMap(link => {
    const plans = plansFor(link);
    const discount = plans.some(p => p.kind === 'discount');
    const vouchers = [...shopVouchers,...plans.flatMap(p => p.kind === 'voucher' && p.voucher ? [p.voucher] : [])];
    const gift = plans.find(p => p.kind === 'gift');
    const giftModel = gift?.sub && models.get(modelRef(gift.sub.itemId,gift.sub.modelId));
    for (const p of plans.filter(v => v.kind === 'addon' && v.sub)) {
      const sub = p.sub!, key = modelRef(sub.itemId,sub.modelId), model = models.get(key);
      addOns.set(key,{name:model?.name || key,price:sub.price,margin:model ? marginAt(model,sub.price) : null});
    }
    return link.models.map(model => {
      const promo = discount ? prices[modelRef(link.itemId,model.modelId)] ?? prices[model.sku] ?? model.promo : model.original;
      const final = Math.min(promo,...vouchers.map(v => afterVoucher(promo,v)));
      const margin = marginAt(model,promo), marginAfter = marginAt(model,final);
      const qualifies = gift && promo >= (gift.minimum ?? 0);
      const giftCost = !qualifies ? 0 : giftModel?.cost == null ? null : giftModel.cost * giftModel.fx * (gift.giftCount ?? 1);
      const marginGift = giftCost === null ? null : marginAt(model,final,giftCost);
      return {linkId:link.id,name:link.name,sku:model.sku, modelId:model.modelId, itemId:link.itemId,variant:model.name,
        original:model.original,promo,final,margin,marginAfter,marginGift,
        belowFloor:marginGift !== null && marginGift < floor,loss:marginGift !== null && marginGift < 0,
        concession:giftCost === null ? null : model.original-final+giftCost};
    });
  });
  return {rows,addOns:[...addOns.values()],summary:{links:links.length,models:rows.length,
    belowFloor:rows.filter(r=>r.belowFloor).length,loss:rows.filter(r=>r.loss).length,
    averageConcession:rows.some(r=>r.concession===null) || !rows.length ? null : rows.reduce((a,r)=>a+r.concession!,0)/rows.length}};
}

export function campaignPeriods(start:number,end:number,now=Math.floor(Date.now()/1000)) {
  const until = Math.min(now,end);
  if (until <= start) return null;
  return {during:{from:start,to:until},before:{from:2*start-until,to:start}};
}
export function campaignEffect(orders:SalesOrder[], members:number[]|null, links:MarketingLink[],
  period:{from:number;to:number}) {
  const ids = members && new Set(members);
  const lookup = new Map(links.flatMap(l=>l.models.map(m=>[modelRef(l.itemId,m.modelId),m] as const)));
  const missing = new Set<string>(), seen = new Set<string>();
  let gmv = 0, profit = 0, covered = 0;
  for(const order of orders) {
    const time=Number(order.rawOrder?.create_time);
    if(!Number.isFinite(time) || time < period.from || time >= period.to ||
      order.status === '已取消' || ['CANCELLED','UNPAID','IN_CANCEL'].includes(String(order.rawOrder?.order_status))) continue;
    for(const item of Array.isArray(order.rawOrder?.item_list) ? order.rawOrder.item_list : []) {
      if(ids && !ids.has(item.item_id)) continue;
      const qty=Number(item.model_quantity_purchased ?? item.quantity_purchased);
      const price=Number(item.model_discounted_price ?? item.discounted_price ?? item.model_original_price);
      if(!(qty > 0) || !Number.isFinite(price) || price < 0) continue;
      const key=modelRef(item.item_id,item.model_id||0), model=lookup.get(key);
      seen.add(order.id);
      gmv+=price*qty;
      if(!model || model.cost===null || model.packFee===null) missing.add(item.model_sku || item.item_sku || key);
      else { profit+=qty*(price*(1-model.fee)-(model.cost+model.packFee)*model.fx); covered+=price*qty; }
    }
  }
  // Margin over the sales whose models have price-table costs; coverage says how much of GMV that is.
  return {...period,gmv,orders:seen.size,margin:covered ? profit/covered*100 : null,coverage:gmv ? covered/gmv : null,missingCosts:[...missing]};
}
