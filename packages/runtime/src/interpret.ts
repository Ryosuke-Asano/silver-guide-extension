import type { AnswerValue, Field } from "@silver-guide/schema";
import { normalizeInput } from "./format.ts";

/**
 * 自由文の解釈結果。LLM や規則ベースの解釈器はこの形で候補を返すだけで、
 * 確定は Runtime が型検査と本人の復唱確認を経て行う。
 */
export type InterpretationResult =
  | { kind: "candidate"; value: AnswerValue }
  | { kind: "ambiguous"; candidates: AnswerValue[] }
  | { kind: "unknown" };

/** 外部の解釈器（LLM 等）の差し替え口。失敗時は unknown を返す。 */
export type Interpreter = (field: Field, text: string) => Promise<InterpretationResult>;

/**
 * 候補値を項目の型で検査し、正規化した値を返す。不正なら null。
 * LLM の出力もボタンの値も、確定前に必ずここを通す。
 */
export function validateCandidate(field: Field, value: AnswerValue): AnswerValue | null {
  const input = field.input;
  switch (input.type) {
    case "choice":
      return typeof value === "string" && input.options.some((o) => o.value === value) ? value : null;
    case "boolean":
      return typeof value === "boolean" ? value : null;
    case "date":
      return typeof value === "string" && isRealDate(value) ? value : null;
    case "number":
      return typeof value === "number" && Number.isInteger(value) && value >= input.min && value <= input.max
        ? value
        : null;
    case "text": {
      if (typeof value !== "string") return null;
      const t = normalizeInput(value);
      return t.length > 0 && [...t].length <= input.maxLength ? t : null;
    }
  }
}

function isRealDate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

const KANJI_DIGITS: Readonly<Record<string, number>> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

const iso = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/**
 * LLM を使わない決定論的な解釈器。明確な形式だけを読み取り、推測で補わない。
 * - 日付：2026年12月20日／2026/12/20／2026-12-20／令和8年12月20日（年がなければ unknown）
 * - 数：算用数字または一〜十。複数の数があれば ambiguous
 * - 文字：前後の空白を除いた本文
 */
export function interpretBasic(field: Field, raw: string): InterpretationResult {
  const text = normalizeInput(raw);
  switch (field.input.type) {
    case "date": {
      const western = /(\d{4})\s*[年/\-.]\s*(\d{1,2})\s*[月/\-.]\s*(\d{1,2})\s*日?/.exec(text);
      if (western) return dateCandidate(Number(western[1]), Number(western[2]), Number(western[3]));
      const reiwa = /令和\s*(\d{1,2}|元)\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/.exec(text);
      if (reiwa) {
        const n = reiwa[1] === "元" ? 1 : Number(reiwa[1]);
        return dateCandidate(2018 + n, Number(reiwa[2]), Number(reiwa[3]));
      }
      return { kind: "unknown" };
    }
    case "number": {
      const digits = [...text.matchAll(/\d+/g)].map((m) => Number(m[0]));
      const kanji = digits.length === 0 ? [...text].flatMap((c) => (KANJI_DIGITS[c] ? [KANJI_DIGITS[c]] : [])) : [];
      const found = [...new Set([...digits, ...kanji])];
      if (found.length === 1) return { kind: "candidate", value: found[0]! };
      if (found.length > 1) return { kind: "ambiguous", candidates: found };
      return { kind: "unknown" };
    }
    case "text":
      return text.length > 0 ? { kind: "candidate", value: text } : { kind: "unknown" };
    default:
      return { kind: "unknown" };
  }
}

function dateCandidate(y: number, m: number, d: number): InterpretationResult {
  const value = iso(y, m, d);
  return isRealDate(value) ? { kind: "candidate", value } : { kind: "unknown" };
}
