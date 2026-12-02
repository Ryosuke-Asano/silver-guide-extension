import { readFileSync } from "node:fs";
import { normalizeSourceUrl } from "@silver-guide/compiler";

export interface Allowlist {
  /** 正規化済みURLが許可されているか。 */
  has(normalizedUrl: string): boolean;
  readonly urls: readonly string[];
}

export function createAllowlist(urls: readonly string[]): Allowlist {
  const normalized = urls.map((raw) => {
    const r = normalizeSourceUrl(raw);
    if (!r.ok) throw new Error(`invalid allowlist entry "${raw}": ${r.reason}`);
    return r.url;
  });
  const set = new Set(normalized);
  return { has: (url) => set.has(url), urls: normalized };
}

/** `{ "sources": [{ "url": "...", "note": "..." }] }` 形式の設定ファイルを読む。 */
export function loadAllowlist(path: string): Allowlist {
  const parsed = JSON.parse(readFileSync(path, "utf8")) as { sources?: Array<{ url?: unknown }> };
  if (!Array.isArray(parsed.sources)) throw new Error(`allowlist ${path} must have a "sources" array`);
  return createAllowlist(
    parsed.sources.map((s, i) => {
      if (typeof s.url !== "string") throw new Error(`allowlist ${path}: sources[${i}].url must be a string`);
      return s.url;
    }),
  );
}
