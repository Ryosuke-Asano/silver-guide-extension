# 配備とLINE接続の手順

段階3で実装した LINE 接続を、実際の公開先で動かすための手順です。外部の準備（LINEチャネル、公開先）の作り方は、引き継ぎパッケージの `08_EXTERNAL_SETUP_GUIDE.md` を参照してください。**Google Cloud（e2-micro）を使う場合の具体的な手順は [deploy-gcp.md](deploy-gcp.md)** にあります。

> この手順書の内容は、まだ実際の公開先で確認していません（2026-12-09 時点）。実施した結果は `docs/verification.md` に記録してください。

## 1. 公開先の条件

- 固定の `https://` URL（ngrok などの一時URLは使わない）
- Node.js 24 系
- 永続ディスク（SQLite のファイルを置く。再起動で消えるディスクは不可）
- サーバー1台・1プロセス（受信箱の処理は1プロセスで順番に行う設計のため、複数台・複数プロセスにしない）

## 2. ビルドと起動

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm build
```

リポジトリ直下に `.env` を作り（`.env.example` をコピー）、少なくとも次を設定します。

| 項目 | 値 |
| --- | --- |
| `NODE_ENV` | `production` |
| `APP_ORIGIN` | 公開URL（例：`https://silver-guide.example.jp`） |
| `DATABASE_PATH` | 永続ディスク上のパス（例：`/var/lib/silver-guide/silver-guide.sqlite`） |
| `ALLOWLIST_PATH` | 本番用の許可リスト（`apps/server/config/allowed-sources.json`。実在ページの選定後に作る） |
| `LINE_*`・`LIFF_ID` | LINE Developers コンソールの値 |
| `WEB_DIST` | `apps/web/dist`（Web画面を同じサーバーから配信する場合） |

本番（`NODE_ENV=production`）では、`DEV_PREVIEW` と `ALLOW_FICTIONAL_GUIDES` を設定すると起動を拒否します。

起動：

```sh
pnpm start
```

起動ログに `line: webhook=on reply=live liff=on` と出れば、LINE の設定は読み込まれています。`設定待ち` や `reply=mock` と出る項目は、値が入っていません。

### 常駐とHTTPS（VPSの例）

systemd でプロセスを常駐させ、Caddy などのリバースプロキシで HTTPS を終端します。

```ini
# /etc/systemd/system/silver-guide.service（例）
[Service]
WorkingDirectory=/opt/silver-guide
ExecStart=/usr/bin/env pnpm start
Restart=always
User=silver-guide
```

```text
# Caddyfile（例）
silver-guide.example.jp {
  reverse_proxy localhost:8787
}
```

## 3. LINE 側の設定

### Messaging API チャネル

1. 「Messaging API設定」→ Webhook URL に `https://<APP_ORIGIN>/api/line/webhook` を入れる。
2. 「検証」を押して「成功」になることを確認する（署名つきの空イベントに 200 を返します）。
3. 「Webhookの利用」をオンにする。
4. LINE Official Account Manager の応答設定で、チャット・あいさつメッセージ・応答メッセージをオフにする。

### LINE Login チャネル（同じプロバイダー）

1. 「LIFF」タブで LIFF アプリを追加する。
   - サイズ：Full
   - エンドポイントURL：`https://<APP_ORIGIN>/liff/memo`
   - Scope：`openid` のみ
2. 表示された LIFF ID を `LIFF_ID` に、チャネルIDを `LINE_LOGIN_CHANNEL_ID` に設定する。
3. 「開発中」の間は、テストに使う LINE アカウントを「ロール」でテスターに追加する。

## 4. 動作確認の流れ

1. Web画面で対象ページのURLを入れる。自動の検査に通ればすぐ公開される（D-11。`AUTO_PUBLISH=0` の場合は `pnpm guide approve <guideId> <版> --by <担当者名>` で承認する）。
2. 表示されたガイドURLをスマートフォンで開き、「LINEで始める」から開始用の文を送る。
3. 「始める」→ 質問に答える → 最終確認 → 窓口メモ → 「保存した」まで進む。
4. メモの下に出るリンクから、完了画面（LIFF）でメモが表示されることを確認する。

## 5. 実機確認の記録様式（SG-07）

確認のたびに1行記録します。「3操作以内」は測定結果として報告し、目標の達成を推定で書かない。

| 日時 | 確認者 | OS・版 | LINE の版 | 友だち追加 | 開き方 | 自動でLINEへ移ったか | 開始コードが入力欄に入ったか | リンクから「始める」までの操作数 | L2 メモ | 完了画面（LIFF） | 気づいたこと |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | | iOS / Android | | 前 / 後 | LINE内ブラウザー / 外部ブラウザー | はい / いいえ | はい / いいえ | | 取得 / 未 | 表示 / 未 | |

操作数の数え方：家族とのトークでガイドURLを押した操作を1とし、「始める」を押した操作までを数える。友だち追加の操作は別に数える。

## 6. データの扱いの確認

- 期限処理は起動時と10分ごとに動き、作成から24時間を過ぎたセッション・受信データと、90日を過ぎた監査ログ・変換履歴を削除する。
- 削除時は SQLite の `secure_delete` で領域を上書きし、WAL をチェックポイントする。**バックアップを取る場合、バックアップ内のデータはこの処理では消えない**。バックアップの保存期間を別に決めること。
- LINE のトーク履歴や LINE 側のサーバー上のデータは、このサービスからは消せない。
- 研究用記録（`research_events`）は自動では削除しない。同意書で定めた期間に、手作業で削除する。
