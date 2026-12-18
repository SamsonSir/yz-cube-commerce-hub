import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';

export class CommerceStore {
  private db: DatabaseSync;
  private writeSeq = 0;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS records (kind TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(kind,id)); CREATE TABLE IF NOT EXISTS leases (id TEXT PRIMARY KEY, token TEXT, until_ms INTEGER)',
    );
  }
  stateToken(): string {
    const row = this.db.prepare('PRAGMA data_version').get() as { data_version?: number } | undefined;
    return `${this.writeSeq}:${row?.data_version ?? 0}`;
  }
  get<T>(kind: string, id: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM records WHERE kind=? AND id=?').get(kind, id);
    return row ? JSON.parse(String(row.value)) : undefined;
  }
  has(kind: string, id: string) {
    return !!this.db.prepare('SELECT 1 FROM records WHERE kind=? AND id=?').get(kind, id);
  }
  keys(kind: string): string[] {
    return this.db
      .prepare('SELECT id FROM records WHERE kind=? ORDER BY rowid')
      .all(kind)
      .map((row) => String(row.id));
  }
  entries<T>(kind: string): [string, T][] {
    return this.db
      .prepare('SELECT id, value FROM records WHERE kind=? ORDER BY rowid')
      .all(kind)
      .map((row) => [String(row.id), JSON.parse(String(row.value)) as T]);
  }
  remove(kind: string, id: string) {
    this.writeSeq++;
    this.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind, id);
  }
  removeExpired(kind: string) {
    const info = this.db
      .prepare("DELETE FROM records WHERE kind=? AND json_extract(value,'$.expires')<=?")
      .run(kind, Date.now());
    if (info.changes) this.writeSeq++;
  }
  list<T>(kind: string): T[] {
    return this.db
      .prepare('SELECT value FROM records WHERE kind=? ORDER BY rowid')
      .all(kind)
      .map((row) => JSON.parse(String(row.value)));
  }
  put(kind: string, id: string, value: unknown) {
    this.writeSeq++;
    this.db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?)').run(kind, id, JSON.stringify(value));
  }
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async exclusive<T>(key: string, fn: () => Promise<T>) {
    const token = randomUUID(),
      duration = 120000;
    const result = this.db
      .prepare(
        'INSERT INTO leases VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET token=excluded.token,until_ms=excluded.until_ms WHERE leases.until_ms<?',
      )
      .run(key, token, Date.now() + duration, Date.now());
    if (!result.changes) throw new ConflictException('店铺任务正在执行，请稍后刷新');
    const timer = setInterval(
      () =>
        this.db
          .prepare('UPDATE leases SET until_ms=? WHERE id=? AND token=?')
          .run(Date.now() + duration, key, token),
      30000,
    );
    try {
      return await fn();
    } finally {
      clearInterval(timer);
      this.db.prepare('DELETE FROM leases WHERE id=? AND token=?').run(key, token);
    }
  }
  close() {
    this.db.close();
  }
}
