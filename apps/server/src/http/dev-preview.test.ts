import { SAKURA_MOVING } from "@silver-guide/fixtures";
import type { OutputIntent } from "@silver-guide/runtime";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { approve, revoke } from "../services/approval.ts";
import { MOVING_URL, testDeps } from "../test-support.ts";
import { registerDevPreview } from "./dev-preview.ts";

const G = SAKURA_MOVING.guideId;

async function setup(enabled: boolean) {
  const t = testDeps();
  const app = createApp({
    store: t.store,
    conversions: t.conversions,
    appOrigin: "http://localhost:8787",
    devPreview: enabled,
    secureCookies: false,
    now: t.now,
    runInBackground: () => undefined,
    extend: (a) => {
      if (enabled) registerDevPreview(a, { store: t.store, now: t.now, newId: t.newId });
    },
  });
  const r = t.conversions.request("owner", MOVING_URL);
  await t.conversions.process(r.id);
  const ctx = { store: t.store, now: t.now, allowFictional: true, newCode: () => "abcdefgh23" };
  await approve(ctx, { guideId: G, version: 1, by: "担当A" });
  const post = (path: string, body: unknown) =>
    app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { t, app, ctx, post };
}

type Reply = { sessionId?: string; outputs: OutputIntent[]; status: string; outcome?: string };

const buttons = (r: Reply) =>
  r.outputs.flatMap((o) => (o.kind === "message" ? o.quickReplies : []));

describe("development preview", () => {
  it("is not available unless enabled", async () => {
    const { post } = await setup(false);
    expect((await post("/dev/api/preview/sessions", { code: "abcdefgh23" })).status).toBe(404);
  });

  it("runs a published guide through the same runtime", async () => {
    const { post } = await setup(true);
    const start = (await (await post("/dev/api/preview/sessions", { code: "abcdefgh23" })).json()) as Reply;
    expect(start.status).toBe("awaiting_consent");
    const begin = buttons(start).find((b) => b.label === "始める")!;
    const next = (await (await post(`/dev/api/preview/sessions/${start.sessionId}/events`, { event: begin.action })).json()) as Reply;
    expect(next.status).toBe("asking");
    expect(next.outputs).toContainEqual({ kind: "record", name: "l0_started" });
  });

  it("does not start unpublished or unknown guides", async () => {
    const { post } = await setup(true);
    expect((await post("/dev/api/preview/sessions", { code: "zzzzzzzzzz" })).status).toBe(404);
  });

  it("blocks a running session when its version is revoked", async () => {
    const { post, ctx } = await setup(true);
    const start = (await (await post("/dev/api/preview/sessions", { code: "abcdefgh23" })).json()) as Reply;
    revoke(ctx, { guideId: G, version: 1, by: "担当A", reason: "原文の誤り" });
    const r = (await (
      await post(`/dev/api/preview/sessions/${start.sessionId}/events`, { event: { type: "text", text: "始める" } })
    ).json()) as Reply;
    expect(r.status).toBe("blocked");
    expect((await post("/dev/api/preview/sessions", { code: "abcdefgh23" })).status).toBe(410);
  });

  it("rejects malformed events", async () => {
    const { post } = await setup(true);
    const start = (await (await post("/dev/api/preview/sessions", { code: "abcdefgh23" })).json()) as Reply;
    const path = `/dev/api/preview/sessions/${start.sessionId}/events`;
    expect((await post(path, { event: { type: "guide_revoked" } })).status).toBe(400);
    expect((await post(path, { event: { type: "text", text: 1 } })).status).toBe(400);
    expect((await post(path, {})).status).toBe(400);
  });

  it("does not write preview conversations to the audit log", async () => {
    const { post, t } = await setup(true);
    const before = t.store.auditEvents().length;
    const start = (await (await post("/dev/api/preview/sessions", { code: "abcdefgh23" })).json()) as Reply;
    await post(`/dev/api/preview/sessions/${start.sessionId}/events`, { event: { type: "text", text: "始める" } });
    expect(t.store.auditEvents().length).toBe(before);
  });
});
