import {spawnSync} from 'node:child_process';
import {mkdirSync,cpSync,existsSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {resolve,dirname,relative} from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {packageApiAssets,packageCommerceCheck,auditRelease,assertScopedBrowserScripts,protectTree,protectJavaScript,filesUnder} from './protected-release/lib.mjs';
import {cockpitRuntimeDeps} from './deployment-cockpit/runtime-deps.mjs';
const root=resolve(import.meta.dirname,'..');process.chdir(root);
function run(cmd,args,options={}){const r=spawnSync(cmd,args,{cwd:root,stdio:'inherit',shell:process.platform==='win32'&&cmd==='pnpm',...options});if(r.status!==0)throw Error('构建命令失败：'+cmd);}
// Always compile a fresh production artifact. No development output is packaged.
run('pnpm',['build']);
const output=resolve('output/protected-releases');mkdirSync(output,{recursive:true});
const stamp=new Date().toISOString().replace(/[:.]/g,'-'),destination=resolve(output,'yz-cube-tools-'+stamp);mkdirSync(destination);
const copy=(source,target,filter)=>{mkdirSync(dirname(target),{recursive:true});cpSync(source,target,{recursive:true,filter});};
copy('apps/api/dist',resolve(destination,'api/dist'));
packageApiAssets(root,destination);
copy('apps/api/prisma',resolve(destination,'api/prisma'),p=>!p.endsWith('.db'));
const next=resolve(destination,'web/.next');
copy('apps/console/.next',next,p=>{const rel=relative(resolve('apps/console/.next'),resolve(p)).replaceAll('\\','/');return !/^(build|cache|dev|types|diagnostics|standalone)(\/|$)/.test(rel)&&!/^trace/.test(rel)&&!p.endsWith('.map');});
copy('apps/console/public',resolve(destination,'web/public'));
const apiCount=protectTree(resolve(destination,'api/dist'));
const serverCount=protectTree(resolve(next,'server'));
const browserCount=protectTree(resolve(next,'static'),'browser');
assertScopedBrowserScripts(resolve(next,'static'));
// Dependencies are installed on the target OS so native sharp/Prisma binaries match Linux.
const apiManifest=JSON.parse(readFileSync('apps/api/package.json','utf8')),webManifest=JSON.parse(readFileSync('apps/console/package.json','utf8'));
const requirements={...apiManifest.dependencies,...webManifest.dependencies,prisma:apiManifest.devDependencies.prisma};
const apiRequire=createRequire(resolve('apps/api/package.json')),webRequire=createRequire(resolve('apps/console/package.json'));
const exact={};for(const name of Object.keys(requirements)){
 let entry;try{entry=apiRequire.resolve(name+'/package.json');}catch{try{entry=apiRequire.resolve(name);}catch{try{entry=webRequire.resolve(name+'/package.json');}catch{entry=webRequire.resolve(name);}}}
 let dir=dirname(entry),manifest;
 for(let i=0;i<12;i++){const file=resolve(dir,'package.json');if(existsSync(file)){const data=JSON.parse(readFileSync(file,'utf8'));if(data.name===name){manifest=data;break;}}const parent=dirname(dir);if(parent===dir)break;dir=parent;}
 if(!manifest)throw Error('无法解析运行依赖版本：'+name);exact[name]=manifest.version;
}
writeFileSync(resolve(destination,'package.json'),JSON.stringify({name:'yz-cube-tools-protected',version:apiManifest.version,private:true,engines:{node:'>=22'},scripts:{postinstall:'prisma generate --schema api/prisma/schema.prisma',migrate:'prisma migrate deploy --schema api/prisma/schema.prisma',start:'node start.mjs'},dependencies:exact},null,2));
// The cockpit server installs a reduced dependency set. Ship the traced list so it cannot miss an import.
const cockpitDeps=cockpitRuntimeDeps(root);for(const name of cockpitDeps)if(!exact[name])throw Error('驾驶舱运行依赖未在 package.json 声明：'+name);
writeFileSync(resolve(destination,'cockpit-runtime-deps.json'),JSON.stringify(cockpitDeps)+'\n');
for(const file of ['start.mjs','.env.example','README.md'])copy(resolve('scripts/protected-release',file),resolve(destination,file));
writeFileSync(resolve(destination,'web/next.config.js'),"module.exports={poweredByHeader:false,experimental:{proxyTimeout:150000,proxyClientMaxBodySize:'32mb'},async rewrites(){return [{source:'/api/:path*',destination:'http://127.0.0.1:4100/api/:path*'}]}};\n");
writeFileSync(resolve(destination,'start.mjs'),protectJavaScript(readFileSync(resolve(destination,'start.mjs'),'utf8')));
packageCommerceCheck(destination);
const audit=auditRelease(destination);
const manifest={format:1,createdAt:new Date().toISOString(),protection:'JavaScript obfuscation; not cryptographic protection from a server administrator',apiFiles:apiCount,serverFiles:serverCount,browserFiles:browserCount,audit,dependenciesPlatform:'install on target OS',files:filesUnder(destination).map(p=>({path:relative(destination,p),sha256:createHash('sha256').update(readFileSync(p)).digest('hex')}))};
writeFileSync(resolve(destination,'release-manifest.json'),JSON.stringify(manifest,null,2));
// A tarball includes neither repo sources nor installed native dependencies.
run('tar',['-czf',destination+'.tar.gz','-C',output,destination.split('/').at(-1)]);
console.log(JSON.stringify({directory:destination,archive:destination+'.tar.gz',apiFiles:apiCount,serverFiles:serverCount,browserFiles:browserCount,audit}));
