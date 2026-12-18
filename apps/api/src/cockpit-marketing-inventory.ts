import type {Commerce} from './cockpit-commerce';
import {inventory} from './cockpit-optimization-source';
import {fail} from './cockpit-catalog';
import {quoteKey} from './cockpit-phase-price';
import type {MarketingLink, MarketingModel} from './cockpit-marketing-metrics';
import type {Data} from './cockpit-publish-platform';
import {savedSkuMap, skuMappingFor, type SkuMapping} from './cockpit-sku-map';

type Detail = ReturnType<Commerce['links']['detail']>;
export function draftCandidate(detail:Detail, fx:number):MarketingLink {
  return {id:detail.id,name:detail.name,itemId:detail.itemId ?? 0,image:detail.review.hero?.image || undefined,groupId:detail.groupId,groupName:detail.group.name,
    category:detail.review.category.path || '',models:detail.grid.rows.filter(r=>r.enabled).map(r=>({
      modelId:detail.receipts?.models?.find(m=>m.sku===r.sku)?.modelId ?? 0,sku:r.sku,name:r.options.join(' / '),
      image:r.image, promo:r.promo,original:r.original,cost:r.cost,packFee:r.packFee,fee:r.fee,fx,
    }))};
}
type CatalogProduct = ReturnType<Commerce['catalog']['products']>[number];
// Words in older listings' model SKUs that mean "the camera itself, nothing added".
const nothing = /^(?:no(?: card)?|none|only(?: cctv| dash ?cam| camera)?|olny dash cam|camera(?: only)?|dash ?cam|cctv)$/i;
/**
 * Price-table components of a live model SKU. Listings made here use catalog codes joined by "+".
 * Older listings use "<host code>+<option>+<option>": memory cards are recognised by capacity;
 * any other option (cable, UPS…) is left unknown so its margin shows as missing cost.
 */
export function skuParts(sku:string, bySku:Map<string,CatalogProduct>, products:CatalogProduct[], confirmed?:Map<string,SkuMapping>, scope?:{itemId:number;modelId:number}):CatalogProduct[] {
  // The operator's confirmed match wins; an empty one means the goods are not in the catalog.
  const mapped=confirmed && skuMappingFor(confirmed,sku,scope);
  if (mapped?.status==='confirmed') {
    if (mapped.missing?.length) return [];
    const parts=mapped.ids.map(id=>bySku.get(id));
    return parts.every(p=>p!==undefined) ? parts as CatalogProduct[] : [];
  }
  const tokens=sku.split('+').map(t=>t.trim()).filter(Boolean);
  const exact=tokens.map(k=>bySku.get(k));
  if (tokens.length && exact.every(p=>p!==undefined)) return exact as CatalogProduct[];
  const host=bySku.get(tokens[0] ?? '');
  if (!host || host.role!=='主商品') return [];
  const parts=[host];
  for (const token of tokens.slice(1)) {
    if (nothing.test(token)) continue;
    const size=/^(\d+)\s*GB(?:\s*SD)?$/i.exec(token)?.[1];
    const card=size && products.find(p=>p.role==='配件' && p.cost!=null && new RegExp('^'+size+'\\s*GB','i').test(p.optionName || p.name));
    if (!card) return [];
    parts.push(card);
  }
  return parts;
}
export async function marketingInventory(s:Commerce) {
  const platform=s.platform(), local=new Map(s.links.liveDetails().map(l=>[l.itemId,l]));
  const catalog=s.catalog, products=catalog.products(), settings=s.settings.read();
  const bySku=new Map(products.flatMap(p=>[p.code,p.merchantCode].filter((k):k is string=>!!k).map(k=>[k,p] as const)));
  const quotes=new Map(catalog.quotes().map(q=>[quoteKey(q.ids),q]));
  const mapped=savedSkuMap(s.db,s.shop);
  const items=await inventory(platform), links:MarketingLink[]=[];
  const live=s.settings.liveGroups(items.filter(item=>!local.has(item.id)));
  const groupNames=new Map(s.settings.read().groups.map(g=>[g.id,g.name]));
  for(const item of items) {
    const detail=local.get(item.id);
    const previous=detail ? draftCandidate(detail,settings.pricing.fx) : undefined;
    const response=item.hasModel===false ? {model:[]} : await platform.get('product/get_model_list',{item_id:item.id});
    if(!Array.isArray(response.model) && (item.hasModel || previous?.models.length)) fail('在售规格清单未读全');
    const raw:Data[]=response.model?.length ? response.model : [{model_id:0,model_sku:item.sku,original_price:item.original??item.price}];
    const models:MarketingModel[]=raw.map(r=>{
      const saved=previous?.models.find(m=>m.modelId===r.model_id || (r.model_sku && m.sku===r.model_sku));
      const sku=String(r.model_sku || item.sku || '');
      const known=skuParts(sku,bySku,products,mapped,{itemId:item.id,modelId:r.model_id});
      const host=known[0], q=known.length ? quotes.get(quoteKey(known.map(p=>p!.code))) : undefined;
      const original=Number(r.price_info?.[0]?.original_price ?? r.original_price ?? saved?.original ?? item.original ?? item.price);
      if(!Number.isFinite(original) || original<=0 || !Number.isSafeInteger(r.model_id)) fail('在售规格原价或编号未读全');
      const option = response.standardise_tier_variation?.[0]?.variation_option_list?.[r.tier_index?.[0]]
        ?? response.tier_variation?.[0]?.option_list?.[r.tier_index?.[0]];
      const imageId = r.image?.image_id || r.image_id || option?.image?.image_id || option?.image_id;
      const imageBase = /^https:\/\/[^/]+\/file\//.exec(item.urls[0] ?? '')?.[0];
      const image = r.image?.image_url || r.image_url || option?.image?.image_url || option?.image_url ||
        (imageBase && typeof imageId==='string' && /^[\w-]+$/.test(imageId) ? imageBase+imageId : undefined) || saved?.image;
      return {sku,image,name:String(r.model_name || saved?.name || host?.name || item.title),modelId:r.model_id,original,
        promo:saved?.promo ?? (settings.pricing.mode==='normal' ? q?.normal : q?.no_comm) ?? host?.storePrices?.[settings.pricing.mode] ?? original,
        cost:q?.cost ?? (known.length && known.every(p=>p!.cost!=null) ? known.reduce((v,p)=>v+p!.cost!,0) : saved?.cost ?? null),
        fee:q?.figures?.[settings.pricing.mode]?.feeRate ?? saved?.fee ?? (settings.pricing.mode === 'no_comm' ? .146 : /行车记录仪|门锁/.test(host?.category ?? '') ? .251 : .231),
        fx:settings.pricing.fx,packFee:q?.packFee ?? host?.packFee ?? saved?.packFee ?? null,
        accessoryCode:known.length===1 && host?.role==='配件' ? host.code : undefined};
    });
    links.push({id:detail?.id ?? 'shopee-'+item.id,itemId:item.id,name:detail?.name || item.title,image:item.urls[0] || previous?.image,
      category:previous?.category || bySku.get(item.sku)?.category || item.category,groupId:detail?.groupId || live.get(item.id) || '',groupName:detail?.group.name || groupNames.get(live.get(item.id) ?? '') || '未分组',models});
  }
  return links;
}
