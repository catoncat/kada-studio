#!/usr/bin/env bash
# Idempotently bootstrap a fresh Linux host (Ubuntu/Debian/RHEL/OpenCloudOS x86_64/arm64)
# for standalone Shiguang deployment on standard HTTPS :443.
#
# Usage:
#   bash scripts/bootstrap-shiguang-host.sh --host root@8.138.36.160 --public-host 8.138.36.160
#   bash scripts/bootstrap-shiguang-host.sh --host shiguang-cust1 --public-host 8.138.36.160 --disable-ssh-password
set -euo pipefail
cd "$(dirname "$0")/.."

HOST=""
PUBLIC_HOST=""
NODE_VERSION="${NODE_VERSION:-24.22.1}"
PNPM_VERSION="${PNPM_VERSION:-12.18.0}"
CADDY_VERSION="${CADDY_VERSION:-2.11.4}"
DISABLE_SSH_PASSWORD=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host) HOST="$2"; shift 2 ;;
    --public-host) PUBLIC_HOST="$2"; shift 2 ;;
    --disable-ssh-password) DISABLE_SSH_PASSWORD=1; shift ;;
    -h|--help)
      sed -n '2,8p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$HOST" || -z "$PUBLIC_HOST" ]]; then
  echo "Usage: $0 --host <ssh_host> --public-host <ip_or_domain> [--disable-ssh-password]" >&2
  exit 1
fi
if [[ ! "$PUBLIC_HOST" =~ ^[a-zA-Z0-9.-]+$ ]]; then
  echo "Invalid --public-host: $PUBLIC_HOST" >&2
  exit 1
fi

is_ipv4=0
if [[ "$PUBLIC_HOST" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  is_ipv4=1
fi

tls_block=""
if [[ "$is_ipv4" == "1" ]]; then
  tls_block=$'\ttls {\n\t\tissuer acme {\n\t\t\tprofile shortlived\n\t\t}\n\t}'
fi

rendered_caddyfile="$(
  PUBLIC_HOST="$PUBLIC_HOST" TLS_BLOCK="$tls_block" node -e '
    const fs = require("node:fs");
    let tpl = fs.readFileSync("ops/Caddyfile.shiguang-standalone", "utf8");
    tpl = tpl.replaceAll("__PUBLIC_HOST__", process.env.PUBLIC_HOST);
    tpl = tpl.replaceAll("__TLS_BLOCK__", process.env.TLS_BLOCK);
    tpl = tpl.replaceAll("__EXTRA_BLOCKS__", "");
    process.stdout.write(tpl);
  '
)"

# Ship required unit/template files in a single archive.
tar -C ops -czf - \
  backup.mjs \
  caddy.service \
  shiguang.service \
  shiguang-backup.service \
  shiguang-backup.timer | \
  ssh "$HOST" "mkdir -p /tmp/shiguang-bootstrap && tar -xzf - -C /tmp/shiguang-bootstrap"

printf '%s\n' "$rendered_caddyfile" | ssh "$HOST" "cat > /tmp/shiguang-bootstrap/Caddyfile"

ssh "$HOST" bash -s -- "$NODE_VERSION" "$PNPM_VERSION" "$CADDY_VERSION" "$DISABLE_SSH_PASSWORD" <<'REMOTE'
set -euo pipefail
node_ver="$1"
pnpm_ver="$2"
caddy_ver="$3"
disable_ssh_pw="$4"

arch_raw="$(uname -m)"
case "$arch_raw" in
  x86_64|amd64) node_arch="x64"; caddy_arch="amd64" ;;
  aarch64|arm64) node_arch="arm64"; caddy_arch="arm64" ;;
  *) echo "Unsupported arch: $arch_raw" >&2; exit 1 ;;
esac

# 1. Base packages
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  if ! command -v curl >/dev/null 2>&1 || ! command -v xz >/dev/null 2>&1; then
    apt-get update -qq
    apt-get install -y -qq curl ca-certificates tar xz-utils
  fi
elif command -v dnf >/dev/null 2>&1; then
  if ! command -v curl >/dev/null 2>&1 || ! command -v xz >/dev/null 2>&1; then
    dnf install -y -q curl ca-certificates tar xz
  fi
fi

# 2. Node 24 into /usr/local/node24
if [[ ! -x /usr/local/node24/bin/node ]] || [[ "$(/usr/local/node24/bin/node -v 2>/dev/null || true)" != "v${node_ver}" ]]; then
  echo "Installing Node.js v${node_ver} (${node_arch})..."
  tmp_node="/tmp/node-v${node_ver}.tar.xz"
  curl -fsSL "https://npmmirror.com/mirrors/node/v${node_ver}/node-v${node_ver}-linux-${node_arch}.tar.xz" -o "$tmp_node" \
    || curl -fsSL "https://nodejs.org/dist/v${node_ver}/node-v${node_ver}-linux-${node_arch}.tar.xz" -o "$tmp_node"
  rm -rf /usr/local/node24.next
  mkdir -p /usr/local/node24.next
  tar -xJf "$tmp_node" -C /usr/local/node24.next --strip-components=1
  rm -f "$tmp_node"
  rm -rf /usr/local/node24
  mv /usr/local/node24.next /usr/local/node24
fi

export PATH="/usr/local/node24/bin:$PATH"
if [[ ! -x /usr/local/node24/bin/pnpm ]] || [[ "$(/usr/local/node24/bin/pnpm -v 2>/dev/null || true)" != "$pnpm_ver" ]]; then
  echo "Installing pnpm@${pnpm_ver}..."
  npm install -g "pnpm@${pnpm_ver}" --registry=https://registry.npmmirror.com
fi

# 3. System users & directories
if ! id -u shiguang >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin shiguang
fi
if ! id -u caddy >/dev/null 2>&1; then
  useradd --system --home-dir /var/lib/caddy --create-home --shell /usr/sbin/nologin caddy
fi

install -d -m755 /usr/local/lib/kada /opt/shiguang/releases /etc/caddy
install -d -m700 -o shiguang -g shiguang /var/lib/shiguang
install -d -m700 -o root -g root /etc/shiguang /var/backups/shiguang
install -d -m750 -o caddy -g caddy /var/lib/caddy

# 4. Caddy binary
if [[ ! -x /usr/local/bin/caddy ]]; then
  echo "Installing Caddy v${caddy_ver} (${caddy_arch})..."
  tmp_caddy="/tmp/caddy-${caddy_ver}.tar.gz"
  curl -fsSL --connect-timeout 10 --max-time 60 "https://gh-proxy.org/https://github.com/caddyserver/caddy/releases/download/v${caddy_ver}/caddy_${caddy_ver}_linux_${caddy_arch}.tar.gz" -o "$tmp_caddy" \
    || curl -fsSL --connect-timeout 15 --max-time 90 "https://github.com/caddyserver/caddy/releases/download/v${caddy_ver}/caddy_${caddy_ver}_linux_${caddy_arch}.tar.gz" -o "$tmp_caddy" \
    || curl -fsSL --connect-timeout 15 --max-time 90 "https://caddyserver.com/api/download?os=linux&arch=${caddy_arch}" -o /usr/local/bin/caddy
  if [[ -f "$tmp_caddy" ]]; then
    tar -xzf "$tmp_caddy" -C /usr/local/bin caddy
    rm -f "$tmp_caddy"
  fi
  chmod 0755 /usr/local/bin/caddy
fi

# 5. Install units, backup script, and Caddyfile
install -m644 /tmp/shiguang-bootstrap/backup.mjs /usr/local/lib/kada/backup.mjs
install -m644 /tmp/shiguang-bootstrap/caddy.service /etc/systemd/system/caddy.service
install -m644 /tmp/shiguang-bootstrap/shiguang.service /etc/systemd/system/shiguang.service
install -m644 /tmp/shiguang-bootstrap/shiguang-backup.service /etc/systemd/system/shiguang-backup.service
install -m644 /tmp/shiguang-bootstrap/shiguang-backup.timer /etc/systemd/system/shiguang-backup.timer
install -m644 /tmp/shiguang-bootstrap/Caddyfile /etc/caddy/Caddyfile
rm -rf /tmp/shiguang-bootstrap

/usr/local/bin/caddy validate --config /etc/caddy/Caddyfile

# 6. Create /etc/shiguang/env once if missing (never overwrite existing keys)
if [[ ! -f /etc/shiguang/env ]]; then
  enc_key="$(/usr/local/node24/bin/node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
  admin_pw="$(/usr/local/node24/bin/node -e 'console.log(require("node:crypto").randomBytes(15).toString("base64url"))')"
  op_pw="$(/usr/local/node24/bin/node -e 'console.log(require("node:crypto").randomBytes(18).toString("base64url"))')"
  umask 0077
  cat > /etc/shiguang/env <<ENV
KADA_APP_EDITION=shiguang
KADA_SESSION_COOKIE=shiguang_session
KADA_ADMIN_USERNAME=admin
KADA_ADMIN_PASSWORD=${admin_pw}
KADA_OPERATOR_USERNAME=shiguang-ops
KADA_OPERATOR_PASSWORD=${op_pw}
KADA_MODEL_ENCRYPTION_KEY=${enc_key}
KADA_UPSTREAM_CONCURRENCY=24
ENV
  chmod 0600 /etc/shiguang/env
  echo "Created fresh /etc/shiguang/env (passwords generated; read securely via root or store into jt)."
else
  echo "Kept existing /etc/shiguang/env untouched."
fi

systemctl daemon-reload
systemctl enable caddy shiguang
systemctl enable --now shiguang-backup.timer
systemctl restart caddy

# 7. Optional SSH password hardening (only if authorized_keys is present)
if [[ "$disable_ssh_pw" == "1" ]]; then
  if [[ ! -s /root/.ssh/authorized_keys ]]; then
    echo "Refusing to disable SSH password auth: /root/.ssh/authorized_keys is empty!" >&2
    exit 1
  fi
  mkdir -p /etc/ssh/sshd_config.d
  cat > /etc/ssh/sshd_config.d/99-shiguang-hardening.conf <<'SSHCONF'
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
PermitRootLogin prohibit-password
SSHCONF
  sshd -t
  systemctl reload ssh 2>/dev/null || systemctl reload sshd
  echo "SSH password authentication disabled (key-only root login active)."
fi

echo "Bootstrap complete: node=$(/usr/local/node24/bin/node -v), pnpm=$(/usr/local/node24/bin/pnpm -v), caddy=$(/usr/local/bin/caddy version)"
REMOTE
