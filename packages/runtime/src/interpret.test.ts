import type { Field } from "@silver-guide/schema";
import { describe, expect, it } from "vitest";
import { interpretBasic, validateCandidate } from "./interpret.ts";

const field = (input: Field["input"]): Field => ({
  id: "f",
  label: "項目",
  question: "質問",
  input,
  required: true,
  personal: false,
  evidence: [{ sourceId: "src", quote: "原文" }],
});

const date = field({ type: "date" });
const count = field({ type: "number", min: 1, max: 20, unit: "人" });
const name = field({ type: "text", maxLength: 10 });

describe("interpretBasic: dates", () => {
  it.each([
    ["2026年12月20日", "2026-12-20"],
    ["２０２６年１２月２０日", "2026-12-20"],
    ["2026/12/1", "2026-12-01"],
    ["2026-1-5です", "2026-01-05"],
    ["令和8年12月20日", "2026-12-20"],
    ["令和元年5月1日", "2019-05-01"],
  ])("%s → %s", (text, expected) => {
    expect(interpretBasic(date, text)).toEqual({ kind: "candidate", value: expected });
  });

  it.each(["12月20日", "来週の月曜", "2026年2月30日", "あした"])("does not guess: %s", (text) => {
    expect(interpretBasic(date, text)).toEqual({ kind: "unknown" });
  });
});

describe("interpretBasic: numbers", () => {
  it("reads digits and simple kanji numerals", () => {
    expect(interpretBasic(count, "3人です")).toEqual({ kind: "candidate", value: 3 });
    expect(interpretBasic(count, "３")).toEqual({ kind: "candidate", value: 3 });
    expect(interpretBasic(count, "二人")).toEqual({ kind: "candidate", value: 2 });
  });

  it("reports several numbers as ambiguous", () => {
    expect(interpretBasic(count, "2人か3人")).toEqual({ kind: "ambiguous", candidates: [2, 3] });
  });

  it("returns unknown when there is no number", () => {
    expect(interpretBasic(count, "家族みんな")).toEqual({ kind: "unknown" });
  });
});

describe("validateCandidate", () => {
  it("checks dates are real calendar dates", () => {
    expect(validateCandidate(date, "2026-02-28")).toBe("2026-02-28");
    expect(validateCandidate(date, "2026-02-29")).toBeNull();
    expect(validateCandidate(date, "tomorrow")).toBeNull();
    expect(validateCandidate(date, 20261220)).toBeNull();
  });

  it("checks number range and integers", () => {
    expect(validateCandidate(count, 20)).toBe(20);
    expect(validateCandidate(count, 0)).toBeNull();
    expect(validateCandidate(count, 21)).toBeNull();
    expect(validateCandidate(count, 2.5)).toBeNull();
    expect(validateCandidate(count, "3")).toBeNull();
  });

  it("normalizes text and enforces the length limit", () => {
    expect(validateCandidate(name, "  山田　太郎 ")).toBe("山田 太郎");
    expect(validateCandidate(name, "あ".repeat(11))).toBeNull();
    expect(validateCandidate(name, "   ")).toBeNull();
  });
});
