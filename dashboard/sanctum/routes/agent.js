import { Router } from 'express';
import { randomBytes } from 'crypto';
import * as DB from '../lib/db.js';
import * as SSE from '../lib/sse.js';
import { UserError } from '../lib/validate.js';
import { requireAgentAuth, getClientIp } from '../middleware/auth.js';

const router = Router();

const findTask = (id) => {
  const task = DB.getTask(id);
  if (!task) throw new UserError('Task not found', 404);
  return task;
};

function sendUpdated(res, id) {
  const task = DB.getTask(id);
  SSE.broadcast('task.update', { action: 'updated', task });
  res.json(task);
}

// Create a task, or return the existing one with the same originRef (safe to repeat)
router.post('/agent/tasks', requireAgentAuth, (req, res) => {
  const body = req.body;
  if (body.originRef) {
    const existing = DB.findTaskByOriginRef(String(body.originRef));
    if (existing) return res.json(existing);
  }
  const id = body.id ? String(body.id) : randomBytes(8).toString('hex');
  if (DB.getTask(id)) throw new UserError('A task with this id exists already', 409);
  DB.createTask({ ...body, id, assignee: body.assignee || 'unassigned' });
  const task = DB.getTask(id);
  DB.audit('agent_task_create', id, task.title, getClientIp(req));
  SSE.broadcast('task.update', { action: 'created', task });
  res.json(task);
});

// Move active tasks nobody touched for a while to "awaiting"
router.post('/agent/tasks/cleanup-stale', requireAgentAuth, (req, res) => {
  const maxAgeMs = Number(req.body.maxAgeMs ?? 4 * 60 * 60 * 1000);
  if (!(maxAgeMs > 0)) throw new UserError('maxAgeMs must be a positive number');
  const cutoff = Date.now() - maxAgeMs;
  const stale = DB.getTasksByStatus('active').filter((t) => (t.updated_at || t.created_at) < cutoff);
  for (const t of stale) DB.transitionTaskStatus(t.id, 'awaiting', 'stale-cleanup');
  if (stale.length) SSE.broadcast('task.update', { action: 'bulk_update', count: stale.length });
  res.json({ cleaned: stale.length, ids: stale.map((t) => t.id) });
});

// Change the status (start and finish times are set automatically)
router.put('/agent/tasks/:id/status', requireAgentAuth, (req, res) => {
  const { status, actor } = req.body;
  if (!status) throw new UserError('status required');
  const { id } = findTask(req.params.id);
  DB.transitionTaskStatus(id, status, actor || 'system');
  DB.audit('agent_task_status', id, `→ ${status}`, getClientIp(req));
  sendUpdated(res, id);
});

// Report progress (subtasks, activity, cost, tokens)
router.put('/agent/tasks/:id/progress', requireAgentAuth, (req, res) => {
  const { id } = findTask(req.params.id);
  const { subtasks, activity, costUsd, tokensIn, tokensOut } = req.body;
  const given = Object.entries({ subtasks, costUsd, tokensIn, tokensOut }).filter(([, v]) => v !== undefined);
  DB.updateTask(id, Object.fromEntries(given));
  if (activity) DB.appendTaskActivity(id, String(activity.action || 'progress'), String(activity.detail || ''));
  sendUpdated(res, id);
});

const PATCHABLE = ['assignee', 'tags', 'priority', 'description', 'category', 'sensitivity', 'domains', 'title'];

router.patch('/agent/tasks/:id', requireAgentAuth, (req, res) => {
  const { id } = findTask(req.params.id);
  const given = PATCHABLE.filter((k) => req.body[k] !== undefined);
  if (!given.length) throw new UserError('No valid fields to update');
  DB.updateTask(id, Object.fromEntries(given.map((k) => [k, req.body[k]])));
  const detail = given.map((k) => `${k}=${typeof req.body[k] === 'object' ? JSON.stringify(req.body[k]) : req.body[k]}`).join(', ');
  DB.appendTaskActivity(id, 'update', `Fields updated: ${detail}`);
  sendUpdated(res, id);
});

router.get('/agent/tasks', requireAgentAuth, (req, res) => {
  const filters = ['assignee', 'status', 'origin', 'category', 'sensitivity'].filter((k) => req.query[k]);
  const { domain } = req.query;
  const hasDomain = (t) => { try { return JSON.parse(t.domains || '[]').includes(domain); } catch { return false; } };
  res.json(DB.getTasks().filter((t) => filters.every((k) => t[k] === req.query[k]) && (!domain || hasDomain(t))));
});

router.get('/agent/tasks/:id', requireAgentAuth, (req, res) => {
  res.json(findTask(req.params.id));
});

export default router;
