import { DatabaseSync } from 'node:sqlite';
import { defaults } from './model.mjs';

export class Store {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA busy_timeout=3000;'+
      'CREATE TABLE IF NOT EXISTS state (id TEXT PRIMARY KEY, payload TEXT NOT NULL);');
    this.write = this.db.prepare('INSERT OR REPLACE INTO state VALUES (?, ?)');
    this.config = {...defaults, ...JSON.parse(this.db.prepare("SELECT payload FROM state WHERE id='config'").get()?.payload || '{}')};
    this.tasks = new Map(this.db.prepare("SELECT id,payload FROM state WHERE id!='config'").all().map(row=>[row.id,JSON.parse(row.payload)]));
  }
  configure(config) { this.write.run('config',JSON.stringify(config)); this.config = config; }
  save(task) { this.write.run(task.id, JSON.stringify(task)); this.tasks.set(task.id,task); }
  remove(id) { this.db.prepare('DELETE FROM state WHERE id=?').run(id); this.tasks.delete(id); }
  close() { this.db.close(); }
}
