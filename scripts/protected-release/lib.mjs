import {readdirSync,statSync,readFileSync,writeFileSync,rmSync,mkdirSync,cpSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import {createRequire} from 'node:module';
import JavaScriptObfuscator from 'javascript-obfuscator';
const acorn=createRequire(createRequire(import.meta.url).resolve('javascript-obfuscator'))('acorn');
export function filesUnder(root){return readdirSync(root,{withFileTypes:true}).flatMap(e=>e.isDirectory()?filesUnder(resolve(root,e.name)):e.isFile()?[resolve(root,e.name)]:[]);}
// Browser chunks are classic scripts sharing one global scope, and the page may run a chunk again on navigation.
// The obfuscator's helpers are top-level declarations, so browser output is wrapped in a function: two chunks can
// no longer overwrite each other's helpers (j5: 店铺配置页打不开), and a re-run cannot redeclare them.
export function protectJavaScript(code,target='node'){
 const output=JavaScriptObfuscator.obfuscate(code.replace(/^\/\/[#@]\s*sourceMappingURL=.*$/gm,''),{target,compact:true,sourceMap:false,seed:82713,renameGlobals:false,renameProperties:false,ignoreImports:true,identifierNamesGenerator:'hexadecimal',stringArray:true,stringArrayThreshold:0.8,stringArrayEncoding:['base64'],stringArrayRotate:true,splitStrings:false,controlFlowFlattening:false,deadCodeInjection:false,debugProtection:false,selfDefending:false,disableConsoleOutput:false}).getObfuscatedCode();
 return target==='browser'?'(function(){'+output+'\n})();':output;
}
export function packageApiAssets(root, destination) {
 cpSync(resolve(root,'apps/api/assets'),resolve(destination,'api/assets'),{recursive:true});
}
export function packageCommerceCheck(destination) {
 const folder=resolve(destination,'scripts');mkdirSync(folder,{recursive:true});
 const source=readFileSync(new URL('../commerce-live-check.mjs',import.meta.url),'utf8');
 writeFileSync(resolve(folder,'commerce-live-check.mjs'),protectJavaScript(source));
}
export function protectTree(root,target='node'){
 let count=0;for(const path of filesUnder(root)){
  if(path.endsWith('.map')||path.endsWith('.d.ts')||path.endsWith('.tsbuildinfo')){rmSync(path);continue;}
  if(!path.endsWith('.js'))continue;
  writeFileSync(path,protectJavaScript(readFileSync(path,'utf8'),target));count++;
 }return count;
}
// A top-level declaration in a browser chunk lands on window: it can collide with another chunk or be redeclared on a re-run.
export function assertScopedBrowserScripts(root){
 const bad=[];let count=0;
 for(const path of filesUnder(root)){if(!path.endsWith('.js'))continue;count++;
  const ast=acorn.parse(readFileSync(path,'utf8'),{ecmaVersion:'latest',sourceType:'script',allowHashBang:true});
  if(ast.body.some(node=>!['ExpressionStatement','EmptyStatement'].includes(node.type)))bad.push(relative(root,path));
 }
 if(bad.length)throw Error('浏览器脚本含顶层声明：'+bad.join('、'));
 return count;
}
export function auditRelease(root){
 const bad=[];for(const path of filesUnder(root)){const rel=relative(root,path).replaceAll('\\','/');
  if(/(^|\/)(src|test|tests|specs|\.git|\.local|node_modules|cache|dev)(\/|$)/.test(rel)||/\.(?:tsx?|map|tsbuildinfo)$/.test(rel)||/(^|\/)\.env(?!\.example$)/.test(rel)||/(^|\/)(?:provider-state|shopee-apps|admin-login|shared-login)\./.test(rel))bad.push(rel);
  if(path.endsWith('.js')&&/sourceMappingURL\s*=/.test(readFileSync(path,'utf8')))bad.push(rel+' (source map reference)');
 }if(bad.length)throw Error('部署包审计失败：'+bad.join(', '));return {files:filesUnder(root).length,bytes:filesUnder(root).reduce((n,p)=>n+statSync(p).size,0)};
}
