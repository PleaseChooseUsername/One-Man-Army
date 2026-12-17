import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { authenticator } from 'otplib';
import { createApp } from '../app.js';
import * as DB from '../lib/db.js';
import { createFailureLimiter, hashPassword, verifyPassword, safeEqual } from '../lib/auth.js';
import { USER, client, listen } from './helpers.js';

let server, request;
beforeAll(async () => {
  const started = await listen(createApp({ rateLimit: 10_000 }));
  server = started.server;
  request = client(started.base);
});
afterAll(() => { vi.useRealTimers(); server.close(); });

const setupToken = 'test-setup-token';

describe('first-time setup and login', () => {
  let secret;
  let cookie;
  // Each code works once, so the tests move the clock to get a fresh one.
  const nextCode = () => {
    vi.setSystemTime(Date.now() + 60_000);
    return authenticator.generate(secret);
  };

  it('refuses setup without the setup token', async () => {
    const r = await request('POST', '/api/auth/setup', { body: USER });
    expect(r.status).toBe(401);
    expect(DB.getCredentials()).toBeUndefined();
  });

  it('refuses weak or malformed credentials', async () => {
    for (const bad of [{ username: 'a', password: USER.password }, { username: 'admin', password: 'short' }, { username: { a: 1 }, password: ['x'] }]) {
      expect((await request('POST', '/api/auth/setup', { body: { setupToken, ...bad } })).status).toBe(400);
    }
  });

  it('creates the account but does not open a session yet', async () => {
    const r = await request('POST', '/api/auth/setup', { body: { setupToken, ...USER } });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toBeNull();
    secret = r.json.totpSecret;
  });

  it('does not allow login before the authenticator app is confirmed', async () => {
    expect((await request('POST', '/api/auth/login', { body: USER })).status).toBe(409);
  });

  it('lets unfinished setup be started again', async () => {
    const r = await request('POST', '/api/auth/setup', { body: { setupToken, ...USER } });
    expect(r.status).toBe(200);
    expect(r.json.totpSecret).not.toBe(secret);
    secret = r.json.totpSecret;
  });

  it('needs the setup token and a right code to finish', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const code = nextCode();
    expect((await request('POST', '/api/auth/verify-totp', { body: { code } })).status).toBe(401);
    expect((await request('POST', '/api/auth/verify-totp', { body: { setupToken, code: 'abc' } })).status).toBe(401);
    const r = await request('POST', '/api/auth/verify-totp', { body: { setupToken, code } });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Strict/);
    cookie = r.cookie;
  });

  it('closes setup afterwards, even with the token and a valid code', async () => {
    const code = nextCode();
    const verify = await request('POST', '/api/auth/verify-totp', { body: { setupToken, code } });
    expect(verify.status).toBe(409);
    expect(verify.headers.get('set-cookie')).toBeNull();
    expect((await request('POST', '/api/auth/setup', { body: { setupToken, ...USER } })).status).toBe(409);
  });

  it('logs in with the right username, password and code only', async () => {
    const login = (b) => request('POST', '/api/auth/login', { body: { ...USER, totpCode: authenticator.generate(secret), ...b } });
    nextCode();
    expect((await login({ totpCode: undefined })).status).toBe(401);
    expect((await login({ password: 'wrong-password' })).status).toBe(401);
    expect((await login({ username: 'ädmin' })).status).toBe(401);
    expect((await login({ username: 42, password: null })).status).toBe(401);
    expect((await login({})).status).toBe(200);
  });

  it('accepts each code only once', async () => {
    const body = { ...USER, totpCode: nextCode() };
    expect((await request('POST', '/api/auth/login', { body })).status).toBe(200);
    expect((await request('POST', '/api/auth/login', { body })).status).toBe(401);
  });

  it('stores only a hash of the session token', () => {
    const stored = DB.default.prepare('SELECT token FROM sessions').all().map((r) => r.token);
    expect(stored.length).toBeGreaterThan(0);
    expect(stored).not.toContain(cookie.split('=')[1]);
  });

  it('logs out other sessions when the password changes', async () => {
    const other = (await request('POST', '/api/auth/login', { body: { ...USER, totpCode: nextCode() } })).cookie;
    const wrong = await request('POST', '/api/auth/change-password', { cookie, body: { currentPassword: 'nope', newPassword: 'another-long-password' } });
    expect(wrong.status).toBe(403);
    const r = await request('POST', '/api/auth/change-password', { cookie, body: { currentPassword: USER.password, newPassword: 'another-long-password' } });
    expect(r.status).toBe(200);
    expect((await request('GET', '/api/tasks', { cookie })).status).toBe(200);
    expect((await request('GET', '/api/tasks', { cookie: other })).status).toBe(401);
  });

  it('ends the session on logout', async () => {
    await request('POST', '/api/auth/logout', { cookie });
    expect((await request('GET', '/api/tasks', { cookie })).status).toBe(401);
  });

  it('locks after 10 wrong guesses, whatever X-Forwarded-For says', async () => {
    const statuses = [];
    for (let i = 0; i < 15; i++) {
      const r = await request('POST', '/api/auth/login', { body: { ...USER, totpCode: '000000' }, headers: { 'X-Forwarded-For': `10.0.0.${i}` } });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 5)).toEqual(Array(5).fill(401));
    expect(statuses.at(-1)).toBe(429);
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect((await request('POST', '/api/auth/login', { body: USER })).status).toBe(401);
  });
});

describe('helpers', () => {
  it('limits failures per key and unlocks later', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const l = createFailureLimiter({ max: 3, windowMs: 1000, lockMs: 5000 });
    expect([l.fail('a'), l.fail('a'), l.fail('a')]).toEqual([false, false, true]);
    expect(l.retryAfter('a')).toBe(5);
    expect(l.retryAfter('b')).toBe(0);
    vi.setSystemTime(Date.now() + 5001);
    expect(l.retryAfter('a')).toBe(0);
    expect(l.fail('a')).toBe(false);
  });

  it('checks passwords hashed with an older cost', () => {
    const old = hashPassword('secret-password', 1000);
    expect(verifyPassword('secret-password', old.hash, old.salt, 1000)).toBe(true);
    expect(verifyPassword('secret-password', old.hash, old.salt, 2000)).toBe(false);
  });

  it('compares values of any type safely', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual(undefined, undefined)).toBe(false);
  });
});
