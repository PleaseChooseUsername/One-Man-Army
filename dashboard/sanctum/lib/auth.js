import { createHash, pbkdf2Sync, randomBytes, timingSafeEqual } from 'crypto';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import * as DB from './db.js';
import { UserError } from './validate.js';

const PBKDF2_ITERATIONS = 210_000;
const PBKDF2_KEYLEN = 64;
const PBKDF2_DIGEST = 'sha512';
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 1024;

// Accept the previous and next code too: phone and server clocks drift.
const totp = authenticator.clone({ window: 1 });

/** Compare two values in constant time, whatever their type or length. */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const digest = (v) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(a), digest(b));
}

// ─── Rate Limiting ──────────────────────────────────────

/** Lock a key after `max` failures inside `windowMs`. */
export function createFailureLimiter({ max = 10, windowMs = 15 * 60_000, lockMs = 15 * 60_000 } = {}) {
  const entries = new Map(); // key -> { count, since, lockedUntil }
  return {
    /** Seconds until the key may try again, or 0. */
    retryAfter(key) {
      const until = entries.get(key)?.lockedUntil || 0;
      return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
    },
    /** Record a failure. Returns true when this one caused the lock. */
    fail(key) {
      const now = Date.now();
      let e = entries.get(key);
      if (!e || now - e.since > windowMs || (e.lockedUntil && e.lockedUntil <= now)) e = { count: 0, since: now, lockedUntil: 0 };
      e.count++;
      const locks = e.count >= max && !e.lockedUntil;
      if (locks) e.lockedUntil = now + lockMs;
      entries.set(key, e);
      return locks;
    },
    clear(key) { entries.delete(key); },
    prune() {
      const now = Date.now();
      for (const [k, e] of entries) if (now - e.since > windowMs && e.lockedUntil <= now) entries.delete(k);
    },
  };
}

// ─── Password Hashing ───────────────────────────────────

export function hashPassword(password, iterations = PBKDF2_ITERATIONS) {
  const salt = randomBytes(32).toString('hex');
  const hash = pbkdf2Sync(password, salt, iterations, PBKDF2_KEYLEN, PBKDF2_DIGEST).toString('hex');
  return { hash, salt, iterations };
}

export function verifyPassword(password, hash, salt, iterations = PBKDF2_ITERATIONS) {
  if (typeof password !== 'string' || password.length > MAX_PASSWORD) return false;
  const derived = pbkdf2Sync(password, salt, iterations, PBKDF2_KEYLEN, PBKDF2_DIGEST);
  const expected = Buffer.from(hash, 'hex');
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

function checkNewPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw new UserError(`Password must be at least ${MIN_PASSWORD} characters`);
  if (password.length > MAX_PASSWORD) throw new UserError('Password is too long');
}

// ─── One-time Codes ─────────────────────────────────────

let lastUsedStep = 0;

/** Check a code. Each code works once, so a code seen by someone else is useless. */
export function verifyTotp(secret, code) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return false;
  const delta = totp.checkDelta(code, secret);
  if (delta === null) return false;
  const step = Math.floor(Date.now() / 30_000) + delta;
  if (step <= lastUsedStep) return false;
  lastUsedStep = step;
  return true;
}

// ─── First-time Setup ───────────────────────────────────
// Whoever finishes setup owns the dashboard, so setup asks for a token that only
// someone with access to the server's console or environment can read.

let setupToken = null;

/** Setup is open until an account exists and its authenticator app was confirmed. */
export function needsSetup() {
  return !DB.getCredentials()?.totp_verified;
}

export function getSetupToken() {
  if (!needsSetup()) return null;
  setupToken ||= process.env.SANCTUM_SETUP_TOKEN || randomBytes(16).toString('hex');
  return setupToken;
}

function requireSetup(token) {
  if (!needsSetup()) throw new UserError('Already configured', 409);
  if (!safeEqual(token, getSetupToken())) throw new UserError('Wrong setup token. It is printed in the server log.', 401);
}

export async function setup({ token, username, password, issuer }) {
  requireSetup(token);
  if (typeof username !== 'string' || username.trim().length < 2 || username.length > 100) throw new UserError('Username must be 2 to 100 characters');
  checkNewPassword(password);

  const name = username.trim();
  const { hash, salt, iterations } = hashPassword(password);
  const secret = authenticator.generateSecret(20);
  const uri = authenticator.keyuri(name, issuer || 'Mission Control', secret);
  const qrCode = await QRCode.toDataURL(uri);
  DB.setCredentials({ username: name, passwordHash: hash, salt, iterations, totpSecret: secret, totpVerified: false });
  return { username: name, totpSecret: secret, totpUri: uri, qrCode };
}

/** Finish setup: confirm the authenticator app works, then open a session. */
export function completeSetup({ token, code, ip }) {
  requireSetup(token);
  const creds = DB.getCredentials();
  if (!creds?.totp_secret) throw new UserError('Create the account first');
  if (!verifyTotp(creds.totp_secret, code)) throw new UserError('Invalid code', 401);
  saveCredentials(creds, { totpVerified: true });
  setupToken = null;
  return openSession(creds.username, ip);
}

function saveCredentials(creds, changes) {
  DB.setCredentials({
    username: creds.username,
    passwordHash: creds.password_hash,
    salt: creds.salt,
    iterations: creds.iterations,
    totpSecret: creds.totp_secret,
    totpVerified: creds.totp_verified,
    ...changes,
  });
}

// ─── Login and Sessions ─────────────────────────────────

function openSession(username, ip) {
  const token = randomBytes(32).toString('hex');
  DB.createSession(token, ip);
  DB.audit('login', username, `Login from ${ip}`, ip);
  return token;
}

export function login({ username, password, totpCode, ip }) {
  const creds = DB.getCredentials();
  if (!creds?.totp_verified) throw new UserError('Setup is not finished', 409);

  // Check both, so the answer takes equally long when the username is wrong.
  const nameOk = safeEqual(username, creds.username);
  const passwordOk = verifyPassword(password, creds.password_hash, creds.salt, creds.iterations);
  if (!nameOk || !passwordOk || !verifyTotp(creds.totp_secret, totpCode)) {
    throw new UserError('Wrong username, password or code', 401);
  }
  return openSession(creds.username, ip);
}

export function validateSession(token) {
  if (!token || !DB.getSession(token)) return false;
  DB.renewSession(token);
  return true;
}

/** Like validateSession, but doesn't extend the session: an open tab alone isn't activity. */
export const isSessionActive = (token) => Boolean(token && DB.getSession(token));

export function logout(token) {
  DB.deleteSession(token);
}

/** Change the password and log out every other session. */
export function changePassword({ currentPassword, newPassword, sessionToken }) {
  const creds = DB.getCredentials();
  if (!creds) throw new UserError('Not configured', 409);
  if (!verifyPassword(currentPassword, creds.password_hash, creds.salt, creds.iterations)) throw new UserError('Current password incorrect', 403);
  checkNewPassword(newPassword);
  const { hash, salt, iterations } = hashPassword(newPassword);
  saveCredentials(creds, { passwordHash: hash, salt, iterations });
  DB.deleteAllSessions(sessionToken);
}
