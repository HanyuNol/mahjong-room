import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface Migration {
  version: number;
  sql: string;
}

export const ACCOUNT_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        nickname TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX idx_sessions_account ON sessions(account_id);

      CREATE TABLE online_hand_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        room_instance_id TEXT NOT NULL,
        room_code TEXT NOT NULL,
        round INTEGER NOT NULL,
        seat INTEGER NOT NULL,
        played_at TEXT NOT NULL,
        win INTEGER NOT NULL,
        total_fan INTEGER NOT NULL,
        score_change INTEGER NOT NULL,
        rule_json TEXT NOT NULL,
        hand_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(account_id, room_instance_id, round)
      );
      CREATE INDEX idx_online_hand_records_account_played
        ON online_hand_records(account_id, played_at DESC, id DESC);
    `,
  },
];

export interface OpenDatabaseOptions {
  path: string;
  now?: () => number;
}

export function openAccountDatabase(options: OpenDatabaseOptions): DatabaseSync {
  const { path } = options;
  const now = options.now ?? (() => Date.now());
  if (path !== ':memory:') {
    try {
      mkdirSync(dirname(path), { recursive: true });
    } catch (error) {
      throw new Error(
        `无法创建数据库目录：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(path);
  } catch (error) {
    throw new Error(
      `无法打开 SQLite 数据库 ${path}：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  try {
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA busy_timeout = 5000');
    if (path !== ':memory:') {
      db.exec('PRAGMA journal_mode = WAL');
    }
    runMigrations(db, now);
    return db;
  } catch (error) {
    try {
      db.close();
    } catch {
      // 忽略关闭异常
    }
    if (error instanceof Error && error.message.startsWith('数据库迁移失败')) {
      throw error;
    }
    throw new Error(
      `初始化 SQLite 数据库失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function runMigrations(db: DatabaseSync, now: () => number): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all();
  const applied = new Set(appliedRows.map((row) => Number(row.version)));
  for (const migration of ACCOUNT_MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN');
    try {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        new Date(now()).toISOString(),
      );
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // 忽略回滚异常
      }
      throw new Error(
        `数据库迁移失败（版本 ${migration.version}）：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
