import {minor} from './cockpit-money';
type Result={refund:number|null;issue:string|null;basis:string};
const afterReason='Return Refund Adjustment After Order Completed';
/** Return goods, buyer refund and seller cash adjustment are distinct amounts. */
function allocateGoods(items:any[],returns:any[],gross:number){
 const goods=new Map<string,{quantity:number;price:number}>();
 for(const item of items){const key=String(item.item_id)+':'+String(item.model_id??0),quantity=item.quantity_purchased,price=minor(item.discounted_price);
  if(!Number.isSafeInteger(quantity)||quantity<=0||price===null||price<0)return null;
  const prior=goods.get(key);goods.set(key,{quantity:quantity+(prior?.quantity||0),price:price+(prior?.price||0)});
 }
 if(!goods.size||[...goods.values()].reduce((n,g)=>n+g.price,0)!==gross)return null;
 const quantities=new Map<string,number>();let amount=0;
 for(const r of returns){
  if(r.is_refund_amount_adjusted===true||r.activity?.length||!Array.isArray(r.item)||!r.item.length)return null;
  for(const item of r.item){const key=String(item.item_id)+':'+String(item.model_id??0),g=goods.get(key),qty=item.amount;
   if(!g||!Number.isSafeInteger(qty)||qty<=0)return null;
   const total=(quantities.get(key)||0)+qty;if(total>g.quantity)return null;quantities.set(key,total);
   // Refuse an inferred cents allocation when the source cannot split a partial quantity exactly.
   if(qty!==g.quantity&&g.price%g.quantity!==0)return null;
   amount+=g.price*qty/g.quantity;
  }
 }
 return Number.isSafeInteger(amount)?amount:null;
}
export function goodsRefund(income:any,returns:any[],currency:string):Result{
 const gross=minor(income?.original_cost_of_goods_sold),current=minor(income?.cost_of_goods_sold);
 const unknown=(issue:string):Result=>({refund:null,issue,basis:'待核对'});
 if(gross===null||current===null||current<0||current>gross)return unknown('平台商品销售金额不完整或不一致');
 const before=gross-current,adjustments=Array.isArray(income.order_adjustment)?income.order_adjustment.filter((a:any)=>a.amount!==0):[],total=minor(income.total_adjustment_amount)??0;
 if(!adjustments.length&&total===0)return {refund:before,issue:null,basis:'结算商品金额差'};
 // Lost-parcel compensation reimburses the seller separately from the goods refund.
 if(gross>0&&current===0&&minor(income.seller_return_refund)===-gross&&
    adjustments.length===1&&adjustments[0].adjustment_reason==='Compensation as Parcel was Lost'&&
    adjustments[0].currency===currency&&total>0&&minor(adjustments[0].amount)===total&&
    returns.length===1&&returns[0].status==='ACCEPTED'&&returns[0].return_refund_type==='RRBOC'&&
    returns[0].reason==='NOT_RECEIPT'){
  return {refund:gross,issue:null,basis:'商品已全额退款，丢件赔偿另计'};
 }
 if(!adjustments.length||adjustments.some((a:any)=>a.adjustment_reason!==afterReason||minor(a.amount)===null||a.amount>=0||a.currency!==currency))return unknown('存在事后结算调整，需核对调整归属');
 if(adjustments.reduce((n:number,a:any)=>n+(minor(a.amount)??0),0)!==total)return unknown('订单调整明细与调整合计不一致');
 const unique=[...new Map(returns.map(r=>[r.return_sn,r])).values()],accepted=unique.filter(r=>r.status==='ACCEPTED'),after=accepted.filter(r=>r.return_refund_type==='RRAOC'),prior=accepted.filter(r=>r.return_refund_type==='RRBOC');
 if(after.length!==adjustments.length||!after.length)return unknown('完成后退款与已入账调整尚未一一对应');
 const postGoods=allocateGoods(income.items||[],after,gross);
 if(postGoods===null)return unknown('完成后退款的商品或数量无法精确对应原订单');
 if(before>0&&allocateGoods(income.items||[],prior,gross)!==before)return unknown('退款前后的商品扣除范围尚未核对完整');
 if(allocateGoods(income.items||[],[...prior,...after],gross)!==before+postGoods||before+postGoods>gross)return unknown('多次退款存在重叠或金额未核对完整');
 return {refund:before+postGoods,issue:null,basis:'结算商品金额差及已入账的完成后退货商品'};
}
