#!/usr/bin/env node
// Stands in for the OpenClaw CLI. Writes down how it was called and answers with
// the same shapes as OpenClaw 2026.12.
import { appendFileSync } from 'fs';

const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_OPENCLAW_LOG, JSON.stringify({ args, token: process.env.OPENCLAW_GATEWAY_TOKEN }) + '\n');

const totals = (totalCost) => ({ input: 1000, output: 200, cacheRead: 50, cacheWrite: 0, totalTokens: 1250, totalCost, missingCostEntries: 0 });
const params = args.includes('--params') ? JSON.parse(args[args.indexOf('--params') + 1]) : {};

const answers = {
  'cron list': { jobs: [{ id: 'job-1', name: 'Morning briefing', enabled: false, schedule: { kind: 'cron', expr: '0 7 * * *' }, state: {} }], total: 1 },
  'cron enable': { ok: true },
  'cron disable': { ok: true },
  'cron edit': { id: 'job-1' },
  'cron run': { ok: true, enqueued: true, runId: 'run-1' },
  health: { ok: true },
  status: { ok: true },
  'sessions.list': {
    sessions: [
      { key: 'agent:main:main', sessionId: 's1', updatedAt: 1000, modelProvider: 'anthropic', model: 'claude-opus-5-5', hasActiveRun: true, status: 'running', lastRunError: 'internal detail' },
      { key: 'agent:main:telegram:direct:1', sessionId: 's2', updatedAt: 2000, modelProvider: 'anthropic', model: 'claude-opus-5-5', hasActiveRun: false, status: 'done' },
    ],
  },
  'sessions.abort': { ok: true, status: 'aborted', abortedRunId: 'r1' },
  'sessions.get': { messages: [{ role: 'user', content: 'hi' }] },
  'sessions.usage': {
    totals: totals(4.5),
    aggregates: { byModel: [{ provider: 'anthropic', model: 'claude-opus-5-5', count: 3, totals: totals(4.5) }] },
  },
  'usage.cost': { daily: Array.from({ length: params.days || 30 }, (_, i) => ({ date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, ...totals(1) })) },
  'cron.runs': {
    entries: [{ ts: 2000, runAtMs: 1000, durationMs: 1000, jobId: params.jobId, runId: 'run-1', status: 'ok', model: 'claude-opus-5-5' }],
  },
};

const name = args[0] === 'gateway' && args[1] === 'call' ? args[2] : args.slice(0, 2).join(' ');
if (answers[name]) {
  console.log('some log line before the data');
  console.log(JSON.stringify(answers[name], null, 2));
} else {
  console.log(JSON.stringify({ ok: false, error: { type: 'unknown', message: `unknown command: ${name}` } }));
  process.exitCode = 1;
}
