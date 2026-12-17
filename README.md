# One-Man Army Toolkit

[![CI](https://github.com/PleaseChooseUsername/One-Man-Army/actions/workflows/ci.yml/badge.svg)](https://github.com/PleaseChooseUsername/One-Man-Army/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**An AI startup team for solo founders, built on [OpenClaw](https://github.com/openclaw/openclaw).**

A workspace template that turns one OpenClaw agent into a Chief of Staff who plans your work and hands it to a CTO, CFO, CMO, COO, Growth Lead and, if you like, a Health Advisor. It comes with a web dashboard to see what they do, what they cost, and to stop them.

## What you get

- **Seven agent roles** with their own expertise, limits and output templates
- **Hub-and-spoke teamwork**: the Chief of Staff routes every task and passes on only what the next role needs to know
- **Four data levels**, from public to restricted, with rules for who may see what
- **Memory** in plain Markdown files: daily notes, long-term memory, and optional semantic search
- **Mission Control dashboard**: live sessions, spend, scheduled jobs, a task board, your notes as a graph, and a Kill All button
- **Scheduled jobs** to switch on when you want them: check-ins, nightly audit, morning briefing

## Quick start

You need **Node.js 24.16+** (or 26.1+), an API key for a language model, and Linux or macOS.

```bash
npm install -g openclaw

git clone https://github.com/PleaseChooseUsername/One-Man-Army.git
cd One-Man-Army
./setup.sh                      # asks for your company and agent names

cp config/openclaw.json.template ~/.openclaw/openclaw.json
cp .env.example ~/.openclaw/.env
chmod 600 ~/.openclaw/.env ~/.openclaw/openclaw.json
nano ~/.openclaw/.env           # add your keys

openclaw config validate
openclaw gateway install        # starts OpenClaw now and after every login
```

Then write to your Telegram bot, or run `openclaw dashboard` to chat in the browser. Your Chief of Staff starts with a short "Bootstrap" talk to get to know you.

Full instructions, including encrypted keys and remote access: **[Setup guide](workspace/docs/SETUP_GUIDE.md)**. The Mission Control dashboard is optional: **[Dashboard guide](dashboard/README.md)**.

## How it works

```
                    You
            (Telegram, web, voice)
                     │
                     ▼
          ┌─────────────────────┐
          │   Chief of Staff    │  routes, delegates, tracks
          └──────────┬──────────┘
     ┌───────┬───────┼───────┬────────┐
     ▼       ▼       ▼       ▼        ▼
    CTO     CFO     CMO     COO     Growth
```

Agents don't talk to each other. Whatever one role needs from another goes through the Chief of Staff as a short brief with only the allowed details. That keeps each role focused, and keeps, say, your finances out of a marketing draft.

| Role | Default name | Works on | Data level |
|------|--------------|----------|------------|
| Chief of Staff | Sophie | Routing, calendar, memory | Internal |
| CTO | Daniel | Engineering, product | Confidential |
| CFO | Alex | Finance, legal, investors | Confidential |
| CMO | Vanessa | Marketing, social media | Internal |
| COO | James | Operations, customers | Confidential |
| Growth Lead | Elena | Acquisition, partnerships | Confidential |
| Health Advisor (optional) | Wendy | Health, self-development | Restricted |

You choose the names during setup.

> **Know the limits.** Roles and data levels are instructions that the model follows, not walls it can't get past. All roles run on your machine with your user's rights, and a model can make mistakes or be tricked by text it reads. Keep anything that must never leak out of the workspace, and leave command approvals on (the template does).

## What's in here

```
setup.sh            creates your workspace from the template
config/             OpenClaw configuration, optional systemd units
scripts/            scheduled jobs, backup, health check, encrypted secrets
dashboard/sanctum/  Mission Control dashboard (Node.js)
workspace/          the template:
  SOUL.md             the Chief of Staff's personality and rules
  AGENTS.md           how the agent works day to day
  USER.md             about you
  SECURITY.md         threat model and rules for installing skills
  agents/             one file for each role
  docs/               guides and architecture
  memory/  vault/  projects/  team/   filled while you work, never committed
```

Optional connections to Notion, Google Drive and Calendar are described in the **[Integration guide](workspace/docs/INTEGRATION_GUIDE.md)**.

## Contributing

Bug reports and pull requests are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md). Found a security problem? Please report it privately: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). This is a community project and not affiliated with OpenClaw.
