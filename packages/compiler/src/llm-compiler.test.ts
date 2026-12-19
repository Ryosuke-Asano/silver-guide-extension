import { describe, expect, it } from "vitest";
import { createLlmCompiler, parseDraft } from "./llm-compiler.ts";
import type { Transport } from "./fetch.ts";
import { extractPage } from "./extract.ts";
import { buildSystemPrompt, deriveSectionHeadings, isFormTypePage } from "./llm-prompt.ts";
import type { LlmCompletionRequest, LlmProvider } from "./provider.ts";

const PAGE = "https://www.example.lg.jp/procedures/residence";
const FICTIONAL_PAGE = "https://sakura-city.invalid/procedures/moving-in";
const NOW = () => new Date("2026-12-16T00:00:00.000Z");

const PAGE_HTML = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>転入届</title></head><body>
<h1>転入届</h1>
<p>住み始めた日から14日以内に届け出てください。</p>
<form action="/submit" method="post">
<label>【必須】氏名</label><input type="text" name="name" required>
<label>住み始めた日</label><input type="date" name="move_date">
<label>【必須】パスワード</label><input type="password" name="password" required>
</form>
</body></html>`;

const htmlTransport =
  (html = PAGE_HTML): Transport =>
  async () => ({
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: new TextEncoder().encode(html),
  });

/** 応答本文と、渡されたプロンプトの記録。 */
function recordingProvider(response: string | Error) {
  const requests: LlmCompletionRequest[] = [];
  const provider: LlmProvider = {
    complete: async (request) => {
      requests.push(request);
      if (response instanceof Error) throw response;
      return response;
    },
  };
  return { provider, requests };
}

/** ページから取れる sourceId を使い、その場で下書きを組み立てるモック。 */
function draftProvider(make: (sourceId: string) => unknown) {
  const requests: LlmCompletionRequest[] = [];
  const provider: LlmProvider = {
    complete: async (request) => {
      requests.push(request);
      const payload = JSON.parse(request.user) as { sourceId: string };
      return JSON.stringify(make(payload.sourceId));
    },
  };
  return { provider, requests };
}

function validDraft(sourceId: string) {
  return {
    title: "転入届",
    plainTitle: "転入届の手続き",
    summary: "引っ越してきたときの届け出に必要なことを確認します。",
    fields: [
      {
        id: "move_date",
        label: "住み始めた日",
        question: "いつ住み始めましたか？",
        input: { type: "date" },
        required: true,
        personal: true,
        evidence: [{ sourceId, quote: "住み始めた日から14日以内に届け出てください。" }],
      },
      {
        id: "name",
        label: "氏名",
        question: "名前を教えてください。",
        input: { type: "text", maxLength: 100 },
        required: true,
        personal: true,
        evidence: [{ sourceId, quote: "【必須】氏名" }],
      },
    ],
    documents: [],
    nextActions: [],
    terms: [],
    contacts: [],
    unresolved: [],
  };
}

const allowOnly =
  (...urls: string[]) =>
  (url: string) =>
    urls.includes(url);

describe("createLlmCompiler", () => {
  it("compiles an allowed page into a validated candidate with snapshots", async () => {
    const { provider, requests } = draftProvider(validDraft);
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      now: NOW,
      fetchPolicy: { transport: htmlTransport(), now: NOW },
    });
    const r = await compile({ url: PAGE });
    expect(r.kind).toBe("compiled");
    if (r.kind !== "compiled") return;
    expect(r.origin).toBe("compiler");
    expect(r.guide.fictional).toBe(false);
    expect(r.guide.guideId).toMatch(/^guide_[0-9a-f]{16}$/);
    expect(r.guide.sources[0]).toMatchObject({
      url: PAGE,
      kind: "form",
      checkedOn: "2026-12-16",
      fetchedAt: "2026-12-16T00:00:00.000Z",
    });
    const sourceId = r.guide.sources[0]!.id;
    expect(Object.keys(r.snapshots)).toEqual([sourceId]);
    expect(r.snapshots[sourceId]).toContain("14日以内");
    // 見出しはすべて下書きでカバー済みなので補充パスは走らない
    expect(requests).toHaveLength(1);
  });

  it("marks a .invalid source as fictional from the URL, not from the model", async () => {
    const { provider } = draftProvider(validDraft);
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(FICTIONAL_PAGE),
      now: NOW,
      fetchPolicy: { transport: htmlTransport(), now: NOW },
    });
    const r = await compile({ url: FICTIONAL_PAGE });
    expect(r.kind).toBe("compiled");
    if (r.kind !== "compiled") return;
    expect(r.guide.fictional).toBe(true);
  });

  it("refuses a URL that is not on the allowlist without calling the model", async () => {
    const { provider, requests } = recordingProvider("{}");
    const compile = createLlmCompiler({ provider, allow: () => false, fetchPolicy: { transport: htmlTransport() } });
    expect(await compile({ url: PAGE })).toEqual({ kind: "unsupported", reason: "not_allowed" });
    expect(requests).toHaveLength(0);
  });

  it("reports a provider failure as a retryable failure", async () => {
    const { provider } = recordingProvider(new Error("network down"));
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport() },
    });
    expect(await compile({ url: PAGE })).toEqual({ kind: "failed", reason: "llm_unavailable", retryable: true });
  });

  it("rejects a response that is not JSON", async () => {
    const { provider } = recordingProvider("うまく変換できませんでした。");
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport() },
    });
    expect(await compile({ url: PAGE })).toEqual({ kind: "failed", reason: "llm_invalid_output", retryable: true });
  });

  it("rejects a draft that does not match the shape", async () => {
    const { provider } = recordingProvider(JSON.stringify({ title: "転入届" }));
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport() },
    });
    expect(await compile({ url: PAGE })).toEqual({ kind: "failed", reason: "llm_invalid_output", retryable: true });
  });

  it("accepts a fenced JSON response", async () => {
    const inner = draftProvider(validDraft);
    const fenced: LlmProvider = {
      complete: async (request) => `\`\`\`json\n${await inner.provider.complete(request)}\n\`\`\``,
    };
    const compile = createLlmCompiler({
      provider: fenced,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport() },
    });
    const r = await compile({ url: PAGE });
    expect(r.kind).toBe("compiled");
  });

  it("rejects a quote that is not in the snapshot (捏造)", async () => {
    const { provider } = draftProvider((sourceId) => {
      const draft = validDraft(sourceId);
      draft.fields[0]!.evidence[0]!.quote = "この文はページのどこにもない。";
      return draft;
    });
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport() },
    });
    expect(await compile({ url: PAGE })).toEqual({ kind: "failed", reason: "guide_invalid", retryable: true });
  });

  it("clamps HTML maxlength and option counts to the schema limits", async () => {
    const { provider } = draftProvider((sourceId) => {
      const draft = validDraft(sourceId);
      draft.fields[1]!.input = { type: "text", maxLength: 255 };
      draft.fields.unshift({
        id: "status",
        label: "在住区分",
        question: "どれに当たりますか？",
        input: {
          type: "choice",
          options: Array.from({ length: 10 }, (_, i) => ({ value: `opt_${i}`, label: `選択肢${i}` })),
        },
        required: false,
        personal: false,
        evidence: [{ sourceId, quote: "住み始めた日から14日以内に届け出てください。" }],
      } as (typeof draft.fields)[number]);
      return draft;
    });
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport() },
    });
    const r = await compile({ url: PAGE });
    expect(r.kind).toBe("compiled");
    if (r.kind !== "compiled") return;
    const choice = r.guide.fields.find((f) => f.id === "status")!;
    expect(choice.input.type).toBe("choice");
    if (choice.input.type === "choice") expect(choice.input.options).toHaveLength(8);
    const text = r.guide.fields.find((f) => f.id === "name")!;
    if (text.input.type === "text") expect(text.input.maxLength).toBe(200);
  });

  it("keeps the system prompt free of page content and passes page data as JSON", async () => {
    const { provider, requests } = draftProvider(validDraft);
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      now: NOW,
      fetchPolicy: { transport: htmlTransport(), now: NOW },
    });
    await compile({ url: PAGE });
    const [request] = requests;
    expect(request).toBeDefined();
    expect(request!.system).toBe(buildSystemPrompt());
    expect(request!.system).not.toContain("14日以内");
    expect(request!.system).toContain("sensitive:true");
    expect(request!.user).toContain("14日以内");
    const payload = JSON.parse(request!.user) as {
      note: string;
      sourceId: string;
      page: { forms: Array<{ fields: Array<{ name: string; sensitive: boolean; initiallyHidden: boolean }> }> };
    };
    expect(payload.note).toContain("データ");
    expect(payload.sourceId).toBeTypeOf("string");
    const names = payload.page.forms[0]!.fields.map((f) => f.name);
    expect(names).toContain("password");
    const password = payload.page.forms[0]!.fields.find((f) => f.name === "password")!;
    expect(password.sensitive).toBe(true);
    const date = payload.page.forms[0]!.fields.find((f) => f.name === "move_date")!;
    expect(date.initiallyHidden).toBe(false);
  });

  it("strips stray keys the model adds, like help on nextActions", async () => {
    const { provider } = draftProvider((sourceId) => {
      const draft = validDraft(sourceId) as Record<string, unknown>;
      draft.nextActions = [
        { id: "apply", text: "14日以内に届け出る", help: "余分なキー", evidence: [{ sourceId, quote: "住み始めた日から14日以内に届け出てください。", extra: "x" }] },
      ];
      return draft;
    });
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport() },
    });
    const r = await compile({ url: PAGE });
    expect(r.kind).toBe("compiled");
    if (r.kind !== "compiled") return;
    const action = r.guide.nextActions[0]!;
    expect(action.text).toBe("14日以内に届け出る");
    expect(Object.keys(action)).toEqual(["id", "text", "evidence"]);
    expect(Object.keys(action.evidence[0]!)).toEqual(["sourceId", "quote"]);
  });

  it("derives a section heading checklist from the body only", () => {
    const snapshot = [
      "ナビ",
      "Top Page",
      "閉じる",
      "ここから本文です。",
      "はじめに（対象者、必要書類）",
      "申請にかかる時間",
      "これは説明文です。",
      "https://example.com/x",
      "1. 手順",
      "はじめに（対象者、必要書類）",
    ].join("\n");
    expect(deriveSectionHeadings(snapshot)).toEqual(["はじめに（対象者、必要書類）", "申請にかかる時間"]);
  });

  it("sends the heading checklist in the user payload", async () => {
    const { provider, requests } = draftProvider(validDraft);
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport() },
    });
    await compile({ url: PAGE });
    const payload = JSON.parse(requests[0]!.user) as { sectionHeadings?: string[] };
    expect(Array.isArray(payload.sectionHeadings)).toBe(true);
    // タイトル行はノイズとして除外される
    expect(payload.sectionHeadings).not.toContain("転入届");
    expect(payload.sectionHeadings).toContain("住み始めた日");
  });

  it("runs a repair pass that adds the missing section heading", async () => {
    // 本文に未カバーの見出し「申請の注意事項」を足したページ
    const htmlWithExtraHeading = PAGE_HTML.replace(
      "</body>",
      "<p>申請の注意事項</p></body>",
    );
    const requests: LlmCompletionRequest[] = [];
    let round = 0;
    const provider: LlmProvider = {
      complete: async (request) => {
        requests.push(request);
        round += 1;
        const payload = JSON.parse(request.user) as { sourceId: string };
        const draft = validDraft(payload.sourceId);
        if (round > 1) {
          draft.fields.push({
            id: "application_notes",
            label: "申請の注意事項",
            question: "申請の注意事項は確認しましたか？",
            input: { type: "boolean" },
            required: false,
            personal: false,
            evidence: [{ sourceId: payload.sourceId, quote: "申請の注意事項" }],
          } as (typeof draft.fields)[number]);
        }
        return JSON.stringify(draft);
      },
    };
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport(htmlWithExtraHeading) },
    });
    const r = await compile({ url: PAGE });
    expect(requests).toHaveLength(2);
    expect(requests[1]!.user).toContain("repair_headings");
    expect(requests[1]!.user).toContain("申請の注意事項");
    expect(r.kind).toBe("compiled");
    if (r.kind !== "compiled") return;
    expect(r.guide.fields.some((f) => f.label === "申請の注意事項")).toBe(true);
  });

  it("restores a page radio group to choice when the model emits text", async () => {
    const htmlWithRadio = PAGE_HTML.replace(
      "</form>",
      '<label>予約受取館</label><input type="radio" name="pickup" value="lib"><input type="radio" name="pickup" value="van"><input type="radio" name="pickup" value="agent"></form>',
    );
    const { provider } = draftProvider((sourceId) => {
      const draft = validDraft(sourceId) as Record<string, unknown>;
      draft.fields = [
        ...((draft.fields as unknown[]) as Array<Record<string, unknown>>),
        {
          id: "pickup_library",
          label: "予約受取館",
          question: "どこで受け取りますか？",
          input: { type: "text", maxLength: 100 },
          required: false,
          personal: false,
          evidence: [{ sourceId, quote: "住み始めた日から14日以内に届け出てください。" }],
        },
      ];
      return draft;
    });
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport(htmlWithRadio) },
    });
    const r = await compile({ url: PAGE });
    expect(r.kind).toBe("compiled");
    if (r.kind !== "compiled") return;
    const pickup = r.guide.fields.find((f) => f.label === "予約受取館")!;
    expect(pickup.input.type).toBe("choice");
    if (pickup.input.type === "choice") expect(pickup.input.options).toHaveLength(3);
  });

  it("treats a page with many inputs as form type and drops date-fragment labels", () => {
    const formHtml = `<!doctype html><html><head><title>フォーム</title></head><body>
<form>${Array.from({ length: 6 }, (_, i) => `<label>項目${i}</label><input name="f${i}">`).join("")}</form>
</body></html>`;
    const formExtraction = extractPage(formHtml, "https://example.lg.jp/x");
    expect(isFormTypePage(formExtraction)).toBe(true);

    const draft = validDraft("page_x");
    draft.fields.push({
      id: "month_jan",
      label: "1月",
      question: "1月？",
      input: { type: "boolean" },
      required: false,
      personal: false,
      evidence: [{ sourceId: "page_x", quote: "住み始めた日から14日以内に届け出てください。" }],
    } as (typeof draft.fields)[number]);
    const parsed = parseDraft(JSON.stringify(draft));
    expect(parsed).not.toBeNull();
    expect(parsed!.fields.some((f) => f.label === "1月")).toBe(false);
    expect(parsed!.fields.some((f) => f.label === "氏名")).toBe(true);
  });

  it("omits the section checklist on form-type pages", async () => {
    const formHtml = `<!doctype html><html><head><title>フォーム</title></head><body>
<form>${Array.from({ length: 6 }, (_, i) => `<label>項目${i}</label><input name="f${i}">`).join("")}</form>
</body></html>`;
    const { provider, requests } = draftProvider(validDraft);
    const compile = createLlmCompiler({
      provider,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport(formHtml) },
    });
    await compile({ url: PAGE });
    const payload = JSON.parse(requests[0]!.user) as { sectionHeadings?: string[] };
    expect(payload.sectionHeadings).toBeUndefined();
    // 解説ページ（既定の PAGE_HTML）ではチェックリストが付く
    const { provider: p2, requests: r2 } = draftProvider(validDraft);
    const compile2 = createLlmCompiler({
      provider: p2,
      allow: allowOnly(PAGE),
      fetchPolicy: { transport: htmlTransport() },
    });
    await compile2({ url: PAGE });
    const payload2 = JSON.parse(r2[0]!.user) as { sectionHeadings?: string[] };
    expect(Array.isArray(payload2.sectionHeadings)).toBe(true);
  });
});
