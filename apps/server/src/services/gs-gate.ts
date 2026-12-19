import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { compareGuideToGs, GoldenStandardSchema, type GoldenStandard } from "@silver-guide/gs";
import type { GuideDefinition } from "@silver-guide/schema";

/**
 * ソースURLに一致する GS（正解データ）を読み込む（D-13）。
 * ディレクトリが無い・ファイルが壊れている場合は null（そのファイルだけ飛ばす）。
 */
export function loadGsFor(gsDir: string, sourceUrl: string): GoldenStandard | null {
  let names: string[];
  try {
    names = readdirSync(gsDir);
  } catch {
    return null;
  }
  for (const name of names.sort()) {
    if (!name.endsWith(".json")) continue;
    try {
      const gs = GoldenStandardSchema.parse(JSON.parse(readFileSync(join(gsDir, name), "utf8")));
      if (gs.sourceUrl === sourceUrl) return gs;
    } catch {
      // 壊れた1ファイルで全体を止めない
    }
  }
  return null;
}

export interface GsGateResult {
  /** true なら公開してよい。 */
  allowed: boolean;
  /** 止めた理由（監査ログ用）。許可時は null。 */
  blockedReason: string | null;
}

/**
 * 自動公開の GS ゲート（D-13・C案）。
 * このソースの GS が在れば比較し、詳細版の受け入れ基準（項目90%・条件100%・捏造0・error 0）を
 * 満たすときだけ公開を許可する。GS が無いソースは現状どおり許可する。
 * 承認 CLI からの公開には適用しない（人の判断は上書きできる）。
 */
export function gsGateAllows(
  guide: GuideDefinition,
  gsDir: string,
  snapshots: Readonly<Record<string, string>>,
): GsGateResult {
  const sourceUrl = guide.sources[0]?.url;
  if (!sourceUrl) return { allowed: true, blockedReason: null };
  const gs = loadGsFor(gsDir, sourceUrl);
  if (!gs) return { allowed: true, blockedReason: null };
  const report = compareGuideToGs(guide, gs, { snapshots });
  if (report.gate.passed) {
    console.log(`[gs-gate] passed ${guide.guideId}: coverage=${(report.summary.fields.coverage * 100).toFixed(1)}%`);
    return { allowed: true, blockedReason: null };
  }
  const parts: string[] = [];
  if (!report.gate.fieldsCoverageOk) parts.push(`coverage=${(report.summary.fields.coverage * 100).toFixed(1)}%`);
  if (!report.gate.conditionsOk) parts.push("conditions<100%");
  if (!report.gate.fabricationOk) parts.push("fabrication>0");
  if (!report.ok) parts.push("errors>0");
  return { allowed: false, blockedReason: parts.join(",") || "gate" };
}
