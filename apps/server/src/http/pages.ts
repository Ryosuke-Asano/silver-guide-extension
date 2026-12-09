import type { GuideSummary } from "../services/guides.ts";

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const formatDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日` : iso;
};

const STYLE = `
  :root { color-scheme: light; --fg:#1a1a1a; --muted:#555; --line:#d8d8d8; --accent:#06c755; --warn:#fff4d6; --warn-line:#e0b000; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif; color: var(--fg); background: #fafaf7; font-size: 18px; line-height: 1.7; }
  main { max-width: 640px; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { font-size: 1.6rem; line-height: 1.4; margin: .2em 0 .4em; }
  h2 { font-size: 1.15rem; margin: 1.6em 0 .4em; }
  .service { color: var(--muted); font-size: .95rem; margin: 0; }
  .official { color: var(--muted); margin-top: 0; }
  .fictional { background: var(--warn); border: 2px solid var(--warn-line); border-radius: 8px; padding: 10px 14px; font-weight: 700; }
  ul { padding-left: 1.2em; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 4px 16px 12px; margin-top: 16px; }
  .button { display: inline-block; background: var(--accent); color: #fff; font-weight: 700; text-decoration: none; padding: 14px 22px; border-radius: 10px; font-size: 1.1rem; }
  .pending { color: var(--muted); }
  .start-text { font-size: 1.2rem; font-weight: 700; background: #f4f4f0; border-radius: 8px; padding: 10px 14px; }
  .copy { font: inherit; padding: 10px 16px; border-radius: 10px; border: 2px solid #1f5fbf; background: #fff; color: #1f5fbf; font-weight: 700; }
  .pc-only { display: none; }
  @media (hover: hover) and (pointer: fine) { .pc-only { display: block; } }
  a { color: #0b57d0; word-break: break-all; }
`;

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}｜Silver Guide</title>
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="Silver Guide で、窓口に持っていくものを確認できます。">
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}

/** 本人がBotへ送る開始用の文（D-09 #1）。 */
export const startText = (code: string, evalToken: string | null) =>
  evalToken ? `開始コード：${code}\n評価：${evalToken}` : `開始コード：${code}`;

/** LINE のトーク入力欄に開始用の文を入れた状態で開くURL（送信は本人が行う）。 */
export const oaMessageUrl = (basicId: string, text: string) =>
  `https://line.me/R/oaMessage/${encodeURIComponent(basicId)}/?${encodeURIComponent(text)}`;

const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

function lineStart(code: string, basicId: string, evalToken: string | null): string {
  const text = startText(code, evalToken);
  const url = oaMessageUrl(basicId, text);
  return `
<p><a class="button" id="line-start" href="${escapeHtml(url)}">LINEで始める</a></p>
<p class="pending">ボタンを押すと、Silver Guide のトークが開き、開始用の文が入ります。そのまま送信してください。</p>
<p class="pending" id="auto-note" hidden>LINE が自動で開かない場合は、上のボタンを押してください。</p>
<div class="pc-only">
<p>パソコンで開いている場合は、スマートフォンの LINE で公式アカウント（${escapeHtml(basicId)}）を友だち追加し、次の文を送ってください。</p>
<p class="start-text" id="start-text">${escapeHtml(text).replace(/\n/g, "<br>")}</p>
<p><button type="button" class="copy" id="copy-start">文をコピー</button></p>
</div>
<script>
(function () {
  var url = ${scriptJson(url)};
  var text = ${scriptJson(text)};
  var copy = document.getElementById("copy-start");
  if (copy) copy.addEventListener("click", function () {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { copy.textContent = "コピーしました"; });
  });
  // スマートフォンでは一度だけ自動で LINE を開く（D-02）。戻ってきたときは繰り返さない。
  if (!/iPhone|iPad|Android/i.test(navigator.userAgent)) return;
  var key = "sg-auto-" + ${scriptJson(code)};
  try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, "1"); } catch (e) {}
  document.getElementById("auto-note").hidden = false;
  setTimeout(function () { location.href = url; }, 800);
})();
</script>`;
}

/**
 * 家族から届くガイドページ。手続きを識別するだけで、回答や進捗は扱わない。
 * 開いただけでは開始（L0）にしない。スマートフォンでは開始用の文を入れた LINE へ移る（D-02）。
 */
export function guidePage(
  g: GuideSummary,
  options: { devPreview: boolean; lineBotBasicId?: string | null; evalToken?: string | null },
): string {
  return layout(
    g.plainTitle,
    `
${g.fictional ? `<p class="fictional">【開発用】これは架空の手続きです。実際の手続きには使えません。</p>` : ""}
<p class="service">Silver Guide（行政の公式の窓口ではありません）</p>
<h1>${escapeHtml(g.plainTitle)}</h1>
<p class="official">正式な名前：${escapeHtml(g.title)}</p>
<p>${escapeHtml(g.summary)}</p>

<div class="card">
<h2>このガイドについて</h2>
<ul>
<li>LINE で質問に1つずつ答えて、窓口に持っていくメモを作ります。</li>
<li>申請はしません。</li>
<li>答えは、ご家族には自動で届きません。</li>
<li>始めるかどうかは、あなたが決められます。</li>
</ul>
</div>

<div class="card">
<h2>もとの情報</h2>
<p><a href="${escapeHtml(g.source.url)}" rel="noopener noreferrer">${escapeHtml(g.source.title)}</a><br>
${escapeHtml(formatDate(g.source.checkedOn))}に確認</p>
</div>

<div class="card">
<h2>始めるには</h2>
${options.lineBotBasicId ? lineStart(g.code, options.lineBotBasicId, options.evalToken ?? null) : `<p class="pending">LINE で始める機能は準備中です。</p>`}
${
  options.devPreview
    ? `<p><a class="button" href="/dev/preview?code=${encodeURIComponent(g.code)}">開発用プレビューで試す</a></p>
<p class="pending">開発用の画面です。実際の LINE ではありません。</p>`
    : ""
}
</div>
`,
  );
}

export function withdrawnPage(): string {
  return layout(
    "公開を終了したガイド",
    `<p class="service">Silver Guide</p>
<h1>このガイドは公開を終了しました</h1>
<p>内容を確かめ直しているため、今は新しく始められません。</p>`,
  );
}

export function notFoundPage(): string {
  return layout(
    "ガイドが見つかりません",
    `<p class="service">Silver Guide</p>
<h1>ガイドが見つかりません</h1>
<p>リンクが正しいか、送ってくれた人に確かめてください。</p>`,
  );
}
