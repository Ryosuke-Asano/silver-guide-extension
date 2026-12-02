import type { AnswerValue, Field } from "@silver-guide/schema";
import { answeredFields, nextField, pruneInapplicable, unresolvedRequired } from "./evaluate.ts";
import { normalizeInput } from "./format.ts";
import { buildFollowupList, buildMemo } from "./documents.ts";
import { interpretBasic, validateCandidate, type InterpretationResult } from "./interpret.ts";
import * as msg from "./messages.ts";
import {
  TERMINAL_STATUSES,
  type ActionEvent,
  type AnswerRecord,
  type Command,
  type OutputIntent,
  type PinnedGuide,
  type RecordName,
  type SessionEvent,
  type SessionState,
  type StepContext,
  type StepResult,
} from "./types.ts";

export const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

export interface StartOptions {
  /** 本人の識別子とは切り離した内部ID。 */
  sessionId: string;
  now: number;
  ttlMs?: number;
}

/**
 * 有効な開始コードを受け取ったときに呼ぶ。この時点では同意前（L0ではない）。
 */
export function startSession(pinned: PinnedGuide, options: StartOptions): { state: SessionState; outputs: OutputIntent[] } {
  const state: SessionState = {
    sessionId: options.sessionId,
    guideId: pinned.guide.guideId,
    guideVersion: pinned.version,
    contentHash: pinned.contentHash,
    status: "awaiting_consent",
    createdAt: options.now,
    expiresAt: options.now + (options.ttlMs ?? DEFAULT_TTL_MS),
    revision: 1,
    answers: {},
    currentFieldId: null,
    pending: null,
    correctingFieldId: null,
    pausedFrom: null,
    confirmingStop: false,
    explainedTerms: [],
    helpShownFor: [],
    memoVersion: 0,
    followupVersion: 0,
    l2SelfConfirmed: false,
  };
  return { state, outputs: [msg.intro(pinned, state)] };
}

/**
 * 純粋な状態遷移。同じ pinned・state・event・ctx からは常に同じ結果になる。
 * 時刻・ID・LLM・DB・LINE送信は呼び出し側が扱う。
 */
export function step(pinned: PinnedGuide, state: SessionState, event: SessionEvent, ctx: StepContext): StepResult {
  if (
    state.guideId !== pinned.guide.guideId ||
    state.guideVersion !== pinned.version ||
    state.contentHash !== pinned.contentHash
  ) {
    return result(state, [], "rejected", "guide_version_mismatch");
  }
  if (TERMINAL_STATUSES.includes(state.status)) {
    return result(state, terminalPrompt(pinned, state), "rejected", `session_${state.status}`);
  }
  if (ctx.now >= state.expiresAt) {
    const next = erase(bump(state), "expired");
    return result(next, [record("expired"), msg.expired()], "applied", "expired");
  }
  if (event.type === "guide_revoked") {
    const next = erase(bump(state), "blocked");
    return result(next, [record("blocked"), msg.blocked(pinned)], "applied", "guide_revoked");
  }
  if (event.type === "text") return handleText(pinned, state, event.text, event.interpretation ?? null, ctx.now);
  if (event.revision !== state.revision) {
    return result(state, [msg.stale(), ...prompt(pinned, state)], "ignored", "stale_revision");
  }
  return handleAction(pinned, state, event, ctx.now);
}

/** 今の状態で本人に見せる案内を作り直す（古いボタンへの応答や再開時に使う）。 */
export function prompt(pinned: PinnedGuide, s: SessionState): OutputIntent[] {
  if (s.confirmingStop) return [msg.stopConfirm(s)];
  switch (s.status) {
    case "awaiting_consent":
      return [msg.intro(pinned, s)];
    case "asking": {
      const field = currentField(pinned, s);
      return field ? [msg.question(pinned, s, field)] : [];
    }
    case "confirming": {
      const field = currentField(pinned, s);
      return field && s.pending ? [msg.echo(field, s, s.pending.value)] : [];
    }
    case "reviewing":
      return [msg.review(pinned, s)];
    case "completed":
      return [msg.completed(s)];
    case "paused":
      return [msg.paused(s)];
    default:
      return terminalPrompt(pinned, s);
  }
}

// ---------------------------------------------------------------------------

function handleAction(pinned: PinnedGuide, s: SessionState, e: ActionEvent, now: number): StepResult {
  if (s.confirmingStop && !(e.type === "command" && (e.command === "stop_confirm" || e.command === "stop_cancel"))) {
    return result(s, prompt(pinned, s), "ignored", "confirming_stop");
  }
  switch (e.type) {
    case "consent":
      return handleConsent(pinned, s, e.choice);
    case "answer": {
      if ((s.status !== "asking" && s.status !== "confirming") || e.fieldId !== s.currentFieldId) {
        return result(s, [msg.stale(), ...prompt(pinned, s)], "ignored", "not_current_question");
      }
      const field = currentField(pinned, s)!;
      const value = validateCandidate(field, e.value);
      if (value === null) return result(s, prompt(pinned, s), "rejected", "invalid_value");
      return commitAnswer(pinned, s, field, value);
    }
    case "confirm": {
      const field = currentField(pinned, s);
      if (s.status !== "confirming" || !s.pending || !field) {
        return result(s, prompt(pinned, s), "ignored", "nothing_to_confirm");
      }
      if (e.answer === "yes") return commitAnswer(pinned, s, field, s.pending.value);
      const next: SessionState = { ...bump(s), status: "asking", pending: null };
      return result(next, [msg.askAgain(), msg.question(pinned, next, field)], "applied", null);
    }
    case "command":
      return handleCommand(pinned, s, e.command, now);
    case "review": {
      if (s.status !== "reviewing") return result(s, prompt(pinned, s), "ignored", "not_reviewing");
      if (unresolvedRequired(pinned.guide, s.answers).length > 0) {
        return result(s, prompt(pinned, s), "rejected", "unresolved_required");
      }
      const memoVersion = s.memoVersion + 1;
      const next: SessionState = { ...bump(s), status: "completed", memoVersion, l2SelfConfirmed: false };
      const memo = buildMemo(pinned, next, now, memoVersion);
      return result(
        next,
        [record("l1_completed"), { kind: "document", document: memo }, record("memo_generated"), msg.completed(next)],
        "applied",
        null,
      );
    }
    case "saved": {
      if (s.status !== "completed") return result(s, prompt(pinned, s), "ignored", "not_completed");
      if (e.answer === "not_yet") return result(s, [msg.notYetSaved(s)], "ignored", "not_yet_saved");
      if (s.l2SelfConfirmed) return result(s, prompt(pinned, s), "ignored", "already_confirmed");
      const next: SessionState = { ...bump(s), l2SelfConfirmed: true };
      return result(next, [record("l2_self_confirmed"), msg.completed(next)], "applied", null);
    }
    case "correct":
      return startCorrection(pinned, s, e.fieldId);
  }
}

function handleConsent(pinned: PinnedGuide, s: SessionState, choice: "start" | "later" | "stop"): StepResult {
  if (s.status !== "awaiting_consent") return result(s, prompt(pinned, s), "ignored", "not_awaiting_consent");
  switch (choice) {
    case "start": {
      const advanced = advance(pinned, bump(s));
      return result(advanced.state, [record("l0_started"), ...advanced.outputs], "applied", null);
    }
    case "later": {
      const next = { ...bump(s), status: "paused" as const, pausedFrom: s.status };
      return result(next, [record("consent_later"), msg.paused(next)], "applied", null);
    }
    case "stop": {
      const next = erase(bump(s), "cancelled");
      return result(next, [record("consent_declined"), msg.declined()], "applied", null);
    }
  }
}

function handleCommand(pinned: PinnedGuide, s: SessionState, command: Command, now: number): StepResult {
  switch (command) {
    case "later": {
      if (!["asking", "confirming", "reviewing", "awaiting_consent"].includes(s.status)) {
        return result(s, prompt(pinned, s), "ignored", "cannot_pause");
      }
      const next = { ...bump(s), status: "paused" as const, pausedFrom: s.status };
      return result(next, [record("paused"), msg.paused(next)], "applied", null);
    }
    case "resume": {
      if (s.status !== "paused" || s.pausedFrom === null) return result(s, prompt(pinned, s), "ignored", "not_paused");
      const next = { ...bump(s), status: s.pausedFrom, pausedFrom: null };
      return result(next, [record("resumed"), ...prompt(pinned, next)], "applied", null);
    }
    case "stop": {
      if (Object.keys(s.answers).length === 0 && s.status === "awaiting_consent") {
        const next = erase(bump(s), "cancelled");
        return result(next, [record("consent_declined"), msg.declined()], "applied", null);
      }
      const next = { ...bump(s), confirmingStop: true };
      return result(next, [msg.stopConfirm(next)], "applied", null);
    }
    case "stop_confirm": {
      if (!s.confirmingStop) return result(s, prompt(pinned, s), "ignored", "not_confirming_stop");
      const next = erase(bump(s), "cancelled");
      return result(next, [record("cancelled"), msg.cancelled()], "applied", null);
    }
    case "stop_cancel": {
      if (!s.confirmingStop) return result(s, prompt(pinned, s), "ignored", "not_confirming_stop");
      const next = { ...bump(s), confirmingStop: false };
      return result(next, prompt(pinned, next), "applied", null);
    }
    case "back":
      return goBack(pinned, s);
    case "followup": {
      if (s.status !== "reviewing" || unresolvedRequired(pinned.guide, s.answers).length === 0) {
        return result(s, prompt(pinned, s), "ignored", "nothing_to_follow_up");
      }
      const followupVersion = s.followupVersion + 1;
      const next: SessionState = { ...bump(s), followupVersion };
      const list = buildFollowupList(pinned, next, now, followupVersion);
      return result(
        next,
        [{ kind: "document", document: list }, record("followup_list_generated"), msg.followupDelivered(next)],
        "applied",
        null,
      );
    }
    case "help": {
      const field = currentField(pinned, s);
      if ((s.status !== "asking" && s.status !== "confirming") || !field) {
        return result(s, prompt(pinned, s), "ignored", "no_question");
      }
      return result(s, [record("help_requested"), msg.help(pinned, field), ...prompt(pinned, s)], "ignored", "help_shown");
    }
    case "unknown":
    case "unknown_confirm": {
      const field = currentField(pinned, s);
      if ((s.status !== "asking" && s.status !== "confirming") || !field) {
        return result(s, prompt(pinned, s), "ignored", "no_question");
      }
      if (command === "unknown" && field.help !== undefined && !s.helpShownFor.includes(field.id)) {
        const next: SessionState = {
          ...bump(s),
          status: "asking",
          pending: null,
          helpShownFor: [...s.helpShownFor, field.id],
        };
        return result(next, [record("help_requested"), msg.helpBeforeUnknown(pinned, next, field)], "applied", null);
      }
      const committed = commitRecord(pinned, s, field, { kind: "unknown" });
      return result(
        committed.state,
        [record("answered_unknown"), msg.unknownNoted(field), ...committed.outputs],
        "applied",
        null,
      );
    }
    case "fix_menu": {
      if (s.status !== "reviewing" && s.status !== "completed") {
        return result(s, prompt(pinned, s), "ignored", "nothing_to_fix");
      }
      return result(s, [msg.fixMenu(pinned, s)], "ignored", "fix_menu_shown");
    }
  }
}

/**
 * 回答済みの項目を聞き直す。完了後の訂正では完了状態を取り消し、最終確認をやり直させる。
 * 新しい回答が確定すると、依存する回答・必要書類・完了状態を再評価する（commitAnswer）。
 */
function startCorrection(pinned: PinnedGuide, s: SessionState, fieldId: string): StepResult {
  if (!["asking", "confirming", "reviewing", "completed"].includes(s.status)) {
    return result(s, prompt(pinned, s), "ignored", "cannot_correct_now");
  }
  const target = answeredFields(pinned.guide, s.answers).find(({ field }) => field.id === fieldId);
  if (!target) return result(s, prompt(pinned, s), "rejected", "not_an_answered_field");
  const next: SessionState = {
    ...bump(s),
    status: "asking",
    currentFieldId: fieldId,
    correctingFieldId: fieldId,
    pending: null,
    l2SelfConfirmed: false,
  };
  const outputs: OutputIntent[] =
    s.status === "completed"
      ? [record("completion_reopened"), ...(s.memoVersion > 0 ? [record("memo_invalidated")] : []), msg.reopened(s)]
      : [];
  const asked = ask(pinned, next, target.field);
  return result(asked.state, [...outputs, ...asked.outputs], "applied", null);
}

/** 「戻る」：一つ前の回答済み項目を聞き直す。復唱中なら候補を捨てて聞き直す。 */
function goBack(pinned: PinnedGuide, s: SessionState): StepResult {
  const field = currentField(pinned, s);
  if (s.status === "confirming" && field) {
    const next: SessionState = { ...bump(s), status: "asking", pending: null };
    return result(next, [msg.askAgain(), msg.question(pinned, next, field)], "applied", null);
  }
  if (s.status !== "asking" && s.status !== "reviewing") return result(s, prompt(pinned, s), "ignored", "cannot_go_back");
  const order = pinned.guide.fields.map((f) => f.id);
  const limit = s.status === "asking" && s.currentFieldId ? order.indexOf(s.currentFieldId) : order.length;
  const previous = answeredFields(pinned.guide, s.answers)
    .filter(({ field: f }) => order.indexOf(f.id) < limit)
    .at(-1);
  if (!previous) return result(s, prompt(pinned, s), "ignored", "no_previous_question");
  return startCorrection(pinned, s, previous.field.id);
}

/** 文字で送られた操作語を、今の状態に合うボタン操作へ読み替える。 */
function textToAction(s: SessionState, text: string): ActionEvent | null {
  const rev = s.revision;
  const word = WORDS[text];
  if (!word) return null;
  if (s.confirmingStop) {
    if (word === "stop") return { type: "command", command: "stop_confirm", revision: rev };
    if (word === "resume" || word === "no") return { type: "command", command: "stop_cancel", revision: rev };
    return null;
  }
  switch (s.status) {
    case "awaiting_consent":
      if (word === "start" || word === "yes") return { type: "consent", choice: "start", revision: rev };
      if (word === "later") return { type: "consent", choice: "later", revision: rev };
      if (word === "stop") return { type: "consent", choice: "stop", revision: rev };
      return null;
    case "paused":
      if (word === "resume" || word === "start") return { type: "command", command: "resume", revision: rev };
      if (word === "stop") return { type: "command", command: "stop", revision: rev };
      return null;
    case "confirming":
      if (word === "yes") return { type: "confirm", answer: "yes", revision: rev };
      if (word === "no" || word === "fix") return { type: "confirm", answer: "no", revision: rev };
      break;
    case "reviewing":
    case "completed":
      if (word === "yes" && s.status === "reviewing") return { type: "review", answer: "ok", revision: rev };
      if (word === "saved" && s.status === "completed") return { type: "saved", answer: "saved", revision: rev };
      if (word === "not_yet" && s.status === "completed") return { type: "saved", answer: "not_yet", revision: rev };
      if (word === "fix") return { type: "command", command: "fix_menu", revision: rev };
      break;
    default:
      break;
  }
  if (word === "back") return { type: "command", command: "back", revision: rev };
  if (word === "unknown") return { type: "command", command: "unknown", revision: rev };
  if (word === "help") return { type: "command", command: "help", revision: rev };
  if (word === "later") return { type: "command", command: "later", revision: rev };
  if (word === "stop") return { type: "command", command: "stop", revision: rev };
  return null;
}

type Word = "start" | "later" | "stop" | "resume" | "yes" | "no" | "fix" | "back" | "unknown" | "help" | "saved" | "not_yet";
const WORDS: Readonly<Record<string, Word>> = {
  始める: "start",
  はじめる: "start",
  あとで: "later",
  後で: "later",
  やめる: "stop",
  止める: "stop",
  中止: "stop",
  続ける: "resume",
  つづける: "resume",
  再開: "resume",
  はい: "yes",
  いいえ: "no",
  直す: "fix",
  戻る: "back",
  もどる: "back",
  わからない: "unknown",
  分からない: "unknown",
  わかりません: "unknown",
  説明: "help",
  保存した: "saved",
  保存しました: "saved",
  まだ: "not_yet",
  せつめい: "help",
  ヘルプ: "help",
  なおす: "fix",
};

function handleText(
  pinned: PinnedGuide,
  s: SessionState,
  raw: string,
  interpretation: InterpretationResult | null,
  now: number,
): StepResult {
  const text = normalizeInput(raw);
  const action = textToAction(s, text);
  if (action) return handleAction(pinned, s, action, now);

  const field = currentField(pinned, s);
  if ((s.status === "asking" || s.status === "confirming") && !s.confirmingStop && field) {
    if (field.input.type === "choice" || field.input.type === "boolean") {
      const value = matchChoiceText(field, text);
      if (value !== null) return commitAnswer(pinned, s, field, value);
    } else {
      return handleInterpretation(pinned, s, field, interpretation ?? interpretBasic(field, text));
    }
  }
  return result(s, [msg.notUnderstood(), ...prompt(pinned, s)], "ignored", "text_not_understood");
}

/** 解釈候補は型検査し、復唱して本人の確認を待つ。推測で確定しない。 */
function handleInterpretation(
  pinned: PinnedGuide,
  s: SessionState,
  field: Field,
  interpretation: InterpretationResult,
): StepResult {
  const candidates =
    interpretation.kind === "candidate"
      ? [interpretation.value]
      : interpretation.kind === "ambiguous"
        ? interpretation.candidates
        : [];
  const valid = [
    ...new Set(candidates.map((c) => validateCandidate(field, c)).filter((c): c is AnswerValue => c !== null)),
  ];

  if (valid.length === 0) {
    if (s.status === "confirming") {
      const next: SessionState = { ...bump(s), status: "asking", pending: null };
      return result(next, [msg.retry(field), msg.question(pinned, next, field)], "applied", "interpretation_failed");
    }
    return result(s, [msg.retry(field), msg.question(pinned, s, field)], "ignored", "interpretation_failed");
  }
  if (valid.length > 1) {
    const next: SessionState = { ...bump(s), status: "asking", pending: null };
    return result(next, [msg.chooseCandidate(field, next, valid)], "applied", "ambiguous");
  }
  const value = valid[0]!;
  const next: SessionState = { ...bump(s), status: "confirming", pending: { fieldId: field.id, value } };
  return result(next, [msg.echo(field, next, value)], "applied", null);
}

/** 自由文を受け付ける項目（今の質問）。呼び出し側はこれを見て LLM 解釈を行う。 */
export function expectedField(pinned: PinnedGuide, s: SessionState): Field | null {
  return s.status === "asking" || s.status === "confirming" ? currentField(pinned, s) : null;
}

function matchChoiceText(field: Field, text: string): AnswerValue | null {
  const input = field.input;
  if (input.type === "choice") {
    const hit = input.options.find((o) => normalizeInput(o.label) === text || o.value === text);
    return hit ? hit.value : null;
  }
  if (input.type === "boolean") {
    if (text === "はい") return true;
    if (text === "いいえ") return false;
  }
  return null;
}

function commitAnswer(pinned: PinnedGuide, s: SessionState, field: Field, value: AnswerValue): StepResult {
  const committed = commitRecord(pinned, s, field, { kind: "value", value });
  return result(committed.state, committed.outputs, "applied", null);
}

/** 回答を確定し、非該当になった回答を除いて次へ進む。 */
function commitRecord(
  pinned: PinnedGuide,
  s: SessionState,
  field: Field,
  rec: AnswerRecord,
): { state: SessionState; outputs: OutputIntent[] } {
  const answers = pruneInapplicable(pinned.guide, { ...s.answers, [field.id]: rec });
  return advance(pinned, { ...bump(s), answers, pending: null, correctingFieldId: null });
}

/** 質問を出し、初出の用語を説明済みにする。 */
function ask(pinned: PinnedGuide, s: SessionState, field: Field): { state: SessionState; outputs: OutputIntent[] } {
  const output = msg.question(pinned, s, field);
  const fresh = (field.terms ?? []).filter((t) => !s.explainedTerms.includes(t));
  const state = fresh.length > 0 ? { ...s, explainedTerms: [...s.explainedTerms, ...fresh] } : s;
  return { state, outputs: [output] };
}

/** 次の質問へ進む。尋ねる項目がなければ最終確認へ。 */
function advance(pinned: PinnedGuide, s: SessionState): { state: SessionState; outputs: OutputIntent[] } {
  const field = nextField(pinned.guide, s.answers);
  if (field) {
    const next: SessionState = { ...s, status: "asking", currentFieldId: field.id, pending: null };
    return ask(pinned, next, field);
  }
  const next: SessionState = { ...s, status: "reviewing", currentFieldId: null };
  return { state: next, outputs: [msg.review(pinned, next)] };
}

function currentField(pinned: PinnedGuide, s: SessionState): Field | null {
  return pinned.guide.fields.find((f) => f.id === s.currentFieldId) ?? null;
}

function terminalPrompt(pinned: PinnedGuide, s: SessionState): OutputIntent[] {
  switch (s.status) {
    case "expired":
      return [msg.expired()];
    case "blocked":
      return [msg.blocked(pinned)];
    default:
      return [msg.cancelled()];
  }
}

const bump = (s: SessionState): SessionState => ({ ...s, revision: s.revision + 1 });

/** 終了状態へ移し、回答を状態から消す（保存先からの削除は呼び出し側の責務）。 */
const erase = (s: SessionState, status: "cancelled" | "expired" | "blocked"): SessionState => ({
  ...s,
  status,
  answers: {},
  currentFieldId: null,
  pending: null,
  correctingFieldId: null,
  pausedFrom: null,
  confirmingStop: false,
});

const record = (name: RecordName): OutputIntent => ({ kind: "record", name });

const result = (
  state: SessionState,
  outputs: OutputIntent[],
  outcome: StepResult["outcome"],
  reason: string | null,
): StepResult => ({ state, outputs, outcome, reason });
