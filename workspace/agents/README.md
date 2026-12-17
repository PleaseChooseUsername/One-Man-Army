# AI Startup Team — Agent Roster

## Team Overview

Specialist agents operating as one unified startup team under hub-and-spoke coordination. All inter-agent communication flows through the Chief of Staff.

## Roster

| # | Agent ID | Name | Title | Domains | Clearance | Model | Status |
|---|----------|------|-------|---------|-----------|-------|--------|
| 1 | `chief-of-staff` | {{COS_NAME}} | Chief of Staff | all (routing), calendar | INTERNAL | Opus | Active |
| 2 | `cto` | {{CTO_NAME}} | CTO / Engineering Lead | engineering, product | CONFIDENTIAL | Opus | Active |
| 3 | `cfo` | {{CFO_NAME}} | CFO / Finance & Legal | finance, legal, investor | CONFIDENTIAL | Opus | Active |
| 4 | `cmo` | {{CMO_NAME}} | CMO / Marketing & Brand | marketing, social | INTERNAL | Sonnet | Active |
| 5 | `coo` | {{COO_NAME}} | COO / Operations | operations, customer | CONFIDENTIAL | Sonnet | Active |
| 6 | `growth-lead` | {{GROWTH_NAME}} | VP Growth / BizDev | customer, investor, social | CONFIDENTIAL | Sonnet | Active |
{{HEALTH_ADVISOR_ROSTER_ROW}}

## Routing Table

| Domain | Primary Agent | Fallback |
|--------|--------------|----------|
| health, self-dev | health-advisor | chief-of-staff (basic reminders) |
| finance, investor, legal | cfo | coo (basic tracking) |
| engineering, product | cto | chief-of-staff (triage) |
| marketing, social | cmo | growth-lead |
| operations, customer | coo | chief-of-staff |
| customer (acquisition) | growth-lead | cmo |
| calendar, general | chief-of-staff | — |

## Spawning Rules

- **Only** the Chief of Staff has `sessions_spawn` access
- Max concurrent agents: 8
- Max spawn depth: 2
- Each task runs in its own isolated session (context quarantine)

## Spec Format

Every agent spec follows the 12-section template in `SPEC_TEMPLATE.md`:
1. Identity & Expertise
2. Clearance & Data Access
3. Tools & Capabilities
4. Autonomy Matrix
5. Proactive Behaviors
6. Escalation Protocol
7. Collaboration Protocol
8. Quality Gates
9. Output Templates
10. Cost & Model Awareness
11. Routing Table
12. Recurring Duties
