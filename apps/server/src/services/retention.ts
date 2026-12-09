import type { Database } from "../db/database.ts";

export const DAY_MS = 24 * 60 * 60 * 1000;

export interface RetentionPolicy {
  /** 監査ログ・変換履歴を残す期間（既定90日、記録時刻から数える）。 */
  auditRetentionMs: number;
}

export interface PurgeResult {
  sessions: number;
  inbox: number;
  auditEvents: number;
  conversions: number;
}

/**
 * 期限を過ぎたデータを削除する。
 * - セッション（LINE user ID・回答・メモ）と受信箱：expires_at（作成から24時間）を過ぎたもの
 * - 監査ログ・変換履歴：記録から保持期間を過ぎたもの
 * 削除後に WAL をチェックポイントし、削除前の内容がログファイルに残る時間を短くする。
 * バックアップやLINE・外部サービス側のデータはここでは消せない。
 */
export function purgeExpired(db: Database, now: number, policy: RetentionPolicy): PurgeResult {
  const run = (sql: string, ...params: number[]) => Number(db.prepare(sql).run(...params).changes);
  const result: PurgeResult = {
    sessions: run("DELETE FROM line_sessions WHERE expires_at <= ?", now),
    inbox: run("DELETE FROM line_inbox WHERE expires_at <= ?", now),
    auditEvents: run("DELETE FROM audit_events WHERE at < ?", now - policy.auditRetentionMs),
    conversions: run("DELETE FROM conversions WHERE created_at < ?", now - policy.auditRetentionMs),
  };
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch {
    // メモリDBなど WAL でない場合は何もしない
  }
  return result;
}

/** 起動時に一度、その後は一定間隔で期限処理を行う。止める関数を返す。 */
export function startPurgeJob(
  db: Database,
  options: { now: () => number; intervalMs: number; policy: RetentionPolicy; log?: (r: PurgeResult) => void },
): () => void {
  const tick = () => {
    const r = purgeExpired(db, options.now(), options.policy);
    if (r.sessions + r.inbox + r.auditEvents + r.conversions > 0) options.log?.(r);
  };
  tick();
  const timer = setInterval(tick, options.intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
