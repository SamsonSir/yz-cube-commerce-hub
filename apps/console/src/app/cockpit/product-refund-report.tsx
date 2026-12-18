'use client';
import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Dialog} from '@/components/dialog';
import {ProductImage} from './product-image';
import {money,percent} from './prototype-ui';
import type {Order,RefundProduct} from './report-types';
import styles from './cockpit.module.css';

import {refundReason,refundReasonLabels} from './refund-filter';
export function productRefundReasons(product:RefundProduct){
 return (product.refundOrders??[]).map(order=>order.id+'：'+refundReason(order.reason)).join('\n');
}
function RefundReasonCell({product}:{product:RefundProduct}){
 const orders=product.refundOrders??[], id=useId();
 const closeTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const [position,setPosition]=useState<{left:number;top:number;above:boolean}|null>(null);
 useEffect(()=>{
  if(!position)return;
  const close=(e:Event)=>{if(e.target instanceof Node&&document.getElementById(id)?.contains(e.target))return;setPosition(null);};
  window.addEventListener('scroll',close,true);
  window.addEventListener('resize',close);
  return()=>{window.removeEventListener('scroll',close,true);window.removeEventListener('resize',close);};
 },[id,position]);
 useEffect(()=>()=>clearTimeout(closeTimer.current),[]);
 if(!orders.length)return <>{product.refundCount>0?'平台未提供原因':'—'}</>;
 function dismiss(){closeTimer.current=setTimeout(()=>setPosition(null),150);}
 function show(button:HTMLButtonElement){
  clearTimeout(closeTimer.current);
  const bounds=button.getBoundingClientRect(),above=window.innerHeight-bounds.bottom<250;
  setPosition({left:Math.max(8,Math.min(bounds.left,window.innerWidth-368)),top:above?bounds.top:bounds.bottom,above});
 }
 const first=refundReason(orders[0].reason);
 const preview=first===orders[0].reason&&/[a-z]{3}/i.test(first)&&!/[\u3400-\u9fff]/.test(first)?'买家补充说明':first;
 return <span className={styles.refundReason}>
  <button type="button" aria-describedby={position?id:undefined} onMouseEnter={e=>show(e.currentTarget)}
   onMouseLeave={dismiss} onFocus={e=>show(e.currentTarget)} onBlur={()=>setPosition(null)}
   onClick={e=>show(e.currentTarget)} onKeyDown={e=>{if(e.key==='Escape')setPosition(null)}}>
   <span>{preview}</span>{orders.length>1&&<small>共 {orders.length} 单</small>}
  </button>
  {position&&createPortal(<div id={id} role="tooltip" className={styles.refundReasonTooltip} onMouseEnter={()=>clearTimeout(closeTimer.current)} onMouseLeave={dismiss}
   style={{left:position.left,top:position.top,transform:position.above?'translateY(-100%)':undefined}}>
   <ul>{orders.map(order=>{
    const reason=refundReason(order.reason);
    return <li key={order.id}><strong>{order.id}</strong><div>{reason}</div>
     {order.reason&&reason!==order.reason&&!refundReasonLabels[order.reason.trim().toUpperCase().replace(/[ -]+/g,'_')]&&<small>{order.reason}</small>}</li>;
   })}</ul>
  </div>,document.body)}
 </span>;
}

const productKey=(p:RefundProduct)=>JSON.stringify([p.connectionId||p.shop,p.currency,p.id]);
type Props={
 products:RefundProduct[]; visible:RefundProduct[]; header:ReactNode;
 period?:{from:string;to:string}; complete:boolean; restricted:boolean;
 openOrder:(order:Pick<Order,'id'|'shop'|'connectionId'>,button:HTMLButtonElement)=>void;
};

export function ProductRefundReport({products,visible,header,period,complete,restricted,openOrder}:Props){
 const [selection,setSelection]=useState<string|null>(null);
 useEffect(()=>{
  const restore=()=>setSelection(history.state?.refundProduct??null);
  window.addEventListener('popstate',restore);
  return ()=>window.removeEventListener('popstate',restore);
 },[]);
 const selected=selection&&products.find(p=>productKey(p)===selection);
 function show(product:RefundProduct,button:HTMLButtonElement){
  const key=productKey(product);
  button.focus({preventScroll:true});
  history.pushState({...history.state,refundProduct:key},'');
  setSelection(key);
 }
 function close(){
  setSelection(null);
  if(selection&&history.state?.refundProduct===selection)history.back();
 }
 if(restricted)return <p className={styles.empty}>当前成员没有销售数据查看权限</p>;
 if(!products.length)return <p className={styles.empty}>{complete?'所选范围没有商品订单记录':'商品订单记录尚未齐全'}</p>;
 const unconfirmed=products.some(p=>p.pendingCount>0||p.refundCount==null);
 return <>
  {period&&<p className={styles.inlineNote}>上期 {period.from} 至 {period.to} · 退款率按含该商品的订单计算</p>}
  {!products.some(p=>p.refundCount>0)&&<p className={styles.inlineNote}>
   {complete?'该时段没有已确认的商品退款。':'已取得的订单中没有已确认的商品退款。'}{unconfirmed&&'部分订单的退款情况仍待核对。'}
  </p>}
  <div className="table-scroll"><table className={styles.table}>
   <thead><tr>{header}</tr></thead>
   <tbody>{visible.map(p=><tr key={productKey(p)}>
    <td className={styles.orderProducts}><div className={styles.productRow}>
     <ProductImage src={p.image} name={p.name}/><div><span>{p.name}</span><small>{p.id}</small></div>
    </div></td>
    <td>{p.shop}</td><td>{p.count}</td>
    <td>{p.refundCount>0&&p.refundOrders?.length
     ?<button type="button" className={styles.link} aria-label={`查看${p.name}的${p.refundCount}笔退款订单`} onClick={e=>show(p,e.currentTarget)}>{p.refundCount} 单</button>
     :p.refundCount??'—'}
     {p.pendingCount>0&&<small>另有 {p.pendingCount} 单待核</small>}
    </td>
    <td><RefundReasonCell product={p}/></td>
    <td>{p.rate==null?(p.count?'本期记录待核':'本期无订单'):percent(p.rate)}</td>
    <td>{p.priorRate==null?p.priorStatus||'暂无对比':percent(p.priorRate)}{p.priorRate!=null&&<small>{p.priorRefundCount} 笔退款 / {p.priorCount} 笔订单</small>}</td>
    <td>{p.change==null?'—':(p.change>0?'+':'')+(p.change*100).toFixed(2)}</td>
   </tr>)}</tbody>
  </table></div>
  {selected&&<Dialog title="已确认退款订单" className={styles.orderDrawer} onClose={close}>
   <div className={styles.drawerBody}>
    <div className={styles.productRow}><ProductImage src={selected.image} name={selected.name}/><div>
     <strong>{selected.name}</strong><small>{selected.shop} · {selected.id}</small>
    </div></div>
    <div className="table-scroll"><table className={styles.table}>
     <thead><tr><th>订单编号</th><th>订单退款金额</th><th>退款原因</th></tr></thead>
     <tbody>{selected.refundOrders.map(order=><tr key={order.id}>
      <td><button type="button" className={styles.link} data-order-key={(selected.connectionId||selected.shop)+':'+order.id} data-action="refund-detail" onClick={e=>openOrder({id:order.id,shop:selected.shop,connectionId:selected.connectionId},e.currentTarget)}>{order.id}</button></td>
      <td>{money(order.refund,selected.currency)}</td><td>{refundReason(order.reason)}</td>
     </tr>)}</tbody>
    </table></div>
   </div>
  </Dialog>}
 </>;
}
