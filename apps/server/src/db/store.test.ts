import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { afterEach, describe, expect, it } from "vitest";
import { MIGRATIONS, migrate, openDatabase, schemaVersion, transaction } from "./database.ts";
import { Store } from "./store.ts";

const T = 1_700_000_000_000;

const newVersion = (store: Store, version = 1) => {
  store.ensureGuide("g", T);
  store.insertVersion({
    guideId: "g",
    version,
    definition: SAKURA_MOVING,
    contentHash: `h${version}`,
    sourceUrl: "https://sakura-city.invalid/procedures/moving-in",
    findings: [],
    origin: "fixture",
    createdAt: T + version,
  });
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("database", () => {
  it("applies all migrations once", () => {
    const db = openDatabase(":memory:");
    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
    migrate(db);
    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
  });

  it("keeps data across reopening a file database", () => {
    const dir = mkdtempSync(join(tmpdir(), "sg-db-"));
    dirs.push(dir);
    const path = join(dir, "nested", "test.sqlite");
    const a = new Store(openDatabase(path));
    newVersion(a);
    a.db.close();
    const b = new Store(openDatabase(path));
    expect(b.getVersion("g", 1)?.definition.guideId).toBe(SAKURA_MOVING.guideId);
    b.db.close();
  });

  it("refuses a database created by a newer server", () => {
    const db = openDatabase(":memory:");
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
    expect(() => migrate(db)).toThrow(/newer/);
  });

  it("rolls back a failed transaction", () => {
    const store = new Store(openDatabase(":memory:"));
    expect(() =>
      transaction(store.db, () => {
        store.ensureGuide("g", T);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(store.publicCode("g")).toBeNull();
    expect(store.nextVersion("g")).toBe(1);
  });

  it("rejects unknown statuses at the database level", () => {
    const store = new Store(openDatabase(":memory:"));
    newVersion(store);
    expect(() => store.db.exec("UPDATE guide_versions SET status = 'approved_by_llm'")).toThrow();
  });
});

describe("Store", () => {
  it("round-trips a guide version", () => {
    const store = new Store(openDatabase(":memory:"));
    newVersion(store);
    const v = store.getVersion("g", 1)!;
    expect(v).toMatchObject({ status: "candidate", contentHash: "h1", origin: "fixture", decidedBy: null });
    expect(v.definition).toEqual(SAKURA_MOVING);
    expect(store.nextVersion("g")).toBe(2);
  });

  it("only publishes candidates and only revokes published versions", () => {
    const store = new Store(openDatabase(":memory:"));
    newVersion(store);
    store.revokeVersion("g", 1, "a", T, "x");
    expect(store.getVersion("g", 1)?.status).toBe("candidate");
    store.decideVersion("g", 1, "published", "担当A", T, null);
    store.decideVersion("g", 1, "rejected", "担当B", T, null);
    expect(store.getVersion("g", 1)).toMatchObject({ status: "published", decidedBy: "担当A" });
    store.revokeVersion("g", 1, "担当A", T + 1, "原文の誤り");
    expect(store.getVersion("g", 1)).toMatchObject({ status: "revoked", revokeReason: "原文の誤り" });
  });

  it("finds the latest published version for a guide and a source", () => {
    const store = new Store(openDatabase(":memory:"));
    newVersion(store, 1);
    newVersion(store, 2);
    store.decideVersion("g", 1, "published", "a", T, null);
    store.decideVersion("g", 2, "published", "a", T, null);
    expect(store.latestPublished("g")?.version).toBe(2);
    expect(store.publishedBySource("https://sakura-city.invalid/procedures/moving-in")?.version).toBe(2);
  });

  it("sets the public code once", () => {
    const store = new Store(openDatabase(":memory:"));
    store.ensureGuide("g", T);
    store.setPublicCode("g", "AAAA");
    store.setPublicCode("g", "BBBB");
    expect(store.publicCode("g")).toBe("AAAA");
    expect(store.guideIdByCode("AAAA")).toBe("g");
    expect(store.guideIdByCode("BBBB")).toBeNull();
  });

  it("stores snapshots per version", () => {
    const store = new Store(openDatabase(":memory:"));
    newVersion(store);
    store.insertSnapshot("g", 1, "page", "abc", "本文");
    expect(store.snapshots("g", 1)).toEqual({ page: "本文" });
  });

  it("tracks conversions", () => {
    const store = new Store(openDatabase(":memory:"));
    store.insertConversion({ id: "c1", ownerHash: "o", requestedUrl: "https://x.invalid/", createdAt: T });
    store.updateConversion("c1", { state: "linked", normalizedUrl: "https://x.invalid/", guideId: "g", guideVersion: 1 }, T + 5);
    expect(store.getConversion("c1")).toMatchObject({ state: "linked", guideId: "g", guideVersion: 1, updatedAt: T + 5 });
  });

  it("records audit events without personal data columns", () => {
    const store = new Store(openDatabase(":memory:"));
    store.audit("guide_published", T, { guideId: "g", guideVersion: 1, actor: "担当A" });
    expect(store.auditEvents()).toEqual([{ name: "guide_published", guideId: "g", guideVersion: 1, actor: "担当A", at: T }]);
    const columns = (store.db.prepare("PRAGMA table_info(audit_events)").all() as Array<{ name: string }>).map((c) => c.name);
    expect(columns).toEqual(["id", "name", "guide_id", "guide_version", "actor", "at"]);
  });
});
