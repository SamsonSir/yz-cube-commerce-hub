import {readdirSync,statSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import JavaScriptObfuscator from 'javascript-obfuscator';
export function filesUnder(root){return readdirSync(root,{withFileTypes:true}).flatMap(e=>e.isDirectory()?filesUnder(resolve(root,e.name)):e.isFile()?[resolve(root,e.name)]:[]);}
export function protectJavaScript(code,target='node'){
 return JavaScriptObfuscator.obfuscate(code.replace(/^\/\/[#@]\s*sourceMappingURL=.*$/gm,''),{target,compact:true,sourceMap:false,seed:82713,renameGlobals:false,renameProperties:false,ignoreImports:true,identifierNamesGenerator:'hexadecimal',stringArray:true,stringArrayThreshold:0.8,stringArrayEncoding:['base64'],stringArrayRotate:true,splitStrings:false,controlFlowFlattening:false,deadCodeInjection:false,debugProtection:false,selfDefending:false,disableConsoleOutput:false}).getObfuscatedCode();
}
export function protectTree(root,target='node'){
 let count=0;for(const path of filesUnder(root)){
  if(path.endsWith('.map')||path.endsWith('.d.ts')||path.endsWith('.tsbuildinfo')){rmSync(path);continue;}
  if(!path.endsWith('.js'))continue;
  writeFileSync(path,protectJavaScript(readFileSync(path,'utf8'),target));count++;
 }return count;
}
export function auditRelease(root){
 const bad=[];for(const path of filesUnder(root)){const rel=relative(root,path).replaceAll('\\','/');
  if(/(^|\/)(src|test|tests|specs|\.git|\.local|node_modules|cache|dev)(\/|$)/.test(rel)||/\.(?:tsx?|map|tsbuildinfo)$/.test(rel)||/(^|\/)\.env(?!\.example$)/.test(rel)||/(^|\/)(?:provider-state|shopee-apps|admin-login|shared-login)\./.test(rel))bad.push(rel);
  if(path.endsWith('.js')&&/sourceMappingURL\s*=/.test(readFileSync(path,'utf8')))bad.push(rel+' (source map reference)');
 }if(bad.length)throw Error('部署包审计失败：'+bad.join(', '));return {files:filesUnder(root).length,bytes:filesUnder(root).reduce((n,p)=>n+statSync(p).size,0)};
}
