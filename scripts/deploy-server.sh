#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${HOST:-tc-lanli-2c4g}"
RELEASE="${RELEASE:-$(git rev-parse --short=12 HEAD)}"
if [[ ! "$RELEASE" =~ ^[a-zA-Z0-9._-]+$ ]]; then
  echo 'Invalid release name' >&2
  exit 1
fi
# Build on Linux so Next.js and image tooling use the target architecture.
tar --exclude='./node_modules' --exclude='./.next' --exclude='./.git' \
  --exclude='./.kada' --exclude='./.env*' -czf - . | \
  ssh "$HOST" "umask 022; mkdir -p /opt/kada/releases/$RELEASE; tar -xzf - -C /opt/kada/releases/$RELEASE"
ssh "$HOST" bash -s -- "$RELEASE" <<'REMOTE'
set -euo pipefail
export PATH=/usr/local/node24/bin:$PATH
export NEXT_TELEMETRY_DISABLED=1
release="/opt/kada/releases/$1"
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
for attempt in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3080/api/health >/dev/null; then
    echo "Deployed $1"
    exit 0
  fi
  sleep 1
done
if [[ -n "$previous" && -d "$previous" ]]; then
  ln -sfn "$previous" /opt/kada/current
  systemctl restart kada
fi
echo 'Health check failed; restored previous release when available' >&2
exit 1
REMOTE
