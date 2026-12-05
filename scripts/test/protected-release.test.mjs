import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {protectJavaScript,auditRelease} from '../protected-release/lib.mjs';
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
