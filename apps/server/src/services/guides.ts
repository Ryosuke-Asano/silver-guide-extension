import type { GuideVersionRow, Store } from "../db/store.ts";

/** 公開してよいガイドの概要。本人の回答や内部情報は含めない。 */
export interface GuideSummary {
  code: string;
  guideId: string;
  version: number;
  title: string;
  plainTitle: string;
  summary: string;
  fictional: boolean;
  source: { title: string; url: string; checkedOn: string };
}

export function toSummary(code: string, row: GuideVersionRow): GuideSummary {
  const g = row.definition;
  const src = g.sources[0]!;
  return {
    code,
    guideId: row.guideId,
    version: row.version,
    title: g.title,
    plainTitle: g.plainTitle,
    summary: g.summary,
    fictional: g.fictional,
    source: { title: src.title, url: src.url, checkedOn: src.checkedOn },
  };
}

export type PublicGuideLookup =
  | { kind: "available"; summary: GuideSummary; row: GuideVersionRow }
  | { kind: "withdrawn" }
  | { kind: "not_found" };

/**
 * 公開コードから、新規開始してよい最新の公開版を引く。
 * 公開版がなく失効した版だけがあれば「公開終了」。未承認の候補は存在しないものとして扱う。
 */
export function lookupPublicGuide(store: Store, code: string): PublicGuideLookup {
  const guideId = store.guideIdByCode(code);
  if (!guideId) return { kind: "not_found" };
  const row = store.latestPublished(guideId);
  if (row) return { kind: "available", summary: toSummary(code, row), row };
  return store.hasRevoked(guideId) ? { kind: "withdrawn" } : { kind: "not_found" };
}
