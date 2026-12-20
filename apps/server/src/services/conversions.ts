import { createHash } from "node:crypto";
import { normalizeSourceUrl, type Compiler } from "@silver-guide/compiler";
import { contentHash, sha256Hex, validateGuide } from "@silver-guide/schema";
import { transaction } from "../db/database.ts";
import type { ConversionRow, Store } from "../db/store.ts";
import type { Allowlist } from "../sources/allowlist.ts";
import { approve } from "./approval.ts";
import { gsGateAllows } from "./gs-gate.ts";
import { toSummary, type GuideSummary } from "./guides.ts";

/** 自動公開のときに承認者として記録する名前（D-11）。 */
export const AUTO_PUBLISHER = "自動公開（検査合格・人の確認なし）";

/** 依頼者に見せる変換状態（引き継ぎ資料 §9 の6種類）。 */
export type ConversionStatus = "processing" | "awaiting_review" | "available" | "unsupported" | "failed" | "withdrawn";

export interface ConversionView {
  id: string;
  status: ConversionStatus;
  /** 失敗・対応外の理由コード。画面で文言に変える。内部の詳細は出さない。 */
  reason: string | null;
  /** 再試行して意味があるか。 */
  retryable: boolean;
  guide: GuideSummary | null;
}

export interface ConversionDeps {
  store: Store;
  compiler: Compiler;
  allowlist: Allowlist;
  now: () => number;
  newId: () => string;
  /**
   * 検査に通った候補を、人の承認なしで公開する（D-11）。省略時は公開しない（人の承認が必要）。
   * allowFictional が false（本番）なら、架空ガイドは公開しない。
   */
  autoPublish?: { allowFictional: boolean; newCode?: () => string };
  /**
   * GS（正解データ）のディレクトリ（D-13）。設定時、このソースに GS が在れば
   * 自動公開の前に照合し、受け入れ基準を満たさない候補は candidate のまま止める。
   * 承認 CLI からの公開には適用しない（人の判断は上書きできる）。
   */
  gsPath?: string;
}

export const hashOwnerToken = (token: string): string => createHash("sha256").update(token).digest("hex");

export class ConversionService {
  constructor(private readonly deps: ConversionDeps) {}

  /**
   * 変換を依頼する。URLの形式と許可リストはここで確認し、対応外ならその場で記録する。
   * 許可されたURLは processing として登録し、process() で処理する。
   */
  request(ownerToken: string, rawUrl: string): { id: string; needsProcessing: boolean } {
    const { store, allowlist } = this.deps;
    const id = this.deps.newId();
    const at = this.deps.now();
    store.insertConversion({ id, ownerHash: hashOwnerToken(ownerToken), requestedUrl: rawUrl.slice(0, 2048), createdAt: at });
    const normalized = normalizeSourceUrl(rawUrl);
    if (!normalized.ok) {
      store.updateConversion(id, { state: "unsupported", reason: normalized.reason }, at);
      return { id, needsProcessing: false };
    }
    if (!allowlist.has(normalized.url)) {
      store.updateConversion(id, { state: "unsupported", normalizedUrl: normalized.url, reason: "not_allowed" }, at);
      return { id, needsProcessing: false };
    }
    store.updateConversion(id, { state: "processing", normalizedUrl: normalized.url }, at);
    return { id, needsProcessing: true };
  }

  /**
   * 変換を進める。有効な公開版や確認待ちの候補があれば再利用し、なければ Compiler で候補を作る。
   * 候補は candidate として保存する。自動公開が有効なら、検査に通った候補をその場で公開する（D-11）。
   * 無効なら、公開は承認CLIだけが行う。
   */
  async process(id: string): Promise<void> {
    const { store, compiler } = this.deps;
    const row = store.getConversion(id);
    if (!row || row.state !== "processing" || !row.normalizedUrl) return;
    const url = row.normalizedUrl;

    const reusable = store.publishedBySource(url) ?? candidateFor(store, url);
    if (reusable) {
      store.updateConversion(id, { state: "linked", guideId: reusable.guideId, guideVersion: reusable.version }, this.deps.now());
      if (reusable.status === "candidate") await this.tryAutoPublish(reusable.guideId, reusable.version);
      return;
    }

    let result: Awaited<ReturnType<Compiler>>;
    try {
      result = await compiler({ url });
    } catch {
      store.updateConversion(id, { state: "failed", reason: "compiler_error" }, this.deps.now());
      return;
    }
    if (result.kind === "unsupported") {
      store.updateConversion(id, { state: "unsupported", reason: result.reason }, this.deps.now());
      return;
    }
    if (result.kind === "failed") {
      store.updateConversion(id, { state: "failed", reason: result.retryable ? "temporary_failure" : result.reason }, this.deps.now());
      return;
    }

    const check = validateGuide(result.guide, { snapshots: result.snapshots });
    if (!check.guide) {
      store.updateConversion(id, { state: "failed", reason: "invalid_candidate" }, this.deps.now());
      return;
    }
    const guide = check.guide;
    if (guide.sources[0]!.url !== url) {
      store.updateConversion(id, { state: "failed", reason: "source_mismatch" }, this.deps.now());
      return;
    }
    const hash = await contentHash(guide);
    const snapshotHashes = await Promise.all(
      Object.entries(result.snapshots).map(async ([sourceId, body]) => [sourceId, body, await sha256Hex(body)] as const),
    );
    const at = this.deps.now();
    const version = transaction(store.db, () => {
      store.ensureGuide(guide.guideId, at);
      const version = store.nextVersion(guide.guideId);
      store.insertVersion({
        guideId: guide.guideId,
        version,
        definition: guide,
        contentHash: hash,
        sourceUrl: url,
        findings: check.findings,
        origin: result.origin,
        createdAt: at,
      });
      for (const [sourceId, body, sha] of snapshotHashes) store.insertSnapshot(guide.guideId, version, sourceId, sha, body);
      store.audit("candidate_created", at, { guideId: guide.guideId, guideVersion: version });
      store.updateConversion(id, { state: "linked", guideId: guide.guideId, guideVersion: version }, at);
      return version;
    });
    await this.tryAutoPublish(guide.guideId, version);
  }

  /** 自動公開が有効なら、GS ゲート（D-13）と検査（error 0件）・内容ハッシュを確かめて公開する。通らなければ候補のまま残す。 */
  private async tryAutoPublish(guideId: string, version: number): Promise<void> {
    const auto = this.deps.autoPublish;
    if (!auto) return;
    const { store, now, gsPath } = this.deps;
    if (gsPath) {
      const row = store.getVersion(guideId, version);
      if (row) {
        const gate = gsGateAllows(row.definition, gsPath, store.snapshots(guideId, version));
        if (!gate.allowed) {
          store.audit("gs_gate_blocked", now(), { guideId, guideVersion: version });
          console.error(`[gs-gate] blocked ${guideId} v${version}: ${gate.blockedReason ?? "gate"}`);
          return; // 候補のまま。承認 CLI なら人は公開できる
        }
      }
    }
    await approve(
      {
        store: this.deps.store,
        now: this.deps.now,
        allowFictional: auto.allowFictional,
        ...(auto.newCode ? { newCode: auto.newCode } : {}),
      },
      { guideId, version, by: AUTO_PUBLISHER, note: "自動の公開前検査に合格（D-11・D-13）" },
    );
  }

  /** 依頼した本人（同じ Cookie）だけが見られる。他人の依頼は存在しないものとして扱う。 */
  view(id: string, ownerToken: string): ConversionView | null {
    const row = this.deps.store.getConversion(id);
    if (!row || row.ownerHash !== hashOwnerToken(ownerToken)) return null;
    return describe(this.deps.store, row);
  }
}

function candidateFor(store: Store, url: string) {
  const latest = store.latestBySource(url);
  return latest && latest.status === "candidate" ? latest : null;
}

function describe(store: Store, row: ConversionRow): ConversionView {
  const base = { id: row.id, reason: row.reason, retryable: false, guide: null };
  switch (row.state) {
    case "processing":
      return { ...base, status: "processing" };
    case "unsupported":
      return { ...base, status: "unsupported" };
    case "failed":
      return { ...base, status: "failed", retryable: row.reason === "temporary_failure" || row.reason === "compiler_error" };
    case "linked": {
      const guideId = row.guideId!;
      const published = store.latestPublished(guideId);
      const code = store.publicCode(guideId);
      if (published && code) return { ...base, status: "available", guide: toSummary(code, published) };
      const linked = store.getVersion(guideId, row.guideVersion!);
      switch (linked?.status) {
        case "candidate":
          return { ...base, status: "awaiting_review" };
        case "rejected":
          return { ...base, status: "failed", reason: "not_approved" };
        default:
          return { ...base, status: "withdrawn" };
      }
    }
  }
}
