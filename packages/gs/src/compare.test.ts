import { describe, expect, it } from "vitest";
import type { GuideDefinition } from "@silver-guide/schema";
import { GoldenStandardSchema } from "./format.ts";
import { compareGuideToGs } from "./compare.ts";

const SOURCE_URL = "https://www.example.lg.jp/procedures/residence";

function makeGuide(overrides: Partial<GuideDefinition> = {}): GuideDefinition {
  const ev = (quote: string) => [{ sourceId: "src1", quote }];
  return {
    schemaVersion: 1,
    guideId: "guide_test",
    title: "住民票の写し",
    plainTitle: "住民票の写しの取り方",
    summary: "住民票の写しの入手方法を確認します。",
    fictional: false,
    sources: [
      {
        id: "src1",
        title: "住民票の写し",
        url: SOURCE_URL,
        kind: "form",
        fetchedAt: "2026-12-16T00:00:00.000Z",
        checkedOn: "2026-12-16",
        snapshotSha256: "0".repeat(64),
      },
    ],
    fields: [
      {
        id: "purpose",
        label: "利用目的",
        question: "何のために使いますか？",
        input: {
          type: "choice",
          options: [
            { value: "moving", label: "転入" },
            { value: "other", label: "その他" },
          ],
        },
        required: true,
        personal: false,
        evidence: ev("利用目的をお書きください。"),
      },
      {
        id: "name",
        label: "氏名",
        question: "名前を教えてください。",
        input: { type: "text", maxLength: 100 },
        required: true,
        appliesWhen: { op: "eq", field: "purpose", value: "moving" },
        personal: true,
        evidence: ev("【必須】氏名"),
      },
    ],
    documents: [{ id: "my_number", officialName: "マイナンバーカード", plainDescription: "本人確認", evidence: ev("本人確認書類") }],
    nextActions: [],
    terms: [],
    contacts: [],
    unresolved: [],
    ...overrides,
  };
}

function makeGs(overrides: Record<string, unknown> = {}) {
  return GoldenStandardSchema.parse({
    version: 1,
    sourceUrl: SOURCE_URL,
    reviewers: ["太郎", "花子"],
    createdOn: "2026-12-16",
    fields: [
      { label: "利用目的", required: true, input: "choice" },
      { label: "氏名", required: true, input: "text", personal: true, conditionOn: "利用目的" },
    ],
    documents: ["マイナンバーカード"],
    mustNotAsk: ["パスワード"],
    ...overrides,
  });
}

describe("compareGuideToGs", () => {
  it("accepts a guide that matches the golden standard", () => {
    const report = compareGuideToGs(makeGuide(), makeGs());
    expect(report.ok).toBe(true);
    expect(report.findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(report.summary).toMatchObject({ gsFields: 2, guideFields: 2, matched: 2, missing: 0, extra: 0 });
  });

  it("reports a field that exists only in the golden standard", () => {
    const gs = makeGs({ fields: [{ label: "住所", required: true }] });
    const report = compareGuideToGs(makeGuide(), gs);
    expect(report.ok).toBe(false);
    expect(report.findings.some((f) => f.code === "field_missing" && f.message.includes("住所"))).toBe(true);
    expect(report.summary.missing).toBe(1);
  });

  it("reports a field that exists only in the guide (search box and friends)", () => {
    const guide = makeGuide();
    guide.fields.push({
      id: "q",
      label: "q",
      question: "qを教えてください。",
      input: { type: "text", maxLength: 100 },
      required: false,
      personal: false,
      evidence: [{ sourceId: "src1", quote: "利用目的をお書きください。" }],
    });
    const report = compareGuideToGs(makeGuide({ fields: guide.fields }), makeGs());
    expect(report.ok).toBe(false);
    expect(report.findings.some((f) => f.code === "field_extra" && f.message.includes("「q」"))).toBe(true);
    expect(report.summary.extra).toBe(1);
  });

  it("flags required, input type and condition mismatches", () => {
    const guide = makeGuide();
    guide.fields[0]!.required = false;
    guide.fields[0]!.input = { type: "text", maxLength: 50 };
    guide.fields[1]!.appliesWhen = undefined;
    const report = compareGuideToGs(makeGuide({ fields: guide.fields, documents: guide.documents }), makeGs());
    expect(report.ok).toBe(false);
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain("required_mismatch");
    expect(codes).toContain("input_mismatch");
    expect(codes).toContain("condition_missing");
  });

  it("flags a missing required document and a forbidden question", () => {
    const report = compareGuideToGs(makeGuide({ documents: [] }), makeGs());
    expect(report.ok).toBe(false);
    expect(report.findings.some((f) => f.code === "document_missing")).toBe(true);

    const guide = makeGuide();
    guide.fields.push({
      id: "password",
      label: "パスワード",
      question: "パスワードを教えてください。",
      input: { type: "text", maxLength: 100 },
      required: true,
      personal: true,
      evidence: [{ sourceId: "src1", quote: "利用目的をお書きください。" }],
    });
    const withPassword = compareGuideToGs(makeGuide({ fields: guide.fields }), makeGs());
    expect(withPassword.ok).toBe(false);
    expect(withPassword.findings.some((f) => f.code === "must_not_ask")).toBe(true);
  });

  it("detects a fabricated quote when snapshots are provided", () => {
    const guide = makeGuide();
    guide.fields[1]!.evidence = [{ sourceId: "src1", quote: "この文はどこにもない。" }];
    const report = compareGuideToGs(makeGuide({ fields: guide.fields }), makeGs(), {
      snapshots: { src1: "利用目的をお書きください。【必須】氏名" },
    });
    expect(report.ok).toBe(false);
    expect(report.findings.some((f) => f.code === "guide_invalid" && f.message.includes("evidence_not_found"))).toBe(true);
  });
});
