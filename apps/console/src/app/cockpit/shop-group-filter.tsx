import {useEffect,useState} from 'react';
import {api} from '@/lib/api';
import {useCockpitIdentity} from '@/lib/cockpit-access';

export function ShopGroupFilter({value,onChange}:{value:string;onChange:(id:string)=>void}){
 const identity=useCockpitIdentity();
 const [groups,setGroups]=useState<{id:string;name:string}[]>([]);
 useEffect(()=>{
  if(!identity||identity.local)return;
  const controller=new AbortController();
  void api<{groups:{id:string;name:string}[]}>('/cockpit/shop-groups',{signal:controller.signal})
   .then(result=>{if(!controller.signal.aborted)setGroups(result.groups);})
   .catch(()=>{if(!controller.signal.aborted)setGroups([]);});
  return ()=>controller.abort();
 },[identity]);
 if(!groups.length&&!value)return null;
 return <label>店铺组<select aria-label="店铺组" value={value} onChange={e=>onChange(e.target.value)}>
  <option value="">全部店铺组</option>{groups.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}
  {value&&!groups.some(group=>group.id===value)&&<option value={value}>当前店铺组</option>}
 </select></label>;
}
