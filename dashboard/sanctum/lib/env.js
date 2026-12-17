// ─── Environment ────────────────────────────────────────
// Imported first by everything that needs configuration. ES module imports are
// evaluated before the importing file runs, so `.env` has to be loaded here and
// not in server.js: otherwise other modules read process.env too early.

import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Parse KEY=value lines. Matching surrounding quotes are removed, as systemd does. */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).replace(/^export\s+/, '').trim();
    let val = trimmed.slice(eq + 1).trim();
    const quoted = val.match(/^(["'])(.*)\1$/);
    if (quoted) val = quoted[2];
    out[key] = val;
  }
  return out;
}

const envFile = process.env.SANCTUM_ENV_FILE || join(ROOT, '.env');
if (existsSync(envFile)) {
  for (const [key, val] of Object.entries(parseEnv(readFileSync(envFile, 'utf-8')))) {
    if (process.env[key] === undefined || process.env[key] === '') process.env[key] = val;
  }
}

const env = process.env;

const expandHome = (p) => (p.startsWith('~') ? join(homedir(), p.slice(1)) : p);

export const OPENCLAW_DIR = resolve(expandHome(env.OPENCLAW_DIR || env.OPENCLAW_STATE_DIR || join(homedir(), '.openclaw')));
export const WORKSPACE_PATH = resolve(expandHome(env.OPENCLAW_WORKSPACE || join(OPENCLAW_DIR, 'workspace')));
export const LANCEDB_PATH = resolve(expandHome(env.LANCEDB_PATH || join(OPENCLAW_DIR, 'memory', 'lancedb')));
export const DATA_DIR = resolve(expandHome(env.SANCTUM_DATA_DIR || join(ROOT, 'data')));
export const AGENT = env.OPENCLAW_AGENT || 'main';
export const GATEWAY_TOKEN = env.OPENCLAW_GATEWAY_TOKEN || '';

export const OLLAMA_URL = (env.OLLAMA_URL || 'http://localhost:11434').replace(/\/+$/, '');
export const EMBED_MODEL = env.EMBED_MODEL || 'nomic-embed-text';

// OpenAI-compatible speech server (optional). Voice calls stay off until it is set.
export const SPEECH_BASE_URL = (env.SPEECH_BASE_URL || env.OPENAI_TTS_BASE_URL || '').replace(/\/+$/, '');

export const TIMEZONE = (() => {
  const wanted = env.DISPLAY_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: wanted });
    return wanted;
  } catch {
    console.warn(`[env] DISPLAY_TIMEZONE "${wanted}" is not a valid time zone, using UTC`);
    return 'UTC';
  }
})();
