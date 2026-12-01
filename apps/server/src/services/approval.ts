import { randomInt } from "node:crypto";
import { conditionLeaves, contentHash, validateGuide, type Condition, type ValidationFinding } from "@silver-guide/schema";
import { transaction } from "../db/database.ts";
import type { GuideVersionRow, Store } from "../db/store.ts";

/** 公開コードの文字（紛らわしい 0/1/i/l/o を除く）。 */
const CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
export const newPublicCode = (): string =>
  Array.from({ length: 10 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

export type DecisionResult =
  | { ok: true; row: GuideVersionRow; code: string | null }
  | {
      ok: false;
      reason:
        | "not_found"
        | "not_candidate"
        | "not_published"
        | "missing_actor"
        | "missing_reason"
        | "validation_errors"
        | "hash_mismatch"
        | "fictional_not_allowed";
      findings?: ValidationFinding[];
    };

export interface DecisionContext {
  store: Store;
  now: () => number;
  /** 架空ガイドの公開を許すか（本番では false）。 */
  allowFictional: boolean;
  newCode?: () => string;
}

const actorOf = (by: string | undefined) => {
  const t = (by ?? "").trim();
  return t.length > 0 && t.length <= 50 ? t : null;
};

/** 保存済みスナップショットで検証をやり直す（承認時点の再確認）。 */
export function recheck(store: Store, row: GuideVersionRow) {
  return validateGuide(row.definition, { snapshots: store.snapshots(row.guideId, row.version) });
}

/**
 * 候補を承認して公開する。承認者名・検証・内容ハッシュ・架空かどうかを確認し、
 * 公開コードがなければ発行する。依頼者の操作から呼ばれることはない（CLI専用）。
 */
export async function approve(
  ctx: DecisionContext,
  input: { guideId: string; version: number; by?: string | undefined; note?: string | undefined },
): Promise<DecisionResult> {
  const { store } = ctx;
  const actor = actorOf(input.by);
  if (!actor) return { ok: false, reason: "missing_actor" };
  const row = store.getVersion(input.guideId, input.version);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status !== "candidate") return { ok: false, reason: "not_candidate" };
  if ((row.definition.fictional || row.origin === "fixture") && !ctx.allowFictional) {
    return { ok: false, reason: "fictional_not_allowed" };
  }
  const check = recheck(store, row);
  if (!check.publishable) {
    return { ok: false, reason: "validation_errors", findings: check.findings.filter((f) => f.severity === "error") };
  }
  if ((await contentHash(row.definition)) !== row.contentHash) return { ok: false, reason: "hash_mismatch" };

  const at = ctx.now();
  const code = transaction(store.db, () => {
    store.decideVersion(row.guideId, row.version, "published", actor, at, input.note?.trim() || null);
    if (!store.publicCode(row.guideId)) store.setPublicCode(row.guideId, (ctx.newCode ?? newPublicCode)());
    store.audit("guide_published", at, { guideId: row.guideId, guideVersion: row.version, actor });
    return store.publicCode(row.guideId);
  });
  return { ok: true, row: store.getVersion(row.guideId, row.version)!, code };
}

/** 候補を公開しないと判断する。 */
export function reject(
  ctx: DecisionContext,
  input: { guideId: string; version: number; by?: string | undefined; reason?: string | undefined },
): DecisionResult {
  const { store } = ctx;
  const actor = actorOf(input.by);
  if (!actor) return { ok: false, reason: "missing_actor" };
  const why = input.reason?.trim();
  if (!why) return { ok: false, reason: "missing_reason" };
  const row = store.getVersion(input.guideId, input.version);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status !== "candidate") return { ok: false, reason: "not_candidate" };
  const at = ctx.now();
  transaction(store.db, () => {
    store.decideVersion(row.guideId, row.version, "rejected", actor, at, why);
    store.audit("guide_rejected", at, { guideId: row.guideId, guideVersion: row.version, actor });
  });
  return { ok: true, row: store.getVersion(row.guideId, row.version)!, code: store.publicCode(row.guideId) };
}

/**
 * 公開済みの版を失効させる。以後その版では新規開始できない。
 * 進行中のセッションの停止（blocked）は段階3でセッション保存と合わせて行う。
 */
export function revoke(
  ctx: DecisionContext,
  input: { guideId: string; version: number; by?: string | undefined; reason?: string | undefined },
): DecisionResult {
  const { store } = ctx;
  const actor = actorOf(input.by);
  if (!actor) return { ok: false, reason: "missing_actor" };
  const why = input.reason?.trim();
  if (!why) return { ok: false, reason: "missing_reason" };
  const row = store.getVersion(input.guideId, input.version);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status !== "published") return { ok: false, reason: "not_published" };
  const at = ctx.now();
  transaction(store.db, () => {
    store.revokeVersion(row.guideId, row.version, actor, at, why);
    store.audit("guide_revoked", at, { guideId: row.guideId, guideVersion: row.version, actor });
  });
  return { ok: true, row: store.getVersion(row.guideId, row.version)!, code: store.publicCode(row.guideId) };
}

/** 承認担当者が原文と突き合わせるための一覧。 */
export function reviewReport(store: Store, row: GuideVersionRow): string {
  const g = row.definition;
  const check = recheck(store, row);
  const cond = (c: Condition | undefined) =>
    c ? `  [条件: ${conditionLeaves(c).map((l) => `${l.field}${l.op === "eq" ? `=${String(l.value)}` : ` in ${l.values.join("|")}`}`).join(", ")}${c.op === "eq" || c.op === "in" ? "" : ` (${c.op})`}]` : "";
  const evidence = (list: Array<{ quote: string }>) => list.map((e) => `      根拠: 「${e.quote}」`);
  const lines = [
    `${g.title}  (${row.guideId} v${row.version})`,
    `状態: ${row.status} / 由来: ${row.origin}${g.fictional ? " / 架空（開発用）" : ""}`,
    `出典: ${g.sources.map((s) => `${s.title} ${s.url}（${s.checkedOn}確認, sha256 ${s.snapshotSha256.slice(0, 12)}…）`).join("; ")}`,
    `内容ハッシュ: ${row.contentHash}`,
    "",
    "■ 質問",
    ...g.fields.flatMap((f, i) => [
      `  ${i + 1}. ${f.label}（${f.input.type}${f.required ? "・必須" : "・任意"}${f.personal ? "・個人情報" : ""}）${cond(f.appliesWhen)}`,
      `      問: ${f.question}`,
      ...evidence(f.evidence),
    ]),
    "",
    "■ 必要書類",
    ...g.documents.flatMap((d) => [`  - ${d.officialName}${cond(d.appliesWhen)}`, ...evidence(d.evidence)]),
    "",
    "■ 次の行動",
    ...g.nextActions.flatMap((a) => [`  - ${a.text}${cond(a.appliesWhen)}`, ...evidence(a.evidence)]),
    "",
    "■ 未解決",
    ...(g.unresolved.length ? g.unresolved.map((u) => `  - ${u.target}: ${u.note}${u.required ? "（必須）" : ""}`) : ["  なし"]),
    "",
    "■ 検証結果",
    ...(check.findings.length
      ? check.findings.map((f) => `  [${f.severity}] ${f.code} ${f.path}: ${f.message}`)
      : ["  指摘なし（原文の引用はスナップショットで確認済み。意味の正しさ・抜け漏れは人が確認すること）"]),
    "",
    check.publishable ? "公開可能（承認は人の判断で行う）" : "公開不可：error を解消してください",
  ];
  return lines.join("\n");
}
