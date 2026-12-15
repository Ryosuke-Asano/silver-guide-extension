import { referencedFields, validateGuide, type GuideDefinition } from "@silver-guide/schema";
import type { GoldenStandard } from "./format.ts";

export type GsFindingCode =
  | "guide_invalid"
  | "source_mismatch"
  | "field_missing"
  | "field_extra"
  | "required_mismatch"
  | "input_mismatch"
  | "personal_mismatch"
  | "condition_missing"
  | "document_missing"
  | "must_not_ask"
  | "evidence_unverified";

export interface GsFinding {
  severity: "error" | "warning";
  code: GsFindingCode;
  message: string;
}

export interface GsReport {
  /** error が1件もなければ true。D-11 の公開条件の目安になる。 */
  ok: boolean;
  findings: GsFinding[];
  summary: {
    gsFields: number;
    guideFields: number;
    matched: number;
    missing: number;
    extra: number;
  };
}

export interface CompareOptions {
  /** sourceId → snapshot 本文。与えると引用の実在（捏造）も検査する。 */
  snapshots?: Readonly<Record<string, string>>;
}

/**
 * ガイド（LLM 生成の候補）と正解データ（人が2名で作る GS）を突き合わせる。
 * 捏造・抜け・分岐の誤りを数える（handoff §11④）。公開の可否は決めない。
 */
export function compareGuideToGs(
  guide: GuideDefinition,
  gs: GoldenStandard,
  options: CompareOptions = {},
): GsReport {
  const findings: GsFinding[] = [];
  const push = (severity: GsFinding["severity"], code: GsFindingCode, message: string) =>
    findings.push({ severity, code, message });

  // --- 既存の公開前検査（snapshot があれば引用の実在＝捏造検査も含む） ---
  const validation = validateGuide(guide, options.snapshots ? { snapshots: options.snapshots } : {});
  for (const finding of validation.findings) {
    if (finding.severity === "error") {
      push("error", "guide_invalid", `${finding.code}（${finding.path}）: ${finding.message}`);
    } else if (finding.code === "evidence_unverified") {
      push("warning", "evidence_unverified", `snapshot未提供のため引用は未照合: ${finding.message}`);
    }
  }

  // --- 出典URL ---
  const guideUrl = guide.sources[0]?.url;
  if (guideUrl !== gs.sourceUrl) {
    push("warning", "source_mismatch", `出典URLがGSと違う: guide=${guideUrl ?? "なし"} gs=${gs.sourceUrl}`);
  }

  // --- 質問項目（ラベル基準） ---
  const guideByLabel = new Map(guide.fields.map((field) => [field.label.trim(), field]));
  const gsLabels = new Set(gs.fields.map((field) => field.label.trim()));
  const idByLabel = new Map(guide.fields.map((field) => [field.label.trim(), field.id]));
  let matched = 0;
  let missing = 0;

  for (const expected of gs.fields) {
    const label = expected.label.trim();
    const actual = guideByLabel.get(label);
    if (!actual) {
      missing += 1;
      push("error", "field_missing", `正解にある項目「${expected.label}」がガイドに無い`);
      continue;
    }
    matched += 1;
    if (actual.required !== expected.required) {
      push(
        "error",
        "required_mismatch",
        `「${label}」の必須が違う: guide=${actual.required} gs=${expected.required}`,
      );
    }
    if (expected.input !== undefined && actual.input.type !== expected.input) {
      push("error", "input_mismatch", `「${label}」の入力型が違う: guide=${actual.input.type} gs=${expected.input}`);
    }
    if (expected.personal !== undefined && actual.personal !== expected.personal) {
      push(
        "warning",
        "personal_mismatch",
        `「${label}」の personal が違う: guide=${actual.personal} gs=${expected.personal}`,
      );
    }
    if (expected.conditionOn !== undefined) {
      const referenceId = idByLabel.get(expected.conditionOn.trim());
      const references = actual.appliesWhen ? referencedFields(actual.appliesWhen) : [];
      if (referenceId === undefined) {
        push("warning", "condition_missing", `GSのconditionOn「${expected.conditionOn}」に対応するガイド項目が無く、条件の照合を飛ばした`);
      } else if (!references.includes(referenceId)) {
        push(
          "error",
          "condition_missing",
          `「${label}」の条件が「${expected.conditionOn}」を参照していない`,
        );
      }
    }
  }

  let extra = 0;
  for (const field of guide.fields) {
    if (gsLabels.has(field.label.trim())) continue;
    extra += 1;
    push("error", "field_extra", `正解に無い項目がガイドにある: 「${field.label}」（検索欄等の混入疑い）`);
  }

  // --- 必要書類 ---
  for (const document of gs.documents) {
    const hit = guide.documents.some(
      (entry) => entry.officialName.includes(document) || document.includes(entry.officialName),
    );
    if (!hit) push("error", "document_missing", `正解の必要書類「${document}」がガイドに無い`);
  }

  // ---尋ねてはいけない項目 ---
  for (const needle of gs.mustNotAsk) {
    for (const field of guide.fields) {
      if (field.label.includes(needle) || field.question.includes(needle)) {
        push("error", "must_not_ask", `「${needle}」を尋ねる項目が有る: 「${field.label}」`);
      }
    }
  }

  return {
    ok: !findings.some((finding) => finding.severity === "error"),
    findings,
    summary: { gsFields: gs.fields.length, guideFields: guide.fields.length, matched, missing, extra },
  };
}
