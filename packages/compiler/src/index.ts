import { SCHEMA_VERSION } from "@silver-guide/schema";

/**
 * 行政ページから候補スキーマを作る Compiler。
 * 取得ポリシー・抽出・LLM構造化・根拠照合は段階4で実装する。
 */
export const TARGET_SCHEMA_VERSION: typeof SCHEMA_VERSION = SCHEMA_VERSION;

export * from "./compiler.ts";
export * from "./url.ts";
export * from "./fetch.ts";
export * from "./extract.ts";
export * from "./provider.ts";
export * from "./provider-openai.ts";
export * from "./llm-prompt.ts";
export * from "./llm-compiler.ts";
