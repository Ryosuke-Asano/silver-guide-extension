import { describe, expect, it } from "vitest";
import { GoldenStandardSchema } from "./format.ts";
import { compareGoldenStandards } from "./kappa.ts";

function gs(fields: Array<{ label: string; required?: boolean }>) {
  return GoldenStandardSchema.parse({
    version: 1,
    sourceUrl: "https://www.example.lg.jp/x",
    reviewers: ["A", "B"],
    createdOn: "2026-12-16",
    fields: fields.map((f) => ({ label: f.label, required: f.required ?? true })),
  });
}

describe("compareGoldenStandards", () => {
  it("reports perfect agreement for identical field sets", () => {
    const report = compareGoldenStandards(
      gs([{ label: "氏名" }, { label: "住所" }]),
      gs([{ label: "氏名" }, { label: "住所" }]),
    );
    expect(report.kappa).toBeCloseTo(1);
    expect(report.agreement).toBe(1);
    expect(report.shared).toBe(2);
    expect(report.onlyInA).toEqual([]);
    expect(report.onlyInB).toEqual([]);
  });

  it("reports the labels each reviewer wrote alone", () => {
    const report = compareGoldenStandards(
      gs([{ label: "氏名" }, { label: "住所" }]),
      gs([{ label: "氏名" }, { label: "電話番号" }]),
    );
    expect(report.total).toBe(3);
    expect(report.shared).toBe(1);
    expect(report.onlyInA).toEqual(["住所"]);
    expect(report.onlyInB).toEqual(["電話番号"]);
    expect(report.kappa).toBeLessThan(1);
  });

  it("handles empty guides as perfect agreement", () => {
    const report = compareGoldenStandards(gs([]), gs([]));
    expect(report.kappa).toBe(1);
    expect(report.total).toBe(0);
  });
});
