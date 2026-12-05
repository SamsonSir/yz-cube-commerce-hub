/** Offline business fixtures are served only by the loopback development gateway. */
export function cockpitOffline(){return process.env.COCKPIT_OFFLINE==='true'&&process.env.NODE_ENV!=='production';}
