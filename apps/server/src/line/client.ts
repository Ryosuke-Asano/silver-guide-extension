import type { LineTextMessage } from "./messages.ts";

export type ReplyResult = { ok: true } | { ok: false; error: string };

/** LINE への送信口。返信（reply）だけを使い、プッシュ送信はしない（D-09 #3）。 */
export interface LineClient {
  readonly mode: "live" | "mock";
  reply(replyToken: string, messages: LineTextMessage[]): Promise<ReplyResult>;
}

const REPLY_ENDPOINT = "https://api.line.me/v2/bot/message/reply";

/**
 * Messaging API の返信クライアント。
 * 通信エラー・5xx は一度だけすぐ再試行する（返信トークンは短時間で無効になるため、それ以上は待たない）。
 * 失敗の内容は状態コードだけを返し、本文や個人情報は含めない。
 */
export function createLineApiClient(options: {
  accessToken: string;
  fetch?: typeof fetch;
  retryDelayMs?: number;
  timeoutMs?: number;
}): LineClient {
  const doFetch = options.fetch ?? fetch;
  const attempt = async (replyToken: string, messages: LineTextMessage[]): Promise<ReplyResult & { retry?: boolean }> => {
    try {
      const res = await doFetch(REPLY_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${options.accessToken}` },
        body: JSON.stringify({ replyToken, messages }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
      });
      if (res.ok) return { ok: true };
      return { ok: false, error: `http_${res.status}`, retry: res.status >= 500 };
    } catch {
      return { ok: false, error: "network_error", retry: true };
    }
  };
  return {
    mode: "live",
    async reply(replyToken, messages) {
      if (messages.length === 0) return { ok: true };
      const first = await attempt(replyToken, messages);
      if (first.ok || !first.retry) return first.ok ? { ok: true } : { ok: false, error: first.error };
      await new Promise((r) => setTimeout(r, options.retryDelayMs ?? 300));
      const second = await attempt(replyToken, messages);
      return second.ok ? { ok: true } : { ok: false, error: second.error };
    },
  };
}

/** アクセストークンが未設定のときの送信口。送ったつもりの内容を記録するだけ（実LINEの検証にはならない）。 */
export function createMockLineClient(): LineClient & { sent: Array<{ replyToken: string; messages: LineTextMessage[] }> } {
  const sent: Array<{ replyToken: string; messages: LineTextMessage[] }> = [];
  return {
    mode: "mock",
    sent,
    async reply(replyToken, messages) {
      sent.push({ replyToken, messages });
      return { ok: true };
    },
  };
}
