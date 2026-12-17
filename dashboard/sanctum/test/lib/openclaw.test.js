import { mkdirSync, mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { delimiter, join } from 'path';
import { describe, expect, it } from 'vitest';
import {
  abortAllSessions, gatewayCall, getGatewayState, parseGatewayJson, projectConfig, projectTailscale, resolveCli, resolveInside,
} from '../../lib/openclaw.js';

describe('parseGatewayJson', () => {
  it('reads plain JSON', () => {
    expect(parseGatewayJson('{"ok":true}')).toEqual({ ok: true });
  });

  it('skips log lines around the data', () => {
    expect(parseGatewayJson('[plugins] loaded 3\nwarning: x\n{\n  "jobs": [\n    1\n  ]\n}\nbye')).toEqual({ jobs: [1] });
  });

  it('keeps spaces and line breaks inside strings', () => {
    expect(parseGatewayJson('log\n{"a":"two  spaces\\nand a line"}')).toEqual({ a: 'two  spaces\nand a line' });
  });

  it('returns null without JSON', () => {
    for (const raw of ['', 'nothing', '{broken', undefined]) expect(parseGatewayJson(raw)).toBeNull();
  });
});

describe('resolveCli', () => {
  it('runs scripts with Node and other programs directly', () => {
    expect(resolveCli('/opt/openclaw.mjs', 'linux')).toEqual([process.execPath, ['/opt/openclaw.mjs']]);
    expect(resolveCli('openclaw', 'linux')).toEqual(['openclaw', []]);
  });

  it('finds the script behind the npm wrapper on Windows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'npm-'));
    const entry = join(dir, 'node_modules', 'openclaw', 'openclaw.mjs');
    mkdirSync(join(dir, 'node_modules', 'openclaw'), { recursive: true });
    writeFileSync(entry, '');
    expect(resolveCli('openclaw', 'win32', ['nothing', dir].join(delimiter))).toEqual([process.execPath, [entry]]);
    expect(resolveCli(join(dir, 'openclaw.cmd'), 'win32', '')).toEqual([process.execPath, [entry]]);
  });
});

describe('gatewayCall', () => {
  it('passes on the reason OpenClaw gives', async () => {
    await expect(gatewayCall('no.such.method')).rejects.toThrow('unknown command: no.such.method');
    expect(getGatewayState()).toMatchObject({ ok: false });
    await gatewayCall('health');
    expect(getGatewayState()).toMatchObject({ ok: true, error: null });
  });
});

describe('resolveInside', () => {
  const root = join(tmpdir(), 'ws');
  it('accepts paths in the folder', () => {
    expect(resolveInside(root, 'a/b.md')).toBe(join(root, 'a', 'b.md'));
  });
  it('rejects everything else', () => {
    for (const p of ['', '.', '..', '../x', 'a/../../x', `${root}-other/x`, '\0', null, ['a']]) expect(resolveInside(root, p)).toBeNull();
  });
});

describe('abortAllSessions', () => {
  it('stops running and just-used sessions, and reports failures', async () => {
    const called = [];
    const call = async (method, params) => {
      if (method === 'sessions.list') {
        return { sessions: [{ key: 'run', hasActiveRun: true }, { key: 'recent', updatedAt: Date.now() }, { key: 'old', updatedAt: 1 }, { key: 'bad', status: 'running' }] };
      }
      called.push(params.key);
      if (params.key === 'bad') throw new Error('no answer');
      return { status: params.key === 'run' ? 'aborted' : 'no-active-run' };
    };
    expect(await abortAllSessions({ call })).toEqual({ checked: 4, stopped: ['run'], idle: ['recent'], failed: [{ key: 'bad', error: 'no answer' }] });
    expect(called.sort()).toEqual(['bad', 'recent', 'run']);
  });
});

describe('what leaves the server', () => {
  it('config never includes keys or tokens', () => {
    const out = projectConfig({
      agents: { defaults: { model: { primary: 'anthropic/claude-opus-5-5', fallbacks: ['anthropic/claude-sonnet-5-5'] } } },
      models: { providers: { x: { apiKey: 'test-secret', models: [{ id: 'm', name: 'M' }] } } },
      gateway: { auth: { token: 'test-secret' } },
      tts: { auto: 'inbound', provider: 'microsoft' },
      memory: { search: { provider: 'ollama', model: 'nomic-embed-text' } },
    });
    expect(JSON.stringify(out)).not.toContain('test-secret');
    expect(out).toMatchObject({ tts: { auto: 'inbound' }, memorySearch: { provider: 'ollama' }, models: { primary: 'anthropic/claude-opus-5-5' } });
  });

  it('Tailscale status has no keys or accounts', () => {
    const out = projectTailscale({ Self: { HostName: 'a', PublicKey: 'key' }, Peer: { k1: { HostName: 'b', Online: true, PublicKey: 'key' } }, User: { 1: { LoginName: 'me' } } });
    expect(JSON.stringify(out)).not.toMatch(/PublicKey|LoginName/);
    expect(out.Peer.k1.HostName).toBe('b');
  });
});
