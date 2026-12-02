import type { GuideDefinition } from "@silver-guide/schema";

/**
 * 開発用の架空ページ（フォーム型）。実在の自治体・手続きではない。
 * 文面は試験のために作ったもので、実際の転入届の要件を表さない。
 */
export const SAKURA_MOVING_SNAPSHOT = `【開発用の架空ページ】さくら市（架空）転入届
このページは開発用に作った架空のものです。実在の自治体の手続きではありません。

転入届
ほかの市区町村からさくら市に引っ越してきたときは、転入届を出してください。
届出の期間：新しい住所に住み始めた日から14日以内に届け出てください。住み始める前には届け出できません。
届け出る人：本人または同じ世帯の人。それ以外の人が届け出るときは代理人となり、委任状が必要です。
届出書に書くこと：住み始めた日、新しい住所、引っ越してくる人の人数。
代理人が届け出るときは、代理人の氏名を書いてください。
持ち物：
・転出証明書（前の住所の市区町村で受け取ったもの）
・届け出る人の本人確認書類（運転免許証など）
・委任状（代理人が届け出るとき）
・引っ越してくる人のマイナンバーカード（持っている人のみ）
お問い合わせ：さくら市役所 市民課（架空）
`;

const ev = (quote: string) => [{ sourceId: "sakura_moving_page", quote }];

export const SAKURA_MOVING: GuideDefinition = {
  schemaVersion: 1,
  guideId: "dev_sakura_moving",
  title: "転入届（開発用・架空）",
  plainTitle: "引っ越してきたときの届け（開発用・架空）",
  summary: "架空のさくら市へ引っ越してきたときの届け出に必要なものを確認します。",
  fictional: true,
  sources: [
    {
      id: "sakura_moving_page",
      title: "さくら市（架空）転入届",
      url: "https://sakura-city.invalid/procedures/moving-in",
      kind: "form",
      fetchedAt: "2026-12-02T10:00:00+09:00",
      checkedOn: "2026-12-02",
      snapshotSha256: "0e928ec49168db9ce00726eedfa9d99538c714eb82be9dcfe831ad45ec889b18",
    },
  ],
  fields: [
    {
      id: "moved",
      label: "住み始めたかどうか",
      question: "新しい住所に、もう住み始めましたか？",
      input: { type: "boolean" },
      required: true,
      personal: false,
      evidence: ev("新しい住所に住み始めた日から14日以内に届け出てください。住み始める前には届け出できません。"),
    },
    {
      id: "move_date",
      label: "住み始めた日",
      question: "新しい住所に住み始めた日を教えてください。",
      input: { type: "date" },
      required: true,
      appliesWhen: { op: "eq", field: "moved", value: true },
      personal: true,
      evidence: ev("届出書に書くこと：住み始めた日"),
    },
    {
      id: "new_address",
      label: "新しい住所",
      question: "新しい住所を教えてください。",
      input: { type: "text", maxLength: 100 },
      required: true,
      personal: true,
      evidence: ev("届出書に書くこと：住み始めた日、新しい住所"),
    },
    {
      id: "applicant",
      label: "届け出る人",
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
      evidence: ev("届け出る人：本人または同じ世帯の人。それ以外の人が届け出るときは代理人となり、委任状が必要です。"),
    },
    {
      id: "agent_name",
      label: "代理人の氏名",
      question: "代理人のお名前を教えてください。",
      input: { type: "text", maxLength: 50 },
      required: true,
      appliesWhen: { op: "eq", field: "applicant", value: "agent" },
      personal: true,
      evidence: ev("代理人が届け出るときは、代理人の氏名を書いてください。"),
    },
    {
      id: "household_count",
      label: "引っ越してくる人の人数",
      question: "一緒に引っ越してくるのは、あなたを入れて何人ですか？",
      input: { type: "number", min: 1, max: 20, unit: "人" },
      required: true,
      personal: false,
      evidence: ev("引っ越してくる人の人数"),
    },
    {
      id: "has_my_number_card",
      label: "マイナンバーカードの有無",
      question: "マイナンバーカードを持っていますか？",
      input: { type: "boolean" },
      required: false,
      terms: ["my_number_card"],
      personal: false,
      evidence: ev("引っ越してくる人のマイナンバーカード（持っている人のみ）"),
    },
  ],
  documents: [
    {
      id: "moving_out_certificate",
      officialName: "転出証明書",
      plainDescription: "前の住所の市区町村で受け取った書類です。",
      evidence: ev("転出証明書（前の住所の市区町村で受け取ったもの）"),
    },
    {
      id: "identity_document",
      officialName: "本人確認書類",
      plainDescription: "運転免許証など、窓口に行く人を確かめる書類です。",
      evidence: ev("届け出る人の本人確認書類（運転免許証など）"),
    },
    {
      id: "power_of_attorney",
      officialName: "委任状",
      plainDescription: "本人が代理人に手続きを頼んだことを示す書類です。",
      appliesWhen: { op: "eq", field: "applicant", value: "agent" },
      evidence: ev("委任状（代理人が届け出るとき）"),
    },
    {
      id: "my_number_card",
      officialName: "マイナンバーカード",
      plainDescription: "持っている人は持っていきます。",
      appliesWhen: { op: "eq", field: "has_my_number_card", value: true },
      evidence: ev("引っ越してくる人のマイナンバーカード（持っている人のみ）"),
    },
  ],
  nextActions: [
    {
      id: "visit_within_14_days",
      text: "住み始めた日から14日以内に、市民課の窓口へ行きます。",
      appliesWhen: { op: "eq", field: "moved", value: true },
      evidence: ev("新しい住所に住み始めた日から14日以内に届け出てください。"),
    },
    {
      id: "wait_until_moved",
      text: "今はまだ届け出できません。住み始めてから14日以内に窓口へ行きます。",
      appliesWhen: { op: "eq", field: "moved", value: false },
      evidence: ev("住み始める前には届け出できません。"),
    },
  ],
  terms: [
    { id: "setai", word: "世帯", explanation: "一緒に住んで、生活している人たちのまとまりです。" },
    { id: "dairinin", word: "代理人", explanation: "本人の代わりに手続きをする人です。" },
    { id: "my_number_card", word: "マイナンバーカード", explanation: "顔写真のついた、国が発行するカードです。" },
  ],
  contacts: [
    {
      id: "citizen_section",
      label: "さくら市役所 市民課（架空）",
      url: "https://sakura-city.invalid/procedures/moving-in",
      evidence: ev("お問い合わせ：さくら市役所 市民課（架空）"),
    },
  ],
  unresolved: [],
};
