import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { startSession } from "@silver-guide/runtime";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "./db/database.ts";
import { SessionStore } from "./db/session-store.ts";
import { Store } from "./db/store.ts";

// deploy/gcp/reset-demo.sh が、消してよいかの判断に使う集計スクリプト。
const SUMMARY_SCRIPT = fileURLToPath(new URL("../../../deploy/gcp/demo-db-summary.mjs", import.meta.url));

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tempDb = () => {
  const dir = mkdtempSync(join(tmpdir(), "sg-reset-"));
  dirs.push(dir);
  return join(dir, "silver-guide.sqlite");
};

const summarize = (path: string) =>
  JSON.parse(execFileSync(process.execPath, ["--no-warnings", SUMMARY_SCRIPT, path], { encoding: "utf8" })) as Record<
    string,
    unknown
  >;

function seed(path: string, options: { fictional: boolean; origin: "fixture" | "compiler" }) {
  const db = openDatabase(path);
  const store = new Store(db);
  const guide = { ...SAKURA_MOVING, fictional: options.fictional };
  store.ensureGuide(guide.guideId, 1);
  store.insertVersion({
    guideId: guide.guideId,
    version: 1,
    definition: guide,
    contentHash: "h",
    sourceUrl: guide.sources[0]!.url,
    findings: [],
    origin: options.origin,
    createdAt: 1,
  });
  const { state } = startSession({ guide, version: 1, contentHash: "h" }, { sessionId: "s1", now: 1 });
  new SessionStore(db).insertSession({ lineUserId: "U-secret-user", state, researchToken: null, now: 1 });
  store.audit("guide_published", 1);
  db.close();
}

describe("demo-db-summary.mjs", () => {
  it("reports a missing database", () => {
    expect(summarize(tempDb())).toEqual({ exists: false });
  });

  it("counts rows of a fictional-only database without printing personal data", () => {
    const path = tempDb();
    seed(path, { fictional: true, origin: "fixture" });
    const out = execFileSync(process.execPath, ["--no-warnings", SUMMARY_SCRIPT, path], { encoding: "utf8" });
    expect(JSON.parse(out)).toEqual({
      exists: true,
      guides: 1,
      versions: 1,
      realGuideVersions: 0,
      sessions: 1,
      researchCodes: 0,
      researchEvents: 0,
      auditEvents: 1,
      conversions: 0,
    });
    expect(out).not.toContain("U-secret-user");
  });

  it("flags guides that are not fictional fixtures, so reset-demo refuses", () => {
    const real = tempDb();
    seed(real, { fictional: false, origin: "compiler" });
    expect(summarize(real).realGuideVersions).toBe(1);

    const compiled = tempDb();
    seed(compiled, { fictional: true, origin: "compiler" });
    expect(summarize(compiled).realGuideVersions).toBe(1);
  });
});
