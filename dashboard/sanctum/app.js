import './lib/env.js';
import express from 'express';
import { randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

import * as Auth from './lib/auth.js';
import * as SSE from './lib/sse.js';
import { ROOT } from './lib/env.js';
import { UserError } from './lib/validate.js';
import { rateLimitMiddleware, parseCookie, requireAuth } from './middleware/auth.js';

import authRoutes from './routes/auth.js';
import systemRoutes from './routes/system.js';
import sessionRoutes from './routes/sessions.js';
import cronRoutes from './routes/crons.js';
import taskRoutes from './routes/tasks.js';
import agentRoutes from './routes/agent.js';
import alertRoutes from './routes/alerts.js';
import settingRoutes from './routes/settings.js';
import vaultRoutes from './routes/vault.js';
import voiceRoutes from './routes/voice.js';

const PUBLIC = join(ROOT, 'public');
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8'));

/** SANCTUM_TRUST_PROXY: empty, "loopback", a number of hops, or a list of addresses. */
export function trustProxySetting(raw) {
  if (!raw || raw === 'false' || raw === '0') return false;
  if (/^\d+$/.test(raw)) return Number(raw);
  // "true" would believe any X-Forwarded-For header, so it is not offered.
  return raw === 'true' ? 'loopback' : raw;
}

export function createApp({ rateLimit = 120 } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxySetting(process.env.SANCTUM_TRUST_PROXY));

  // ─── Security Headers ─────────────────────────────────

  app.use((req, res, next) => {
    const nonce = randomBytes(16).toString('base64');
    res.locals.nonce = nonce;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', [
      `default-src 'self'`,
      `script-src 'self' 'nonce-${nonce}'`,
      `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`,
      `font-src 'self' https://fonts.gstatic.com`,
      `img-src 'self' data:`,
      `media-src 'self' data: blob:`,
      `connect-src 'self'`,
      `object-src 'none'`,
      `base-uri 'none'`,
      `form-action 'self'`,
      `frame-ancestors 'none'`,
    ].join('; '));
    if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=(self), usb=(), payment=()');
    next();
  });

  app.use('/api/', rateLimitMiddleware(rateLimit), (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  // ─── Page and Static Files ────────────────────────────

  app.get(['/', '/index.html'], (req, res) => {
    const html = readFileSync(join(PUBLIC, 'index.html'), 'utf-8').replaceAll('{{NONCE}}', res.locals.nonce);
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(html);
  });
  app.use(express.static(PUBLIC, { index: false }));

  // ─── API ──────────────────────────────────────────────

  // Open to anyone, for deploy checks. Says nothing about the system behind it.
  app.get('/health', (req, res) => {
    res.json({ ok: true, version });
  });

  app.get('/api/events', requireAuth, (req, res) => {
    SSE.addClient(res, () => Auth.isSessionActive(parseCookie(req)));
  });

  for (const routes of [
    authRoutes, systemRoutes, sessionRoutes, cronRoutes, taskRoutes,
    agentRoutes, alertRoutes, settingRoutes, vaultRoutes, voiceRoutes,
  ]) app.use('/api', routes);

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // ─── Errors ───────────────────────────────────────────
  // Only errors meant for the user show their message; the rest go to the log.

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status || err.statusCode || 500;
    if (status >= 500 && !(err instanceof UserError)) console.error(`[${req.method} ${req.path}]`, err);
    let message = 'Internal error';
    if (err instanceof UserError) message = err.message;
    else if (status === 400) message = 'Invalid request';
    else if (status === 413) message = 'Request is too large';
    res.status(status).json({ error: message });
  });

  return app;
}
