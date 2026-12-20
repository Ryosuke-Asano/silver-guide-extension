/**
 * GS照合の CLI（handoff §11④・詳細版 §12.2・D-11 の材料）。
 *
 *   pnpm gs:check --gs <gs.json> --guide <guide.json>
 *   pnpm gs:check --gs <gs.json> --latest <sourceUrl> [--db <path>]
 *   pnpm gs:check --gs <a.json> --gs-b <b.json>          2名のGSの一致率（κ）
 *   pnpm gs:report [--db <path>] [--gs-dir <dir>]        全GSの評価マトリクス（Markdown表）
 *
 * --latest は SQLite の guide_versions（status=published）から対象URLの最新版を読み、
 * source_snapshots があれば引用の実在（捏造）まで照合する。
 * 受け入れ基準（詳細版 F-02）: 項目90%以上・条件分岐100%・捏造0件・error 0件。
 * 終了コード: 0=合格 / 1=不合格 / 2=使い方の誤り（κ報告は常に0）
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DatabaseSync } from "node:sqlite";
import type { GuideDefinition } from "@silver-guide/schema";
import { GoldenStandardSchema, type GoldenStandard } from "./format.ts";
import { compareGuideToGs, type GsCategoryCoverage, type GsReport } from "./compare.ts";
import { compareGoldenStandards } from "./kappa.ts";

const DEFAULT_DB = "apps/server/data/silver-guide.sqlite";
const DEFAULT_GS_DIR = "docs/gs";

function loadJson(path: string): unknown {
  return JSON.parse(readFileSync(resolve(path), "utf8"));
}

function loadGs(path: string): GoldenStandard {
  return GoldenStandardSchema.parse(loadJson(path));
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

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

function printCoverage(label: string, category: GsCategoryCoverage): void {
  console.log(`  ${label.padEnd(8)} GS ${String(category.gs).padStart(3)} / 一致 ${String(category.matched).padStart(3)} / 網羅率 ${pct(category.coverage)}`);
}

function printReport(report: GsReport, title: string): void {
  console.log(title);
  console.log("  --- 4カテゴリマトリクス（詳細版 §12.2） ---");
  printCoverage("項目", report.summary.fields);
  printCoverage("条件分岐", report.summary.conditions);
  printCoverage("必要書類", report.summary.documents);
  printCoverage("期限", report.summary.deadlines);
  printCoverage("手数料", report.summary.fees);
  console.log(`  捏造: ${report.summary.fabrication}件 / ガイドの項目数: ${report.summary.guideFields}（余分 ${report.summary.extra}）`);
  if (report.findings.length > 0) {
    console.log("  --- 詳細 ---");
    for (const finding of report.findings) {
      console.log(`  [${finding.severity}] ${finding.code}: ${finding.message}`);
    }
  }
  const g = report.gate;
  console.log(
    `  ゲート: 項目≥90% ${g.fieldsCoverageOk ? "✓" : "✗"} / 条件分岐100% ${g.conditionsOk ? "✓" : "✗"} / 捏造0 ${g.fabricationOk ? "✓" : "✗"} / error 0 ${report.ok ? "✓" : "✗"}`,
  );
  console.log(g.passed ? "→ 合格（受け入れ基準を満たす）" : "→ 不合格（受け入れ基準を満たさない）");
}

function printKappa(pathA: string, pathB: string): void {
  const a = loadGs(pathA);
  const b = loadGs(pathB);
  const report = compareGoldenStandards(a, b);
  console.log(`GS一致率: ${pathA} vs ${pathB}`);
  console.log(`  項目: 和集合 ${report.total} / 共有 ${report.shared} / 単純一致 ${pct(report.agreement)} / κ = ${report.kappa.toFixed(3)}`);
  if (report.onlyInA.length > 0) console.log(`  Aだけが書いた: ${report.onlyInA.join("、")}`);
  if (report.onlyInB.length > 0) console.log(`  Bだけが書いた: ${report.onlyInB.join("、")}`);
  console.log("  不一致は協議して確定し、確定版を1つのGSに統合してください。");
}

/**
 * 評価用のマトリクス（詳細版 §12.2 の「2ページ×4カテゴリ」）を Markdown 表で出す。
 * 1枚のスライドに貼れる形にする。終了コード: 全ゲート合格で0、どこかで不合格/未公開で1。
 */
function runReport(gsDir: string, dbPath: string): number {
  let files: string[];
  try {
    files = readdirSync(gsDir)
      .filter((name) => name.endsWith(".json"))
      .sort();
  } catch {
    console.error(`GSディレクトリが読めない: ${gsDir}`);
    return 2;
  }
  if (files.length === 0) {
    console.error(`GSが1件も無い: ${gsDir}`);
    return 2;
  }
  const rows: string[] = [];
  let allPassed = true;
  for (const file of files) {
    const gs = loadGs(join(gsDir, file));
    try {
      const { guide, snapshots } = loadLatestFromDb(dbPath, gs.sourceUrl);
      const report = compareGuideToGs(guide, gs, { snapshots });
      const s = report.summary;
      if (!report.gate.passed) allPassed = false;
      rows.push(
        `| ${file} | ${pct(s.fields.coverage)}（${s.fields.matched}/${s.fields.gs}） | ${pct(s.conditions.coverage)} | ${pct(s.documents.coverage)} | ${pct(s.deadlines.coverage)} | ${pct(s.fees.coverage)} | ${s.fabrication} | ${s.guideFields} | ${report.gate.passed ? "合格" : "不合格"} |`,
      );
    } catch (error) {
      allPassed = false;
      rows.push(`| ${file} | - | - | - | - | - | - | - | 未公開（${(error as Error).message}） |`);
    }
  }
  console.log("| ページ | 項目 | 条件分岐 | 必要書類 | 期限 | 手数料 | 捏造 | ガイド項目数 | ゲート |");
  console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const row of rows) console.log(row);
  return allPassed ? 0 : 1;
}

function main(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      gs: { type: "string" },
      "gs-b": { type: "string" },
      guide: { type: "string" },
      latest: { type: "string" },
      db: { type: "string", default: DEFAULT_DB },
      report: { type: "boolean" },
      "gs-dir": { type: "string", default: DEFAULT_GS_DIR },
    },
  });
  const gsPath = values.gs;
  const gsBPath = values["gs-b"];
  const guidePath = values.guide;
  const latestUrl = values.latest;
  const dbPath = values.db;

  if (values.report) {
    return runReport(values["gs-dir"], dbPath);
  }
  if (gsPath && gsBPath && !guidePath && !latestUrl) {
    printKappa(gsPath, gsBPath);
    return 0;
  }
  if (!gsPath || (!guidePath && !latestUrl)) {
    console.error(
      "使い方: gs:check --gs <gs.json> (--guide <guide.json> | --latest <sourceUrl> [--db <path>]) ／ gs:check --gs <a.json> --gs-b <b.json>",
    );
    return 2;
  }

  const gs = loadGs(gsPath);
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
    console.error("使い方の誤り");
    return 2;
  }

  const report = compareGuideToGs(guide, gs, snapshots ? { snapshots } : {});
  printReport(report, title);
  return report.gate.passed ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
