#!/usr/bin/env bash
# Linux: start OpenClaw with secrets that are stored encrypted (age) and only
# decrypted into memory. See "Secrets" in workspace/docs/SETUP_GUIDE.md.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT_DIR="$HOME/.config/systemd/user"

fail() { echo "Error: $1" >&2; exit 1; }

[ "$(uname -s)" = "Linux" ] || fail "This needs Linux with systemd. On macOS keep the keys in ~/.openclaw/.env (chmod 600) and turn on FileVault."
command -v systemctl >/dev/null 2>&1 || fail "systemd not found."
command -v age >/dev/null 2>&1 || fail "age not found. Install it, for example with: sudo apt install age"
[ -f "$HOME/.openclaw/.env.age" ] || fail "$HOME/.openclaw/.env.age not found. Encrypt your keys first."
[ -f "$HOME/.openclaw/.age-key.txt" ] || fail "$HOME/.openclaw/.age-key.txt not found."

mkdir -p "$UNIT_DIR/openclaw-gateway.service.d"
cp "$REPO_DIR/config/openclaw-secrets.service" "$UNIT_DIR/"
cp "$REPO_DIR/config/openclaw-gateway-secrets.conf" "$UNIT_DIR/openclaw-gateway.service.d/secrets.conf"

systemctl --user daemon-reload
systemctl --user enable openclaw-secrets.service
systemctl --user restart openclaw-secrets.service

COUNT="$(grep -cE '^[A-Za-z_][A-Za-z0-9_]*=.' "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/openclaw-secrets/.env" || true)"
echo "Decrypted $COUNT values into memory."

if systemctl --user cat openclaw-gateway.service >/dev/null 2>&1; then
    systemctl --user restart openclaw-gateway.service
    echo "Restarted the OpenClaw gateway with them."
else
    echo "Next: openclaw gateway install"
fi
echo "Dashboard (optional): dashboard/sanctum/install.sh"
