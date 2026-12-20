import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { approve } from "../services/approval.ts";
import { toSummary } from "../services/guides.ts";
import { MOVING_URL, testDeps } from "../test-support.ts";
import { guidePage, oaMessageUrl, startText } from "./pages.ts";

const row = {
  guideId: SAKURA_MOVING.guideId,
  version: 1,
  definition: SAKURA_MOVING,
} as Parameters<typeof toSummary>[1];
const summary = toSummary("abcdefgh23", row);

describe("guide page LINE start (D-02)", () => {
  it("builds the start text and the oaMessage URL", () => {
    expect(startText("abcdefgh23", null)).toBe("開始コード：abcdefgh23");
    expect(startText("abcdefgh23", "E-AB12CD")).toBe("開始コード：abcdefgh23\n評価：E-AB12CD");
    expect(oaMessageUrl("@123abcde", "開始コード：abcdefgh23")).toBe(
      "https://line.me/R/oaMessage/%40123abcde/?%E9%96%8B%E5%A7%8B%E3%82%B3%E3%83%BC%E3%83%89%EF%BC%9Aabcdefgh23",
    );
  });

  it("offers a LINE button, a one-time mobile auto transition and a PC copy fallback", () => {
    const html = guidePage(summary, { devPreview: false, lineBotBasicId: "@123abcde" });
    expect(html).toContain('id="line-start" href="https://line.me/R/oaMessage/%40123abcde/?');
    expect(html).toContain("そのまま送信してください");
    expect(html).toContain("sessionStorage");
    expect(html).toContain("/iPhone|iPad|Android/i");
    expect(html).toContain("公式アカウント（@123abcde）を友だち追加");
    expect(html).not.toContain("準備中");
  });

  it("says the LINE start is not ready when the bot ID is not configured", () => {
    const html = guidePage(summary, { devPreview: false, lineBotBasicId: null });
    expect(html).toContain("LINE で始める機能は準備中です");
    expect(html).not.toContain("oaMessage");
  });

  it("does not let guide text break out of the inline script", () => {
    const html = guidePage(summary, { devPreview: false, lineBotBasicId: "@x</script><script>alert(1)//" });
    expect(html).not.toContain("</script><script>alert(1)");
  });
});

describe("GET /p/:code with LINE configured", () => {
  async function setup() {
    const t = testDeps();
    const app = createApp({
      store: t.store,
      conversions: t.conversions,
      appOrigin: "https://silver-guide.example",
      devPreview: false,
      lineBotBasicId: "@123abcde",
      secureCookies: true,
      now: t.now,
      runInBackground: () => undefined,
    });
    const r = t.conversions.request("owner", MOVING_URL);
    await t.conversions.process(r.id);
    await approve(
      { store: t.store, now: t.now, allowFictional: true, newCode: () => "abcdefgh23" },
      { guideId: SAKURA_MOVING.guideId, version: 1, by: "担当A" },
    );
    return app;
  }

  it("passes a valid evaluation token into the start text", async () => {
    const app = await setup();
    const html = await (await app.request("/p/abcdefgh23?e=E-AB12CD")).text();
    expect(html).toContain(encodeURIComponent("開始コード：abcdefgh23\n評価：E-AB12CD"));
  });

  it("ignores malformed evaluation tokens", async () => {
    const app = await setup();
    const html = await (await app.request("/p/abcdefgh23?e=<script>")).text();
    expect(html).not.toContain("評価");
    expect(html).not.toContain("<script>alert");
  });
});
