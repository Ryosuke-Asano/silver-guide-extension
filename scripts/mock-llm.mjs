/**
 * 手動確認用のローカル LLM（OpenAI 互換）。
 *
 *   node scripts/mock-llm.mjs            # http://127.0.0.1:8799
 *   PORT=9000 node scripts/mock-llm.mjs
 *
 * 受け取ったページデータ（user メッセージの JSON）から、snapshot に実在する行を
 * evidence.quote に使った下書きを組み立てて返す。検査（validateGuide）を通せるので、
 * キーがなくても LLM 経路（取得 → LLM → 検査 → 公開）を最後まで体験できる。
 * 実 LLM の代替ではない。品質の評価には使わない（D-12：試験はモック、live を明記）。
 */
import { createServer } from "node:http";

const port = Number(process.env.PORT || 8799);

/** snake_case（IdSchema: ^[a-z][a-z0-9_]{0,63}$）に収める。 */
const snake = (raw, fallback) => {
  const base = String(raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 56);
  const id = /^[a-z]/.test(base) ? base : `f_${base}`;
  return id || fallback;
};

const PERSONAL = /氏名|住所|生年月日|誕生日|電話|連絡先|名前|フリガナ|カナ|郵便番号|マイナンバー|メール/;

function inputFor(field) {
  switch (field.control) {
    case "date":
      return { type: "date" };
    case "number":
      return { type: "number", min: 0, max: 9999, unit: "個" };
    case "select":
    case "radio": {
      const options = field.options
        .filter((o) => o.label.trim().length > 0)
        .slice(0, 8)
        .map((o, i) => ({ value: snake(o.value, `opt_${i + 1}`), label: o.label.trim().slice(0, 20) }));
      if (options.length >= 2) return { type: "choice", options };
      return { type: "text", maxLength: 100 };
    }
    case "checkbox":
      return { type: "boolean" };
    case "text":
    case "textarea":
    case "email":
    case "tel":
      return { type: "text", maxLength: Math.min(Math.max(field.maxLength ?? 100, 1), 200) };
    default:
      return null; // password / file は尋ねない（システムプロンプト規則4）
  }
}

function quoteFor(snapshotLines, preferred) {
  const normalized = (s) => s.normalize("NFKC").replace(/\s+/g, "");
  const blob = normalized(snapshotLines.join("\n"));
  if (preferred && preferred.trim() && blob.includes(normalized(preferred))) return preferred.trim();
  const candidate = snapshotLines.find((l) => l.trim().length >= 4);
  return (candidate ?? "（本文なし）").trim();
}

function buildDraft(payload) {
  const page = payload.page ?? { title: "", text: "", forms: [] };
  const snapshotLines = String(page.text ?? "")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  const sourceId = payload.sourceId;
  const quote = (preferred) => quoteFor(snapshotLines, preferred);

  const fields = [];
  let rotate = 0;
  for (const form of page.forms ?? []) {
    for (const f of form.fields ?? []) {
      if (f.sensitive) continue; // 規則4：パスワード等は尋ねない
      const input = inputFor(f);
      if (!input) continue;
      const id = snake(f.name || f.label, `field_${fields.length + 1}`);
      if (fields.some((x) => x.id === id)) continue;
      fields.push({
        id,
        label: String(f.label || f.name || "項目").slice(0, 60),
        question: `${String(f.label || f.name || "この項目")}を教えてください。`,
        ...(f.notes?.[0] ? { help: String(f.notes[0]).slice(0, 200) } : {}),
        input,
        required: f.required === "yes",
        personal: PERSONAL.test(String(f.label ?? "")),
        evidence: [{ sourceId, quote: quote(f.rawLabel || f.label) }],
      });
      rotate += 1;
    }
  }

  if (fields.length === 0) {
    // 説明文型（フォームなし）でも最小1項目は必要（GuideSchema.fields.min(1)）
    fields.push({
      id: "guide_read",
      label: "案内の確認",
      question: "この案内を読んだことを確認します。よろしいですか？",
      input: { type: "boolean" },
      required: false,
      personal: false,
      evidence: [{ sourceId, quote: quote(snapshotLines[rotate] ?? null) }],
    });
  }

  const title = String(page.title || payload.sourceTitle || "手続き").slice(0, 80);
  return {
    title,
    plainTitle: title.replace(/[　\s]+/g, " ").slice(0, 40),
    summary: "このページの案内に沿って、必要なことを一緒に確認します。（モックLLMが生成した下書き）",
    fields,
    documents: [],
    nextActions: [],
    terms: [],
    contacts: [],
    unresolved: [],
  };
}

const server = createServer((req, res) => {
  if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
    return;
  }
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const user = [...(body.messages ?? [])].reverse().find((m) => m.role === "user");
      const payload = JSON.parse(user?.content ?? "{}");
      const draft = buildDraft(payload);
      const content = JSON.stringify(draft);
      console.log(
        `[mock-llm] ${body.model ?? "?"} url=${payload.url ?? "?"} fields=${draft.fields.length} chars=${content.length}`,
      );
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "mock-completion",
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: body.model ?? "mock",
          choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        }),
      );
    } catch (error) {
      console.error("[mock-llm] error:", error);
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: String(error) }));
    }
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`mock LLM (OpenAI互換) listening on http://127.0.0.1:${port}/chat/completions`);
  console.log("実接続ではありません。手動確認専用です（D-12）。");
});
