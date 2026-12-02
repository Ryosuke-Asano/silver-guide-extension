import { SCHEMA_VERSION } from "@silver-guide/schema";

/**
 * 決定論的な会話Runtime。
 * HTTP・LINE・DB・時刻・LLM には直接依存せず、外部アダプターとして注入する。
 */
export const SUPPORTED_SCHEMA_VERSION: typeof SCHEMA_VERSION = SCHEMA_VERSION;

export * from "./types.ts";
export { DEFAULT_TTL_MS, expectedField, prompt, startSession, step, type StartOptions } from "./engine.ts";
export { interpretBasic, validateCandidate, type InterpretationResult, type Interpreter } from "./interpret.ts";
export { formatDateTimeJst, formatIsoDate, formatValue } from "./format.ts";
export { buildFollowupList, buildMemo, type SessionDocument } from "./documents.ts";
