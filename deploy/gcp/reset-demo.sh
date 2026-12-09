#!/usr/bin/env bash
# デモ用のデータを全部消して、まっさらな状態に戻す（試験運用モード専用）。
#   sudo sg reset-demo          消える件数を表示し、確認してから実行
#   sudo sg reset-demo --yes    確認を省略
#
# 安全のため、次の場合は何も消さずに中止する。
# - 設定ファイルが NODE_ENV=production（本番モード）
# - DB に実在ページ（架空でない）のガイドが1件でもある
# - DB のパスがデータディレクトリの外
#
# 消えるもの：ガイドと承認の記録、LINE のセッション、評価用コードと研究用記録、監査ログ、変換の依頼。
# ガイドの公開コード（/p/...）も新しくなるため、前に送ったリンクは使えなくなる。
set -euo pipefail

ENV_FILE="/etc/silver-guide/env"
DATA_DIR="/var/lib/silver-guide"
APP_DIR="/opt/silver-guide"
APP_USER="silverguide"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

die() { printf '\033[1;31m中止: %s\033[0m\n' "$*" >&2; exit 1; }

YES=0
for arg in "$@"; do
  case "$arg" in
    -y | --yes) YES=1 ;;
    -h | --help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "知らないオプションです: $arg（使い方: sudo sg reset-demo [--yes]）" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "sudo を付けて実行してください"
[ -f "$ENV_FILE" ] || die "設定ファイル $ENV_FILE がありません"

env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1; }

NODE_ENV_VALUE="$(env_value NODE_ENV)"
[ "$NODE_ENV_VALUE" != "production" ] || die "本番モード（NODE_ENV=production）では使えません"

DB="$(env_value DATABASE_PATH)"
DB="${DB:-$DATA_DIR/silver-guide.sqlite}"
case "$DB" in
  "$DATA_DIR"/*) ;;
  *) die "DB のパスが $DATA_DIR の外です: $DB" ;;
esac

SUMMARY="$(sudo -u "$APP_USER" /usr/local/bin/node --no-warnings "$SCRIPT_DIR/demo-db-summary.mjs" "$DB")"
field() { printf '%s' "$SUMMARY" | sed -n "s/.*\"$1\":\([0-9a-z]*\).*/\1/p"; }

if [ "$(field exists)" != "true" ]; then
  echo "DB がまだありません（$DB）。消すものはありません。"
  exit 0
fi

REAL="$(field realGuideVersions)"
[ "${REAL:-0}" -eq 0 ] || die "実在ページのガイドが ${REAL} 件あります。reset-demo は架空ガイドだけのときに使えます"

cat <<EOF
次のデータを消して、まっさらな状態に戻します（元に戻せません）。
  ガイド                : $(field guides) 件（版 $(field versions) 件）
  LINE のセッション     : $(field sessions) 件
  評価用コード          : $(field researchCodes) 件／研究用記録 $(field researchEvents) 件
  監査ログ              : $(field auditEvents) 件
  変換の依頼            : $(field conversions) 件
  ※ ガイドのURL（/p/...）は新しくなり、前に送ったリンクは使えなくなります。
EOF

if [ "$YES" -ne 1 ]; then
  read -r -p "消してよければ yes と入力してください: " answer
  [ "$answer" = "yes" ] || { echo "中止しました。何も消していません。"; exit 1; }
fi

echo "==> サーバーを止めます"
systemctl stop silver-guide
rm -f -- "$DB" "$DB-wal" "$DB-shm"
echo "==> サーバーを起動します（空の DB を作り直します）"
systemctl start silver-guide

for _ in $(seq 1 30); do
  curl -fsS http://127.0.0.1:8787/health >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS http://127.0.0.1:8787/health >/dev/null || die "起動を確認できません。sudo journalctl -u silver-guide -n 50 を見てください"

cat <<EOF

まっさらな状態に戻しました。
  ブラウザーで https://<ドメイン>/ を開き、架空ページのURLを入れて「ガイドを作る」を押すと、すぐ利用できます。
  （AUTO_PUBLISH=0 で運用している場合は、続けて sudo sg guide approve dev_sakura_moving 1 --by <名前>）
  画面が「前の依頼は表示できません」となったら、URL の ?c=... を消して開き直してください。
EOF
