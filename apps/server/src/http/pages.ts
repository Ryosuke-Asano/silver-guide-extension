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

/**
 * 家族から届くガイドページ。手続きを識別するだけで、回答や進捗は扱わない。
 * 開いただけでは開始（L0）にしない。LINE への移動（D-02）は段階3で加える。
 */
export function guidePage(g: GuideSummary, options: { devPreview: boolean }): string {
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
<p class="pending">LINE で始める機能は準備中です。</p>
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
