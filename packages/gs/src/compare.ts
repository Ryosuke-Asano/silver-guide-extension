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
  | "deadline_missing"
  | "fee_missing"
  | "must_not_ask"
  | "evidence_unverified";

export interface GsFinding {
  severity: "error" | "warning";
  code: GsFindingCode;
  message: string;
}

/** カテゴリ別の網羅状況（詳細版 §12.2 のマトリクス報告用）。 */
export interface GsCategoryCoverage {
  gs: number;
  matched: number;
  /** matched / gs（gs が0なら1） */
  coverage: number;
}

export interface GsReport {
  /** error が1件もなければ true。 */
  ok: boolean;
  findings: GsFinding[];
  summary: {
    fields: GsCategoryCoverage;
    /** conditionOn を指定した項目だけの条件分岐の照合（詳細版:100%が受け入れ基準） */
    conditions: GsCategoryCoverage;
    documents: GsCategoryCoverage;
    deadlines: GsCategoryCoverage;
    fees: GsCategoryCoverage;
    /** 元ページに存在しない引用の数（詳細版: 捏造0件が公開ブロック） */
    fabrication: number;
    guideFields: number;
    extra: number;
  };
  /**
   * 詳細版 §12.2 / F-02 の受け入れ基準:
   * 項目90%以上・条件分岐100%・捏造0件（および error 0件）。
   */
  gate: {
    fieldsCoverageOk: boolean;
    conditionsOk: boolean;
    fabricationOk: boolean;
    passed: boolean;
  };
}

export interface CompareOptions {
  /** sourceId → snapshot 本文。与えると引用の実在（捏造）も検査する。 */
  snapshots?: Readonly<Record<string, string>>;
}

const coverage = (matched: number, gs: number): GsCategoryCoverage => ({
  gs,
  matched,
  coverage: gs === 0 ? 1 : matched / gs,
});

function contains(haystack: string, needle: string): boolean {
  return haystack.includes(needle) || needle.includes(haystack);
}

/**
 * ガイド（LLM 生成の候補）と正解データ（人が2名で作る GS）を突き合わせる。
 * 捏造・抜け・分岐の誤りを数え、詳細版の受け入れ基準（90%・100%・捏造0）でゲートする。
 * 公開の可否そのものは決めない（その判断は呼び出し側）。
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
  const fabrication = validation.findings.filter(
    (finding) => finding.severity === "error" && finding.code === "evidence_not_found",
  ).length;

  // --- 出典URL ---
  const guideUrl = guide.sources[0]?.url;
  if (guideUrl !== gs.sourceUrl) {
    push("warning", "source_mismatch", `出典URLがGSと違う: guide=${guideUrl ?? "なし"} gs=${gs.sourceUrl}`);
  }

  // --- 項目（ラベル基準） ---
  const guideByLabel = new Map(guide.fields.map((field) => [field.label.trim(), field]));
  const gsLabels = new Set(gs.fields.map((field) => field.label.trim()));
  const idByLabel = new Map(guide.fields.map((field) => [field.label.trim(), field.id]));
  let fieldsMatched = 0;
  let conditionsTotal = 0;
  let conditionsMatched = 0;

  for (const expected of gs.fields) {
    const label = expected.label.trim();
    const actual = guideByLabel.get(label);
    if (!actual) {
      // 詳細版のゲートは網羅率で判定する（比率が90%未満なら gate が落ちる）。個別欠落は可視化のため warning。
      push("warning", "field_missing", `正解にある項目「${expected.label}」がガイドに無い`);
      continue;
    }
    fieldsMatched += 1;
    if (actual.required !== expected.required) {
      // GS必須をガイドが緩い（危険: 欠けたまま進む）→ error。
      // ガイドの方が厳しい（安全側）→ warning（詳細版のゲートは網羅率・条件・捏造）。
      const tooLoose = expected.required && !actual.required;
      push(
        tooLoose ? "error" : "warning",
        "required_mismatch",
        `「${label}」の必須が違う: guide=${actual.required} gs=${expected.required}`,
      );
    }
    if (expected.input !== undefined && actual.input.type !== expected.input) {
      push("error", "input_mismatch", `「${label}」の入力型が違う: guide=${actual.input.type} gs=${expected.input}`);
    }
    if (expected.personal !== undefined && actual.personal !== expected.personal) {
      push("warning", "personal_mismatch", `「${label}」の personal が違う: guide=${actual.personal} gs=${expected.personal}`);
    }
    if (expected.conditionOn !== undefined) {
      conditionsTotal += 1;
      const referenceId = idByLabel.get(expected.conditionOn.trim());
      const references = actual.appliesWhen ? referencedFields(actual.appliesWhen) : [];
      if (referenceId === undefined) {
        push("warning", "condition_missing", `GSのconditionOn「${expected.conditionOn}」に対応するガイド項目が無く、条件の照合を飛ばした`);
      } else if (!references.includes(referenceId)) {
        push("error", "condition_missing", `「${label}」の条件が「${expected.conditionOn}」を参照していない`);
      } else {
        conditionsMatched += 1;
      }
    }
  }

  let extra = 0;
  for (const field of guide.fields) {
    if (gsLabels.has(field.label.trim())) continue;
    extra += 1;
    // 詳細版のゲートは「網羅率・条件分岐・捏造」。ページに実在する余分な項目は
    // 捏造ではないのでブロックせず、見える化のため warning にする（捏造は evidence 照合で検出）。
    push("warning", "field_extra", `正解に無い項目がガイドにある: 「${field.label}」（GSに無い・混入の疑いは要確認）`);
  }

  // --- 必要書類 ---
  let documentsMatched = 0;
  for (const document of gs.documents) {
    const hit = guide.documents.some((entry) => contains(entry.officialName, document));
    if (hit) documentsMatched += 1;
    else push("warning", "document_missing", `正解の必要書類「${document}」がガイドに無い`);
  }

  // --- 期限・手数料（nextActions・documents・summary・項目の文言との部分一致） ---
  const guideProse = [
    ...guide.nextActions.map((action) => action.text),
    ...guide.documents.map((document) => document.plainDescription),
    guide.summary,
    guide.title,
    // 項目側に書かれた期間・手数料（例:「申請にかかる時間」の質問文の「3日」）も照合する
    ...guide.fields.flatMap((field) => [field.label, field.question, field.help ?? ""]),
  ].filter((text) => text.trim().length > 0);
  let deadlinesMatched = 0;
  for (const deadline of gs.deadlines) {
    if (guideProse.some((text) => contains(text, deadline))) deadlinesMatched += 1;
    else push("warning", "deadline_missing", `正解の期限「${deadline}」がガイドのどこにも無い`);
  }
  let feesMatched = 0;
  for (const fee of gs.fees) {
    if (guideProse.some((text) => contains(text, fee))) feesMatched += 1;
    else push("warning", "fee_missing", `正解の手数料「${fee}」がガイドのどこにも無い`);
  }

  // --- 尋ねてはいけない項目（項目名=ラベルのみで照合。本文中の言及は案内なので誤検出しない） ---
  for (const needle of gs.mustNotAsk) {
    for (const field of guide.fields) {
      if (field.label.includes(needle)) {
        push("error", "must_not_ask", `「${needle}」を尋ねる項目が有る: 「${field.label}」`);
      }
    }
  }

  const fields = coverage(fieldsMatched, gs.fields.length);
  const conditions = coverage(conditionsMatched, conditionsTotal);
  const documents = coverage(documentsMatched, gs.documents.length);
  const deadlines = coverage(deadlinesMatched, gs.deadlines.length);
  const fees = coverage(feesMatched, gs.fees.length);
  const gate = {
    fieldsCoverageOk: fields.coverage >= 0.9,
    conditionsOk: conditions.coverage >= 1,
    fabricationOk: fabrication === 0,
    passed: false,
  };
  gate.passed =
    gate.fieldsCoverageOk &&
    gate.conditionsOk &&
    gate.fabricationOk &&
    !findings.some((finding) => finding.severity === "error");

  return {
    ok: !findings.some((finding) => finding.severity === "error"),
    findings,
    summary: { fields, conditions, documents, deadlines, fees, fabrication, guideFields: guide.fields.length, extra },
    gate,
  };
}
