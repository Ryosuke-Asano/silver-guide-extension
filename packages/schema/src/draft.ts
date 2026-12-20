import { z } from "zod";
import {
  ContactSchema,
  DocumentSchema,
  FieldSchema,
  NextActionSchema,
  TermSchema,
  UnresolvedSchema,
} from "./guide.ts";

/**
 * LLM が返す「下書き」（段階4・D-12）。
 * guideId・schemaVersion・sources・fictional は呼び出し側が決め、LLM には出させない。
 * 捏造と架空／実在の取り違えの入口を減らすため（AGENTS.md：分岐・完了・公開を LLM に委ねない）。
 */
const DraftText = z.string().trim().min(1);
export const LlmGuideDraftSchema = z.strictObject({
  title: DraftText,
  plainTitle: DraftText,
  summary: DraftText,
  fields: z.array(FieldSchema).min(1),
  documents: z.array(DocumentSchema).default([]),
  nextActions: z.array(NextActionSchema).default([]),
  terms: z.array(TermSchema).default([]),
  contacts: z.array(ContactSchema).default([]),
  unresolved: z.array(UnresolvedSchema).default([]),
});
export type LlmGuideDraft = z.infer<typeof LlmGuideDraftSchema>;
