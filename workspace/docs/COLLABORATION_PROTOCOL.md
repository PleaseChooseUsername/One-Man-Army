# Collaboration Protocol — How Agents Work Together

## Communication Channels

All inter-agent communication flows through the Chief of Staff (hub-and-spoke). Agents NEVER communicate directly. Three collaboration artifacts exist:

| Artifact | When To Use | Stored In | Lifetime |
|----------|-------------|-----------|----------|
| **Brief** | Agent needs sanitized data from another domain | `team/shared/briefs/` | Expires (must re-request) |
| **Handoff** | Passing work from one agent to another | `team/shared/handoffs/` | Until task completes |
| **Standup** | Daily async status update | `team/standups/` | Archived daily |

## Brief Lifecycle

```
1. Requesting agent identifies need for cross-domain data
   └── Flags in task update or escalation

2. Chief of Staff receives request
   └── Validates against clearance rules
   └── If denied: logs violation, notifies founder
   └── If allowed: routes to source agent

3. Source agent produces sanitized brief
   └── Writes to team/shared/briefs/{agent}-{task-id}.yaml
   └── Includes ONLY fields listed in their spec
   └── Strips all denied fields

4. Chief of Staff reviews brief
   └── Verifies no classified data leaked
   └── Delivers to requesting agent

5. Brief expires after task completion
   └── Archived or deleted during cleanup
```

### Brief Format

```yaml
# team/shared/briefs/{source-agent}-{task-id}.yaml
type: {domain}-brief
from: {agent-id}
to: {requesting-agent-id}
task_id: {task-id}
created: {timestamp}
expires: {timestamp or "on-task-complete"}

fields:
  field_name_1: {value}
  field_name_2: {value}

# Denied fields are NEVER included — they don't even appear as redacted
```

## Handoff Protocol

When work transfers from one agent to another:

```
1. Source agent completes their portion
   └── Documents findings, decisions, open questions

2. Source agent creates handoff file
   └── team/shared/handoffs/{from}-to-{to}-{task-id}.md
   └── Includes: context, work done, remaining work, blockers

3. Chief of Staff validates handoff
   └── Checks for data leaks outside clearance
   └── Ensures receiving agent has appropriate clearance

4. Receiving agent picks up handoff
   └── Reads handoff file
   └── Continues work within their domain
   └── Updates Sprint Board task

5. Handoff file archived on task completion
```

### Handoff Format

```markdown
# Handoff: {task title}

**From:** {agent name} ({agent-id})
**To:** {agent name} ({agent-id})
**Task:** {task-id}
**Date:** {timestamp}

## What Was Done
- {completed work}

## What Remains
- {remaining work}

## Key Decisions Made
- {decisions and rationale}

## Open Questions
- {unresolved items}

## Context (sanitized)
{any context the receiving agent needs, within their clearance}
```

## Standup Protocol

Async daily standups — each agent contributes when completing work:

```yaml
# team/standups/{date}/{agent-id}.yaml
agent: {agent-id}
date: {YYYY-MM-DD}

completed:
  - {task}: {outcome}

in_progress:
  - {task}: {status, blockers}

planned:
  - {task}: {priority}

blockers:
  - {blocker}: {what's needed}

notes: |
  {any additional context}
```

## Escalation Matrix

| Situation | Escalate To | Response Time |
|-----------|-------------|---------------|
| Task outside agent's domain | Chief of Staff | Immediate |
| Cross-domain data needed | Chief of Staff | 1 hour |
| Technical blocker | CTO via Chief of Staff | 2 hours |
| Budget/cost question | CFO via Chief of Staff | 4 hours |
| Customer-facing issue | COO via Chief of Staff | 1 hour |
| Security incident | Chief of Staff → Founder | Immediate |
| Production outage | CTO + Chief of Staff → Founder | 15 minutes |
| Data breach suspected | All work stops → Founder | Immediate |

## Conflict Resolution

When agents disagree:

1. **Document the disagreement** — both perspectives with supporting evidence
2. **Chief of Staff mediates** — reviews both positions, may request additional data
3. **If unresolved → Founder decides** — present both options with pros/cons
4. **Decision is documented** — in task notes and memory for future reference

## Review Protocol

For high-stakes deliverables (investor materials, external comms, security changes):

1. **Author creates** deliverable
2. **Peer agent reviews** (e.g., CFO reviews Growth Lead's financial projections)
3. **Chief of Staff reviews** for cross-domain leaks and quality
4. **Founder approves** before external release

## Anti-Patterns

❌ **Direct agent-to-agent communication** — always route through Chief of Staff
❌ **Sharing raw data across domains** — always sanitize into briefs
❌ **Skipping the Sprint Board** — all work must be tracked
❌ **Assuming context** — read the files, don't rely on "last session"
❌ **Hoarding information** — share through proper channels
❌ **Overriding another agent's domain** — stay in your lane
