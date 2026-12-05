import type {SalesOrder} from './cockpit';
export const validOrder=(o:SalesOrder)=>o.status==='已完成'&&o.refund===0;
export const completedReturn=(o:SalesOrder)=>o.returnCompleted===true||(o.rawReturns||[]).some(r=>r.return_solution===0&&r.status!=='CANCELLED'&&r.logistics_status==='LOGISTICS_DELIVERY_DONE');
export const abnormalOrder=(o:SalesOrder)=>o.status==='已取消'||(o.cancelled||0)>0||(o.refund||0)>0||completedReturn(o);
export function orderMatchesStatus(o:SalesOrder,status?:string){
 if(!status||status==='ALL')return true;
 if(['有效订单','COMPLETED'].includes(status))return validOrder(o);
 if(['退款','REFUNDED'].includes(status))return (o.refund||0)>0;
 if(['退货','已退货','RETURNED'].includes(status))return completedReturn(o);
 if(status==='退货申请')return o.returned;
 if(['异常','ABNORMAL'].includes(status))return abnormalOrder(o);
 if(status==='CANCELLED')return o.status==='已取消';
 return o.status===status;
}
