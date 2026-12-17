import { Router } from 'express';
import * as OC from '../lib/openclaw.js';
import * as DB from '../lib/db.js';
import { UserError, asyncRoute, parseIntClamped } from '../lib/validate.js';
import { requireAuth, getClientIp } from '../middleware/auth.js';

const router = Router();

router.get('/crons', requireAuth, asyncRoute(async (req, res) => {
  res.json(await OC.getCrons());
}));

router.post('/crons/:id/toggle', requireAuth, asyncRoute(async (req, res) => {
  const { enabled } = req.body;
  if (typeof enabled !== 'boolean') throw new UserError('enabled must be true or false');
  await OC.toggleCron(req.params.id, enabled);
  DB.audit('cron_toggle', req.params.id, `Set enabled=${enabled}`, getClientIp(req));
  res.json({ ok: true });
}));

router.get('/crons/:id/history', requireAuth, asyncRoute(async (req, res) => {
  res.json(await OC.getCronRuns(req.params.id, parseIntClamped(req.query.limit, 14, 1, 200)));
}));

router.post('/crons/:id/run', requireAuth, asyncRoute(async (req, res) => {
  const { runId } = await OC.triggerCron(req.params.id);
  DB.audit('cron_run', req.params.id, 'Manual trigger', getClientIp(req));
  res.json({ ok: true, runId });
}));

router.post('/crons/:id/schedule', requireAuth, asyncRoute(async (req, res) => {
  const { schedule } = req.body;
  await OC.updateCronSchedule(req.params.id, schedule);
  DB.audit('cron_schedule', req.params.id, `Schedule set to: ${schedule.trim()}`, getClientIp(req));
  res.json({ ok: true });
}));

export default router;
