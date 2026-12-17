import { Router } from 'express';
import * as DB from '../lib/db.js';
import * as SSE from '../lib/sse.js';
import { getDailyCap } from '../lib/spend.js';
import { UserError } from '../lib/validate.js';
import { requireAuth, getClientIp } from '../middleware/auth.js';

const router = Router();

const VALID = {
  privacyMode: (v) => v === 'true' || v === 'false',
  neutralTheme: (v) => v === 'true' || v === 'false',
  titheCap: (v) => /^\d{1,6}(\.\d{1,2})?$/.test(v),
};

router.get('/settings', requireAuth, (req, res) => {
  const settings = Object.fromEntries(Object.keys(VALID).map((k) => [k, DB.getSetting(k)]));
  res.json({ ...settings, titheCap: String(getDailyCap()) });
});

router.put('/settings/:key', requireAuth, (req, res) => {
  const { key } = req.params;
  if (!Object.hasOwn(VALID, key)) throw new UserError('Unknown setting');
  const value = String(req.body.value ?? '');
  if (!VALID[key](value)) throw new UserError(`Invalid value for ${key}`);
  DB.upsertSetting(key, value);
  DB.audit('setting_change', key, value, getClientIp(req));
  SSE.broadcast('setting.update', { key, value });
  res.json({ ok: true });
});

export default router;
