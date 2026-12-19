import { createHash } from "node:crypto";
import {
  LlmGuideDraftSchema,
  validateGuide,
  type GuideDefinition,
  type LlmGuideDraft,
  type Source,
} from "@silver-guide/schema";
import type { CompileResult, Compiler } from "./compiler.ts";
import { extractPage } from "./extract.ts";
import { safeFetch, type FetchPolicy } from "./fetch.ts";
import { buildSystemPrompt, buildUserPayload, deriveSectionHeadings, isFormTypePage, isNoiseHeading, optionTextsOf } from "./llm-prompt.ts";
import type { LlmProvider } from "./provider.ts";
import { normalizeSourceUrl } from "./url.ts";

/** 根拠照合と LLM の入力を同じ本文にする。長すぎるページはここで打ち切る。 */
const MAX_SNAPSHOT_CHARS = 120_000;

/** 取得側の理由で「対応外」として扱うもの。それ以外の失敗は再試行可能な失敗。 */
const UNSUPPORTED_FETCH_REASONS = new Set([
  "invalid_url",
  "not_allowed",
  "redirect_not_allowed",
  "too_many_redirects",
  "blocked_address",
  "not_html",
]);
const RETRYABLE_FETCH_REASONS = new Set(["timeout", "network_error", "http_error", "dns_failed"]);

export interface LlmCompilerOptions {
  provider: LlmProvider;
  /** 許可リスト（正規化済みURL）。safeFetch が取得前に確かめる。 */
  allow: FetchPolicy["allow"];
  now?: () => Date;
  /** 試験用の通信差し替え・時刻固定など。 */
  fetchPolicy?: Omit<FetchPolicy, "allow">;
}

const deriveId = (prefix: string, url: string) =>
  `${prefix}_${createHash("sha256").update(url).digest("hex").slice(0, 16)}`;

/** 見出しが下書きの項目でカバーされているか（完全一致のみ。部分一致だと「注意事項」が
 * 「申請の注意事項」を覆って補充が走らなくなる）。 */
function isHeadingCovered(heading: string, draft: LlmGuideDraft): boolean {
  const normalized = heading.replace(/\s+/g, "");
  return draft.fields.some((field) => field.label.replace(/\s+/g, "") === normalized);
}

function countUncoveredHeadings(headings: readonly string[], draft: LlmGuideDraft): number {
  return headings.filter((heading) => !isHeadingCovered(heading, draft)).length;
}

const isFictionalHost = (url: string) => {
  try {
    return new URL(url).hostname.endsWith(".invalid");
  } catch {
    return false;
  }
};

/** 各オブジェクトで許可するキー（strictObject で落ちる余分なキーを検査前に落とす）。 */
const ALLOWED_KEYS = {
  field: ["id", "label", "question", "help", "input", "required", "appliesWhen", "terms", "personal", "evidence"],
  input: {
    choice: ["type", "options"],
    boolean: ["type"],
    date: ["type"],
    text: ["type", "maxLength"],
    number: ["type", "min", "max", "unit"],
  } as Record<string, string[]>,
  option: ["value", "label"],
  evidence: ["sourceId", "quote", "locator"],
  document: ["id", "officialName", "plainDescription", "appliesWhen", "evidence"],
  nextAction: ["id", "text", "appliesWhen", "evidence"],
  term: ["id", "word", "explanation"],
  contact: ["id", "label", "url", "phone", "evidence"],
  unresolved: ["target", "note", "required"],
} as const;

function stripUnknownKeys(value: unknown, allowed: readonly string[]): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) delete record[key];
  }
}

function stripEntry(entry: unknown, kind: keyof typeof ALLOWED_KEYS, inputKind?: string): void {
  if (typeof entry !== "object" || entry === null) return;
  if (kind === "input") {
    stripUnknownKeys(entry, ALLOWED_KEYS.input[inputKind ?? ""] ?? ["type"]);
    const record = entry as { type?: unknown; maxLength?: unknown; options?: unknown };
    if (record.type === "text" && typeof record.maxLength === "number" && Number.isFinite(record.maxLength)) {
      record.maxLength = Math.min(Math.max(Math.trunc(record.maxLength), 1), 200);
    }
    if (Array.isArray(record.options)) {
      const seen = new Set<string>();
      let index = 0;
      const kept: unknown[] = [];
      for (const option of record.options) {
        if (typeof option !== "object" || option === null) continue;
        stripUnknownKeys(option, ALLOWED_KEYS.option);
        const entry = option as { value?: unknown; label?: unknown };
        // ラベルは LINE クイックリプライの上限（20字）に合わせる
        if (typeof entry.label === "string") entry.label = (entry.label.trim() || "選択肢").slice(0, 20);
        // value は IdSchema（snake_case）に収める（日本語の値は v_連番に置き換える）
        const base = String(entry.value ?? "")
          .toLowerCase()
          .replace(/[^a-z0-9_]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 56);
        index += 1;
        const value = /^[a-z]/.test(base) ? base : `v_${index}`;
        if (seen.has(value)) continue;
        seen.add(value);
        entry.value = value;
        kept.push(option);
      }
      record.options = kept.slice(0, 8);
    }
    return;
  }
  stripUnknownKeys(entry, ALLOWED_KEYS[kind]);
  const record = entry as { input?: unknown; evidence?: unknown };
  if (kind === "field") {
    const flags = entry as Record<string, unknown>;
    // モデルが省略しがちなフラグを補う（personal は表示と照合warningのみに使う、
    // required の欠落は GS照合の required_mismatch として見える）。キャッシュされた
    // 応答で personal 欠落により全件落ちた実例あり。
    if (typeof flags.personal !== "boolean") flags.personal = false;
    if (typeof flags.required !== "boolean") flags.required = false;
    const input = record.input as { type?: unknown } | undefined;
    if (input && typeof input === "object") stripEntry(input, "input", typeof input.type === "string" ? input.type : undefined);
  }
  if (Array.isArray(record.evidence)) {
    for (const item of record.evidence) stripUnknownKeys(item, ALLOWED_KEYS.evidence);
  }
}

/**
 * JSON 直後に数値制約と未知キーを整える（LLM 出力は信用しない）。
 * - HTML の maxlength（255 等）や選択肢の多さは Zod の maxLength≤200・options≤8 で落ちる
 * - nextActions への help 追加など余分なキーは strictObject で落ちる（遵守は確率的なので除去で確定させる）
 * 型検査後に直しても遅い（safeParse が先に拒否する）ため、検査前に行う。
 */
function clampRawDraft(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const draft = value as { fields?: unknown; documents?: unknown; nextActions?: unknown; terms?: unknown; contacts?: unknown; unresolved?: unknown };
  if (Array.isArray(draft.fields)) {
    // 「1月」「12日」等の純粋な日付断片は select の選択肢を分解した産物なので落とす
    const kept = (draft.fields as unknown[]).filter((entry) => {
      if (typeof entry !== "object" || entry === null) return true;
      const label = (entry as { label?: unknown }).label;
      return !(typeof label === "string" && /^[0-9０-９]{1,2}[月日]$/.test(label.trim()));
    });
    draft.fields = kept;
    for (const entry of kept) stripEntry(entry, "field");
  }
  if (Array.isArray(draft.documents)) for (const entry of draft.documents) stripEntry(entry, "document");
  if (Array.isArray(draft.nextActions)) for (const entry of draft.nextActions) stripEntry(entry, "nextAction");
  if (Array.isArray(draft.terms)) for (const entry of draft.terms) stripEntry(entry, "term");
  if (Array.isArray(draft.contacts)) for (const entry of draft.contacts) stripEntry(entry, "contact");
  if (Array.isArray(draft.unresolved)) for (const entry of draft.unresolved) stripEntry(entry, "unresolved");
  return value;
}

/** 応答から下書きを取り出す（検査前クランプ込み）。試験・調査からも使う。 */
export function parseDraft(text: string): LlmGuideDraft | null {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let value: unknown;
  try {
    value = JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return null;
  }
  const parsed = LlmGuideDraftSchema.safeParse(clampRawDraft(value));
  return parsed.success ? parsed.data : null;
}

/**
 * 許可済み URL から候補スキーマを作る LLM 版 Compiler（段階4・D-12）。
 * 取得と抽出は既存の safeFetch / extractPage、公開前検査は validateGuide を使う。
 * LLM の出力は「信用しない入力」として型検査と根拠照合を通すだけで、公開は決めない。
 */
export function createLlmCompiler(options: LlmCompilerOptions): Compiler {
  const now = options.now ?? (() => new Date());
  return async ({ url }) => {
    const normalized = normalizeSourceUrl(url);
    if (!normalized.ok) return { kind: "unsupported", reason: normalized.reason };
    const target = normalized.url;

    const fetched = await safeFetch(target, { allow: options.allow, ...options.fetchPolicy });
    if (!fetched.ok) {
      if (UNSUPPORTED_FETCH_REASONS.has(fetched.reason)) return { kind: "unsupported", reason: fetched.reason };
      return { kind: "failed", reason: fetched.reason, retryable: RETRYABLE_FETCH_REASONS.has(fetched.reason) };
    }

    const extraction = extractPage(fetched.html, fetched.finalUrl);
    const snapshot =
      extraction.text.length > MAX_SNAPSHOT_CHARS ? extraction.text.slice(0, MAX_SNAPSHOT_CHARS) : extraction.text;
    if (snapshot.trim().length === 0) return { kind: "unsupported", reason: "no_extractable_text" };

    const sourceId = deriveId("page", target);
    const source: Source = {
      id: sourceId,
      title: extraction.title || target,
      url: target,
      kind: extraction.forms.length > 0 ? "form" : "explanation",
      fetchedAt: fetched.fetchedAt,
      checkedOn: now().toISOString().slice(0, 10),
      snapshotSha256: createHash("sha256").update(snapshot).digest("hex"),
    };

    const payloadBase = { url: target, sourceId, sourceTitle: source.title, extraction };
    const system = buildSystemPrompt();
    // 見出しの欠けを検出し、1回だけ補充を頼む（毎回の項目漏れ対策・揺らぎの抑制）。
    const headings = deriveSectionHeadings(snapshot, extraction.title, optionTextsOf(extraction));
    // フォーム型は見出し由来の補完を入れない（フォーム項目を主軸にする・詳細版F-01）
    const formType = isFormTypePage(extraction);
    let finalResult: CompileResult | null = null;

    // 検査に落ちたときは1回だけ作り直す（thinking off で品質が揺れるため）。
    for (let attempt = 1; attempt <= 2; attempt++) {
      let response: string;
      try {
        response = await options.provider.complete({ system, user: buildUserPayload(payloadBase) });
      } catch {
        return { kind: "failed", reason: "llm_unavailable", retryable: true };
      }

      let draft = parseDraft(response);
      if (!draft) {
        finalResult = { kind: "failed", reason: "llm_invalid_output", retryable: true };
        continue;
      }

      if (attempt === 1 && !formType) {
        const uncoveredBefore = countUncoveredHeadings(headings, draft);
        if (uncoveredBefore > 0) {
          try {
            const firstDraft = draft;
            const missingHeadings = headings.filter((heading) => !isHeadingCovered(heading, firstDraft));
            const repairResponse = await options.provider.complete({
              system,
              user: buildUserPayload(payloadBase, { repairHeadings: missingHeadings }),
            });
            const repaired = parseDraft(repairResponse);
            if (repaired && countUncoveredHeadings(headings, repaired) < uncoveredBefore) draft = repaired;
          } catch {
            // 補充に失敗しても最初の下書きで進める
          }
        }
      }

      // 最終保険: それでも欠けている見出しはコードで最低限の項目を補う
      // （ノイズ除外済みの見出しだけを機械的に足す。quality は validateGuide と GS照合で検査される）。
      // フォーム型では実行しない（フォーム項目以外を増やさない）。
      let injected = 0;
      for (const heading of formType ? [] : headings) {
        if (injected >= 14) break;
        if (isHeadingCovered(heading, draft)) continue;
        if (isNoiseHeading(heading, extraction.title)) continue;
        if (draft.nextActions.some((action) => action.text.includes(heading))) continue;
        if (draft.documents.some((document) => document.plainDescription.includes(heading))) continue;
        draft.fields.push({
          id: deriveId("item", heading),
          label: heading,
          question: `${heading}について、案内の内容で問題ないか確認してください。`,
          input: { type: "boolean" },
          required: false,
          personal: false,
          evidence: [{ sourceId, quote: heading }],
        });
        injected += 1;
      }

      // ページの抽出と突き合わせ、選択肢のある項目を choice に揃える
      // （モデルが radio/select を text に落とす型ずれを、ページのデータで決定論的に矯正する）。
      const optionsByLabel = new Map<string, Array<{ value: string; label: string }>>();
      for (const form of extraction.forms) {
        for (const item of form.fields) {
          if ((item.control === "radio" || item.control === "select") && item.options.length >= 2) {
            optionsByLabel.set(item.label.trim(), item.options);
          }
        }
      }
      for (const field of draft.fields) {
        const pageOptions = optionsByLabel.get(field.label.trim());
        if (!pageOptions || field.input.type !== "text") continue;
        const seen = new Set<string>();
        const options = pageOptions
          .map((option, index) => {
            const base = String(option.value || option.label)
              .toLowerCase()
              .replace(/[^a-z0-9_]+/g, "_")
              .replace(/^_+|_+$/g, "")
              .slice(0, 56);
            return {
              value: /^[a-z]/.test(base) ? base : `v_${index + 1}`,
              label: (option.label.trim() || `選択肢${index + 1}`).slice(0, 20),
            };
          })
          .filter((option) => {
            if (seen.has(option.value)) return false;
            seen.add(option.value);
            return true;
          })
          .slice(0, 8);
        if (options.length >= 2) field.input = { type: "choice", options };
      }

      const candidate: GuideDefinition = {
        schemaVersion: 1,
        guideId: deriveId("guide", target),
        title: draft.title,
        plainTitle: draft.plainTitle,
        summary: draft.summary,
        // 架空と実在の取り違え（SG-04）は URL から決める。LLM の判断にしない。
        fictional: isFictionalHost(target),
        sources: [source],
        fields: draft.fields,
        documents: draft.documents,
        nextActions: draft.nextActions,
        terms: draft.terms,
        contacts: draft.contacts,
        unresolved: draft.unresolved,
      };

      const checked = validateGuide(candidate, { snapshots: { [sourceId]: snapshot } });
      if (checked.publishable && checked.guide) {
        return {
          kind: "compiled",
          guide: checked.guide,
          snapshots: { [sourceId]: snapshot },
          origin: "compiler",
        };
      }
      const errors = checked.findings.filter((finding) => finding.severity === "error");
      console.error(`[llm-compiler] guide_invalid (attempt ${attempt}):`, errors.map((f) => `${f.code}@${f.path}`).join("; "));
      finalResult = { kind: "failed", reason: "guide_invalid", retryable: true };
    }
    return finalResult!;
  };
}
