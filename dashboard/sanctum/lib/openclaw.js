import { execFile } from 'child_process';
import { existsSync, readFileSync, realpathSync, statSync, readdirSync } from 'fs';
import { delimiter, dirname, extname, join, resolve, sep } from 'path';
import {
  AGENT, GATEWAY_TOKEN, OLLAMA_URL, OPENCLAW_DIR, SPEECH_BASE_URL, TIMEZONE, WORKSPACE_PATH,
} from './env.js';
import { UserError, isValidCronExpr, isValidCronId, isValidSessionKey } from './validate.js';

// ─── Cache Layer ────────────────────────────────────────

const cache = new Map(); // key -> { data, ts } | { pending }

/** Cache a fetcher's result for `ttl` ms. Parallel callers share one request. */
async function cached(key, ttl, fetcher) {
  const entry = cache.get(key);
  if (entry?.pending) return entry.pending;
  if (entry && Date.now() - entry.ts < ttl) return entry.data;

  const pending = (async () => fetcher())();
  const slot = { pending };
  cache.set(key, slot);
  try {
    const data = await pending;
    if (cache.get(key) === slot) cache.set(key, { data, ts: Date.now() });
    return data;
  } catch (err) {
    if (cache.get(key) === slot) cache.delete(key);
    throw err;
  }
}

export function invalidateCache(key) {
  if (key) cache.delete(key);
  else cache.clear();
}

// ─── OpenClaw CLI ───────────────────────────────────────
// Arguments go to the program as a list. No shell is involved, so ids,
// schedules and tokens can't be read as shell commands. The gateway token
// travels in the environment, where other users can't see it in `ps`.

/** Work out how to start OpenClaw without a shell: [file, leading args]. */
export function resolveCli(bin = process.env.OPENCLAW_BIN || 'openclaw', platform = process.platform, pathVar = process.env.PATH || '') {
  const node = process.env.OPENCLAW_NODE || process.execPath;
  if (/\.(mjs|cjs|js)$/i.test(bin)) return [node, [bin]];
  if (platform !== 'win32' || /\.exe$/i.test(bin)) return [bin, []];

  // npm installs a .cmd wrapper on Windows, which can only run through a shell.
  // Start the script behind it instead.
  const dirs = /[\\/]/.test(bin) ? [dirname(bin)] : pathVar.split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    const entry = join(dir, 'node_modules', 'openclaw', 'openclaw.mjs');
    if (existsSync(entry)) return [node, [entry]];
  }
  return [bin, []];
}

/** Pull the JSON document out of CLI output that may have log lines around it. */
export function parseGatewayJson(raw) {
  if (typeof raw !== 'string') return null;
  try { return JSON.parse(raw); } catch { /* look for it below */ }
  const lines = raw.split(/\r?\n/);
  for (let start = 0; start < lines.length; start++) {
    if (!/^\s*[{[]/.test(lines[start])) continue;
    for (let end = lines.length; end > start; end--) {
      if (!/[}\]]\s*$/.test(lines[end - 1])) continue;
      try { return JSON.parse(lines.slice(start, end).join('\n')); } catch { /* keep looking */ }
    }
  }
  return null;
}

function runFile(file, args, { timeout = 20_000, env } = {}) {
  return new Promise((resolvePromise, reject) => {
    execFile(file, args, { timeout, env, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        return reject(err);
      }
      resolvePromise(stdout);
    });
  });
}

let gatewayState = { ok: null, checkedAt: 0, error: null };
export const getGatewayState = () => gatewayState;

/** Run an OpenClaw command that prints JSON. Throws UserError with a readable reason. */
export async function runOpenClaw(args, { timeout = 30_000 } = {}) {
  const [file, lead] = resolveCli();
  const env = { ...process.env };
  if (GATEWAY_TOKEN) env.OPENCLAW_GATEWAY_TOKEN = GATEWAY_TOKEN;
  if (process.env.OPENCLAW_DIR && !process.env.OPENCLAW_STATE_DIR) env.OPENCLAW_STATE_DIR = OPENCLAW_DIR;

  let failure;
  try {
    const data = parseGatewayJson(await runFile(file, [...lead, ...args], { timeout, env }));
    if (data === null) failure = 'OpenClaw returned no JSON';
    else if (data.ok === false && data.error) failure = data.error.message || 'OpenClaw reported an error';
    else {
      gatewayState = { ok: true, checkedAt: Date.now(), error: null };
      return data;
    }
  } catch (err) {
    const reported = parseGatewayJson(err.stdout || '')?.error?.message;
    if (reported) failure = reported;
    else if (err.code === 'ENOENT') failure = 'OpenClaw CLI not found. Set OPENCLAW_BIN to its path.';
    else if (err.killed) failure = 'OpenClaw did not answer in time';
    else failure = (err.stderr || '').trim().split(/\r?\n/).pop() || `OpenClaw command failed (exit ${err.code})`;
  }
  gatewayState = { ok: false, checkedAt: Date.now(), error: failure };
  throw new UserError(failure, 502);
}

export function gatewayCall(method, params = {}, options) {
  const args = ['gateway', 'call', method, '--json'];
  if (Object.keys(params).length) args.push('--params', JSON.stringify(params));
  return runOpenClaw(args, options);
}

export const getGatewayHealth = () => cached('health', 5000, () => gatewayCall('health'));
export const getGatewayStatus = () => cached('status', 5000, () => gatewayCall('status'));

// ─── Scheduled Jobs ─────────────────────────────────────

/** All jobs, switched-off ones included (so they can be switched on again). */
export function getCrons() {
  return cached('crons', 5000, async () => {
    const data = await runOpenClaw(['cron', 'list', '--all', '--json']);
    return data.jobs || [];
  });
}

function cronId(id) {
  if (!isValidCronId(id)) throw new UserError('Invalid job id');
  return id;
}

export async function toggleCron(id, enabled) {
  await runOpenClaw(['cron', enabled ? 'enable' : 'disable', cronId(id), '--json']);
  invalidateCache('crons');
}

export async function triggerCron(id) {
  const result = await runOpenClaw(['cron', 'run', cronId(id), '--json']);
  invalidateCache('crons');
  invalidateCache(`cron-runs:${id}`);
  return result;
}

export async function updateCronSchedule(id, schedule) {
  if (!isValidCronExpr(schedule)) throw new UserError('Invalid cron expression: use 5 fields (or 6 with seconds)');
  await runOpenClaw(['cron', 'edit', cronId(id), '--cron', schedule.trim(), '--json']);
  invalidateCache('crons');
}

export function getCronRuns(id, limit = 14) {
  cronId(id);
  return cached(`cron-runs:${id}`, 10_000, () => gatewayCall('cron.runs', { scope: 'job', jobId: id, limit: 200, sortDir: 'desc' }))
    .then((data) => (data.entries || []).slice(0, limit).map((r) => ({
      id: r.runId || `${r.jobId}:${r.ts}`,
      cron_id: r.jobId,
      cron_name: r.jobName || '',
      started_at: r.runAtMs ?? r.ts,
      finished_at: r.ts ?? null,
      status: r.status || 'unknown',
      duration_ms: r.durationMs ?? null,
      error: r.error || null,
      model: r.model || null,
      tokens_used: r.usage?.total_tokens ?? r.usage?.totalTokens ?? null,
    })));
}

// ─── Sessions ───────────────────────────────────────────

export const isSessionRunning = (s) => Boolean(s.hasActiveRun || s.hasActiveSubagentRun || s.status === 'running');

/** Keep only what the dashboard shows; gateway rows are large. */
export function projectSession(s) {
  return {
    key: s.key,
    sessionId: s.sessionId || null,
    agentId: s.agentId || null,
    label: s.label || s.displayName || null,
    channel: s.channel || s.origin?.provider || null,
    chatType: s.chatType || s.kind || null,
    updatedAt: s.updatedAt || null,
    lastActivityAt: s.lastActivityAt || null,
    model: s.model || null,
    provider: s.modelProvider || null,
    status: s.status || null,
    running: isSessionRunning(s),
    totalTokens: s.totalTokens ?? null,
    contextTokens: s.contextTokens ?? null,
  };
}

export function getSessions() {
  return cached('sessions', 5000, async () => {
    const data = await gatewayCall('sessions.list', { limit: 100 });
    return (data.sessions || []).map(projectSession);
  });
}

export async function getSessionMessages(key, limit = 50) {
  if (!isValidSessionKey(key)) throw new UserError('Invalid session key');
  const data = await gatewayCall('sessions.get', { key, limit });
  return data.messages || [];
}

/**
 * Stop every running session and drop messages queued behind it.
 * `recentMs` also covers sessions touched moments ago, which may be queued
 * but not marked as running yet.
 */
export async function abortAllSessions({ recentMs = 2 * 60_000, call = gatewayCall } = {}) {
  const data = await call('sessions.list', { limit: 1000 });
  const now = Date.now();
  const targets = (data.sessions || []).filter((s) => isSessionRunning(s) || (s.updatedAt && now - s.updatedAt < recentMs));
  const result = { checked: (data.sessions || []).length, stopped: [], idle: [], failed: [] };

  const queue = [...targets];
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try {
        const r = await call('sessions.abort', { key: s.key, clearQueued: true });
        (r.status === 'aborted' ? result.stopped : result.idle).push(s.key);
      } catch (err) {
        result.failed.push({ key: s.key, error: err.message });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  invalidateCache('sessions');
  return result;
}

// ─── Usage and Cost ─────────────────────────────────────
// OpenClaw prices its own usage per model, so the dashboard keeps no price list.

export const localDate = (ts = Date.now(), timeZone = TIMEZONE) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ts);

const USAGE_SCOPE = { agentScope: 'all', mode: 'specific', timeZone: TIMEZONE };

export function getUsageToday() {
  const day = localDate();
  return cached(`usage-today:${day}`, 30_000, () =>
    gatewayCall('sessions.usage', { startDate: day, endDate: day, limit: 1, ...USAGE_SCOPE }));
}

export function getUsageDaily(days = 30) {
  return cached(`usage-daily:${days}`, 60_000, () => gatewayCall('usage.cost', { days, ...USAGE_SCOPE }));
}

// ─── Workspace Files ────────────────────────────────────

const TEXT_EXTS = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.toml', '.log', '.csv']);
const SKIP_DIRS = new Set(['.git', '.obsidian', '.openclaw', '.clawhub', 'node_modules', '__pycache__']);
const MAX_FILE_BYTES = 2 * 1024 * 1024;

export function getMemoryFiles(root = WORKSPACE_PATH) {
  const files = [];
  (function scan(dir, prefix) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) scan(full, rel);
      } else if (entry.isFile() && TEXT_EXTS.has(extname(entry.name).toLowerCase())) {
        try {
          const st = statSync(full);
          files.push({ path: rel, name: entry.name, size: st.size, modified: st.mtimeMs });
        } catch { /* removed while scanning */ }
      }
    }
  })(root, '');
  return files;
}

/** Absolute path for a workspace-relative path, or null when it leaves the workspace. */
export function resolveInside(root, filePath) {
  if (typeof filePath !== 'string' || !filePath || filePath.includes('\0')) return null;
  const base = resolve(root);
  const full = resolve(base, filePath);
  return full.startsWith(base + sep) ? full : null;
}

/** Read one text file. Returns null when it doesn't exist. */
export function readMemoryFile(filePath, root = WORKSPACE_PATH) {
  const full = resolveInside(root, filePath);
  if (!full) throw new UserError('That path is outside the workspace', 403);
  if (!TEXT_EXTS.has(extname(full).toLowerCase())) throw new UserError('Only text files can be opened', 403);
  let real;
  try { real = realpathSync(full); } catch { return null; }
  // A link inside the workspace may point anywhere on the disk.
  if (!real.startsWith(realpathSync(resolve(root)) + sep)) throw new UserError('That path is outside the workspace', 403);
  const st = statSync(real);
  if (!st.isFile()) return null;
  if (st.size > MAX_FILE_BYTES) throw new UserError('File is too large to show', 413);
  return readFileSync(real, 'utf-8');
}

// ─── Configuration (read only) ──────────────────────────

/** Pick the few values the Network page shows. Never returns the raw config. */
export function projectConfig(config) {
  const defaults = config.agents?.defaults || {};
  const model = typeof defaults.model === 'string' ? { primary: defaults.model } : defaults.model || {};
  const tts = config.tts || config.messages?.tts || null;
  const search = config.memory?.search || defaults.memorySearch || null;
  return {
    models: { primary: model.primary || null, fallbacks: model.fallbacks || [] },
    providers: Object.entries(config.models?.providers || {}).map(([name, p]) => ({
      name,
      models: (p?.models || []).map((m) => ({ id: m.id, name: m.name })),
    })),
    agent: AGENT,
    tts: tts ? { auto: tts.auto || 'off', provider: tts.provider || null } : null,
    memorySearch: search ? { provider: search.provider || null, model: search.model || null } : null,
  };
}

export function getConfig() {
  let raw;
  try { raw = readFileSync(join(OPENCLAW_DIR, 'openclaw.json'), 'utf-8'); } catch { return null; }
  try {
    return projectConfig(JSON.parse(raw));
  } catch {
    // OpenClaw also accepts comments and trailing commas, which JSON.parse does not.
    return null;
  }
}

// ─── Other Services ─────────────────────────────────────

export function getOpenRouterBalance() {
  return cached('or_balance', 60_000, async () => {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) return null;
    try {
      const res = await fetch('https://openrouter.ai/api/v1/auth/key', {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.data || data;
    } catch {
      return null;
    }
  });
}

export function getProviderHealth() {
  return cached('provider_health', 10_000, async () => {
    const [ollama, speech] = await Promise.all([getOllamaHealth(), getSpeechHealth()]);
    return { ollama, speech, timestamp: Date.now() };
  });
}

async function getOllamaHealth() {
  try {
    const get = (path) => fetch(`${OLLAMA_URL}${path}`, { signal: AbortSignal.timeout(3000) });
    const [tagsRes, psRes] = await Promise.all([get('/api/tags'), get('/api/ps')]);
    const tags = tagsRes.ok ? await tagsRes.json() : null;
    const ps = psRes.ok ? await psRes.json() : null;
    return {
      status: tagsRes.ok ? 'ok' : 'error',
      models: (tags?.models || []).map((m) => ({
        name: m.name,
        size: m.size,
        parameterSize: m.details?.parameter_size,
        quantization: m.details?.quantization_level,
      })),
      running: (ps?.models || []).map((m) => ({ name: m.name, sizeVram: m.size_vram, expiresAt: m.expires_at })),
    };
  } catch {
    return { status: 'unreachable' };
  }
}

async function getSpeechHealth() {
  if (!SPEECH_BASE_URL) return { status: 'disabled' };
  try {
    // Any HTTP answer means the server is up; not every server offers /models.
    await fetch(`${SPEECH_BASE_URL}/models`, { signal: AbortSignal.timeout(3000) });
    return { status: 'ok' };
  } catch {
    return { status: 'unreachable' };
  }
}

export function getTailscaleStatus() {
  return cached('tailscale', 30_000, async () => {
    try {
      return projectTailscale(JSON.parse(await runFile('tailscale', ['status', '--json'], { timeout: 5000 })));
    } catch {
      return null;
    }
  });
}

/** Device names and online state only; the raw status also holds keys and account data. */
export function projectTailscale(raw) {
  const device = (d) => d && {
    HostName: d.HostName, DNSName: d.DNSName, OS: d.OS, Online: d.Online, TailscaleIPs: d.TailscaleIPs, LastSeen: d.LastSeen,
  };
  return {
    BackendState: raw.BackendState,
    Self: device(raw.Self),
    Peer: Object.fromEntries(Object.entries(raw.Peer || {}).map(([k, d]) => [k, device(d)])),
  };
}
