# Silver Guide（Web/LINE版）

家族が行政手続きページのURLをWebアプリに入力すると、既存のフォーム・説明文から会話型ガイドを作り、検証・人間承認のあとにガイドURLを発行します。家族はそのURLを自分のLINEから親・祖父母などへ送り、受け取った本人がSilver GuideのLINE公式アカウントで、自分の意思で手続きの準備を進めます。最終成果物は、本人が窓口へ持参できるメモと必要書類チェックリスト（L2）です。

> Silver Guideは行政の公式窓口ではなく、申請の送信や代理申請は行いません。家族からの依頼が開始のきっかけになること等は、検証中の仮説です。

## このブランチについて

`silver-guide-v4` は、同じリポジトリのブラウザー拡張機能（`master`）とGitの共通祖先を持たない、独立した開発系列です。

- 旧`master`との履歴結合（`--allow-unrelated-histories`）は行いません。
- 実装ブランチからのPRは `silver-guide-v4` 宛てにします。

## 実装状況

段階1（会話の核）まで。

- スキーマ、条件DSL、公開前の静的検査、決定論的な会話 Runtime、L2 メモ・確認リストがあります。
- 動作は、開発用の架空ガイド2件と自動試験・ターミナルのシミュレーターで確かめています。
- Web 画面、LINE 接続、DB、Compiler はまだありません。

要件ごとの状況は [docs/verification.md](docs/verification.md) に記録しています。

## セットアップ

**作業フォルダーのパスに日本語などの非ASCII文字を含めないでください。** Windowsで `C:\Users\<名前>\Documents\チーム実習\...` のようなパスに置くと、`pnpm install` 中にNodeが異常終了します（[D-05](docs/decisions.md#d-05技術の初期構成と作業環境)）。例：`C:\Users\<名前>\dev\silver-guide-v4-work`。

必要なもの：Node.js 24 系（`.node-version`）、corepack（Node.js に同梱）。

```sh
corepack enable          # 初回のみ。package.json の pnpm@10.34.9 を使う
pnpm install --frozen-lockfile
```

| コマンド | 内容 |
| --- | --- |
| `pnpm typecheck` | 全パッケージの型検査 |
| `pnpm test` | Vitest による単体試験 |
| `pnpm build` | Web（Vite）とサーバー（esbuild）のビルド |
| `pnpm dev:server` | Hono サーバーを `http://localhost:8787` で起動（`PORT` で変更可） |
| `pnpm dev:web` | Vite 開発サーバー。`/api` と `/health` はサーバーへ中継 |
| `pnpm play [moving\|certificate]` | 架空ガイドの会話をターミナルで試す。番号でボタン、それ以外は文字として送る（開発用。LINE の検証ではない） |

E2E（`pnpm test:e2e`、Playwright）は段階2で追加します。

## 構成

| パス | 責務 |
| --- | --- |
| `apps/web` | React/Vite。URL入力・変換状況・ガイド共有・本人の完了画面 |
| `apps/server` | Hono API、LINEアダプター、永続化 |
| `packages/schema` | 共通スキーマ（IR）、閉じた条件DSL |
| `packages/runtime` | 決定論的な会話Runtime |
| `packages/compiler` | 行政ページからの候補スキーマ生成 |
| `packages/fixtures` | 開発用の架空ガイド2件（フォーム型・説明文型）と架空の原文 |
| `tools/playground` | ターミナルの会話シミュレーター |

`packages/*` は HTTP・LINE・DB に依存しません（依存関係をテストで検査しています）。

## 資料

| 資料 | 内容 |
| --- | --- |
| [docs/product-spec-v0.4.md](docs/product-spec-v0.4.md) | 製品仕様書 v0.4 原本（改訂案・チーム確認前） |
| [docs/implementation-handoff.md](docs/implementation-handoff.md) | 実装引き継ぎ：決定事項、アーキテクチャ、Runtime・LINE・保存方針、実装順 |
| [docs/acceptance-tests.md](docs/acceptance-tests.md) | 受け入れ基準 SG-01〜SG-18 |
| [docs/decisions.md](docs/decisions.md) | 決定記録。引き継ぎ資料の初期案より優先する |
| [AGENTS.md](AGENTS.md) | 開発エージェント向けの作業規約 |
