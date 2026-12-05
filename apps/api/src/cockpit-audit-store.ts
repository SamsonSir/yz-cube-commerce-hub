import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {costEvidencePath} from './cockpit-costs';
export type CockpitAuditEvent={id:string;at:string;actor:string;action:string;target:string;targetName?:string;shop?:string;currency?:string;result:string;before:unknown;after:unknown;source:string};
export function auditEvent(input:Omit<CockpitAuditEvent,'id'|'at'>):CockpitAuditEvent{return {id:randomUUID(),at:new Date().toISOString(),...input};}
const path=()=>resolve(dirname(costEvidencePath()),'audit-events.json');
export function auditEvents():CockpitAuditEvent[]{const file=path();if(!existsSync(file))return [];const rows=JSON.parse(readFileSync(file,'utf8'));if(!Array.isArray(rows))throw Error('操作日志存档格式无效');return rows;}
export function appendAuditEvent(input:Omit<CockpitAuditEvent,'id'|'at'>){const rows=auditEvents(),event=auditEvent(input);rows.push(event);const file=path();mkdirSync(dirname(file),{recursive:true,mode:0o700});const temp=file+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(rows),{mode:0o600});renameSync(temp,file);return event;}
