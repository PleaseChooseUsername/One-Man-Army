#!/usr/bin/env bash
# One-Man Army Toolkit: creates your OpenClaw workspace from the template.
# Safe to run again: existing files are kept.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; BOLD='\033[1m'; NC='\033[0m'

say()  { printf '%b\n' "$1"; }
fail() { printf "${RED}%s${NC}\n" "$1" >&2; exit 1; }

# ask VARIABLE "Question" "default"
ask() {
    local answer
    printf "${CYAN}%s${3:+ [%s]}: ${NC}" "$2" ${3:+"$3"}
    IFS= read -r answer || [ -n "$answer" ] || fail "No more input. Run ./setup.sh in a terminal."
    printf -v "$1" '%s' "${answer:-${3:-}}"
}

say "${CYAN}${BOLD}\n  One-Man Army Toolkit: OpenClaw startup team setup${NC}\n"

# ---- Prerequisites ----
command -v node >/dev/null 2>&1 || fail "Node.js not found. Install Node.js 24.16 or newer first."
NODE_VERSION="$(node -p process.versions.node)"
node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' \
    || fail "Node.js 22 or newer is required (found $NODE_VERSION)."
say "${GREEN}Node.js $NODE_VERSION${NC}"
# Same range as OpenClaw 2026.12: 24.16+ or 26.1+
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit((a === 24 && b >= 16) || (a === 26 && b >= 1) || a > 26 ? 0 : 1)' \
    || say "${YELLOW}Current OpenClaw versions need Node.js 24.16+ or 26.1+. Update Node.js before you install OpenClaw.${NC}"

if command -v openclaw >/dev/null 2>&1; then
    say "${GREEN}OpenClaw $(openclaw --version 2>/dev/null || echo "(version unknown)")${NC}"
else
    say "${YELLOW}OpenClaw not found. You can install it later: npm install -g openclaw${NC}"
fi

# ---- Questions ----
say "\n${BOLD}About your company${NC}"
ask COMPANY "Company name" ""
[ -n "$COMPANY" ] || fail "Company name is required."
ask FOUNDER "Founder name" ""
[ -n "$FOUNDER" ] || fail "Founder name is required."
ask FOUNDER_TZ "Founder time zone" "$(node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"')"
node -e 'new Intl.DateTimeFormat("en", { timeZone: process.argv[1] })' "$FOUNDER_TZ" 2>/dev/null \
    || fail "\"$FOUNDER_TZ\" is not a time zone. Use a name such as America/New_York or Europe/London."
ask COMPANY_DOMAIN "Company domain" "example.com"

say "\n${BOLD}Agent names${NC}"
ask COS_NAME "Chief of Staff" "Sophie"
ask CTO_NAME "CTO" "Daniel"
ask CFO_NAME "CFO" "Alex"
ask CMO_NAME "CMO" "Vanessa"
ask COO_NAME "COO" "James"
ask GROWTH_NAME "Growth Lead" "Elena"
ask INCLUDE_HEALTH "Include a Health Advisor? (y/n)" "n"
HEALTH_NAME=""
case "$INCLUDE_HEALTH" in [Yy]*) ask HEALTH_NAME "Health Advisor" "Wendy" ;; esac

say "\n${BOLD}Where to put the workspace${NC}"
ask TARGET_DIR "Directory" "${OPENCLAW_STATE_DIR:-$HOME/.openclaw}/workspace"
# shellcheck disable=SC2088  # the tilde is text the user typed
case "$TARGET_DIR" in "~") TARGET_DIR="$HOME" ;; "~/"*) TARGET_DIR="$HOME/${TARGET_DIR#"~/"}" ;; esac
[ -d "$TARGET_DIR" ] && say "${YELLOW}It exists already. Files in it are kept as they are.${NC}"

# ---- Create it ----
say ""
export COMPANY FOUNDER FOUNDER_TZ COMPANY_DOMAIN COS_NAME CTO_NAME CFO_NAME CMO_NAME COO_NAME GROWTH_NAME INCLUDE_HEALTH HEALTH_NAME
node "$SCRIPT_DIR/scripts/render-workspace.mjs" "$TARGET_DIR"

say "\n${GREEN}${BOLD}Your workspace is ready.${NC}"
say "${BOLD}Next steps${NC}"
say "  1. Copy config/openclaw.json.template to ~/.openclaw/openclaw.json"
say "  2. Put your API keys in ~/.openclaw/.env (start from .env.example)"
say "  3. Start the gateway:        openclaw gateway install"
say "  4. Say hello to your Chief of Staff on Telegram or with: openclaw dashboard"
say "\n  Full guide: workspace/docs/SETUP_GUIDE.md"
