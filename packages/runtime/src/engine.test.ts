import { describe, expect, it } from "vitest";
import { DEFAULT_TTL_MS, startSession, step } from "./engine.ts";
import { choiceGuide, Driver, MINUTE, pin, T0 } from "./test-support.ts";
import type { SessionEvent } from "./types.ts";

const pinned = pin(choiceGuide());

describe("starting a session", () => {
  it("waits for consent and does not count the start code as L0", () => {
    const d = new Driver(pinned);
    expect(d.state.status).toBe("awaiting_consent");
    expect(d.records()).toEqual([]);
    expect(d.buttonLabels()).toEqual(["始める", "あとで", "やめる"]);
  });

  it("explains the service role, fictional status, privacy and expiry before starting", () => {
    const d = new Driver(pinned);
    const text = d.lastText();
    expect(text).toContain("【開発用】これは架空の手続きです");
    expect(text).toContain("公式の窓口ではありません");
    expect(text).toContain("申請はしません");
    expect(text).toContain("ご家族には自動で届きません");
    expect(text).toContain("2026年12月3日 10:00 に消えます");
    expect(text).toContain("https://example.invalid/choice");
  });

  it("does not ask procedure questions before consent", () => {
    const d = new Driver(pinned);
    expect(d.lastText()).not.toContain("どなたですか");
  });

  it("records L0 only when the user explicitly starts", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    expect(d.records()).toEqual(["l0_started"]);
    expect(d.state.status).toBe("asking");
    expect(d.state.currentFieldId).toBe("who");
    expect(d.lastText()).toContain("窓口に行くのは、どなたですか？");
  });

  it("lets the user decline without penalty", () => {
    const d = new Driver(pinned);
    d.tap("やめる");
    expect(d.state.status).toBe("cancelled");
    expect(d.records()).toEqual(["consent_declined"]);
  });

  it("lets the user postpone and come back to the consent screen", () => {
    const d = new Driver(pinned);
    d.tap("あとで");
    expect(d.state.status).toBe("paused");
    expect(d.records()).toEqual(["consent_later"]);
    d.tap("続ける");
    expect(d.state.status).toBe("awaiting_consent");
    d.text("はじめる");
    expect(d.state.status).toBe("asking");
  });
});

describe("asking questions", () => {
  it("asks only applicable questions, one at a time", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("本人");
    expect(d.state.currentFieldId).toBe("card"); // 代理人の質問は飛ばす
    d.tap("はい");
    expect(d.state.status).toBe("reviewing");
    expect(d.lastText()).toContain("・窓口に行く人：本人");
    expect(d.lastText()).not.toContain("同じ世帯");
  });

  it("asks the follow-up only for an agent", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("代理人");
    expect(d.state.currentFieldId).toBe("same_household");
  });

  it("accepts the option label typed as text", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.text(" 代理人 ");
    expect(d.state.answers).toEqual({ who: { kind: "value", value: "agent" } });
  });

  it("updates the progress estimate after a branch", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    expect(d.lastText()).toContain("あと2〜3問ほどです。");
    d.tap("代理人");
    expect(d.lastText()).toContain("あと2問です。");
    d.tap("はい");
    expect(d.lastText()).toContain("これが最後の質問です。");
  });

  it("does not understand free text that matches no option", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    const r = d.text("たぶん息子");
    expect(r.outcome).toBe("ignored");
    expect(d.state.answers).toEqual({});
    expect(d.lastText()).toContain("うまく受け取れませんでした");
    expect(d.lastText()).toContain("どなたですか");
  });

  it("rejects values that are not options", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    const r = d.send({ type: "answer", fieldId: "who", value: "parent", revision: d.state.revision });
    expect(r.outcome).toBe("rejected");
    expect(d.state.answers).toEqual({});
  });
});

describe("stale and out-of-order events", () => {
  it("ignores an old button instead of answering the current question", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    const oldYes = d.button("本人")!;
    d.tap("代理人");
    const before = d.state;
    const r = d.send(oldYes);
    expect(r.outcome).toBe("ignored");
    expect(r.reason).toBe("stale_revision");
    expect(d.state).toEqual(before);
    expect(d.lastText()).toContain("前の質問のボタンです");
  });

  it("applies a duplicated postback only once", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    const tapAgent = d.button("代理人")!;
    d.send(tapAgent);
    const afterFirst = d.state;
    const r = d.send(tapAgent);
    expect(r.outcome).toBe("ignored");
    expect(d.state).toEqual(afterFirst);
  });

  it("ignores an answer for a question that is not being asked", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    const r = d.send({ type: "answer", fieldId: "card", value: true, revision: d.state.revision });
    expect(r.outcome).toBe("ignored");
  });
});

describe("pause, stop and expiry", () => {
  it("pauses without extending the expiry, then resumes at the same question", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("代理人");
    const expiresAt = d.state.expiresAt;
    d.tap("あとで");
    expect(d.state.status).toBe("paused");
    expect(d.lastText()).toContain("この期限は延びません");
    d.tap("続ける");
    expect(d.state.status).toBe("asking");
    expect(d.state.currentFieldId).toBe("same_household");
    expect(d.state.expiresAt).toBe(expiresAt);
  });

  it("asks for confirmation before stopping and keeps answers if the user continues", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("代理人");
    d.tap("やめる");
    expect(d.state.confirmingStop).toBe(true);
    expect(d.state.status).toBe("asking");
    d.tap("続ける");
    expect(d.state.confirmingStop).toBe(false);
    expect(d.state.answers).toHaveProperty("who");
  });

  it("erases answers when the user stops", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("代理人");
    d.text("やめる");
    d.text("やめる");
    expect(d.state.status).toBe("cancelled");
    expect(d.state.answers).toEqual({});
    expect(d.records()).toEqual(["cancelled"]);
  });

  it("does not accept other answers while confirming a stop", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("やめる");
    const r = d.send({ type: "answer", fieldId: "who", value: "self", revision: d.state.revision });
    expect(r.outcome).toBe("ignored");
    expect(d.state.answers).toEqual({});
  });

  it("expires 24 hours after the session was created and erases answers", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("代理人");
    d.now = T0 + DEFAULT_TTL_MS - MINUTE; // 次の send で +1分 = ちょうど期限
    const r = d.tap("はい");
    expect(r.reason).toBe("expired");
    expect(d.state.status).toBe("expired");
    expect(d.state.answers).toEqual({});
    expect(d.lastText()).toContain("期限が過ぎた");
  });

  it("cannot be resumed after expiry, cancellation or revocation", () => {
    for (const end of ["expire", "cancel", "revoke"] as const) {
      const d = new Driver(pinned, { ttlMs: 10 * MINUTE });
      d.tap("始める");
      if (end === "expire") {
        d.now += 20 * MINUTE;
        d.text("本人");
      } else if (end === "cancel") {
        d.tap("やめる");
        d.tap("やめる");
      } else {
        d.send({ type: "guide_revoked" });
      }
      const r = d.send({ type: "command", command: "resume", revision: d.state.revision });
      expect(r.outcome, end).toBe("rejected");
    }
  });

  it("blocks the session when the guide is revoked", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.send({ type: "guide_revoked" });
    expect(d.state.status).toBe("blocked");
    expect(d.records()).toEqual(["blocked"]);
    expect(d.lastText()).toContain("メモは作れません");
  });
});

describe("version pinning and determinism", () => {
  it("rejects events evaluated against a different guide version", () => {
    const { state } = startSession(pinned, { sessionId: "s", now: T0 });
    const v2 = pin(choiceGuide(), 2);
    const r = step(v2, state, { type: "consent", choice: "start", revision: state.revision }, { now: T0 });
    expect(r.outcome).toBe("rejected");
    expect(r.reason).toBe("guide_version_mismatch");
  });

  it("produces the same states and outputs for the same inputs", () => {
    const run = () => {
      const d = new Driver(pinned);
      const trace: unknown[] = [];
      const script: Array<(d: Driver) => unknown> = [
        (x) => x.tap("始める"),
        (x) => x.tap("代理人"),
        (x) => x.text("いいえ"),
        (x) => x.tap("あとで"),
        (x) => x.tap("続ける"),
        (x) => x.tap("はい"),
        (x) => x.tap("はい"),
      ];
      for (const s of script) trace.push(s(d));
      return trace;
    };
    expect(run()).toEqual(run());
  });

  it("does not mutate the input state", () => {
    const { state } = startSession(pinned, { sessionId: "s", now: T0 });
    const frozen = structuredClone(state);
    const e: SessionEvent = { type: "consent", choice: "start", revision: state.revision };
    step(pinned, state, e, { now: T0 + MINUTE });
    expect(state).toEqual(frozen);
  });

  it("completes L1 only after the user confirms the review", () => {
    const d = new Driver(pinned);
    d.tap("始める");
    d.tap("本人");
    d.tap("いいえ");
    expect(d.state.status).toBe("reviewing");
    expect(d.records()).toEqual([]);
    d.tap("はい");
    expect(d.state.status).toBe("completed");
    expect(d.records()).toEqual(["l1_completed", "memo_generated"]);
  });
});
