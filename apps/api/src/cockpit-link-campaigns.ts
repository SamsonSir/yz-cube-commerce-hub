import { fail } from './cockpit-catalog';
import { readMarketing, validateMarketingPlan, type MarketingPlan } from './cockpit-marketing-platform';
import type { Platform } from './cockpit-publish-platform';
import type { StoreSettings } from './cockpit-phase-settings';
import type { Voucher } from './cockpit-commerce-types';
import type { Pricing, PhaseRow } from './cockpit-phase-price';
import { measureCampaign, type MarketingLink } from './cockpit-marketing-metrics';

export function inheritedCampaigns(c: StoreSettings): MarketingPlan[] {
  if (c.defaultPromotion.mode === 'original') return [];
  const discount = c.discounts.find(v => v.id === c.defaultPromotion.discountId);
  const voucher = c.coupons.find(v => v.id === c.defaultPromotion.voucherId);
  const plans: MarketingPlan[] = [];
  // Plans already created on the platform are referred to by their platform ID; local plans keep a negative ID.
  if (discount) plans.push({ kind:'discount', id:discount.platformId ?? discount.id, name:discount.name, start:discount.start, end:discount.end });
  if (voucher) plans.push({
    kind:'voucher', id:voucher.platformId ?? voucher.id, name:voucher.name, start:voucher.start, end:voucher.end,
    scope:'product', quantity:voucher.quantity,
    voucher:{minimum:voucher.minimum,amount:voucher.amount,cap:voucher.cap,percent:voucher.percent},
  });
  return plans;
}

export async function readSelection(input: unknown, config: StoreSettings, platform: Platform): Promise<MarketingPlan[]> {
  if (!Array.isArray(input) || input.length > 4) return fail('请选择最多四类活动');
  const kinds = new Set<string>();
  const result: MarketingPlan[] = [];
  for (const plan of input as MarketingPlan[]) {
    if (!plan || !['discount','voucher','gift','addon'].includes(plan.kind) || kinds.has(plan.kind))
      return fail('同一类活动只能选择一个');
    kinds.add(plan.kind);
    if (plan.id !== undefined && plan.id < 0) {
      const local = inheritedCampaigns(config).find(p => p.kind === plan.kind && p.id === plan.id);
      if (!local) return fail('默认活动已更新，请重新选择');
      result.push(local);
      continue;
    }
    validateMarketingPlan(plan);
    if (plan.id) {
      const a = await readMarketing(platform, plan.kind, plan.id);
      if (a.ended || a.disabledReason) return fail(a.disabledReason || '活动已结束');
      if (a.kind === 'voucher' && a.scope !== 'product') return fail('全店券自动生效，请选择商品券');
      result.push({kind:a.kind,id:a.id,name:a.name,start:a.start,end:a.end,voucher:a.voucher,
        scope:a.scope,quantity:a.quantity,minimum:a.minimum,giftCount:a.giftCount,limit:a.limit,sub:a.subs[0]});
    } else {
      if (plan.kind === 'voucher' && plan.scope !== 'product') return fail('新上架链接请选择商品券');
      result.push(plan);
    }
  }
  return result;
}

// Project the selected terms onto the same pricing inputs used by the workbench.
// Zero is local to this calculation; only read-back platform IDs go into receipts.
export function linkConfig(config: StoreSettings, selection?: MarketingPlan[]): StoreSettings {
  if (!selection) return config;
  const d = selection.find(p => p.kind === 'discount'), v = selection.find(p => p.kind === 'voucher');
  const discounts = [...config.discounts], coupons = [...config.coupons];
  if (d && !discounts.some(row => row.id === d.id))
    discounts.push({id:d.id ?? 0,name:d.name!,start:d.start!,end:d.end!});
  if (v && !coupons.some(row => row.id === v.id)) {
    const terms = v.voucher!;
    coupons.push({id:v.id ?? 0,name:v.name!,start:v.start!,end:v.end!,scope:'group',...terms,quantity:v.quantity!});
  }
  return {...config, discounts, coupons, defaultPromotion:{
    mode: selection.length ? 'auto' : 'original',discountId:d ? d.id ?? 0 : null,voucherId:v ? v.id ?? 0 : null,
  }};
}

// The editor's activity step: the same price-table margins as the marketing page, for a draft
// whose models have no platform IDs yet. Gift costs come from the costing kept with the selection.
export function linkEstimate(name: string, rows: PhaseRow[], selection: MarketingPlan[], shopVouchers: Voucher[], pricing: Pricing) {
  const draft: MarketingLink = {id:'draft',name,itemId:0,groupId:'',groupName:'',category:'',models:rows.filter(r => r.enabled).map(r => ({
    sku:r.sku,name:r.options.join(' / '),modelId:0,original:r.original,promo:r.promo,cost:r.cost,packFee:r.packFee,fee:r.fee,fx:pricing.fx,
  }))};
  const subs: MarketingLink[] = selection.flatMap(p => p.sub ? [{id:'sub',name:p.sub.name ?? '',itemId:p.sub.itemId,groupId:'',groupName:'',category:'',
    models:[{sku:p.sub.sku ?? '',name:p.sub.name ?? String(p.sub.itemId),modelId:p.sub.modelId,original:0,promo:0,cost:p.sub.cost ?? null,
      packFee:p.sub.packFee ?? null,fee:p.sub.fee ?? (pricing.mode === 'no_comm' ? .146 : .231),fx:pricing.fx}]}] : []);
  return {...measureCampaign([draft], () => selection, subs, shopVouchers, pricing.floor), conflicts: [] as string[]};
}
