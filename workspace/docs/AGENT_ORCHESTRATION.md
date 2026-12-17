# Agent Orchestration Architecture

## Overview

The Chief of Staff operates a unified AI startup team coordinated through a hub-and-spoke model. All inbound messages flow through the Chief of Staff, who classifies, routes, and tracks work via the Sprint Board task system.

## End-to-End Task Flow

```
INBOUND (Telegram / Web UI / Discord / Voice)
  │
  ▼
┌─────────────────────────────────┐
│       CHIEF OF STAFF            │
│  1. Receive message             │
│  2. Classify: domains,          │
│     sensitivity, category       │
│  3. Route to specialist         │
└──────────┬──────────────────────┘
           │
           ▼
┌─────────────────────────────────┐
│       TASK CREATED              │
│  Sprint Board API               │
│  {                              │
│    title, description,          │
│    status: "planned",           │
│    assignee: "<agent>",         │
│    sensitivity, domains         │
│  }                              │
└──────────┬──────────────────────┘
           │
           ├── Single-domain task ──┐
           │                        ▼
           │              ┌─────────────────────┐
           │              │   AGENT SESSION      │
           │              │   (sessions_spawn)   │
           │              │                      │
           │              │   - Loads ONLY data  │
           │              │     within clearance │
           │              │   - Executes task    │
           │              │   - Updates Sprint   │
           │              │   - Self-review      │
           │              └──────────┬───────────┘
           │                         │
           │                         ▼
           │              ┌─────────────────────┐
           │              │   OUTPUT SCAN        │
           │              │   Check for leaks:   │
           │              │   Health data? BLOCK  │
           │              │   Credentials? BLOCK  │
           │              │   Clean? PASS         │
           │              └──────────┬───────────┘
           │                         │
           │                         ▼
           │              ┌─────────────────────┐
           │              │   DELIVER TO FOUNDER │
           │              └─────────────────────┘
           │
           └── Cross-domain data needed? ──▶ BRIDGE PROTOCOL
               1. Agent requests via Chief of Staff
               2. CoS validates against clearance rules
               3. Source agent produces sanitized brief
               4. CoS delivers to requesting agent
               5. All access logged
```

## Domain-to-Agent Routing Matrix

```
Domain          │ Primary Agent    │ Fallback         │ Blocked From
────────────────┼──────────────────┼──────────────────┼─────────────────
health          │ health-advisor   │ chief-of-staff*  │ ALL others
self-dev        │ health-advisor   │ chief-of-staff*  │ ALL others
finance         │ cfo              │ coo (tracking)   │ cmo, health-adv
legal           │ cfo              │ —                │ cmo, health-adv
investor        │ cfo              │ growth-lead      │ cmo, health-adv
engineering     │ cto              │ chief-of-staff   │ health-adv
product         │ cto              │ chief-of-staff   │ health-adv
marketing       │ cmo              │ growth-lead      │ health-adv
social          │ cmo              │ growth-lead      │ health-adv
operations      │ coo              │ chief-of-staff   │ health-adv
customer (supp) │ coo              │ chief-of-staff   │ health-adv
customer (acq)  │ growth-lead      │ cmo              │ health-adv
calendar        │ chief-of-staff   │ —                │ —

* chief-of-staff fallback = basic reminders only, not specialist work
```

## Hub-and-Spoke Collaboration

```
                    ┌──────────┐
                    │   CTO    │
                    └────┬─────┘
                         │
     ┌──────────┐   ┌────┴─────┐   ┌──────────┐
     │   CFO    ├───┤  CHIEF   ├───┤   CMO    │
     └──────────┘   │  OF STAFF│   └──────────┘
                    └┬───┬───┬─┘
                     │   │   │
     ┌──────────┐    │   │   │    ┌──────────┐
     │   COO    ├────┘   │   └────┤  GROWTH  │
     └──────────┘        │        │  LEAD    │
                    ┌────┴─────┐  └──────────┘
                    │ HEALTH   │
                    │ ADVISOR  │
                    └──────────┘
```

**Why hub-and-spoke?** Context poisoning prevention. If CFO talks directly to Health Advisor, financial context leaks into health context. The Chief of Staff sanitizes all cross-domain data through bridge rules.

**Agents NEVER share context directly.** All inter-agent data flows through:
1. Sanitized briefs in `team/shared/briefs/`
2. Handoff files in `team/shared/handoffs/`
3. Sprint Board task updates

## Agent Spawning Rules

- **Only Chief of Staff** has `sessions_spawn` access
- Max concurrent agents: 8
- Max spawn depth: 2 (agent can spawn sub-agent, but sub-agent cannot spawn further)
- Each task runs in its own isolated session (context quarantine)
- Agent spec file loaded as system prompt at spawn time

## Hybrid Task Decomposition

When a task spans multiple domains:

1. **Chief of Staff decomposes** into sub-tasks (one per domain)
2. Each sub-task gets its own agent session with appropriate clearance
3. Outputs are sanitized before passing between domains
4. Chief of Staff assembles the final deliverable

**Example:** "Tax filing with medical deductions"
- Sub-task A → Health Advisor: "Calculate total medical deduction amounts" (RESTRICTED)
- Sub-task B → CFO: "Prepare tax filing with these deduction amounts" (CONFIDENTIAL)
- The CFO never sees WHY the deductions exist — only the amounts

## Key Files

| File | Purpose |
|------|---------|
| `agents/*.md` | Agent spec files (12-section format) |
| `agents/README.md` | Roster index + routing table |
| `CULTURE.md` | Mission, values, collaboration norms |
| `SOUL.md` | Chief of Staff identity + team overview |
| `SECURITY.md` | Security manifest + threat model |
| `docs/DATA_ARCHITECTURE.md` | Classification, vaults, clearance |
| `docs/COLLABORATION_PROTOCOL.md` | Briefs, handoffs, standups |
