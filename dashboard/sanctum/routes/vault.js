import { Router } from 'express';
import { basename } from 'path';
import * as DB from '../lib/db.js';
import * as OC from '../lib/openclaw.js';
import * as Vault from '../lib/vault.js';
import { sendCsv } from '../lib/csv.js';
import { UserError, asyncRoute, parseIntClamped } from '../lib/validate.js';
import { requireAuth, requireAgentAuth, getClientIp } from '../middleware/auth.js';

const router = Router();

const FOLDER_COLORS = {
  entities: '#52b788',
  projects: '#5390d9',
  areas: '#e8985e',
  memory: '#888888',
  skills: '#c062cb',
  templates: '#666680',
  custom: '#e63946',
  root: '#e63946',
};

const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/** Build a function that finds the note a [[wikilink]] points to. */
export function createLinkResolver(notes) {
  const byStem = new Map();
  const byTitle = new Map();
  const byAlias = new Map();
  const add = (map, key, rel) => { if (!map.has(key)) map.set(key, rel); };
  for (const { rel, title, aliases } of notes) {
    const stem = basename(rel, '.md').toLowerCase();
    add(byStem, stem, rel);
    add(byStem, stem.replace(/-/g, ' '), rel);
    if (title) add(byTitle, title.toLowerCase(), rel);
    for (const a of aliases) add(byAlias, a.toLowerCase(), rel);
  }
  return (link) => {
    const key = link.toLowerCase().trim();
    const names = [key, basename(key, '.md'), key.replace(/^the /, '')];
    for (const name of names) {
      const hit = byStem.get(name) || byStem.get(name.replace(/ /g, '-'));
      if (hit) return hit;
    }
    return byTitle.get(key) || byAlias.get(key) || null;
  };
}

router.get('/vault/graph', requireAgentAuth, asyncRoute(async (req, res) => {
  const excluded = new Set(String(req.query.exclude || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean));
  const notes = [];
  for (const rel of await Vault.listMarkdown()) {
    let content;
    try { content = await Vault.readNote(rel); } catch { continue; }
    const fm = Vault.parseFrontmatter(content);
    notes.push({
      rel, fm, title: Vault.extractFirstHeading(content), aliases: asList(fm.aliases),
      links: Vault.extractWikilinks(content), folder: Vault.topFolder(rel),
    });
  }

  const resolve = createLinkResolver(notes);
  const shown = notes.filter((n) => !excluded.has(n.folder));
  const visible = new Set(shown.map((n) => n.rel));
  const edges = new Map();
  for (const n of shown) {
    for (const link of n.links) {
      const target = resolve(link);
      if (target && target !== n.rel && visible.has(target)) edges.set(`${n.rel}→${target}`, { source: n.rel, target });
    }
  }
  res.json({
    nodes: shown.map((n) => ({
      id: n.rel,
      label: n.title || basename(n.rel, '.md'),
      type: n.fm.type || null,
      tags: asList(n.fm.tags),
      status: n.fm.status || null,
      folder: n.folder,
      color: FOLDER_COLORS[n.folder] || null,
    })),
    edges: [...edges.values()],
  });
}));

router.get('/search', requireAgentAuth, asyncRoute(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) throw new UserError('q parameter required');
  const limit = parseIntClamped(req.query.limit, 20, 1, 50);

  const { tasks, audit } = DB.searchAll(q, limit);
  const vault = [];
  for (const rel of await Vault.listMarkdown()) {
    if (vault.length >= limit) break;
    let content;
    try { content = await Vault.readNote(rel); } catch { continue; }
    const at = content.toLowerCase().indexOf(q.toLowerCase());
    if (at < 0) continue;
    vault.push({
      path: rel,
      snippet: content.slice(Math.max(0, at - 100), at + q.length + 100).replace(/\s+/g, ' '),
      folder: Vault.topFolder(rel),
      _type: 'vault',
    });
  }
  res.json({
    query: q,
    results: { tasks, audit, vault },
    counts: { tasks: tasks.length, audit: audit.length, vault: vault.length },
  });
}));

router.get('/search/semantic', requireAgentAuth, asyncRoute(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) throw new UserError('q parameter required');
  res.json({ query: q, results: await Vault.semanticSearch(q, parseIntClamped(req.query.limit, 5, 1, 20)) });
}));

const REINDEX_COOLDOWN_MS = 10 * 60_000;
let reindex = { running: false, finishedAt: 0, result: null, error: null };

router.get('/vault/reindex', requireAgentAuth, (req, res) => {
  res.json(reindex);
});

// Indexing takes minutes on a large workspace, so it runs in the background.
router.post('/vault/reindex', requireAgentAuth, asyncRoute(async (req, res) => {
  if (reindex.running) throw new UserError('A reindex is already running', 409);
  if (Date.now() - reindex.finishedAt < REINDEX_COOLDOWN_MS) throw new UserError('Reindexed less than 10 minutes ago', 429);
  await Vault.openTable(); // report a missing LanceDB now and not in the background
  await Vault.embed(['test']);

  reindex = { running: true, finishedAt: 0, result: null, error: null };
  DB.audit('vault_reindex', '', 'Started', getClientIp(req));
  Vault.reindexVault()
    .then((result) => { reindex = { running: false, finishedAt: Date.now(), result, error: null }; })
    .catch((err) => {
      reindex = { running: false, finishedAt: 0, result: null, error: err.message };
      console.error(`[vault] Reindex failed: ${err.message}`);
    });
  res.status(202).json({ ok: true, message: 'Reindex started. GET /api/vault/reindex shows the result.' });
}));

router.get('/memory/files', requireAuth, (req, res) => {
  res.json(OC.getMemoryFiles());
});

router.get('/memory/file', requireAuth, (req, res) => {
  const { path } = req.query;
  if (typeof path !== 'string' || !path) throw new UserError('path required');
  const content = OC.readMemoryFile(path);
  if (content === null) throw new UserError('File not found', 404);
  res.json({ path, content });
});

router.get('/audit', requireAuth, (req, res) => {
  res.json(DB.getAuditLog(parseIntClamped(req.query.limit, 100, 1, 1000)));
});

router.get('/audit/export', requireAuth, (req, res) => {
  sendCsv(res, 'audit.csv', ['id', 'timestamp', 'action', 'target', 'detail', 'ip'],
    DB.getAuditLog(10_000).map((r) => [r.id, new Date(r.timestamp).toISOString(), r.action, r.target, r.detail, r.ip]));
});

export default router;
