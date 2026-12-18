import type { LlmProvider } from "./provider.ts";

export interface OpenAiCompatOptions {
  /** OpenAI 互換の前面。例: `https://litellm.floorp.app`（D-12）。末尾の / は付けても付けなくてもよい。 */
  baseUrl: string;
  /** Bearer トークン。`.env` のみに置き、ログ・画面・リポジトリに出さない。 */
  apiKey: string;
  /** プロキシ側のモデル名（model group）。変更時は GS 照合をやり直す（D-12）。 */
  model: string;
  /** 試験での差し替え。 */
  fetchImpl?: typeof fetch;
  /** 既定180秒。推論モデル（reasoning_content 付き）は実ページのペイロードで90秒超かかる（実測94秒）。 */
  timeoutMs?: number;
}

/**
 * OpenAI 互換の `/chat/completions` を呼ぶプロバイダ。
 * LiteLLM のような互換プロキシの前面にもそのまま使える（D-12）。
 * 応答は本文文字列だけを返し、解釈・検証は呼び出し側（llm-compiler）で行う。
 */
export function createOpenAiCompatProvider(options: OpenAiCompatOptions): LlmProvider {
  const endpoint = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    async complete({ system, user }) {
      const res = await (options.fetchImpl ?? fetch)(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${options.apiKey}` },
        body: JSON.stringify({
          model: options.model,
          temperature: 0,
          // このバックエンドは思考が max_tokens(8192) を使い切って content を空にする
          // （finish=length / reasoning_tokens=8192 を実測、フォーム型で必発）。
          // 思考を切り、JSON を必ず出力させる。reasoning_effort も併記（効かない backend は無視される）。
          chat_template_kwargs: { enable_thinking: false },
          reasoning_effort: "low",
          max_tokens: 8192,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 180_000),
      });
      if (!res.ok) throw new Error(`llm_http_${res.status}`);
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const content = data.choices?.[0]?.message?.content;
      if (typeof content !== "string" || content.trim().length === 0) throw new Error("llm_empty_response");
      return content;
    },
  };
}
