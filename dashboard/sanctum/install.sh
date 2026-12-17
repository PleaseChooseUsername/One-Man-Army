#!/usr/bin/env bash
# Installs the Mission Control dashboard as a service that starts with your login:
# systemd on Linux, launchd on macOS. Runs from this folder. Safe to run again.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$DIR/.env"
STATE_DIR="${OPENCLAW_DIR:-${OPENCLAW_STATE_DIR:-$HOME/.openclaw}}"

fail() { echo "Error: $1" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail "Node.js not found."
node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || fail "Node.js 22 or newer is required."
NODE="$(node -p process.execPath)"

echo "Installing packages…"
(cd "$DIR" && npm ci --omit=dev --no-fund --no-audit)

# ---- Settings ----
if [ -f "$ENV_FILE" ]; then
    echo "Keeping $ENV_FILE"
else
    # From the environment, or from the plain ~/.openclaw/.env
    TOKEN="${OPENCLAW_GATEWAY_TOKEN:-}"
    if [ -z "$TOKEN" ] && [ -f "$STATE_DIR/.env" ]; then
        TOKEN="$(sed -n 's/^OPENCLAW_GATEWAY_TOKEN=//p' "$STATE_DIR/.env" | tail -n 1 | tr -d "\"'\r")"
    fi
    # Absolute path, because services start with a short PATH
    BIN="$(command -v openclaw || true)"
    [ -z "$BIN" ] || BIN="$(node -p 'require("fs").realpathSync(process.argv[1])' "$BIN")"
    (
        umask 077
        {
            echo "SANCTUM_PORT=7777"
            echo "SANCTUM_HOST=127.0.0.1"
            echo "OPENCLAW_GATEWAY_TOKEN=$TOKEN"
            echo "OPENCLAW_DIR=$STATE_DIR"
            [ -z "$BIN" ] || echo "OPENCLAW_BIN=$BIN"
            echo "DISPLAY_TIMEZONE=$(node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"')"
            echo "# More settings: .env.example"
        } > "$ENV_FILE"
    )
    echo "Created $ENV_FILE"
    [ -n "$TOKEN" ] || echo "NOTE: add OPENCLAW_GATEWAY_TOKEN to $ENV_FILE, or use the encrypted secrets service."
    [ -n "$BIN" ] || echo "NOTE: OpenClaw not found. Set OPENCLAW_BIN in $ENV_FILE after you install it."
fi
chmod 600 "$ENV_FILE"

# ---- Service ----
case "$(uname -s)" in
Linux)
    command -v systemctl >/dev/null 2>&1 || fail "systemd not found. Start it yourself with: node $DIR/server.js"
    UNIT_DIR="$HOME/.config/systemd/user"
    mkdir -p "$UNIT_DIR"
    esc() { printf '%s' "$1" | sed 's/%/%%/g'; }
    cat > "$UNIT_DIR/sanctum.service" << UNIT
[Unit]
Description=Mission Control dashboard for OpenClaw
After=network.target openclaw-secrets.service openclaw-gateway.service

[Service]
Type=simple
WorkingDirectory=$(esc "$DIR")
ExecStart="$(esc "$NODE")" server.js
# Only there with the encrypted secrets service
EnvironmentFile=-%t/openclaw-secrets/.env
Environment=NODE_ENV=production
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=default.target
UNIT
    systemctl --user daemon-reload
    systemctl --user enable sanctum.service
    systemctl --user restart sanctum.service
    echo "Log, with the setup token:  journalctl --user -u sanctum -n 30"
    echo "To keep it running after you log out:  sudo loginctl enable-linger $(id -un)"
    ;;
Darwin)
    PLIST="$HOME/Library/LaunchAgents/com.openclaw.sanctum.plist"
    LOG="$HOME/Library/Logs/sanctum.log"
    mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
    esc() { printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g'; }
    cat > "$PLIST" << PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>com.openclaw.sanctum</string>
    <key>ProgramArguments</key>
    <array><string>$(esc "$NODE")</string><string>$(esc "$DIR")/server.js</string></array>
    <key>WorkingDirectory</key><string>$(esc "$DIR")</string>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><true/>
    <key>Umask</key><integer>63</integer>
    <key>StandardOutPath</key><string>$(esc "$LOG")</string>
    <key>StandardErrorPath</key><string>$(esc "$LOG")</string>
</dict>
</plist>
PLIST
    launchctl bootout "gui/$(id -u)/com.openclaw.sanctum" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST"
    echo "Log, with the setup token:  $LOG"
    ;;
*)
    echo "No service set up on this system. Start the dashboard with: node \"$DIR/server.js\""
    ;;
esac

echo "Dashboard: http://localhost:7777 (or your SANCTUM_PORT)"
