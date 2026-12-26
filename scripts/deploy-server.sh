#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${HOST:-tc-lanli-2c4g}"
RELEASE="${RELEASE:-$(git rev-parse --short=12 HEAD)}"
DEPLOY_SHIGUANG="${DEPLOY_SHIGUANG:-1}"
KEEP_RELEASES="${KEEP_RELEASES:-3}"
if [[ ! "$RELEASE" =~ ^[a-zA-Z0-9._-]+$ ]]; then
  echo 'Invalid release name' >&2
  exit 1
fi
if [[ ! "$KEEP_RELEASES" =~ ^[0-9]+$ ]] || (( KEEP_RELEASES < 1 )); then
  echo 'Invalid KEEP_RELEASES' >&2
  exit 1
fi
# Build once on Linux so Next.js and image tooling use the target architecture,
# then deploy KADA (:3080) and standalone Shiguang (:3081) in lockstep.
tar --exclude='./node_modules' --exclude='./.next' --exclude='./.git' \
  --exclude='./.kada' --exclude='./.env*' -czf - . | \
  ssh "$HOST" "umask 022; mkdir -p /opt/kada/releases/$RELEASE; tar -xzf - -C /opt/kada/releases/$RELEASE"
ssh "$HOST" bash -s -- "$RELEASE" "$DEPLOY_SHIGUANG" "$KEEP_RELEASES" <<'REMOTE'
set -euo pipefail
export PATH=/usr/local/node24/bin:$PATH
export NEXT_TELEMETRY_DISABLED=1
release_name="$1"
deploy_shiguang="$2"
keep_releases="$3"

prune_releases() {
  local base_dir="$1"
  local current_link="$2"
  local active_root
  active_root="$(dirname "$(dirname "$(readlink -f "$current_link")")")"
  mapfile -t dirs < <(ls -1dt "$base_dir"/* 2>/dev/null || true)
  local kept=0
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
}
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
echo "Deployed $release_name"
prune_releases /opt/kada/releases /opt/kada/current

if [[ "$deploy_shiguang" == "1" && -f /etc/shiguang/env ]]; then
  install -d /var/lib/shiguang /opt/shiguang/releases
  install -m644 ops/shiguang.service /etc/systemd/system/shiguang.service
  install -m644 ops/shiguang-backup.service ops/shiguang-backup.timer /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable shiguang
  systemctl enable --now shiguang-backup.timer
  systemctl start shiguang-backup.service || true

  sg_release="/opt/shiguang/releases/$release_name"
  rm -rf "$sg_release"
  mkdir -p "$sg_release/.next"
  cp -a "$release/.next/standalone" "$sg_release/.next/standalone"
  rm -rf "$sg_release/.next/standalone/public"
  mkdir -p "$sg_release/.next/standalone/public"
  cp -R "$release/public/shiguang" "$sg_release/.next/standalone/public/"
  cp "$release/public/icon.svg" "$release/public/sw.js" "$sg_release/.next/standalone/public/"
  if [[ ! -d "$sg_release/.next/standalone/.next/static" ]]; then
    cp -R "$release/.next/static" "$sg_release/.next/standalone/.next/"
  fi
  if [[ ! -d "$sg_release/.next/standalone/release-notes" ]]; then
    cp -R "$release/release-notes" "$sg_release/.next/standalone/"
  fi
  chown -R shiguang:shiguang "$sg_release"

  sg_previous="$(readlink -f /opt/shiguang/current || true)"
  ln -sfn "$sg_release/.next/standalone" /opt/shiguang/current.next
  mv -Tf /opt/shiguang/current.next /opt/shiguang/current
  systemctl restart shiguang
  sg_healthy=0
  for attempt in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:3081/api/health >/dev/null; then
      sg_healthy=1
      break
    fi
    sleep 1
  done
  if [[ "$sg_healthy" != "1" ]]; then
    if [[ -n "$sg_previous" && -d "$sg_previous" ]]; then
      ln -sfn "$sg_previous" /opt/shiguang/current
      systemctl restart shiguang
    fi
    echo 'Shiguang health check failed; restored previous release when available' >&2
    exit 1
  fi
  echo "Deployed Shiguang $release_name"
  prune_releases /opt/shiguang/releases /opt/shiguang/current
fi
REMOTE
