#!/usr/bin/env bash
# Manage the public domain (and optional IP -> domain HTTPS redirect + Shipbox origin whitelist)
# for a standalone Shiguang host listed in ops/shiguang-hosts.conf.
#
# Usage:
#   bash scripts/set-shiguang-domain.sh --target customer-main --domain shiguang.160.mqxpyy.com \
#     [--redirect-ip 8.138.36.160] [--shipbox-app shiguang] [--skip-dns-check] [--dry-run]
set -euo pipefail
cd "$(dirname "$0")/.."

HOSTS_FILE="ops/shiguang-hosts.conf"
TARGET="customer-main"
DOMAIN=""
REDIRECT_IP=""
SHIPBOX_APP=""
SHIPBOX_APP_NAME="时光对望独立版"
SKIP_DNS_CHECK=0
DRY_RUN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) TARGET="$2"; shift 2 ;;
    --domain) DOMAIN="$2"; shift 2 ;;
    --redirect-ip) REDIRECT_IP="$2"; shift 2 ;;
    --shipbox-app) SHIPBOX_APP="$2"; shift 2 ;;
    --shipbox-name) SHIPBOX_APP_NAME="$2"; shift 2 ;;
    --skip-dns-check) SKIP_DNS_CHECK=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help)
      sed -n '2,8p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$DOMAIN" ]]; then
  echo "Usage: $0 --target <name> --domain <hostname> [--redirect-ip <ipv4>] [--shipbox-app <appId>]" >&2
  exit 1
fi
DOMAIN="${DOMAIN#https://}"
DOMAIN="${DOMAIN#http://}"
DOMAIN="${DOMAIN%/}"
if [[ ! "$DOMAIN" =~ ^[a-zA-Z0-9.-]+$ ]]; then
  echo "Invalid --domain: $DOMAIN" >&2
  exit 1
fi
if [[ -n "$REDIRECT_IP" && ! "$REDIRECT_IP" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  echo "Invalid --redirect-ip: $REDIRECT_IP" >&2
  exit 1
fi

lookup_host_line() {
  awk -v t="$1" '!/^[[:space:]]*(#|$)/ && $1 == t { print; exit }' "$HOSTS_FILE"
}

host_line="$(lookup_host_line "$TARGET")"
if [[ -z "$host_line" ]]; then
  echo "Target '$TARGET' not found in $HOSTS_FILE" >&2
  exit 1
fi
SSH_HOST="$(awk '{print $2}' <<<"$host_line")"
OLD_PUBLIC_URL="$(awk '{print $3}' <<<"$host_line")"
NEW_PUBLIC_URL="https://${DOMAIN}"

# Optional DNS sanity check before touching remote Caddy
is_ipv4=0
if [[ "$DOMAIN" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  is_ipv4=1
fi

if [[ "$is_ipv4" == "0" && "$SKIP_DNS_CHECK" == "0" ]]; then
  resolved_ips="$(dig +short "$DOMAIN" A @223.5.5.5 2>/dev/null | tr '\n' ' ' | xargs || true)"
  if [[ -z "$resolved_ips" ]]; then
    resolved_ips="$(dig +short "$DOMAIN" A 2>/dev/null | tr '\n' ' ' | xargs || true)"
  fi
  echo "DNS check: ${DOMAIN} -> ${resolved_ips:-<none>}"
  if [[ -z "$resolved_ips" ]]; then
    echo "ERROR: ${DOMAIN} has no A record yet. Pass --skip-dns-check to force." >&2
    exit 1
  fi
  if [[ -n "$REDIRECT_IP" && " $resolved_ips " != *" $REDIRECT_IP "* ]]; then
    echo "ERROR: ${DOMAIN} resolves to (${resolved_ips}), expected ${REDIRECT_IP}." >&2
    exit 1
  fi
fi

tls_block=""
if [[ "$is_ipv4" == "1" ]]; then
  tls_block=$'\ttls {\n\t\tissuer acme {\n\t\t\tprofile shortlived\n\t\t}\n\t}'
fi

extra_blocks=""
if [[ -n "$REDIRECT_IP" && "$REDIRECT_IP" != "$DOMAIN" ]]; then
  extra_blocks=$(cat <<EOF

https://${REDIRECT_IP} {
	tls {
		issuer acme {
			profile shortlived
		}
	}
	redir https://${DOMAIN}{uri} permanent
}
EOF
)
fi

rendered_caddyfile="$(
  PUBLIC_HOST="$DOMAIN" TLS_BLOCK="$tls_block" EXTRA_BLOCKS="$extra_blocks" node -e '
    const fs = require("node:fs");
    let tpl = fs.readFileSync("ops/Caddyfile.shiguang-standalone", "utf8");
    tpl = tpl.replaceAll("__PUBLIC_HOST__", process.env.PUBLIC_HOST);
    tpl = tpl.replaceAll("__TLS_BLOCK__", process.env.TLS_BLOCK);
    tpl = tpl.replaceAll("__EXTRA_BLOCKS__", process.env.EXTRA_BLOCKS);
    process.stdout.write(tpl.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n");
  '
)"

echo "Target:       ${TARGET} (${SSH_HOST})"
echo "Old URL:      ${OLD_PUBLIC_URL}"
echo "New URL:      ${NEW_PUBLIC_URL}"
if [[ -n "$REDIRECT_IP" && "$REDIRECT_IP" != "$DOMAIN" ]]; then
  echo "IP redirect:  https://${REDIRECT_IP} -> ${NEW_PUBLIC_URL} (308)"
fi
if [[ -n "$SHIPBOX_APP" ]]; then
  echo "Shipbox app:  ${SHIPBOX_APP} (origin -> ${NEW_PUBLIC_URL})"
fi

if [[ "$DRY_RUN" == "1" ]]; then
  echo "--- Rendered Caddyfile ---"
  printf '%s' "$rendered_caddyfile"
  exit 0
fi

# 1. Validate & install Caddyfile on remote host with rollback on error
printf '%s' "$rendered_caddyfile" | ssh "$SSH_HOST" "cat > /tmp/Caddyfile.shiguang.next"
ssh "$SSH_HOST" bash -s <<'REMOTE'
set -euo pipefail
caddy validate --config /tmp/Caddyfile.shiguang.next --adapter caddyfile
cp -a /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak
mv /tmp/Caddyfile.shiguang.next /etc/caddy/Caddyfile
chmod 644 /etc/caddy/Caddyfile
if ! systemctl reload caddy; then
  echo "Caddy reload failed, rolling back..." >&2
  cp -a /etc/caddy/Caddyfile.bak /etc/caddy/Caddyfile
  systemctl reload caddy || systemctl restart caddy
  exit 1
fi
REMOTE

# 2. Verify HTTPS certificate issuance & health endpoint (auto-rollback Caddy if blocked, e.g. ICP filing)
echo "Waiting for TLS certificate and ${NEW_PUBLIC_URL}/api/health ..."
ok=0
for i in $(seq 1 20); do
  if curl -fsS --max-time 5 "${NEW_PUBLIC_URL}/api/health" >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 2
done
if [[ "$ok" != "1" ]]; then
  echo "ERROR: ${NEW_PUBLIC_URL}/api/health did not become healthy from public network (check DNS / Aliyun ICP filing). Rolling back Caddyfile..." >&2
  ssh "$SSH_HOST" "cp -a /etc/caddy/Caddyfile.bak /etc/caddy/Caddyfile && systemctl reload caddy" >&2 || true
  exit 1
fi
echo "OK: ${NEW_PUBLIC_URL}/api/health is live over HTTPS."

if [[ -n "$REDIRECT_IP" && "$REDIRECT_IP" != "$DOMAIN" ]]; then
  redir_loc="$(curl -ksSI --max-time 8 "https://${REDIRECT_IP}/api/health" | awk -F': ' 'tolower($1)=="location"{print $2}' | tr -d '\r' || true)"
  echo "Redirect check: https://${REDIRECT_IP}/api/health -> ${redir_loc:-<none>}"
fi

# 3. Update ops/shiguang-hosts.conf single source of truth
TARGET_NAME="$TARGET" NEW_URL="$NEW_PUBLIC_URL" node -e '
  const fs = require("node:fs");
  const file = "ops/shiguang-hosts.conf";
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const updated = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const m = line.match(/^(\S+)(\s+)(\S+)(\s+)(\S+)(.*)$/);
    if (!m || m[1] !== process.env.TARGET_NAME) return line;
    const pad = " ".repeat(Math.max(2, 32 - process.env.NEW_URL.length));
    return `${m[1]}${m[2]}${m[3]}${m[4]}${process.env.NEW_URL}${pad}${m[6].trimStart()}`;
  });
  fs.writeFileSync(file, updated.join("\n"));
'
echo "Updated ${HOSTS_FILE}."

# 4. Update Shipbox allowed origin whitelist (preserves existing ingestKey & reporterSecret)
if [[ -n "$SHIPBOX_APP" ]] && command -v shipbox >/dev/null 2>&1; then
  shipbox feedback register-app "$SHIPBOX_APP" \
    --name "$SHIPBOX_APP_NAME" \
    --origin "$NEW_PUBLIC_URL" \
    --json >/dev/null
  echo "Updated Shipbox app '${SHIPBOX_APP}' allowed origin to ${NEW_PUBLIC_URL}."
fi
