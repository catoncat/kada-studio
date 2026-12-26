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
  ssh "$HOST" "umask 022; mkdir -p /opt/shiguang/releases/$RELEASE; tar -xzf - -C /opt/shiguang/releases/$RELEASE"
ssh "$HOST" bash -s -- "$RELEASE" <<'REMOTE'
set -euo pipefail
export PATH=/usr/local/node24/bin:$PATH
export NEXT_TELEMETRY_DISABLED=1
release="/opt/shiguang/releases/$1"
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
cp public/manifest.json .next/standalone/public/
cp -R .next/static .next/standalone/.next/
cp -R release-notes .next/standalone/
chown -R shiguang:shiguang "$release"
previous="$(readlink -f /opt/shiguang/current || true)"
ln -sfn "$release/.next/standalone" /opt/shiguang/current.next
mv -Tf /opt/shiguang/current.next /opt/shiguang/current
systemctl restart shiguang
for attempt in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3081/api/health >/dev/null; then
    echo "Deployed Shiguang $1"
    exit 0
  fi
  sleep 1
done
if [[ -n "$previous" && -d "$previous" ]]; then
  ln -sfn "$previous" /opt/shiguang/current
  systemctl restart shiguang
fi
echo 'Shiguang health check failed; restored previous release when available' >&2
exit 1
REMOTE
