#!/usr/bin/env bash
# Smart change-scope deployment router for the dual-edition monorepo.
#
# Compares each live server's currently deployed release SHA against HEAD:
#   - KADA main        (tc-lanli-2c4g, /opt/kada/current)
#   - Shiguang targets (ops/shiguang-hosts.conf, /opt/shiguang/current)
#
# Classification rule (conservative — unknown files default to "shared"):
#   - meta          : docs, markdown, release-notes, .agents -> does not trigger a build alone
#   - kada-only     : other KADA workspaces/canvas/conditioners/shell/presets -> deploys KADA only
#   - shiguang-only : standalone shell/icons/bootstrap/deploy-shiguang -> deploys Shiguang only
#   - shared        : shiguang workspace/lib/data/api, server/auth/billing/models, layout/admin/login,
#                     sw.js, next.config, package.json, etc. -> deploys BOTH
#
# Usage:
#   bash scripts/deploy-by-diff.sh            # inspect live versions & deploy affected targets
#   bash scripts/deploy-by-diff.sh --dry-run  # print decision without deploying
#   bash scripts/deploy-by-diff.sh --force    # deploy both KADA and all Shiguang targets
set -euo pipefail
cd "$(dirname "$0")/.."

DRY_RUN=0
FORCE=0
KADA_HOST="${KADA_HOST:-tc-lanli-2c4g}"
HOSTS_FILE="ops/shiguang-hosts.conf"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --force) FORCE=1; shift ;;
    -h|--help)
      sed -n '2,18p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

HEAD_SHORT="$(git rev-parse --short=12 HEAD)"

# Extract the 12-char commit SHA from /opt/<app>/current -> /opt/<app>/releases/<sha>/.next/standalone
read_live_sha() {
  local host="$1"
  local current_link="$2"
  local target
  target="$(ssh -o ConnectTimeout=10 -o BatchMode=yes "$host" "readlink -f '$current_link' 2>/dev/null || true" 2>/dev/null || true)"
  if [[ "$target" =~ /releases/([0-9a-f]{7,40})/\.next/standalone$ ]]; then
    echo "${BASH_REMATCH[1]}"
  fi
}

classify_file() {
  local f="$1"

  # Pure metadata / docs / release notes / local-only ops scripts (never sole trigger for app rebuild)
  case "$f" in
    *.md|docs/*|.agents/*|release-notes/*|.gitignore|.shipbox.json|\
    ops/shiguang-hosts.conf|\
    scripts/deploy-*.sh|\
    scripts/bootstrap-*.sh|\
    scripts/set-shiguang-domain.sh|\
    scripts/seed-*.mjs|\
    scripts/sync-*.mjs|\
    scripts/tujing-*)
      echo "meta"; return ;;
  esac

  # Shiguang standalone-only shell, icons, and systemd/caddy units
  case "$f" in
    src/components/shell/ShiguangStandaloneApp.tsx|\
    src/components/shell/ShiguangFeedbackButton.tsx|\
    public/shiguang/icons/*|\
    ops/shiguang*|\
    ops/Caddyfile.shiguang-standalone)
      echo "shiguang"; return ;;
  esac

  # Shared Shiguang workspace & assets (used by BOTH KADA's Shiguang tab and Shiguang standalone)
  case "$f" in
    src/components/workspaces/shiguang/*|\
    src/lib/shiguang-*|\
    src/data/shiguang-*|\
    src/types/shiguang-*|\
    src/app/api/shiguang/*|\
    public/shiguang/*)
      echo "shared"; return ;;
  esac

  # KADA-only workspaces, canvas, conditioners, shell, presets, layout-refs, and ops
  case "$f" in
    src/components/workspaces/*|\
    src/components/canvas/*|\
    src/components/conditioners/*|\
    src/components/shell/KadaStudioApp.tsx|\
    src/components/shell/KadaTopBar.tsx|\
    src/components/shell/KadaStatusBar.tsx|\
    src/components/shell/SettingsModal.tsx|\
    src/components/shell/UserGuideModal.tsx|\
    src/components/shell/AutoSaveFolderHint.tsx|\
    src/components/shell/JobsQueuePopover.tsx|\
    src/components/shell/ActualPromptDialog.tsx|\
    src/data/commercial-presets.ts|\
    src/data/layout-templates*|\
    src/app/api/layout-refs/*|\
    src/app/api/admin/layout-templates/*|\
    src/app/api/theme/*|\
    src/app/admin/LayoutTemplateManager.tsx|\
    src/app/admin/DevCostPanel.tsx|\
    public/preset-assets/*|\
    public/test-samples/*|\
    public/icons/*|\
    ops/kada*|\
    ops/Caddyfile|\
    ops/pull-backups.sh)
      echo "kada"; return ;;
  esac

  # Conservative default: anything else (lib/server/*, admin, login, layout, sw.js, next.config, package.json)
  echo "shared"
}

# Returns 0 (needs deploy) or 1 (skip), and sets REASON.
needs_deploy() {
  local want_side="$1" # "kada" or "shiguang"
  local live_sha="$2"

  if [[ "$FORCE" == "1" ]]; then
    REASON="forced (--force)"
    return 0
  fi
  if [[ -z "$live_sha" ]]; then
    REASON="unable to read live release SHA (conservative deploy)"
    return 0
  fi
  if ! git cat-file -e "${live_sha}^{commit}" 2>/dev/null; then
    REASON="live SHA ${live_sha} not in local git history (conservative deploy)"
    return 0
  fi
  local full_live full_head
  full_live="$(git rev-parse "${live_sha}^{commit}")"
  full_head="$(git rev-parse HEAD)"
  if [[ "$full_live" == "$full_head" ]]; then
    REASON="already at HEAD (${HEAD_SHORT})"
    return 1
  fi

  local matched=()
  while IFS= read -r file; do
    [[ -z "$file" ]] && continue
    local bucket
    bucket="$(classify_file "$file")"
    if [[ "$bucket" == "shared" || "$bucket" == "$want_side" ]]; then
      matched+=("${bucket}:${file}")
    fi
  done < <(git diff --name-only "$full_live" "$full_head")

  if (( ${#matched[@]} > 0 )); then
    REASON="${#matched[@]} affecting file(s) since ${live_sha} (e.g. ${matched[0]})"
    return 0
  fi
  REASON="no ${want_side}/shared changes between ${live_sha}..${HEAD_SHORT}"
  return 1
}

echo "[deploy-by-diff] HEAD=${HEAD_SHORT} dry_run=${DRY_RUN} force=${FORCE}"

# 1. Check KADA main
kada_sha="$(read_live_sha "$KADA_HOST" /opt/kada/current)"
deploy_kada=0
if needs_deploy "kada" "$kada_sha"; then
  deploy_kada=1
  echo "  -> KADA (${KADA_HOST}): DEPLOY — ${REASON}"
else
  echo "  -> KADA (${KADA_HOST}): SKIP — ${REASON}"
fi

# 2. Check all Shiguang standalone targets in ops/shiguang-hosts.conf
sg_targets=()
while read -r name ssh_host _rest; do
  [[ -z "${name:-}" || "$name" == \#* ]] && continue
  sg_sha="$(read_live_sha "$ssh_host" /opt/shiguang/current)"
  if needs_deploy "shiguang" "$sg_sha"; then
    sg_targets+=("$name")
    echo "  -> Shiguang ${name} (${ssh_host}): DEPLOY — ${REASON}"
  else
    echo "  -> Shiguang ${name} (${ssh_host}): SKIP — ${REASON}"
  fi
done < "$HOSTS_FILE"

if [[ "$DRY_RUN" == "1" ]]; then
  echo "[deploy-by-diff] Dry run complete."
  exit 0
fi

if [[ "$deploy_kada" == "1" ]]; then
  bash scripts/deploy-server.sh
fi

for name in "${sg_targets[@]}"; do
  bash scripts/deploy-shiguang.sh --target "$name"
done

if [[ "$deploy_kada" == "0" && ${#sg_targets[@]} -eq 0 ]]; then
  echo "[deploy-by-diff] Nothing to deploy; all targets are up to date for their scope."
fi
