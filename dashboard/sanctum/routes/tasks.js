import { Router } from 'express';
import { randomBytes } from 'crypto';
import * as DB from '../lib/db.js';
import * as SSE from '../lib/sse.js';
import { sendCsv } from '../lib/csv.js';
import { UserError } from '../lib/validate.js';
import { requireAuth, getClientIp } from '../middleware/auth.js';

const router = Router();

const isoDate = (ms) => (ms ? new Date(ms).toISOString() : '');

router.get('/tasks', requireAuth, (req, res) => {
  res.json(DB.getTasks());
});

router.get('/tasks/export', requireAuth, (req, res) => {
  const tagList = (raw) => { try { return JSON.parse(raw || '[]').join(';'); } catch { return ''; } };
  sendCsv(res, 'tasks.csv',
    ['id', 'title', 'status', 'priority', 'assignee', 'created_at', 'updated_at', 'tags'],
    DB.getTasks().map((t) => [t.id, t.title, t.status, t.priority, t.assignee, isoDate(t.created_at), isoDate(t.updated_at), tagList(t.tags)]));
});

router.post('/tasks/bulk', requireAuth, (req, res) => {
  const { ids, action, fields } = req.body;
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every((id) => typeof id === 'string')) {
    throw new UserError('ids must be a list of 1 to 500 task ids');
  }
  if (!['move', 'priority', 'delete'].includes(action)) throw new UserError('action must be one of: move, priority, delete');
  const result = DB.bulkUpdateTasks(ids, action, fields || {});
  DB.audit('task_bulk', ids.join(','), `${action}: ${JSON.stringify(fields || {})}`, getClientIp(req));
  SSE.broadcast('task.update', { action: 'bulk', ids, bulkAction: action });
  res.json({ ok: true, ...result });
});

router.post('/tasks', requireAuth, (req, res) => {
  const id = randomBytes(8).toString('hex');
  DB.createTask({ ...req.body, id, origin: req.body.origin || 'dashboard' });
  const task = DB.getTask(id);
  DB.audit('task_create', id, task.title, getClientIp(req));
  SSE.broadcast('task.update', { action: 'created', task });
  res.json(task);
});

router.put('/tasks/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const before = DB.getTask(id);
  if (!before) throw new UserError('Task not found', 404);
  const { status, ...fields } = req.body;
  DB.updateTask(id, fields);
  // Goes through the transition so start and finish times and the history are kept.
  if (status !== undefined && status !== before.status) DB.transitionTaskStatus(id, status, 'dashboard');
  const task = DB.getTask(id);
  DB.audit('task_update', id, JSON.stringify(req.body), getClientIp(req));
  SSE.broadcast('task.update', { action: 'updated', task });
  res.json(task);
});

router.delete('/tasks/:id', requireAuth, (req, res) => {
  DB.deleteTask(req.params.id);
  DB.audit('task_delete', req.params.id, '', getClientIp(req));
  SSE.broadcast('task.update', { action: 'deleted', id: req.params.id });
  res.json({ ok: true });
});

export default router;
