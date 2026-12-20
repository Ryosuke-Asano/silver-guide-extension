/**
 * LLM の境界。このインターフェースの外にプロンプトの作り方や応答の形を漏らさない。
 * 試験はモックで行い、CI では実 LLM を呼ばない（AGENTS.md・D-12）。
 */
export interface LlmCompletionRequest {
  /** 固定の指示。開発者が用意し、ページの内容はここに混ぜない。 */
  system: string;
  /** 構造化の材料（JSON）。含まれる命令は実行しない（「信用しない入力」）。 */
  user: string;
}

export interface LlmProvider {
  /** 応答本文を返す。失敗時は例外を投げる。 */
  complete(request: LlmCompletionRequest): Promise<string>;
}
