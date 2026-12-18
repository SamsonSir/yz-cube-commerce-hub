import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
// Run from a new release directory. `--verify` (after npm install) checks every package resolves.
const original=JSON.parse(readFileSync('package.full-tools.json','utf8'));
const base=['@nestjs/common','@nestjs/core','@nestjs/platform-express','@nestjs/schedule','@prisma/client','prisma','cookie-parser','express','sharp','@e965/xlsx','saxes','helmet','reflect-metadata','rxjs','next','react','react-dom'];
// The build lists every package the cockpit API imports, so new imports cannot be left out.
const traced=existsSync('cockpit-runtime-deps.json')?JSON.parse(readFileSync('cockpit-runtime-deps.json','utf8')):[];
const names=[...new Set([...base,...traced])].sort();
for(const name of names)if(!original.dependencies?.[name])throw Error('构建包缺少运行依赖：'+name);
if(process.argv.includes('--verify')){
  const load=createRequire(resolve('api/dist/cockpit-main.js'));
  const missing=names.filter(name=>{try{load.resolve(name);return false;}catch{try{load.resolve(name+'/package.json');return false;}catch{return true;}}});
  if(missing.length)throw Error('新发布目录缺少运行依赖：'+missing.join('、'));
  console.log('运行依赖齐全：'+names.length+' 个');
}else{
  writeFileSync('package.json',JSON.stringify({name:'yz-cockpit-runtime',version:original.version,private:true,dependencies:Object.fromEntries(names.map(n=>[n,original.dependencies[n]]))},null,2)+'\n');
}
