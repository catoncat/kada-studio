#!/usr/bin/env bash
set -euo pipefail
umask 077
backup_dir="${KADA_BACKUP_DIR:-$HOME/Library/Application Support/kada/backups}"
mkdir -p "$backup_dir"
archive="$backup_dir/$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
trap 'rm -f "$archive.partial"' EXIT
/usr/bin/ssh -o BatchMode=yes -o ConnectTimeout=15 tc-lanli-2c4g \
  'systemctl start kada-backup.service && tar -C /var/backups/kada -czf - .' > "$archive.partial"
/usr/bin/tar -tzf "$archive.partial" >/dev/null
mv "$archive.partial" "$archive"
find "$backup_dir" -type f -name '*.tar.gz' -mtime +30 -delete
printf 'KADA offsite backup saved: %s\n' "$archive"
