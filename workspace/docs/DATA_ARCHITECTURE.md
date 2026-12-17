# Data Architecture — Classification, Vaults & Access Control

## Sensitivity Levels

| Level | Description | Storage | Encryption | Who Can Access |
|-------|-------------|---------|------------|----------------|
| **PUBLIC** | Blog posts, open-source, marketing | Plaintext | None | All agents |
| **INTERNAL** | Preferences, routines, notes, contacts | Plaintext | None | All agents |
| **CONFIDENTIAL** | Financials, contracts, strategy, clients, IP | Plaintext unless you encrypt it | Recommended (encrypted disk) | Scoped agents only |
| **RESTRICTED** | Medical, genetic, therapy, credentials | Plaintext unless you encrypt it | Strongly recommended | Health Advisor only |

> These levels are rules that the agents follow. Nothing is encrypted and no access is blocked by itself. If you want encryption, put `vault/` on an encrypted disk or volume.

## Domain Taxonomy (12 Domains)

| Domain | Default Sensitivity | Primary Agent | Category |
|--------|-------------------|---------------|----------|
| health | RESTRICTED | health-advisor | personal |
| self-dev | INTERNAL | health-advisor | personal |
| finance | CONFIDENTIAL | cfo | professional |
| legal | CONFIDENTIAL | cfo | professional |
| investor | CONFIDENTIAL | cfo | professional |
| engineering | CONFIDENTIAL | cto | professional |
| product | CONFIDENTIAL | cto | professional |
| marketing | INTERNAL | cmo | professional |
| social | INTERNAL | cmo | hybrid |
| operations | CONFIDENTIAL | coo | professional |
| customer | CONFIDENTIAL | coo | professional |
| calendar | INTERNAL | chief-of-staff | hybrid |

## Vault Directory Structure

```
vault/
├── public/              # Accessible by ALL agents
│   ├── blog/
│   ├── open-source/
│   └── marketing/
│
├── internal/            # Accessible by ALL agents
│   ├── preferences/
│   ├── routines/
│   └── notes/
│
├── confidential/        # Scoped access only
│   ├── finance/         # CFO, COO (basic)
│   ├── strategy/        # CFO, CTO, COO, Growth
│   ├── ip/              # CTO only
│   ├── clients/         # COO, CFO, Growth
│   └── hr/              # COO only
│
└── restricted/          # Health Advisor ONLY
    ├── health/
    └── credentials/     # System credentials (no agent access)
```

## Agent Clearance Matrix

| Agent | PUBLIC | INTERNAL | CONFIDENTIAL | RESTRICTED |
|-------|--------|----------|--------------|------------|
| Chief of Staff | ✅ | ✅ | ✅ (routing only) | ❌ |
| CTO | ✅ | ✅ | ip/, strategy/ (tech) | ❌ |
| CFO | ✅ | ✅ | finance/, strategy/, clients/ | ❌ |
| CMO | ✅ | ✅ | ❌ | ❌ |
| COO | ✅ | ✅ | clients/, strategy/ (ops) | ❌ |
| Growth Lead | ✅ | ✅ | strategy/, clients/ | ❌ |
| Health Advisor | ✅ | ❌ | ❌ | health/ |

## Bridge Protocol (Cross-Domain Data Sharing)

When an agent needs data from outside their clearance:

1. **Request** — Agent flags need in task update or escalation
2. **Validate** — Chief of Staff checks if sharing is permitted
3. **Sanitize** — Source agent produces a brief with ONLY allowed fields
4. **Deliver** — Chief of Staff passes sanitized brief to requesting agent
5. **Log** — All cross-domain access is recorded

### Brief Rules

Each agent defines:
- `fields` — data they CAN share in briefs
- `denied_fields` — data they NEVER share

Example: CTO brief to CMO for a blog post:
- ✅ Feature descriptions, release dates, public API docs
- ❌ Source code, infrastructure details, security architecture

## Data Lifecycle

1. **Creation** — Agent creates data within their domain
2. **Classification** — Data inherits domain's default sensitivity
3. **Storage** — Written to appropriate vault directory
4. **Access** — Only agents with clearance can read
5. **Sharing** — Only via sanitized briefs through Chief of Staff
6. **Archival** — Old data moved to archive, not deleted
7. **Deletion** — Requires founder approval (destructive action)

## Credential Management

- **Storage:** All secrets in `~/.openclaw/.env` (chmod 600) or, encrypted with age, in `~/.openclaw/.env.age`
- **Runtime:** Encrypted secrets are decrypted into memory at login (`$XDG_RUNTIME_DIR/openclaw-secrets/.env`)
- **Config:** References secrets via `${VAR_NAME}` — never plaintext in config files
- **Access:** Agents must not read credential files. This is a rule, not a technical barrier: they run with your user's rights
- **Rotation:** Monthly review recommended, immediate rotation on suspected compromise
