/**
 * 許可リストの実在ページを1回取得し、抽出結果を表示する（承認担当・正解データ作成者向け）。
 *
 *   pnpm source inspect <URL> [--allowlist <ファイル>] [--save <フォルダー>]
 *
 * - 既定の許可リストは本番用（apps/server/config/allowed-sources.json）。
 * - --save を付けると、取得した HTML・画面の本文（スナップショット）・抽出結果（JSON）を保存する。
 *   保存先はリポジトリの外か、Git に入らない場所にする。
 * - ページへの負担を避けるため、繰り返し実行しない。
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { extractPage, safeFetch, type FetchResult, type PageExtraction } from "@silver-guide/compiler";
import { loadAllowlist } from "../sources/allowlist.ts";

export interface SourceCliDeps {
  fetch: (url: string, allow: (u: string) => boolean) => Promise<FetchResult>;
  defaultAllowlist: string;
  out: (line: string) => void;
  err: (line: string) => void;
}

const REASONS: Record<string, string> = {
  invalid_url: "URL の形が正しくありません（https のみ）。",
  not_allowed: "許可リストにない URL です。",
  redirect_not_allowed: "許可リストにない URL へ転送されました。",
  too_many_redirects: "転送が多すぎます。",
  blocked_address: "内部・予約済みのアドレスへの接続を拒否しました。",
  dns_failed: "ドメイン名を解決できませんでした。",
  timeout: "時間内に取得できませんでした。",
  too_large: "ページが大きすぎます。",
  http_error: "ページがエラーを返しました。",
  not_html: "HTML ではありません（PDF 等は対象外）。",
  network_error: "通信に失敗しました。",
};

export function summarize(page: PageExtraction): string[] {
  const lines = [`タイトル: ${page.title}`, `本文: ${page.text.split("\n").length} 行`];
  const forms = page.forms.filter((f) => f.fields.length > 0);
  if (forms.length === 0) lines.push("フォーム: なし（説明文型のページ）");
  for (const form of forms) {
    lines.push("", `フォーム: ${form.name ?? "(名前なし)"} → ${form.action ?? ""}（${form.fields.length} 項目）`);
    for (const f of form.fields) {
      const req = f.required === "yes" ? "必須" : f.required === "conditional" ? `条件付き必須（${f.requiredNote}）` : "任意";
      const flags = [
        f.sensitive ? "尋ねない（パスワード等）" : "",
        f.initiallyHidden ? "選択に応じて表示" : "",
        f.parts.length > 0 ? `${f.parts.length + 1}つの欄` : "",
      ].filter(Boolean);
      lines.push(`  - ${f.label}［${f.control}・${req}${flags.length ? "・" + flags.join("・") : ""}］`);
      if (f.options.length > 0 && f.options.length <= 8) lines.push(`      選択肢: ${f.options.map((o) => o.label).join(" / ")}`);
      if (f.options.length > 8) lines.push(`      選択肢: ${f.options.length} 件`);
      for (const n of f.notes) lines.push(`      ${n}`);
    }
  }
  return lines;
}

export async function runSourceCli(argv: string[], deps: SourceCliDeps): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { allowlist: { type: "string" }, save: { type: "string" } },
  });
  const [command, url] = positionals;
  if (command !== "inspect" || !url) {
    deps.err("使い方: pnpm source inspect <URL> [--allowlist <ファイル>] [--save <フォルダー>]");
    return 2;
  }
  const allowlist = loadAllowlist(values.allowlist ?? deps.defaultAllowlist);
  const result = await deps.fetch(url, (u) => allowlist.has(u));
  if (!result.ok) {
    deps.err(`取得できませんでした: ${REASONS[result.reason] ?? result.reason}${result.status ? `（HTTP ${result.status}）` : ""}`);
    return 1;
  }
  const page = extractPage(result.html, result.finalUrl);
  const snapshot = page.text;
  const sha256 = createHash("sha256").update(snapshot, "utf8").digest("hex");
  deps.out(`取得: ${result.finalUrl}（HTTP ${result.status}・${result.bytes} バイト・${result.charset}・リクエスト ${result.requests} 回）`);
  deps.out(`取得日時: ${result.fetchedAt}`);
  deps.out(`スナップショット SHA-256: ${sha256}`);
  for (const line of summarize(page)) deps.out(line);

  if (values.save) {
    mkdirSync(values.save, { recursive: true });
    writeFileSync(join(values.save, "page.html"), result.html);
    writeFileSync(join(values.save, "snapshot.txt"), snapshot);
    writeFileSync(
      join(values.save, "extraction.json"),
      JSON.stringify({ url: result.finalUrl, fetchedAt: result.fetchedAt, snapshotSha256: sha256, ...page }, null, 2),
    );
    deps.out(`保存しました: ${values.save}（page.html・snapshot.txt・extraction.json）`);
  }
  return 0;
}

const isMain = process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop()!);
if (isMain) {
  process.exitCode = await runSourceCli(process.argv.slice(2), {
    fetch: (url, allow) => safeFetch(url, { allow }),
    defaultAllowlist: fileURLToPath(new URL("../../config/allowed-sources.json", import.meta.url)),
    out: (l) => console.log(l),
    err: (l) => console.error(l),
  });
}
