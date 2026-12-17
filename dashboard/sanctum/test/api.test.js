import { mkdirSync, symlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp, trustProxySetting } from '../app.js';
import * as Auth from '../lib/auth.js';
import * as DB from '../lib/db.js';
import { invalidateCache } from '../lib/openclaw.js';
import { attachVoiceWebSocket, isSameOrigin } from '../routes/voice.js';
import { client, completeSetup, listen, takeCalls } from './helpers.js';

let server, request, cookie, base;
const workspace = join(process.env.OPENCLAW_DIR, 'workspace');
const agent = { Authorization: 'Bearer test-gateway-token' };

beforeAll(async () => {
  ({ server, base } = await listen(createApp({ rateLimit: 10_000 })));
  attachVoiceWebSocket(server, Auth.validateSession);
  request = client(base);
  ({ cookie } = await completeSetup(request));
  mkdirSync(join(workspace, 'projects'), { recursive: true });
  writeFileSync(join(workspace, 'projects', 'plan.md'), '# Plan\nSee [[Anna Example]] and 100% done.\n');
  writeFileSync(join(workspace, 'anna-example.md'), '# Anna Example\n');
  writeFileSync(join(process.env.OPENCLAW_DIR, 'secret.txt'), 'outside the workspace');
});
afterAll(() => server.close());
beforeEach(() => { invalidateCache(); takeCalls(); });

describe('access', () => {
  it('needs a login everywhere except health and auth status', async () => {
    const closed = ['/status', '/vitals', '/config', '/tailscale', '/spend', '/spend/history', '/crons', '/crons/job-1/history', '/sessions',
      '/sessions/x/log', '/tasks', '/tasks/export', '/agent/tasks', '/alerts', '/settings', '/vault/graph', '/search?q=x', '/search/semantic?q=x',
      '/vault/reindex', '/memory/files', '/memory/file?path=a.md', '/audit', '/audit/export', '/voice/status', '/pinned-docs', '/events',
      '/providers/health', '/openrouter/balance', '/health'];
    for (const path of closed) expect([path, (await request('GET', `/api${path}`)).status]).toEqual([path, 401]);
    expect((await request('POST', '/api/kill-all', { body: {} })).status).toBe(401);
    expect((await request('GET', '/health')).json.ok).toBe(true);
  });

  it('accepts the gateway token on agent routes only', async () => {
    expect((await request('GET', '/api/agent/tasks', { headers: agent })).status).toBe(200);
    expect((await request('GET', '/api/agent/tasks', { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401);
    expect((await request('GET', '/api/settings', { headers: agent })).status).toBe(401);
  });

  it('never trusts every proxy', () => {
    expect([undefined, '', 'false', 'true', 'loopback', '1'].map(trustProxySetting)).toEqual([false, false, false, 'loopback', 'loopback', 1]);
  });

  it('sends a strict content policy and fills in the nonce', async () => {
    const r = await request('GET', '/');
    const nonce = r.headers.get('content-security-policy').match(/'nonce-([^']+)'/)[1];
    expect(r.text).toContain(`nonce="${nonce}"`);
    expect(r.text).not.toContain('{{NONCE}}');
    expect((await request('GET', '/index.html')).text).not.toContain('{{NONCE}}');
  });

  it('answers bad requests without internal details', async () => {
    const broken = await request('POST', '/api/tasks', { cookie, body: '{bad' });
    expect([broken.status, broken.json]).toEqual([400, { error: 'Invalid request' }]);
    expect((await request('GET', '/api/nothing-here', { cookie })).status).toBe(404);
  });

  it('limits how many requests one address can send', async () => {
    const limited = await listen(createApp({ rateLimit: 3 }));
    const ask = client(limited.base);
    const seen = [];
    for (let i = 0; i < 5; i++) seen.push((await ask('GET', '/api/auth/status', { headers: { 'X-Forwarded-For': `10.1.1.${i}` } })).status);
    limited.server.close();
    expect(seen.at(-1)).toBe(429);
  });
});

describe('scheduled jobs', () => {
  it('lists switched-off jobs too, with the token in the environment only', async () => {
    const r = await request('GET', '/api/crons', { cookie });
    expect(r.json[0]).toMatchObject({ id: 'job-1', enabled: false });
    expect(takeCalls()).toEqual([{ args: ['cron', 'list', '--all', '--json'], token: 'test-gateway-token' }]);
  });

  it('runs, toggles and reschedules a job', async () => {
    await request('POST', '/api/crons/job-1/toggle', { cookie, body: { enabled: true } });
    await request('POST', '/api/crons/job-1/run', { cookie, body: {} });
    const r = await request('POST', '/api/crons/job-1/schedule', { cookie, body: { schedule: ' */15 8-18 * * 1-5 ' } });
    expect(r.status).toBe(200);
    expect(takeCalls().map((c) => c.args)).toEqual([
      ['cron', 'enable', 'job-1', '--json'],
      ['cron', 'run', 'job-1', '--json'],
      ['cron', 'edit', 'job-1', '--cron', '*/15 8-18 * * 1-5', '--json'],
    ]);
  });

  it('never passes shell commands or options on to OpenClaw', async () => {
    for (const id of ['x & echo pwned', '$(id)', '`id`', 'a;b', '--token', '-h', 'a"b', "a'b", '..\\x']) {
      expect([id, (await request('POST', `/api/crons/${encodeURIComponent(id)}/run`, { cookie, body: {} })).status]).toEqual([id, 400]);
    }
    for (const schedule of ['* * * *', '$(id) * * * *', '" * * * *', '-x * * * *', '* * * * * * *', 5, null]) {
      expect([schedule, (await request('POST', '/api/crons/job-1/schedule', { cookie, body: { schedule } })).status]).toEqual([schedule, 400]);
    }
    expect((await request('POST', '/api/crons/job-1/toggle', { cookie, body: { enabled: 'yes' } })).status).toBe(400);
    expect(takeCalls()).toEqual([]);
  });

  it('shows the run history', async () => {
    const r = await request('GET', '/api/crons/job-1/history', { cookie });
    expect(r.json).toEqual([expect.objectContaining({ started_at: 1000, duration_ms: 1000, status: 'ok', model: 'claude-opus-5-5' })]);
  });
});

describe('sessions', () => {
  it('returns only the fields the dashboard shows', async () => {
    const r = await request('GET', '/api/sessions', { cookie });
    expect(r.json[0]).toMatchObject({ key: 'agent:main:main', provider: 'anthropic', running: true });
    expect(r.text).not.toContain('internal detail');
  });

  it('kill-all stops the running sessions and reports it', async () => {
    const r = await request('POST', '/api/kill-all', { cookie, body: {} });
    expect(r.json).toMatchObject({ ok: true, stopped: ['agent:main:main'], failed: [] });
    const aborts = takeCalls().filter((c) => c.args[2] === 'sessions.abort');
    expect(aborts.map((c) => JSON.parse(c.args[5]))).toEqual([{ key: 'agent:main:main', clearQueued: true }]);
    expect((await request('GET', '/api/alerts', { cookie })).json[0].message).toBe('Kill all: 1 running session stopped');
  });
});

describe('spend and settings', () => {
  it('uses the costs OpenClaw reports', async () => {
    const r = await request('GET', '/api/spend', { cookie });
    expect(r.json.today).toEqual({ cost: 4.5, tokensIn: 1050, tokensOut: 200 });
    expect(r.json.week.cost).toBe(7);
    expect(r.json.byModel[0]).toMatchObject({ provider: 'anthropic', model: 'claude-opus-5-5', cost_usd: 4.5 });
    expect((await request('GET', '/api/spend/history?days=10', { cookie })).json.buckets).toHaveLength(10);
  });

  it('checks setting names and values', async () => {
    const put = (key, value) => request('PUT', `/api/settings/${key}`, { cookie, body: { value } });
    expect((await put('titheCap', '12.50')).status).toBe(200);
    expect((await request('GET', '/api/settings', { cookie })).json.titheCap).toBe('12.5');
    for (const [k, v] of [['titheCap', '-1'], ['titheCap', 'x'], ['neutralTheme', 'maybe'], ['constructor', 'x'], ['other', '1']]) {
      expect([k, (await put(k, v)).status]).toEqual([k, 400]);
    }
  });
});

describe('tasks', () => {
  const create = (body) => request('POST', '/api/tasks', { cookie, body });

  it('creates a task with its subtasks and tracks status changes', async () => {
    const { json: t } = await create({ title: 'Write docs', subtasks: [{ text: 'Draft', done: false }], tags: ['docs'] });
    expect(JSON.parse(t.subtasks)).toHaveLength(1);
    const r = await request('PUT', `/api/tasks/${t.id}`, { cookie, body: { status: 'active', title: 'Write the docs' } });
    expect(r.json).toMatchObject({ status: 'active', title: 'Write the docs' });
    expect(r.json.started_at).toBeGreaterThan(0);
  });

  it('never lets a request name a database column', async () => {
    const { json: t } = await create({ title: 'Target' });
    const evil = { 'title = (select password_hash from credentials), description': 'x', created_at: 1, createdAt: 1, constructor: 'x' };
    const r = await request('PUT', `/api/tasks/${t.id}`, { cookie, body: evil });
    expect(r.json).toMatchObject({ title: 'Target', created_at: t.created_at });
  });

  it('rejects invalid values', async () => {
    for (const body of [{}, { title: '  ' }, { title: 'x', status: 'nope' }, { title: 'x', tags: 'nope' }, { title: { a: 1 } }]) {
      expect([body, (await create(body)).status]).toEqual([body, 400]);
    }
    expect((await request('PUT', '/api/tasks/none', { cookie, body: { title: 'x' } })).status).toBe(404);
    expect((await request('POST', '/api/tasks/bulk', { cookie, body: { ids: [{}], action: 'delete' } })).status).toBe(400);
  });

  it('changes several tasks at once', async () => {
    const ids = [(await create({ title: 'a' })).json.id, (await create({ title: 'b' })).json.id];
    const bulk = (action, fields) => request('POST', '/api/tasks/bulk', { cookie, body: { ids, action, fields } });
    expect((await bulk('move', { status: 'complete' })).json.affected).toBe(2);
    expect(DB.getTask(ids[0]).completed_at).toBeGreaterThan(0);
    expect((await bulk('priority', { priority: 'high' })).json.affected).toBe(2);
    expect((await bulk('move', { status: 'nope' })).status).toBe(400);
    expect((await bulk('delete')).json.affected).toBe(2);
  });

  it('exports CSV that a spreadsheet will not run', async () => {
    await create({ title: '=HYPERLINK("http://example.com","x")' });
    const r = await request('GET', '/api/tasks/export', { cookie });
    expect(r.text).toContain(`"'=HYPERLINK(""http://example.com"",""x"")"`);
  });

  it('agents can create once, report progress and patch', async () => {
    const post = () => request('POST', '/api/agent/tasks', { headers: agent, body: { title: 'From cron', originRef: 'cron-1' } });
    const first = await post();
    expect((await post()).json.id).toBe(first.json.id);
    const url = `/api/agent/tasks/${first.json.id}`;
    await request('PUT', `${url}/status`, { headers: agent, body: { status: 'active', actor: 'cto' } });
    await request('PUT', `${url}/progress`, { headers: agent, body: { costUsd: 0.5, activity: { action: 'note', detail: 'half way' } } });
    const r = await request('PATCH', url, { headers: agent, body: { assignee: 'cto', domains: ['tech'] } });
    expect(r.json).toMatchObject({ status: 'active', cost_usd: 0.5, assignee: 'cto', domains: '["tech"]' });
    expect(JSON.parse(r.json.activity_log).map((a) => a.action)).toEqual(['created', 'status_change', 'note', 'update']);
    expect((await request('GET', '/api/agent/tasks?assignee=cto&domain=tech', { headers: agent })).json).toHaveLength(1);
    expect((await request('PUT', '/api/agent/tasks/none/status', { headers: agent, body: { status: 'active' } })).status).toBe(404);
  });
});

describe('workspace files', () => {
  const read = (path) => request('GET', `/api/memory/file?path=${encodeURIComponent(path)}`, { cookie });

  it('lists and reads workspace files', async () => {
    const { json } = await request('GET', '/api/memory/files', { cookie });
    expect(json.map((f) => f.path).sort()).toEqual(['anna-example.md', 'projects/plan.md']);
    expect((await read('projects/plan.md')).json.content).toContain('# Plan');
    expect((await read('missing.md')).status).toBe(404);
  });

  it('does not leave the workspace', async () => {
    const paths = ['../secret.txt', '..\\secret.txt', 'projects/../../secret.txt', join(workspace, '..', 'secret.txt'), '/etc/hosts.txt', 'a\0.md'];
    for (const path of paths) {
      const r = await read(path);
      expect([path, r.status === 403 || r.status === 404]).toEqual([path, true]);
      expect(r.json.content).toBeUndefined();
    }
  });

  it('does not follow links out of the workspace', async (ctx) => {
    try {
      symlinkSync(join(workspace, '..', 'secret.txt'), join(workspace, 'link.txt'));
    } catch {
      ctx.skip(); // Windows needs extra rights to create links
    }
    expect((await read('link.txt')).status).toBe(403);
  });

  it('finds notes by text, taking % literally, and links them', async () => {
    const search = (q) => request('GET', `/api/search?q=${encodeURIComponent(q)}`, { cookie });
    expect((await search('100% DONE')).json.results.vault[0].path).toBe('projects/plan.md');
    expect((await search('%')).json.results.tasks).toEqual([]);
    const { json } = await request('GET', '/api/vault/graph', { cookie });
    expect(json.edges).toEqual([{ source: 'projects/plan.md', target: 'anna-example.md' }]);
  });

  it('keeps only web links and file paths in pinned documents', async () => {
    expect((await request('GET', '/api/pinned-docs', { cookie })).json).toEqual([]);
    writeFileSync(join(process.env.SANCTUM_DATA_DIR, 'pinned-docs.json'), JSON.stringify([
      { title: 'Docs', links: [{ label: 'ok', url: 'https://example.com' }, { label: 'bad', url: 'javascript:alert(1)' }, { label: 'file', path: 'a.md' }] },
    ]));
    const { json } = await request('GET', '/api/pinned-docs', { cookie });
    expect(json[0].links.map((l) => l.label)).toEqual(['ok', 'file']);
  });
});

describe('alerts', () => {
  it('can be acknowledged once', async () => {
    const { id } = DB.addAlert('TEST', 'hello');
    expect((await request('POST', `/api/alerts/${id}/ack`, { cookie })).status).toBe(200);
    expect((await request('POST', `/api/alerts/${id}/ack`, { cookie })).status).toBe(404);
    expect((await request('POST', '/api/alerts/abc/ack', { cookie })).status).toBe(404);
  });
});

describe('voice socket', () => {
  const connect = (headers, path = '/api/voice/call') => new Promise((resolve) => {
    const ws = new WebSocket(base.replace('http', 'ws') + path, { headers });
    ws.on('open', () => { ws.close(); resolve(101); });
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
    ws.on('error', () => {});
  });

  it('refuses other sites, missing logins and tokens in the address', async () => {
    const token = cookie.split('=')[1];
    expect(await connect({ Cookie: cookie })).toBe(403);
    expect(await connect({ Cookie: cookie, Origin: 'https://evil.example' })).toBe(403);
    expect(await connect({ Origin: base })).toBe(401);
    expect(await connect({ Origin: base }, `/api/voice/call?token=${token}`)).toBe(401);
    expect(await connect({ Cookie: cookie, Origin: base })).toBe(503); // allowed, but no speech server is set
    expect(await connect({ Cookie: cookie, Origin: base }, '/other')).toBe(404);
  });

  it('compares origins by host', () => {
    expect(isSameOrigin('https://dash.example', 'dash.example')).toBe(true);
    expect(isSameOrigin('https://dash.example.evil.com', 'dash.example')).toBe(false);
    expect(isSameOrigin(undefined, 'dash.example')).toBe(false);
  });
});
