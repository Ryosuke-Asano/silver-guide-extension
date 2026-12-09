import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { SessionStore } from "../db/session-store.ts";
import type { Store } from "../db/store.ts";
import type { IdTokenVerifier } from "./id-token.ts";

export interface LiffDeps {
  sessions: SessionStore;
  store: Store;
  now: () => number;
  /** 未設定なら完了画面は「設定待ち」。 */
  liffId: string | null;
  verify: IdTokenVerifier | null;
}

const STYLE = `
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif; font-size: 18px; line-height: 1.7; color: #1a1a1a; background: #fafaf7; }
  main { max-width: 640px; margin: 0 auto; padding: 20px 16px 48px; }
  h1 { font-size: 1.4rem; margin: 0 0 .5em; }
  .memo { white-space: pre-wrap; word-break: break-word; font: inherit; background: #fff; border: 2px solid #1f5fbf; border-radius: 12px; padding: 14px; }
  .note { color: #555; font-size: .95rem; }
  .error { color: #b3261e; font-weight: 700; }
`;

function page(body: string, script = ""): string {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>窓口メモ｜Silver Guide</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
${script}
</body>
</html>`;
}

/**
 * 完了画面（LIFF）。会話は LINE のトークで行い、この画面は本人のメモを表示するだけ（仕様 §5.2）。
 * メモは、LINE が検証した ID トークンの本人のものだけを返す。
 */
export function registerLiff(app: Hono, deps: LiffDeps): void {
  app.get("/liff/memo", (c) => {
    c.header("Cache-Control", "no-store");
    if (!deps.liffId) {
      return c.html(page(`<h1>窓口メモ</h1><p class="note">この画面は準備中です（LIFF の設定待ち）。メモは LINE のトークで確認してください。</p>`));
    }
    const liffId = JSON.stringify(deps.liffId).replace(/</g, "\\u003c");
    return c.html(
      page(
        `<h1>窓口メモ</h1>
<p id="status" class="note">読み込んでいます…</p>
<pre id="memo" class="memo" hidden></pre>
<p id="expiry" class="note" hidden></p>
<p class="note">これは申請ではありません。窓口へ持っていく準備のメモです。<br>画面のスクリーンショットで保存することもできます。</p>`,
        `<script src="https://static.line-scdn.net/liff/edge/2/sdk.js" charset="utf-8"></script>
<script>
(function () {
  var statusEl = document.getElementById("status");
  function show(text, isError) { statusEl.textContent = text; statusEl.className = isError ? "error" : "note"; }
  liff.init({ liffId: ${liffId} }).then(function () {
    if (!liff.isLoggedIn()) { liff.login(); return; }
    var idToken = liff.getIDToken();
    if (!idToken) { show("本人の確認ができませんでした。LINE のトークから開き直してください。", true); return; }
    return fetch("/api/liff/memo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken: idToken }) })
      .then(function (res) { return res.json().then(function (body) { return { status: res.status, body: body }; }); })
      .then(function (r) {
        if (r.status === 404) { show("表示できるメモがありません。保存の期限が過ぎたか、まだメモを作っていません。", true); return; }
        if (r.status !== 200) { show("本人の確認ができませんでした。LINE のトークから開き直してください。", true); return; }
        statusEl.hidden = true;
        var memo = document.getElementById("memo");
        memo.textContent = r.body.memo.text;
        memo.hidden = false;
        var expiry = document.getElementById("expiry");
        expiry.textContent = "この画面のメモは " + r.body.expiresAtText + " に消えます。トークのメモは LINE に残ります。";
        expiry.hidden = false;
      });
  }).catch(function () { show("読み込めませんでした。LINE のトークから開き直してください。", true); });
})();
</script>`,
      ),
    );
  });

  app.post("/api/liff/memo", bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.json({ error: "too_large" }, 413) }), async (c) => {
    c.header("Cache-Control", "no-store");
    if (!deps.verify) return c.json({ error: "liff_not_configured" }, 503);
    const body = (await c.req.json().catch(() => null)) as { idToken?: unknown } | null;
    if (typeof body?.idToken !== "string") return c.json({ error: "id_token_required" }, 400);
    const verified = await deps.verify(body.idToken);
    if (!verified) return c.json({ error: "unauthorized" }, 401);
    const now = deps.now();
    const row = deps.sessions.latestWithMemo(verified.userId, now);
    if (!row?.memo) return c.json({ error: "no_memo" }, 404);
    deps.store.audit("memo_screen_viewed", now, { guideId: row.guideId, guideVersion: row.guideVersion });
    return c.json({
      memo: { text: row.memo.text, version: row.memo.version, createdAt: row.memo.createdAt },
      expiresAt: row.expiresAt,
      expiresAtText: formatJst(row.expiresAt),
    });
  });
}

function formatJst(ms: number): string {
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
