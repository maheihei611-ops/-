// 单机本地开发数据层；不是 PostgreSQL 生产实现。
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync, chmodSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const defaultPath = fileURLToPath(new URL('../../../data/party-local.sqlite', import.meta.url));
export class LocalStore {
  constructor(path = process.env.PARTY_DB_PATH || defaultPath) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
    this.db.exec('CREATE TABLE IF NOT EXISTS saved_state (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, json TEXT NOT NULL, saved_at TEXT NOT NULL)');
    this.db.exec('CREATE TABLE IF NOT EXISTS reset_history (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, mode TEXT NOT NULL, backup_file TEXT NOT NULL, summary TEXT NOT NULL)');
    this.select = this.db.prepare('SELECT json FROM saved_state WHERE id=1');
    this.upsert = this.db.prepare(`INSERT INTO saved_state (id,version,json,saved_at) VALUES(1,6,?,?)
        ON CONFLICT(id) DO UPDATE SET version=excluded.version,json=excluded.json,saved_at=excluded.saved_at`);
    this.path = path;
  }
  load() {
    const row = this.select.get();
    return row ? JSON.parse(row.json) : null;
  }
  save(state) {
    this.db.exec('BEGIN IMMEDIATE');
    try { this.upsert.run(JSON.stringify(state), new Date().toISOString()); this.db.exec('COMMIT'); }
    catch(err){this.db.exec('ROLLBACK');throw err;}
  }
  // SQLite Online Backup API；不会复制不一致的 WAL 文件。备份文件只在服务器磁盘存在。
  async backupBeforeReset() {
    const folder=resolve(process.env.PARTY_BACKUP_DIR||join(dirname(this.path),'backups'));
    mkdirSync(folder,{recursive:true,mode:0o700});
    const filename=`reset-${new Date().toISOString().replaceAll(':','-').replaceAll('.','-')}-${randomBytes(5).toString('hex')}.sqlite`;
    const dest=join(folder,filename);
    try {
      await backup(this.db,dest);
      chmodSync(dest,0o600);
      return {path:dest,file:basename(dest)};
    }catch(err){try{unlinkSync(dest)}catch{}throw err;}
  }
  // 与状态变更位于同一个 SQLite 事务中。重置历史在 saved_state 之外独立保存。
  saveReset(state,{actor,mode,backupFile,removed}) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.upsert.run(JSON.stringify(state),new Date().toISOString());
      this.db.prepare('INSERT INTO reset_history(at,actor,mode,backup_file,summary) VALUES(?,?,?,?,?)')
        .run(new Date().toISOString(),actor,mode,backupFile,JSON.stringify(removed));
      this.db.exec('COMMIT');
    }catch(err){this.db.exec('ROLLBACK');throw err;}
  }
  getResetHistory(){return this.db.prepare('SELECT at,actor,mode,backup_file,summary FROM reset_history ORDER BY id DESC LIMIT 20').all().map(x=>({...x,summary:JSON.parse(x.summary)}));}
  close(){ this.db.close(); }
}
