#!/usr/bin/env bash
# Deploy standalone Shiguang to one or all targets defined in ops/shiguang-hosts.conf.
#
# Usage:
#   bash scripts/deploy-shiguang.sh --list
#   bash scripts/deploy-shiguang.sh                        # defaults to customer-main
#   bash scripts/deploy-shiguang.sh --target customer-main
#   bash scripts/deploy-shiguang.sh --all
#   bash scripts/deploy-shiguang.sh --host shiguang-cust1
set -euo pipefail
cd "$(dirname "$0")/.."

HOSTS_FILE="ops/shiguang-hosts.conf"
RELEASE="${RELEASE:-$(git rev-parse --short=12 HEAD)}"
KEEP_RELEASES="${KEEP_RELEASES:-3}"
TARGET_NAME=""
EXPLICIT_HOST="${HOST:-}"
DEPLOY_ALL=0
LIST_ONLY=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) TARGET_NAME="$2"; shift 2 ;;
    --host) EXPLICIT_HOST="$2"; shift 2 ;;
    --all) DEPLOY_ALL=1; shift ;;
    --list) LIST_ONLY=1; shift ;;
    -h|--help)
      sed -n '2,10p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

if [[ ! "$RELEASE" =~ ^[a-zA-Z0-9._-]+$ ]]; then
  echo 'Invalid release name' >&2
  exit 1
fi
if [[ ! "$KEEP_RELEASES" =~ ^[0-9]+$ ]] || (( KEEP_RELEASES < 1 )); then
  echo 'Invalid KEEP_RELEASES' >&2
  exit 1
fi

list_targets() {
  awk '!/^[[:space:]]*(#|$)/ { printf "%-16s %-18s %-32s %-11s %s\n", $1, $2, $3, $4, substr($0, index($0,$5)) }' "$HOSTS_FILE"
}

if [[ "$LIST_ONLY" == "1" ]]; then
  list_targets
  exit 0
fi

LOCK_DIR="${KADA_DEPLOY_LOCK_DIR:-/tmp/kada-deploy.lock}"
LOCK_ACQUIRED=0
release_deploy_lock() {
  if [[ "$LOCK_ACQUIRED" == "1" ]]; then
    rm -rf "$LOCK_DIR"
    LOCK_ACQUIRED=0
  fi
}

if [[ "${DEPLOY_BY_DIFF_LOCKED:-0}" != "1" ]]; then
  bash scripts/require-pushed.sh
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' "$$" > "$LOCK_DIR/pid"
    LOCK_ACQUIRED=1
    trap 'release_deploy_lock' EXIT INT TERM
  else
    holder_pid=""
    [[ -f "$LOCK_DIR/pid" ]] && holder_pid="$(tr -cd '0-9' < "$LOCK_DIR/pid" || true)"
    if [[ -n "$holder_pid" ]] && ! kill -0 "$holder_pid" 2>/dev/null; then
      rm -rf "$LOCK_DIR"
      if mkdir "$LOCK_DIR" 2>/dev/null; then
        printf '%s\n' "$$" > "$LOCK_DIR/pid"
        LOCK_ACQUIRED=1
        trap 'release_deploy_lock' EXIT INT TERM
      fi
    fi
    if [[ "$LOCK_ACQUIRED" != "1" ]]; then
      echo "deploy lock already held by pid ${holder_pid:-unknown} (lock=${LOCK_DIR})" >&2
      exit 1
    fi
  fi
fi

resolve_target_host() {
  local want="$1"
  awk -v t="$want" '!/^[[:space:]]*(#|$)/ && $1 == t { print $2; found=1; exit } END { if (!found) exit 1 }' "$HOSTS_FILE"
}

deploy_one() {
  local label="$1"
  local host="$2"
  echo "==> Deploying Shiguang $RELEASE to $label ($host)..."
  # Build on Linux so Next.js and image tooling use the target architecture.
  tar --exclude='./node_modules' --exclude='./.next' --exclude='./.git' \
    --exclude='./.kada' --exclude='./.env*' -czf - . | \
    ssh "$host" "umask 022; mkdir -p /opt/shiguang/releases/$RELEASE; tar -xzf - -C /opt/shiguang/releases/$RELEASE"

  ssh "$host" bash -s -- "$RELEASE" "$KEEP_RELEASES" <<'REMOTE'
set -euo pipefail
export PATH=/usr/local/node24/bin:$PATH
export NEXT_TELEMETRY_DISABLED=1
release_name="$1"
keep_releases="$2"
release="/opt/shiguang/releases/$release_name"

if [[ ! -x /usr/local/node24/bin/pnpm ]]; then
  echo "Target host is not bootstrapped (missing /usr/local/node24/bin/pnpm). Run scripts/bootstrap-shiguang-host.sh first." >&2
  exit 1
fi
if [[ ! -f /etc/shiguang/env ]]; then
  echo "Missing /etc/shiguang/env on target host. Run scripts/bootstrap-shiguang-host.sh first." >&2
  exit 1
fi

cd "$release"
install -d /usr/local/lib/kada /var/lib/shiguang
install -m644 ops/backup.mjs /usr/local/lib/kada/backup.mjs
install -m644 ops/shiguang.service /etc/systemd/system/shiguang.service
install -m644 ops/shiguang-backup.service ops/shiguang-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable shiguang
systemctl enable --now shiguang-backup.timer
systemctl start shiguang-backup.service || true

pnpm install --frozen-lockfile --prefer-offline --registry=https://registry.npmmirror.com
pnpm lint
pnpm build

mkdir -p .next/standalone/public
cp -R public/shiguang .next/standalone/public/
cp public/icon.svg .next/standalone/public/
cp public/sw.js .next/standalone/public/
cp -R .next/static .next/standalone/.next/
cp -R release-notes .next/standalone/
chown -R shiguang:shiguang "$release"

previous="$(readlink -f /opt/shiguang/current || true)"
ln -sfn "$release/.next/standalone" /opt/shiguang/current.next
mv -Tf /opt/shiguang/current.next /opt/shiguang/current
systemctl restart shiguang

healthy=0
for attempt in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3081/api/health >/dev/null; then
    healthy=1
    break
  fi
  sleep 1
done

if [[ "$healthy" != "1" ]]; then
  if [[ -n "$previous" && -d "$previous" ]]; then
    ln -sfn "$previous" /opt/shiguang/current
    systemctl restart shiguang
  fi
  echo 'Shiguang health check failed; restored previous release when available' >&2
  exit 1
fi

# Prune old releases while keeping the active release and newest $keep_releases directories.
active_root="$(dirname "$(dirname "$(readlink -f /opt/shiguang/current)")")"
mapfile -t release_dirs < <(ls -1dt /opt/shiguang/releases/* 2>/dev/null || true)
kept=0
for dir in "${release_dirs[@]}"; do
  if [[ "$dir" == "$active_root" ]]; then
    kept=$((kept + 1))
    continue
  fi
  if (( kept < keep_releases )); then
    kept=$((kept + 1))
  else
    rm -rf "$dir"
  fi
done

echo "Deployed Shiguang $release_name (kept up to $keep_releases releases)"
REMOTE
}

if [[ "$DEPLOY_ALL" == "1" ]]; then
  while read -r name ssh_host _rest; do
    [[ -z "${name:-}" || "$name" == \#* ]] && continue
    deploy_one "$name" "$ssh_host"
  done < "$HOSTS_FILE"
elif [[ -n "$TARGET_NAME" ]]; then
  resolved_host="$(resolve_target_host "$TARGET_NAME")" || {
    echo "Unknown target '$TARGET_NAME'. Available targets:" >&2
    list_targets >&2
    exit 1
  }
  deploy_one "$TARGET_NAME" "$resolved_host"
elif [[ -n "$EXPLICIT_HOST" ]]; then
  deploy_one "$EXPLICIT_HOST" "$EXPLICIT_HOST"
else
  default_host="$(resolve_target_host customer-main)"
  deploy_one "customer-main" "$default_host"
fi
