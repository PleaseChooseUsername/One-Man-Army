import { Router } from 'express';
import * as DB from '../lib/db.js';
import { requireAuth, getClientIp } from '../middleware/auth.js';

const router = Router();

router.get('/alerts', requireAuth, (req, res) => {
  res.json(DB.getActiveAlerts());
});

router.post('/alerts/:id/ack', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || !DB.acknowledgeAlert(id)) return res.status(404).json({ error: 'Alert not found' });
  DB.audit('alert_ack', String(id), '', getClientIp(req));
  res.json({ ok: true });
});

export default router;
