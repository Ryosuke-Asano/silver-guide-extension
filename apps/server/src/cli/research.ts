/**
 * 研究用の CLI（D-04）。研究担当者が使う。
 *
 *   pnpm research issue <guideId> [--count 1] [--days 14]   評価用の開始コードとURLを発行
 *   pnpm research export                                     研究用記録を CSV で出力
 *
 * 発行したコードと参加者の対応は、研究者が手元（紙・共有シート）で管理し、サーバーには入れない。
 */
import { parseArgs } from "node:util";
import { loadConfig } from "../config.ts";
import { openDatabase } from "../db/database.ts";
import { Store } from "../db/store.ts";
import { ResearchLog } from "../services/research.ts";

export function runResearchCli(
  argv: string[],
  deps: { store: Store; research: ResearchLog; appOrigin: string; now: () => number },
  io: { out: (l: string) => void; err: (l: string) => void },
): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { count: { type: "string", default: "1" }, days: { type: "string", default: "14" } },
  });
  const [command, guideId] = positionals;
  switch (command) {
    case "issue": {
      const count = Number(values.count);
      const days = Number(values.days);
      if (!guideId || !Number.isInteger(count) || count < 1 || count > 100 || !(days > 0)) {
        io.err("使い方: pnpm research issue <guideId> [--count 1〜100] [--days 日数]");
        return 2;
      }
      const code = deps.store.publicCode(guideId);
      if (!code || !deps.store.latestPublished(guideId)) {
        io.err("公開中のガイドではありません。先に承認してください。");
        return 1;
      }
      const tokens = deps.research.issue(guideId, count, deps.now(), days * 24 * 60 * 60 * 1000);
      io.out(`評価用の開始コードを ${tokens.length} 件発行しました（${days}日間有効・各1回のみ）。`);
      io.out("参加者との対応は手元で記録してください（サーバーには保存しません）。");
      for (const t of tokens) io.out(`${t}\t${deps.appOrigin}/p/${code}?e=${t}`);
      return 0;
    }
    case "export":
      io.out(deps.research.exportCsv().trimEnd());
      return 0;
    default:
      io.err("使い方: pnpm research <issue|export>");
      return 2;
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop()!);
if (isMain) {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  process.exitCode = runResearchCli(
    process.argv.slice(2),
    { store: new Store(db), research: new ResearchLog(db), appOrigin: config.appOrigin, now: Date.now },
    { out: (l) => console.log(l), err: (l) => console.error(l) },
  );
  db.close();
}
