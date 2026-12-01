import { SCHEMA_VERSION } from "@silver-guide/schema";

/**
 * 決定論的な会話Runtime。
 * HTTP・LINE・DB・時刻・LLM には直接依存せず、外部アダプターとして注入する。
 */
export const SUPPORTED_SCHEMA_VERSION: typeof SCHEMA_VERSION = SCHEMA_VERSION;
