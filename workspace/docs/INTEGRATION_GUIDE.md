# Integration Guide — Optional Services

None of these are required: the team works with just OpenClaw and a messaging channel.

Keys go into `~/.openclaw/.env` (or the [encrypted file](SETUP_GUIDE.md#encrypted-keys-on-linux-optional)), never into the workspace. Restart the gateway after a change: `openclaw gateway restart`.

**Notion, Google Drive and Google Calendar need a skill or plugin of your choice.** This template doesn't ship one: the sections below describe a setup that fits the team's rules, and the keys such a skill usually needs. Check every skill with the list in `SECURITY.md` before you install it.

---

## 1. Notion (Knowledge Management)

Notion serves as a rich knowledge base for human-readable documents, CRM, finance tracking, and meeting notes.

### Recommended Database Structure

| Database | Purpose |
|----------|---------|
| Projects | Project tracking, OKRs, milestones |
| Tasks | Your own task board |
| Docs | Knowledge base |
| People & Orgs | CRM — contacts, investors, partners |
| Finance | Revenue, expenses, runway |
| Meetings | Calendar enrichment — prep, notes, actions |
| Agent Inbox | Agent proposals/drafts awaiting founder review |

### Setup

1. Create a [Notion integration](https://www.notion.so/my-integrations), read-only if you only want agents to look things up
2. Share each database with the integration
3. Add to `~/.openclaw/.env`:
   ```
   NOTION_API_KEY=...
   NOTION_PROJECTS_DB_ID=...
   NOTION_TASKS_DB_ID=...
   NOTION_DOCS_DB_ID=...
   ```

### Agent Access Rules

- Agents can READ most databases (scoped by clearance)
- Agents can WRITE to **Agent Inbox only** — proposals/drafts awaiting founder review
- Agents NEVER write directly to Projects, Tasks, Finance, or People databases
- The founder promotes inbox items to official databases

---

## 2. Google Drive (File Storage)

Google Drive serves as the file source of truth. A scheduled job can copy the text of new files into your vault.

### Recommended Folder Structure

```
Company/
├── Strategy/           ← Business strategy & planning
│   ├── Financials/     ← Financial models, projections
│   ├── Market Research/← Research reports, competitor intel
│   ├── GTM/            ← Go-to-market plans
│   └── Legal/          ← Compliance, regulatory
├── Product/            ← Product & technical docs
├── Fundraising/        ← Investor-facing materials
│   └── Pitch Decks/
├── Marketing/          ← Content, social strategy
├── Assets/             ← Media files (logos, screenshots)
└── Context/            ← Product context, reference materials
```

### Setup

1. Create a [Google Cloud project](https://console.cloud.google.com)
2. Enable Google Drive API
3. Create OAuth 2.0 credentials
4. Add to `~/.openclaw/.env`:
   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   GOOGLE_REFRESH_TOKEN=...
   GOOGLE_DRIVE_ROOT_FOLDER_ID=...
   ```

---

## 3. Google Calendar (Scheduling)

Calendar integration enables meeting prep, action item extraction, and schedule awareness.

### Setup

1. Enable Google Calendar API in your GCP project
2. Add `calendar.readonly` scope to your OAuth consent
3. The Chief of Staff can look at upcoming events during the scheduled check-in

---

## 4. Memory

### Built in

OpenClaw indexes the Markdown files of the workspace. The template uses embeddings from Ollama on your machine (`memory.search` in `openclaw.json`):

```bash
ollama pull nomic-embed-text
openclaw memory status --deep
openclaw memory index --force
```

### LanceDB: single facts that agents store and recall

```bash
openclaw plugins install @openclaw/memory-lancedb

openclaw config set plugins.entries.memory-lancedb.config '{
  "embedding": {
    "provider": "ollama",
    "baseUrl": "http://127.0.0.1:11434",
    "model": "nomic-embed-text",
    "dimensions": 768
  },
  "autoRecall": true,
  "autoCapture": false
}' --strict-json

openclaw config validate
openclaw gateway restart
openclaw ltm stats
```

With `autoCapture: true` the plugin also saves facts from your conversations by itself.

The [dashboard](https://github.com/PleaseChooseUsername/One-Man-Army/blob/main/dashboard/README.md#semantic-search) can add your notes to the same table.

---

## 5. Web search

The template lets OpenClaw pick a search provider. To use [Brave Search](https://brave.com/search/api/), add `BRAVE_API_KEY` to your keys, then:

```bash
openclaw plugins install @openclaw/brave-plugin
openclaw config set tools.web.search.provider brave
openclaw gateway restart
```

---

## 6. Messaging channels

### Telegram

Already in the template, see the [Setup guide](SETUP_GUIDE.md#2-telegram-bot). In groups the bot only reads messages that mention it.

### Discord

Add `DISCORD_BOT_TOKEN` to your keys. Replace the number with your server's ID:

```bash
openclaw config set channels.discord '{
  "enabled": true,
  "token": "${DISCORD_BOT_TOKEN}",
  "groupPolicy": "allowlist",
  "guilds": { "123456789012345678": { "requireMention": true } }
}' --strict-json
openclaw gateway restart
```

### WhatsApp and others

See the [OpenClaw documentation](https://docs.openclaw.ai/channels).

---

## 7. Dashboard

See the [Dashboard guide](https://github.com/PleaseChooseUsername/One-Man-Army/blob/main/dashboard/README.md).

---

## Integration Architecture

```
                    ┌──────────────┐
                    │   Founder    │
                    │  (Telegram)  │
                    └──────┬───────┘
                           │
                    ┌──────┴───────┐
                    │   OpenClaw   │
                    │   Gateway    │
                    └──┬───┬───┬──┘
                       │   │   │
         ┌─────────────┤   │   ├─────────────┐
         │             │   │   │             │
    ┌────┴────┐  ┌────┴───┴┐  ┌┴────────┐  ┌┴──────────┐
    │ Notion  │  │ Google  │  │Dashboard│  │  Memory   │
    │  (KB)   │  │ Drive   │  │(Sanctum)│  │ (LanceDB) │
    └─────────┘  └─────────┘  └─────────┘  └───────────┘
```

All integrations are optional. The core system (OpenClaw + messaging + workspace files) works standalone.
