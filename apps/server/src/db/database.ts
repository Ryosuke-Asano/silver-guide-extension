import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Database = DatabaseSync;

/**
 * 連番のマイグレーション。適用済みの番号は PRAGMA user_version に保存する。
 * 既存の要素は書き換えず、変更は新しい要素として追加する。
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE guides (
    guide_id    TEXT PRIMARY KEY,
    public_code TEXT UNIQUE,
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE guide_versions (
    guide_id      TEXT NOT NULL REFERENCES guides(guide_id),
    version       INTEGER NOT NULL CHECK (version >= 1),
    status        TEXT NOT NULL CHECK (status IN ('candidate', 'published', 'rejected', 'revoked')),
    definition    TEXT NOT NULL,
    content_hash  TEXT NOT NULL,
    source_url    TEXT NOT NULL,
    findings      TEXT NOT NULL,
    origin        TEXT NOT NULL CHECK (origin IN ('fixture', 'compiler')),
    created_at    INTEGER NOT NULL,
    decided_by    TEXT,
    decided_at    INTEGER,
    decision_note TEXT,
    revoked_by    TEXT,
    revoked_at    INTEGER,
    revoke_reason TEXT,
    PRIMARY KEY (guide_id, version)
  );
  CREATE INDEX guide_versions_by_source ON guide_versions (source_url, status);

  CREATE TABLE source_snapshots (
    guide_id  TEXT NOT NULL,
    version   INTEGER NOT NULL,
    source_id TEXT NOT NULL,
    sha256    TEXT NOT NULL,
    body      TEXT NOT NULL,
    PRIMARY KEY (guide_id, version, source_id),
    FOREIGN KEY (guide_id, version) REFERENCES guide_versions (guide_id, version)
  );

  CREATE TABLE conversions (
    id             TEXT PRIMARY KEY,
    owner_hash     TEXT NOT NULL,
    requested_url  TEXT NOT NULL,
    normalized_url TEXT,
    state          TEXT NOT NULL CHECK (state IN ('processing', 'linked', 'unsupported', 'failed')),
    reason         TEXT,
    guide_id       TEXT,
    guide_version  INTEGER,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  CREATE INDEX conversions_by_owner ON conversions (owner_hash, created_at);

  -- 監査・計測。本人の回答・LINE user ID・依頼者の Cookie は入れない。
  CREATE TABLE audit_events (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    guide_id      TEXT,
    guide_version INTEGER,
    actor         TEXT,
    at            INTEGER NOT NULL
  );
  CREATE INDEX audit_events_by_time ON audit_events (at);
  `,
];

export function openDatabase(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  migrate(db);
  return db;
}

export function schemaVersion(db: Database): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  return row.user_version;
}

export function migrate(db: Database): void {
  const current = schemaVersion(db);
  if (current > MIGRATIONS.length) {
    throw new Error(`database schema v${current} is newer than this server (v${MIGRATIONS.length})`);
  }
  for (let i = current; i < MIGRATIONS.length; i += 1) {
    transaction(db, () => {
      db.exec(MIGRATIONS[i]!);
      db.exec(`PRAGMA user_version = ${i + 1}`);
    });
  }
}

/** 関数の中の更新をまとめて確定する。例外時は取り消す。入れ子にはしない。 */
export function transaction<T>(db: Database, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
