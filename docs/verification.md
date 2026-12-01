# 検証記録

受け入れ基準（[acceptance-tests.md](acceptance-tests.md)）の SG 要件ごとに、証拠の区分を分けて記録する。区分にない結果を書き足さない。

状態：未実施／合格／不合格／外部待ち／対象外

## SG-01：拡張機能からの履歴分離

| 区分 | 状態 | 証拠 |
| --- | --- | --- |
| 実装 | 合格 | ルートコミット `025ad060a0874f09623efbbf955a54175725af92`（`silver-guide-v4`） |
| 自動試験 | 未実施 | CI での自動検査は未作成 |
| 実測（Git） | 合格（ローカル） | 2026-12-01、完全な履歴の clone（`git rev-parse --is-shallow-repository` = false）で確認。下記 |
| リモート | 外部待ち | `silver-guide-v4` の push はユーザーの確認後に行う |

```text
$ git ls-remote --heads origin refs/heads/silver-guide-v4   # 出力なし・終了コード0 → 未作成
$ git log --format='%H parents:[%P]' silver-guide-v4
025ad060a0874f09623efbbf955a54175725af92 parents:[]
$ git merge-base origin/master silver-guide-v4               # 出力なし・終了コード1 → 共通祖先なし
```

既存の ref（`master`、`gh-pages`、`codex/*`）は変更していない。`--allow-unrelated-histories`・force push は使っていない。

## 段階0のコマンド実行結果

2026-12-01、Windows 11、Node.js 24.10.0、pnpm 10.34.9。

| コマンド | 結果 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 成功 |
| `pnpm typecheck` | 成功（5パッケージ） |
| `pnpm test` | 成功（4ファイル・5件） |
| `pnpm build` | 成功（web・server） |
| `node apps/server/dist/index.js` → `GET /health` | `{"status":"ok","schemaVersion":1}` |

CI（GitHub Actions）は push 前のため未実行。

## SG-02〜SG-18

すべて未実施。
