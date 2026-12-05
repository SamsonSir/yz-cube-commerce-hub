import {readFileSync,writeFileSync} from 'node:fs';
const original=JSON.parse(readFileSync('package.full-tools.json','utf8'));
const names=['@nestjs/common','@nestjs/core','@nestjs/platform-express','@nestjs/schedule','@prisma/client','prisma','cookie-parser','helmet','reflect-metadata','rxjs','next','react','react-dom'];
for(const name of names)if(!original.dependencies?.[name])throw Error('构建包缺少运行依赖：'+name);
writeFileSync('package.json',JSON.stringify({name:'yz-cockpit-runtime',version:original.version,private:true,dependencies:Object.fromEntries(names.map(n=>[n,original.dependencies[n]]))},null,2)+'\n');
