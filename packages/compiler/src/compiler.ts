import type { GuideDefinition } from "@silver-guide/schema";

/**
 * Compiler の契約。許可済み・正規化済みのURLから候補スキーマを作る。
 * 結果は「候補」であり、検証と人間の承認を経るまで公開しない。
 */
export type CompileResult =
  | {
      kind: "compiled";
      guide: GuideDefinition;
      /** sourceId ごとの取得スナップショット本文。根拠の照合に使う。 */
      snapshots: Record<string, string>;
      /** fixture：開発用の架空データ／compiler：実ページから生成 */
      origin: "fixture" | "compiler";
    }
  | { kind: "unsupported"; reason: string }
  | { kind: "failed"; reason: string; retryable: boolean };

export type Compiler = (request: { url: string }) => Promise<CompileResult>;

export interface FixtureEntry {
  guide: GuideDefinition;
  snapshots: Record<string, string>;
}

/**
 * 開発用の Compiler。出典URLが一致する架空ガイドを返すだけで、ページの取得も LLM も使わない。
 * ライブ変換の証拠にはならない（origin: "fixture"）。
 */
export function createFixtureCompiler(fixtures: readonly FixtureEntry[]): Compiler {
  const byUrl = new Map(fixtures.map((f) => [f.guide.sources[0]!.url, f] as const));
  return async ({ url }) => {
    const hit = byUrl.get(url);
    if (!hit) return { kind: "unsupported", reason: "no_fixture" };
    return { kind: "compiled", guide: structuredClone(hit.guide), snapshots: { ...hit.snapshots }, origin: "fixture" };
  };
}
