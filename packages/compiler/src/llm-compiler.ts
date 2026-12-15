import { createHash } from "node:crypto";
import {
  LlmGuideDraftSchema,
  validateGuide,
  type GuideDefinition,
  type LlmGuideDraft,
  type Source,
} from "@silver-guide/schema";
import type { Compiler } from "./compiler.ts";
import { extractPage } from "./extract.ts";
import { safeFetch, type FetchPolicy } from "./fetch.ts";
import { buildSystemPrompt, buildUserPayload } from "./llm-prompt.ts";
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

const isFictionalHost = (url: string) => {
  try {
    return new URL(url).hostname.endsWith(".invalid");
  } catch {
    return false;
  }
};

/**
 * JSON 直後に数値制約をクランプする（LLM 出力は信用しない）。
 * HTML の maxlength（255 等）や選択肢の多さは Zod の
 * maxLength≤200・options≤8 で落ちるため、検査前に決定論的に整える。
 * 型検査後にクランプしても遅い（safeParse が先に拒否する）。
 */
function clampRawDraft(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const draft = value as { fields?: unknown };
  if (!Array.isArray(draft.fields)) return value;
  draft.fields = draft.fields.map((entry) => {
    if (typeof entry !== "object" || entry === null) return entry;
    const field = entry as { input?: unknown };
    const input = field.input;
    if (typeof input !== "object" || input === null) return entry;
    const inp = input as { type?: unknown; maxLength?: unknown; options?: unknown };
    if (inp.type === "text" && typeof inp.maxLength === "number" && Number.isFinite(inp.maxLength)) {
      field.input = { ...inp, maxLength: Math.min(Math.max(Math.trunc(inp.maxLength), 1), 200) };
    }
    if (inp.type === "choice" && Array.isArray(inp.options)) {
      const seen = new Set<string>();
      const options = inp.options
        .filter((option) => {
          if (typeof option !== "object" || option === null) return false;
          const value_ = (option as { value?: unknown }).value;
          if (typeof value_ !== "string" || seen.has(value_)) return false;
          seen.add(value_);
          return true;
        })
        .slice(0, 8);
      field.input = { ...inp, options };
    }
    return entry;
  });
  return value;
}

/** 応答から下書きを取り出す。コードフェンスや前後の説明文は破棄する。 */
function parseDraft(text: string): LlmGuideDraft | null {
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

    let response: string;
    try {
      response = await options.provider.complete({
        system: buildSystemPrompt(),
        user: buildUserPayload({ url: target, sourceId, sourceTitle: source.title, extraction }),
      });
    } catch {
      return { kind: "failed", reason: "llm_unavailable", retryable: true };
    }

    const draft = parseDraft(response);
    if (!draft) return { kind: "failed", reason: "llm_invalid_output", retryable: true };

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
    if (!checked.publishable || !checked.guide) return { kind: "failed", reason: "guide_invalid", retryable: true };

    return {
      kind: "compiled",
      guide: checked.guide,
      snapshots: { [sourceId]: snapshot },
      origin: "compiler",
    };
  };
}
