import {ForbiddenException, Injectable, UnauthorizedException} from '@nestjs/common';
import {Database} from './database';
import {Shops} from './shops';
import {CockpitClient} from './cockpit-client';
import {resolveCockpitScope, type CockpitScope} from './cockpit-members';
import {cockpitReadQuery} from './cockpit-read-query';
import {ReadCache} from './read-cache';

@Injectable()
export class CockpitProductionClient extends CockpitClient {
  private reads = new ReadCache();
  constructor(private db:Database, private authorizations:Shops) { super(); }

  async me(sessionId:string) {
    if(typeof sessionId!=='string') throw new UnauthorizedException('请先登录驾驶舱');
    const session=await this.db.session.findUnique({where:{id:sessionId},include:{user:{include:{cockpitMember:true}}}});
    if(!session || session.kind!=='WEB' || session.expiresAt<=new Date()) throw new UnauthorizedException('请重新登录驾驶舱');
    const cockpit=await resolveCockpitScope(this.db,session.user,session.user.cockpitMember);
    if(!cockpit?.enabled) throw new UnauthorizedException();
    return {id:session.userId,email:session.user.email,role:session.user.role,cockpit};
  }

  private async visibleConnections(scope:CockpitScope) {
    const rows=await this.authorizations.list();
    return scope.role==='admin' ? rows : rows.filter(s=>s.environment==='live' && scope.shops.includes(s.shopId));
  }
  async shops(sessionId:string) {
    return this.visibleConnections((await this.me(sessionId)).cockpit);
  }

  async cockpitRead(sessionId:string,connectionId:string,operation:string,input:Record<string,string>={}) {
    const me=await this.me(sessionId);
    const {path,query,body}=cockpitReadQuery(operation,input);
    if(me.cockpit.role!=='admin') {
      if(!(await this.visibleConnections(me.cockpit)).some(s=>s.id===connectionId)) throw new ForbiddenException('无该店铺权限');
      // Raw order, return and settlement responses may include sensitive amounts.
      // Users with partial field access read them via the projected reporting endpoints.
      const restricted=/^\/api\/v2\/(order|returns|payment|logistics)\//.test(path);
      if(restricted && (!me.cockpit.sales || !me.cockpit.commission)) throw new ForbiddenException('当前成员不能读取完整订单及结算字段');
    }
    return this.reads.read(JSON.stringify([sessionId,connectionId,operation,query,body]),30000,()=>this.authorizations.read(connectionId,me.id,path,query,body));
  }
}
