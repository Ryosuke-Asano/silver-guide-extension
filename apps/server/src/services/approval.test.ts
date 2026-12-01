import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { runGuideCli, type CliIo } from "../cli/guide.ts";
import { MOVING_URL, testDeps } from "../test-support.ts";
import { approve, newPublicCode, reject, revoke } from "./approval.ts";

const G = SAKURA_MOVING.guideId;

const withCandidate = async () => {
  const t = testDeps();
  const r = t.conversions.request("owner", MOVING_URL);
  await t.conversions.process(r.id);
  return { t, ctx: { store: t.store, now: t.now, allowFictional: true, newCode: () => "testcode23" } };
};

describe("approve", () => {
  it("publishes a valid candidate, records who approved it and issues a public code", async () => {
    const { t, ctx } = await withCandidate();
    const r = await approve(ctx, { guideId: G, version: 1, by: " 担当A ", note: "原文と照合済み" });
    expect(r).toMatchObject({ ok: true, code: "testcode23" });
    expect(t.store.getVersion(G, 1)).toMatchObject({ status: "published", decidedBy: "担当A", decisionNote: "原文と照合済み" });
    expect(t.store.auditEvents().at(-1)).toMatchObject({ name: "guide_published", guideId: G, guideVersion: 1, actor: "担当A" });
  });

  it("requires the approver's name", async () => {
    const { t, ctx } = await withCandidate();
    expect(await approve(ctx, { guideId: G, version: 1 })).toEqual({ ok: false, reason: "missing_actor" });
    expect(await approve(ctx, { guideId: G, version: 1, by: "   " })).toEqual({ ok: false, reason: "missing_actor" });
    expect(t.store.getVersion(G, 1)?.status).toBe("candidate");
  });

  it("refuses fictional guides where they are not allowed (production)", async () => {
    const { ctx } = await withCandidate();
    expect(await approve({ ...ctx, allowFictional: false }, { guideId: G, version: 1, by: "担当A" })).toEqual({
      ok: false,
      reason: "fictional_not_allowed",
    });
  });

  it("refuses candidates with validation errors", async () => {
    const { t, ctx } = await withCandidate();
    t.store.db.prepare("UPDATE source_snapshots SET body = 'すり替えた本文'").run();
    const r = await approve(ctx, { guideId: G, version: 1, by: "担当A" });
    expect(r).toMatchObject({ ok: false, reason: "validation_errors" });
    expect(!r.ok && r.findings?.every((f) => f.code === "evidence_not_found")).toBe(true);
  });

  it("refuses a candidate whose content changed after it was stored", async () => {
    const { t, ctx } = await withCandidate();
    const changed = { ...SAKURA_MOVING, summary: "書き換えた概要" };
    t.store.db.prepare("UPDATE guide_versions SET definition = ?").run(JSON.stringify(changed));
    expect(await approve(ctx, { guideId: G, version: 1, by: "担当A" })).toEqual({ ok: false, reason: "hash_mismatch" });
  });

  it("cannot approve twice or approve a rejected candidate", async () => {
    const { ctx } = await withCandidate();
    await approve(ctx, { guideId: G, version: 1, by: "担当A" });
    expect(await approve(ctx, { guideId: G, version: 1, by: "担当A" })).toEqual({ ok: false, reason: "not_candidate" });
    const second = await withCandidate();
    reject(second.ctx, { guideId: G, version: 1, by: "担当B", reason: "根拠不足" });
    expect(await approve(second.ctx, { guideId: G, version: 1, by: "担当A" })).toEqual({ ok: false, reason: "not_candidate" });
  });

  it("keeps the same public code for later versions", async () => {
    const { t, ctx } = await withCandidate();
    await approve(ctx, { guideId: G, version: 1, by: "担当A" });
    revoke(ctx, { guideId: G, version: 1, by: "担当A", reason: "更新" });
    const again = t.conversions.request("owner", MOVING_URL);
    await t.conversions.process(again.id);
    const r = await approve({ ...ctx, newCode: () => "othercode2" }, { guideId: G, version: 2, by: "担当A" });
    expect(r).toMatchObject({ ok: true, code: "testcode23" });
  });
});

describe("reject and revoke", () => {
  it("requires a reason", async () => {
    const { ctx } = await withCandidate();
    expect(reject(ctx, { guideId: G, version: 1, by: "担当A" })).toEqual({ ok: false, reason: "missing_reason" });
  });

  it("only revokes published versions", async () => {
    const { t, ctx } = await withCandidate();
    expect(revoke(ctx, { guideId: G, version: 1, by: "担当A", reason: "x" })).toEqual({ ok: false, reason: "not_published" });
    await approve(ctx, { guideId: G, version: 1, by: "担当A" });
    expect(revoke(ctx, { guideId: G, version: 1, by: "担当A", reason: "原文の誤り" }).ok).toBe(true);
    expect(t.store.getVersion(G, 1)).toMatchObject({ status: "revoked", revokedBy: "担当A", revokeReason: "原文の誤り" });
    expect(t.store.auditEvents().at(-1)?.name).toBe("guide_revoked");
  });
});

describe("newPublicCode", () => {
  it("creates 10-character codes without ambiguous characters", () => {
    const codes = new Set(Array.from({ length: 200 }, newPublicCode));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[2-9a-hjkmnp-z]{10}$/);
  });
});

describe("guide CLI", () => {
  const io = (answers: boolean[] = []) => {
    const out: string[] = [];
    const err: string[] = [];
    const cli: CliIo = { out: (l) => out.push(l), err: (l) => err.push(l), confirm: async () => answers.shift() ?? false };
    return { cli, out, err };
  };

  it("lists, reviews and approves after confirmation", async () => {
    const { t } = await withCandidate();
    const opts = { appOrigin: "http://localhost:8787", allowFictional: true, now: t.now };
    const a = io();
    expect(await runGuideCli(["list"], t.store, opts, a.cli)).toBe(0);
    expect(a.out.join("\n")).toContain(`${G} v1  candidate`);

    const b = io();
    expect(await runGuideCli(["review", G, "1"], t.store, opts, b.cli)).toBe(0);
    expect(b.out.join("\n")).toContain("■ 質問");
    expect(b.out.join("\n")).toContain("根拠: 「代理人が届け出るときは、代理人の氏名を書いてください。」");
    expect(b.out.join("\n")).toContain("公開可能（承認は人の判断で行う）");

    const declined = io([false]);
    expect(await runGuideCli(["approve", G, "1", "--by", "担当A"], t.store, opts, declined.cli)).toBe(1);
    expect(t.store.getVersion(G, 1)?.status).toBe("candidate");

    const confirmed = io([true]);
    expect(await runGuideCli(["approve", G, "1", "--by", "担当A"], t.store, opts, confirmed.cli)).toBe(0);
    expect(confirmed.out.at(-1)).toMatch(/^ガイドURL: http:\/\/localhost:8787\/p\/[2-9a-hjkmnp-z]{10}$/);
  });

  it("explains why approval failed", async () => {
    const { t } = await withCandidate();
    const r = io();
    expect(await runGuideCli(["approve", G, "1", "--yes"], t.store, { appOrigin: "x", allowFictional: true }, r.cli)).toBe(1);
    expect(r.err).toEqual(["--by に担当者名（50文字以内）を指定してください。"]);
  });

  it("prints usage for unknown commands", async () => {
    const { t } = await withCandidate();
    const r = io();
    expect(await runGuideCli(["publish-all"], t.store, { appOrigin: "x", allowFictional: true }, r.cli)).toBe(2);
    expect(r.err[0]).toContain("使い方");
  });
});
