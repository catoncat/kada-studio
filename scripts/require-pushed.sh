#!/usr/bin/env bash
# Refuse to deploy commits that are not on origin/main.
#
# KADA and Shiguang share this repository and several sessions deploy from it.
# A release built from local-only commits forks the live version from origin/main,
# and every later deploy of either edition is then refused. --force does not skip this.
set -euo pipefail
cd "$(dirname "$0")/.."

# Offline, the last fetched origin/main still decides.
git fetch --quiet --no-tags origin +refs/heads/main:refs/remotes/origin/main 2>/dev/null \
  || echo "[require-pushed] Could not fetch origin; checking against the last fetched origin/main." >&2

if ! git merge-base --is-ancestor HEAD refs/remotes/origin/main 2>/dev/null; then
  echo "refusing to deploy: HEAD $(git rev-parse --short=12 HEAD) is not on origin/main. Run: git pull --no-rebase origin main && git push origin HEAD:main" >&2
  exit 1
fi
