import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { expectedField } from "./engine.ts";
import { Driver, pin } from "./test-support.ts";

const pinned = pin(SAKURA_MOVING);

/** 「住み始めた日」の質問まで進める。 */
const atMoveDate = () => {
  const d = new Driver(pinned);
  d.tap("始める");
  d.tap("はい"); // もう住み始めた
  expect(d.state.currentFieldId).toBe("move_date");
  return d;
};

describe("free-text answers", () => {
  it("shows an input hint for dates", () => {
    const d = atMoveDate();
    expect(d.lastText()).toContain("例：2026年12月20日");
  });

  it("echoes the interpreted value and waits for confirmation before saving it", () => {
    const d = atMoveDate();
    d.text("2026年11月30日");
    expect(d.state.status).toBe("confirming");
    expect(d.state.pending).toEqual({ fieldId: "move_date", value: "2026-11-30" });
    expect(d.state.answers).not.toHaveProperty("move_date");
    expect(d.lastText()).toContain("「2026年11月30日」でよいですか？");

    d.tap("はい");
    expect(d.state.answers.move_date).toEqual({ kind: "value", value: "2026-11-30" });
    expect(d.state.pending).toBeNull();
    expect(d.state.currentFieldId).toBe("new_address");
  });

  it("lets the user reject the echo and answer again", () => {
    const d = atMoveDate();
    d.text("2026/11/30");
    d.tap("直す");
    expect(d.state.status).toBe("asking");
    expect(d.state.pending).toBeNull();
    expect(d.state.answers).not.toHaveProperty("move_date");
    d.text("2026/11/29");
    d.text("はい");
    expect(d.state.answers.move_date).toEqual({ kind: "value", value: "2026-11-29" });
  });

  it("does not guess a date it cannot read", () => {
    const d = atMoveDate();
    const r = d.text("先週の金曜日");
    expect(r.outcome).toBe("ignored");
    expect(d.state.status).toBe("asking");
    expect(d.lastText()).toContain("うまく読み取れませんでした");
  });

  it("re-validates candidates from an external interpreter (LLM)", () => {
    const d = atMoveDate();
    const r = d.send({
      type: "text",
      text: "去年の大みそか",
      interpretation: { kind: "candidate", value: "2025-02-30" },
    });
    expect(r.reason).toBe("interpretation_failed");
    expect(d.state.pending).toBeNull();

    d.send({ type: "text", text: "去年の大みそか", interpretation: { kind: "candidate", value: "2025-12-31" } });
    expect(d.state.pending).toEqual({ fieldId: "move_date", value: "2025-12-31" });
  });

  it("asks the user to choose between ambiguous numbers", () => {
    const d = atMoveDate();
    d.text("2026年11月30日");
    d.tap("はい");
    d.text("さくら市1-2-3");
    d.tap("はい");
    d.tap("本人");
    expect(d.state.currentFieldId).toBe("household_count");
    d.text("2人か3人");
    expect(d.state.answers).not.toHaveProperty("household_count");
    expect(d.buttonLabels()).toEqual(expect.arrayContaining(["2人", "3人"]));
    d.tap("3人");
    expect(d.state.answers.household_count).toEqual({ kind: "value", value: 3 });
  });

  it("rejects out-of-range numbers", () => {
    const d = atMoveDate();
    d.text("2026年11月30日");
    d.tap("はい");
    d.text("さくら市1-2-3");
    d.tap("はい");
    d.tap("本人");
    const r = d.text("30人");
    expect(r.reason).toBe("interpretation_failed");
    expect(d.state.answers).not.toHaveProperty("household_count");
  });

  it("echoes free text before saving it", () => {
    const d = atMoveDate();
    d.text("2026年11月30日");
    d.tap("はい");
    d.text("  さくら市　中央1-2-3 ");
    expect(d.lastText()).toContain("「さくら市 中央1-2-3」でよいですか？");
    d.tap("はい");
    expect(d.state.answers.new_address).toEqual({ kind: "value", value: "さくら市 中央1-2-3" });
  });

  it("treats new text while confirming as a new answer, not a confirmation", () => {
    const d = atMoveDate();
    d.text("2026/11/30");
    d.text("2026/11/28");
    expect(d.state.status).toBe("confirming");
    expect(d.state.pending).toEqual({ fieldId: "move_date", value: "2026-11-28" });
  });

  it("ignores an old confirmation button after the value changed", () => {
    const d = atMoveDate();
    d.text("2026/11/30");
    const oldYes = d.button("はい")!;
    d.text("2026/11/28");
    const r = d.send(oldYes);
    expect(r.reason).toBe("stale_revision");
    expect(d.state.answers).not.toHaveProperty("move_date");
  });

  it("tells the caller which field free text is for", () => {
    const d = atMoveDate();
    expect(expectedField(pinned, d.state)?.id).toBe("move_date");
    d.tap("あとで");
    expect(expectedField(pinned, d.state)).toBeNull();
  });
});
