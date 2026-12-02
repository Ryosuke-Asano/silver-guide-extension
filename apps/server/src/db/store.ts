import type { GuideDefinition, ValidationFinding } from "@silver-guide/schema";
import type { Database } from "./database.ts";

export type VersionStatus = "candidate" | "published" | "rejected" | "revoked";
export type ConversionState = "processing" | "linked" | "unsupported" | "failed";

export interface GuideVersionRow {
  guideId: string;
  version: number;
  status: VersionStatus;
  definition: GuideDefinition;
  contentHash: string;
  sourceUrl: string;
  findings: ValidationFinding[];
  origin: "fixture" | "compiler";
  createdAt: number;
  decidedBy: string | null;
  decidedAt: number | null;
  decisionNote: string | null;
  revokedBy: string | null;
  revokedAt: number | null;
  revokeReason: string | null;
}

export interface ConversionRow {
  id: string;
  ownerHash: string;
  requestedUrl: string;
  normalizedUrl: string | null;
  state: ConversionState;
  reason: string | null;
  guideId: string | null;
  guideVersion: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface AuditRow {
  name: string;
  guideId: string | null;
  guideVersion: number | null;
  actor: string | null;
  at: number;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function toVersion(r: Row): GuideVersionRow {
  return {
    guideId: String(r.guide_id),
    version: Number(r.version),
    status: r.status as VersionStatus,
    definition: JSON.parse(String(r.definition)) as GuideDefinition,
    contentHash: String(r.content_hash),
    sourceUrl: String(r.source_url),
    findings: JSON.parse(String(r.findings)) as ValidationFinding[],
    origin: r.origin as "fixture" | "compiler",
    createdAt: Number(r.created_at),
    decidedBy: str(r.decided_by),
    decidedAt: num(r.decided_at),
    decisionNote: str(r.decision_note),
    revokedBy: str(r.revoked_by),
    revokedAt: num(r.revoked_at),
    revokeReason: str(r.revoke_reason),
  };
}

function toConversion(r: Row): ConversionRow {
  return {
    id: String(r.id),
    ownerHash: String(r.owner_hash),
    requestedUrl: String(r.requested_url),
    normalizedUrl: str(r.normalized_url),
    state: r.state as ConversionState,
    reason: str(r.reason),
    guideId: str(r.guide_id),
    guideVersion: num(r.guide_version),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

/**
 * サーバーの保存層。SQL はここに閉じ込める（ドライバー差し替えのため）。
 * 状態遷移の妥当性はサービス層で確認し、ここでは保存と読み出しだけを行う。
 */
export class Store {
  constructor(readonly db: Database) {}

  // --- guides -------------------------------------------------------------

  ensureGuide(guideId: string, now: number): void {
    this.db.prepare("INSERT OR IGNORE INTO guides (guide_id, created_at) VALUES (?, ?)").run(guideId, now);
  }

  publicCode(guideId: string): string | null {
    const r = this.db.prepare("SELECT public_code FROM guides WHERE guide_id = ?").get(guideId) as Row | undefined;
    return r ? str(r.public_code) : null;
  }

  setPublicCode(guideId: string, code: string): void {
    this.db.prepare("UPDATE guides SET public_code = ? WHERE guide_id = ? AND public_code IS NULL").run(code, guideId);
  }

  guideIdByCode(code: string): string | null {
    const r = this.db.prepare("SELECT guide_id FROM guides WHERE public_code = ?").get(code) as Row | undefined;
    return r ? String(r.guide_id) : null;
  }

  // --- guide versions -----------------------------------------------------

  nextVersion(guideId: string): number {
    const r = this.db.prepare("SELECT MAX(version) AS v FROM guide_versions WHERE guide_id = ?").get(guideId) as Row;
    return (num(r.v) ?? 0) + 1;
  }

  insertVersion(v: {
    guideId: string;
    version: number;
    definition: GuideDefinition;
    contentHash: string;
    sourceUrl: string;
    findings: ValidationFinding[];
    origin: "fixture" | "compiler";
    createdAt: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO guide_versions
           (guide_id, version, status, definition, content_hash, source_url, findings, origin, created_at)
         VALUES (?, ?, 'candidate', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        v.guideId,
        v.version,
        JSON.stringify(v.definition),
        v.contentHash,
        v.sourceUrl,
        JSON.stringify(v.findings),
        v.origin,
        v.createdAt,
      );
  }

  getVersion(guideId: string, version: number): GuideVersionRow | null {
    const r = this.db
      .prepare("SELECT * FROM guide_versions WHERE guide_id = ? AND version = ?")
      .get(guideId, version) as Row | undefined;
    return r ? toVersion(r) : null;
  }

  listVersions(): GuideVersionRow[] {
    return (this.db.prepare("SELECT * FROM guide_versions ORDER BY guide_id, version").all() as Row[]).map(toVersion);
  }

  latestPublished(guideId: string): GuideVersionRow | null {
    const r = this.db
      .prepare(
        "SELECT * FROM guide_versions WHERE guide_id = ? AND status = 'published' ORDER BY version DESC LIMIT 1",
      )
      .get(guideId) as Row | undefined;
    return r ? toVersion(r) : null;
  }

  hasRevoked(guideId: string): boolean {
    return (
      this.db.prepare("SELECT 1 FROM guide_versions WHERE guide_id = ? AND status = 'revoked' LIMIT 1").get(guideId) !==
      undefined
    );
  }

  /** 同じ出典URLの最新の版（状態を問わず）。 */
  latestBySource(sourceUrl: string): GuideVersionRow | null {
    const r = this.db
      .prepare("SELECT * FROM guide_versions WHERE source_url = ? ORDER BY created_at DESC, version DESC LIMIT 1")
      .get(sourceUrl) as Row | undefined;
    return r ? toVersion(r) : null;
  }

  publishedBySource(sourceUrl: string): GuideVersionRow | null {
    const r = this.db
      .prepare(
        "SELECT * FROM guide_versions WHERE source_url = ? AND status = 'published' ORDER BY version DESC LIMIT 1",
      )
      .get(sourceUrl) as Row | undefined;
    return r ? toVersion(r) : null;
  }

  decideVersion(guideId: string, version: number, status: "published" | "rejected", by: string, at: number, note: string | null): void {
    this.db
      .prepare(
        `UPDATE guide_versions SET status = ?, decided_by = ?, decided_at = ?, decision_note = ?
         WHERE guide_id = ? AND version = ? AND status = 'candidate'`,
      )
      .run(status, by, at, note, guideId, version);
  }

  revokeVersion(guideId: string, version: number, by: string, at: number, reason: string): void {
    this.db
      .prepare(
        `UPDATE guide_versions SET status = 'revoked', revoked_by = ?, revoked_at = ?, revoke_reason = ?
         WHERE guide_id = ? AND version = ? AND status = 'published'`,
      )
      .run(by, at, reason, guideId, version);
  }

  // --- snapshots ----------------------------------------------------------

  insertSnapshot(guideId: string, version: number, sourceId: string, sha256: string, body: string): void {
    this.db
      .prepare("INSERT INTO source_snapshots (guide_id, version, source_id, sha256, body) VALUES (?, ?, ?, ?, ?)")
      .run(guideId, version, sourceId, sha256, body);
  }

  snapshots(guideId: string, version: number): Record<string, string> {
    const rows = this.db
      .prepare("SELECT source_id, body FROM source_snapshots WHERE guide_id = ? AND version = ?")
      .all(guideId, version) as Row[];
    return Object.fromEntries(rows.map((r) => [String(r.source_id), String(r.body)]));
  }

  // --- conversions --------------------------------------------------------

  insertConversion(c: { id: string; ownerHash: string; requestedUrl: string; createdAt: number }): void {
    this.db
      .prepare(
        `INSERT INTO conversions (id, owner_hash, requested_url, state, created_at, updated_at)
         VALUES (?, ?, ?, 'processing', ?, ?)`,
      )
      .run(c.id, c.ownerHash, c.requestedUrl, c.createdAt, c.createdAt);
  }

  updateConversion(
    id: string,
    patch: {
      state: ConversionState;
      normalizedUrl?: string | null;
      reason?: string | null;
      guideId?: string | null;
      guideVersion?: number | null;
    },
    at: number,
  ): void {
    this.db
      .prepare(
        `UPDATE conversions SET state = ?, normalized_url = COALESCE(?, normalized_url), reason = ?,
           guide_id = ?, guide_version = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        patch.state,
        patch.normalizedUrl ?? null,
        patch.reason ?? null,
        patch.guideId ?? null,
        patch.guideVersion ?? null,
        at,
        id,
      );
  }

  getConversion(id: string): ConversionRow | null {
    const r = this.db.prepare("SELECT * FROM conversions WHERE id = ?").get(id) as Row | undefined;
    return r ? toConversion(r) : null;
  }

  // --- audit --------------------------------------------------------------

  audit(name: string, at: number, ref: { guideId?: string; guideVersion?: number; actor?: string } = {}): void {
    this.db
      .prepare("INSERT INTO audit_events (name, guide_id, guide_version, actor, at) VALUES (?, ?, ?, ?, ?)")
      .run(name, ref.guideId ?? null, ref.guideVersion ?? null, ref.actor ?? null, at);
  }

  auditEvents(): AuditRow[] {
    return (this.db.prepare("SELECT * FROM audit_events ORDER BY id").all() as Row[]).map((r) => ({
      name: String(r.name),
      guideId: str(r.guide_id),
      guideVersion: num(r.guide_version),
      actor: str(r.actor),
      at: Number(r.at),
    }));
  }
}
