#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "$0")/.."
node scripts/tujing-snapshot.mjs --prune-unchanged
code=$?
if [ "$code" -eq 10 ]; then
  osascript -e 'display notification "上游图镜提示词有变化，请查看 Rex 标签页" with title "kada 上游巡检"' || true
fi
exit "$code"
