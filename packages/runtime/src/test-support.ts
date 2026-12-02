// 試験専用のヘルパー（index.ts からは公開しない）。
import type { GuideDefinition } from "@silver-guide/schema";
import { startSession, step } from "./engine.ts";
import type { ActionEvent, OutputIntent, PinnedGuide, SessionEvent, SessionState, StepResult } from "./types.ts";

export const T0 = Date.UTC(2026, 11, 2, 1, 0, 0); // 2026-12-02 10:00 JST
export const MINUTE = 60_000;

export const pin = (guide: GuideDefinition, version = 1): PinnedGuide => ({
  guide,
  version,
  contentHash: `hash-${guide.guideId}-v${version}`,
});

const ev = [{ sourceId: "src", quote: "原文" }];

/** 選択式だけの小さな架空ガイド。代理人のときだけ追加の質問がある。 */
export const choiceGuide = (): GuideDefinition => ({
  schemaVersion: 1,
  guideId: "dev_choice",
  title: "選択式の試験手続き（架空）",
  plainTitle: "試験の手続き（架空）",
  summary: "試験用",
  fictional: true,
  sources: [
    {
      id: "src",
      title: "架空ページ",
      url: "https://example.invalid/choice",
      kind: "form",
      fetchedAt: "2026-12-02T10:00:00+09:00",
      checkedOn: "2026-12-02",
      snapshotSha256: "0".repeat(64),
    },
  ],
  fields: [
    {
      id: "who",
      label: "窓口に行く人",
      question: "窓口に行くのは、どなたですか？",
      input: {
        type: "choice",
        options: [
          { value: "self", label: "本人" },
          { value: "agent", label: "代理人" },
        ],
      },
      required: true,
      personal: false,
      evidence: ev,
    },
    {
      id: "same_household",
      label: "同じ世帯かどうか",
      question: "代理人は、同じ世帯の人ですか？",
      input: { type: "boolean" },
      required: true,
      appliesWhen: { op: "eq", field: "who", value: "agent" },
      personal: false,
      evidence: ev,
    },
    {
      id: "card",
      label: "カードの有無",
      question: "カードを持っていますか？",
      input: { type: "boolean" },
      required: false,
      personal: false,
      evidence: ev,
    },
  ],
  documents: [],
  nextActions: [],
  terms: [],
  contacts: [],
  unresolved: [],
});

/** 1セッションをイベント列で進める小さな試験用ドライバー。 */
export class Driver {
  state: SessionState;
  last: StepResult | null = null;
  outputs: OutputIntent[];
  now: number;

  constructor(
    readonly pinned: PinnedGuide,
    options: { now?: number; ttlMs?: number } = {},
  ) {
    this.now = options.now ?? T0;
    const started = startSession(pinned, {
      sessionId: "s1",
      now: this.now,
      ...(options.ttlMs !== undefined ? { ttlMs: options.ttlMs } : {}),
    });
    this.state = started.state;
    this.outputs = started.outputs;
  }

  send(event: SessionEvent): StepResult {
    this.now += MINUTE;
    const r = step(this.pinned, this.state, event, { now: this.now });
    this.last = r;
    this.state = r.state;
    this.outputs = r.outputs;
    return r;
  }

  text(text: string): StepResult {
    return this.send({ type: "text", text });
  }

  /** 直前のメッセージから、ラベルが一致するボタンを押す。 */
  tap(label: string): StepResult {
    const action = this.button(label);
    if (!action) throw new Error(`no button "${label}" in: ${this.buttonLabels().join(", ")}`);
    return this.send(action);
  }

  button(label: string): ActionEvent | undefined {
    for (const o of this.outputs) {
      if (o.kind !== "message") continue;
      const hit = o.quickReplies.find((q) => q.label === label);
      if (hit) return hit.action;
    }
    return undefined;
  }

  buttonLabels(): string[] {
    return this.outputs.flatMap((o) => (o.kind === "message" ? o.quickReplies.map((q) => q.label) : []));
  }

  lastText(): string {
    return this.outputs
      .filter((o): o is Extract<OutputIntent, { kind: "message" }> => o.kind === "message")
      .map((o) => o.text)
      .join("\n---\n");
  }

  records(): string[] {
    return this.outputs.flatMap((o) => (o.kind === "record" ? [o.name] : []));
  }
}
