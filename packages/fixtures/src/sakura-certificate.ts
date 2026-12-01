import type { GuideDefinition } from "@silver-guide/schema";

/**
 * 開発用の架空ページ（説明文型・フォームなし）。実在の自治体・手続きではない。
 */
export const SAKURA_CERTIFICATE_SNAPSHOT = `【開発用の架空ページ】さくら市（架空）住民票の写しがほしいとき
このページは開発用に作った架空のものです。実在の自治体の手続きではありません。

住民票の写しは、市民課の窓口で受け取れます。
請求できる人：本人または同じ世帯の人。それ以外の人が請求するときは委任状が必要です。
手数料：1通300円です。
世帯全員が載ったものと、一部の人だけが載ったものを選べます。
マイナンバー（個人番号）の記載が必要なときは、窓口で申し出てください。
持ち物：
・窓口に来る人の本人確認書類（運転免許証など）
・委任状（同じ世帯以外の人が請求するとき）
・手数料
お問い合わせ：さくら市役所 市民課（架空）
`;

const ev = (quote: string) => [{ sourceId: "sakura_certificate_page", quote }];

export const SAKURA_CERTIFICATE: GuideDefinition = {
  schemaVersion: 1,
  guideId: "dev_sakura_certificate",
  title: "住民票の写しの交付（開発用・架空）",
  plainTitle: "住民票の写しをもらう（開発用・架空）",
  summary: "架空のさくら市で住民票の写しを受け取るときに必要なものを確認します。",
  fictional: true,
  sources: [
    {
      id: "sakura_certificate_page",
      title: "さくら市（架空）住民票の写しがほしいとき",
      url: "https://sakura-city.invalid/procedures/residence-certificate",
      kind: "explanation",
      fetchedAt: "2026-12-02T10:00:00+09:00",
      checkedOn: "2026-12-02",
      snapshotSha256: "4606b1e73acca19ed747fcfe4f57eabdacbeb34a37ce3a2f85e25129445c5b65",
    },
  ],
  fields: [
    {
      id: "applicant",
      label: "請求する人",
      question: "窓口に行くのは、どなたですか？",
      input: {
        type: "choice",
        options: [
          { value: "self", label: "本人" },
          { value: "household", label: "同じ世帯の人" },
          { value: "agent", label: "それ以外の人（代理人）" },
        ],
      },
      required: true,
      terms: ["setai", "dairinin"],
      personal: false,
      evidence: ev("請求できる人：本人または同じ世帯の人。それ以外の人が請求するときは委任状が必要です。"),
    },
    {
      id: "scope",
      label: "載せる人の範囲",
      question: "世帯全員が載ったものと、一部の人だけのもの、どちらがいりますか？",
      input: {
        type: "choice",
        options: [
          { value: "whole", label: "世帯全員" },
          { value: "part", label: "一部の人だけ" },
        ],
      },
      required: true,
      terms: ["setai"],
      personal: false,
      evidence: ev("世帯全員が載ったものと、一部の人だけが載ったものを選べます。"),
    },
    {
      id: "copies",
      label: "必要な通数",
      question: "何通いりますか？",
      input: { type: "number", min: 1, max: 10, unit: "通" },
      required: true,
      personal: false,
      evidence: ev("手数料：1通300円です。"),
    },
    {
      id: "my_number",
      label: "マイナンバーの記載",
      question: "マイナンバーを載せる必要がありますか？",
      help: "わからないときは、住民票を出す先に確かめてください。",
      input: { type: "boolean" },
      required: false,
      terms: ["my_number"],
      personal: false,
      evidence: ev("マイナンバー（個人番号）の記載が必要なときは、窓口で申し出てください。"),
    },
  ],
  documents: [
    {
      id: "identity_document",
      officialName: "本人確認書類",
      plainDescription: "運転免許証など、窓口に行く人を確かめる書類です。",
      evidence: ev("窓口に来る人の本人確認書類（運転免許証など）"),
    },
    {
      id: "power_of_attorney",
      officialName: "委任状",
      plainDescription: "本人が代理人に手続きを頼んだことを示す書類です。",
      appliesWhen: { op: "eq", field: "applicant", value: "agent" },
      evidence: ev("委任状（同じ世帯以外の人が請求するとき）"),
    },
    {
      id: "fee",
      officialName: "手数料",
      plainDescription: "1通300円です。",
      evidence: ev("手数料：1通300円です。"),
    },
  ],
  nextActions: [
    {
      id: "visit_window",
      text: "市民課の窓口で、住民票の写しがほしいと伝えます。",
      evidence: ev("住民票の写しは、市民課の窓口で受け取れます。"),
    },
    {
      id: "tell_my_number",
      text: "マイナンバーの記載が必要だと、窓口で伝えます。",
      appliesWhen: { op: "eq", field: "my_number", value: true },
      evidence: ev("マイナンバー（個人番号）の記載が必要なときは、窓口で申し出てください。"),
    },
  ],
  terms: [
    { id: "setai", word: "世帯", explanation: "一緒に住んで、生活している人たちのまとまりです。" },
    { id: "dairinin", word: "代理人", explanation: "本人の代わりに手続きをする人です。" },
    { id: "my_number", word: "マイナンバー", explanation: "国が一人ひとりにつけた12けたの番号です。" },
  ],
  contacts: [
    {
      id: "citizen_section",
      label: "さくら市役所 市民課（架空）",
      url: "https://sakura-city.invalid/procedures/residence-certificate",
      evidence: ev("お問い合わせ：さくら市役所 市民課（架空）"),
    },
  ],
  unresolved: [],
};
