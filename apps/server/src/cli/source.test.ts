import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FetchResult } from "@silver-guide/compiler";
import { afterEach, describe, expect, it } from "vitest";
import { loadAllowlist } from "../sources/allowlist.ts";
import { runSourceCli } from "./source.ts";

const PROD_ALLOWLIST = fileURLToPath(new URL("../../config/allowed-sources.json", import.meta.url));
const FORM_URL = "https://opac.lib.city.yokohama.lg.jp/winj/opac/preregister.do";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const FAKE_HTML = `<html><head><title>架空の登録フォーム</title></head><body>
<form name="F" action="/x.do"><dl>
<dt>【必須】名前</dt><dd><input type="text" name="n" maxlength="20"></dd>
<dt>【必須】パスワード</dt><dd><input type="password" name="p"><br>※８文字以上</dd>
</dl></form></body></html>`;

function run(argv: string[], result: FetchResult) {
  const out: string[] = [];
  const err: string[] = [];
  const seen: string[] = [];
  const promise = runSourceCli(argv, {
    fetch: async (url, allow) => {
      seen.push(url);
      expect(allow(FORM_URL)).toBe(true);
      return result;
    },
    defaultAllowlist: PROD_ALLOWLIST,
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { promise, out, err, seen };
}

const ok: FetchResult = {
  ok: true,
  requestedUrl: FORM_URL,
  finalUrl: FORM_URL,
  status: 200,
  contentType: "text/html;charset=UTF-8",
  charset: "utf-8",
  html: FAKE_HTML,
  bytes: FAKE_HTML.length,
  requests: 2,
  fetchedAt: "2026-12-09T05:00:00.000Z",
};

describe("production allowlist", () => {
  it("contains only https pages of the Yokohama City sites (D-10)", () => {
    const list = loadAllowlist(PROD_ALLOWLIST);
    expect(list.urls).toEqual([
      FORM_URL,
      "https://www.city.yokohama.lg.jp/kurashi/kyodo-manabi/library/guide/toroku/onlineshinsei.html",
    ]);
  });
});

describe("source inspect CLI", () => {
  it("prints the fetch result and a field summary", async () => {
    const r = run(["inspect", FORM_URL], ok);
    expect(await r.promise).toBe(0);
    const text = r.out.join("\n");
    expect(text).toContain("リクエスト 2 回");
    expect(text).toMatch(/スナップショット SHA-256: [0-9a-f]{64}/);
    expect(text).toContain("フォーム: F → /x.do（2 項目）");
    expect(text).toContain("- 名前［text・必須］");
    expect(text).toContain("- パスワード［password・必須・尋ねない（パスワード等）］");
    expect(text).toContain("※８文字以上");
  });

  it("saves the HTML, snapshot and extraction when asked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sg-source-"));
    dirs.push(dir);
    const r = run(["inspect", FORM_URL, "--save", dir], ok);
    expect(await r.promise).toBe(0);
    expect(readFileSync(join(dir, "page.html"), "utf8")).toBe(FAKE_HTML);
    expect(readFileSync(join(dir, "snapshot.txt"), "utf8")).toContain("【必須】名前");
    const json = JSON.parse(readFileSync(join(dir, "extraction.json"), "utf8")) as { forms: unknown[]; snapshotSha256: string };
    expect(json.forms).toHaveLength(1);
    expect(json.snapshotSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("explains why a page could not be fetched", async () => {
    const r = run(["inspect", "https://evil.example/"], { ok: false, reason: "not_allowed" });
    expect(await r.promise).toBe(1);
    expect(r.err).toEqual(["取得できませんでした: 許可リストにない URL です。"]);
  });

  it("prints usage for missing arguments", async () => {
    const r = run(["inspect"], ok);
    expect(await r.promise).toBe(2);
    expect(r.err[0]).toContain("使い方");
  });
});
