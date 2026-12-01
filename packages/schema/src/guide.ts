import { z } from "zod";
import { ConditionSchema } from "./condition.ts";
import { IdSchema } from "./ids.ts";

const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, "must be a lowercase SHA-256 hex digest");
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");
const IsoDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/, "must be an ISO 8601 date-time");
const HttpsUrl = z.string().regex(/^https:\/\/[^\s/?#]+[^\s]*$/, "must be an https URL");
const Text = z.string().trim().min(1);
/** LINEのクイックリプライのラベル上限（20文字）に合わせる。 */
const ShortLabel = Text.max(20);

/** 情報源となる行政ページ。 */
export const SourceSchema = z.strictObject({
  id: IdSchema,
  title: Text,
  url: HttpsUrl,
  kind: z.enum(["form", "explanation"]),
  fetchedAt: IsoDateTime,
  checkedOn: IsoDate,
  snapshotSha256: Sha256Hex,
});

/** 原文根拠。スナップショット内の引用と照合する。 */
export const EvidenceSchema = z.strictObject({
  sourceId: IdSchema,
  quote: Text,
  locator: Text.optional(),
});
const EvidenceList = z.array(EvidenceSchema).min(1);

export const ChoiceOptionSchema = z.strictObject({ value: IdSchema, label: ShortLabel });

export const InputSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("choice"), options: z.array(ChoiceOptionSchema).min(2).max(8) }),
  z.strictObject({ type: z.literal("boolean") }),
  z.strictObject({ type: z.literal("date") }),
  z.strictObject({ type: z.literal("text"), maxLength: z.number().int().min(1).max(200) }),
  z.strictObject({
    type: z.literal("number"),
    min: z.number().int(),
    max: z.number().int(),
    unit: Text.max(4),
  }),
]);

/** 質問項目。順番は配列順で、条件は前にある項目だけを参照できる。 */
export const FieldSchema = z.strictObject({
  id: IdSchema,
  /** 正式な項目名（原文の名称）。メモに使う。 */
  label: Text,
  /** 本人に尋ねる平易な質問文。 */
  question: Text,
  /** 「説明」で示す補足。手続き要件を追加しない。 */
  help: Text.optional(),
  input: InputSchema,
  required: z.boolean(),
  appliesWhen: ConditionSchema.optional(),
  /** 初出で説明する用語のID。 */
  terms: z.array(IdSchema).optional(),
  /** 個人を識別しうる回答か。LLM送信やログの最小化に使う。 */
  personal: z.boolean(),
  evidence: EvidenceList,
});

/** 必要書類。 */
export const DocumentSchema = z.strictObject({
  id: IdSchema,
  officialName: Text,
  plainDescription: Text,
  appliesWhen: ConditionSchema.optional(),
  evidence: EvidenceList,
});

/** メモに載せる次の行動。 */
export const NextActionSchema = z.strictObject({
  id: IdSchema,
  text: Text,
  appliesWhen: ConditionSchema.optional(),
  evidence: EvidenceList,
});

/** 用語の平易な説明。 */
export const TermSchema = z.strictObject({
  id: IdSchema,
  word: Text,
  explanation: Text.max(60),
});

/** 問い合わせ先。確認済みのものだけを載せる。 */
export const ContactSchema = z.strictObject({
  id: IdSchema,
  label: Text,
  url: HttpsUrl.optional(),
  phone: z.string().regex(/^[0-9-]{6,20}$/).optional(),
  evidence: EvidenceList,
});

/** Compiler や担当者が埋められなかった事項。必須のものが残る間は公開できない。 */
export const UnresolvedSchema = z.strictObject({
  target: Text,
  note: Text,
  required: z.boolean(),
});

export const GuideSchema = z.strictObject({
  schemaVersion: z.literal(1),
  guideId: IdSchema,
  /** 正式な手続き名。 */
  title: Text,
  /** 本人向けの平易な手続き名。 */
  plainTitle: Text,
  summary: Text,
  /** 開発用の架空手続きなら true。実在の手続きとして表示しない。 */
  fictional: z.boolean(),
  sources: z.array(SourceSchema).min(1),
  fields: z.array(FieldSchema).min(1),
  documents: z.array(DocumentSchema),
  nextActions: z.array(NextActionSchema),
  terms: z.array(TermSchema),
  contacts: z.array(ContactSchema),
  unresolved: z.array(UnresolvedSchema),
});

export type Source = z.infer<typeof SourceSchema>;
export type Evidence = z.infer<typeof EvidenceSchema>;
export type ChoiceOption = z.infer<typeof ChoiceOptionSchema>;
export type FieldInput = z.infer<typeof InputSchema>;
export type Field = z.infer<typeof FieldSchema>;
export type RequiredDocument = z.infer<typeof DocumentSchema>;
export type NextAction = z.infer<typeof NextActionSchema>;
export type Term = z.infer<typeof TermSchema>;
export type Contact = z.infer<typeof ContactSchema>;
export type Unresolved = z.infer<typeof UnresolvedSchema>;
export type GuideDefinition = z.infer<typeof GuideSchema>;
