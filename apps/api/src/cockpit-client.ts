/** Driver interface implemented by this system's own store authorization. */
export abstract class CockpitClient {
 abstract me(sessionId:string):Promise<any>;
 abstract shops(sessionId:string):Promise<any[]>;
 abstract cockpitRead(sessionId:string,connectionId:string,operation:string,query?:Record<string,string>):Promise<any>;
}
