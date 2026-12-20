import type { Hono } from "hono";
import { verifySignature } from "./signature.ts";

/** Webhook 本文の最小限の形。各イベントの中身は処理側で検査する。 */
export interface WebhookBody {
  destination?: string;
  events: Array<Record<string, unknown>>;
}

export interface WebhookDeps {
  /** 未設定なら Webhook は 503 を返す（「設定待ち」）。 */
  channelSecret: string | null;
  /** 署名が正しいリクエストのイベントを受け取る。保存（inbox）までをここで行う。 */
  accept: (body: WebhookBody) => void;
}

const MAX_BODY_BYTES = 1024 * 1024;

/**
 * POST /api/line/webhook
 * 署名を JSON 解析より先に検証し、不正なら状態更新も返信もしない。本文はログに出さない。
 */
export function registerLineWebhook(app: Hono, deps: WebhookDeps): void {
  app.post("/api/line/webhook", async (c) => {
    if (!deps.channelSecret) return c.json({ error: "line_not_configured" }, 503);
    const length = Number(c.req.header("content-length") ?? 0);
    if (length > MAX_BODY_BYTES) return c.json({ error: "too_large" }, 413);

    const raw = new Uint8Array(await c.req.arrayBuffer());
    if (raw.byteLength > MAX_BODY_BYTES) return c.json({ error: "too_large" }, 413);
    if (!verifySignature(deps.channelSecret, raw, c.req.header("x-line-signature"))) {
      return c.json({ error: "invalid_signature" }, 401);
    }

    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    } catch {
      return c.json({ error: "invalid_body" }, 400);
    }
    const events = (body as { events?: unknown } | null)?.events;
    if (!Array.isArray(events) || !events.every((e) => e !== null && typeof e === "object" && !Array.isArray(e))) {
      return c.json({ error: "invalid_body" }, 400);
    }

    // 署名付きの空配列は、LINE の「検証」ボタンからの疎通確認。
    if (events.length > 0) deps.accept(body as WebhookBody);
    return c.json({ ok: true });
  });
}
