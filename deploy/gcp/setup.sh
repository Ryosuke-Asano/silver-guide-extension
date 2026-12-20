#!/usr/bin/env bash
# Silver Guide サーバーの初期セットアップ（Google Cloud Compute Engine・Debian 12 想定）
#
# VM の SSH 画面で次のように実行する（手順は docs/deploy-gcp.md）。
#   sudo apt-get update && sudo apt-get install -y git
#   git clone -b feat/line-entry https://github.com/Ryosuke-Asano/silver-guide-extension.git ~/silver-guide-src
#   sudo bash ~/silver-guide-src/deploy/gcp/setup.sh
#
# 何度実行してもよい（既にあるものは作り直さない。設定ファイル /etc/silver-guide/env は上書きしない）。
# 行うこと：スワップ作成、Node.js 24 の導入（公式配布物を SHA-256 で検証）、Caddy（自動HTTPS）の導入、
# 専用ユーザーとディレクトリの作成、コードの取得とビルド、設定ファイルの作成、systemd での常駐、
# 任意で DuckDNS の IP 自動更新。
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/Ryosuke-Asano/silver-guide-extension.git}"
BRANCH="${BRANCH:-feat/line-entry}"
APP_USER="silverguide"
APP_DIR="/opt/silver-guide"
DATA_DIR="/var/lib/silver-guide"
CONF_DIR="/etc/silver-guide"
ENV_FILE="$CONF_DIR/env"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mエラー: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "sudo を付けて実行してください（sudo bash $0）"
command -v apt-get >/dev/null || die "Debian / Ubuntu 以外には対応していません"

# --- 1. ドメイン名 -----------------------------------------------------------
DOMAIN="${DOMAIN:-}"
if [ -z "$DOMAIN" ] && [ -f "$ENV_FILE" ]; then
  DOMAIN="$(sed -n 's#^APP_ORIGIN=https://##p' "$ENV_FILE" | head -n1)"
fi
if [ -z "$DOMAIN" ]; then
  read -r -p "公開に使うドメイン名（例：silver-guide-xxxx.duckdns.org）: " DOMAIN
fi
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "ドメイン名の形が正しくありません: $DOMAIN"

# --- 2. スワップ（メモリ1GBの e2-micro でビルドするため） ----------------------
if ! swapon --show | grep -q .; then
  say "スワップ（2GB）を作成します"
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# --- 3. 基本パッケージ ---------------------------------------------------------
say "基本パッケージを入れます"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl git xz-utils gnupg debian-keyring debian-archive-keyring apt-transport-https

# --- 4. Node.js 24（公式配布物を SHA-256 で検証） ------------------------------
if ! command -v node >/dev/null || [[ "$(node --version)" != v24.* ]]; then
  say "Node.js 24 を入れます"
  ARCH="$(dpkg --print-architecture)"
  case "$ARCH" in amd64) NODE_ARCH="x64" ;; arm64) NODE_ARCH="arm64" ;; *) die "未対応のCPU: $ARCH" ;; esac
  TMP="$(mktemp -d)"
  curl -fsSL "https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt" -o "$TMP/SHASUMS256.txt"
  TARBALL="$(grep -o "node-v24\.[0-9]*\.[0-9]*-linux-${NODE_ARCH}\.tar\.xz" "$TMP/SHASUMS256.txt" | head -n1)"
  [ -n "$TARBALL" ] || die "Node.js 24 の配布物が見つかりません"
  curl -fsSL "https://nodejs.org/dist/latest-v24.x/$TARBALL" -o "$TMP/$TARBALL"
  (cd "$TMP" && grep " $TARBALL\$" SHASUMS256.txt | sha256sum -c -) || die "Node.js のチェックサムが一致しません"
  tar -xJf "$TMP/$TARBALL" -C /usr/local --strip-components=1 --exclude CHANGELOG.md --exclude LICENSE --exclude README.md
  rm -rf "$TMP"
fi
node --version
corepack enable

# --- 5. Caddy（Let's Encrypt による自動HTTPS） -----------------------------
if ! command -v caddy >/dev/null; then
  say "Caddy を入れます"
  curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' -o /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

# --- 6. 専用ユーザーとディレクトリ ---------------------------------------------
say "専用ユーザーとディレクトリを用意します"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir "/home/$APP_USER" --shell /usr/sbin/nologin "$APP_USER"
install -d -o "$APP_USER" -g "$APP_USER" -m 755 "$APP_DIR"
install -d -o "$APP_USER" -g "$APP_USER" -m 700 "$DATA_DIR"
install -d -o root -g "$APP_USER" -m 750 "$CONF_DIR"

# --- 7. コードの取得とビルド ---------------------------------------------------
say "コード（$BRANCH）を取得してビルドします。数分かかります"
if [ ! -d "$APP_DIR/.git" ]; then
  sudo -u "$APP_USER" git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
else
  sudo -u "$APP_USER" git -C "$APP_DIR" fetch origin "$BRANCH"
  sudo -u "$APP_USER" git -C "$APP_DIR" checkout -q "$BRANCH"
  sudo -u "$APP_USER" git -C "$APP_DIR" reset -q --hard "origin/$BRANCH"
fi
sudo -u "$APP_USER" -H bash -c "cd '$APP_DIR' && export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 && corepack pnpm install --frozen-lockfile && corepack pnpm build"

# --- 8. 設定ファイル（秘密の値はここに置く。既にあれば上書きしない） ----------------
if [ ! -f "$ENV_FILE" ]; then
  say "設定ファイル $ENV_FILE を作ります。LINE の値は後から入れても構いません（Enter で空欄）"
  read -r -p "LINE チャネルシークレット（Messaging API）: " -s LINE_CHANNEL_SECRET; echo
  read -r -p "LINE チャネルアクセストークン（長期）: " -s LINE_CHANNEL_ACCESS_TOKEN; echo
  read -r -p "ボットのベーシックID（@から始まる）: " LINE_BOT_BASIC_ID
  read -r -p "LINE Login のチャネルID: " LINE_LOGIN_CHANNEL_ID
  read -r -p "LIFF ID（未作成なら空欄）: " LIFF_ID
  umask 027
  cat > "$ENV_FILE" <<EOF
# Silver Guide サーバーの設定（このファイルは秘密情報を含む。共有しない）
# 試験運用モード：架空ガイドで LINE 接続を確かめる設定。実在ページの運用を始めるときは
# NODE_ENV=production と本番用の許可リスト（ALLOWLIST_PATH）に切り替える（docs/deploy-gcp.md）。
APP_ORIGIN=https://$DOMAIN
PORT=8787
DATABASE_PATH=$DATA_DIR/silver-guide.sqlite
WEB_DIST=$APP_DIR/apps/web/dist
LINE_CHANNEL_SECRET=$LINE_CHANNEL_SECRET
LINE_CHANNEL_ACCESS_TOKEN=$LINE_CHANNEL_ACCESS_TOKEN
LINE_BOT_BASIC_ID=$LINE_BOT_BASIC_ID
LINE_LOGIN_CHANNEL_ID=$LINE_LOGIN_CHANNEL_ID
LIFF_ID=$LIFF_ID
SESSION_TTL_HOURS=24
AUDIT_TTL_DAYS=90
PURGE_INTERVAL_MINUTES=10
EOF
  chown root:"$APP_USER" "$ENV_FILE"
  chmod 640 "$ENV_FILE"
  unset LINE_CHANNEL_SECRET LINE_CHANNEL_ACCESS_TOKEN
else
  say "設定ファイル $ENV_FILE は既にあるので、そのまま使います"
fi

# --- 9. 常駐（systemd） -------------------------------------------------------
say "サーバーを常駐させます"
install -m 644 "$SCRIPT_DIR/silver-guide.service" /etc/systemd/system/silver-guide.service
install -m 755 "$SCRIPT_DIR/sg" /usr/local/bin/sg
systemctl daemon-reload
systemctl enable silver-guide >/dev/null
systemctl restart silver-guide

# --- 10. HTTPS（Caddy） ------------------------------------------------------
say "HTTPS を設定します（$DOMAIN）"
sed "s#__DOMAIN__#$DOMAIN#g" "$SCRIPT_DIR/Caddyfile.template" > /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

# --- 11. DuckDNS の IP 自動更新（任意） ----------------------------------------
if [[ "$DOMAIN" == *.duckdns.org ]] && [ ! -f "$CONF_DIR/duckdns" ]; then
  read -r -p "DuckDNS のトークン（IP の自動更新に使う。静的IPを予約したなら空欄）: " -s DUCKDNS_TOKEN; echo
  if [ -n "$DUCKDNS_TOKEN" ]; then
    umask 077
    printf 'DUCKDNS_DOMAIN=%s\nDUCKDNS_TOKEN=%s\n' "${DOMAIN%.duckdns.org}" "$DUCKDNS_TOKEN" > "$CONF_DIR/duckdns"
    chmod 600 "$CONF_DIR/duckdns"
    install -m 755 "$SCRIPT_DIR/duckdns-update.sh" /usr/local/bin/silver-guide-duckdns
    echo '*/5 * * * * root /usr/local/bin/silver-guide-duckdns >/dev/null 2>&1' > /etc/cron.d/silver-guide-duckdns
    /usr/local/bin/silver-guide-duckdns || true
  fi
  unset DUCKDNS_TOKEN
fi

# --- 12. 確認 ---------------------------------------------------------------
say "起動を確認します"
for _ in $(seq 1 30); do
  curl -fsS http://127.0.0.1:8787/health >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS http://127.0.0.1:8787/health && echo
journalctl -u silver-guide -n 5 --no-pager | grep -v ExperimentalWarning || true

cat <<EOF

完了しました。
  公開URL        : https://$DOMAIN
  Webhook URL    : https://$DOMAIN/api/line/webhook   （LINE Developers に設定する）
  LIFF の URL    : https://$DOMAIN/liff/memo          （LIFF アプリのエンドポイントに設定する）
  状態の確認     : sudo systemctl status silver-guide
  ログ           : sudo journalctl -u silver-guide -f
  承認などの操作 : sudo sg guide list ／ sudo sg guide approve <guideId> <版> --by <名前>
  設定の変更     : sudo nano $ENV_FILE  → sudo systemctl restart silver-guide
  コードの更新   : sudo bash $APP_DIR/deploy/gcp/update.sh
EOF
