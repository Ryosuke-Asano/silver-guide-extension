# Silver Guide（Web/LINE版）引継ぎ資料

作成日：2026-12-09／対象コミット：`feat/line-entry` の `1f8ed08` 時点

この資料だけで「何ができていて、何が残っていて、次に何をするか」が分かるようにまとめたものです。細かい根拠は各リンク先（決定記録・検証記録・手順書）にあります。

---

## 目次

1. [製品の概要（3行で）](#1-製品の概要3行で)
2. [利用の流れ（図）](#2-利用の流れ図)
3. [仕組みの全体像（図）](#3-仕組みの全体像図)
4. [進捗：段階ごとの状況](#4-進捗段階ごとの状況)
5. [リポジトリとブランチ](#5-リポジトリとブランチ)
6. [コードの地図](#6-コードの地図)
7. [開発環境のつくり方と日常の操作](#7-開発環境のつくり方と日常の操作)
8. [公開中のサーバー（Google Cloud）](#8-公開中のサーバーgoogle-cloud)
9. [LINE 側の設定](#9-line-側の設定)
10. [決定事項（D-01〜D-11）](#10-決定事項d-01d-11)
11. [この後の実装（やること一覧）](#11-この後の実装やること一覧)
12. [未決事項・残っているリスク](#12-未決事項残っているリスク)
13. [作業の約束ごと](#13-作業の約束ごと)
14. [ハマりどころ（実際に起きたこと）](#14-ハマりどころ実際に起きたこと)
15. [資料の一覧](#15-資料の一覧)

---

## 1. 製品の概要（3行で）

- **家族**が、行政手続きページの URL を Web 画面に入れると、会話型の「ガイド」が作られ、ガイド URL が発行される。
- 家族はそれを**自分の LINE**で親・祖父母に送る。受け取った**本人**は Silver Guide の LINE 公式アカウントで、質問に1つずつ答えながら手続きの準備を進める。
- 最終成果物は、本人が窓口へ持っていける**メモと必要書類チェックリスト（L2）**。申請の送信や代理申請はしない。

設計の大原則（変えないこと）：

| 原則 | 意味 |
| --- | --- |
| Compiler → スキーマ → 検査 → 決定論的 Runtime | ページは「型付きスキーマ」に変換し、会話はスキーマだけで動かす |
| LLM は分岐や公開を決めない | 条件の判定は閉じた DSL（`eq`/`in`/`and`/`or`/`not`）で行い、LLM が作ったコードは実行しない |
| ゴールは L2 | 「申請済み」とは言わない。窓口に持参できるメモまで |
| 本人のデータは24時間で消す | LINE user ID・回答は24時間で削除。監査ログ・変換履歴は90日 |

---

## 2. 利用の流れ（図）

```mermaid
sequenceDiagram
    autonumber
    actor F as 家族（依頼者）
    participant W as Web画面
    participant S as Silver Guide サーバー
    actor P as 本人（高齢者）
    participant L as LINE公式アカウント

    F->>W: 手続きページのURLを入力「ガイドを作る」
    W->>S: 変換を依頼
    S->>S: 許可リスト確認 → Compiler → 公開前検査
    S-->>W: 検査に通れば即公開（D-11）「利用できます」＋依頼文・ガイドURL
    F->>P: 自分のLINEで依頼文とガイドURLを送る
    P->>S: ガイドURL（/p/xxxxxxxxxx）を開く
    S-->>P: LINEへ自動遷移（開始コード入りの文を下書き）
    P->>L: 開始用の文を送信 →「始める」
    loop 一問一答
        L->>P: 質問（ボタン・自由入力・わからない・戻る）
        P->>L: 回答（自由入力は復唱して確認）
    end
    L->>P: 最終確認 → 窓口メモ（L2）
    P->>L: 「保存した」（l2_self_confirmed）
    P->>S: メモ下のリンク → 完了画面（LIFF）でメモを再表示
    Note over S: 24時間後に本人の回答・user IDを削除
```

必須項目が「わからない」のときは完了にせず、「確認が必要なことリスト」を渡します（D-06）。

---

## 3. 仕組みの全体像（図）

```mermaid
flowchart LR
    subgraph Web["apps/web（React/Vite）"]
      R["依頼者画面<br/>URL入力・状態・共有"]
      G["ガイドページ /p/:code"]

      DP["開発用プレビュー<br/>（DEV_PREVIEW=1 のときだけ）"]
    end

    subgraph Server["apps/server（Hono・Node 24）"]
      API["変換API /api/conversions"]
      CONV["ConversionService<br/>＋自動公開"]
      AP["approval（公開・失効）"]
      WH["LINE Webhook<br/>署名検証・重複除去"]
      PR["LineProcessor"]
      DB[("SQLite<br/>node:sqlite")]
      PURGE["期限切れ削除ジョブ"]
      CLI["CLI：guide / source / research"]
    end

    subgraph Pkg["packages（HTTP・LINE・DBに依存しない）"]
      CMP["compiler<br/>安全な取得・抽出・fixture"]
      SCH["schema<br/>IR・条件DSL・検査・ハッシュ"]
      RT["runtime<br/>step()・メモ生成"]
    end

    R --> API --> CONV --> CMP
    CONV --> SCH
    CONV --> AP --> DB
    G --> DB
    WH --> PR --> RT
    PR --> DB
    LF["完了画面（LIFF）<br/>/liff/memo"] --> DB
    PURGE --> DB
    CLI --> DB
    CLI --> CMP
    LINE["LINE Platform"] --> WH
    PR -->|返信のみ| LINE
```

**今の Compiler について**：本番用の Compiler はまだありません。開発・試験運用では、架空ガイド2件を返す fixture Compiler（`createFixtureCompiler`）で代用しています。実在ページの「取得」と「フォーム項目の抽出」まではできていますが、そこから**スキーマへ組み立てる部分（LLM）が未実装**です（§11）。

---

## 4. 進捗：段階ごとの状況

段階の定義は [implementation-handoff.md §15](implementation-handoff.md#15-実装順と完了ゲート)。

```mermaid
flowchart LR
    S0["段階0<br/>土台"]:::done --> S1["段階1<br/>会話の核"]:::done --> S2["段階2<br/>一連の画面"]:::done --> S3["段階3<br/>実LINEの入口"]:::done --> S4["段階4<br/>Compiler"]:::doing --> S5["段階5<br/>統合と評価"]:::todo
    classDef done fill:#d4edda,stroke:#28a745
    classDef doing fill:#fff3cd,stroke:#d39e00
    classDef todo fill:#eee,stroke:#999
```

| 段階 | 状況 | できていること | 残り |
| --- | --- | --- | --- |
| 0：土台 | 完了 | 独立ブランチ、pnpm ワークスペース、CI（GitHub Actions）、決定記録 | — |
| 1：会話の核 | 完了 | スキーマ（IR）、条件 DSL（3値論理）、公開前検査、Runtime（一問一答・訂正時の再評価・わからない・説明・戻る・やめる）、L2 メモと確認リスト、ターミナルの試用ツール | — |
| 2：一連の画面 | 完了 | 依頼者画面、SQLite、承認 CLI、公開ガイドページ、共有（依頼文・LINE 共有・コピー）、開発用プレビュー、E2E | — |
| 3：実LINEの入口 | 完了（実機確認の一部が残る） | Webhook 署名検証・重複除去・再起動後の処理、セッション保存と24時間削除、開始コード、ガイドページ→LINE の導線、LIFF 完了画面、評価用コードと研究用記録。**Google Cloud に配備し、実機の LINE で L2 まで一巡を確認済み** | iOS/Android 別の操作数の実測（SG-07）、LINE Login チャネルの公開 |
| 4：Compiler | **途中** | 安全な取得（許可リスト・DNS 検査・転送ごとの検査・Cookie 対応）、フォーム・本文の抽出、`pnpm source inspect`。図書館フォーム18項目の実取得・抽出を確認。自動公開（D-11）と応答の高速化 | **抽出結果 → スキーマへの変換（LLM）**、正解データ（GS）との照合、2ページ目（説明文型） |
| 5：統合と評価 | 未着手 | — | 操作性の確認、パイロット、README・検証結果の仕上げ |

テストの数（`1f8ed08` 時点）：単体 390件（34ファイル）・E2E 3件、すべて合格。要件 ID（SG-01〜SG-18）ごとの状況は [verification.md](verification.md)。

---

## 5. リポジトリとブランチ

- リポジトリ：<https://github.com/Ryosuke-Asano/silver-guide-extension>
- **`master` は旧製品（ブラウザー拡張機能）**です。Web/LINE 版は `silver-guide-v4` という**共通の祖先を持たない独立した系列**で開発しています。`master` と履歴を結合（`--allow-unrelated-histories`）しないでください。

```mermaid
gitGraph
    commit id: "master（拡張機能）"
    branch silver-guide-v4
    checkout silver-guide-v4
    commit id: "025ad06 独立した基点"
    branch feat/line-guide-mvp
    commit id: "段階0〜2"
    commit id: "86f1498"
    branch feat/line-entry
    commit id: "段階3（LINE）"
    commit id: "配備・段階4（取得/抽出）"
    commit id: "D-11 自動公開"
    commit id: "1f8ed08（最新）"
```

| ブランチ | 内容 | PR |
| --- | --- | --- |
| `silver-guide-v4` | 独立系列の基点（仕様・資料のみ） | — |
| `feat/line-guide-mvp` | 段階0〜2 | [PR #4](https://github.com/Ryosuke-Asano/silver-guide-extension/pull/4)（→ `silver-guide-v4`、未マージ） |
| `feat/line-entry` | 段階3以降の**最新の作業ブランチ**（`feat/line-guide-mvp` を含む） | [PR #5](https://github.com/Ryosuke-Asano/silver-guide-extension/pull/5)（→ `feat/line-guide-mvp`、未マージ） |

PR は2本とも開いたまま（レビュー依頼はしていません）。引き継いだら、`feat/line-entry` から続けるか、`feat/line-entry` から新しいブランチを切ってください。

---

## 6. コードの地図

| パス | 中身 |
| --- | --- |
| `packages/schema` | `guide.ts`（ガイドの型・Zod）、`condition.ts`（条件 DSL）、`validate.ts`（公開前検査 `validateGuide`）、`hash.ts`（内容ハッシュ） |
| `packages/runtime` | `engine.ts`（`startSession`・`step`）、`evaluate.ts`、`interpret.ts`（自由入力の解釈と復唱）、`documents.ts`（L2 メモ・確認リスト）、`messages.ts` |
| `packages/compiler` | `compiler.ts`（Compiler の契約と fixture 版）、`fetch.ts`（安全な取得 `safeFetch`）、`extract.ts`（`extractPage`：フォーム項目・本文）、`url.ts` |
| `packages/fixtures` | 架空ガイド2件：`dev_sakura_moving`（転入・フォーム型）、`dev_sakura_certificate`（住民票・説明文型）。URL は `https://sakura-city.invalid/...` |
| `apps/server/src/app.ts` | HTTP の入口（変換 API・ガイドページ・イベント記録・robots） |
| `apps/server/src/index.ts` | 起動処理（設定読込・DB・Compiler・LINE・削除ジョブの組み立て） |
| `apps/server/src/config.ts` | 環境変数の読込と本番での禁止事項の検査 |
| `apps/server/src/services/` | `conversions.ts`（変換と自動公開）、`approval.ts`（公開・却下・失効）、`guides.ts`、`research.ts`（評価用コード・研究用記録）、`retention.ts`（期限切れ削除） |
| `apps/server/src/line/` | `signature.ts`・`webhook.ts`（署名と受信）、`processor.ts`（イベント処理）、`messages.ts`（LINE の吹き出し）、`client.ts`（返信）、`liff.ts`・`id-token.ts`（完了画面の本人確認） |
| `apps/server/src/db/` | `database.ts`（マイグレーション）、`store.ts`、`session-store.ts` |
| `apps/server/src/http/` | `pages.ts`（ガイドページ）、`static.ts`、`dev-preview.ts`、`rate-limit.ts` |
| `apps/server/src/cli/` | `guide.ts`（承認 CLI）、`source.ts`（実ページの確認）、`research.ts` |
| `apps/server/config/` | 許可リスト：`allowed-sources.dev.json`（架空）、`allowed-sources.json`（図書館フォームと市の説明ページ） |
| `apps/web/src` | `RequesterPage.tsx`・`SharePanel.tsx`（依頼者）、`polling.ts`、`DevPreviewPage.tsx`（LIFF 完了画面はサーバーの `line/liff.ts` が `/liff/memo` で配信） |
| `tools/playground` | ターミナルで会話を試す（`pnpm play`） |
| `tests/e2e` | Playwright：URL 入力 → 共有 → プレビューで L2 まで |
| `deploy/gcp` | `setup.sh`・`update.sh`・`sg`・`reset-demo.sh`・systemd・Caddy・DuckDNS |

`packages/*` は HTTP・LINE・DB に依存させない、というルールをテストで検査しています。

---

## 7. 開発環境のつくり方と日常の操作

**作業フォルダーのパスに日本語を含めないこと**（Windows で `pnpm install` 中に Node が異常終了する。D-05）。例：`C:\Users\<名前>\dev\silver-guide-v4-work`。

```powershell
git clone https://github.com/Ryosuke-Asano/silver-guide-extension.git silver-guide-v4-work
cd silver-guide-v4-work
git switch feat/line-entry
corepack enable
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
```

必要なもの：Node.js 24 系（`.node-version`）、corepack。主なコマンドは [README](../README.md) の表のとおり。

毎回の確認（コミット前に全部通す）：

```powershell
pnpm typecheck
pnpm test
pnpm test:e2e
```

手元で一巡を試す：`pnpm build` → `$env:DEV_PREVIEW = "1"; $env:WEB_DIST = "apps/web/dist"; node apps/server/dist/index.js` → `http://localhost:8787` に `https://sakura-city.invalid/procedures/moving-in` を入れる → ガイドURL →「開発用プレビューで試す」。VS Code なら F5 でも起動できます（`.vscode/launch.json`）。

設定は `.env.example` をコピーして `.env` に。**`.env` やトークンは絶対にコミットしない**。

---

## 8. 公開中のサーバー（Google Cloud）

| 項目 | 内容 |
| --- | --- |
| URL | `https://silver-guide.duckdns.org` |
| 構成 | Compute Engine e2-micro（無料枠）、us-west1-b、Debian 12、Caddy（HTTPS・Let's Encrypt）、systemd、DuckDNS |
| 動作モード | 試験運用モード（架空ガイドを公開できる）。自動公開は有効（`AUTO_PUBLISH` 未設定） |
| 配備済みの版 | `58036ac`（D-11 と応答の高速化まで反映済み。以降は資料のみの変更） |
| 権限 | Google Cloud プロジェクトと SSH の権限は、現担当者から受け取る（この資料には ID・鍵を書かない） |

手順の全体は [deploy-gcp.md](deploy-gcp.md)。よく使う操作（VM の SSH 画面で実行）：

| やりたいこと | コマンド |
| --- | --- |
| 最新の `feat/line-entry` に更新 | `sudo bash /opt/silver-guide/deploy/gcp/update.sh` |
| デモを最初からやり直す（DB を空にする） | `sudo sg reset-demo` |
| ガイドの一覧・確認・失効 | `sudo sg guide list` ／ `review` ／ `revoke` |
| 評価用コードの発行 | `sudo sg research issue <guideId> --count 3` |
| ログを見る | `sudo journalctl -u silver-guide -n 50 --no-pager` |

デモの流れ：`sudo sg reset-demo` → PC のブラウザーで URL を開き、`https://sakura-city.invalid/procedures/moving-in` を入れる → すぐ「利用できます」→ ガイドURLをスマートフォンの LINE に送る → 開いて「LINEで始める」→ L2 メモ →「保存した」→ メモ下のリンクで完了画面。

---

## 9. LINE 側の設定

| 項目 | 状態 |
| --- | --- |
| プロバイダー | 作成済み（Messaging API と LINE Login は同じプロバイダー配下。本人の user ID を揃えるため必須） |
| Messaging API チャネル | 作成済み。Webhook URL は `https://<ドメイン>/api/line/webhook`、「検証」成功 |
| LINE Login チャネル（LIFF） | 作成済み。**「開発中」のまま** → テスターに追加したアカウントしか完了画面を開けない |
| サーバーの値 | `LINE_CHANNEL_SECRET`・`LINE_CHANNEL_ACCESS_TOKEN`・`LINE_BOT_BASIC_ID`・`LINE_LOGIN_CHANNEL_ID`・`LIFF_ID` を VM の設定ファイルに設定済み（値は LINE Developers で確認。チャット・リポジトリに書かない） |

**パイロット前に必須**：LINE Login チャネルを「公開」に切り替える。

---

## 10. 決定事項（D-01〜D-11）

詳細と「問題点」は [decisions.md](decisions.md)。決定記録は引継ぎパッケージの初期案より優先します。

| ID | 内容（要点） |
| --- | --- |
| D-01 | 日程は完了ゲートで進める（元の予定から後ろへ。前倒し可） |
| D-02 | ガイドページから LINE へ自動遷移、説明と同意は Bot 側で（3操作以内を狙う・実機未検証） |
| D-03 | L2 は本人の「保存した」申告＋観察の二段構え |
| D-04 | 運用の監査ログと研究用記録を分ける。評価は評価用の開始コードで |
| D-05 | 技術構成と版を固定。作業パスは ASCII のみ |
| D-06 | 必須項目が「わからない」なら完了にせず「確認が必要なことリスト」 |
| D-07 | 段階2の進め方（承認 CLI・依頼文・開発用プレビュー・Cookie 識別・Playwright） |
| D-08 | DB は Node 組み込みの `node:sqlite`（better-sqlite3 はビルドできなかった） |
| D-09 | LINE 入口：開始コード、1人1件、返信のみ（push なし）、重複除去、期限、LIFF のトークン検証 |
| D-10 | 1件目の対象ページ＝**横浜市立図書館の利用者仮登録**。データを米国リージョンに置くことは了承済み |
| D-11 | **人の承認をなくし、検査に通ったガイドを自動公開**（`AUTO_PUBLISH=0` で戻せる）。仕様の公開条件から外れる |

対象ページ（D-10）：

- フォーム型：<https://opac.lib.city.yokohama.lg.jp/winj/opac/preregister.do>（18項目、在住/在勤/在学/広域で分岐。初回アクセスは Cookie がないとトップページが返る）
- 説明文型の候補（**未決定**）：<https://www.city.yokohama.lg.jp/kurashi/kyodo-manabi/library/guide/toroku/onlineshinsei.html>
- **フォームにある図書館のパスワードは本人に尋ねない**（条件の案内だけ）。

---

## 11. この後の実装（やること一覧）

### 全体の順番

```mermaid
flowchart TD
    A["① LLM の提供元・モデルを決める<br/>（要相談・未決）"] --> B["② LLM Compiler を作る<br/>抽出結果 → 候補スキーマ"]
    A --> A2["①' 自動公開を続けるか決める<br/>（D-11 の見直し）"]
    B --> C["③ 図書館フォームの正解データ（GS）を作る<br/>人が2名で"]
    C --> D["④ 生成結果と GS の照合・修正<br/>捏造0件・必須・分岐の確認"]
    B --> E["⑤ 2ページ目（説明文型）を決めて同様に"]
    D --> F["⑥ 本番モードへの切替<br/>架空ガイド無効・許可リスト本番"]
    E --> F
    F --> G["⑦ 実機確認（SG-07）・LINE Login 公開<br/>・プライバシーポリシー"]
    G --> H["⑧ パイロット → 評価（段階5）"]
```

### ① LLM の選定（**相談が必要・まだ決めていない**）

前担当者とプロジェクト責任者の間で「後で話し合う」となっていた事項です。決めること：提供元・モデル・API キーの管理・費用・送信するデータと保存条件（[implementation-handoff.md §13](implementation-handoff.md#13-保存外部送信運用)：構造化に必要な最小限だけ送る）。

**あわせて決めること**：LLM が作ったガイドも、人の確認なしで自動公開してよいか（D-11 の問題点。続けないなら `AUTO_PUBLISH=0`）。

### ② LLM Compiler（段階4の本体）

今ある部品をつなぐ形で実装します。

```mermaid
flowchart LR
    U["許可済みURL"] --> F["safeFetch<br/>（実装済み）"] --> X["extractPage<br/>（実装済み）"] --> L["LLM で構造化<br/>（未実装）"] --> V["validateGuide<br/>（実装済み）"] --> P["候補として保存 → 自動公開<br/>（実装済み）"]
```

- `packages/compiler` に、`Compiler` 型（`(request: {url}) => Promise<CompileResult>`）を満たす LLM 版を追加する。`origin: "compiler"`、`snapshots` には取得した本文を入れる（原文引用の照合に使われる）。
- LLM の出力は「信用しない入力」として扱う：Zod で型検査 → `validateGuide` で参照・引用・条件を検査。ページ内の文を指示として扱わない（プロンプトインジェクション対策）。
- `sensitive`（パスワード）の項目は質問にしない。`initiallyHidden`（条件付きで出る欄）は条件 DSL に変換する。
- 失敗時は `failed`／`unsupported` を返す（画面にはそのまま「失敗」「対応外」と出る）。
- LLM の境界（provider インターフェース）を切り、試験ではモックで動かす。CI では実 LLM を呼ばない。
- `apps/server/src/index.ts` の Compiler の組み立てを差し替える（今は架空を許可する設定なら fixture、そうでなければ「未設定」）。
- 自由入力の解釈（`packages/runtime/src/interpret.ts`）にも外部解釈器を差し込めるようになっている。実行時の言い換え・解釈に LLM を使うかも①で決める。

### ③〜④ 正解データ（GS）と照合

- 図書館フォームについて、人が2名で「質問・条件・必要書類・原文の根拠」の正解を作る（担当者は未定）。
- LLM の生成結果と比べ、捏造・抜け・分岐の誤りを数える。自動照合のスクリプトがあると D-11 のリスクを下げられる。

### ⑤ 2ページ目（説明文型）

候補は市の説明ページ（上記）。決定したら許可リストはすでに入っているので、GS と照合を同様に行う。

### ⑥ 本番モードへの切替

- `NODE_ENV=production`、`ALLOW_FICTIONAL_GUIDES` を外す、`ALLOWLIST_PATH` を本番の `allowed-sources.json` に。
- 本番モードでは開発用プレビューと架空ガイドは起動時に拒否される（`config.ts`）。

### ⑦ パイロット前の残作業

| 作業 | 担当の目安 |
| --- | --- |
| LINE Login チャネルを「公開」に | 設定（LINE Developers） |
| iOS/Android 別、友だち追加前後、自動遷移の成否、操作数の実測（SG-07） | 実機・記録は [deploy.md](deploy.md) §5 の様式 |
| プライバシーポリシー・同意書（米国保存、24時間削除、研究用記録） | チーム |
| 承認担当（自動公開をやめる場合）・GS 作成者・観察者を決める | チーム |
| 返信失敗時の扱い、文言の圧力感の確認 | パイロット |

### その他、相談待ちの事項

- **管理画面**（承認用）：保留中。D-11 で承認が不要になったため優先度は下がったが、LLM 導入で人の確認を戻すなら必要になる。

---

## 12. 未決事項・残っているリスク

| 項目 | 状態・リスク |
| --- | --- |
| LLM 提供元・モデル | 未決（§11 ①） |
| 自動公開（D-11） | 自動検査は「引用が原文にあるか・形が正しいか」まで。**必要書類の抜けや条件の取り違えは検出できない**。LLM 導入後に誤ったガイドが本人に届くおそれ |
| 説明文型の2ページ目 | 未決（候補あり） |
| 日程 | 現在は保留（D-01 の基準日程は過ぎている）。パイロット日程は責任者と再設定 |
| 実機の操作数（SG-07） | 未測定 |
| `node:sqlite` | Node 24 では実験的機能（起動時に警告）。将来 API が変わる可能性 |
| 返信のみの方針 | 返信に失敗すると本人には何も届かない（再送しない） |
| 24時間削除 | 本人が翌日戻ると最初からやり直し（D-06 の問題点） |
| データの所在 | 米国リージョン（了承済み）。同意書への記載が必要 |

---

## 13. 作業の約束ごと

これまでプロジェクト責任者と合意してきたやり方です。

- **機能ごとにコミット**し、メッセージは **Conventional Commits**（`feat(server): ...`、`fix(web): ...`、`docs: ...` など）。
- 判断したことは [decisions.md](decisions.md) に D-xx として追記し、**採択後も残る「問題点」を必ずメモ**する。
- 検証結果は [verification.md](verification.md) に「自動試験／実接続／実機」を分けて記録する。モックだけで「LINE 対応完了」としない。
- 選択肢を示すときは、比較と理由をつける。
- 秘密情報（トークン・シークレット・パスワード）をチャット・リポジトリに書かない。
- 対象ページへのアクセスは確認に必要な回数だけ（`pnpm source inspect` を繰り返さない）。
- 開発エージェント向けの規約は [AGENTS.md](../AGENTS.md)。

---

## 14. ハマりどころ（実際に起きたこと）

| 症状 | 原因と対処 |
| --- | --- |
| `pnpm install` で Node が落ちる（0xC0000409） | パスに日本語。ASCII のパスへ移す |
| `better-sqlite3` がビルドできない | プリビルドなし。`node:sqlite` に変更済み（D-08） |
| `.env` の空欄が既定値を上書き | 空欄は未設定として扱うよう修正済み |
| 完了画面のリンクで「400 … User need to have developer role」 | LINE Login チャネルが「開発中」。そのアカウントをテスターに追加（公開すれば不要） |
| 架空ガイドを2回目に承認しようとするとエラー | 仕様どおり（同じ版は1回だけ）。`sudo sg reset-demo` でやり直す |
| 依頼者画面で「前の依頼は表示できません」 | URL の `?c=...` が古い。消して開き直す |
| `git push` で workflow 権限エラー | 環境変数 `GITHUB_TOKEN` が優先されていた。`$env:GITHUB_TOKEN=$null; gh auth refresh -h github.com -s workflow` |
| 図書館フォームを取得するとトップページが返る | Cookie が必要。`safeFetch` は同じホストの Cookie を保持して1回だけ取り直す |
| PowerShell で gcloud の `--tags=a,b` が分割される | `"--tags=http-server,https-server"` と引用符で囲む |

---

## 15. 資料の一覧

| 資料 | 内容 |
| --- | --- |
| [README](../README.md) | セットアップ・コマンド・環境変数 |
| [product-spec-v0.4.md](product-spec-v0.4.md) | 製品仕様書 v0.4（原本） |
| [implementation-handoff.md](implementation-handoff.md) | 当初の実装引継ぎ（設計方針・段階・保存方針） |
| [acceptance-tests.md](acceptance-tests.md) | 受け入れ基準 SG-01〜SG-18 |
| [decisions.md](decisions.md) | 決定記録 D-01〜D-11 と問題点 |
| [verification.md](verification.md) | 要件ごとの検証結果（自動試験・実接続・実機） |
| [deploy.md](deploy.md) | 配備の共通手順・実機確認の記録様式 |
| [deploy-gcp.md](deploy-gcp.md) | Google Cloud への配備・運用・トラブル対応 |
