import { z } from "zod";

const Text = z.string().trim().min(1);
const HttpsUrl = z.string().regex(/^https:\/\/[^\s/?#]+[^\s]*$/, "must be an https URL");
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");

/**
 * GS（正解データ）v1 — 人が2名で作る（handoff §11③・D-11 の照合材料）。
 * ページごとに1ファイル。照合は **ラベル（原文の項目名）** を基準にする。
 * id は LLM が生成するため不安定で、正解側のキーにできない。
 *
 * 作り方の目安:
 * - fields は「ページにある質問項目」を原文のラベルのまま全部書く
 * - required はページの必須表示（【必須】等）から判定
 * - mustNotAsk はパスワード・サイト内検索など、尋ねてはいけないもの
 * - conditionOn は条件付き項目なら「どの項目の回答で出るか」をラベルで示す
 */
export const GoldenStandardSchema = z.strictObject({
  version: z.literal(1),
  /** ファイル内の説明（人間向けメモ。照合には使わない） */
  $comment: z.string().optional(),
  /** 照合対象のページ（正規化済みURL。ガイドの sources[0].url と一致する） */
  sourceUrl: HttpsUrl,
  /** 作成者2名（独立に作成し、突き合わせる） */
  reviewers: z.array(Text).min(2),
  createdOn: IsoDate,
  /** 正解の質問項目 */
  fields: z.array(
    z.strictObject({
      /** 原文の項目名（ガイドの field.label と完全一致で照合） */
      label: Text,
      required: z.boolean(),
      /** 期待する入力型（任意。付いたら不一致を error にする） */
      input: z.enum(["choice", "boolean", "date", "text", "number"]).optional(),
      /** 個人を特定しうる項目か（任意。不一致は warning） */
      personal: z.boolean().optional(),
      /** 条件付き項目の場合、条件が参照すべき項目のラベル */
      conditionOn: Text.optional(),
    }),
  ),
  /** 正解の必要書類（officialName の部分一致で照合） */
  documents: z.array(Text).default([]),
  /** 正解の期限（例:「14日以内」。短いキーワードで書くと照合が当たる） */
  deadlines: z.array(Text).default([]),
  /** 正解の手数料（例:「無料」「手数料200円」） */
  fees: z.array(Text).default([]),
  /** 出してはいけない質問（ラベル・質問文の部分一致で検出） */
  mustNotAsk: z.array(Text).default([]),
  /** 判断の根拠メモ（任意） */
  notes: Text.optional(),
});

export type GoldenStandard = z.infer<typeof GoldenStandardSchema>;
