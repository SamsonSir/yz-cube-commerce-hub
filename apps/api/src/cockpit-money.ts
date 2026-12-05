export const minor=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?Math.round(v*100):null;
