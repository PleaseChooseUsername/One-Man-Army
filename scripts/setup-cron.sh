#!/usr/bin/env bash
# Adds the team's scheduled jobs to OpenClaw, switched off. The gateway must be running.
# Running it again adds only what is missing: your changes to existing jobs stay.
#
# Usage: scripts/setup-cron.sh [time zone]     e.g. scripts/setup-cron.sh Europe/London
set -euo pipefail

command -v openclaw >/dev/null 2>&1 || { echo "OpenClaw not found: npm install -g openclaw" >&2; exit 1; }
TZ_NAME="${1:-$(node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"')}"

EXISTING="$(openclaw cron list --all --json)" || { echo "Can't reach the gateway: openclaw gateway status" >&2; exit 1; }

# add KEY NAME SCHEDULE MODEL DELIVERY MESSAGE
add() {
    case "$EXISTING" in *"\"one-man-army:$1\""*) printf '  %-28s %s\n' "$2" "already there"; return ;; esac
    openclaw cron add --declaration-key "one-man-army:$1" --disabled --agent main --session isolated \
        --name "$2" --cron "$3" --tz "$TZ_NAME" --model "$4" "$5" --message "$6" --json >/dev/null
    printf '  %-28s %s\n' "$2" "$3"
}

echo "Adding jobs ($TZ_NAME):"
add check-in "Check-in" "*/30 8-21 * * *" anthropic/claude-haiku-5-5 --announce \
    "Follow 'Scheduled Check-Ins' in AGENTS.md: look for urgent messages, calendar events in the next 2 hours, stuck tasks and system problems. If nothing needs the founder, reply only NO_REPLY."
add nightly-self-audit "Nightly self-audit" "0 0 * * *" anthropic/claude-sonnet-5-5 --no-deliver \
    "Run the nightly self-audit: check system health, review logs for errors, verify firewall rules, run 'openclaw security audit'. Write the findings to memory/YYYY-MM-DD.md. Change nothing without approval."
add nightly-optimization "Nightly optimization" "0 2 * * *" anthropic/claude-sonnet-5-5 --no-deliver \
    "Review configuration and workspace: list outdated files, possible improvements and hardening steps in memory/YYYY-MM-DD.md as proposals. Delete nothing and change no settings without approval."
add morning-briefing "Morning briefing" "0 8 * * *" anthropic/claude-opus-5-5 --announce \
    "Write the morning briefing: overnight activity, system status, today's calendar, open tasks and the three priorities for today. Keep it short."

cat <<'DONE'

New jobs are switched off. Turn on the ones you want in the dashboard, or with:
  openclaw cron list --all
  openclaw cron enable <id>
The check-in and the briefing go to the chat you last used with the agent, so write to it once first.
DONE
