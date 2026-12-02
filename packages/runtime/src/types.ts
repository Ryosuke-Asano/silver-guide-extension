import type { AnswerValue, GuideDefinition } from "@silver-guide/schema";
import type { SessionDocument } from "./documents.ts";
import type { InterpretationResult } from "./interpret.ts";

/** セッションが固定する承認済みガイドの版。 */
export interface PinnedGuide {
  guide: GuideDefinition;
  version: number;
  contentHash: string;
}

export type SessionStatus =
  | "awaiting_consent"
  | "asking"
  /** 自由文の解釈候補を復唱し、本人の確認を待っている */
  | "confirming"
  | "reviewing"
  | "completed"
  | "paused"
  | "cancelled"
  | "blocked"
  | "expired";

/** これ以上イベントを受け付けない状態。 */
export const TERMINAL_STATUSES: readonly SessionStatus[] = ["cancelled", "blocked", "expired"];

/** 確定した値、または本人が「わからない」と答えたこと。不明を値で埋めない。 */
export type AnswerRecord = { kind: "value"; value: AnswerValue } | { kind: "unknown" };

export interface SessionState {
  sessionId: string;
  guideId: string;
  guideVersion: number;
  contentHash: string;
  status: SessionStatus;
  /** epoch ms。期限は作成時刻から数え、保留しても延びない（D-01 初期案）。 */
  createdAt: number;
  expiresAt: number;
  /** 受理した状態変化ごとに増える。ボタンはこの値を持ち、古いボタンを判別する。 */
  revision: number;
  /** 確定した回答。非該当になった回答は残さない。 */
  answers: Readonly<Record<string, AnswerRecord>>;
  currentFieldId: string | null;
  /** 復唱中の未確定の値。確定済みの回答とは分けて持つ。 */
  pending: { fieldId: string; value: AnswerValue } | null;
  /** 訂正のために聞き直している項目。 */
  correctingFieldId: string | null;
  pausedFrom: SessionStatus | null;
  confirmingStop: boolean;
  /** 初出の説明を済ませた用語ID。 */
  explainedTerms: readonly string[];
  /** 「わからない」の前に補足説明を見せた項目ID。 */
  helpShownFor: readonly string[];
  /** 最後に作った L2 メモの版（0 は未作成）。 */
  memoVersion: number;
  /** 最後に作った確認リストの版（0 は未作成）。 */
  followupVersion: number;
  /** 最新のメモについて、本人が「保存した」と答えたか（D-03）。 */
  l2SelfConfirmed: boolean;
}

export type Command = "later" | "resume" | "stop" | "stop_confirm" | "stop_cancel" | "back" | "fix_menu" | "help" | "unknown" | "unknown_confirm" | "followup";

/** ボタン（postback）から届くイベント。revision で古いボタンを弾く。 */
export type ActionEvent =
  | { type: "consent"; choice: "start" | "later" | "stop"; revision: number }
  | { type: "answer"; fieldId: string; value: AnswerValue; revision: number }
  | { type: "confirm"; answer: "yes" | "no"; revision: number }
  | { type: "command"; command: Command; revision: number }
  /** 回答済みの項目を選んで直す。 */
  | { type: "correct"; fieldId: string; revision: number }
  | { type: "review"; answer: "ok"; revision: number }
  /** メモを保存できたかの本人の申告（D-03）。 */
  | { type: "saved"; answer: "saved" | "not_yet"; revision: number };

export type SessionEvent =
  | ActionEvent
  /** 本人が送った文字。 */
  | {
      type: "text";
      text: string;
      /** 呼び出し側の解釈器（LLM 等）の結果。なければ規則ベースの解釈器を使う。 */
      interpretation?: InterpretationResult;
    }
  /** 運営側がガイドを失効させた。 */
  | { type: "guide_revoked" };

export interface QuickReply {
  label: string;
  action: ActionEvent;
}

/** 計測・監査用の記録。回答本文や本人IDは含めない。 */
export type RecordName =
  | "l0_started"
  | "consent_later"
  | "consent_declined"
  | "paused"
  | "resumed"
  | "cancelled"
  | "expired"
  | "blocked"
  | "l1_completed"
  /** 完了後に訂正が始まり、完了状態を取り消した。 */
  | "completion_reopened"
  /** 本人が説明を求めた（援助要請の計測用）。 */
  | "help_requested"
  | "answered_unknown"
  | "memo_generated"
  /** 訂正で既存のメモが古くなった。 */
  | "memo_invalidated"
  | "followup_list_generated"
  /** 本人がメモを保存したと申告した。研究上の L2 は観察とGS照合も要る（D-03）。 */
  | "l2_self_confirmed";

export type OutputIntent =
  | { kind: "message"; text: string; quickReplies: QuickReply[] }
  | { kind: "record"; name: RecordName }
  | { kind: "document"; document: SessionDocument };

export interface StepResult {
  state: SessionState;
  outputs: OutputIntent[];
  /** applied：状態が変わった／ignored：変化なし（古いボタン等）／rejected：受け付けない */
  outcome: "applied" | "ignored" | "rejected";
  reason: string | null;
}

export interface StepContext {
  /** 現在時刻（epoch ms）。Runtime は時計を直接読まない。 */
  now: number;
}
