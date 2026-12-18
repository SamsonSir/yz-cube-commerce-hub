import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {protectJavaScript,auditRelease,assertScopedBrowserScripts,packageApiAssets} from '../protected-release/lib.mjs';
test('protected JS preserves exports and property names without source maps',()=>{
 const input='const proprietaryMessage="proprietary-string-fixture"; exports.calculate = (amount) => ({ total: amount * 2, text: proprietaryMessage });';
 const protectedCode=protectJavaScript(input);assert.ok(!protectedCode.includes('proprietary-string-fixture'));assert.ok(!protectedCode.includes('sourceMappingURL'));
 const context={exports:{},Buffer};vm.runInNewContext(protectedCode,context);assert.equal(context.exports.calculate(12).total,24);assert.equal(context.exports.calculate(12).text,'proprietary-string-fixture');
});
test('release audit refuses source files, maps, credentials and source directories',()=>{
 const root=mkdtempSync(join(tmpdir(),'yz-protected-'));try{writeFileSync(join(root,'main.js'),'module.exports=1');assert.equal(auditRelease(root).files,1);
 for(const filename of ['source.ts','main.js.map','.env','shopee-apps.json']){writeFileSync(join(root,filename),'{}');assert.throws(()=>auditRelease(root));rmSync(join(root,filename));}
 mkdirSync(join(root,'src'));writeFileSync(join(root,'src','secret.js'),'x');assert.throws(()=>auditRelease(root));
 }finally{rmSync(root,{recursive:true,force:true});}
});
test('browser chunks keep obfuscation helpers out of the page scope, even when a chunk runs twice',()=>{
 const root=mkdtempSync(join(tmpdir(),'yz-protected-'));try{
  const chunk=tag=>`(globalThis.Q||(globalThis.Q=[])).push(()=>["${tag}-alpha","${tag}-beta","${tag}-gamma"].join(","));`;
  const a=protectJavaScript(chunk('one'),'browser'),b=protectJavaScript(chunk('two'),'browser');
  const context={};vm.createContext(context);
  for(const code of [a,b,a])vm.runInContext(code,context);
  assert.deepEqual([...context.Q].map(f=>f()),['one-alpha,one-beta,one-gamma','two-alpha,two-beta,two-gamma','one-alpha,one-beta,one-gamma']);
  writeFileSync(join(root,'a.js'),a);writeFileSync(join(root,'b.js'),b);assert.equal(assertScopedBrowserScripts(root),2);
  writeFileSync(join(root,'c.js'),'const _0x33e1=1;');
  assert.throws(()=>assertScopedBrowserScripts(root),/c\.js/);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('the protected API layout includes the bundled fonts and OFL licenses beside dist', () => {
 const destination=mkdtempSync(join(tmpdir(),'yz-protected-fonts-'));
 try {
  packageApiAssets(join(import.meta.dirname,'../..'),destination);
  const dir=join(destination,'api','assets','fonts');
  for (const file of ['anton_Anton-Regular.ttf','archivoblack_ArchivoBlack-Regular.ttf','barlow_Barlow-SemiBold.ttf','barlow_Barlow-Bold.ttf','barlow_Barlow-ExtraBold.ttf','barlowcondensed_BarlowCondensed-Bold.ttf','barlowcondensed_BarlowCondensed-ExtraBold.ttf'])
   assert.equal(readFileSync(join(dir,file)).readUInt32BE(),0x00010000);
  for (const family of ['anton','archivoblack','barlow','barlowcondensed'])
   assert.match(readFileSync(join(dir,family+'_OFL.txt'),'utf8'),/SIL OPEN FONT LICENSE/);
  assert.equal(auditRelease(destination).files,11);
 } finally {
  rmSync(destination,{recursive:true,force:true});
 }
});
