type Group={id:string;name:string;shops:string[]};
type Account={role:string;enabled:boolean;shops:string[];groupManager?:boolean;shopGroups?:string[]};
export function accessSources(member:Account,id:string,groups:Group[]){
 if(!member.enabled)return [];
 if(member.role==='admin')return ['全部店铺'];
 const sources=groups.filter(g=>member.shopGroups?.includes(g.id)&&g.shops.includes(id)).map(g=>'店铺组 · '+g.name);
 if(!member.groupManager&&member.shops.includes(id))sources.unshift('直接授权');
 return sources;
}
export function shopLink(shop:string){
 return '/cockpit/shops?shopId='+encodeURIComponent(shop);
}
