import {closeSync,mkdirSync,openSync,readFileSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

export type CollectorState={
 entries:Record<string,{at:number;value:any}>;
 points:Record<string,{at:number;date:string;spend:number|null;gmv:number|null;roas:number|null}[]>;
 lastJob?:{at:string;issues:{shop:string;message:string}[]};
 jobs?:{at:string;issues:{shop:string;message:string}[]}[];
};

// Keep the previous JSON snapshot available for a rollback. Store subsequent cache
// changes individually so updating a tiny ad report does not rewrite every order.
export class CollectorStore{
 private readonly db:DatabaseSync;
 private readonly baselineEntries:Set<string>;
 readonly state:CollectorState;
 constructor(file:string){
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  const stat=statSync(file,{bigint:true,throwIfNoEntry:false});
  const baseline=stat?[stat.ino,stat.size,stat.mtimeNs].join(':'):'empty';
  this.state=stat?JSON.parse(readFileSync(file,'utf8')):{entries:{},points:{}};
  this.baselineEntries=new Set(Object.keys(this.state.entries));
  const dbFile=file+'.sqlite';
  closeSync(openSync(dbFile,'a',0o600));
  this.db=new DatabaseSync(dbFile);
  this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS cache(kind TEXT, key TEXT, value TEXT, PRIMARY KEY(kind,key))');
  this.db.exec('BEGIN IMMEDIATE');
  try{
   if(this.db.prepare("SELECT value FROM cache WHERE kind='version' AND key=''").get()?.value!==baseline){
    // If the older service wrote to JSON after a rollback, it is authoritative again.
    this.db.exec('DELETE FROM cache');
    this.db.prepare("INSERT INTO cache VALUES('version','',?)").run(baseline);
   }
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
  for(const row of this.db.prepare("SELECT kind,key,value FROM cache WHERE kind!='version'").iterate()){
   const key=String(row.key);
   if(row.kind==='entries'){
    if(row.value===null)delete this.state.entries[key];else this.state.entries[key]=JSON.parse(String(row.value));
   }else if(row.kind==='points')this.state.points[key]=JSON.parse(String(row.value));
   else if(row.kind==='jobs')Object.assign(this.state,JSON.parse(String(row.value)));
  }
 }
 save(entries:Set<string>,points:Set<string>,jobs:boolean){
  const put=this.db.prepare('INSERT OR REPLACE INTO cache VALUES(?,?,?)');
  const remove=this.db.prepare("DELETE FROM cache WHERE kind='entries' AND key=?");
  this.db.exec('BEGIN IMMEDIATE');
  try{
   for(const key of entries){
    const entry=this.state.entries[key];
    if(entry)put.run('entries',key,JSON.stringify(entry));
    else if(this.baselineEntries.has(key))put.run('entries',key,null);
    else remove.run(key);
   }
   for(const key of points)put.run('points',key,JSON.stringify(this.state.points[key]));
   if(jobs)put.run('jobs','',JSON.stringify({lastJob:this.state.lastJob,jobs:this.state.jobs}));
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 close(){this.db.close();}
}
