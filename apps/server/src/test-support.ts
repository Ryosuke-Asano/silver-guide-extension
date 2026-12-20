// 試験専用のヘルパー。
import { createFixtureCompiler, type Compiler } from "@silver-guide/compiler";
import { DEV_GUIDES, SAKURA_MOVING } from "@silver-guide/fixtures";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "./db/database.ts";
import { Store } from "./db/store.ts";
import { ConversionService } from "./services/conversions.ts";
import { createAllowlist } from "./sources/allowlist.ts";

export const MOVING_URL = "https://sakura-city.invalid/procedures/moving-in";
export const CERTIFICATE_URL = "https://sakura-city.invalid/procedures/residence-certificate";

/** 一時ディレクトリに GS ファイル群を書き出し、そのパスを返す（使い終わったら GC 任せ）。 */
export function writeGsDir(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "sg-gs-"));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), JSON.stringify(content));
  }
  return dir;
}

/** 架空ガイドと完全一致する GS（ゲートが通ることを確かめる用）。 */
export function fixturePassingGs(): Record<string, unknown> {
  return {
    version: 1,
    sourceUrl: SAKURA_MOVING.sources[0]!.url,
    reviewers: ["A", "B"],
    createdOn: "2026-12-18",
    fields: SAKURA_MOVING.fields.map((field) => ({ label: field.label, required: field.required })),
    documents: SAKURA_MOVING.documents.map((document) => document.officialName),
    deadlines: [],
    fees: [],
    mustNotAsk: [],
  };
}

/** 一致する項目に Phantom を足して網羅率を90%未満に落とす GS（ゲートが止まることを確かめる用）。 */
export function fixtureFailingGs(): Record<string, unknown> {
  const base = fixturePassingGs() as { fields: Array<Record<string, unknown>> };
  for (let i = 1; i <= 6; i++) {
    base.fields.push({ label: `存在しない項目${i}`, required: false });
  }
  return base;
}

export function testDeps(
  options: {
    compiler?: Compiler;
    allow?: string[];
    autoPublish?: { allowFictional: boolean; newCode?: () => string };
    gsPath?: string;
  } = {},
) {
  let clock = Date.UTC(2026, 11, 2, 1, 0, 0);
  let seq = 0;
  const store = new Store(openDatabase(":memory:"));
  const deps = {
    store,
    compiler: options.compiler ?? createFixtureCompiler(DEV_GUIDES),
    allowlist: createAllowlist(options.allow ?? [MOVING_URL, CERTIFICATE_URL]),
    now: () => (clock += 1000),
    newId: () => `id-${String((seq += 1)).padStart(4, "0")}`,
    ...(options.autoPublish ? { autoPublish: options.autoPublish } : {}),
    ...(options.gsPath ? { gsPath: options.gsPath } : {}),
  };
  return { ...deps, conversions: new ConversionService(deps), advance: (ms: number) => (clock += ms) };
}
