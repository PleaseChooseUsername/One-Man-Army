import { Router } from 'express';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as OC from '../lib/openclaw.js';
import * as Vitals from '../lib/vitals.js';
import * as Spend from '../lib/spend.js';
import { DATA_DIR } from '../lib/env.js';
import { requireAuth } from '../middleware/auth.js';
import { UserError, asyncRoute, parseIntClamped } from '../lib/validate.js';

const router = Router();

router.get('/status', requireAuth, asyncRoute(async (req, res) => {
  const [health, status] = await Promise.all([OC.getGatewayHealth(), OC.getGatewayStatus()]);
  res.json({ health, status });
}));

router.get('/vitals', requireAuth, asyncRoute(async (req, res) => {
  res.json(await Vitals.getVitals());
}));

router.get('/health', requireAuth, asyncRoute(async (req, res) => {
  res.json(await OC.getGatewayHealth());
}));

router.get('/config', requireAuth, (req, res) => {
  res.json(OC.getConfig() || { error: 'Config not found' });
});

router.get('/tailscale', requireAuth, asyncRoute(async (req, res) => {
  res.json(await OC.getTailscaleStatus() || { error: 'Tailscale not available' });
}));

router.get('/spend', requireAuth, asyncRoute(async (req, res) => {
  res.json(await Spend.getSpendBreakdown());
}));

router.get('/spend/history', requireAuth, asyncRoute(async (req, res) => {
  const days = parseIntClamped(req.query.days, 30, 1, 365);
  res.json({ buckets: await Spend.getSpendHistory(days), interval: 'day', days });
}));

router.get('/providers/health', requireAuth, asyncRoute(async (req, res) => {
  res.json(await OC.getProviderHealth());
}));

router.get('/openrouter/balance', requireAuth, asyncRoute(async (req, res) => {
  res.json(await OC.getOpenRouterBalance() || { error: 'Unable to fetch balance' });
}));

/** Keep only well-formed entries with web links or workspace paths. */
export function cleanPinnedDocs(list) {
  if (!Array.isArray(list)) throw new UserError('pinned-docs.json must hold a list', 500);
  return list.filter((d) => d && typeof d.title === 'string').slice(0, 50).map((d) => ({
    icon: typeof d.icon === 'string' ? d.icon : '📄',
    title: d.title,
    description: typeof d.description === 'string' ? d.description : '',
    tags: Array.isArray(d.tags) ? d.tags.filter((t) => typeof t === 'string') : [],
    links: (Array.isArray(d.links) ? d.links : []).filter((l) =>
      l && typeof l.label === 'string' && (/^https?:\/\//i.test(l.url || '') || typeof l.path === 'string'))
      .map(({ label, url, path }) => (url ? { label, url } : { label, path })),
  }));
}

// Pinned documents live in data/pinned-docs.json, which git ignores: the links are
// often private. See pinned-docs.example.json for the format.
router.get('/pinned-docs', requireAuth, (req, res) => {
  let raw;
  try {
    raw = readFileSync(join(DATA_DIR, 'pinned-docs.json'), 'utf-8');
  } catch {
    return res.json([]);
  }
  try {
    res.json(cleanPinnedDocs(JSON.parse(raw)));
  } catch (err) {
    throw new UserError(`pinned-docs.json can't be read: ${err.message}`, 500);
  }
});

export default router;
