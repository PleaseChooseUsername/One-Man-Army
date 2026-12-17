#!/usr/bin/env bash
# Backs up the OpenClaw workspace. Usage: scripts/backup.sh [backup directory]
# The archive holds your private notes and vault: keep it somewhere safe.
set -euo pipefail
umask 077

WORKSPACE="${OPENCLAW_WORKSPACE:-${OPENCLAW_STATE_DIR:-$HOME/.openclaw}/workspace}"
BACKUP_DIR="${1:-$HOME/openclaw-backups}"
BACKUP_FILE="$BACKUP_DIR/openclaw-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
PARENT="$(dirname "$WORKSPACE")"

[ -d "$WORKSPACE" ] || { echo "Workspace not found: $WORKSPACE" >&2; exit 1; }
mkdir -p "$BACKUP_DIR"

tar -czf "$BACKUP_FILE" --exclude='node_modules' --exclude='*.sqlite' --exclude='*.lance' \
    -C "$PARENT" "$(basename "$WORKSPACE")"

echo "Saved $BACKUP_FILE ($(du -h "$BACKUP_FILE" | awk '{print $1}'))"
echo "Restore with: tar -xzf \"$BACKUP_FILE\" -C \"$PARENT\""
