export function priorityLabel(severity?:string){
 return severity==='P0'?'高':severity==='P2'?'低':'中';
}
export const priorityGuide='高：花费达到提醒上限或广告回报低于目标。中：广告回报短时降幅超过阈值。低：仅花费增速超过阈值。';
export function alertTime(alert:{triggeredAt?:string;date:string}){
 return alert.triggeredAt?new Date(alert.triggeredAt).toLocaleString('zh-CN',{hour12:false}):alert.date;
}
