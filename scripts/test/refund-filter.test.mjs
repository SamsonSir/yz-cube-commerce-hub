import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../../apps/console/package.json',import.meta.url));
const ts=require('typescript');
const source=readFileSync(new URL('../../apps/console/src/app/cockpit/refund-filter.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const mod={exports:{}};
new Function('require','module','exports',js)(name=>name==='@/lib/cockpit-access'?{}:require(name),mod,mod.exports);
const {filterRefundProducts:filter}=mod.exports;
test('match translated reason, platform code or buyer explanation, keep full product cohort',()=>{
 const product={rate:.4,refundOrders:[{reason:'ITEM_DAMAGED；Cracked lens'},{reason:null}]};
 const all=[product,{refundOrders:[]}];
 for(const q of ['商品损坏','item_damaged','LENS','平台未提供','商品损坏 cracked'])assert.deepEqual(filter(all,q),[product]);
 assert.deepEqual(filter(all,'退款已撤回'),[]);
 assert.equal(filter(all,'  '),all);
});
