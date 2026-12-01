import {
  evaluateCondition,
  type Condition,
  type Field,
  type GuideDefinition,
  type Lookup,
  type Tri,
} from "@silver-guide/schema";
import type { AnswerRecord } from "./types.ts";

type Answers = Readonly<Record<string, AnswerRecord>>;

/**
 * 回答から、各項目の適用可否と条件を評価する。
 * 適用対象外の項目は「値なし」、未回答・不明は unknown として扱う。
 */
export function createResolver(guide: GuideDefinition, answers: Answers) {
  const byId = new Map(guide.fields.map((f) => [f.id, f] as const));
  const cache = new Map<string, Tri>();

  const lookup = (id: string): Lookup => {
    const field = byId.get(id);
    if (!field) return { status: "unknown" };
    const applies = applicability(field);
    if (applies === "no") return { status: "none" };
    if (applies === "unknown") return { status: "unknown" };
    const record = answers[id];
    if (!record || record.kind !== "value") return { status: "unknown" };
    return { status: "value", value: record.value };
  };

  // スキーマ検証で循環は禁止しているため再帰は有限。
  const applicability = (field: Field): Tri => {
    const cached = cache.get(field.id);
    if (cached) return cached;
    const result = field.appliesWhen ? evaluateCondition(field.appliesWhen, lookup) : "yes";
    cache.set(field.id, result);
    return result;
  };

  const condition = (cond: Condition | undefined): Tri => (cond ? evaluateCondition(cond, lookup) : "yes");

  return { applicability, condition };
}

/** 次に尋ねる項目。配列順に、適用が確定していて未回答の最初の項目。 */
export function nextField(guide: GuideDefinition, answers: Answers): Field | null {
  const r = createResolver(guide, answers);
  return guide.fields.find((f) => answers[f.id] === undefined && r.applicability(f) === "yes") ?? null;
}

/** 適用対象外になった項目の回答を取り除く（黙って復活させないため、保持もしない）。 */
export function pruneInapplicable(guide: GuideDefinition, answers: Answers): Record<string, AnswerRecord> {
  const r = createResolver(guide, answers);
  const kept: Record<string, AnswerRecord> = {};
  for (const f of guide.fields) {
    const record = answers[f.id];
    if (record && r.applicability(f) !== "no") kept[f.id] = record;
  }
  return kept;
}

/**
 * 残りの質問数の目安（今の質問を含む）。
 * min は適用が確定した未回答、max は今後の回答しだいで必要になりうるものも含む。
 */
export function remainingRange(guide: GuideDefinition, answers: Answers): { min: number; max: number } {
  const r = createResolver(guide, answers);
  let min = 0;
  let max = 0;
  for (const f of guide.fields) {
    if (answers[f.id] !== undefined) continue;
    const a = r.applicability(f);
    if (a === "yes") {
      min += 1;
      max += 1;
    } else if (a === "unknown") {
      max += 1;
    }
  }
  return { min, max };
}

export type UnresolvedReason = "answered_unknown" | "condition_unknown";

/**
 * 完了を止める必須項目（D-06）。
 * - answered_unknown：本人が「わからない」と答えた
 * - condition_unknown：前の答えが「わからない」ため、必要かどうかが確定しない
 */
export function unresolvedRequired(
  guide: GuideDefinition,
  answers: Answers,
): Array<{ field: Field; reason: UnresolvedReason }> {
  const r = createResolver(guide, answers);
  const out: Array<{ field: Field; reason: UnresolvedReason }> = [];
  for (const field of guide.fields) {
    if (!field.required) continue;
    const a = r.applicability(field);
    if (a === "yes" && answers[field.id]?.kind === "unknown") out.push({ field, reason: "answered_unknown" });
    else if (a === "unknown") out.push({ field, reason: "condition_unknown" });
  }
  return out;
}

/** 適用対象で回答済みの項目（配列順）。 */
export function answeredFields(guide: GuideDefinition, answers: Answers): Array<{ field: Field; record: AnswerRecord }> {
  const r = createResolver(guide, answers);
  return guide.fields.flatMap((field) => {
    const record = answers[field.id];
    return record && r.applicability(field) === "yes" ? [{ field, record }] : [];
  });
}
