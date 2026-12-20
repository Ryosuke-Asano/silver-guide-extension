#!/usr/bin/env bash
# Silver Guide のコードを最新にして再起動する（データ・設定は残る）。
#   sudo bash /opt/silver-guide/deploy/gcp/update.sh            # 今のブランチの最新
#   sudo BRANCH=silver-guide-v4 bash /opt/silver-guide/deploy/gcp/update.sh
set -euo pipefail
APP_DIR="/opt/silver-guide"
APP_USER="silverguide"
[ "$(id -u)" -eq 0 ] || { echo "sudo を付けて実行してください" >&2; exit 1; }
BRANCH="${BRANCH:-$(sudo -u "$APP_USER" git -C "$APP_DIR" rev-parse --abbrev-ref HEAD)}"

echo "==> $BRANCH を取得します"
sudo -u "$APP_USER" git -C "$APP_DIR" fetch origin "$BRANCH"
sudo -u "$APP_USER" git -C "$APP_DIR" checkout -q "$BRANCH"
sudo -u "$APP_USER" git -C "$APP_DIR" reset -q --hard "origin/$BRANCH"
echo "==> ビルドします"
sudo -u "$APP_USER" -H bash -c "cd '$APP_DIR' && export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 && corepack pnpm install --frozen-lockfile && corepack pnpm build"
install -m 644 "$APP_DIR/deploy/gcp/silver-guide.service" /etc/systemd/system/silver-guide.service
install -m 755 "$APP_DIR/deploy/gcp/sg" /usr/local/bin/sg
systemctl daemon-reload
systemctl restart silver-guide
sleep 3
curl -fsS http://127.0.0.1:8787/health && echo
echo "==> 更新しました（$(sudo -u "$APP_USER" git -C "$APP_DIR" rev-parse --short HEAD)）"
