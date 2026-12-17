# Setup guide

From a fresh machine to a working AI startup team. The basics take about 30 minutes. Everything marked *optional* can wait.

Written for OpenClaw 2026.12. If a command has changed since, `openclaw <command> --help` shows the current form.

| You need | Why |
|----------|-----|
| Linux or macOS | Ubuntu 22.04+ and macOS are what this guide is written for |
| Node.js 24.16+ (or 26.1+) | Required by OpenClaw |
| An API key for a language model | The template uses Anthropic's Claude |
| A Telegram account | To talk to your team. You can also use the browser |

---

## 1. Install

```bash
# Node.js, here with nvm (https://github.com/nvm-sh/nvm). Any other way is fine too.
nvm install 24
nvm alias default 24

npm install -g openclaw
openclaw --version

git clone https://github.com/PleaseChooseUsername/One-Man-Army.git
cd One-Man-Army
./setup.sh
```

`setup.sh` asks for your company, your time zone and the agents' names, and creates `~/.openclaw/workspace`. Running it again never overwrites a file.

## 2. Telegram bot

1. In Telegram, write to **@BotFather**, send `/newbot` and follow the steps.
2. Copy the token it gives you for the next step.

No Telegram? Set `channels.telegram.enabled` to `false` in the configuration below and use `openclaw dashboard`.

## 3. Keys

```bash
cp .env.example ~/.openclaw/.env
chmod 600 ~/.openclaw/.env
openssl rand -hex 32            # a good value for OPENCLAW_GATEWAY_TOKEN
nano ~/.openclaw/.env
```

Fill in `ANTHROPIC_API_KEY`, `TELEGRAM_BOT_TOKEN` and `OPENCLAW_GATEWAY_TOKEN`. OpenClaw reads this file by itself. Don't put comments behind a value.

On a laptop, turn on disk encryption (FileVault, LUKS). On a Linux server you can also keep the keys [encrypted](#encrypted-keys-on-linux-optional).

## 4. Configure and start

```bash
cp config/openclaw.json.template ~/.openclaw/openclaw.json
chmod 600 ~/.openclaw/openclaw.json

openclaw config validate
openclaw gateway install        # starts it now and after every login
openclaw gateway status
openclaw models status
```

What the template sets:

| Setting | Value | Change it if |
|---------|-------|--------------|
| `agents.defaults.model` | Claude Opus 5.5, then Sonnet 5.5 | you want something cheaper or another provider |
| `tools.exec.mode` | `ask`: you approve commands the agent wants to run | never set `full` on a machine you care about |
| `channels.telegram.dmPolicy` | `pairing`: strangers can't talk to your bot | |
| `gateway.bind` | `loopback`: only this machine can connect | leave it, use Tailscale or SSH for remote access |
| `memory.search` | embeddings from Ollama on this machine | you skip step 6: then remove the `memory` block |

## 5. Say hello

Write anything to your bot. It answers with a pairing code. Approve yourself:

```bash
openclaw pairing approve telegram <CODE>
```

Write again, and the Bootstrap talk starts: your Chief of Staff asks who you are and how you like to work. Afterwards, fill in the company files in `~/.openclaw/workspace/team/shared/company/`: `mission.md`, `brand.md` and `agent-context-brief.md`.

---

## 6. Memory search with Ollama (optional)

OpenClaw can search your Markdown notes by meaning. The embeddings come from [Ollama](https://ollama.com/download) on your own machine, for free.

```bash
ollama pull nomic-embed-text    # about 300 MB

openclaw memory status --deep
openclaw memory index --force
```

To also let agents store and recall single facts, add the LanceDB plugin: see the [Integration guide](INTEGRATION_GUIDE.md#4-memory).

## 7. Scheduled jobs (optional)

```bash
scripts/setup-cron.sh Europe/London     # your time zone
```

This adds four jobs, all **switched off**. Each run costs tokens, the check-in up to 28 times a day.

| Job | When | Does |
|-----|------|------|
| Check-in | every 30 minutes, 8:00–21:30 | looks for urgent things and writes only if there are any |
| Nightly self-audit | 0:00 | system health and security, notes in `memory/` |
| Nightly optimization | 2:00 | proposals for improvements, notes in `memory/` |
| Morning briefing | 8:00 | summary of the night and plan for the day |

Turn them on in the dashboard, or:

```bash
openclaw cron list --all
openclaw cron enable <id>
```

## 8. Mission Control dashboard (optional)

```bash
dashboard/sanctum/install.sh
```

Open <http://localhost:7777> and enter the setup token from the log. Details: [Dashboard guide](https://github.com/PleaseChooseUsername/One-Man-Army/blob/main/dashboard/README.md).

---

## Server setup

### Encrypted keys on Linux (optional)

Keeps the keys encrypted on disk with [age](https://github.com/FiloSottile/age) and decrypts them only into memory. This helps against copied backups and disk images. It does **not** help against someone who can read your home folder, because the key file is there too.

```bash
sudo apt install age

age-keygen -o ~/.openclaw/.age-key.txt
chmod 400 ~/.openclaw/.age-key.txt

age -e -i ~/.openclaw/.age-key.txt -o ~/.openclaw/.env.age ~/.openclaw/.env
rm ~/.openclaw/.env

scripts/install-services.sh
```

The script installs a service that decrypts the keys at login and hands them to the OpenClaw gateway. Keep a copy of `.age-key.txt` somewhere safe, such as your password manager: without it the keys are lost.

Commands in a terminal need the keys as well. Load them first:

```bash
set -a; . "$XDG_RUNTIME_DIR/openclaw-secrets/.env"; set +a
```

To change a key, decrypt the file, edit it, encrypt it again and run `scripts/install-services.sh` once more:

```bash
age -d -i ~/.openclaw/.age-key.txt -o ~/.openclaw/.env ~/.openclaw/.env.age
```

### Keep running after logout

```bash
sudo loginctl enable-linger "$USER"
```

### Firewall

```bash
sudo ufw allow ssh              # first, or you lock yourself out
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw enable
```

### Remote access

[Tailscale](https://tailscale.com/download) makes the dashboard available on your own devices only, with HTTPS:

```bash
sudo tailscale up --operator="$USER"
tailscale serve --bg --https=443 http://127.0.0.1:7777
```

Then set `SANCTUM_TRUST_PROXY=loopback` in `dashboard/sanctum/.env` and restart the dashboard. Don't use `tailscale funnel`: that would put it on the public internet.

---

## Check everything

```bash
scripts/health-check.sh
openclaw doctor
openclaw security audit
```

Back up your workspace with `scripts/backup.sh`.

## Troubleshooting

| Problem | What to do |
|---------|------------|
| The bot doesn't answer | `openclaw gateway status`, then `openclaw channels status` |
| The bot only sends a code | Approve it: `openclaw pairing approve telegram <CODE>` |
| `missing env var` | The key isn't in `~/.openclaw/.env`, or not loaded (see encrypted keys) |
| Models fail | `openclaw models status`, check the API key and your credit |
| Memory search fails | Is Ollama running? `openclaw memory status --deep` |
| No scheduled messages | Is the job on? `openclaw cron list --all` shows the last error |
| Lost the dashboard login | See "Lost your login?" in the Dashboard guide |
| The agent asks before each command | That is `tools.exec.mode: ask`. Use `allowlist` to allow single commands for good |
