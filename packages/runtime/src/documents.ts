import { createResolver, answeredFields, unresolvedRequired } from "./evaluate.ts";
import { formatDateTimeJst, formatIsoDate, formatValue } from "./format.ts";
import type { PinnedGuide, SessionState } from "./types.ts";

/** 本人に渡す文書。L2 メモと確認リストは種類も記録イベントも分ける（D-06）。 */
export interface SessionDocument {
  kind: "l2_memo" | "followup_list";
  /** 同じセッション内の版。訂正後に作り直すと増える。 */
  version: number;
  createdAt: number;
  guideId: string;
  guideVersion: number;
  /** LINE にそのまま送れる本文。本人だけに渡し、家族へ自動共有しない。 */
  text: string;
}

const FICTIONAL_NOTICE = "【開発用】架空の手続きです。実際の窓口では使えません。";

function documentLines(pinned: PinnedGuide, s: SessionState) {
  const { guide } = pinned;
  const r = createResolver(guide, s.answers);
  const needed = guide.documents.filter((d) => r.condition(d.appliesWhen) === "yes");
  const toCheck = guide.documents.filter((d) => r.condition(d.appliesWhen) === "unknown");
  const actions = guide.nextActions.filter((a) => r.condition(a.appliesWhen) === "yes");
  const answered = answeredFields(guide, s.answers);
  return {
    confirmed: answered.flatMap(({ field, record }) =>
      record.kind === "value" ? [`・${field.label}：${formatValue(field, record.value)}`] : [],
    ),
    unknownOptional: answered.flatMap(({ field, record }) =>
      record.kind === "unknown" && !field.required ? [`・${field.label}：わからない（窓口で確認）`] : [],
    ),
    needed: needed.map((d) => `・${d.officialName}（${d.plainDescription}）`),
    toCheck: toCheck.map((d) => `・${d.officialName}（${d.plainDescription}）`),
    actions: actions.map((a) => `・${a.text}`),
  };
}

function sourceLines(pinned: PinnedGuide): string[] {
  return pinned.guide.sources.flatMap((src) => [
    src.title,
    `${src.url}（${formatIsoDate(src.checkedOn)}に確認）`,
  ]);
}

const section = (title: string, lines: string[]): string[] => (lines.length > 0 ? ["", `■ ${title}`, ...lines] : []);

/**
 * L2 の窓口メモ。必須項目がすべて確定し、本人が最終確認した後にだけ作る。
 * 「申請済み」「受理済み」とは書かない。
 */
export function buildMemo(pinned: PinnedGuide, s: SessionState, now: number, version: number): SessionDocument {
  if (unresolvedRequired(pinned.guide, s.answers).length > 0) {
    throw new Error("memo cannot be built while required items are unresolved");
  }
  const { guide } = pinned;
  const l = documentLines(pinned, s);
  const lines = [
    `【窓口メモ】${guide.title}`,
    ...(guide.fictional ? [FICTIONAL_NOTICE] : []),
    "これは申請ではありません。窓口へ持っていく準備のメモです。",
    ...section("確認した内容", [...l.confirmed, ...l.unknownOptional]),
    ...section("持っていくもの", l.needed),
    ...section("必要かどうか、窓口で確認するもの", l.toCheck),
    ...section("次にすること", l.actions),
    ...section("もとの情報", sourceLines(pinned)),
    "",
    `ガイドの版：${pinned.version}／メモの版：${version}`,
    `作成：${formatDateTimeJst(now)}`,
  ];
  return {
    kind: "l2_memo",
    version,
    createdAt: now,
    guideId: guide.guideId,
    guideVersion: pinned.version,
    text: lines.join("\n").replace(/\n{3,}/g, "\n\n"),
  };
}

/**
 * 必須項目が「わからない」ときに渡す確認リスト（D-06）。準備完了（L2）ではない。
 */
export function buildFollowupList(
  pinned: PinnedGuide,
  s: SessionState,
  now: number,
  version: number,
): SessionDocument {
  const { guide } = pinned;
  const l = documentLines(pinned, s);
  const unresolved = unresolvedRequired(guide, s.answers).map(({ field, reason }) =>
    reason === "answered_unknown"
      ? `・${field.label}：わからないと答えました`
      : `・${field.label}：前の答えがわからないため、必要かどうかわかりません`,
  );
  const contacts =
    guide.contacts.length > 0
      ? guide.contacts.map((c) => [`・${c.label}`, c.url ?? "", c.phone ?? ""].filter((x) => x).join(" "))
      : [`・もとのページで確かめてください：${guide.sources[0]!.url}`];
  const lines = [
    `【確認が必要なことリスト】${guide.title}`,
    ...(guide.fictional ? [FICTIONAL_NOTICE] : []),
    "準備はまだ完了していません。",
    "わからないことを確かめるためのリストです。窓口メモではありません。",
    ...section("確認が必要なこと", unresolved),
    ...section("確認できたこと", [...l.confirmed, ...l.unknownOptional]),
    ...section("持っていくもの（必要とわかったもの）", l.needed),
    ...section("必要かどうか、確認が必要なもの", l.toCheck),
    ...section("問い合わせ先", contacts),
    ...section("もとの情報", sourceLines(pinned)),
    "",
    `ガイドの版：${pinned.version}／リストの版：${version}`,
    `作成：${formatDateTimeJst(now)}`,
  ];
  return {
    kind: "followup_list",
    version,
    createdAt: now,
    guideId: guide.guideId,
    guideVersion: pinned.version,
    text: lines.join("\n").replace(/\n{3,}/g, "\n\n"),
  };
}
