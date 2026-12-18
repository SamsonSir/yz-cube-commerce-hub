import type {RefundProduct} from './report-types';
export const refundReasonLabels:Record<string,string>={
 NOT_RECEIPT:'未收到商品',NOT_RECEIVED:'未收到商品',WRONG_ITEM_SENT:'寄错商品',MISSING_PART:'商品缺件',ITEM_MISSING:'缺少商品',
 MALFUNCTION:'商品无法正常使用',NOT_AS_EXPECTED:'商品不符合预期',COUNTERFEIT:'疑似假货',EXPIRED_PRODUCT:'商品过期',
 DAMAGED:'商品损坏',ITEM_DAMAGED:'商品损坏',DAMAGED_ITEM:'商品损坏',DEFECTIVE_ITEM:'商品有缺陷',
 WRONG_ITEM:'寄错商品',MISSING_ITEM:'商品缺件',ITEM_NOT_RECEIVED:'未收到商品',NON_RECEIPT:'未收到商品',
 NOT_AS_DESCRIBED:'商品与描述不符',ITEM_NOT_AS_DESCRIBED:'商品与描述不符',CHANGE_OF_MIND:'买家改变主意',
 LOST_IN_TRANSIT:'运输途中丢失',NO_REASON:'未说明原因',OTHERS:'其他原因',OTHER:'其他原因'
};
const buyerReasonTranslations: [RegExp,string][]=[
 [/^no solar cctv,? only small parcel which i didn['’]t order[.!]?$/i,'没有收到太阳能监控摄像头，只收到一个我没订过的小包裹。'],
 [/^solar panel is total?ly damage[d]?[,. ]+better i refund all[.!]?$/i,'太阳能板完全损坏了，我希望全额退款。'],
];
export function refundReason(reason?:string|null){
 return reason?.split('；').map(part=>{
  const raw=part.trim();
  if(!raw)return '';
  const label=refundReasonLabels[raw.toUpperCase().replace(/[ -]+/g,'_')];
  if(label)return label;
  return buyerReasonTranslations.find(([pattern])=>pattern.test(raw))?.[1]||raw;
 }).filter(Boolean).join('；')||'平台未提供原因';
}

export function filterRefundProducts(products:RefundProduct[],query:string){
 const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
 if(!words.length)return products;
 return products.filter(p=>p.refundOrders.some(o=>{
  const text=[o.reason,refundReason(o.reason)].join(' ').toLowerCase();
  return words.every(word=>text.includes(word));
 }));
}
