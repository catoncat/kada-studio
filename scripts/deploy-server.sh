#!/usr/bin/env bash
# Unified deployment entry wrapper.
#
# By default, redirects to scripts/deploy-by-diff.sh so Agents/humans running
# deploy-server.sh never accidentally skip customer Shiguang standalone hosts.
# Pass --only-kada to deploy KADA main (:3080 on tc-lanli-2c4g) directly.
set -euo pipefail
cd "$(dirname "$0")/.."

ONLY_KADA=0
PASS_ARGS=()
for arg in "$@"; do
  if [[ "$arg" == "--only-kada" ]]; then
    ONLY_KADA=1
  else
    PASS_ARGS+=("$arg")
  fi
done

if [[ "$ONLY_KADA" != "1" ]]; then
  echo "[deploy-server] Routing through scripts/deploy-by-diff.sh so KADA and Shiguang standalone stay in sync (pass --only-kada to deploy KADA main only)."
  if (( ${#PASS_ARGS[@]} > 0 )); then
    exec bash scripts/deploy-by-diff.sh "${PASS_ARGS[@]}"
  else
    exec bash scripts/deploy-by-diff.sh
  fi
fi

if (( ${#PASS_ARGS[@]} > 0 )); then
  echo "Unknown option with --only-kada: ${PASS_ARGS[*]}" >&2
  exit 1
fi

HOST="${HOST:-tc-lanli-2c4g}"
RELEASE="${RELEASE:-$(git rev-parse --short=12 HEAD)}"
KEEP_RELEASES="${KEEP_RELEASES:-3}"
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

if [[ ! "$RELEASE" =~ ^[a-zA-Z0-9._-]+$ ]]; then
  echo 'Invalid release name' >&2
  exit 1
fi
if [[ ! "$KEEP_RELEASES" =~ ^[0-9]+$ ]] || (( KEEP_RELEASES < 1 )); then
  echo 'Invalid KEEP_RELEASES' >&2
  exit 1
fi
# Build on Linux so Next.js and image tooling use the target architecture.
tar --exclude='./node_modules' --exclude='./.next' --exclude='./.git' \
  --exclude='./.kada' --exclude='./.env*' -czf - . | \
  ssh "$HOST" "umask 022; mkdir -p /opt/kada/releases/$RELEASE; tar -xzf - -C /opt/kada/releases/$RELEASE"
ssh "$HOST" bash -s -- "$RELEASE" "$KEEP_RELEASES" <<'REMOTE'
set -euo pipefail
export PATH=/usr/local/node24/bin:$PATH
export NEXT_TELEMETRY_DISABLED=1
release_name="$1"
keep_releases="$2"

release="/opt/kada/releases/$release_name"
cd "$release"
install -d /usr/local/lib/kada
install -m644 ops/backup.mjs /usr/local/lib/kada/backup.mjs
install -m644 ops/kada-backup.service ops/kada-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now kada-backup.timer
systemctl start kada-backup.service
pnpm install --frozen-lockfile --prefer-offline --registry=https://registry.npmmirror.com
pnpm lint
pnpm build
cp -R public .next/standalone/
cp -R .next/static .next/standalone/.next/
cp -R release-notes .next/standalone/
chown -R kada:kada "$release"
previous="$(readlink -f /opt/kada/current || true)"
ln -sfn "$release/.next/standalone" /opt/kada/current.next
mv -Tf /opt/kada/current.next /opt/kada/current
systemctl restart kada
kada_healthy=0
for attempt in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3080/api/health >/dev/null; then
    kada_healthy=1
    break
  fi
  sleep 1
done
if [[ "$kada_healthy" != "1" ]]; then
  if [[ -n "$previous" && -d "$previous" ]]; then
    ln -sfn "$previous" /opt/kada/current
    systemctl restart kada
  fi
  echo 'Health check failed; restored previous KADA release when available' >&2
  exit 1
fi

active_root="$(dirname "$(dirname "$(readlink -f /opt/kada/current)")")"
mapfile -t dirs < <(ls -1dt /opt/kada/releases/* 2>/dev/null || true)
kept=0
for dir in "${dirs[@]}"; do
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
echo "Deployed KADA $release_name (kept up to $keep_releases releases)"
REMOTE
