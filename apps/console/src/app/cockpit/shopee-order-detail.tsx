'use client';
import {useCockpitIdentity} from '@/lib/cockpit-access';
import {ProductImage} from './product-image';
import type {ReactNode} from 'react';
import type {Order} from './report-types';
import {money} from './prototype-ui';
import styles from './cockpit.module.css';
export function ShopeeOrderDetail({order}:{order:Order}){
 const showCommission=useCockpitIdentity()?.commission??false;
 const raw=order.rawOrder||{},escrow=order.rawEscrow||{},income=escrow.order_income||{},buyer=escrow.buyer_payment_info||{};
 const time=(n:unknown)=>typeof n==='number'&&n>0?new Date(n*1000).toLocaleString('zh-CN',{hour12:false}):'—';
 const cash=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?money(Math.round(v*100),order.currency):'—';
 const fields=(pairs:[string,ReactNode][])=> <dl className={styles.orderInfo}>{pairs.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'—'}</dd></div>)}</dl>;
 const amounts=(pairs:[string,string][],data:Record<string,unknown>)=>fields(pairs.map(([label,key])=>[label,cash(data[key])]));
 const card=(title:string,children:ReactNode)=><section className={styles.orderCard}><h3>{title}</h3>{children}</section>;
 const finalShipping=income.final_shipping_fee;
 const estimated=raw.estimated_shipping_fee,actual=raw.actual_shipping_fee;
 const verified=raw.actual_shipping_fee_confirmed===true;
 const difference=verified&&typeof estimated==='number'&&estimated>=0&&typeof actual==='number'&&actual>=0
  ?Math.round(actual*100)-Math.round(estimated*100):null;
 const freightComparison=difference===null?(typeof estimated!=='number'?'缺少预估运费':'平台尚未确认实际运费')
  :difference===0?'与预估一致':(difference>0?'高于预估 ':'低于预估 ')+money(Math.abs(difference),order.currency);
 const shippingItems=Array.isArray(raw.item_list)?raw.item_list:[];
 const hasWeights=shippingItems.length>0&&shippingItems.every((item:any)=>Number.isFinite(item.weight)&&item.weight>0&&Number.isInteger(item.model_quantity_purchased)&&item.model_quantity_purchased>0);
 const declaredKg=hasWeights?shippingItems.reduce((sum:number,item:any)=>sum+item.weight*item.model_quantity_purchased,0):null;
 const items=income.items||(Array.isArray(raw.item_list)?raw.item_list:[]);
 return <div className={styles.orderStack}><div className={styles.sectionHead}><strong>{order.shop}</strong><span className="badge">{order.status}</span></div>
 {order.financeError&&<p className="message error">{order.financeError}</p>}
 {card('订单信息',fields([['订单编号',order.id],['买家',String(raw.buyer_username||escrow.buyer_user_name||'—')],['下单时间',time(raw.create_time)],['付款时间',time(raw.pay_time)],['付款方式',String(raw.payment_method||income.buyer_payment_method||'—')],['币种',order.currency]]))}
 {card('商品信息',<div className="table-scroll"><table className={styles.table}><thead><tr><th>商品 / 规格</th><th>数量</th><th>商品单价</th><th>商品小计</th></tr></thead><tbody>{items.map((i:any,index:number)=>{const qty=i.quantity_purchased??i.model_quantity_purchased;const original=(raw.item_list as any[]|undefined)?.find(p=>p.item_id===i.item_id&&p.model_id===i.model_id),unit=original?.model_discounted_price??i.model_discounted_price,total=i.discounted_price??(typeof unit==='number'&&typeof qty==='number'?unit*qty:undefined);return <tr key={index}><td className={styles.name}><div className={styles.productRow}><ProductImage src={original?.image_info?.image_url||i.image_info?.image_url} name={i.item_name||String(i.item_id)} size={64}/><div><strong>{i.item_name||i.item_id}</strong><small>{i.model_name||'—'}</small><small>商品 SKU：{i.model_sku||i.item_sku||'—'}</small></div></div></td><td>{qty??'—'}</td><td>{cash(unit)}</td><td>{cash(total)}</td></tr>;})}</tbody></table>{!items.length&&<p className="muted">平台暂未返回商品明细。</p>}</div>)}
 {card('买家付款信息',amounts([['商品总额','merchant_subtotal'],['卖家优惠券','seller_voucher'],['Shopee 优惠券','shopee_voucher'],['Shopee 币折抵','shopee_coins_redeemed'],['买家支付运费','shipping_fee'],['买家付款总额','buyer_total_amount']],Object.keys(buyer).length?buyer:{buyer_total_amount:raw.total_amount}))}
 {card('订单收入',<>{!escrow.order_income&&<p className="muted">暂未取得平台结算账单。</p>}{amounts([['订单收入','escrow_amount'],['调整金额','total_adjustment_amount'],['调整后订单收入','escrow_amount_after_adjustment']],income)}</>)}
 {card('运费明细',<>{fields([[finalShipping>0?'运费结算返还':'卖家承担运费（结算）',typeof finalShipping==='number'?cash(Math.abs(finalShipping)):'平台尚未返回结算运费'],['平台运费对比',freightComparison],['平台预估运费',cash(estimated)],['平台确认实际运费',verified?cash(actual):'待确认'],['订单商品重量合计',declaredKg==null?'缺少商品重量或数量':Number(declaredKg.toFixed(3))+' kg'],['平台计费重量',typeof raw.order_chargeable_weight_gram==='number'&&raw.order_chargeable_weight_gram>0?(raw.order_chargeable_weight_gram/1000)+' kg':income.order_chargeable_weight>0?String(income.order_chargeable_weight)+'（平台原值，单位未注明）':'平台尚未提供']])}<details><summary>核对商品包装尺寸与物流</summary>
 <p className="muted">以下是商品当前设置的长 × 宽 × 高。核对尺寸请与发货包裹的实测值对照。</p>
 {order.currentPackageSizes?.length?fields(order.currentPackageSizes.map(p=>[p.name,p.cm?p.cm.join(' × ')+' cm':'未取得包装尺寸'])):<p className="muted">暂无商品包装尺寸记录</p>}
{fields([['物流渠道',String(raw.shipping_carrier||'—')],['物流单号',String(raw.tracking_number||'—')]])}{amounts([['买家支付运费','buyer_paid_shipping_fee'],['实际运费','actual_shipping_fee'],['Shopee 运费补贴','shopee_shipping_rebate'],['卖家运费折扣','seller_shipping_discount'],['退货运费','reverse_shipping_fee']],income)}</details></>)}
 {card('平台费用明细',amounts([['佣金','commission_fee'],['服务费','service_fee'],['交易手续费','seller_transaction_fee'],...(showCommission?[['联盟营销佣金（AMS）','order_ams_commission_fee'] as [string,string]]:[]),['税费','escrow_tax']],income))}
 {card('退款 / 退货信息',<>{order.rawReturns?.length?order.rawReturns.map((r:any)=><div key={r.return_sn} className={styles.returnRecord}>{fields([['申请编号',r.return_sn],['退款状态',({ACCEPTED:'已接受',CANCELLED:'已撤销',PROCESSING:'处理中',REQUESTED:'已申请',JUDGING:'平台审核中',CLOSED:'已关闭',SELLER_DISPUTE:'卖家争议中'} as Record<string,string>)[r.status]||r.status],['退款方式',r.return_solution===0?'退货退款':r.return_solution===1?'仅退款':'—'],['退货物流',({LOGISTICS_DELIVERY_DONE:'已送达',LOGISTICS_PICKUP_DONE:'已揽收',LOGISTICS_PENDING_ARRANGE:'待安排',LOGISTICS_REQUEST_CANCELED:'已撤销'} as Record<string,string>)[r.logistics_status]||r.logistics_status||'—'],['买家退款金额',cash(r.refund_amount)],['折扣前金额',cash(r.amount_before_discount)],['退款原因',r.text_reason||r.reason||'—']])}</div>):<p className="muted">{order.returnsComplete?'平台未返回关联退款申请。':'暂未取得完整退款记录。'}</p>}{income.order_adjustment?.length>0&&<details className={styles.help}><summary>订单结算调整</summary>{income.order_adjustment.map((a:any,i:number)=><p key={i}>{time(a.date)} · {a.adjustment_reason==='Return Refund Adjustment After Order Completed'?'订单完成后的退货退款调整':a.adjustment_reason} · {cash(a.amount)}</p>)}</details>}</>)}
 </div>;
}
