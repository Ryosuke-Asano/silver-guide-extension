/**
 * ガイドの承認CLI（D-07）。サーバーのDBを操作できるチーム担当者だけが使う。
 *
 *   pnpm guide list
 *   pnpm guide review  <guideId> <version>
 *   pnpm guide approve <guideId> <version> --by <担当者名> [--note <メモ>] [--yes]
 *   pnpm guide reject  <guideId> <version> --by <担当者名> --reason <理由>
 *   pnpm guide revoke  <guideId> <version> --by <担当者名> --reason <理由> [--yes]
 *
 * 環境変数 DATABASE_PATH・APP_ORIGIN・NODE_ENV・ALLOW_FICTIONAL_GUIDES はサーバーと同じ。
 */
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { loadConfig } from "../config.ts";
import { openDatabase } from "../db/database.ts";
import { Store } from "../db/store.ts";
import { approve, reject, reviewReport, revoke, type DecisionResult } from "../services/approval.ts";

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
  confirm: (question: string) => Promise<boolean>;
}

const REASONS: Record<Exclude<DecisionResult, { ok: true }>["reason"], string> = {
  not_found: "指定した版が見つかりません。",
  not_candidate: "確認待ち（candidate）の版ではありません。",
  not_published: "公開中の版ではありません。",
  missing_actor: "--by に担当者名（50文字以内）を指定してください。",
  missing_reason: "--reason に理由を指定してください。",
  validation_errors: "検証で error が残っているため公開できません。",
  hash_mismatch: "保存時から内容が変わっています。新しい版として作り直してください。",
  fictional_not_allowed: "この環境では架空（開発用）のガイドを公開できません。",
};

export async function runGuideCli(argv: string[], store: Store, options: { appOrigin: string; allowFictional: boolean; now?: () => number }, io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      by: { type: "string" },
      note: { type: "string" },
      reason: { type: "string" },
      yes: { type: "boolean", default: false },
    },
  });
  const [command, guideId, versionText] = positionals;
  const ctx = { store, now: options.now ?? Date.now, allowFictional: options.allowFictional };
  const version = Number(versionText);
  const needTarget = () => {
    if (!guideId || !Number.isInteger(version) || version < 1) {
      io.err("guideId と版番号を指定してください（例：pnpm guide review dev_sakura_moving 1）");
      return false;
    }
    return true;
  };
  const report = (r: DecisionResult, done: string) => {
    if (r.ok) {
      io.out(done);
      if (r.code) io.out(`ガイドURL: ${options.appOrigin}/p/${r.code}`);
      return 0;
    }
    io.err(REASONS[r.reason]);
    for (const f of r.findings ?? []) io.err(`  [${f.severity}] ${f.code} ${f.path}: ${f.message}`);
    return 1;
  };

  switch (command) {
    case "list": {
      const rows = store.listVersions();
      if (rows.length === 0) io.out("ガイドの版はまだありません。");
      for (const r of rows) {
        const code = store.publicCode(r.guideId);
        io.out(`${r.guideId} v${r.version}  ${r.status.padEnd(9)} ${r.definition.title}${code ? `  /p/${code}` : ""}`);
      }
      return 0;
    }
    case "review": {
      if (!needTarget()) return 2;
      const row = store.getVersion(guideId!, version);
      if (!row) return report({ ok: false, reason: "not_found" }, "");
      io.out(reviewReport(store, row));
      return 0;
    }
    case "approve": {
      if (!needTarget()) return 2;
      const row = store.getVersion(guideId!, version);
      if (row && !values.yes) {
        io.out(reviewReport(store, row));
        if (!(await io.confirm(`\n原文と照合しました。${guideId} v${version} を公開しますか？`))) {
          io.out("中止しました。");
          return 1;
        }
      }
      return report(await approve(ctx, { guideId: guideId!, version, by: values.by, note: values.note }), "公開しました。");
    }
    case "reject": {
      if (!needTarget()) return 2;
      return report(reject(ctx, { guideId: guideId!, version, by: values.by, reason: values.reason }), "公開しないことを記録しました。");
    }
    case "revoke": {
      if (!needTarget()) return 2;
      if (!values.yes && !(await io.confirm(`${guideId} v${version} を失効させますか？ 新しく始めることはできなくなります。`))) {
        io.out("中止しました。");
        return 1;
      }
      return report(revoke(ctx, { guideId: guideId!, version, by: values.by, reason: values.reason }), "失効させました。");
    }
    default:
      io.err("使い方: pnpm guide <list|review|approve|reject|revoke> [guideId] [version] [--by 担当者名]");
      return 2;
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop()!);
if (isMain) {
  const config = loadConfig();
  const store = new Store(openDatabase(config.databasePath));
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const code = await runGuideCli(
    process.argv.slice(2),
    store,
    { appOrigin: config.appOrigin, allowFictional: config.allowFictional },
    {
      out: (l) => console.log(l),
      err: (l) => console.error(l),
      confirm: async (q) => /^(y|yes|はい)$/i.test((await rl.question(`${q} [y/N] `)).trim()),
    },
  );
  rl.close();
  store.db.close();
  process.exitCode = code;
}
