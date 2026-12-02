import type { AnswerValue, Field } from "@silver-guide/schema";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** "YYYY-MM-DD" → "2026年12月2日"。形式外はそのまま返す。 */
export function formatIsoDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日`;
}

/** epoch ms → 日本時間の "2026年12月2日 14:05"。実行環境のタイムゾーンに依存しない。 */
export function formatDateTimeJst(ms: number): string {
  const d = new Date(ms + JST_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${hh}:${mm}`;
}

/** 回答値を本人に見せる表記にする。 */
export function formatValue(field: Field, value: AnswerValue): string {
  const input = field.input;
  switch (input.type) {
    case "choice":
      return input.options.find((o) => o.value === value)?.label ?? String(value);
    case "boolean":
      return value === true ? "はい" : value === false ? "いいえ" : String(value);
    case "date":
      return typeof value === "string" ? formatIsoDate(value) : String(value);
    case "number":
      return `${String(value)}${input.unit}`;
    case "text":
      return String(value);
  }
}

/** 全角・半角や前後の空白の違いを吸収する（本人の文字入力の照合用）。 */
export function normalizeInput(text: string): string {
  return text.normalize("NFKC").trim().replace(/[\s　]+/g, " ");
}

/** LINEのクイックリプライのラベル上限（20文字）に収める。 */
export function truncateLabel(label: string, max = 20): string {
  const chars = [...label];
  return chars.length <= max ? label : `${chars.slice(0, max - 1).join("")}…`;
}
