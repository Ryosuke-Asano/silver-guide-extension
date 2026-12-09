# Silver Guide（Web/LINE版）

家族が行政手続きページのURLをWebアプリに入力すると、既存のフォーム・説明文から会話型ガイドを作り、自動の検査に通ったらガイドURLを発行します（人の承認は D-11 で既定では省略）。家族はそのURLを自分のLINEから親・祖父母などへ送り、受け取った本人がSilver GuideのLINE公式アカウントで、自分の意思で手続きの準備を進めます。最終成果物は、本人が窓口へ持参できるメモと必要書類チェックリスト（L2）です。

> Silver Guideは行政の公式窓口ではなく、申請の送信や代理申請は行いません。家族からの依頼が開始のきっかけになること等は、検証中の仮説です。

## このブランチについて

`silver-guide-v4` は、同じリポジトリのブラウザー拡張機能（`master`）とGitの共通祖先を持たない、独立した開発系列です。

- 旧`master`との履歴結合（`--allow-unrelated-histories`）は行いません。
- 実装ブランチからのPRは `silver-guide-v4` 宛てにします。

## 実装状況

段階4（Compiler）の途中まで。**引き継ぐ方は、まず [docs/handoff.md](docs/handoff.md) を読んでください。**

- 段階1：スキーマ、条件DSL、公開前の静的検査、決定論的な会話 Runtime、L2 メモ・確認リストがあります。
- 段階2：依頼者向けの Web 画面（URL入力・状態表示・共有）、SQLite への保存、承認CLI、公開ガイドページ、開発用の LINE 風プレビューがあります。
- 段階3：LINE Webhook（署名検証・重複除去・再起動後の処理）、本人のセッション保存と24時間後の削除、開始コード、ガイドページから LINE への導線、LIFF の完了画面、評価用の開始コードと研究用記録があります。
- Google Cloud に配備し、実機の LINE で窓口メモ（L2）まで一巡できることを確認済みです（手順は [docs/deploy-gcp.md](docs/deploy-gcp.md)。LINE の値が未設定の環境では「設定待ち」で動きます）。
- 段階4：許可リストの実在ページの安全な取得と、フォーム項目・本文の抽出まで。**抽出結果をガイドに組み立てる LLM は未実装**で、変換は開発用の架空ガイドを返す fixture Compiler で代用しています。
- 検査に通ったガイドは人の承認なしで公開します（D-11）。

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
| `pnpm guide <list\|review\|approve\|reject\|revoke>` | ガイドの承認CLI（チーム担当者用）。`approve` などには `--by <担当者名>` が必要 |
| `pnpm source inspect <URL> [--save <フォルダー>]` | 許可リストの実在ページを1回取得し、フォームの項目と本文の要約を表示（承認担当・正解データ作成者用）。繰り返し実行しない |
| `pnpm research <issue\|export>` | 評価用の開始コードの発行と、研究用記録の CSV 出力（研究担当者用、D-04） |
| `pnpm start` | ビルド済みサーバーを起動（リポジトリ直下の `.env` を読み込む） |
| `pnpm test:e2e` | ビルドしてから Playwright で一巡を試す。初回は `pnpm exec playwright install chromium` が必要 |

設定は `.env.example` をコピーして `.env` を作り、値を入れます（`.env` は Git に入りません）。VS Code の F5 と `pnpm start` は `.env` を自動で読み込みます。

## 手元で一巡を試す

1. ビルドして、開発用プレビューを有効にしたサーバーを起動します（PowerShell の例）。

   ```powershell
   pnpm build
   $env:DEV_PREVIEW = "1"; $env:WEB_DIST = "apps/web/dist"; node apps/server/dist/index.js
   ```

2. ブラウザーで `http://localhost:8787` を開き、`https://sakura-city.invalid/procedures/moving-in` を入れて「ガイドを作る」を押します。自動の検査に通るとすぐ公開され（[D-11](docs/decisions.md)）、「利用できます」になって依頼文とガイドURLが出ます。
3. ガイドURLを開いて「開発用プレビューで試す」から会話し、窓口メモまで進めます。

人の承認を必要にする場合は `AUTO_PUBLISH=0` で起動し、`pnpm guide approve dev_sakura_moving 1 --by あなたの名前` で承認します。

DB は `apps/server/data/silver-guide.sqlite` に作られます（`DATABASE_PATH` で変更可）。Node.js 24 では `node:sqlite` の ExperimentalWarning が表示されます（[D-08](docs/decisions.md#d-08dbドライバー)）。

| 環境変数 | 内容 |
| --- | --- |
| `PORT` | 待ち受けポート（既定 8787） |
| `APP_ORIGIN` | ガイドURLの基点（既定 `http://localhost:<PORT>`。本番は https 必須） |
| `DATABASE_PATH` | SQLite のファイル |
| `ALLOWLIST_PATH` | 許可URLの設定（既定は開発用 `apps/server/config/allowed-sources.dev.json`） |
| `DEV_PREVIEW` | `1` で開発用プレビューを有効化（本番では起動を拒否） |
| `ALLOW_FICTIONAL_GUIDES` | 架空ガイドの公開を許すか（開発時の既定は許可、本番では起動を拒否） |
| `AUTO_PUBLISH` | 検査に通ったガイドを人の承認なしで公開するか（既定は公開。`0` で人の承認が必要。D-11） |
| `WEB_DIST` | ビルド済み Web を同じサーバーから配信する場合のパス |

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
| [docs/handoff.md](docs/handoff.md) | **引継ぎ資料**：進捗・構成・サーバー・この後の実装 |
| [docs/product-spec-v0.4.md](docs/product-spec-v0.4.md) | 製品仕様書 v0.4 原本（改訂案・チーム確認前） |
| [docs/implementation-handoff.md](docs/implementation-handoff.md) | 実装引き継ぎ：決定事項、アーキテクチャ、Runtime・LINE・保存方針、実装順 |
| [docs/acceptance-tests.md](docs/acceptance-tests.md) | 受け入れ基準 SG-01〜SG-18 |
| [docs/decisions.md](docs/decisions.md) | 決定記録。引き継ぎ資料の初期案より優先する |
| [AGENTS.md](AGENTS.md) | 開発エージェント向けの作業規約 |
