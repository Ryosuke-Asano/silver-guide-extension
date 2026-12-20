#!/usr/bin/env bash
# DuckDNS のサブドメインを、この VM の今の外部IPに向ける（cron で5分ごと）。
# トークンは /etc/silver-guide/duckdns（root のみ読める）に置き、コマンドラインに出さない。
set -euo pipefail
# shellcheck disable=SC1091
. /etc/silver-guide/duckdns
curl -fsS --max-time 20 -K - <<EOF
url = "https://www.duckdns.org/update?domains=${DUCKDNS_DOMAIN}&token=${DUCKDNS_TOKEN}&ip="
EOF
