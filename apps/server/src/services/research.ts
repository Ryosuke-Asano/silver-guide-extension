import { randomInt } from "node:crypto";
import type { Database } from "../db/database.ts";

/**
 * 研究用記録（D-04）。
 * - 研究者が参加者・タスクごとに評価用の開始コード（E-XXXXXX）を発行する。
 * - そのコードで始めたセッションのイベントだけを、運用の監査ログとは別の表に記録する。
 * - 回答本文・LINE user ID は記録しない。コードと参加者の対応表は研究者が手元で管理し、サーバーには置かない。
 * - 保存期間・削除方法は同意書で定める（運用の90日削除の対象外）。
 */

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const RESEARCH_TOKEN = /^E-[A-Z0-9]{6}$/;

export const newResearchToken = (): string =>
  `E-${Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;

export class ResearchLog {
  constructor(
    private readonly db: Database,
    private readonly newToken: () => string = newResearchToken,
  ) {}

  /** 評価用の開始コードを発行する。1つのコードは1回だけ使える。 */
  issue(guideId: string, count: number, now: number, validMs: number): string[] {
    const tokens: string[] = [];
    const insert = this.db.prepare(
      "INSERT OR IGNORE INTO research_codes (token, guide_id, issued_at, expires_at) VALUES (?, ?, ?, ?)",
    );
    while (tokens.length < count) {
      const token = this.newToken();
      if (Number(insert.run(token, guideId, now, now + validMs).changes) > 0) tokens.push(token);
    }
    return tokens;
  }

  /** コードを使用済みにする。別のガイド・期限切れ・使用済みなら false（研究用記録なしで続ける）。 */
  claim(token: string, guideId: string, now: number): boolean {
    if (!RESEARCH_TOKEN.test(token)) return false;
    const r = this.db
      .prepare(
        "UPDATE research_codes SET used_at = ? WHERE token = ? AND guide_id = ? AND used_at IS NULL AND expires_at > ?",
      )
      .run(now, token, guideId, now);
    return Number(r.changes) > 0;
  }

  record(token: string, name: string, guideId: string, guideVersion: number, now: number): void {
    this.db
      .prepare("INSERT INTO research_events (token, name, guide_id, guide_version, at) VALUES (?, ?, ?, ?, ?)")
      .run(token, name, guideId, guideVersion, now);
  }

  /** 研究者向けの書き出し（CSV）。 */
  exportCsv(): string {
    const rows = this.db
      .prepare("SELECT token, name, guide_id, guide_version, at FROM research_events ORDER BY token, at, id")
      .all() as Array<{ token: string; name: string; guide_id: string; guide_version: number; at: number }>;
    const lines = ["token,event,guide_id,guide_version,at"];
    for (const r of rows) lines.push([r.token, r.name, r.guide_id, r.guide_version, new Date(Number(r.at)).toISOString()].join(","));
    return `${lines.join("\n")}\n`;
  }
}
