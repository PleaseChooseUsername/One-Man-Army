// Runs before each test file: its own empty database, workspace and fake OpenClaw.
import { mkdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { afterAll } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'sanctum-test-'));
mkdirSync(join(dir, 'openclaw', 'workspace'), { recursive: true });

Object.assign(process.env, {
  SANCTUM_ENV_FILE: join(dir, 'no.env'),
  SANCTUM_DATA_DIR: join(dir, 'data'),
  SANCTUM_SETUP_TOKEN: 'test-setup-token',
  SANCTUM_TRUST_PROXY: '',
  OPENCLAW_DIR: join(dir, 'openclaw'),
  OPENCLAW_WORKSPACE: '',
  OPENCLAW_GATEWAY_TOKEN: 'test-gateway-token',
  OPENCLAW_BIN: fileURLToPath(new URL('./fixtures/fake-openclaw.mjs', import.meta.url)),
  FAKE_OPENCLAW_LOG: join(dir, 'calls.jsonl'),
  DISPLAY_TIMEZONE: 'UTC',
  SPEECH_BASE_URL: '',
  OPENAI_TTS_BASE_URL: '',
  TITHE_CAP_USD: '',
});

afterAll(() => {
  // SQLite keeps its file open until the process ends, which Windows won't let us delete.
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* cleaned up by the system */ }
});
