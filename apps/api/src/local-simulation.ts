/** Explicit development opt-in, never a production or general-purpose HTTP bypass. */
export function localShopSimulation(){return process.env.NODE_ENV==='development'&&process.env.LOCAL_SHOP_SIMULATION==='true';}
export function loopbackSimulationOrigin(value:string){
 try{const u=new URL(value);return localShopSimulation()&&u.protocol==='http:'&&u.hostname==='127.0.0.1'&&!!u.port&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash;}catch{return false;}
}
