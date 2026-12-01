import type { AnswerValue, Field } from "@silver-guide/schema";
import { answeredFields, remainingRange } from "./evaluate.ts";
import { formatDateTimeJst, formatIsoDate, formatValue, truncateLabel } from "./format.ts";
import type { ActionEvent, OutputIntent, PinnedGuide, QuickReply, SessionState } from "./types.ts";

type Message = Extract<OutputIntent, { kind: "message" }>;

const message = (lines: string[], quickReplies: QuickReply[] = []): Message => ({
  kind: "message",
  text: lines.filter((l) => l.length > 0).join("\n"),
  quickReplies,
});

export const qr = (label: string, action: ActionEvent): QuickReply => ({ label: truncateLabel(label), action });

const FICTIONAL_NOTICE = "【開発用】これは架空の手続きです。実際の手続きには使えません。";

export function intro(pinned: PinnedGuide, s: SessionState): Message {
  const { guide } = pinned;
  const source = guide.sources[0]!;
  const rev = s.revision;
  return message(
    [
      guide.fictional ? FICTIONAL_NOTICE : "",
      "こんにちは。Silver Guideです。",
      `「${guide.plainTitle}」の準備を、一緒に確認します。`,
      `正式な名前：${guide.title}`,
      "",
      "・Silver Guideは、役所の公式の窓口ではありません。",
      "・申請はしません。窓口に持っていくメモを作ります。",
      "・答えは、ご家族には自動で届きません。",
      `・答えは ${formatDateTimeJst(s.expiresAt)} に消えます。`,
      "",
      `もとの情報：${source.title}`,
      `${source.url}（${formatIsoDate(source.checkedOn)}に確認）`,
      "",
      "始めますか？",
    ],
    [
      qr("始める", { type: "consent", choice: "start", revision: rev }),
      qr("あとで", { type: "consent", choice: "later", revision: rev }),
      qr("やめる", { type: "consent", choice: "stop", revision: rev }),
    ],
  );
}

export function progressLine(pinned: PinnedGuide, s: SessionState): string {
  const { min, max } = remainingRange(pinned.guide, s.answers);
  if (max <= 1) return "これが最後の質問です。";
  if (min === max) return `あと${min}問です。`;
  return `あと${min}〜${max}問ほどです。`;
}

/** 質問に共通して付けるボタン（あとで・やめる）。 */
export function commonReplies(s: SessionState): QuickReply[] {
  return [
    qr("あとで", { type: "command", command: "later", revision: s.revision }),
    qr("やめる", { type: "command", command: "stop", revision: s.revision }),
  ];
}

export function answerReplies(field: Field, s: SessionState): QuickReply[] {
  const rev = s.revision;
  switch (field.input.type) {
    case "choice":
      return field.input.options.map((o) =>
        qr(o.label, { type: "answer", fieldId: field.id, value: o.value, revision: rev }),
      );
    case "boolean":
      return [
        qr("はい", { type: "answer", fieldId: field.id, value: true, revision: rev }),
        qr("いいえ", { type: "answer", fieldId: field.id, value: false, revision: rev }),
      ];
    default:
      return [];
  }
}

export function inputHint(field: Field): string {
  const input = field.input;
  switch (input.type) {
    case "date":
      return "例：2026年12月20日 のように送ってください。";
    case "number":
      return `数字で送ってください（${input.min}〜${input.max}${input.unit}）。`;
    case "text":
      return "文字で送ってください。";
    default:
      return "";
  }
}

export function question(pinned: PinnedGuide, s: SessionState, field: Field): Message {
  return message(
    [progressLine(pinned, s), field.question, inputHint(field)],
    [...answerReplies(field, s), ...commonReplies(s)],
  );
}

export function echo(field: Field, s: SessionState, value: AnswerValue): Message {
  return message(
    [`「${formatValue(field, value)}」でよいですか？`],
    [
      qr("はい", { type: "confirm", answer: "yes", revision: s.revision }),
      qr("直す", { type: "confirm", answer: "no", revision: s.revision }),
      ...commonReplies(s),
    ],
  );
}

export function chooseCandidate(field: Field, s: SessionState, candidates: AnswerValue[]): Message {
  return message(
    ["どれですか？", "違うときは、もう一度送ってください。"],
    [
      ...candidates.map((v) =>
        qr(formatValue(field, v), { type: "answer", fieldId: field.id, value: v, revision: s.revision }),
      ),
      ...commonReplies(s),
    ],
  );
}

export function retry(field: Field): Message {
  return message(["すみません、うまく読み取れませんでした。", inputHint(field)]);
}

export function askAgain(): Message {
  return message(["わかりました。もう一度教えてください。"]);
}

export function reviewLines(pinned: PinnedGuide, s: SessionState): string[] {
  return answeredFields(pinned.guide, s.answers).map(({ field, record }) => {
    return `・${field.label}：${formatValue(field, record.value)}`;
  });
}

export function review(pinned: PinnedGuide, s: SessionState): Message {
  return message(
    ["ここまでの答えです。", ...reviewLines(pinned, s), "", "この内容でよいですか？"],
    [qr("はい", { type: "review", answer: "ok", revision: s.revision }), ...commonReplies(s)],
  );
}

export function completed(): Message {
  return message(["確認できました。ありがとうございました。"]);
}

export function paused(s: SessionState): Message {
  return message(
    [
      "お休みしますね。",
      `${formatDateTimeJst(s.expiresAt)} までなら、続きから始められます。`,
      "お休みしても、この期限は延びません。",
    ],
    [
      qr("続ける", { type: "command", command: "resume", revision: s.revision }),
      qr("やめる", { type: "command", command: "stop", revision: s.revision }),
    ],
  );
}

export function stopConfirm(s: SessionState): Message {
  return message(
    ["ここでやめますか？", "これまでの答えは消えます。"],
    [
      qr("やめる", { type: "command", command: "stop_confirm", revision: s.revision }),
      qr("続ける", { type: "command", command: "stop_cancel", revision: s.revision }),
    ],
  );
}

export function cancelled(): Message {
  return message(["やめました。答えは消しました。", "また始めるときは、届いたリンクから開いてください。"]);
}

export function declined(): Message {
  return message(["わかりました。始めずに終わります。", "また始めるときは、届いたリンクから開いてください。"]);
}

export function expired(): Message {
  return message([
    "保存の期限が過ぎたので、答えを消しました。",
    "もう一度始めるときは、届いたリンクから開いてください。",
  ]);
}

export function blocked(pinned: PinnedGuide): Message {
  const source = pinned.guide.sources[0]!;
  return message([
    "このガイドは、内容を確かめるため止めています。",
    "メモは作れません。",
    `もとのページ：${source.url}`,
  ]);
}

export function stale(): Message {
  return message(["前の質問のボタンです。今の質問に答えてください。"]);
}

export function notUnderstood(): Message {
  return message(["すみません、うまく受け取れませんでした。"]);
}
