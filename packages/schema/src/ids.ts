import { z } from "zod";

/** スキーマ内の安定ID。snake_case の英小文字・数字・下線のみ。 */
export const IdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, "id must be snake_case (a-z, 0-9, _)");

/** 回答値。日付は "YYYY-MM-DD" の文字列で表す。 */
export type AnswerValue = string | number | boolean;
export const AnswerValueSchema = z.union([z.string(), z.number(), z.boolean()]);
