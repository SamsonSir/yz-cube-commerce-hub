import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {digest,importResources} from '../handoff/migration.mjs';
test('migration remaps nested ownership, preserves data, is idempotent, and preflights conflicts',()=>{
 const root=mkdtempSync(join(tmpdir(),'yz-handoff-'));const seed=join(root,'seed'),data=join(root,'data');mkdirSync(join(seed,'listing/jobs'),{recursive:true});
 const original=JSON.stringify({id:'fixture',owner:'old@example.test',status:'done',nested:{owner:'old@example.test'}}),path='listing/jobs/fixture.json';writeFileSync(join(seed,path),original);
 const manifest={schema:1,sourceOwner:'old@example.test',files:[{path,sha256:digest(Buffer.from(original))}],counts:{listingGroups:1}};writeFileSync(join(seed,'manifest.json'),JSON.stringify(manifest));
 try{assert.equal(importResources(seed,data,'new@example.test',{dryRun:true}).copied,1);assert.equal(existsSync(data),false);
 assert.equal(importResources(seed,data,'new@example.test').copied,1);const migrated=JSON.parse(readFileSync(join(data,path)));assert.equal(migrated.owner,'new@example.test');assert.equal(migrated.nested.owner,'new@example.test');assert.equal(readFileSync(join(seed,path),'utf8'),original);
 assert.equal(importResources(seed,data,'new@example.test').alreadyPresent,1);assert.throws(()=>importResources(seed,data,'third@example.test'));assert.equal(JSON.parse(readFileSync(join(data,path))).owner,'new@example.test');
 writeFileSync(join(seed,path),'{}');assert.throws(()=>importResources(seed,data,'new@example.test'));}finally{rmSync(root,{recursive:true,force:true});}
});
test('migration refuses traversal paths and unexpected configuration files',()=>{
 const root=mkdtempSync(join(tmpdir(),'yz-handoff-'));try{writeFileSync(join(root,'manifest.json'),JSON.stringify({schema:1,sourceOwner:'x@example.test',files:[{path:'../outside',sha256:'bad'}]}));assert.throws(()=>importResources(root,join(root,'data'),'y@example.test'));}finally{rmSync(root,{recursive:true,force:true});}
});

test('integration migration preserves token hash and scope while rebinding configured owner',()=>{
 const root=mkdtempSync(join(tmpdir(),'yz-integration-'));const seed=join(root,'seed'),data=join(root,'data');mkdirSync(join(seed,'integration'),{recursive:true});
 const path='integration/clients.json',client=[{id:'simulation-main',ownerEmail:'old@example.test',tokenSha256:'a'.repeat(64),enabled:true,shopScope:'all_connected',allowedShopIds:[]}],bytes=Buffer.from(JSON.stringify(client));writeFileSync(join(seed,path),bytes);writeFileSync(join(seed,'manifest.json'),JSON.stringify({schema:1,sourceOwner:'old@example.test',files:[{path,sha256:digest(bytes)}],counts:{}}));
 try{importResources(seed,data,'new@example.test');const migrated=JSON.parse(readFileSync(join(data,path)));assert.equal(migrated[0].ownerEmail,'new@example.test');assert.equal(migrated[0].tokenSha256,client[0].tokenSha256);assert.equal(migrated[0].shopScope,'all_connected');assert.equal(migrated[0].id,'simulation-main');assert.equal(importResources(seed,data,'new@example.test').copied,0);}finally{rmSync(root,{recursive:true,force:true});}
});
