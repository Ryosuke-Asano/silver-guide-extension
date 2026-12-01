import { z } from "zod";
import { AnswerValueSchema, IdSchema, type AnswerValue } from "./ids.ts";

/**
 * 閉じた条件DSL。演算子はこの5つだけで、任意コードや eval は使わない。
 * 比較対象は質問項目（field）の回答値。
 */
export type Condition =
  | { op: "eq"; field: string; value: AnswerValue }
  | { op: "in"; field: string; values: AnswerValue[] }
  | { op: "and"; all: Condition[] }
  | { op: "or"; any: Condition[] }
  | { op: "not"; cond: Condition };

export const CONDITION_OPS = ["eq", "in", "and", "or", "not"] as const;

export const ConditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.discriminatedUnion("op", [
    z.strictObject({ op: z.literal("eq"), field: IdSchema, value: AnswerValueSchema }),
    z.strictObject({ op: z.literal("in"), field: IdSchema, values: z.array(AnswerValueSchema).min(1) }),
    z.strictObject({ op: z.literal("and"), all: z.array(ConditionSchema).min(1) }),
    z.strictObject({ op: z.literal("or"), any: z.array(ConditionSchema).min(1) }),
    z.strictObject({ op: z.literal("not"), cond: ConditionSchema }),
  ]),
);

/**
 * 3値の判定結果。真偽値と取り違えないよう文字列で表す
 * （`if (result)` のような誤用で unknown が真にならないように）。
 */
export type Tri = "yes" | "no" | "unknown";

/**
 * 条件評価時に参照する項目の状態。
 * - value：確定した回答がある
 * - none：その項目自体が適用対象外で、値を持たないことが確定している
 * - unknown：未回答・「わからない」・適用対象かどうかが未確定
 */
export type Lookup = { status: "value"; value: AnswerValue } | { status: "none" } | { status: "unknown" };

/**
 * Kleeneの3値論理で条件を評価する。
 * 未回答・不明は false に変換せず unknown として伝播させる。
 */
export function evaluateCondition(cond: Condition, lookup: (fieldId: string) => Lookup): Tri {
  switch (cond.op) {
    case "eq":
    case "in": {
      const found = lookup(cond.field);
      if (found.status === "unknown") return "unknown";
      if (found.status === "none") return "no";
      const candidates = cond.op === "eq" ? [cond.value] : cond.values;
      return candidates.some((v) => v === found.value) ? "yes" : "no";
    }
    case "and": {
      const results = cond.all.map((c) => evaluateCondition(c, lookup));
      if (results.includes("no")) return "no";
      return results.every((r) => r === "yes") ? "yes" : "unknown";
    }
    case "or": {
      const results = cond.any.map((c) => evaluateCondition(c, lookup));
      if (results.includes("yes")) return "yes";
      return results.every((r) => r === "no") ? "no" : "unknown";
    }
    case "not": {
      const r = evaluateCondition(cond.cond, lookup);
      return r === "yes" ? "no" : r === "no" ? "yes" : "unknown";
    }
  }
}

/** 条件が参照する項目IDを出現順・重複なしで返す。 */
export function referencedFields(cond: Condition): string[] {
  const out = new Set<string>();
  const walk = (c: Condition): void => {
    switch (c.op) {
      case "eq":
      case "in":
        out.add(c.field);
        return;
      case "and":
        c.all.forEach(walk);
        return;
      case "or":
        c.any.forEach(walk);
        return;
      case "not":
        walk(c.cond);
        return;
    }
  };
  walk(cond);
  return [...out];
}

/** 条件の葉（eq / in）を列挙する。型検査に使う。 */
export function conditionLeaves(cond: Condition): Array<Extract<Condition, { op: "eq" | "in" }>> {
  switch (cond.op) {
    case "eq":
    case "in":
      return [cond];
    case "and":
      return cond.all.flatMap(conditionLeaves);
    case "or":
      return cond.any.flatMap(conditionLeaves);
    case "not":
      return conditionLeaves(cond.cond);
  }
}
