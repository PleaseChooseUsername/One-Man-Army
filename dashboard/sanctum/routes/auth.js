import { Router } from 'express';
import * as Auth from '../lib/auth.js';
import * as DB from '../lib/db.js';
import { UserError } from '../lib/validate.js';
import { clearCookie, getClientIp, limitGuesses, parseCookie, requireAuth, setCookie } from '../middleware/auth.js';

const router = Router();

router.get('/auth/status', (req, res) => {
  res.json({ authenticated: Auth.validateSession(parseCookie(req)), needsSetup: Auth.needsSetup() });
});

router.post('/auth/setup', limitGuesses(async (req, res, ip) => {
  const { setupToken, username, password } = req.body;
  const result = await Auth.setup({ token: setupToken, username, password, issuer: process.env.TOTP_ISSUER });
  DB.audit('setup', result.username, 'Account created, waiting for authenticator code', ip);
  res.json(result);
}));

router.post('/auth/verify-totp', limitGuesses((req, res, ip) => {
  const { setupToken, code } = req.body;
  const session = Auth.completeSetup({ token: setupToken, code, ip });
  DB.audit('totp_verified', '', 'Setup completed', ip);
  setCookie(req, res, session);
  res.json({ ok: true });
}));

router.post('/auth/login', limitGuesses((req, res, ip) => {
  const { username, password, totpCode } = req.body;
  setCookie(req, res, Auth.login({ username, password, totpCode, ip }));
  res.json({ ok: true });
}));

router.post('/auth/logout', requireAuth, (req, res) => {
  Auth.logout(parseCookie(req));
  DB.audit('logout', '', '', getClientIp(req));
  clearCookie(res);
  res.json({ ok: true });
});

router.post('/auth/change-password', requireAuth, limitGuesses((req, res, ip) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) throw new UserError('currentPassword and newPassword are required');
  Auth.changePassword({ currentPassword, newPassword, sessionToken: parseCookie(req) });
  DB.audit('password_change', '', 'Other sessions were logged out', ip);
  res.json({ ok: true });
}));

export default router;
