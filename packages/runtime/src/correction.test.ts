import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { Driver, pin } from "./test-support.ts";

const pinned = pin(SAKURA_MOVING);

/** 代理人として最後まで答え、最終確認まで進める。 */
const reviewAsAgent = () => {
  const d = new Driver(pinned);
  d.tap("始める");
  d.tap("はい"); // 住み始めた
  d.text("2026年11月30日");
  d.tap("はい");
  d.text("さくら市中央1-2-3");
  d.tap("はい");
  d.tap("それ以外の人（代理人）");
  d.text("架空 花子");
  d.tap("はい");
  d.text("2人");
  d.tap("はい");
  d.tap("いいえ"); // マイナンバーカードなし
  expect(d.state.status).toBe("reviewing");
  return d;
};

describe("correcting answers (SG-12)", () => {
  it("removes answers that no longer apply when switching from agent to self", () => {
    const d = reviewAsAgent();
    expect(d.state.answers).toHaveProperty("agent_name");
    d.tap("直す");
    d.tap("届け出る人");
    expect(d.lastText()).toContain("「届け出る人」を直します。");
    expect(d.lastText()).toContain("今の答え：それ以外の人（代理人）");
    d.tap("本人");
    expect(d.state.answers).not.toHaveProperty("agent_name");
    expect(d.state.status).toBe("reviewing");
    expect(d.lastText()).not.toContain("代理人の氏名");
  });

  it("asks again instead of silently restoring the old agent name", () => {
    const d = reviewAsAgent();
    d.tap("直す");
    d.tap("届け出る人");
    d.tap("本人");
    d.tap("直す");
    d.tap("届け出る人");
    d.tap("それ以外の人（代理人）");
    expect(d.state.status).toBe("asking");
    expect(d.state.currentFieldId).toBe("agent_name");
    expect(d.state.answers).not.toHaveProperty("agent_name");
  });

  it("removes branch answers when an upstream yes/no changes", () => {
    const d = reviewAsAgent();
    d.tap("直す");
    d.tap("住み始めたかどうか");
    d.tap("いいえ");
    expect(d.state.answers).not.toHaveProperty("move_date");
    expect(d.state.answers.moved).toEqual({ kind: "value", value: false });
    expect(d.state.status).toBe("reviewing");
  });

  it("keeps unrelated answers when correcting", () => {
    const d = reviewAsAgent();
    d.tap("直す");
    d.tap("引っ越してくる人の人数");
    d.text("3");
    d.tap("はい");
    expect(d.state.answers.household_count).toEqual({ kind: "value", value: 3 });
    expect(d.state.answers.agent_name).toEqual({ kind: "value", value: "架空 花子" });
  });

  it("re-opens a completed session and requires the review again", () => {
    const d = reviewAsAgent();
    d.tap("はい");
    expect(d.state.status).toBe("completed");
    d.tap("直す");
    d.tap("届け出る人");
    expect(d.records()).toEqual(["completion_reopened", "memo_invalidated"]);
    expect(d.state.status).toBe("asking");
    d.tap("本人");
    expect(d.state.status).toBe("reviewing");
    expect(d.records()).toEqual([]);
    d.tap("はい");
    expect(d.records()).toEqual(["l1_completed", "memo_generated"]);
  });

  it("goes back to the previous answered question, not just one index back", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("はい");
    d.text("2026/11/30");
    d.tap("はい");
    d.text("さくら市中央1-2-3");
    d.tap("はい");
    d.tap("本人"); // agent_name は飛ばされる
    expect(d.state.currentFieldId).toBe("household_count");
    d.tap("戻る");
    expect(d.state.currentFieldId).toBe("applicant");
    expect(d.lastText()).toContain("今の答え：本人");
  });

  it("does not offer 戻る on the first question", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    expect(d.buttonLabels()).not.toContain("戻る");
  });

  it("goes back from the echo to re-enter the same answer", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("はい");
    d.text("2026/11/30");
    d.text("戻る");
    expect(d.state.status).toBe("asking");
    expect(d.state.currentFieldId).toBe("move_date");
    expect(d.state.pending).toBeNull();
  });

  it("refuses to correct a field that does not apply", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("はい");
    const r = d.send({ type: "correct", fieldId: "agent_name", revision: d.state.revision });
    expect(r.outcome).toBe("rejected");
  });

  it("keeps the old value if the user pauses in the middle of a correction", () => {
    const d = reviewAsAgent();
    d.tap("直す");
    d.tap("届け出る人");
    d.tap("あとで");
    d.tap("続ける");
    expect(d.state.currentFieldId).toBe("applicant");
    expect(d.state.answers.applicant).toEqual({ kind: "value", value: "agent" });
    expect(d.state.answers).toHaveProperty("agent_name");
  });
});
