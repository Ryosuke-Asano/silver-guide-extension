import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { runResearchCli } from "../cli/research.ts";
import { SessionStore } from "../db/session-store.ts";
import { createMockLineClient } from "../line/client.ts";
import { LineProcessor } from "../line/processor.ts";
import { MOVING_URL, testDeps } from "../test-support.ts";
import { approve } from "./approval.ts";
import { ResearchLog } from "./research.ts";
import { DAY_MS } from "./retention.ts";

const G = SAKURA_MOVING.guideId;

async function setup() {
  const t = testDeps();
  const r = t.conversions.request("owner", MOVING_URL);
  await t.conversions.process(r.id);
  await approve({ store: t.store, now: t.now, allowFictional: true, newCode: () => "abcdefgh23" }, { guideId: G, version: 1, by: "担当A" });
  const research = new ResearchLog(t.store.db);
  return { t, research };
}

describe("ResearchLog", () => {
  it("issues unique single-use codes for a guide", async () => {
    const { t, research } = await setup();
    const tokens = research.issue(G, 20, t.now(), 14 * DAY_MS);
    expect(new Set(tokens).size).toBe(20);
    for (const token of tokens) expect(token).toMatch(/^E-[A-Z0-9]{6}$/);
    const [first] = tokens;
    expect(research.claim(first!, G, t.now())).toBe(true);
    expect(research.claim(first!, G, t.now())).toBe(false);
  });

  it("rejects codes for another guide, expired or unknown codes", async () => {
    const { t, research } = await setup();
    const [token] = research.issue(G, 1, t.now(), 1000);
    expect(research.claim(token!, "dev_sakura_certificate", t.now())).toBe(false);
    expect(research.claim("E-ZZZZZZ", G, t.now())).toBe(false);
    t.advance(10_000);
    expect(research.claim(token!, G, t.now())).toBe(false);
  });
});

describe("research records through LINE (D-04)", () => {
  it("records events of a session started with an evaluation code, separately from the audit log", async () => {
    const { t, research } = await setup();
    const [token] = research.issue(G, 1, t.now(), DAY_MS);
    const sessions = new SessionStore(t.store.db);
    const mock = createMockLineClient();
    const processor = new LineProcessor({
      store: t.store,
      sessions,
      client: mock,
      now: t.now,
      newId: () => "11111111-2222-4333-8444-555555555555",
      ttlMs: DAY_MS,
      liffUrl: null,
      research,
    });
    const send = async (id: string, user: string, event: Record<string, unknown>) => {
      processor.accept({ events: [{ webhookEventId: id, replyToken: `rt-${id}`, source: { type: "user", userId: user }, ...event }] });
      await processor.drain();
    };
    await send("e1", "Uparticipant", { type: "message", message: { type: "text", text: `開始コード：abcdefgh23\n評価：${token}` } });
    const start = mock.sent.at(-1)!.messages.at(-1)!.quickReply!.items.find((i) => i.action.label === "始める")!;
    await send("e2", "Uparticipant", { type: "postback", postback: { data: start.action.data } });

    const csv = research.exportCsv();
    expect(csv).toContain(`${token},session_created,${G},1,`);
    expect(csv).toContain(`${token},l0_started,${G},1,`);
    expect(csv).not.toContain("Uparticipant");

    // 同じコードをもう一人が使っても、研究用記録には入らない
    await send("e3", "Uother", { type: "message", message: { type: "text", text: `開始コード：abcdefgh23\n評価：${token}` } });
    expect(research.exportCsv().match(/session_created/g)).toHaveLength(1);
  });
});

describe("research CLI", () => {
  it("issues codes with URLs and exports CSV", async () => {
    const { t, research } = await setup();
    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) };
    const deps = { store: t.store, research, appOrigin: "https://silver-guide.example", now: t.now };
    expect(runResearchCli(["issue", G, "--count", "2"], deps, io)).toBe(0);
    expect(out.filter((l) => /^E-[A-Z0-9]{6}\thttps:\/\/silver-guide\.example\/p\/abcdefgh23\?e=E-/.test(l))).toHaveLength(2);
    expect(runResearchCli(["issue", "dev_unknown"], deps, io)).toBe(1);
    expect(runResearchCli(["export"], deps, io)).toBe(0);
    expect(out.at(-1)).toBe("token,event,guide_id,guide_version,at");
  });
});
