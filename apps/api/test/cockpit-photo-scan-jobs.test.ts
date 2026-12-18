import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CommerceStore } from '../src/cockpit-catalog-store';
import { enqueuePhotoScan, PhotoScanJobs } from '../src/cockpit-catalog-photo-jobs';
import { BrowserOriginalsRequired } from '../src/cockpit-browser-originals';
import type { Asset } from '../src/cockpit-commerce-types';

test('图片后台任务逐张记录失败，等待原图时继续其他目录，重新打开只续跑剩余项', async () => {
  const dir = await mkdtemp(join(process.env.COCKPIT_TEST_TMP || tmpdir(), 'catalog-jobs-'));
  const file = join(dir, 'catalog.sqlite');
  let db = new CommerceStore(file);
  const fixture = (id:string):Asset => ({hash:id,path:id+'.png',source:'browser',group:'主图候选'});
  const work = (folder:string, ids:string[]) =>
    db.transaction(() => enqueuePhotoScan(db, 'shop',folder,ids.map(fixture),[folder]));
  work('a',['1','2']);
  work('b',['3']);
  const jobs = () => new PhotoScanJobs(db,'shop');
  const calls:string[] = [];
  let hasOriginal = false, fixed = false;
  const processor = {
    async classifyAsset(id:string) {
      calls.push('image:'+id);
      if (id === '1' && !hasOriginal) throw new BrowserOriginalsRequired('shop',[fixture(id)]);
      if (id === '2' && !fixed) throw Error('图片无法解码');
    },
    async finishPhotos(id:string) { calls.push('product:'+id); },
    hasOriginal:() => hasOriginal,
  };
  try {
    while (await jobs().next(processor,true)) { /* reopen from durable progress */ }
    assert.deepEqual([...calls].sort(),['image:1','image:2','image:3','product:b']);
    assert.ok(calls.indexOf('image:3') < calls.indexOf('product:b'));
    const a = jobs().progress().find(j => j.folder === 'a')!;
    assert.equal(jobs().batch(a.id).done,1);
    assert.deepEqual(a.processing,['a']);
    assert.equal(a.stages.a,'等待原图');
    assert.deepEqual(a.failures,[{name:'2.png',error:'图片无法解码'}]);
    assert.deepEqual(a.originals,[{hash:'1',path:'1.png',source:'browser'}]);
    assert.deepEqual(new PhotoScanJobs(db,'another').progress(),[]);
    db.close();
    db = new CommerceStore(file);
    hasOriginal = true;
    while (await jobs().next(processor,true)) {}
    assert.deepEqual(calls.slice(4),['image:1','product:a']);
    fixed = true;
    jobs().retry('a');
    while (await jobs().next(processor,true)) {}
    assert.deepEqual(calls.slice(6),['image:2','product:a']);
    assert.ok(jobs().progress().every(j => j.done === j.total && !j.processing.length && !j.failures.length));
  } finally {
    db.close();
    await rm(dir,{recursive:true,force:true});
  }
});
