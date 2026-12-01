import { SAKURA_CERTIFICATE, SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import type { SessionDocument } from "./documents.ts";
import { Driver, pin } from "./test-support.ts";

const moving = pin(SAKURA_MOVING);
const certificate = pin(SAKURA_CERTIFICATE);

const documents = (d: Driver): SessionDocument[] =>
  d.outputs.flatMap((o) => (o.kind === "document" ? [o.document] : []));

/** 転入届を最後まで答える。 */
const answerMoving = (d: Driver, who: "本人" | "それ以外の人（代理人）", card: "はい" | "いいえ" | "わからない") => {
  d.tap("始める");
  d.tap("はい");
  d.text("2026年11月30日");
  d.tap("はい");
  d.text("さくら市中央1-2-3");
  d.tap("はい");
  d.tap(who);
  if (who !== "本人") {
    d.text("架空 花子");
    d.tap("はい");
  }
  d.text("2");
  d.tap("はい");
  d.tap(card);
  expect(d.state.status).toBe("reviewing");
};

describe("L2 memo (SG-15)", () => {
  it("is generated only after the final review is confirmed", () => {
    const d = new Driver(moving);
    answerMoving(d, "本人", "はい");
    expect(documents(d)).toEqual([]);
    d.tap("はい");
    const [memo] = documents(d);
    expect(memo?.kind).toBe("l2_memo");
    expect(memo?.version).toBe(1);
    expect(d.records()).toEqual(["l1_completed", "memo_generated"]);
  });

  it("contains confirmed answers, required documents, next actions and the source", () => {
    const d = new Driver(moving);
    answerMoving(d, "本人", "はい");
    d.tap("はい");
    const text = documents(d)[0]!.text;
    expect(text).toContain("【窓口メモ】転入届（開発用・架空）");
    expect(text).toContain("【開発用】架空の手続きです");
    expect(text).toContain("・住み始めた日：2026年11月30日");
    expect(text).toContain("・新しい住所：さくら市中央1-2-3");
    expect(text).toContain("・引っ越してくる人の人数：2人");
    expect(text).toContain("・転出証明書（前の住所の市区町村で受け取った書類です。）");
    expect(text).toContain("・本人確認書類");
    expect(text).toContain("・マイナンバーカード（持っている人は持っていきます。）");
    expect(text).toContain("・住み始めた日から14日以内に、市民課の窓口へ行きます。");
    expect(text).toContain("https://sakura-city.invalid/procedures/moving-in（2026年12月2日に確認）");
    expect(text).toContain("ガイドの版：1／メモの版：1");
    expect(text).toMatch(/作成：2026年12月2日 \d{2}:\d{2}/);
  });

  it("never claims the application was submitted or accepted", () => {
    const d = new Driver(moving);
    answerMoving(d, "本人", "いいえ");
    d.tap("はい");
    const text = documents(d)[0]!.text;
    expect(text).toContain("これは申請ではありません");
    expect(text).not.toMatch(/申請済み|受理済み|受理されました|申請しました/);
  });

  it("includes agent items only for an agent", () => {
    const agent = new Driver(moving);
    answerMoving(agent, "それ以外の人（代理人）", "いいえ");
    agent.tap("はい");
    const agentText = documents(agent)[0]!.text;
    expect(agentText).toContain("・代理人の氏名：架空 花子");
    expect(agentText).toContain("・委任状");

    const self = new Driver(moving);
    answerMoving(self, "本人", "いいえ");
    self.tap("はい");
    const selfText = documents(self)[0]!.text;
    expect(selfText).not.toContain("代理人の氏名");
    expect(selfText).not.toContain("委任状");
    expect(selfText).not.toContain("マイナンバーカード（");
  });

  it("drops agent items from a regenerated memo after correcting to self", () => {
    const d = new Driver(moving);
    answerMoving(d, "それ以外の人（代理人）", "いいえ");
    d.tap("はい");
    d.tap("直す");
    d.tap("届け出る人");
    expect(d.records()).toEqual(["completion_reopened", "memo_invalidated"]);
    expect(d.lastText()).toContain("前に作ったメモは古くなります");
    d.tap("本人");
    d.tap("はい");
    const memo = documents(d)[0]!;
    expect(memo.version).toBe(2);
    expect(memo.text).toContain("メモの版：2");
    expect(memo.text).not.toContain("委任状");
    expect(memo.text).not.toContain("架空 花子");
  });

  it("lists documents whose need depends on an optional unknown answer as things to check", () => {
    const d = new Driver(moving);
    answerMoving(d, "本人", "わからない");
    d.tap("はい");
    const text = documents(d)[0]!.text;
    expect(text).toContain("・マイナンバーカードの有無：わからない（窓口で確認）");
    expect(text).toMatch(/■ 必要かどうか、窓口で確認するもの\n・マイナンバーカード/);
  });

  it("works for the explanation-type guide with the same runtime", () => {
    const d = new Driver(certificate);
    d.tap("始める");
    d.tap("それ以外の人（代理人）");
    d.tap("一部の人だけ");
    d.text("2通");
    d.tap("はい");
    d.tap("はい");
    d.tap("はい");
    const text = documents(d)[0]!.text;
    expect(text).toContain("・委任状");
    expect(text).toContain("・手数料（1通300円です。）");
    expect(text).toContain("・マイナンバーの記載が必要だと、窓口で伝えます。");
  });
});

describe("self-reported saving (D-03)", () => {
  it("asks whether the memo was saved and records the answer once", () => {
    const d = new Driver(moving);
    answerMoving(d, "本人", "いいえ");
    d.tap("はい");
    expect(d.buttonLabels()).toEqual(["保存した", "まだ", "直す"]);
    d.tap("まだ");
    expect(d.state.l2SelfConfirmed).toBe(false);
    expect(d.records()).toEqual([]);
    d.tap("保存した");
    expect(d.records()).toEqual(["l2_self_confirmed"]);
    expect(d.state.l2SelfConfirmed).toBe(true);
    const r = d.send({ type: "saved", answer: "saved", revision: d.state.revision });
    expect(r.outcome).toBe("ignored");
    expect(d.records()).toEqual([]);
  });

  it("requires a new confirmation after the memo is regenerated", () => {
    const d = new Driver(moving);
    answerMoving(d, "本人", "いいえ");
    d.tap("はい");
    d.tap("保存した");
    d.tap("直す");
    d.tap("引っ越してくる人の人数");
    expect(d.state.l2SelfConfirmed).toBe(false);
    d.text("3");
    d.tap("はい");
    d.tap("はい");
    expect(d.buttonLabels()).toContain("保存した");
  });
});

describe("follow-up list (D-06)", () => {
  const unresolvedReview = () => {
    const d = new Driver(moving);
    d.tap("始める");
    d.tap("はい");
    d.text("2026/11/30");
    d.tap("はい");
    d.text("さくら市中央1-2-3");
    d.tap("はい");
    d.tap("わからない"); // 届け出る人
    d.text("2");
    d.tap("はい");
    d.tap("いいえ");
    return d;
  };

  it("is offered instead of completion and is clearly not a memo", () => {
    const d = unresolvedReview();
    expect(d.buttonLabels()).toContain("確認リストを受け取る");
    d.tap("確認リストを受け取る");
    const [list] = documents(d);
    expect(list?.kind).toBe("followup_list");
    expect(d.records()).toEqual(["followup_list_generated"]);
    expect(d.records()).not.toContain("memo_generated");
    expect(d.state.status).toBe("reviewing");
    const text = list!.text;
    expect(text.startsWith("【確認が必要なことリスト】")).toBe(true);
    expect(text).toContain("準備はまだ完了していません。");
    expect(text).toContain("窓口メモではありません");
    expect(text).toContain("・届け出る人：わからないと答えました");
    expect(text).toContain("・代理人の氏名：前の答えがわからないため、必要かどうかわかりません");
    expect(text).toMatch(/■ 必要かどうか、確認が必要なもの\n・委任状/);
    expect(text).toContain("・さくら市役所 市民課（架空） https://sakura-city.invalid/procedures/moving-in");
    expect(text).not.toContain("【窓口メモ】");
  });

  it("can be resumed to a real memo after the unknown item is answered", () => {
    const d = unresolvedReview();
    d.tap("確認リストを受け取る");
    d.tap("直す");
    d.tap("届け出る人");
    d.tap("本人");
    d.tap("はい");
    expect(documents(d)[0]?.kind).toBe("l2_memo");
  });

  it("is not offered when nothing is unresolved", () => {
    const d = new Driver(moving);
    answerMoving(d, "本人", "いいえ");
    expect(d.buttonLabels()).not.toContain("確認リストを受け取る");
    const r = d.send({ type: "command", command: "followup", revision: d.state.revision });
    expect(r.outcome).toBe("ignored");
  });
});
