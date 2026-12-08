import {
  prompt,
  startSession,
  step,
  type OutputIntent,
  type PinnedGuide,
  type SessionDocument,
  type SessionEvent,
} from "@silver-guide/runtime";
import { transaction } from "../db/database.ts";
import type { LineSessionRow, SessionStore } from "../db/session-store.ts";
import type { Store } from "../db/store.ts";
import { lookupPublicGuide } from "../services/guides.ts";
import type { LineClient } from "./client.ts";
import { decodePostback, plainMessages, sessionTag, toLineMessages, type LineTextMessage } from "./messages.ts";
import type { WebhookBody } from "./webhook.ts";

export interface ProcessorDeps {
  store: Store;
  sessions: SessionStore;
  client: LineClient;
  now: () => number;
  newId: () => string;
  /** セッションと受信データの保存期間（D-01：作成から24時間）。 */
  ttlMs: number;
  /** 完了画面（LIFF）のURL。未設定なら案内しない。 */
  liffUrl: string | null;
  /** 研究用の記録（D-04）。セッションに評価トークンがあるときだけ呼ばれる。 */
  research?: {
    claim: (token: string, guideId: string, now: number) => boolean;
    record: (token: string, name: string, guideId: string, guideVersion: number, now: number) => void;
  };
}

const CODE = "[2-9a-hjkmnp-z]{10}";
const START_PATTERN = new RegExp(`開始コード\\s*:?\\s*(${CODE})`);
const BARE_CODE = new RegExp(`^(${CODE})$`);
const EVAL_PATTERN = /評価\s*:?\s*(E-[A-Z0-9]{6})/;

/** 本人が送った文から開始コード（と評価トークン）を読む。 */
export function parseStartText(raw: string): { code: string; evalToken: string | null } | null {
  const text = raw.normalize("NFKC").trim();
  const m = START_PATTERN.exec(text) ?? BARE_CODE.exec(text);
  if (!m) return null;
  return { code: m[1]!, evalToken: EVAL_PATTERN.exec(text)?.[1] ?? null };
}

const TEXT = {
  greeting: [
    "友だち追加ありがとうございます。Silver Guideです。",
    "（行政の公式の窓口ではありません）",
    "ご家族から届いたページの「LINEで始める」を押すか、「開始コード：」に続く10文字を送ってください。",
  ].join("\n"),
  noSession: [
    "今、進めている手続きはありません。",
    "ご家族から届いたページの「LINEで始める」を押すか、開始コードを送ってください。",
    "（保存の期限を過ぎた答えは、消えています）",
  ].join("\n"),
  group: "Silver Guideは、1対1のトークで使ってください。",
  notFound: "開始コードが見つかりません。ご家族から届いたリンクを、もう一度開いてください。",
  withdrawn: "このガイドは公開を終了しました。今は新しく始められません。",
  resume: "続きから始めます。",
  otherSessionButton: "前の手続きのボタンです。今の手続きの質問に答えてください。",
  nonText: "文字か、ボタンで答えてください。",
};

/**
 * LINE の Webhook イベントを処理する。
 * 受け取ったイベントは先に受信箱へ保存し（重複は webhookEventId で除く）、1件ずつ順番に処理する。
 * 状態の保存と処理済みの記録は同じトランザクションで行い、返信はその後に送る。
 * 返信に失敗しても状態は確定済みで、同じイベントが再送されても二重に適用しない。
 */
export class LineProcessor {
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly deps: ProcessorDeps) {}

  /** Webhook から呼ばれる。保存だけを行い、処理は drain() に任せる。 */
  accept(body: WebhookBody): void {
    const now = this.deps.now();
    for (const event of body.events) {
      const eventId = typeof event.webhookEventId === "string" ? event.webhookEventId : null;
      if (!eventId) continue;
      const source = event.source as { type?: unknown; userId?: unknown } | undefined;
      const userId = source?.type === "user" && typeof source.userId === "string" ? source.userId : null;
      this.deps.sessions.enqueue({ eventId, lineUserId: userId, payload: event, receivedAt: now, expiresAt: now + this.deps.ttlMs });
    }
    void this.drain();
  }

  /** 受信箱の未処理イベントを順に処理する。起動時にも呼び、再起動前の取りこぼしを処理する。 */
  drain(): Promise<void> {
    this.chain = this.chain.then(async () => {
      for (const row of this.deps.sessions.pending()) {
        await this.processOne(row.eventId, row.payload ?? {});
      }
    });
    return this.chain;
  }

  private async processOne(eventId: string, event: Record<string, unknown>): Promise<void> {
    const { sessions } = this.deps;
    let messages: LineTextMessage[] | null;
    try {
      messages = transaction(sessions.db, () => {
        const out = this.handle(event, this.deps.now());
        sessions.finish(eventId, out === null ? "skipped" : "processed", this.deps.now());
        return out;
      });
    } catch {
      sessions.finish(eventId, "failed", this.deps.now(), "handler_error");
      return;
    }
    const replyToken = typeof event.replyToken === "string" ? event.replyToken : null;
    if (!messages || messages.length === 0 || !replyToken) {
      sessions.setReplyStatus(eventId, "none");
      return;
    }
    const sent = await this.deps.client.reply(replyToken, messages);
    if (!sent.ok) sessions.setReplyStatus(eventId, "failed", sent.error);
    else sessions.setReplyStatus(eventId, this.deps.client.mode === "mock" ? "mock" : "sent");
  }

  /** 1件のイベントを処理し、返信を返す。null は対象外（記録だけ残す）。 */
  private handle(event: Record<string, unknown>, now: number): LineTextMessage[] | null {
    const source = event.source as { type?: unknown; userId?: unknown } | undefined;
    const type = event.type;
    if (source?.type !== "user" || typeof source.userId !== "string") {
      return type === "message" ? plainMessages([TEXT.group]) : null;
    }
    const userId = source.userId;

    switch (type) {
      case "follow":
        return plainMessages([TEXT.greeting]);
      case "unfollow":
        // 友だち解除（ブロック）されたら、本人のセッションと回答を消す（D-09 #6）。
        this.deps.sessions.deleteSessionsForUser(userId);
        return [];
      case "message": {
        const message = event.message as { type?: unknown; text?: unknown } | undefined;
        if (message?.type !== "text" || typeof message.text !== "string") {
          const active = this.deps.sessions.activeSession(userId, now);
          return active ? this.resend(active, now, [TEXT.nonText]) : plainMessages([TEXT.noSession]);
        }
        const start = parseStartText(message.text);
        if (start) return this.startOrConfirm(userId, start.code, start.evalToken, now);
        return this.stepActive(userId, { type: "text", text: message.text.slice(0, 2000) }, now);
      }
      case "postback": {
        const postback = decodePostback((event.postback as { data?: unknown } | undefined)?.data);
        const active = this.deps.sessions.activeSession(userId, now);
        if (!postback) return active ? this.resend(active, now) : plainMessages([TEXT.noSession]);
        if (postback.kind === "switch") {
          this.deps.sessions.deleteSessionsForUser(userId);
          return this.startOrConfirm(userId, postback.code, postback.evalToken, now);
        }
        if (postback.kind === "keep") return active ? this.resend(active, now, [TEXT.resume]) : plainMessages([TEXT.noSession]);
        if (!active) return plainMessages([TEXT.noSession]);
        if (sessionTag(active.sessionId) !== postback.sessionTag) return this.resend(active, now, [TEXT.otherSessionButton]);
        return this.stepActive(userId, postback.action, now);
      }
      default:
        return null;
    }
  }

  private pinnedFor(row: LineSessionRow): { pinned: PinnedGuide; revoked: boolean } | null {
    const version = this.deps.store.getVersion(row.guideId, row.guideVersion);
    if (!version) return null;
    return {
      pinned: { guide: version.definition, version: version.version, contentHash: version.contentHash },
      revoked: version.status === "revoked",
    };
  }

  /** 進行中のセッションにイベントを渡す。ガイドが失効していれば停止させる。 */
  private stepActive(userId: string, event: SessionEvent, now: number): LineTextMessage[] {
    const active = this.deps.sessions.activeSession(userId, now);
    if (!active) return plainMessages([TEXT.noSession]);
    const found = this.pinnedFor(active);
    if (!found) return plainMessages([TEXT.noSession]);
    const effective: SessionEvent = found.revoked ? { type: "guide_revoked" } : event;
    const r = step(found.pinned, active.state, effective, { now });

    const memo = r.outputs.find(
      (o): o is Extract<OutputIntent, { kind: "document" }> => o.kind === "document" && o.document.kind === "l2_memo",
    )?.document as SessionDocument | undefined;
    if (r.state.status === "cancelled") this.deps.sessions.deleteSession(active.sessionId);
    else this.deps.sessions.saveSession(active.sessionId, r.state, now, memo);
    this.recordAll(r.outputs, active, now);

    const after = memo && this.deps.liffUrl ? [`メモは、こちらの画面でも見られます。\n${this.deps.liffUrl}`] : [];
    return toLineMessages(r.outputs, active.sessionId, { after });
  }

  /** 開始コードを受け取った。同じガイドなら続きを、別のガイドなら切り替えを本人に確認する。 */
  private startOrConfirm(userId: string, code: string, evalToken: string | null, now: number): LineTextMessage[] {
    const found = lookupPublicGuide(this.deps.store, code);
    if (found.kind === "not_found") return plainMessages([TEXT.notFound]);
    if (found.kind === "withdrawn") return plainMessages([TEXT.withdrawn]);

    const active = this.deps.sessions.activeSession(userId, now);
    if (active && active.guideId === found.row.guideId) return this.resend(active, now, [TEXT.resume]);
    if (active) {
      const current = this.pinnedFor(active)?.pinned.guide.plainTitle ?? "前の手続き";
      return plainMessages(
        [
          `今「${current}」の準備の途中です。\n新しく「${found.summary.plainTitle}」を始めますか？\n新しく始めると、前の答えは消えます。`,
        ],
        [
          { label: "新しく始める", postback: { kind: "switch", code, evalToken } },
          { label: "今のを続ける", postback: { kind: "keep" } },
        ],
      );
    }

    const pinned: PinnedGuide = {
      guide: found.row.definition,
      version: found.row.version,
      contentHash: found.row.contentHash,
    };
    const started = startSession(pinned, { sessionId: this.deps.newId(), now, ttlMs: this.deps.ttlMs });
    const token = evalToken && this.deps.research?.claim(evalToken, found.row.guideId, now) ? evalToken : null;
    this.deps.sessions.insertSession({ lineUserId: userId, state: started.state, researchToken: token, now });
    // セッションを作っただけでは開始（L0）ではない。本人が「始める」を押したときに記録する。
    this.deps.store.audit("session_created", now, { guideId: pinned.guide.guideId, guideVersion: pinned.version });
    if (token) this.deps.research?.record(token, "session_created", pinned.guide.guideId, pinned.version, now);
    return toLineMessages(started.outputs, started.state.sessionId);
  }

  /** 今の質問を出し直す（状態は変えない）。 */
  private resend(active: LineSessionRow, now: number, before: string[] = []): LineTextMessage[] {
    const found = this.pinnedFor(active);
    if (!found) return plainMessages([TEXT.noSession]);
    if (found.revoked) return this.stepActive(active.lineUserId, { type: "guide_revoked" }, now);
    return toLineMessages(prompt(found.pinned, active.state), active.sessionId, { before });
  }

  /** 計測の記録。監査ログには本人の識別子を入れない（D-04）。 */
  private recordAll(outputs: OutputIntent[], row: LineSessionRow, now: number): void {
    for (const o of outputs) {
      if (o.kind !== "record") continue;
      this.deps.store.audit(o.name, now, { guideId: row.guideId, guideVersion: row.guideVersion });
      if (row.researchToken) this.deps.research?.record(row.researchToken, o.name, row.guideId, row.guideVersion, now);
    }
  }
}
