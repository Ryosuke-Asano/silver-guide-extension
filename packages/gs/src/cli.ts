/**
 * GS照合の CLI（handoff §11④・D-11 の材料）。
 *
 *   pnpm gs:check --gs <gs.json> --guide <guide.json>
 *   pnpm gs:check --gs <gs.json> --latest <sourceUrl> [--db <path>]
 *
 * --latest は SQLite の guide_versions（status=published）から対象URLの最新版を読み、
 * source_snapshots があれば引用の実在（捏造）まで照合する。
 * 終了コード: 0=一致（error 0件） / 1=不一致 / 2=使い方の誤り
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { DatabaseSync } from "node:sqlite";
import type { GuideDefinition } from "@silver-guide/schema";
import { GoldenStandardSchema } from "./format.ts";
import { compareGuideToGs, type GsReport } from "./compare.ts";

const DEFAULT_DB = "apps/server/data/silver-guide.sqlite";

function loadJson(path: string): unknown {
  return JSON.parse(readFileSync(resolve(path), "utf8"));
}

function loadLatestFromDb(
  dbPath: string,
  sourceUrl: string,
): { guide: GuideDefinition; snapshots: Record<string, string> } {
  const db = new DatabaseSync(resolve(dbPath), { readOnly: true });
  try {
    const row = db
      .prepare(
        "SELECT guide_id, version, definition FROM guide_versions WHERE source_url = ? AND status = 'published' ORDER BY version DESC LIMIT 1",
      )
      .get(sourceUrl) as { guide_id: string; version: number; definition: string } | undefined;
    if (!row) throw new Error(`公開中のガイドが無い: ${sourceUrl}（先に変換・公開してください）`);
    const snapshots: Record<string, string> = {};
    const snapRows = db
      .prepare("SELECT source_id, body FROM source_snapshots WHERE guide_id = ? AND version = ?")
      .all(row.guide_id, row.version) as Array<{ source_id: string; body: string }>;
    for (const snap of snapRows) snapshots[snap.source_id] = snap.body;
    return { guide: JSON.parse(row.definition) as GuideDefinition, snapshots };
  } finally {
    db.close();
  }
}

function printReport(report: GsReport, title: string): void {
  console.log(title);
  console.log(
    `  項目: 正解 ${report.summary.gsFields} / ガイド ${report.summary.guideFields} → 一致 ${report.summary.matched}・欠け ${report.summary.missing}・余分 ${report.summary.extra}`,
  );
  if (report.findings.length === 0) {
    console.log("  不一致なし");
    return;
  }
  for (const finding of report.findings) {
    console.log(`  [${finding.severity}] ${finding.code}: ${finding.message}`);
  }
}

function main(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      gs: { type: "string" },
      guide: { type: "string" },
      latest: { type: "string" },
      db: { type: "string", default: DEFAULT_DB },
    },
  });
  const gsPath = values.gs;
  const guidePath = values.guide;
  const latestUrl = values.latest;
  const dbPath = values.db;
  if (!gsPath || (!guidePath && !latestUrl)) {
    console.error("使い方: gs:check --gs <gs.json> (--guide <guide.json> | --latest <sourceUrl> [--db <path>])");
    return 2;
  }

  const gs = GoldenStandardSchema.parse(loadJson(gsPath));
  let guide: GuideDefinition;
  let snapshots: Record<string, string> | undefined;
  let title: string;
  if (latestUrl) {
    const loaded = loadLatestFromDb(dbPath, latestUrl);
    guide = loaded.guide;
    snapshots = loaded.snapshots;
    title = `GS照合（DB最新・published）: ${gs.sourceUrl}`;
  } else if (guidePath) {
    guide = loadJson(guidePath) as GuideDefinition;
    title = `GS照合（ファイル）: ${gs.sourceUrl}`;
  } else {
    console.error("使い方: gs:check --gs <gs.json> (--guide <guide.json> | --latest <sourceUrl> [--db <path>])");
    return 2;
  }

  const report = compareGuideToGs(guide, gs, snapshots ? { snapshots } : {});
  printReport(report, title);
  console.log(report.ok ? "→ 合格（error 0件）" : "→ 不合格（error あり。公開条件を満たさない）");
  return report.ok ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
