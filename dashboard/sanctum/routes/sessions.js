import { Router } from 'express';
import * as OC from '../lib/openclaw.js';
import * as DB from '../lib/db.js';
import { raiseAlert } from '../lib/alerts.js';
import { asyncRoute, parseIntClamped } from '../lib/validate.js';
import { requireAuth, getClientIp } from '../middleware/auth.js';

const router = Router();

router.get('/sessions', requireAuth, asyncRoute(async (req, res) => {
  res.json(await OC.getSessions());
}));

// :id is the session key, for example agent:main:main
router.get('/sessions/:id/log', requireAuth, asyncRoute(async (req, res) => {
  res.json(await OC.getSessionMessages(req.params.id, parseIntClamped(req.query.last, 50, 1, 500)));
}));

/** Stop everything the agents are doing right now. Scheduled jobs stay switched on. */
router.post('/kill-all', requireAuth, asyncRoute(async (req, res) => {
  const reason = String(req.body.reason || 'No reason given').slice(0, 500);
  DB.audit('KILL_ALL', '', reason, getClientIp(req));
  const { stopped, failed } = await OC.abortAllSessions();
  const message = `Kill all: ${stopped.length} running session${stopped.length === 1 ? '' : 's'} stopped` +
    (failed.length ? `, ${failed.length} could not be stopped` : '');
  raiseAlert('KILL_ALL', message);
  DB.audit('KILL_ALL_RESULT', '', JSON.stringify({ stopped, failed }), getClientIp(req));
  res.status(failed.length ? 502 : 200).json({ ok: !failed.length, message, stopped, failed, ...(failed.length && { error: message }) });
}));

export default router;
