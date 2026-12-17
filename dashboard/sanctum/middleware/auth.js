import * as Auth from '../lib/auth.js';
import * as DB from '../lib/db.js';
import { GATEWAY_TOKEN } from '../lib/env.js';

const COOKIE = 'sanctum_session';
const RATE_WINDOW = 60_000;

const rateBuckets = new Map(); // ip -> { count, resetAt }
const loginFailures = Auth.createFailureLimiter();
const agentFailures = Auth.createFailureLimiter();

/**
 * The caller's address. Express only looks at X-Forwarded-For when
 * SANCTUM_TRUST_PROXY says the proxy in front can be trusted, so a caller
 * can't invent a new address for each guess.
 */
export const getClientIp = (req) => req.ip || req.socket.remoteAddress || '';

const isLoopback = (ip) => ip === '::1' || /^(::ffff:)?127\./.test(ip);

export function readSessionCookie(header = '') {
  return header.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})(?:;|$)`))?.[1] || null;
}

export const parseCookie = (req) => readSessionCookie(req.headers.cookie);

export function rateLimitMiddleware(max, windowMs = RATE_WINDOW) {
  return (req, res, next) => {
    const ip = getClientIp(req);
    const now = Date.now();
    let b = rateBuckets.get(ip);
    if (!b || now > b.resetAt) {
      b = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(ip, b);
    }
    b.count++;
    if (b.count > max) {
      res.setHeader('Retry-After', Math.ceil((b.resetAt - now) / 1000));
      return res.status(429).json({ error: 'Too many requests' });
    }
    next();
  };
}

/** Guard for login, setup and password routes: 10 failures lock the address for 15 minutes. */
export function limitGuesses(handler) {
  return async (req, res, next) => {
    const ip = getClientIp(req);
    const wait = loginFailures.retryAfter(ip);
    if (wait) {
      res.setHeader('Retry-After', wait);
      return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(wait / 60)} min.`, retryAfter: wait });
    }
    try {
      await handler(req, res, ip);
      loginFailures.clear(ip);
    } catch (err) {
      if ((err.status === 401 || err.status === 403) && loginFailures.fail(ip)) {
        DB.audit('LOGIN_LOCKED', ip, 'Too many failed attempts', ip);
        console.warn('[security] Login locked for 15 min:', ip);
      }
      next(err);
    }
  };
}

export function requireAuth(req, res, next) {
  if (Auth.validateSession(parseCookie(req))) return next();
  res.status(401).json({ error: 'Unauthorized' });
}

/** Agents send the gateway token as a Bearer token. The dashboard's own session works too. */
export function requireAgentAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return requireAuth(req, res, next);

  const ip = getClientIp(req);
  const wait = agentFailures.retryAfter(ip);
  if (wait) {
    res.setHeader('Retry-After', wait);
    return res.status(429).json({ error: 'Too many failed attempts', retryAfter: wait });
  }
  if (GATEWAY_TOKEN && Auth.safeEqual(header.slice(7), GATEWAY_TOKEN)) return next();
  // A misconfigured local script must not lock out the other agents on this machine.
  if (!isLoopback(ip)) agentFailures.fail(ip);
  res.status(401).json({ error: 'Unauthorized' });
}

export function setCookie(req, res, token) {
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${8 * 60 * 60}${secure}`);
}

export function clearCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
}

// Drop expired entries so the maps don't grow. unref: don't keep the process alive.
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets) if (now > v.resetAt) rateBuckets.delete(k);
  loginFailures.prune();
  agentFailures.prune();
}, 10 * 60_000).unref();
