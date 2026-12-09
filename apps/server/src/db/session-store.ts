import type { SessionDocument, SessionState } from "@silver-guide/runtime";
import type { Database } from "./database.ts";

const TERMINAL = ["cancelled", "blocked", "expired"];

export interface LineSessionRow {
  sessionId: string;
  lineUserId: string;
  guideId: string;
  guideVersion: number;
  state: SessionState;
  memo: SessionDocument | null;
  researchToken: string | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

export type InboxStatus = "pending" | "processed" | "failed" | "skipped";
export type ReplyStatus = "sent" | "failed" | "mock" | "none";

export interface InboxRow {
  eventId: string;
  lineUserId: string | null;
  payload: Record<string, unknown> | null;
  status: InboxStatus;
  replyStatus: ReplyStatus | null;
  receivedAt: number;
}

type Row = Record<string, unknown>;

const toSession = (r: Row): LineSessionRow => ({
  sessionId: String(r.session_id),
  lineUserId: String(r.line_user_id),
  guideId: String(r.guide_id),
  guideVersion: Number(r.guide_version),
  state: JSON.parse(String(r.state)) as SessionState,
  memo: r.memo === null ? null : (JSON.parse(String(r.memo)) as SessionDocument),
  researchToken: r.research_token === null ? null : String(r.research_token),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
  expiresAt: Number(r.expires_at),
});

/**
 * 本人のセッションと Webhook 受信箱。ここにある LINE user ID・回答・メモ・受信本文は個人情報で、
 * 期限（expires_at）を過ぎたら purgeExpired() で削除する。
 */
export class SessionStore {
  constructor(readonly db: Database) {}

  // --- sessions -----------------------------------------------------------

  insertSession(s: { lineUserId: string; state: SessionState; researchToken: string | null; now: number }): void {
    this.db
      .prepare(
        `INSERT INTO line_sessions
           (session_id, line_user_id, guide_id, guide_version, status, state, memo, research_token, created_at, updated_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
      )
      .run(
        s.state.sessionId,
        s.lineUserId,
        s.state.guideId,
        s.state.guideVersion,
        s.state.status,
        JSON.stringify(s.state),
        s.researchToken,
        s.state.createdAt,
        s.now,
        s.state.expiresAt,
      );
  }

  /** 状態を保存する。memo を渡したときだけメモを置き換える。 */
  saveSession(sessionId: string, state: SessionState, now: number, memo?: SessionDocument): void {
    if (memo) {
      this.db
        .prepare("UPDATE line_sessions SET status = ?, state = ?, memo = ?, updated_at = ? WHERE session_id = ?")
        .run(state.status, JSON.stringify(state), JSON.stringify(memo), now, sessionId);
    } else {
      this.db
        .prepare("UPDATE line_sessions SET status = ?, state = ?, updated_at = ? WHERE session_id = ?")
        .run(state.status, JSON.stringify(state), now, sessionId);
    }
  }

  getSession(sessionId: string): LineSessionRow | null {
    const r = this.db.prepare("SELECT * FROM line_sessions WHERE session_id = ?").get(sessionId) as Row | undefined;
    return r ? toSession(r) : null;
  }

  /** 進行中（終了状態でなく期限内）の最新のセッション。1人1件の前提（D-09）。 */
  activeSession(lineUserId: string, now: number): LineSessionRow | null {
    const r = this.db
      .prepare(
        `SELECT * FROM line_sessions
         WHERE line_user_id = ? AND expires_at > ? AND status NOT IN (${TERMINAL.map(() => "?").join(", ")})
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(lineUserId, now, ...TERMINAL) as Row | undefined;
    return r ? toSession(r) : null;
  }

  /** 期限内で、メモを持つ最新のセッション（完了画面用）。 */
  latestWithMemo(lineUserId: string, now: number): LineSessionRow | null {
    const r = this.db
      .prepare(
        `SELECT * FROM line_sessions WHERE line_user_id = ? AND expires_at > ? AND memo IS NOT NULL
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(lineUserId, now) as Row | undefined;
    return r ? toSession(r) : null;
  }

  /** 本人のセッションをすべて消す（友だち解除・切り替え時）。 */
  deleteSessionsForUser(lineUserId: string): number {
    return Number(this.db.prepare("DELETE FROM line_sessions WHERE line_user_id = ?").run(lineUserId).changes);
  }

  deleteSession(sessionId: string): void {
    this.db.prepare("DELETE FROM line_sessions WHERE session_id = ?").run(sessionId);
  }

  // --- inbox --------------------------------------------------------------

  /** 受信イベントを保存する。同じ event_id が既にあれば false（重複）。 */
  enqueue(e: { eventId: string; lineUserId: string | null; payload: unknown; receivedAt: number; expiresAt: number }): boolean {
    const r = this.db
      .prepare(
        `INSERT OR IGNORE INTO line_inbox (event_id, line_user_id, payload, status, received_at, expires_at)
         VALUES (?, ?, ?, 'pending', ?, ?)`,
      )
      .run(e.eventId, e.lineUserId, JSON.stringify(e.payload), e.receivedAt, e.expiresAt);
    return Number(r.changes) > 0;
  }

  pending(): InboxRow[] {
    return (
      this.db.prepare("SELECT * FROM line_inbox WHERE status = 'pending' ORDER BY received_at, rowid").all() as Row[]
    ).map((r) => ({
      eventId: String(r.event_id),
      lineUserId: r.line_user_id === null ? null : String(r.line_user_id),
      payload: r.payload === null ? null : (JSON.parse(String(r.payload)) as Record<string, unknown>),
      status: r.status as InboxStatus,
      replyStatus: (r.reply_status ?? null) as ReplyStatus | null,
      receivedAt: Number(r.received_at),
    }));
  }

  /** 処理結果を記録し、受信本文（個人情報）を消す。 */
  finish(eventId: string, status: Exclude<InboxStatus, "pending">, now: number, error: string | null = null): void {
    this.db
      .prepare("UPDATE line_inbox SET status = ?, payload = NULL, error = ?, processed_at = ? WHERE event_id = ?")
      .run(status, error, now, eventId);
  }

  setReplyStatus(eventId: string, reply: ReplyStatus, error: string | null = null): void {
    this.db
      .prepare("UPDATE line_inbox SET reply_status = ?, error = COALESCE(?, error) WHERE event_id = ?")
      .run(reply, error, eventId);
  }

  inboxStatus(eventId: string): { status: InboxStatus; replyStatus: ReplyStatus | null; hasPayload: boolean } | null {
    const r = this.db.prepare("SELECT status, reply_status, payload FROM line_inbox WHERE event_id = ?").get(eventId) as
      | Row
      | undefined;
    return r
      ? {
          status: r.status as InboxStatus,
          replyStatus: (r.reply_status ?? null) as ReplyStatus | null,
          hasPayload: r.payload !== null,
        }
      : null;
  }
}
