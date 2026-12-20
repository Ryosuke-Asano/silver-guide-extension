# Google Cloud（e2-micro）への配備手順

Silver Guide のサーバーを、Google Cloud の無料枠の VM（Compute Engine の e2-micro）で24時間動かし、LINE とつなぐための手順です。初めての人が上から順に進められるように書いています。共通の考え方は [deploy.md](deploy.md) にあります。

> **作成時点（2026-12-09）では、この手順を実際の Google Cloud で通しては確認していません。** スクリプトの構文検査だけを済ませています。進めた結果やつまずいた点は `docs/verification.md` に記録してください。
>
> 無料枠の条件・料金・画面の名前は変わることがあります。**申し込む前に、Google Cloud の「無料枠（Free Tier）」の公式ページで条件を確認してください。**

## 全体の流れ

| # | やること | 誰が | 目安 |
| --- | --- | --- | --- |
| 1 | Google Cloud のプロジェクト・請求先アカウント・予算アラートを作る | あなた（画面操作） | 15分 |
| 2 | VM（e2-micro）を作る | あなた（画面操作）または Claude Code（gcloud。実行前に確認） | 5分 |
| 3 | DuckDNS で無料のドメインを取る | あなた（画面操作） | 5分 |
| 4 | VM の SSH 画面でセットアップスクリプトを実行する | あなた（コマンド3行を貼り付け） | 15分 |
| 5 | LINE 側に Webhook URL と LIFF を設定する | あなた（画面操作） | 10分 |
| 6 | スマートフォンで一巡を試す | あなた | 10分 |

## 0. 始める前に

- **Google アカウント**：学校のアカウント（`@iniad.org`）は、組織の設定でプロジェクト作成や課金が制限されていることがあります。制限されていたら、チームで管理できる個人のアカウントを使ってください（どのアカウントで管理するかはチームで決める）。
- **クレジットカード**：請求先アカウントの作成に必要です。無料枠の範囲なら請求は発生しない想定ですが、手順1-3の予算アラートを必ず設定してください。
- **データの場所**：無料枠は米国のリージョンだけです。本人の回答（最大24時間）が米国のサーバーに保存されます。チームでの了承と、同意書への記載が必要です。

## 1. プロジェクト・請求先・予算アラート

1. [Google Cloud コンソール](https://console.cloud.google.com/) を開く。
2. 上部のプロジェクト選択 →「新しいプロジェクト」→ 名前を `silver-guide` などにして作成する。**既存のほかのプロジェクトは使わない**。
3. 左メニュー「お支払い（Billing）」で請求先アカウントを作り、このプロジェクトにリンクする。
4. 「お支払い」→「予算とアラート」→ 予算を作成する。
   - 対象：このプロジェクト
   - 金額：100円
   - 通知：50%・90%・100%
5. 左メニュー「Compute Engine」を開き、API を有効にする（初回は数分かかる）。

## 2. VM を作る

「Compute Engine」→「VM インスタンス」→「インスタンスを作成」で、次のとおり設定します。**ここを間違えると無料枠から外れます**。

| 項目 | 設定 |
| --- | --- |
| 名前 | `silver-guide` |
| リージョン | **us-west1（オレゴン）**（日本に一番近い無料枠のリージョン。us-central1・us-east1 も無料枠の対象） |
| ゾーン | us-west1-b など |
| マシンの構成 | 汎用 → シリーズ **E2** → マシンタイプ **e2-micro** |
| ブートディスク | OS：**Debian 12**、ディスクの種類：**標準永続ディスク**、サイズ：**30 GB** |
| ファイアウォール | **「HTTP トラフィックを許可する」「HTTPS トラフィックを許可する」に両方チェック** |

画面右側に月額の見積もりが表示されます。見積もりは無料枠を差し引かない場合があるので、上の設定と一致していることを確認してから「作成」を押してください。

作成後、一覧に表示される**外部 IP アドレス**（例：`34.x.x.x`）を控えます。

> 外部 IP は、VM を停止・再起動すると変わることがあります。手順4のスクリプトで DuckDNS の自動更新を設定するので、静的 IP の予約は必須ではありません（静的 IP や外部 IPv4 の料金は要確認）。

### Claude Code に VM を作ってもらう場合

この PC には gcloud が入っています。手順1が終わったら、**プロジェクト ID**（例：`silver-guide-123456`）を Claude Code に伝えてください。次のコマンドを提示し、あなたの確認を得てから実行します。

```sh
gcloud config set project <プロジェクトID>
gcloud compute instances create silver-guide \
  --zone=us-west1-b --machine-type=e2-micro \
  --image-family=debian-12 --image-project=debian-cloud \
  --boot-disk-size=30GB --boot-disk-type=pd-standard \
  --tags=http-server,https-server
gcloud compute firewall-rules create silver-guide-web \
  --allow=tcp:80,tcp:443 --target-tags=http-server,https-server
```

## 3. DuckDNS でドメインを取る

LINE は `https://` の固定の住所にしか転送しないため、ドメイン名が必要です。

1. [DuckDNS](https://www.duckdns.org/) に、Google・GitHub などのアカウントでログインする。
2. 「sub domain」に好きな名前（例：`silver-guide-g8t2`）を入れて「add domain」を押す。
   - 公開URLは `https://silver-guide-g8t2.duckdns.org` になります。役所と誤解されない名前にしてください。
3. 「current ip」に、手順2で控えた VM の外部 IP を入れて「update ip」を押す。
4. 画面上部の **token** を控える（パスワードと同じ扱い。チャットや資料に貼らない）。

## 4. サーバーのセットアップ

1. Compute Engine の VM 一覧で、`silver-guide` の行の「**SSH**」ボタンを押す。ブラウザーに黒い画面（ターミナル）が開きます。
2. 次の3行を順に貼り付けて実行する。

   ```sh
   sudo apt-get update && sudo apt-get install -y git
   git clone -b feat/line-entry https://github.com/Ryosuke-Asano/silver-guide-extension.git ~/silver-guide-src
   sudo bash ~/silver-guide-src/deploy/gcp/setup.sh
   ```

3. 途中で質問されるので、答えて Enter を押す。シークレット類は入力しても画面に表示されません。

   | 質問 | 答え |
   | --- | --- |
   | 公開に使うドメイン名 | 手順3の `silver-guide-g8t2.duckdns.org` |
   | LINE チャネルシークレット | Messaging API チャネルの「チャネル基本設定」の値 |
   | LINE チャネルアクセストークン | Messaging API チャネルの「Messaging API設定」で発行した長期トークン |
   | ボットのベーシックID | `@` から始まる ID |
   | LINE Login のチャネルID | LINE Login チャネルの「チャネル基本設定」の値 |
   | LIFF ID | まだなければ空欄で Enter（手順5で追加） |
   | DuckDNS のトークン | 手順3の token |

4. 最後に「完了しました」と URL の一覧が表示されれば成功です。ビルドに数分かかります。

5. パソコンのブラウザーで `https://<ドメイン>/health` を開き、`{"status":"ok","schemaVersion":1}` と表示されることを確認する。
   - 証明書の取得に1〜2分かかることがあります。表示されなければ少し待ってから再読み込みしてください。

## 5. LINE 側の設定

### Webhook

1. LINE Developers →（Messaging API チャネル）→「Messaging API設定」。
2. Webhook URL に `https://<ドメイン>/api/line/webhook` を入れて「更新」。
3. 「検証」を押して「成功」と出ることを確認する。
4. 「Webhookの利用」をオンにする。

### LIFF（完了画面）

1. LINE Developers →（LINE Login チャネル）→「LIFF」→「追加」。
   - サイズ：Full
   - エンドポイントURL：`https://<ドメイン>/liff/memo`
   - Scope：`openid` のみ
2. 表示された LIFF ID を、VM の SSH 画面で設定ファイルに書き込み、再起動する。

   ```sh
   sudo nano /etc/silver-guide/env
   ```

   `LIFF_ID=` の行に値を入れ、Ctrl+O → Enter で保存、Ctrl+X で閉じる。

   ```sh
   sudo systemctl restart silver-guide
   ```

3. 「ロール」で、テストに使う LINE アカウントをテスターに追加する（チャネルが「開発中」の間）。

## 6. スマートフォンで一巡を試す

1. パソコンのブラウザーで `https://<ドメイン>` を開き、`https://sakura-city.invalid/procedures/moving-in` を入れて「ガイドを作る」を押す。自動の検査に通るとすぐ公開され、「利用できます」になる（[D-11](decisions.md)。人の承認は不要）。
2. 表示された依頼文とガイドURL（`https://<ドメイン>/p/xxxxxxxxxx`）を、スマートフォンの LINE で自分（または家族役）に送る。
3. スマートフォンでリンクを開き、「LINEで始める」→ 開始用の文を送信 →「始める」→ 質問に答える → 窓口メモ → 「保存した」。
4. メモの下のリンクから、完了画面にメモが表示されることを確認する。
5. 結果を [deploy.md](deploy.md) §5 の実機確認の様式に記録する。

人の承認を必要にする場合は、設定ファイルに `AUTO_PUBLISH=0` を加えて再起動し、`sudo sg guide approve dev_sakura_moving 1 --by あなたの名前` で承認する。

## 運用

| やりたいこと | コマンド（VM の SSH 画面） |
| --- | --- |
| 状態を見る | `sudo systemctl status silver-guide` |
| ログを見る | `sudo journalctl -u silver-guide -f`（Ctrl+C で終了） |
| ガイドの一覧・承認・失効 | `sudo sg guide list` ／ `approve` ／ `revoke` |
| 評価用コードの発行 | `sudo sg research issue dev_sakura_moving --count 3` |
| デモをまっさらにやり直す（試験運用モード専用） | `sudo sg reset-demo`（消える件数を表示し、`yes` と入力すると実行。本番モードや実在ページのガイドがあるときは中止） |
| 設定を変える | `sudo nano /etc/silver-guide/env` → `sudo systemctl restart silver-guide` |
| コードを最新にする | `sudo bash /opt/silver-guide/deploy/gcp/update.sh` |
| しばらく使わない | VM を「停止」する（ディスクは残る） |
| 完全にやめる | VM とディスクを「削除」し、プロジェクトもシャットダウンする（課金の防止） |

## 今の設定について（試験運用モード）

- このスクリプトは、**架空ガイドで LINE 接続を確かめる「試験運用モード」**で設定します（`NODE_ENV=production` にしていない）。架空ガイドには「開発用・架空」の表示が出ます。
- 実在の行政ページで運用を始めるときは、本番用の許可リスト（`apps/server/config/allowed-sources.json`）を用意したうえで、設定ファイルに `NODE_ENV=production` と `ALLOWLIST_PATH` を加えます。本番モードでは、架空ガイドの公開と開発用プレビューは起動時に拒否されます。

## データの扱い

- 本人のデータ（LINE user ID、回答、メモ）は `/var/lib/silver-guide` の SQLite に保存し、作成から24時間で削除します（[D-01](decisions.md)・[D-09](decisions.md)）。
- Google Cloud の**スナップショットやバックアップを作ると、その中のデータは自動では消えません**。取る場合は保存期間を決めてください。
- Caddy のアクセスログ（`/var/log/caddy/silver-guide.log`）は7日で削除されるよう設定しています。本文は記録しませんが、URL のクエリ（評価用コードなど）は残ります。
- 設定ファイル `/etc/silver-guide/env` と `/etc/silver-guide/duckdns` には秘密の値が入っています。root と専用ユーザー以外は読めない権限にしています。

## うまくいかないとき

| 症状 | 確認すること |
| --- | --- |
| `https://<ドメイン>/health` が開けない | DuckDNS の IP が VM の外部 IP と一致しているか。VM の作成時に HTTP・HTTPS の許可にチェックしたか。`sudo journalctl -u caddy -n 50` |
| 証明書のエラーが出る | DNS が VM を指してから1〜2分待つ。ポート80が開いていないと証明書を取れない |
| LINE の「検証」が失敗する | `sudo journalctl -u silver-guide -n 50`。チャネルシークレットが **Messaging API チャネル**の値か（LINE Login の値ではないか） |
| Bot が返事をしない | 起動ログが `line: webhook=on reply=live` になっているか。「Webhookの利用」がオンか。応答設定で自動応答がオフか |
| ビルドの途中で止まる | メモリ不足の可能性。`free -h` でスワップがあるか確認し、セットアップスクリプトをもう一度実行する |
| 完了画面に「本人の確認ができませんでした」 | `LINE_LOGIN_CHANNEL_ID` が正しいか。LINE Login チャネルが Messaging API と同じプロバイダーか。テスターに追加したか |
| メモのリンクを押すと LINE の画面で「400 Bad Request」「This channel is now developing status. User need to have developer role.」 | LINE Login チャネルが「開発中」で、開いた LINE アカウントに権限がない。「権限設定」でそのアカウントをテスターに招待し、スマートフォンの LINE アカウントで承認する。参加者に使ってもらう前には、チャネルを「公開」に切り替える（2026-12-09 に実際に発生・この方法で解消） |
