import { SAKURA_CERTIFICATE, SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { SessionStore } from "../db/session-store.ts";
import { approve, revoke } from "../services/approval.ts";
import { DAY_MS } from "../services/retention.ts";
import { CERTIFICATE_URL, MOVING_URL, testDeps } from "../test-support.ts";
import { createMockLineClient, type LineClient } from "./client.ts";
import type { LineTextMessage } from "./messages.ts";
import { LineProcessor, parseStartText } from "./processor.ts";

const MOVING_CODE = "mvngcdx234";
const CERT_CODE = "crtcdxyz23";

async function setup(options: { client?: LineClient; liffUrl?: string | null } = {}) {
  const t = testDeps();
  const ctx = { store: t.store, now: t.now, allowFictional: true };
  for (const [url, id, code] of [
    [MOVING_URL, SAKURA_MOVING.guideId, MOVING_CODE],
    [CERTIFICATE_URL, SAKURA_CERTIFICATE.guideId, CERT_CODE],
  ] as const) {
    const r = t.conversions.request("owner", url);
    await t.conversions.process(r.id);
    await approve({ ...ctx, newCode: () => code }, { guideId: id, version: 1, by: "担当A" });
  }
  const sessions = new SessionStore(t.store.db);
  const mock = createMockLineClient();
  const client = options.client ?? mock;
  let seq = 0;
  const processor = new LineProcessor({
    store: t.store,
    sessions,
    client,
    now: t.now,
    newId: () => `${String((seq += 1)).padStart(8, "0")}-aaaa-4bbb-8ccc-${String(seq).padStart(12, "0")}`,
    ttlMs: DAY_MS,
    liffUrl: options.liffUrl ?? null,
  });

  let eventSeq = 0;
  const send = async (user: string, event: Record<string, unknown>, id = `ev-${(eventSeq += 1)}`) => {
    processor.accept({ events: [{ webhookEventId: id, replyToken: `rt-${id}`, source: { type: "user", userId: user }, ...event }] });
    await processor.drain();
    return id;
  };
  const text = (user: string, value: string) => send(user, { type: "message", message: { type: "text", text: value } });
  const last = (): LineTextMessage[] => mock.sent.at(-1)?.messages ?? [];
  const lastText = () => last().map((m) => m.text).join("\n---\n");
  const buttons = () => last().at(-1)?.quickReply?.items.map((i) => i.action) ?? [];
  const tap = async (user: string, label: string) => {
    const b = buttons().find((x) => x.label === label);
    if (!b) throw new Error(`no button ${label} in ${buttons().map((x) => x.label).join(",")}`);
    return send(user, { type: "postback", postback: { data: b.data } });
  };
  return { t, ctx, sessions, processor, mock, send, text, last, lastText, buttons, tap };
}

describe("parseStartText", () => {
  it.each([
    ["開始コード：mvngcdx234", { code: "mvngcdx234", evalToken: null }],
    ["開始コード:mvngcdx234 評価：E-AB12CD", { code: "mvngcdx234", evalToken: "E-AB12CD" }],
    ["  mvngcdx234 ", { code: "mvngcdx234", evalToken: null }],
    ["お願いします\n開始コード：mvngcdx234", { code: "mvngcdx234", evalToken: null }],
  ])("reads %s", (input, expected) => {
    expect(parseStartText(input)).toEqual(expected);
  });

  it.each(["はい", "開始コード：short", "2026年11月30日", "mvngcdx2342"])("ignores %s", (input) => {
    expect(parseStartText(input)).toBeNull();
  });
});

describe("starting from LINE (SG-07)", () => {
  it("greets on follow without creating a session", async () => {
    const s = await setup();
    await s.send("U1", { type: "follow" });
    expect(s.lastText()).toContain("開始コード");
    expect(s.sessions.activeSession("U1", s.t.now())).toBeNull();
  });

  it("creates a session from a start code but records L0 only after 始める", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    expect(s.lastText()).toContain("公式の窓口ではありません");
    expect(s.sessions.activeSession("U1", s.t.now())?.state.status).toBe("awaiting_consent");
    expect(s.t.store.auditEvents().map((e) => e.name)).not.toContain("l0_started");
    await s.tap("U1", "始める");
    expect(s.lastText()).toContain("新しい住所に、もう住み始めましたか？");
    expect(s.t.store.auditEvents().map((e) => e.name)).toContain("l0_started");
  });

  it("explains unknown and withdrawn codes", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：zzzzzzzzzz");
    expect(s.lastText()).toContain("開始コードが見つかりません");
    revoke(s.ctx, { guideId: SAKURA_MOVING.guideId, version: 1, by: "担当A", reason: "更新" });
    await s.text("U1", "開始コード：mvngcdx234");
    expect(s.lastText()).toContain("公開を終了しました");
  });

  it("guides users who write without a session", async () => {
    const s = await setup();
    await s.text("U1", "こんにちは");
    expect(s.lastText()).toContain("今、進めている手続きはありません");
  });
});

describe("conversation over LINE", () => {
  it("reaches the L2 memo and keeps it for the completion screen", async () => {
    const s = await setup({ liffUrl: "https://liff.line.me/1234-abcd" });
    await s.text("U1", "開始コード：mvngcdx234");
    await s.tap("U1", "始める");
    await s.tap("U1", "はい");
    await s.text("U1", "2026年11月30日");
    await s.tap("U1", "はい");
    await s.text("U1", "さくら市中央1-2-3");
    await s.tap("U1", "はい");
    await s.tap("U1", "本人");
    await s.text("U1", "2");
    await s.tap("U1", "はい");
    await s.tap("U1", "いいえ");
    await s.tap("U1", "はい");
    expect(s.lastText()).toContain("【窓口メモ】転入届（開発用・架空）");
    expect(s.lastText()).toContain("https://liff.line.me/1234-abcd");
    const row = s.sessions.latestWithMemo("U1", s.t.now());
    expect(row?.memo?.kind).toBe("l2_memo");
    await s.tap("U1", "保存した");
    expect(s.t.store.auditEvents().map((e) => e.name)).toContain("l2_self_confirmed");
  });

  it("asks only in one-to-one chats", async () => {
    const s = await setup();
    s.processor.accept({
      events: [
        {
          webhookEventId: "g1",
          replyToken: "rt-g1",
          type: "message",
          source: { type: "group", groupId: "G1", userId: "U1" },
          message: { type: "text", text: "開始コード：mvngcdx234" },
        },
      ],
    });
    await s.processor.drain();
    expect(s.lastText()).toContain("1対1のトーク");
    expect(s.sessions.activeSession("U1", s.t.now())).toBeNull();
  });

  it("asks for text or buttons when a sticker is sent", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    await s.send("U1", { type: "message", message: { type: "sticker", packageId: "1", stickerId: "1" } });
    expect(s.lastText()).toContain("文字か、ボタンで答えてください");
  });
});

describe("re-delivery and ordering (SG-09)", () => {
  it("applies a re-delivered event only once and does not reply twice", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    const start = s.buttons().find((b) => b.label === "始める")!;
    const id = await s.send("U1", { type: "postback", postback: { data: start.data } });
    const revision = s.sessions.activeSession("U1", s.t.now())!.state.revision;
    const replies = s.mock.sent.length;
    await s.send("U1", { type: "postback", postback: { data: start.data }, deliveryContext: { isRedelivery: true } }, id);
    expect(s.sessions.activeSession("U1", s.t.now())!.state.revision).toBe(revision);
    expect(s.mock.sent.length).toBe(replies);
  });

  it("de-duplicates the same event delivered in parallel", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    const start = s.buttons().find((b) => b.label === "始める")!;
    const event = { webhookEventId: "dup", replyToken: "rt", type: "postback", source: { type: "user", userId: "U1" }, postback: { data: start.data } };
    s.processor.accept({ events: [event] });
    s.processor.accept({ events: [event] });
    await Promise.all([s.processor.drain(), s.processor.drain()]);
    expect(s.t.store.auditEvents().filter((e) => e.name === "l0_started")).toHaveLength(1);
  });

  it("does not let an old button answer the current question", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    await s.tap("U1", "始める");
    const oldYes = s.buttons().find((b) => b.label === "はい")!;
    await s.tap("U1", "いいえ");
    const before = s.sessions.activeSession("U1", s.t.now())!.state;
    await s.send("U1", { type: "postback", postback: { data: oldYes.data } });
    expect(s.sessions.activeSession("U1", s.t.now())!.state.answers).toEqual(before.answers);
    expect(s.lastText()).toContain("前の質問のボタンです");
  });

  it("processes events left pending before a restart", async () => {
    const s = await setup();
    s.sessions.enqueue({
      eventId: "left",
      lineUserId: "U1",
      payload: { webhookEventId: "left", replyToken: "rt", type: "message", source: { type: "user", userId: "U1" }, message: { type: "text", text: "開始コード：mvngcdx234" } },
      receivedAt: s.t.now(),
      expiresAt: s.t.now() + DAY_MS,
    });
    await s.processor.drain();
    expect(s.sessions.activeSession("U1", s.t.now())).not.toBeNull();
    expect(s.sessions.inboxStatus("left")).toEqual({ status: "processed", replyStatus: "mock", hasPayload: false });
  });

  it("keeps the committed state when the reply fails, and records the failure", async () => {
    const failing: LineClient = { mode: "live", reply: async () => ({ ok: false, error: "http_400" }) };
    const s = await setup({ client: failing });
    const id = await s.text("U1", "開始コード：mvngcdx234");
    expect(s.sessions.activeSession("U1", s.t.now())).not.toBeNull();
    expect(s.sessions.inboxStatus(id)).toMatchObject({ status: "processed", replyStatus: "failed" });
  });
});

describe("users and guides (SG-10, SG-05)", () => {
  it("keeps two users on the same guide apart", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    await s.tap("U1", "始める");
    await s.tap("U1", "はい");
    await s.text("U2", "開始コード：mvngcdx234");
    await s.tap("U2", "始める");
    await s.tap("U2", "いいえ");
    expect(s.sessions.activeSession("U1", s.t.now())!.state.answers.moved).toEqual({ kind: "value", value: true });
    expect(s.sessions.activeSession("U2", s.t.now())!.state.answers.moved).toEqual({ kind: "value", value: false });
  });

  it("rejects a button from another user's session", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    const u1Start = s.buttons().find((b) => b.label === "始める")!;
    await s.text("U2", "開始コード：mvngcdx234");
    await s.send("U2", { type: "postback", postback: { data: u1Start.data } });
    expect(s.lastText()).toContain("前の手続きのボタンです");
    expect(s.sessions.activeSession("U2", s.t.now())!.state.status).toBe("awaiting_consent");
  });

  it("continues instead of restarting when the same code is sent again", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    await s.tap("U1", "始める");
    await s.tap("U1", "はい");
    await s.text("U1", "開始コード：mvngcdx234");
    expect(s.lastText()).toContain("続きから始めます");
    expect(s.sessions.activeSession("U1", s.t.now())!.state.answers).toHaveProperty("moved");
  });

  it("asks before switching to another guide and erases the old answers only on consent", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    await s.tap("U1", "始める");
    await s.tap("U1", "はい");
    await s.text("U1", "開始コード：crtcdxyz23");
    expect(s.lastText()).toContain("新しく始めると、前の答えは消えます");
    await s.tap("U1", "今のを続ける");
    expect(s.sessions.activeSession("U1", s.t.now())!.guideId).toBe(SAKURA_MOVING.guideId);
    await s.text("U1", "開始コード：crtcdxyz23");
    await s.tap("U1", "新しく始める");
    const active = s.sessions.activeSession("U1", s.t.now())!;
    expect(active.guideId).toBe(SAKURA_CERTIFICATE.guideId);
    expect(active.state.answers).toEqual({});
  });

  it("blocks a running session when its guide version is revoked", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    await s.tap("U1", "始める");
    revoke(s.ctx, { guideId: SAKURA_MOVING.guideId, version: 1, by: "担当A", reason: "原文の誤り" });
    await s.tap("U1", "はい");
    expect(s.lastText()).toContain("メモは作れません");
    expect(s.sessions.activeSession("U1", s.t.now())).toBeNull();
  });

  it("erases the user's sessions on unfollow", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    await s.send("U1", { type: "unfollow" });
    expect(s.sessions.activeSession("U1", s.t.now())).toBeNull();
    expect(s.sessions.latestWithMemo("U1", s.t.now())).toBeNull();
  });

  it("drops a cancelled session", async () => {
    const s = await setup();
    await s.text("U1", "開始コード：mvngcdx234");
    await s.tap("U1", "始める");
    await s.tap("U1", "やめる");
    await s.tap("U1", "やめる");
    expect(s.lastText()).toContain("やめました");
    const left = s.t.store.db.prepare("SELECT COUNT(*) AS n FROM line_sessions").get() as { n: number };
    expect(left.n).toBe(0);
  });

  it("never writes the LINE user ID to the audit log", async () => {
    const s = await setup();
    await s.text("Uaudit-check-user", "開始コード：mvngcdx234");
    await s.tap("Uaudit-check-user", "始める");
    expect(JSON.stringify(s.t.store.auditEvents())).not.toContain("Uaudit-check-user");
  });
});
