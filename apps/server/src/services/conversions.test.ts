import { fileURLToPath } from "node:url";
import type { Compiler } from "@silver-guide/compiler";
import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { createAllowlist, loadAllowlist } from "../sources/allowlist.ts";
import { ConversionService } from "./conversions.ts";
import { MOVING_URL, fixtureFailingGs, fixturePassingGs, testDeps, writeGsDir } from "../test-support.ts";

const OWNER = "owner-token-a";

const convert = async (t: ReturnType<typeof testDeps>, url: string, owner = OWNER) => {
  const r = t.conversions.request(owner, url);
  if (r.needsProcessing) await t.conversions.process(r.id);
  return t.conversions.view(r.id, owner)!;
};

const publish = (t: ReturnType<typeof testDeps>, guideId: string, version: number, code: string) => {
  t.store.decideVersion(guideId, version, "published", "担当A", t.now(), null);
  t.store.setPublicCode(guideId, code);
};

describe("allowlist", () => {
  it("loads the development allowlist with only fictional hosts", () => {
    const list = loadAllowlist(fileURLToPath(new URL("../../config/allowed-sources.dev.json", import.meta.url)));
    expect(list.urls.length).toBe(2);
    for (const url of list.urls) expect(new URL(url).hostname.endsWith(".invalid")).toBe(true);
  });

  it("rejects invalid entries", () => {
    expect(() => createAllowlist(["http://example.invalid/"])).toThrow(/not_https/);
  });
});

describe("ConversionService", () => {
  it("creates a candidate that waits for human review", async () => {
    const t = testDeps();
    const view = await convert(t, MOVING_URL);
    expect(view).toEqual({ id: "id-0001", status: "awaiting_review", reason: null, retryable: false, guide: null });
    const [version] = t.store.listVersions();
    expect(version).toMatchObject({ guideId: SAKURA_MOVING.guideId, version: 1, status: "candidate", origin: "fixture" });
    expect(version!.findings).toEqual([]);
    expect(t.store.snapshots(SAKURA_MOVING.guideId, 1)).toHaveProperty("sakura_moving_page");
    expect(t.store.auditEvents().map((e) => e.name)).toEqual(["candidate_created"]);
  });

  it("does not publish anything by itself", async () => {
    const t = testDeps();
    await convert(t, MOVING_URL);
    expect(t.store.listVersions().every((v) => v.status === "candidate")).toBe(true);
    expect(t.store.publicCode(SAKURA_MOVING.guideId)).toBeNull();
  });

  it("reuses the pending candidate instead of creating another", async () => {
    const t = testDeps();
    await convert(t, MOVING_URL);
    const second = await convert(t, `${MOVING_URL}#section`, "owner-token-b");
    expect(second.status).toBe("awaiting_review");
    expect(t.store.listVersions()).toHaveLength(1);
  });

  it("shows the published guide once it has been approved", async () => {
    const t = testDeps();
    const first = await convert(t, MOVING_URL);
    publish(t, SAKURA_MOVING.guideId, 1, "CODE123456");
    const view = t.conversions.view(first.id, OWNER)!;
    expect(view.status).toBe("available");
    expect(view.guide).toMatchObject({
      code: "CODE123456",
      version: 1,
      title: SAKURA_MOVING.title,
      fictional: true,
      source: { url: MOVING_URL, checkedOn: "2026-12-02" },
    });
  });

  it("reuses a published guide for later requests without a new review", async () => {
    const t = testDeps();
    await convert(t, MOVING_URL);
    publish(t, SAKURA_MOVING.guideId, 1, "CODE123456");
    const later = await convert(t, MOVING_URL, "owner-token-b");
    expect(later.status).toBe("available");
    expect(t.store.listVersions()).toHaveLength(1);
  });

  it("reports withdrawn guides and creates a new candidate on the next request", async () => {
    const t = testDeps();
    const first = await convert(t, MOVING_URL);
    publish(t, SAKURA_MOVING.guideId, 1, "CODE123456");
    t.store.revokeVersion(SAKURA_MOVING.guideId, 1, "担当A", t.now(), "原文の更新");
    expect(t.conversions.view(first.id, OWNER)!.status).toBe("withdrawn");
    const again = await convert(t, MOVING_URL);
    expect(again.status).toBe("awaiting_review");
    expect(t.store.listVersions().map((v) => [v.version, v.status])).toEqual([
      [1, "revoked"],
      [2, "candidate"],
    ]);
  });

  it("reports a rejected candidate as failed", async () => {
    const t = testDeps();
    const first = await convert(t, MOVING_URL);
    t.store.decideVersion(SAKURA_MOVING.guideId, 1, "rejected", "担当A", t.now(), "根拠不足");
    expect(t.conversions.view(first.id, OWNER)).toMatchObject({ status: "failed", reason: "not_approved" });
  });

  it.each([
    ["http://sakura-city.invalid/procedures/moving-in", "not_https"],
    ["https://www.city.example.jp/procedure", "not_allowed"],
    ["https://169.254.169.254/latest/meta-data", "not_allowed"],
    ["https://localhost/admin", "not_allowed"],
    ["ごみの出し方", "invalid_url"],
  ])("marks %s as unsupported (%s) without calling the compiler", async (url, reason) => {
    let called = false;
    const t = testDeps({
      compiler: async () => {
        called = true;
        return { kind: "unsupported", reason: "x" };
      },
    });
    const view = await convert(t, url);
    expect(view).toMatchObject({ status: "unsupported", reason });
    expect(called).toBe(false);
  });

  it("marks compiler failures as failed and retryable when temporary", async () => {
    const t = testDeps({ compiler: async () => ({ kind: "failed", reason: "timeout", retryable: true }) });
    expect(await convert(t, MOVING_URL)).toMatchObject({ status: "failed", reason: "temporary_failure", retryable: true });
  });

  it("does not leak compiler exceptions", async () => {
    const t = testDeps({
      compiler: async () => {
        throw new Error("secret stack trace");
      },
    });
    expect(await convert(t, MOVING_URL)).toMatchObject({ status: "failed", reason: "compiler_error" });
  });

  it("rejects a candidate whose source does not match the requested URL", async () => {
    const t = testDeps({
      compiler: async () => ({
        kind: "compiled",
        guide: SAKURA_MOVING,
        snapshots: {},
        origin: "fixture",
      }),
      allow: ["https://sakura-city.invalid/other"],
    });
    expect(await convert(t, "https://sakura-city.invalid/other")).toMatchObject({ status: "failed", reason: "source_mismatch" });
    expect(t.store.listVersions()).toEqual([]);
  });

  it("rejects candidates that are not valid guides", async () => {
    const t = testDeps({
      compiler: async () => ({ kind: "compiled", guide: { nope: true } as never, snapshots: {}, origin: "compiler" }),
    });
    expect(await convert(t, MOVING_URL)).toMatchObject({ status: "failed", reason: "invalid_candidate" });
  });

  it("only shows a conversion to the requester who created it", async () => {
    const t = testDeps();
    const view = await convert(t, MOVING_URL);
    expect(t.conversions.view(view.id, "someone-else")).toBeNull();
    expect(t.conversions.view("missing", OWNER)).toBeNull();
  });

  it("stores only a hash of the requester token", async () => {
    const t = testDeps();
    await convert(t, MOVING_URL);
    const raw = JSON.stringify(t.store.db.prepare("SELECT * FROM conversions").all());
    expect(raw).not.toContain(OWNER);
  });
});

describe("automatic publication (D-11)", () => {
  const auto = (extra: { compiler?: Compiler } = {}) =>
    testDeps({ autoPublish: { allowFictional: true, newCode: () => "autocode23" }, ...extra });

  it("publishes a candidate that passes validation without human approval", async () => {
    const t = auto();
    const view = await convert(t, MOVING_URL);
    expect(view).toMatchObject({ status: "available", guide: { code: "autocode23", version: 1 } });
    expect(t.store.getVersion(SAKURA_MOVING.guideId, 1)).toMatchObject({
      status: "published",
      decidedBy: "自動公開（検査合格・人の確認なし）",
    });
    expect(t.store.auditEvents().map((e) => e.name)).toEqual(["candidate_created", "guide_published"]);
  });

  it("keeps a candidate with validation errors unpublished", async () => {
    const broken = { ...SAKURA_MOVING, unresolved: [{ target: "手数料", note: "原文に記載なし", required: true }] };
    const t = auto({
      compiler: async () => ({ kind: "compiled", guide: broken, snapshots: {}, origin: "fixture" }),
    });
    const view = await convert(t, MOVING_URL);
    expect(view.status).toBe("awaiting_review");
    expect(t.store.getVersion(SAKURA_MOVING.guideId, 1)?.status).toBe("candidate");
  });

  it("does not publish fictional guides where they are not allowed (production)", async () => {
    const t = testDeps({ autoPublish: { allowFictional: false } });
    expect((await convert(t, MOVING_URL)).status).toBe("awaiting_review");
  });

  it("holds a candidate when the GS gate fails and audits the block (D-13)", async () => {
    const gsPath = writeGsDir({ "moving.json": fixtureFailingGs() });
    const t = testDeps({ autoPublish: { allowFictional: true, newCode: () => "gsgate" }, gsPath });
    const view = await convert(t, MOVING_URL);
    expect(view.status).toBe("awaiting_review");
    expect(t.store.getVersion(SAKURA_MOVING.guideId, 1)?.status).toBe("candidate");
    expect(t.store.auditEvents().map((e) => e.name)).toContain("gs_gate_blocked");
  });

  it("auto-publishes when the GS gate passes (D-13)", async () => {
    const gsPath = writeGsDir({ "moving.json": fixturePassingGs() });
    const t = testDeps({ autoPublish: { allowFictional: true, newCode: () => "gsgate" }, gsPath });
    const view = await convert(t, MOVING_URL);
    expect(view.status).toBe("available");
    expect(t.store.getVersion(SAKURA_MOVING.guideId, 1)?.status).toBe("published");
  });

  it("publishes a pending candidate left from before when it is requested again", async () => {
    const manual = testDeps();
    await convert(manual, MOVING_URL);
    expect(manual.store.getVersion(SAKURA_MOVING.guideId, 1)?.status).toBe("candidate");
    const autoService = new ConversionService({
      store: manual.store,
      compiler: manual.compiler,
      allowlist: manual.allowlist,
      now: manual.now,
      newId: () => "id-auto",
      autoPublish: { allowFictional: true, newCode: () => "autocode23" },
    });
    const r = autoService.request(OWNER, MOVING_URL);
    await autoService.process(r.id);
    expect(autoService.view(r.id, OWNER)?.status).toBe("available");
  });

  it("publishes a new version automatically after the old one was revoked", async () => {
    const t = auto();
    await convert(t, MOVING_URL);
    t.store.revokeVersion(SAKURA_MOVING.guideId, 1, "担当A", t.now(), "原文の更新");
    const again = await convert(t, MOVING_URL);
    expect(again).toMatchObject({ status: "available", guide: { version: 2, code: "autocode23" } });
  });
});
