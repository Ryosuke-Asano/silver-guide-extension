# Silver Guide（Web/LINE版）

家族が行政手続きページのURLをWebアプリに入力すると、既存のフォーム・説明文から会話型ガイドを作り、検証・人間承認のあとにガイドURLを発行します。家族はそのURLを自分のLINEから親・祖父母などへ送り、受け取った本人がSilver GuideのLINE公式アカウントで、自分の意思で手続きの準備を進めます。最終成果物は、本人が窓口へ持参できるメモと必要書類チェックリスト（L2）です。

> Silver Guideは行政の公式窓口ではなく、申請の送信や代理申請は行いません。家族からの依頼が開始のきっかけになること等は、検証中の仮説です。

## このブランチについて

`silver-guide-v4` は、同じリポジトリのブラウザー拡張機能（`master`）とGitの共通祖先を持たない、独立した開発系列です。

- 旧`master`との履歴結合（`--allow-unrelated-histories`）は行いません。
- 実装ブランチからのPRは `silver-guide-v4` 宛てにします。

## 実装状況

段階0（土台）の作成中です。アプリ本体はまだありません。要件ごとの状況は [docs/acceptance-tests.md](docs/acceptance-tests.md) と今後追加する検証記録で管理します。

## 資料

| 資料 | 内容 |
| --- | --- |
| [docs/product-spec-v0.4.md](docs/product-spec-v0.4.md) | 製品仕様書 v0.4 原本（改訂案・チーム確認前） |
| [docs/implementation-handoff.md](docs/implementation-handoff.md) | 実装引き継ぎ：決定事項、アーキテクチャ、Runtime・LINE・保存方針、実装順 |
| [docs/acceptance-tests.md](docs/acceptance-tests.md) | 受け入れ基準 SG-01〜SG-18 |
| [docs/decisions.md](docs/decisions.md) | 決定記録。引き継ぎ資料の初期案より優先する |
| [AGENTS.md](AGENTS.md) | 開発エージェント向けの作業規約 |
