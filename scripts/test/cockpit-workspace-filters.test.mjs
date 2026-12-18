import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../../apps/console/package.json',import.meta.url));
const ts=require('typescript');
const source=readFileSync(new URL('../../apps/console/src/app/cockpit/workspace-filters.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const mod={exports:{}};
new Function('require','module','exports',js)(name=>name==='@/lib/cockpit-access'?{}:require(name),mod,mod.exports);
const {readWorkspaceFilters,workspaceIdentityKey,periodRange,interactionActive}=mod.exports;

test('shop/date/currency travel together; explicit clears and a one-day drilldown override stored filters',()=>{
 const stored='shop=A&market=PH&currency=PHP&period=month';
 const query=new URLSearchParams('shop=&from=2026-12-03&to=2026-12-03');
 assert.deepEqual(readWorkspaceFilters('today',stored,query),{shopGroup:'',shop:'',market:'PH',currency:'PHP',period:'custom',from:'2026-12-03',to:'2026-12-03'});
 assert.deepEqual(periodRange('lastMonth',new Date(2026,0,31)),{from:'2025-12-01',to:'2025-12-31'});
 assert.deepEqual(periodRange('7',new Date(2026,0,2)),{from:'2025-12-27',to:'2026-01-02'});
 assert.equal(readWorkspaceFilters('today','period=all',new URLSearchParams()).period,'today');
});
test('changing identity, shop assignments, field grants or offline preview isolates saved filters',()=>{
 const identity={email:'one@example.test',role:'operator',shops:['1','2'],sales:true,commission:false,local:false};
 const key=workspaceIdentityKey(identity);
 for(const change of [{email:'two@example.test'},{role:'finance'},{shops:['1']},{sales:false},{commission:true}]) {
  assert.notEqual(workspaceIdentityKey({...identity,...change}),key);
 }
 assert.equal(workspaceIdentityKey({...identity,shops:['2','1']}),key);
 assert.equal(workspaceIdentityKey(identity,'preview-any'),key);
 assert.notEqual(workspaceIdentityKey({...identity,local:true},'a'),workspaceIdentityKey({...identity,local:true},'b'));
});


test('background polling leaves focused controls, open dialogs and hidden tabs alone',()=>{
 const check=({hidden=false,modal=false,focused=false})=>{
  const previous=globalThis.document;
  try{
   globalThis.document={hidden,querySelector:selector=>selector==='dialog[open]'&&modal?{}:null,activeElement:{matches:selector=>focused&&selector.includes('input')}};
   return interactionActive();
  }finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
 };
 assert.equal(check({}),false);
 assert.equal(check({hidden:true}),true);
 assert.equal(check({modal:true}),true);
 assert.equal(check({focused:true}),true);
});
