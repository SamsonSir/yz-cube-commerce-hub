import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../../apps/console/package.json',import.meta.url));
const ts=require('typescript');
const source=readFileSync(new URL('../../apps/console/src/app/cockpit/shop-access.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const mod={exports:{}};
new Function('require','module','exports',js)(name=>name==='@/lib/cockpit-access'?{}:require(name),mod,mod.exports);
const {accessSources}=mod.exports;
const groups=[{id:'g',name:'安防',shops:['a','b']}];
const member={enabled:true,role:'operator',shops:['a','c'],shopGroups:['g']};
test('同一人直接授权和组授权可并存，撤销一个来源保留另一个',()=>{
 assert.deepEqual(accessSources(member,'a',groups),['直接授权','店铺组 · 安防']);
 assert.deepEqual(accessSources({...member,shops:[]},'a',groups),['店铺组 · 安防']);
 assert.deepEqual(accessSources(member,'a',[]),['直接授权']);
});
test('组管理员不能通过遗留的单店权限访问组外店铺，停用成员无权访问',()=>{
 assert.deepEqual(accessSources({...member,groupManager:true},'c',groups),[]);
 assert.deepEqual(accessSources({...member,enabled:false},'a',groups),[]);
 assert.deepEqual(accessSources({...member,role:'admin'},'z',groups),['全部店铺']);
});
