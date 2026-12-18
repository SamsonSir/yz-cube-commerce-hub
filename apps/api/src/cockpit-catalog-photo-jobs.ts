import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { BrowserOriginalsRequired } from './cockpit-browser-originals';
import { CommerceStore } from './cockpit-catalog-store';
import { digest, fail } from './cockpit-catalog';
import type { Asset } from './cockpit-commerce-types';

type Original = Pick<Asset, 'hash' | 'path' | 'source'>;
type Work = {
  id: string; name: string; action: 'classify' | 'prepare';
  status: 'queued' | 'waiting' | 'done' | 'failed'; error?: string; originals?: Original[];
};
type Job = { id: string; folder: string; revision: string; items: Work[] };
const namespace = (shop: string) => 'photo-scan/' + shop;

// Enqueued inside the same SQLite transaction as the directory merge.
export function enqueuePhotoScan(db: CommerceStore, shop: string, folder: string, assets: Asset[], ids: string[]) {
  const images = assets.filter(a => a.group !== '视频');
  const items: Work[] = [
    ...images.map(a => ({id:a.hash, name:a.path, action:'classify' as const, status:'queued' as const})),
    ...ids.map(id => ({id, name:id, action:'prepare' as const, status:'queued' as const})),
  ];
  db.put(namespace(shop), folder, {id:folder, folder, revision:randomUUID(), items});
}

type Processor = {
  classifyAsset(hash: string, planner: boolean, folder?: string): Promise<unknown>;
  finishPhotos(id: string, planner: boolean): Promise<unknown>;
  hasOriginal(hash: string): boolean;
};
export class PhotoScanJobs {
  private readonly kind: string;
  constructor(private db: CommerceStore, shop: string, private stages = new Map<string,string>()) { this.kind = namespace(shop); }
  hasWork() {
    return this.db.list<Job>(this.kind).some(job => job.items.some(i => i.status === 'queued' || i.status === 'waiting'));
  }
  batch(id: string) {
    const job = this.db.list<Job>(this.kind).find(j => 'photos-' + digest(j.folder) === id);
    if (!job) return fail('批量任务不存在');
    return {id, action:'photos', done:job.items.filter(i => i.status === 'done' || i.status === 'failed').length,
      items:job.items.map(({id,name,status,error,action}) => ({id,name,status,error,action}))};
  }
  progress() {
    return this.db.list<Job>(this.kind).map(job => ({
      id:'photos-' + digest(job.folder), folder:job.folder, total:job.items.length,
      images:job.items.filter(i=>i.action==='classify').length,
      recognized:job.items.filter(i=>i.action==='classify'&&i.status==='done').length,
      failedImages:job.items.filter(i=>i.action==='classify'&&i.status==='failed').length,
      products:job.items.filter(i=>i.action==='prepare').length,
      prepared:job.items.filter(i=>i.action==='prepare'&&i.status==='done').length,
      done:job.items.filter(i => i.status === 'done' || i.status === 'failed').length,
      failures:job.items.filter(i => i.status === 'failed').map(({name,error}) => ({name,error})),
      stages: Object.fromEntries(job.items.filter(i=>i.action==='prepare'&&(i.status==='queued'||i.status==='waiting')).map(i=>[
        i.id, this.stages.get(i.id) || (job.items.some(v=>v.status==='waiting')?'等待原图':
          job.items.some(v=>v.action==='classify'&&v.status==='queued')?'排队中':'等待整理')
      ])),
      processing:job.items.filter(i=>i.action==='prepare' && (i.status==='queued'||i.status==='waiting')).map(i=>i.id),
      originals:job.items.flatMap(i => i.originals ?? []),
    }));
  }
  rejectOriginal(hash: string, reason: string) {
    let requested = false;
    for (const job of this.db.list<Job>(this.kind)) {
      if (!job.items.some(i => i.originals?.some(a => a.hash === hash))) continue;
      requested = true;
      for (const item of job.items) {
        if (item.action === 'classify' && item.id === hash) {
          item.status = 'failed';
          item.error = reason;
          delete item.originals;
        } else if (item.originals?.some(a => a.hash === hash)) {
          // Preparation may be able to use another, still readable source.
          item.status = 'queued';
          delete item.originals;
        }
      }
      job.revision = randomUUID();
      this.db.put(this.kind,job.folder,job);
    }
    return requested;
  }
  retry(folder: string) {
    if (typeof folder !== 'string' || !folder.trim()) return fail('请选择扫描目录');
    const job = this.db.get<Job>(this.kind, folder) || fail('找不到这个目录的扫描任务');
    for (const item of job.items) {
      if (item.status === 'failed' || item.action === 'prepare') {
        item.status = 'queued';
        delete item.error;
        delete item.originals;
      }
    }
    job.revision = randomUUID();
    this.db.put(this.kind, folder, job);
  }
  async next(catalog: Processor, planner: boolean): Promise<boolean> {
    try {
      return await this.db.exclusive(this.kind, async () => {
        for (const job of this.db.list<Job>(this.kind)) {
          const classifying = job.items.some(i => i.action === 'classify' && ['queued','waiting'].includes(i.status));
          const item = job.items.find(i => (!classifying || i.action === 'classify') &&
            (i.status === 'queued' || (i.status === 'waiting' && i.originals?.every(a => catalog.hasOriginal(a.hash)))));
          if (!item) continue;
          try {
            if (item.action === 'classify') {
              const ids=job.items.filter(i=>i.action==='prepare').map(i=>i.id);
              for(const id of ids) this.stages.set(id,planner?'正在识图':'整理图片');
              try { await catalog.classifyAsset(item.id, planner, job.folder); }
              finally { for(const id of ids) this.stages.delete(id); }
            }
            else await catalog.finishPhotos(item.id, planner);
            item.status = 'done';
            delete item.originals;
          } catch (err) {
            if (err instanceof BrowserOriginalsRequired) {
              item.originals = (err.getResponse() as {assets:Original[]}).assets;
              item.status = 'waiting';
            } else {
              const message = err instanceof Error ? err.message : '';
              item.error = /[一-鿿]/.test(message) && !/(?:https?:|\/Users\/|ENOENT|EACCES)/i.test(message)
                ? message.slice(0,240) : '图片处理失败，请核对文件能否读取后重试';
              item.status = 'failed';
              delete item.originals;
            }
          }
          // A new scan may have replaced this directory while the model was answering.
          if (this.db.get<Job>(this.kind, job.id)?.revision === job.revision) this.db.put(this.kind, job.id, job);
          return true;
        }
        return false;
      });
    } catch (error) {
      if (error instanceof ConflictException) return false;
      throw error;
    }
  }
}
