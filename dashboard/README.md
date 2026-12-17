# Mission Control dashboard

A web dashboard for your OpenClaw agents. It runs on your own machine and is meant for one person.

- **Overview**: sessions, system load, spend, scheduled jobs, alerts, pinned documents
- **Sprint Board**: task board for you and your agents
- **Scheduler**: job details, history, change the schedule, run or pause a job
- **Network**: model chain, providers, Tailscale devices
- **Knowledge Base**: your workspace files with search, and a graph of their links

**Kill All** stops every running agent session.

## Install

You need Node.js 22 or newer and a running OpenClaw gateway.

```bash
dashboard/sanctum/install.sh
```

This installs the packages, writes `dashboard/sanctum/.env` and adds a service that starts with your login (systemd on Linux, launchd on macOS). To only try it out:

```bash
cd dashboard/sanctum
npm ci
OPENCLAW_GATEWAY_TOKEN=your-token npm start
```

Open <http://localhost:7777>. The first time, it asks for a **setup token**. You find it in the server's log:

- Linux: `journalctl --user -u sanctum -n 30`
- macOS: `~/Library/Logs/sanctum.log`

Choose a name and a password, scan the code with an authenticator app, and you're in.

**Updating:** `git pull`, then run `install.sh` again. Updating from version 1.0 logs you out once.

**Lost your login?** Stop the dashboard and run this in `dashboard/sanctum`. It removes the account and keeps your tasks. Then set it up again with a new setup token from the log.

```bash
node -e "require('better-sqlite3')('data/sanctum.db').exec('DELETE FROM credentials; DELETE FROM sessions')"
```

## Settings

Put them in `dashboard/sanctum/.env`. [`.env.example`](sanctum/.env.example) lists them all.

| Setting | Default | What it does |
|---------|---------|--------------|
| `OPENCLAW_GATEWAY_TOKEN` | | Required. The token of your OpenClaw gateway |
| `SANCTUM_PORT`, `SANCTUM_HOST` | `7777`, `127.0.0.1` | Where the dashboard listens |
| `SANCTUM_TRUST_PROXY` | off | Set to `loopback` behind Tailscale Serve, Caddy or nginx on the same machine |
| `SANCTUM_DATA_DIR` | `data/` | Where accounts, tasks and alerts are stored |
| `DISPLAY_TIMEZONE` | the server's | When a new day starts for spend and limits |
| `TITHE_CAP_USD` | none | Daily spend in US dollars that raises an alert, with a warning at 80%. It doesn't stop the agents |
| `OPENCLAW_DIR`, `OPENCLAW_WORKSPACE` | `~/.openclaw` | If OpenClaw is somewhere else |
| `OPENCLAW_BIN` | `openclaw` | Path of the OpenClaw command, if a service can't find it |

The spend figures come from OpenClaw. For models without a known price they are too low, and the dashboard says so.

### Pinned documents

Copy [`pinned-docs.example.json`](sanctum/pinned-docs.example.json) to `data/pinned-docs.json` to show links on the overview. A link has either a `url`, or a `path` to a file in the workspace.

### Semantic search

Indexes your notes in the table of OpenClaw's `memory-lancedb` plugin, so agents find them too. Needs that plugin and Ollama (see the [Integration guide](../workspace/docs/INTEGRATION_GUIDE.md#4-memory)).

```bash
cd dashboard/sanctum
npm install --no-save @lancedb/lancedb
npm run reindex
```

Set `VAULT_INDEX=1` to index changed notes automatically. Everything in the workspace is indexed, confidential folders included, and every role can find it.

### Voice calls

The voice button appears when `SPEECH_BASE_URL` points to an OpenAI-compatible speech server, for example `http://localhost:8000/v1`. Calls also need `ANTHROPIC_API_KEY`. Your words go to both, and each answer costs tokens. The browser only allows the microphone on `localhost` or over HTTPS.

## Remote access

The dashboard listens on this machine only. Never open its port to the internet.

- **SSH tunnel:** `ssh -L 7777:localhost:7777 your-server`, then open <http://localhost:7777>
- **Tailscale**, your own devices only: `tailscale serve --bg --https=443 http://127.0.0.1:7777`
- **Caddy or nginx** with HTTPS: forward to `127.0.0.1:7777`, including WebSockets

For the last two set `SANCTUM_TRUST_PROXY=loopback`. Otherwise all visitors share one address, and one person's wrong passwords lock out everyone.

## Security

- Password plus one-time code. Each code works once.
- Ten wrong attempts block an address for 15 minutes. 120 requests a minute per address.
- Sessions end after 8 hours without use. Only hashes of them are stored.
- A strict content security policy: scripts only from the dashboard itself. The only thing it loads from elsewhere are two typefaces from Google Fonts.

## Task API for agents

Agents use the gateway token.

```bash
API=http://127.0.0.1:7777/api/agent/tasks
AUTH="Authorization: Bearer $OPENCLAW_GATEWAY_TOKEN"

# List: filters are status, assignee, domain
curl -s "$API?status=active" -H "$AUTH"

# Create. With the same originRef, the existing task is returned
curl -s -X POST "$API" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"title":"Research competitors","status":"planned","assignee":"growth-lead","originRef":"research-1"}'

# Change the status: backlog, planned, active, awaiting, complete
curl -s -X PUT "$API/TASK_ID/status" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"status":"active","actor":"growth-lead"}'

# Report progress
curl -s -X PUT "$API/TASK_ID/progress" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"activity":{"action":"note","detail":"Found 5 competitors"}}'
```

## Development

`npm test` runs the tests, see [CONTRIBUTING.md](../CONTRIBUTING.md). Built with Express, better-sqlite3 and D3.
