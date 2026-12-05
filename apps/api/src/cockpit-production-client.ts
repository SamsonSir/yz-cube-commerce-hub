import {Injectable,UnauthorizedException} from '@nestjs/common';
import {Database} from './database';
import {Shops} from './shops';
import {CockpitClient} from './cockpit-client';
import {cockpitReadQuery} from './cockpit-read-query';
import {ReadCache} from './read-cache';
@Injectable()
export class CockpitProductionClient extends CockpitClient{
 private reads=new ReadCache();
 constructor(private db:Database,private authorizations:Shops){super();}
 async me(sessionId:string){if(typeof sessionId!=='string')throw new UnauthorizedException('请先登录驾驶舱');const s=await this.db.session.findUnique({where:{id:sessionId},include:{user:true}});if(!s||s.kind!=='WEB'||s.expiresAt<=new Date()||s.user.role!=='ADMIN')throw new UnauthorizedException('请重新登录驾驶舱');return {id:s.userId,email:s.user.email,role:s.user.role};}
 async shops(sessionId:string){await this.me(sessionId);return this.authorizations.list();}
 async cockpitRead(sessionId:string,connectionId:string,operation:string,input:Record<string,string>={}){const me=await this.me(sessionId);const {path,query,body}=cockpitReadQuery(operation,input);return this.reads.read(JSON.stringify([sessionId,connectionId,operation,query,body]),30000,()=>this.authorizations.read(connectionId,me.id,path,query,body));}
}
