import { SAKURA_CERTIFICATE, SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { Driver, pin } from "./test-support.ts";

const moving = pin(SAKURA_MOVING);
const certificate = pin(SAKURA_CERTIFICATE);

/** 転入届で「届け出る人」の質問まで進める。 */
const atApplicant = () => {
  const d = new Driver(moving);
  d.tap("始める");
  d.tap("いいえ"); // まだ住み始めていない
  d.text("さくら市中央1-2-3");
  d.tap("はい");
  expect(d.state.currentFieldId).toBe("applicant");
  return d;
};

describe("glossary", () => {
  it("explains terms the first time they appear, keeping the official word", () => {
    const d = atApplicant();
    expect(d.lastText()).toContain("※「世帯」は、一緒に住んで、生活している人たちのまとまりです。");
    expect(d.lastText()).toContain("※「代理人」は、本人の代わりに手続きをする人です。");
    expect(d.state.explainedTerms).toEqual(["setai", "dairinin"]);
  });

  it("does not repeat a term explanation on later questions", () => {
    const d = new Driver(certificate);
    d.tap("始める");
    expect(d.lastText()).toContain("※「世帯」は");
    d.tap("本人");
    expect(d.state.currentFieldId).toBe("scope");
    expect(d.lastText()).not.toContain("※「世帯」は");
  });
});

describe("help", () => {
  it("shows help and keeps the position in the conversation", () => {
    const d = atApplicant();
    const before = d.state;
    d.tap("説明");
    expect(d.records()).toEqual(["help_requested"]);
    expect(d.lastText()).toContain("・代理人：本人の代わりに手続きをする人です。");
    expect(d.lastText()).toContain("窓口に行くのは、どなたですか？");
    expect(d.state).toEqual(before);
    d.tap("本人");
    expect(d.state.answers.applicant).toEqual({ kind: "value", value: "self" });
  });

  it("accepts 説明 typed as text", () => {
    const d = atApplicant();
    d.text("説明");
    expect(d.records()).toEqual(["help_requested"]);
  });

  it("only offers 説明 when there is something to explain", () => {
    const d = new Driver(moving);
    d.tap("始める");
    expect(d.buttonLabels()).not.toContain("説明"); // 「住み始めたか」には補足も用語もない
    expect(d.buttonLabels()).toContain("わからない");
  });
});

describe("unknown answers (D-06)", () => {
  it("records わからない without inventing a value", () => {
    const d = atApplicant();
    d.tap("わからない");
    expect(d.records()).toEqual(["answered_unknown"]);
    expect(d.state.answers.applicant).toEqual({ kind: "unknown" });
    expect(d.lastText()).toContain("「届け出る人」は、窓口で確認することとして残します。");
  });

  it("does not ask questions whose applicability depends on an unknown answer", () => {
    const d = atApplicant();
    d.tap("わからない");
    expect(d.state.currentFieldId).toBe("household_count"); // agent_name は聞かない
  });

  it("blocks completion while a required item is unknown", () => {
    const d = atApplicant();
    d.tap("わからない");
    d.text("2");
    d.tap("はい");
    d.tap("いいえ");
    expect(d.state.status).toBe("reviewing");
    expect(d.lastText()).toContain("・届け出る人：わからない（窓口で確認）");
    expect(d.lastText()).toContain("・代理人の氏名：必要かどうか、まだわかりません");
    expect(d.lastText()).toContain("準備はまだ完了できません");
    expect(d.buttonLabels()).not.toContain("はい");
    const r = d.send({ type: "review", answer: "ok", revision: d.state.revision });
    expect(r.outcome).toBe("rejected");
    expect(r.reason).toBe("unresolved_required");
    expect(d.state.status).toBe("reviewing");
  });

  it("can be resolved later by correcting the unknown item", () => {
    const d = atApplicant();
    d.tap("わからない");
    d.text("2");
    d.tap("はい");
    d.tap("いいえ");
    d.tap("直す");
    d.tap("届け出る人");
    expect(d.lastText()).toContain("今の答え：わからない");
    d.tap("本人");
    expect(d.state.status).toBe("reviewing");
    expect(d.buttonLabels()).toContain("はい");
    d.tap("はい");
    expect(d.state.status).toBe("completed");
  });

  it("asks the newly applicable question after resolving an unknown upstream answer", () => {
    const d = atApplicant();
    d.tap("わからない");
    d.text("2");
    d.tap("はい");
    d.tap("いいえ");
    d.tap("直す");
    d.tap("届け出る人");
    d.tap("それ以外の人（代理人）");
    expect(d.state.currentFieldId).toBe("agent_name");
  });

  it("shows the help once before accepting わからない when help exists", () => {
    const d = new Driver(certificate);
    d.tap("始める");
    d.tap("本人");
    d.tap("世帯全員");
    d.text("1");
    d.tap("はい");
    expect(d.state.currentFieldId).toBe("my_number");
    d.tap("わからない");
    expect(d.state.answers).not.toHaveProperty("my_number");
    expect(d.lastText()).toContain("住民票を出す先に確かめてください");
    expect(d.buttonLabels()).toContain("わからないまま進む");
    d.tap("わからないまま進む");
    expect(d.state.answers.my_number).toEqual({ kind: "unknown" });
  });

  it("allows completion when only an optional item is unknown", () => {
    const d = new Driver(certificate);
    d.tap("始める");
    d.tap("本人");
    d.tap("世帯全員");
    d.text("1");
    d.tap("はい");
    d.tap("わからない");
    d.tap("わからないまま進む");
    expect(d.state.status).toBe("reviewing");
    expect(d.buttonLabels()).toContain("はい");
  });

  it("discards a pending value when the user says わからない while confirming", () => {
    const d = new Driver(moving);
    d.tap("始める");
    d.tap("はい");
    d.text("2026/11/30");
    expect(d.state.status).toBe("confirming");
    d.text("わからない");
    expect(d.state.pending).toBeNull();
    expect(d.state.answers.move_date).toEqual({ kind: "unknown" });
  });
});
