#!/usr/bin/env bash
# Checks the installation. Ends with exit code 1 if something required is broken.
set -uo pipefail

STATE_DIR="${OPENCLAW_STATE_DIR:-$HOME/.openclaw}"
WORKSPACE="${OPENCLAW_WORKSPACE:-$STATE_DIR/workspace}"
DASHBOARD="${SANCTUM_URL:-http://127.0.0.1:${SANCTUM_PORT:-7777}}"
FAILED=0

ok()   { printf '\033[0;32mok\033[0m    %s\n' "$1"; }
warn() { printf '\033[1;33mcheck\033[0m %s\n' "$1"; }
bad()  { printf '\033[0;31mfail\033[0m  %s\n' "$1"; FAILED=1; }

if command -v node >/dev/null 2>&1; then ok "Node.js $(node -v)"; else bad "Node.js not found"; fi

if command -v openclaw >/dev/null 2>&1; then
    ok "OpenClaw $(openclaw --version 2>/dev/null)"
    if [ -f "$STATE_DIR/openclaw.json" ]; then
        if openclaw config validate >/dev/null 2>&1; then ok "Configuration is valid"; else bad "Configuration is not valid: openclaw config validate"; fi
    else
        bad "No configuration at $STATE_DIR/openclaw.json"
    fi
    if openclaw health >/dev/null 2>&1; then ok "Gateway answers"; else bad "Gateway does not answer: openclaw gateway status"; fi
else
    bad "OpenClaw not found"
fi

if [ -d "$WORKSPACE" ]; then
    ok "Workspace: $WORKSPACE"
    for file in SOUL.md AGENTS.md USER.md IDENTITY.md SECURITY.md; do
        [ -f "$WORKSPACE/$file" ] || warn "$file is missing"
    done
    if grep -rqE '\{\{[A-Z_]+\}\}' "$WORKSPACE" --include='*.md' 2>/dev/null; then warn "Some files still have {{PLACEHOLDERS}}: run setup.sh"; fi
else
    bad "No workspace at $WORKSPACE: run setup.sh"
fi

for file in "$STATE_DIR/.env" "$STATE_DIR/openclaw.json" "$STATE_DIR/.age-key.txt"; do
    [ -f "$file" ] || continue
    if [ -n "$(find "$file" -perm -040 -o -perm -004 2>/dev/null)" ]; then warn "Other users can read $file: chmod 600 \"$file\""; fi
done

if command -v curl >/dev/null 2>&1 && curl -fsS -m 5 "$DASHBOARD/health" >/dev/null 2>&1; then ok "Dashboard: $DASHBOARD"; else warn "Dashboard is not running at $DASHBOARD (optional)"; fi

df -h "$HOME" | awk 'NR == 2 { print "      Disk: " $4 " free of " $2 }'
exit "$FAILED"
