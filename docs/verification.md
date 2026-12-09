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

## 段階1：会話の核

2026-12-02、対象コミット `23f15e9`（`feat/line-guide-mvp`）、Windows 11、Node.js 24.10.0、pnpm 10.34.9。

| コマンド | 結果 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 成功 |
| `pnpm typecheck` | 成功（7パッケージ） |
| `pnpm test` | 成功（14ファイル・146件） |
| `pnpm build` | 成功（web・server） |
| `pnpm play moving` に入力を流し込んで手動確認 | 分岐・戻る・わからない・用語説明が表示された（開発用。LINE の検証ではない） |

**試験の範囲**：自動試験はすべて fixture 試験です。対象は、手書きの架空ガイド2件（`packages/fixtures`、架空の「さくら市」）と、規則ベースの解釈器です。実在の行政ページ、実 LLM、実 LINE、DB は使っていません。

段階1の完了条件「分岐・不明・本人確認・訂正のテストが通る」は、上記の範囲で満たしています。

### 要件ごとの状況（段階1で触れた部分）

| SG | 区分 | 状態 | 証拠・範囲 | 残り |
| --- | --- | --- | --- | --- |
| SG-03 | 自動試験（fixture） | 合格（静的検査部分） | `packages/schema/src/validate.test.ts`：参照切れ・前方参照・循環・型不一致・原文にない引用・用語参照・必須の未解決・架空/実在の取り違え | Compiler・実LLM・GS照合は段階4 |
| SG-05 | 自動試験（fixture） | 合格（Runtime部分） | `engine.test.ts`：別の版・ハッシュでのイベントを拒否。失効で `blocked`、新規メモなし | 版の承認・公開APIは段階2 |
| SG-11 | 自動試験（fixture） | 合格 | `condition.test.ts`（3値の真理値表、型の非変換）、`engine.test.ts`（同一入力で同一結果、入力状態を変更しない） | — |
| SG-12 | 自動試験（fixture） | 合格（Runtime） | `correction.test.ts`・`documents.test.ts`：代理人→本人で氏名・委任状を除外、本人→代理人で再入力、完了後の訂正で完了を取り消し、メモの版を更新 | E2E は段階2 |
| SG-13 | 自動試験（fixture） | 合格（固定出力） | `interpret.test.ts`・`free-text.test.ts`：候補の型検査、復唱後に確定、曖昧な候補は選択、推測しない、外部解釈器の不正値を拒否 | 実LLMの評価は段階4 |
| SG-14 | 自動試験（fixture） | 合格（Runtime） | 一問一答、進捗の目安（分岐で更新）、戻る、わからない、説明、あとで（期限は延びない）、やめる（確認つき） | 実機での読みやすさ・文言40字目標の確認は未実施 |
| SG-15 | 自動試験（fixture） | 合格（メモ内容） | `documents.test.ts`：確認済みの回答・該当書類・次の行動・出典・版・作成時刻。非該当の回答を含めない。「申請済み」等の表記なし | GS との正確性比較、LIFF・実機での取得は未実施 |
| SG-16 | 自動試験（fixture） | 合格（期限判定） | 作成から24時間で `expired`、回答を状態から消去、期限後・中止後は再開不可 | 保存先からの削除・監査ログは段階3・5 |
| SG-18 | 自動試験（fixture） | 合格（記録の種類） | L0 は「始める」でのみ記録。L1、`memo_generated`、`l2_self_confirmed`（D-03）、`followup_list_generated`（D-06）を別々に記録 | 永続化・集計は段階3以降 |

試験が出す記録（`kind: "record"`）は、状態が変わらない操作（説明の表示など、`outcome: "ignored"`）でも出力されることがあります。保存する側は outcome にかかわらず記録を扱う必要があります。

## 段階2：一連の画面

2026-12-02、対象コミット `b108430`（`feat/line-guide-mvp`）、Windows 11、Node.js 24.10.0、pnpm 10.34.9、Playwright 1.65.1（Chromium）。

| コマンド | 結果 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 成功 |
| `pnpm typecheck` | 成功（7パッケージ＋E2E） |
| `pnpm test` | 成功（21ファイル・235件） |
| `pnpm build` | 成功（web・server） |
| `pnpm test:e2e` | 成功（3件） |

**試験の範囲**：fixture 試験です。対象は、架空の `.invalid` URL 2件、fixture Compiler（`origin: fixture`）、開発用プレビューです。実在ページの取得、実LLM、実LINE は使っていません。LINE の共有画面は E2E 内でスタブに置き換えています。

段階2の完了条件「モックの経路で URL 入力からメモまで一巡できる」は、E2E の `one-cycle.spec.ts` で満たしています。流れは次のとおりです。

1. 依頼者が URL を入力すると「確認待ち」になる。
2. チーム担当者が承認CLIで承認する。
3. 依頼者の画面が「利用できます」になる。依頼文を編集し、LINE の共有画面を開き、文をコピーする。
4. 本人が公開ページを開く。
5. 開発用プレビューで会話し、L2メモの生成と「保存した」の申告まで進む。

### 要件ごとの状況（段階2で触れた部分）

| SG | 区分 | 状態 | 証拠・範囲 | 残り |
| --- | --- | --- | --- | --- |
| SG-02 | 自動試験（fixture） | 合格（モック経路） | `conversions.test.ts`・`app.test.ts`・E2E：処理中／確認待ち／利用可能／対応外／失敗／公開終了の区別、理由の表示、承認済みガイドの再利用、許可外URL（内部アドレスを含む）では Compiler を呼ばない | 実URLの取得、転送先・DNS解決先・サイズ・時間の制限は段階4 |
| SG-04 | 自動試験 | 合格 | `approval.test.ts`・`app.test.ts`：依頼者用の承認APIがない、承認者名が必須、検証エラー・内容ハッシュの不一致・本番での架空ガイドを拒否、未承認の候補はコードがあっても非公開、承認者・時刻・版・ハッシュを記録 | 承認担当者の決定（チーム） |
| SG-05 | 自動試験 | 合格（公開・失効） | 失効した版は 410 で新規開始不可、開発用プレビューでは進行中のセッションも `blocked`、公開コードは版をまたいで固定 | 実LINEセッションの停止は段階3 |
| SG-06 | 自動試験＋E2E | 合格（ブラウザー） | `share.test.ts`・E2E：依頼文の編集、任意の理由、手続き名＋ガイドURLだけを含む（回答・個人情報なし）、LINE共有画面を開く／コピーの操作。共有画面の表示・コピーを「送信成功」とは記録しない | スマートフォンでの共有操作は実機で未確認 |
| SG-10 | 自動試験 | 一部合格 | 公開ガイドURL・APIから回答を取得できない。依頼者の変換状況は Cookie の持ち主だけに表示 | 本人どうしのセッション分離は段階3 |
| SG-17 | 自動試験 | 一部合格 | LINE・LLM の資格情報なしで全試験が通る。Compiler の例外を内部情報なしで「失敗」と表示。本番設定では開発用プレビュー・架空ガイドを起動時に拒否 | 再起動後の状態維持（セッション）は段階3 |
| SG-18 | 自動試験 | 合格（依頼側の記録） | `guide_page_viewed`・`share_screen_viewed`・`link_copied`・`line_share_opened` を L0 や送信成功とは別に記録。送信成功や L0 を名乗るイベントは API が拒否 | 集計は段階5 |

### 段階2で見つけて直した不具合

- 新しい Chromium では `Element.scrollIntoView()` が Promise を返す。React の effect がその値を後片付け用の関数として扱い、開発用プレビューの画面が落ちていた。E2E で検出し、`191bd28` で修正した。

## 段階3：実LINEへの入口（コードと自動試験）

2026-12-09、対象コミット `e04e199`（`feat/line-guide-mvp`）、Windows 11、Node.js 24.10.0、pnpm 10.34.9。

| コマンド | 結果 |
| --- | --- |
| `pnpm typecheck` | 成功 |
| `pnpm test` | 成功（28ファイル・325件） |
| `pnpm test:e2e` | 成功（3件） |
| 署名つき Webhook の手動送信（ビルド済みサーバー、テスト用シークレット） | 署名あり 200・受信箱に processed／署名なし 401 |

**試験の範囲**：自動試験はすべて、テスト用のチャネルシークレット、モックの LINE 返信クライアント、モックの ID トークン検証、架空ガイドで行いました。**実際の LINE チャネル、公開先、iOS/Android 実機ではまだ確認していません**（LINE チャネルは作成済み、公開先は未決定）。配備と実機確認の手順は [deploy.md](deploy.md) にあります。

段階3の完了条件のうち「Webhook の署名・再送・権限のテストが通る」は満たしています。「実機確認項目が揃う」は、記録様式を `deploy.md` §5 に用意しました。実機での確認はまだ行っていません。

### 要件ごとの状況（段階3で触れた部分）

| SG | 区分 | 状態 | 証拠・範囲 | 残り |
| --- | --- | --- | --- | --- |
| SG-07 | 自動試験 | 合格（サーバー側） | `processor.test.ts`・`pages.test.ts`：開始コードでガイドを識別、コードの受信だけでは L0 にしない（「始める」で記録）、未知・失効コードの案内、友だち追加時は案内だけ、ガイドページの oaMessage リンクと自動遷移・PC 向けコピー | **実機必須**：iOS/Android、友だち追加前後、自動遷移と操作数 |
| SG-08 | 自動試験＋手動 | 合格（テスト用シークレット） | `webhook.test.ts`：生ボディで検証、整形し直した本文・1バイト改変・別シークレット・署名なしを 401、日本語・改行・エスケープ、署名つき空配列、本文の形の検査。ビルド済みサーバーへの署名つき送信 | 実 LINE の「検証」ボタンでの確認 |
| SG-09 | 自動試験 | 合格 | 同じ `webhookEventId` の再送・並列到着を1回だけ適用、返信失敗でも状態は確定済みで再適用しない、再起動前の未処理イベントを起動時に処理、古いボタン・他のセッションのボタンを拒否 | 返信の再送はしない方針（D-09 #3） |
| SG-10 | 自動試験 | 合格 | 同じガイドの利用者2人の回答が混ざらない、別ガイドの開始は本人の確認後に切り替え、監査ログに LINE user ID を書かない、公開ガイドURLから回答を取得できない | — |
| SG-05 | 自動試験 | 合格（LINE 経路） | 失効した版で進行中の LINE セッションを `blocked` にし、メモを作らない | — |
| SG-15 | 自動試験 | 一部合格 | L2 メモを LINE のテキストで送信し、セッションに保存。LIFF の完了画面でも表示 | 実機での取得確認、正解データ（GS）との照合 |
| SG-16 | 自動試験 | 合格（期限・削除・本人確認） | `session-store.test.ts`：24時間で削除、削除後に回答と user ID が DB ファイルに残らない（secure_delete）、受信本文は処理後に消去、友だち解除で削除、監査ログ・変換履歴は90日で削除。`liff.test.ts`：ID トークンを LINE で検証し本人のメモだけを返す、クライアント申告の user ID を使わない、期限後は取得不可 | 実チャネルでの provider 整合の確認、バックアップの扱い |
| SG-17 | 自動試験 | 合格（設定待ちでの動作） | LINE の値がなくても起動し、Webhook 503・返信モック・LIFF「設定待ち」と表示。`.env` の空欄を未設定として扱う | 実接続での障害時の挙動 |
| SG-18 | 自動試験 | 合格（研究用記録） | `research.test.ts`：評価用の開始コードで始めたセッションだけ研究用記録に入る、コードは1回限り、LINE user ID を含まない | 同意書・対応表の運用（チーム） |

### 段階3で見つけて直した不具合

- コピーした `.env.example` の空欄が既定値を上書きし、ガイドURLの基点が空になる・開発時に架空ガイドを公開できなくなる問題（`b24ce88`）。
- ボタンに含めるセッション識別子を8文字から12文字に延ばした（試験用IDで重なったことで、識別子の短さに気づいたため）。

## 実接続・実機での確認（Google Cloud 配備）

2026-12-09。公開先 `https://silver-guide.duckdns.org`（Google Cloud Compute Engine e2-micro・us-west1-b・Debian 12、[deploy-gcp.md](deploy-gcp.md) のスクリプトで構築）、配備コミット `01160b2`、試験運用モード（架空ガイド `dev_sakura_moving`）。LINE チャネルは Messaging API・LINE Login とも作成済みで、LINE Login チャネルは「開発中」。

| 確認 | 区分 | 結果 | 記録 |
| --- | --- | --- | --- |
| HTTPS と稼働確認 | 実接続 | 合格 | Let's Encrypt の証明書（`CN=silver-guide.duckdns.org`）、`/health` が正常応答 |
| 公開範囲 | 実接続 | 合格 | 外部から確認：署名なし Webhook は 401、ID トークンなしの完了画面 API は 400、偽トークンは 401、開発用プレビューは画面・API とも 404、`/robots.txt` と `X-Robots-Tag: noindex, nofollow` |
| LINE の Webhook「検証」（SG-08） | 実接続 | 合格 | LINE Developers の「検証」が成功（ユーザー報告） |
| LINE での会話から L2 メモまで（SG-07・SG-15） | 実機 | 合格（大まかな一巡） | スマートフォンの LINE で、開始から窓口メモの受け取りまで動作（ユーザー報告） |
| 完了画面（LIFF）の表示（SG-15・SG-16） | 実機 | 合格（テスター追加後） | 当初は LINE の認証画面で `400 Bad Request` / "This channel is now developing status. User need to have developer role." となった。原因は、LINE Login チャネルが「開発中」で、スマートフォンの LINE アカウントに権限がなかったこと（サーバーへ到達する前の段階）。そのアカウントを「権限設定」でテスターに追加した後は、メモが表示された |
| 更新スクリプトと `sudo sg reset-demo`（`09fbc61`） | 実接続 | 合格 | サーバーで `update.sh` による更新、`reset-demo` による全消去と空の DB での再起動、その後のデモの一巡を確認（ユーザー報告） |

**まだ記録していないこと**：実機の OS・版、LINE の版、友だち追加の前後、ガイドページから LINE への自動遷移の成否、「リンクから始めるまで」の操作数（SG-07、[deploy.md](deploy.md) §5 の様式で記録する）。iOS と Android の両方での確認。

**パイロット前に必要なこと**：LINE Login チャネルを「公開」に切り替える（開発中のままでは、Admin・テスター以外の参加者は完了画面を開けない）。

## その他の SG 要件

SG-03（Compiler・実LLM）、SG-13（実LLM）、SG-14（実機での読みやすさ）は段階4・5で確認します。
