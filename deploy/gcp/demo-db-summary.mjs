// reset-demo.sh から呼ばれる。DB を読み取り専用で開き、件数と「実在（架空でない）ガイド」の数を JSON で出す。
//   node --no-warnings demo-db-summary.mjs <DBファイル>
// 回答本文や LINE user ID などの中身は出力しない（件数だけ）。
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const path = process.argv[2];
if (!path || !existsSync(path)) {
  console.log(JSON.stringify({ exists: false }));
  process.exit(0);
}

const db = new DatabaseSync(path, { readOnly: true });
const count = (sql) => {
  try {
    return Number(db.prepare(sql).get().n);
  } catch {
    return 0; // テーブルがまだない古いDBなど
  }
};

const summary = {
  exists: true,
  guides: count("SELECT COUNT(*) AS n FROM guides"),
  versions: count("SELECT COUNT(*) AS n FROM guide_versions"),
  // 架空でないガイド（実在ページ）。1件でもあれば reset-demo は中止する。
  realGuideVersions: count(
    "SELECT COUNT(*) AS n FROM guide_versions WHERE json_extract(definition, '$.fictional') IS NOT 1 OR origin <> 'fixture'",
  ),
  sessions: count("SELECT COUNT(*) AS n FROM line_sessions"),
  researchCodes: count("SELECT COUNT(*) AS n FROM research_codes"),
  researchEvents: count("SELECT COUNT(*) AS n FROM research_events"),
  auditEvents: count("SELECT COUNT(*) AS n FROM audit_events"),
  conversions: count("SELECT COUNT(*) AS n FROM conversions"),
};
db.close();
console.log(JSON.stringify(summary));
