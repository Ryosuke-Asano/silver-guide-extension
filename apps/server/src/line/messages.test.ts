import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { startSession, step, type OutputIntent } from "@silver-guide/runtime";
import { describe, expect, it } from "vitest";
import { createLineApiClient, createMockLineClient } from "./client.ts";
import { decodePostback, encodePostback, plainMessages, sessionTag, toLineMessages } from "./messages.ts";

const SID = "1fd7fb2c-195d-4116-a4c6-76d1e9adb981";
const pinned = { guide: SAKURA_MOVING, version: 1, contentHash: "h" };

describe("postback data", () => {
  it("round-trips runtime actions bound to a session", () => {
    const action = { type: "answer" as const, fieldId: "applicant", value: "agent", revision: 7 };
    const data = encodePostback({ kind: "action", sessionTag: sessionTag(SID), action });
    expect(data.length).toBeLessThanOrEqual(300);
    expect(decodePostback(data)).toEqual({ kind: "action", sessionTag: "1fd7fb2c195d", action });
  });

  it("round-trips switch and keep choices", () => {
    expect(decodePostback(encodePostback({ kind: "switch", code: "abcdefgh23", evalToken: "E-ABC123" }))).toEqual({
      kind: "switch",
      code: "abcdefgh23",
      evalToken: "E-ABC123",
    });
    expect(decodePostback(encodePostback({ kind: "keep" }))).toEqual({ kind: "keep" });
  });

  it.each([
    "not json",
    '{"s":"x","a":{"type":"guide_revoked","revision":1}}',
    '{"s":"x","a":{"type":"text","text":"x","revision":1}}',
    '{"s":"x","a":{"type":"answer","fieldId":"f","value":1}}',
    "x".repeat(301),
    "123",
  ])("rejects unexpected data: %s", (data) => {
    expect(decodePostback(data)).toBeNull();
  });
});

describe("toLineMessages", () => {
  it("turns runtime outputs into text messages with quick replies on the last one", () => {
    const { state, outputs } = startSession(pinned, { sessionId: SID, now: Date.UTC(2026, 11, 8) });
    const messages = toLineMessages(outputs, state.sessionId, { before: ["前置き"] });
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ type: "text", text: "前置き" });
    const items = messages[1]!.quickReply!.items;
    expect(items.map((i) => i.action.label)).toEqual(["始める", "あとで", "やめる"]);
    expect(items[0]!.action.displayText).toBe("始める");
    expect(decodePostback(items[0]!.action.data)).toMatchObject({ kind: "action", sessionTag: "1fd7fb2c195d" });
  });

  it("sends documents as their own message", () => {
    const outputs: OutputIntent[] = [
      { kind: "document", document: { kind: "l2_memo", version: 1, createdAt: 0, guideId: "g", guideVersion: 1, text: "【窓口メモ】…" } },
      { kind: "record", name: "memo_generated" },
      { kind: "message", text: "保存できましたか？", quickReplies: [] },
    ];
    expect(toLineMessages(outputs, SID).map((m) => m.text)).toEqual(["【窓口メモ】…", "保存できましたか？"]);
  });

  it("keeps at most 5 messages and 13 quick replies with labels of 20 characters", () => {
    const replies = Array.from({ length: 15 }, (_, i) => ({
      label: `とても長いボタンのラベル${i}番目のボタンです`,
      postback: { kind: "keep" as const },
    }));
    const messages = plainMessages(["1", "2", "3", "4", "5", "6", "7"], replies);
    expect(messages).toHaveLength(5);
    expect(messages[4]!.text).toBe("5\n\n6\n\n7");
    const items = messages[4]!.quickReply!.items;
    expect(items).toHaveLength(13);
    for (const i of items) expect([...i.action.label].length).toBeLessThanOrEqual(20);
  });

  it("works for a real step result", () => {
    const { state } = startSession(pinned, { sessionId: SID, now: 0 });
    const r = step(pinned, state, { type: "consent", choice: "start", revision: state.revision }, { now: 1 });
    const messages = toLineMessages(r.outputs, SID);
    expect(messages.at(-1)!.text).toContain("新しい住所に、もう住み始めましたか？");
    expect(messages.at(-1)!.quickReply!.items.map((i) => i.action.label)).toContain("はい");
  });
});

describe("LINE clients", () => {
  const ok = () => new Response("{}", { status: 200 });

  it("calls the reply endpoint with the bearer token", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const client = createLineApiClient({
      accessToken: "TOKEN",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init! });
        return ok();
      },
    });
    expect(await client.reply("RT", plainMessages(["こんにちは"]))).toEqual({ ok: true });
    expect(calls[0]!.url).toBe("https://api.line.me/v2/bot/message/reply");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer TOKEN");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ replyToken: "RT", messages: [{ type: "text", text: "こんにちは" }] });
  });

  it("retries once on server errors and network errors, not on client errors", async () => {
    let n = 0;
    const flaky = createLineApiClient({
      accessToken: "T",
      retryDelayMs: 0,
      fetch: async () => (++n === 1 ? new Response("", { status: 500 }) : ok()),
    });
    expect(await flaky.reply("RT", plainMessages(["x"]))).toEqual({ ok: true });
    expect(n).toBe(2);

    let m = 0;
    const bad = createLineApiClient({
      accessToken: "T",
      retryDelayMs: 0,
      fetch: async () => {
        m += 1;
        return new Response("Invalid reply token", { status: 400 });
      },
    });
    expect(await bad.reply("RT", plainMessages(["x"]))).toEqual({ ok: false, error: "http_400" });
    expect(m).toBe(1);

    const down = createLineApiClient({
      accessToken: "T",
      retryDelayMs: 0,
      fetch: async () => {
        throw new Error("ECONNRESET");
      },
    });
    expect(await down.reply("RT", plainMessages(["x"]))).toEqual({ ok: false, error: "network_error" });
  });

  it("records messages in mock mode", async () => {
    const mock = createMockLineClient();
    await mock.reply("RT", plainMessages(["x"]));
    expect(mock.mode).toBe("mock");
    expect(mock.sent).toHaveLength(1);
  });
});
