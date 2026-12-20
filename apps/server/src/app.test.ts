import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { createApp, OWNER_COOKIE } from "./app.ts";
import { approve, revoke } from "./services/approval.ts";
import { MOVING_URL, testDeps } from "./test-support.ts";

const G = SAKURA_MOVING.guideId;

function setup(options: { devPreview?: boolean } = {}) {
  const t = testDeps();
  const tasks: Array<() => Promise<void>> = [];
  const app = createApp({
    store: t.store,
    conversions: t.conversions,
    appOrigin: "https://silver-guide.example",
    devPreview: options.devPreview ?? false,
    secureCookies: true,
    now: t.now,
    runInBackground: (task) => {
      tasks.push(task);
    },
  });
  const flush = async () => {
    for (const task of tasks.splice(0)) await task();
  };
  const publish = async () => {
    const r = await approve(
      { store: t.store, now: t.now, allowFictional: true, newCode: () => "abcdefgh23" },
      { guideId: G, version: 1, by: "担当A" },
    );
    if (!r.ok) throw new Error(r.reason);
  };
  return { t, app, flush, publish };
}

/** Cookie を引き継ぐ小さなクライアント。 */
const client = (app: ReturnType<typeof setup>["app"]) => {
  let cookie = "";
  return {
    async post(path: string, body: unknown) {
      const res = await app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
        body: typeof body === "string" ? body : JSON.stringify(body),
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0]!;
      return res;
    },
    get: (path: string) => app.request(path, { headers: cookie ? { cookie } : {} }),
    cookieHeader: () => cookie,
  };
};

describe("health", () => {
  it("returns ok without secrets", async () => {
    const res = await setup().app.request("/health");
    expect(await res.json()).toEqual({ status: "ok", schemaVersion: 1 });
  });
});

describe("conversions API", () => {
  it("accepts a URL, sets an HttpOnly owner cookie and reports progress", async () => {
    const { app, flush } = setup();
    const c = client(app);
    const res = await c.post("/api/conversions", { url: MOVING_URL });
    expect(res.status).toBe(202);
    expect(res.headers.get("set-cookie")).toMatch(new RegExp(`^${OWNER_COOKIE}=.+; Max-Age=86400; Path=/api/conversions; HttpOnly; Secure; SameSite=Lax$`));
    const created = (await res.json()) as { id: string; status: string };
    expect(created.status).toBe("processing");
    await flush();
    const view = await (await c.get(`/api/conversions/${created.id}`)).json();
    expect(view).toMatchObject({ status: "awaiting_review", guide: null, shareUrl: null });
  });

  it("does not share a conversion with other browsers", async () => {
    const { app, flush } = setup();
    const owner = client(app);
    const { id } = (await (await owner.post("/api/conversions", { url: MOVING_URL })).json()) as { id: string };
    await flush();
    expect((await app.request(`/api/conversions/${id}`)).status).toBe(404);
    const other = client(app);
    await other.post("/api/conversions", { url: "https://example.invalid/x" });
    expect((await other.get(`/api/conversions/${id}`)).status).toBe(404);
  });

  it("returns the share URL only after approval", async () => {
    const { app, flush, publish } = setup();
    const c = client(app);
    const { id } = (await (await c.post("/api/conversions", { url: MOVING_URL })).json()) as { id: string };
    await flush();
    await publish();
    const view = await (await c.get(`/api/conversions/${id}`)).json();
    expect(view).toMatchObject({
      status: "available",
      shareUrl: "https://silver-guide.example/p/abcdefgh23",
      guide: { code: "abcdefgh23", fictional: true, source: { url: MOVING_URL } },
    });
  });

  it("reports unsupported URLs with a reason code", async () => {
    const { app } = setup();
    const view = await (await client(app).post("/api/conversions", { url: "https://www.city.example.jp/" })).json();
    expect(view).toMatchObject({ status: "unsupported", reason: "not_allowed" });
  });

  it("validates the request body", async () => {
    const { app } = setup();
    const c = client(app);
    expect((await c.post("/api/conversions", "not json")).status).toBe(400);
    expect((await c.post("/api/conversions", { url: 42 })).status).toBe(400);
    expect((await c.post("/api/conversions", { url: "x".repeat(5000) })).status).toBe(413);
  });

  it("limits how often one browser can request conversions", async () => {
    const { app } = setup();
    const c = client(app);
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) statuses.push((await c.post("/api/conversions", { url: MOVING_URL })).status);
    expect(statuses.slice(0, 20).every((s) => s === 202)).toBe(true);
    expect(statuses[20]).toBe(429);
  });

  it("has no endpoint for requesters to approve or publish", async () => {
    const { app, flush, t } = setup();
    const c = client(app);
    await c.post("/api/conversions", { url: MOVING_URL });
    await flush();
    for (const path of ["/api/guides/approve", `/api/guides/${G}/publish`, "/api/approvals"]) {
      expect((await c.post(path, { guideId: G, version: 1, by: "依頼者" })).status).toBe(404);
    }
    expect(t.store.getVersion(G, 1)?.status).toBe("candidate");
  });
});

describe("public guide", () => {
  it("does not expose unapproved candidates", async () => {
    const { app, flush, t } = setup();
    await client(app).post("/api/conversions", { url: MOVING_URL });
    await flush();
    t.store.setPublicCode(G, "abcdefgh23"); // コードがあっても候補は公開しない
    expect((await app.request("/api/guides/abcdefgh23")).status).toBe(404);
    expect((await app.request("/p/abcdefgh23")).status).toBe(404);
  });

  it("serves the published summary and page, and records a page view that is not L0", async () => {
    const { app, flush, publish, t } = setup();
    await client(app).post("/api/conversions", { url: MOVING_URL });
    await flush();
    await publish();
    const summary = await (await app.request("/api/guides/abcdefgh23")).json();
    expect(summary).toMatchObject({ title: SAKURA_MOVING.title, version: 1, shareUrl: "https://silver-guide.example/p/abcdefgh23" });
    expect(JSON.stringify(summary)).not.toContain("fields");

    const page = await app.request("/p/abcdefgh23");
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("【開発用】これは架空の手続きです");
    expect(html).toContain("行政の公式の窓口ではありません");
    expect(html).toContain("答えは、ご家族には自動で届きません");
    expect(html).toContain(MOVING_URL);
    expect(html).not.toContain("開発用プレビューで試す");
    expect(t.store.auditEvents().map((e) => e.name)).toContain("guide_page_viewed");
    expect(t.store.auditEvents().map((e) => e.name)).not.toContain("l0_started");
  });

  it("links to the development preview only when it is enabled", async () => {
    const { app, flush, publish } = setup({ devPreview: true });
    await client(app).post("/api/conversions", { url: MOVING_URL });
    await flush();
    await publish();
    expect(await (await app.request("/p/abcdefgh23")).text()).toContain('href="/dev/preview?code=abcdefgh23"');
  });

  it("shows a withdrawn page after revocation and stops new starts", async () => {
    const { app, flush, publish, t } = setup();
    await client(app).post("/api/conversions", { url: MOVING_URL });
    await flush();
    await publish();
    revoke({ store: t.store, now: t.now, allowFictional: true }, { guideId: G, version: 1, by: "担当A", reason: "原文の更新" });
    expect((await app.request("/api/guides/abcdefgh23")).status).toBe(410);
    const page = await app.request("/p/abcdefgh23");
    expect(page.status).toBe(410);
    expect(await page.text()).toContain("公開を終了しました");
  });

  it("escapes guide text in the HTML page", async () => {
    const { app, flush, publish, t } = setup();
    await client(app).post("/api/conversions", { url: MOVING_URL });
    await flush();
    await publish();
    const row = t.store.getVersion(G, 1)!;
    t.store.db
      .prepare("UPDATE guide_versions SET definition = ?")
      .run(JSON.stringify({ ...row.definition, summary: '<script>alert("x")</script>' }));
    const html = await (await app.request("/p/abcdefgh23")).text();
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
  });

  it("rejects malformed codes", async () => {
    const { app } = setup();
    expect((await app.request("/p/..%2Fetc")).status).toBe(404);
    expect((await app.request("/api/guides/ABCDEFGH23")).status).toBe(404);
  });

  it("sets security headers", async () => {
    const res = await setup().app.request("/health");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("client events", () => {
  it("records share events for a published guide without personal data", async () => {
    const { app, flush, publish, t } = setup();
    const c = client(app);
    await c.post("/api/conversions", { url: MOVING_URL });
    await flush();
    await publish();
    for (const name of ["share_screen_viewed", "link_copied", "line_share_opened"]) {
      expect((await c.post("/api/events", { name, code: "abcdefgh23" })).status).toBe(204);
    }
    const events = t.store.auditEvents().filter((e) => e.name.startsWith("share") || e.name.startsWith("link") || e.name.startsWith("line"));
    expect(events.map((e) => [e.name, e.guideId, e.actor])).toEqual([
      ["share_screen_viewed", G, null],
      ["link_copied", G, null],
      ["line_share_opened", G, null],
    ]);
  });

  it("does not accept events that would claim delivery or L0", async () => {
    const { app, flush, publish } = setup();
    const c = client(app);
    await c.post("/api/conversions", { url: MOVING_URL });
    await flush();
    await publish();
    for (const name of ["message_sent", "l0_started", "l2_self_confirmed"]) {
      expect((await c.post("/api/events", { name, code: "abcdefgh23" })).status).toBe(400);
    }
    expect((await c.post("/api/events", { name: "link_copied", code: "zzzzzzzzzz" })).status).toBe(400);
  });
});

describe("search engines", () => {
  it("asks crawlers not to index or follow anything", async () => {
    const { app } = setup();
    const robots = await app.request("/robots.txt");
    expect(robots.status).toBe(200);
    expect(await robots.text()).toBe("User-agent: *\nDisallow: /\n");
    for (const path of ["/health", "/p/zzzzzzzzzz", "/api/guides/zzzzzzzzzz", "/nope"]) {
      expect((await app.request(path)).headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
    }
  });
});

describe("conversion response timing", () => {
  function setupWith(runInBackground: (task: () => Promise<void>) => Promise<void> | void, conversionWaitMs?: number) {
    const t = testDeps({ autoPublish: { allowFictional: true, newCode: () => "fastcode23" } });
    const app = createApp({
      store: t.store,
      conversions: t.conversions,
      appOrigin: "https://silver-guide.example",
      devPreview: false,
      secureCookies: true,
      now: t.now,
      runInBackground,
      ...(conversionWaitMs !== undefined ? { conversionWaitMs } : {}),
    });
    return client(app);
  }

  it("returns the finished result when the conversion completes quickly", async () => {
    const c = setupWith((task) => task());
    const view = await (await c.post("/api/conversions", { url: MOVING_URL })).json();
    expect(view).toMatchObject({
      status: "available",
      guide: { code: "fastcode23" },
      shareUrl: "https://silver-guide.example/p/fastcode23",
    });
  });

  it("answers 処理中 when the conversion takes longer than the wait", async () => {
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const c = setupWith(() => slow, 20);
    const started = Date.now();
    const view = await (await c.post("/api/conversions", { url: MOVING_URL })).json();
    expect(view).toMatchObject({ status: "processing" });
    // 主眼は「遅い処理を待たずに processing を返す」こと。満了予算は高負荷時（多数のワーカー同時実行）でも
    // 割れないように3秒に緩める（遅い処理を待つ実装ならこのテストはタイムアウトで落ちる）。
    expect(Date.now() - started).toBeLessThan(3000);
    release();
  });
});
