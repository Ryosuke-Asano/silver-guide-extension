import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { startSession } from "@silver-guide/runtime";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { SessionStore } from "../db/session-store.ts";
import { DAY_MS } from "../services/retention.ts";
import { testDeps } from "../test-support.ts";
import { createIdTokenVerifier, type IdTokenVerifier } from "./id-token.ts";
import { registerLiff } from "./liff.ts";

const pinned = { guide: SAKURA_MOVING, version: 1, contentHash: "h" };

function setup(options: { liffId?: string | null; verify?: IdTokenVerifier | null } = {}) {
  const t = testDeps();
  const sessions = new SessionStore(t.store.db);
  const app = new Hono();
  const tokens: Record<string, string> = { "token-u1": "U1", "token-u2": "U2" };
  registerLiff(app, {
    sessions,
    store: t.store,
    now: t.now,
    liffId: options.liffId === undefined ? "1234567890-abcdefgh" : options.liffId,
    verify: options.verify === undefined ? async (idToken) => (tokens[idToken] ? { userId: tokens[idToken]! } : null) : options.verify,
  });
  const addMemo = (user: string, text: string) => {
    const now = t.now();
    const { state } = startSession(pinned, { sessionId: `s-${user}`, now });
    sessions.insertSession({ lineUserId: user, state, researchToken: null, now });
    sessions.saveSession(state.sessionId, { ...state, status: "completed" }, now, {
      kind: "l2_memo",
      version: 1,
      createdAt: now,
      guideId: SAKURA_MOVING.guideId,
      guideVersion: 1,
      text,
    });
  };
  const post = (body: unknown) =>
    app.request("/api/liff/memo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { t, app, addMemo, post };
}

describe("LIFF memo API (SG-15, SG-16)", () => {
  it("returns only the verified user's memo", async () => {
    const s = setup();
    s.addMemo("U1", "【窓口メモ】U1のメモ");
    s.addMemo("U2", "【窓口メモ】U2のメモ");
    const res = await s.post({ idToken: "token-u1" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { memo: { text: string }; expiresAtText: string };
    expect(body.memo.text).toBe("【窓口メモ】U1のメモ");
    expect(body.expiresAtText).toMatch(/^\d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2}$/);
    expect(s.t.store.auditEvents().map((e) => e.name)).toContain("memo_screen_viewed");
  });

  it("ignores a user ID sent by the client", async () => {
    const s = setup();
    s.addMemo("U1", "U1のメモ");
    expect((await s.post({ idToken: "forged", userId: "U1" })).status).toBe(401);
    expect((await s.post({ userId: "U1" })).status).toBe(400);
  });

  it("returns 404 when the memo has expired or does not exist", async () => {
    const s = setup();
    s.addMemo("U1", "U1のメモ");
    s.t.advance(DAY_MS + 1);
    expect((await s.post({ idToken: "token-u1" })).status).toBe(404);
    expect((await s.post({ idToken: "token-u2" })).status).toBe(404);
  });

  it("is unavailable until LINE Login is configured", async () => {
    const s = setup({ verify: null });
    expect((await s.post({ idToken: "token-u1" })).status).toBe(503);
  });
});

describe("LIFF memo page", () => {
  it("loads the LIFF SDK with the configured ID", async () => {
    const html = await (await setup().app.request("/liff/memo")).text();
    expect(html).toContain("https://static.line-scdn.net/liff/edge/2/sdk.js");
    expect(html).toContain('liff.init({ liffId: "1234567890-abcdefgh" })');
    expect(html).toContain("これは申請ではありません");
  });

  it("says it is not ready without a LIFF ID", async () => {
    const html = await (await setup({ liffId: null }).app.request("/liff/memo")).text();
    expect(html).toContain("LIFF の設定待ち");
    expect(html).not.toContain("sdk.js");
  });
});

describe("createIdTokenVerifier", () => {
  const NOW = Date.UTC(2026, 11, 9);
  const respond = (claims: Record<string, unknown>, status = 200) => async () =>
    new Response(JSON.stringify(claims), { status, headers: { "content-type": "application/json" } });
  const good = { iss: "https://access.line.me", sub: "U1", aud: "1650000000", exp: NOW / 1000 + 600 };

  it("posts the token and channel ID to LINE and returns the subject", async () => {
    let sent = "";
    const verify = createIdTokenVerifier({
      channelId: "1650000000",
      now: () => NOW,
      fetch: async (_url, init) => {
        sent = String(init?.body);
        return respond(good)();
      },
    });
    expect(await verify("abc.def.ghi")).toEqual({ userId: "U1" });
    expect(sent).toBe("id_token=abc.def.ghi&client_id=1650000000");
  });

  it.each([
    ["another channel", { ...good, aud: "999" }],
    ["another issuer", { ...good, iss: "https://evil.example" }],
    ["an expired token", { ...good, exp: NOW / 1000 - 1 }],
    ["a missing subject", { ...good, sub: "" }],
  ])("rejects %s", async (_label, claims) => {
    const verify = createIdTokenVerifier({ channelId: "1650000000", now: () => NOW, fetch: respond(claims) });
    expect(await verify("x")).toBeNull();
  });

  it("rejects when LINE says the token is invalid or cannot be reached", async () => {
    const invalid = createIdTokenVerifier({ channelId: "1650000000", now: () => NOW, fetch: respond({ error: "invalid_request" }, 400) });
    expect(await invalid("x")).toBeNull();
    const down = createIdTokenVerifier({
      channelId: "1650000000",
      now: () => NOW,
      fetch: async () => {
        throw new Error("offline");
      },
    });
    expect(await down("x")).toBeNull();
  });
});
