import { describe, expect, it } from "vitest";
import {
  ConditionSchema,
  evaluateCondition,
  referencedFields,
  type Condition,
  type Lookup,
  type Tri,
} from "./condition.ts";

const lookupFrom =
  (table: Record<string, Lookup>) =>
  (id: string): Lookup =>
    table[id] ?? { status: "unknown" };

const v = (value: string | number | boolean): Lookup => ({ status: "value", value });
const UNKNOWN: Lookup = { status: "unknown" };
const NONE: Lookup = { status: "none" };

describe("evaluateCondition", () => {
  it("eq: compares a confirmed value", () => {
    const c: Condition = { op: "eq", field: "a", value: "agent" };
    expect(evaluateCondition(c, lookupFrom({ a: v("agent") }))).toBe("yes");
    expect(evaluateCondition(c, lookupFrom({ a: v("self") }))).toBe("no");
  });

  it("eq: unanswered or unknown stays unknown, never false", () => {
    const c: Condition = { op: "eq", field: "a", value: "agent" };
    expect(evaluateCondition(c, lookupFrom({}))).toBe("unknown");
    expect(evaluateCondition(c, lookupFrom({ a: UNKNOWN }))).toBe("unknown");
  });

  it("eq: an inapplicable field has no value, so the comparison is false", () => {
    const c: Condition = { op: "eq", field: "a", value: "agent" };
    expect(evaluateCondition(c, lookupFrom({ a: NONE }))).toBe("no");
  });

  it("eq: does not coerce types", () => {
    expect(evaluateCondition({ op: "eq", field: "n", value: 1 }, lookupFrom({ n: v("1") }))).toBe("no");
    expect(evaluateCondition({ op: "eq", field: "b", value: true }, lookupFrom({ b: v("true") }))).toBe("no");
  });

  it("in: matches any listed value", () => {
    const c: Condition = { op: "in", field: "a", values: ["x", "y"] };
    expect(evaluateCondition(c, lookupFrom({ a: v("y") }))).toBe("yes");
    expect(evaluateCondition(c, lookupFrom({ a: v("z") }))).toBe("no");
    expect(evaluateCondition(c, lookupFrom({}))).toBe("unknown");
  });

  // Kleene の真理値表を総当たりで確認する
  const leaf = (r: Tri): Condition => ({ op: "eq", field: r, value: true });
  const lookup = lookupFrom({ yes: v(true), no: v(false), unknown: UNKNOWN });
  const tris: Tri[] = ["yes", "no", "unknown"];

  it("not: inverts yes/no and keeps unknown", () => {
    expect(tris.map((t) => evaluateCondition({ op: "not", cond: leaf(t) }, lookup))).toEqual([
      "no",
      "yes",
      "unknown",
    ]);
  });

  it.each(
    tris.flatMap((a) => tris.map((b) => [a, b] as const)),
  )("and/or truth table for (%s, %s)", (a, b) => {
    const and = evaluateCondition({ op: "and", all: [leaf(a), leaf(b)] }, lookup);
    const or = evaluateCondition({ op: "or", any: [leaf(a), leaf(b)] }, lookup);
    const expectedAnd: Tri = a === "no" || b === "no" ? "no" : a === "yes" && b === "yes" ? "yes" : "unknown";
    const expectedOr: Tri = a === "yes" || b === "yes" ? "yes" : a === "no" && b === "no" ? "no" : "unknown";
    expect(and).toBe(expectedAnd);
    expect(or).toBe(expectedOr);
  });
});

describe("ConditionSchema", () => {
  it("accepts nested conditions", () => {
    const c = {
      op: "and",
      all: [{ op: "eq", field: "a", value: "x" }, { op: "not", cond: { op: "in", field: "b", values: [1, 2] } }],
    };
    expect(ConditionSchema.safeParse(c).success).toBe(true);
  });

  it("rejects unknown operators and code-like payloads", () => {
    expect(ConditionSchema.safeParse({ op: "js", code: "return true" }).success).toBe(false);
    expect(ConditionSchema.safeParse({ op: "gt", field: "a", value: 1 }).success).toBe(false);
  });

  it("rejects extra keys (strict objects)", () => {
    expect(ConditionSchema.safeParse({ op: "eq", field: "a", value: 1, eval: "x" }).success).toBe(false);
  });

  it("rejects empty and/or/in", () => {
    expect(ConditionSchema.safeParse({ op: "and", all: [] }).success).toBe(false);
    expect(ConditionSchema.safeParse({ op: "in", field: "a", values: [] }).success).toBe(false);
  });
});

describe("referencedFields", () => {
  it("lists referenced field ids without duplicates", () => {
    const c: Condition = {
      op: "or",
      any: [
        { op: "eq", field: "a", value: 1 },
        { op: "and", all: [{ op: "eq", field: "b", value: 2 }, { op: "not", cond: { op: "eq", field: "a", value: 3 } }] },
      ],
    };
    expect(referencedFields(c)).toEqual(["a", "b"]);
  });
});
