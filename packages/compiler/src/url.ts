/** 取り込み対象URLの正規化。許可リストとの照合はこの結果で行う。 */
export type NormalizeResult =
  | { ok: true; url: string }
  | { ok: false; reason: "invalid_url" | "not_https" | "credentials" | "port" | "too_long" };

export const MAX_URL_LENGTH = 2048;

/**
 * https のURLだけを受け付け、比較できる形にする。
 * - URL内の認証情報、既定以外のポート、長すぎるURLは拒否
 * - ホスト名は小文字、フラグメント（#以降）は除く。パスとクエリは保つ
 * DNS解決先・転送先の検査は、実際に取得する段階（取得ポリシー）で別に行う。
 */
export function normalizeSourceUrl(raw: string): NormalizeResult {
  const text = raw.trim();
  if (text.length === 0 || text.length > MAX_URL_LENGTH) {
    return { ok: false, reason: text.length === 0 ? "invalid_url" : "too_long" };
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "not_https" };
  if (url.username || url.password) return { ok: false, reason: "credentials" };
  if (url.port !== "") return { ok: false, reason: "port" };
  url.hash = "";
  url.hostname = url.hostname.toLowerCase();
  return { ok: true, url: url.toString() };
}
