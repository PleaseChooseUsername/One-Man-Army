import { existsSync, readFileSync, writeFileSync } from 'fs';
import { authenticator } from 'otplib';

export function client(base) {
  return async (method, path, { body, cookie, headers = {} } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text, headers: res.headers, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
  };
}

export async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

export const USER = { username: 'admin', password: 'correct-horse-battery' };

/** Run the whole first-time setup. Returns the session cookie and the TOTP secret. */
export async function completeSetup(request) {
  const setupToken = 'test-setup-token';
  const { json } = await request('POST', '/api/auth/setup', { body: { setupToken, ...USER } });
  const code = authenticator.generate(json.totpSecret);
  const { cookie } = await request('POST', '/api/auth/verify-totp', { body: { setupToken, code } });
  return { cookie, secret: json.totpSecret };
}

/** Commands the fake OpenClaw received since the last call. */
export function takeCalls() {
  const file = process.env.FAKE_OPENCLAW_LOG;
  if (!existsSync(file)) return [];
  const calls = readFileSync(file, 'utf-8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  writeFileSync(file, '');
  return calls;
}
