#!/usr/bin/env bash
# Smart change-scope deployment router for the dual-edition monorepo.
#
# Compares each live server's currently deployed release SHA against HEAD:
#   - KADA main        (tc-lanli-2c4g, /opt/kada/current)
#   - Shiguang targets (ops/shiguang-hosts.conf, /opt/shiguang/current)
#
# Safety guards:
#   - Cross-process deploy lock (/tmp/kada-deploy.lock) prevents overlapping deploys
#   - Clean working tree check prevents shipping uncommitted files (override: --allow-dirty)
#   - Pushed check refuses commits that are not on origin/main (no override)
#   - Ancestor check prevents accidentally downgrading a host ahead of HEAD (override: --force)
#   - Post-deploy public HTTPS /api/health & live SHA readback for every deployed target
#
# Classification rule (conservative — unknown files default to "shared"):
#   - meta          : docs, markdown, .agents, local-only ops scripts -> never triggers a build alone
#   - kada-only     : other KADA workspaces/canvas/conditioners/shell/presets/KADA-only release notes -> deploys KADA only
#   - shiguang-only : standalone shell/icons/systemd/caddy -> deploys Shiguang only
#   - shared        : shiguang workspace/lib/data/api, layout-templates, Shiguang release notes,
#                     server/auth/billing/models, layout/admin/login, sw.js, next.config, package.json -> deploys BOTH
#
# Usage:
#   bash scripts/deploy-by-diff.sh                      # inspect live versions & deploy affected targets
#   bash scripts/deploy-by-diff.sh --dry-run            # print decision without deploying
#   bash scripts/deploy-by-diff.sh --force              # deploy both KADA and all Shiguang targets
#   bash scripts/deploy-by-diff.sh --require kada       # ensure KADA advances if behind HEAD (used by Shipbox)
#   bash scripts/deploy-by-diff.sh --require shiguang   # ensure Shiguang advances if behind HEAD (used by Shipbox)
set -euo pipefail
cd "$(dirname "$0")/.."

DRY_RUN=0
FORCE=0
ALLOW_DIRTY=0
REQUIRE_KADA=0
REQUIRE_SHIGUANG=0
KADA_HOST="${KADA_HOST:-tc-lanli-2c4g}"
KADA_PUBLIC_URL="${KADA_PUBLIC_URL:-https://106.52.243.126}"
HOSTS_FILE="ops/shiguang-hosts.conf"
LOCK_DIR="${KADA_DEPLOY_LOCK_DIR:-/tmp/kada-deploy.lock}"
LOCK_ACQUIRED=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --force) FORCE=1; shift ;;
    --allow-dirty) ALLOW_DIRTY=1; shift ;;
    --require)
      if [[ $# -lt 2 ]]; then
        echo "--require expects 'kada' or 'shiguang'" >&2
        exit 1
      fi
      case "$2" in
        kada) REQUIRE_KADA=1 ;;
        shiguang) REQUIRE_SHIGUANG=1 ;;
        *) echo "Unknown --require target: $2 (expected 'kada' or 'shiguang')" >&2; exit 1 ;;
      esac
      shift 2
      ;;
    -h|--help)
      sed -n '2,27p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

release_deploy_lock() {
  if [[ "$LOCK_ACQUIRED" == "1" ]]; then
    rm -rf "$LOCK_DIR"
    LOCK_ACQUIRED=0
  fi
}

acquire_deploy_lock() {
  if [[ "${DEPLOY_BY_DIFF_LOCKED:-0}" == "1" ]]; then
    return 0
  fi
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' "$$" > "$LOCK_DIR/pid"
    LOCK_ACQUIRED=1
    trap 'release_deploy_lock' EXIT INT TERM
    return 0
  fi
  local holder_pid=""
  if [[ -f "$LOCK_DIR/pid" ]]; then
    holder_pid="$(tr -cd '0-9' < "$LOCK_DIR/pid" || true)"
  fi
  if [[ -n "$holder_pid" ]] && ! kill -0 "$holder_pid" 2>/dev/null; then
    rm -rf "$LOCK_DIR"
    if mkdir "$LOCK_DIR" 2>/dev/null; then
      printf '%s\n' "$$" > "$LOCK_DIR/pid"
      LOCK_ACQUIRED=1
      trap 'release_deploy_lock' EXIT INT TERM
      return 0
    fi
  fi
  echo "deploy lock already held by pid ${holder_pid:-unknown} (lock=${LOCK_DIR})" >&2
  exit 1
}

if [[ "$DRY_RUN" != "1" ]]; then
  acquire_deploy_lock
  if [[ "$ALLOW_DIRTY" != "1" ]]; then
    dirty_status="$(git status --porcelain)"
    if [[ -n "$dirty_status" ]]; then
      echo "working tree is dirty: uncommitted changes detected; commit or stash before deploying (or pass --allow-dirty)" >&2
      echo "$dirty_status" >&2
      exit 1
    fi
  fi
  bash scripts/require-pushed.sh
fi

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

verify_public_health() {
  local label="$1"
  local url="$2"
  if [[ -z "$url" ]]; then
    return 0
  fi
  local health_url="${url%/}/api/health"
  if ! curl -fsS --max-time 15 "$health_url" >/dev/null; then
    echo "[deploy-by-diff] Public health check failed for ${label}: ${health_url}" >&2
    exit 1
  fi
  echo "  [verify] ${label} (${health_url}): OK"
}

classify_file() {
  local f="$1"

  # Release notes are served at runtime by /api/version:
  # notes matching Shiguang (nav=shiguang or title contains 时光对望) affect both editions; others affect KADA only.
  case "$f" in
    release-notes/*.json)
      local note_body=""
      note_body="$(git show "HEAD:$f" 2>/dev/null || true)"
      if [[ -z "$note_body" ]]; then
        echo "shared"; return
      fi
      if printf '%s' "$note_body" | grep -qE '"nav"[[:space:]]*:[[:space:]]*"shiguang"|时光对望'; then
        echo "shared"; return
      fi
      echo "kada"; return ;;
  esac

  # Pure metadata / docs / local-only ops scripts (never sole trigger for app rebuild)
  case "$f" in
    *.md|docs/*|.agents/*|.github/*|.gitignore|.shipbox.json|\
    ops/shiguang-hosts.conf|\
    scripts/deploy-*.sh|\
    scripts/require-pushed.sh|\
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
  # Note: src/data/layout-templates* is intentionally NOT here because src/lib/server/shiguang-walls.ts imports ./layout-templates.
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
  if ! git merge-base --is-ancestor "$full_live" "$full_head" 2>/dev/null; then
    if git merge-base --is-ancestor "$full_head" "$full_live" 2>/dev/null; then
      echo "refusing to overwrite newer remote commits: ${want_side} is already at ${live_sha}, ahead of HEAD ${HEAD_SHORT} (git pull first or pass --force)" >&2
    else
      echo "refusing to overwrite newer remote commits: ${want_side} live ${live_sha} has diverged from HEAD ${HEAD_SHORT} (reconcile git history or pass --force)" >&2
    fi
    exit 1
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
  if [[ "$want_side" == "kada" && "$REQUIRE_KADA" == "1" ]]; then
    REASON="required target (--require kada) behind HEAD (${live_sha}..${HEAD_SHORT})"
    return 0
  fi
  if [[ "$want_side" == "shiguang" && "$REQUIRE_SHIGUANG" == "1" ]]; then
    REASON="required target (--require shiguang) behind HEAD (${live_sha}..${HEAD_SHORT})"
    return 0
  fi
  REASON="no ${want_side}/shared changes between ${live_sha}..${HEAD_SHORT}"
  return 1
}

echo "[deploy-by-diff] HEAD=${HEAD_SHORT} dry_run=${DRY_RUN} force=${FORCE} require_kada=${REQUIRE_KADA} require_shiguang=${REQUIRE_SHIGUANG}"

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
sg_target_hosts=()
sg_target_urls=()
while read -r name ssh_host public_url _rest; do
  [[ -z "${name:-}" || "$name" == \#* ]] && continue
  sg_sha="$(read_live_sha "$ssh_host" /opt/shiguang/current)"
  if needs_deploy "shiguang" "$sg_sha"; then
    sg_targets+=("$name")
    sg_target_hosts+=("$ssh_host")
    sg_target_urls+=("${public_url:-}")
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
  DEPLOY_BY_DIFF_LOCKED=1 bash scripts/deploy-server.sh --only-kada
  verify_public_health "KADA (${KADA_HOST})" "$KADA_PUBLIC_URL"
fi

if (( ${#sg_targets[@]} > 0 )); then
  for i in "${!sg_targets[@]}"; do
    name="${sg_targets[$i]}"
    ssh_host="${sg_target_hosts[$i]}"
    public_url="${sg_target_urls[$i]}"
    DEPLOY_BY_DIFF_LOCKED=1 bash scripts/deploy-shiguang.sh --target "$name"
    verify_public_health "Shiguang ${name} (${ssh_host})" "$public_url"
  done
fi

if [[ "$deploy_kada" == "0" && ${#sg_targets[@]} -eq 0 ]]; then
  echo "[deploy-by-diff] Nothing to deploy; all targets are up to date for their scope."
else
  final_kada_sha="$(read_live_sha "$KADA_HOST" /opt/kada/current)"
  echo "[deploy-by-diff] Live summary:"
  echo "  - KADA (${KADA_HOST}, ${KADA_PUBLIC_URL}): ${final_kada_sha:-unknown}"
  while read -r name ssh_host public_url _rest; do
    [[ -z "${name:-}" || "$name" == \#* ]] && continue
    final_sg_sha="$(read_live_sha "$ssh_host" /opt/shiguang/current)"
    echo "  - Shiguang ${name} (${ssh_host}, ${public_url:-n/a}): ${final_sg_sha:-unknown}"
  done < "$HOSTS_FILE"
fi
