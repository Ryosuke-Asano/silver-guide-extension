import { describe, expect, it } from "vitest";
import type { Field } from "./guide.ts";
import { canonicalJson, contentHash, sha256Hex } from "./hash.ts";
import { minimalGuide } from "./test-support.ts";
import { validateGuide, type FindingCode } from "./validate.ts";

const SNAPSHOT = { src: "申請者 原文 のページ。代理人の場合は委任状が必要です。" };

const extraField = (over: Partial<Field> & Pick<Field, "id">): Field => ({
  label: "項目",
  question: "質問ですか？",
  input: { type: "text", maxLength: 50 },
  required: true,
  personal: true,
  evidence: [{ sourceId: "src", quote: "原文" }],
  ...over,
});

const codes = (input: unknown, snapshots: Record<string, string> = SNAPSHOT): FindingCode[] =>
  validateGuide(input, { snapshots }).findings.map((f) => f.code);

describe("validateGuide", () => {
  it("passes a consistent guide", () => {
    const r = validateGuide(minimalGuide(), { snapshots: SNAPSHOT });
    expect(r.findings).toEqual([]);
    expect(r.publishable).toBe(true);
  });

  it("reports schema errors with a path", () => {
    const g = minimalGuide() as unknown as { fields: Array<{ input: { type: string } }> };
    g.fields[0]!.input.type = "slider";
    const r = validateGuide(g);
    expect(r.publishable).toBe(false);
    expect(r.findings[0]).toMatchObject({ code: "schema_invalid", path: expect.stringContaining("fields[0]") });
  });

  it("rejects duplicate ids", () => {
    const g = minimalGuide();
    g.fields.push(extraField({ id: "who" }));
    expect(codes(g)).toContain("duplicate_id");
  });

  it("rejects references to missing fields", () => {
    const g = minimalGuide();
    g.fields.push(extraField({ id: "name", appliesWhen: { op: "eq", field: "nobody", value: "x" } }));
    expect(codes(g)).toContain("ref_missing");
  });

  it("rejects forward references (questions are asked in order)", () => {
    const g = minimalGuide();
    g.fields.unshift(extraField({ id: "name", appliesWhen: { op: "eq", field: "who", value: "agent" } }));
    expect(codes(g)).toContain("forward_ref");
  });

  it("rejects self references and cycles", () => {
    const g = minimalGuide();
    g.fields[0]!.appliesWhen = { op: "eq", field: "who", value: "self" };
    expect(codes(g)).toContain("cycle");
  });

  it("detects multi-field cycles", () => {
    const g = minimalGuide();
    g.fields[0]!.appliesWhen = { op: "eq", field: "b", value: true };
    g.fields.push(
      extraField({ id: "b", input: { type: "boolean" }, appliesWhen: { op: "eq", field: "who", value: "self" } }),
    );
    const found = validateGuide(g, { snapshots: SNAPSHOT }).findings.filter((f) => f.code === "cycle");
    expect(found.some((f) => f.message.includes("who -> b -> who") || f.message.includes("b -> who -> b"))).toBe(
      true,
    );
  });

  it("rejects condition values that do not match the field type", () => {
    const g = minimalGuide();
    g.fields.push(extraField({ id: "name", appliesWhen: { op: "eq", field: "who", value: "parent" } }));
    g.documents.push({
      id: "doc",
      officialName: "委任状",
      plainDescription: "頼む紙",
      appliesWhen: { op: "eq", field: "who", value: true },
      evidence: [{ sourceId: "src", quote: "委任状が必要" }],
    });
    expect(codes(g).filter((c) => c === "type_mismatch")).toHaveLength(2);
  });

  it("rejects conditions on free-text fields", () => {
    const g = minimalGuide();
    g.fields.push(extraField({ id: "name" }));
    g.documents.push({
      id: "doc",
      officialName: "書類",
      plainDescription: "説明",
      appliesWhen: { op: "eq", field: "name", value: "x" },
      evidence: [{ sourceId: "src", quote: "原文" }],
    });
    expect(codes(g)).toContain("type_mismatch");
  });

  it("rejects quotes that are not in the snapshot", () => {
    const g = minimalGuide();
    g.fields[0]!.evidence = [{ sourceId: "src", quote: "原文にない要件" }];
    expect(codes(g)).toContain("evidence_not_found");
  });

  it("ignores whitespace differences but not rewording", () => {
    const g = minimalGuide();
    g.fields[0]!.evidence = [{ sourceId: "src", quote: "代理人の場合は\n委任状が  必要です" }];
    expect(codes(g)).not.toContain("evidence_not_found");
    g.fields[0]!.evidence = [{ sourceId: "src", quote: "代理人なら委任状が必要" }];
    expect(codes(g)).toContain("evidence_not_found");
  });

  it("warns, without blocking, when no snapshot was provided", () => {
    const r = validateGuide(minimalGuide());
    expect(r.findings.map((f) => [f.code, f.severity])).toEqual([["evidence_unverified", "warning"]]);
    expect(r.publishable).toBe(true);
  });

  it("rejects evidence pointing at an unknown source", () => {
    const g = minimalGuide();
    g.fields[0]!.evidence = [{ sourceId: "other", quote: "原文" }];
    expect(codes(g)).toContain("evidence_source_missing");
  });

  it("rejects unknown glossary terms", () => {
    const g = minimalGuide();
    g.fields[0]!.terms = ["inin"];
    expect(codes(g)).toContain("term_missing");
  });

  it("blocks publication while a required item is unresolved", () => {
    const g = minimalGuide();
    g.unresolved.push({ target: "手数料", note: "原文に記載なし", required: true });
    const r = validateGuide(g, { snapshots: SNAPSHOT });
    expect(r.publishable).toBe(false);
    expect(r.findings.map((f) => f.code)).toEqual(["required_unknown"]);
  });

  it("only warns for optional unresolved items", () => {
    const g = minimalGuide();
    g.unresolved.push({ target: "受付時間", note: "原文に記載なし", required: false });
    expect(validateGuide(g, { snapshots: SNAPSHOT }).publishable).toBe(true);
  });

  it("keeps fictional and real sources apart", () => {
    const real = minimalGuide();
    real.fictional = false;
    expect(codes(real)).toContain("fictional_mismatch");

    const fake = minimalGuide();
    fake.sources[0]!.url = "https://www.city.example.jp/page";
    expect(codes(fake)).toContain("fictional_mismatch");
  });
});

describe("contentHash", () => {
  it("does not depend on key order", async () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(await contentHash({ b: 1, a: 2 })).toBe(await contentHash({ a: 2, b: 1 }));
  });

  it("changes when the content changes", async () => {
    const g = minimalGuide();
    const before = await contentHash(g);
    g.fields[0]!.question = "どなたが窓口へ行きますか？";
    expect(await contentHash(g)).not.toBe(before);
  });

  it("matches a known SHA-256 vector", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
