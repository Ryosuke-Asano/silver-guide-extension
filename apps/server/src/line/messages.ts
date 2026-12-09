import type { ActionEvent, OutputIntent } from "@silver-guide/runtime";

/** LINE Messaging API のテキストメッセージ（使う範囲だけ）。 */
export interface LineTextMessage {
  type: "text";
  text: string;
  quickReply?: {
    items: Array<{ type: "action"; action: { type: "postback"; label: string; data: string; displayText: string } }>;
  };
}

const MAX_MESSAGES = 5;
const MAX_TEXT = 5000;
const MAX_QUICK_REPLIES = 13;
const MAX_POSTBACK_DATA = 300;
const MAX_LABEL = 20;

/** ボタンが属するセッションを識別する短いID（D-09 #5）。 */
export const sessionTag = (sessionId: string) => sessionId.replace(/-/g, "").slice(0, 12);

export type Postback =
  | { kind: "action"; sessionTag: string; action: ActionEvent }
  /** 別のガイドへの切り替えを本人が選んだ */
  | { kind: "switch"; code: string; evalToken: string | null }
  /** 切り替えずに今のガイドを続ける */
  | { kind: "keep" };

export function encodePostback(p: Postback): string {
  switch (p.kind) {
    case "action":
      return JSON.stringify({ s: p.sessionTag, a: p.action });
    case "switch":
      return JSON.stringify({ k: "switch", c: p.code, ...(p.evalToken ? { e: p.evalToken } : {}) });
    case "keep":
      return JSON.stringify({ k: "keep" });
  }
}

const ACTION_TYPES = new Set(["consent", "answer", "confirm", "command", "correct", "review", "saved"]);

/** postback の data を読む。想定外の形は null（Runtime には渡さない）。 */
export function decodePostback(data: unknown): Postback | null {
  if (typeof data !== "string" || data.length > MAX_POSTBACK_DATA) return null;
  let v: unknown;
  try {
    v = JSON.parse(data);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.k === "switch" && typeof o.c === "string") {
    return { kind: "switch", code: o.c, evalToken: typeof o.e === "string" ? o.e : null };
  }
  if (o.k === "keep") return { kind: "keep" };
  const a = o.a as Record<string, unknown> | undefined;
  if (typeof o.s === "string" && a && typeof a === "object" && ACTION_TYPES.has(String(a.type)) && typeof a.revision === "number") {
    return { kind: "action", sessionTag: o.s, action: a as unknown as ActionEvent };
  }
  return null;
}

const truncate = (s: string, max: number) => ([...s].length <= max ? s : `${[...s].slice(0, max - 1).join("")}…`);

export interface QuickReplyInput {
  label: string;
  postback: Postback;
}

function quickReply(items: QuickReplyInput[]): LineTextMessage["quickReply"] | undefined {
  const built = items
    .map((q) => ({ label: truncate(q.label, MAX_LABEL), data: encodePostback(q.postback) }))
    .filter((q) => q.data.length <= MAX_POSTBACK_DATA)
    .slice(0, MAX_QUICK_REPLIES)
    .map((q) => ({ type: "action" as const, action: { type: "postback" as const, label: q.label, data: q.data, displayText: q.label } }));
  return built.length > 0 ? { items: built } : undefined;
}

/**
 * Runtime の出力を LINE の返信（最大5件）にする。
 * クイックリプライは最後のメッセージにだけ表示されるため、最後のボタン群を最後のメッセージに付ける。
 */
export function toLineMessages(
  outputs: OutputIntent[],
  sessionId: string,
  extra: { before?: string[]; after?: string[] } = {},
): LineTextMessage[] {
  const tag = sessionTag(sessionId);
  const texts: string[] = [...(extra.before ?? [])];
  let replies: QuickReplyInput[] = [];
  for (const o of outputs) {
    if (o.kind === "message") {
      texts.push(o.text);
      if (o.quickReplies.length > 0) {
        replies = o.quickReplies.map((q) => ({ label: q.label, postback: { kind: "action", sessionTag: tag, action: q.action } }));
      }
    } else if (o.kind === "document") {
      texts.push(o.document.text);
    }
  }
  texts.push(...(extra.after ?? []));
  return plainMessages(texts, replies);
}

/** テキスト列とボタンから返信を組み立てる（5件を超える分は最後の1件にまとめる）。 */
export function plainMessages(texts: string[], replies: QuickReplyInput[] = []): LineTextMessage[] {
  const nonEmpty = texts.filter((t) => t.trim().length > 0);
  const merged =
    nonEmpty.length <= MAX_MESSAGES
      ? nonEmpty
      : [...nonEmpty.slice(0, MAX_MESSAGES - 1), nonEmpty.slice(MAX_MESSAGES - 1).join("\n\n")];
  const messages: LineTextMessage[] = merged.map((text) => ({ type: "text", text: truncate(text, MAX_TEXT) }));
  const qr = quickReply(replies);
  if (qr && messages.length > 0) messages[messages.length - 1]!.quickReply = qr;
  return messages;
}
