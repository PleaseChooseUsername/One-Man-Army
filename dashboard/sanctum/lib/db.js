import Database from 'better-sqlite3';
import { createHash } from 'crypto';
import { join } from 'path';
import { chmodSync, mkdirSync } from 'fs';
import { DATA_DIR } from './env.js';
import { UserError } from './validate.js';

const DB_PATH = join(DATA_DIR, 'sanctum.db');

mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

const db = new Database(DB_PATH);
try { chmodSync(DB_PATH, 0o600); } catch { /* not supported on this file system */ }
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ─── Schema Migrations ─────────────────────────────────

const MIGRATIONS = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS schema_version (
        version INTEGER PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS credentials (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        username TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        totp_secret TEXT,
        totp_verified INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        ip TEXT DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT DEFAULT '',
        status TEXT DEFAULT 'backlog',
        priority TEXT DEFAULT 'standard',
        tags TEXT DEFAULT '[]',
        oracle TEXT DEFAULT '',
        session_id TEXT DEFAULT '',
        telegram_msg_id TEXT DEFAULT '',
        origin TEXT DEFAULT 'system',
        created_at INTEGER NOT NULL,
        started_at INTEGER,
        completed_at INTEGER,
        cost_usd REAL DEFAULT 0,
        tokens_in INTEGER DEFAULT 0,
        tokens_out INTEGER DEFAULT 0,
        subtasks TEXT DEFAULT '[]',
        sort_order INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
      CREATE INDEX IF NOT EXISTS idx_tasks_priority ON tasks(priority);

      CREATE TABLE IF NOT EXISTS cron_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cron_id TEXT NOT NULL,
        cron_name TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        status TEXT DEFAULT 'running',
        duration_ms INTEGER,
        error TEXT,
        cost_usd REAL DEFAULT 0,
        tokens_used INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_cron_history_cron_id ON cron_history(cron_id);
      CREATE INDEX IF NOT EXISTS idx_cron_history_started ON cron_history(started_at);

      CREATE TABLE IF NOT EXISTS spend_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        session_id TEXT DEFAULT '',
        model TEXT NOT NULL,
        provider TEXT NOT NULL,
        tokens_in INTEGER DEFAULT 0,
        tokens_out INTEGER DEFAULT 0,
        cost_usd REAL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_spend_timestamp ON spend_records(timestamp);
      CREATE INDEX IF NOT EXISTS idx_spend_model ON spend_records(model);

      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        action TEXT NOT NULL,
        target TEXT DEFAULT '',
        detail TEXT DEFAULT '',
        ip TEXT DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_log(timestamp);

      CREATE TABLE IF NOT EXISTS alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        acknowledged_at INTEGER,
        acknowledged_by TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_alerts_type ON alerts(type);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `
  },
  {
    version: 2,
    sql: `
      -- Scrum enhancements: assignee, origin_ref for dedup, updated_at, activity log
      ALTER TABLE tasks ADD COLUMN assignee TEXT DEFAULT '';
      ALTER TABLE tasks ADD COLUMN origin_ref TEXT DEFAULT '';
      ALTER TABLE tasks ADD COLUMN updated_at INTEGER;
      ALTER TABLE tasks ADD COLUMN activity_log TEXT DEFAULT '[]';

      CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee);
      CREATE INDEX IF NOT EXISTS idx_tasks_origin_ref ON tasks(origin_ref);
    `
  },
  {
    version: 3,
    sql: `
      -- Performance indexes for queries that sort/filter by timestamps
      CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at);
      CREATE INDEX IF NOT EXISTS idx_tasks_updated_at ON tasks(updated_at);
      CREATE INDEX IF NOT EXISTS idx_alerts_created_at ON alerts(created_at);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
    `
  },
  {
    version: 4,
    sql: `
      -- Data classification fields for the Silo architecture
      ALTER TABLE tasks ADD COLUMN category TEXT DEFAULT 'general';
      ALTER TABLE tasks ADD COLUMN sensitivity TEXT DEFAULT 'internal';
      ALTER TABLE tasks ADD COLUMN domains TEXT DEFAULT '[]';

      CREATE INDEX IF NOT EXISTS idx_tasks_category ON tasks(category);
      CREATE INDEX IF NOT EXISTS idx_tasks_sensitivity ON tasks(sensitivity);
    `
  },
  {
    version: 5,
    sql: `
      -- Remember the cost each password was hashed with, so it can be raised.
      ALTER TABLE credentials ADD COLUMN iterations INTEGER NOT NULL DEFAULT 100000;
      -- Session tokens are stored hashed from now on; old rows can't match.
      DELETE FROM sessions;
    `
  }
];

function migrate() {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  const current = db.prepare('SELECT MAX(version) as v FROM schema_version').get();
  const currentVersion = current?.v || 0;

  for (const migration of MIGRATIONS) {
    if (migration.version > currentVersion) {
      db.transaction(() => {
        db.exec(migration.sql);
        db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)').run(migration.version, Date.now());
      })();
    }
  }
}

migrate();

// ─── Query Helpers ──────────────────────────────────────

export function getCredentials() {
  return db.prepare('SELECT * FROM credentials WHERE id = 1').get();
}

export function setCredentials(data) {
  const now = Date.now();
  const existing = getCredentials();
  if (existing) {
    db.prepare(`UPDATE credentials SET username=?, password_hash=?, salt=?, iterations=?, totp_secret=?, totp_verified=?, updated_at=? WHERE id=1`)
      .run(data.username, data.passwordHash, data.salt, data.iterations, data.totpSecret || null, data.totpVerified ? 1 : 0, now);
  } else {
    db.prepare(`INSERT INTO credentials (id, username, password_hash, salt, iterations, totp_secret, totp_verified, created_at, updated_at) VALUES (1,?,?,?,?,?,?,?,?)`)
      .run(data.username, data.passwordHash, data.salt, data.iterations, data.totpSecret || null, data.totpVerified ? 1 : 0, now, now);
  }
}

// Only a hash of the token is stored: a copy of the database can't be used to log in.
const tokenHash = (token) => createHash('sha256').update(String(token)).digest('hex');
const SESSION_MS = 8 * 60 * 60 * 1000;

export function createSession(token, ip) {
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token, created_at, expires_at, ip) VALUES (?,?,?,?)').run(tokenHash(token), now, now + SESSION_MS, ip);
}

export function getSession(token) {
  const hash = tokenHash(token);
  const session = db.prepare('SELECT * FROM sessions WHERE token = ?').get(hash);
  if (session && session.expires_at > Date.now()) return session;
  if (session) db.prepare('DELETE FROM sessions WHERE token = ?').run(hash);
  return null;
}

export function renewSession(token) {
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(Date.now() + SESSION_MS, tokenHash(token));
}

export function deleteSession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenHash(token));
}

/** Log out every session, optionally keeping one. */
export function deleteAllSessions(exceptToken = '') {
  db.prepare('DELETE FROM sessions WHERE token != ?').run(exceptToken ? tokenHash(exceptToken) : '');
}

export function cleanExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

export function audit(action, target = '', detail = '', ip = '') {
  db.prepare('INSERT INTO audit_log (timestamp, action, target, detail, ip) VALUES (?,?,?,?,?)')
    .run(Date.now(), action, target, detail, ip);
}

export function getAuditLog(limit = 100) {
  return db.prepare('SELECT * FROM audit_log ORDER BY timestamp DESC LIMIT ?').all(limit);
}

export function upsertSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at')
    .run(key, typeof value === 'string' ? value : JSON.stringify(value), Date.now());
}

export function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

export function addAlert(type, message) {
  const { lastInsertRowid } = db.prepare('INSERT INTO alerts (type, message, created_at) VALUES (?,?,?)').run(type, message, Date.now());
  return db.prepare('SELECT * FROM alerts WHERE id = ?').get(lastInsertRowid);
}

/** True if this kind of alert was raised after `since`, acknowledged or not. */
export function hasAlertSince(type, since) {
  return Boolean(db.prepare('SELECT 1 FROM alerts WHERE type = ? AND created_at >= ? LIMIT 1').get(type, since));
}

export function getActiveAlerts() {
  return db.prepare('SELECT * FROM alerts WHERE acknowledged_at IS NULL ORDER BY created_at DESC').all();
}

export function acknowledgeAlert(id) {
  return db.prepare('UPDATE alerts SET acknowledged_at = ?, acknowledged_by = ? WHERE id = ? AND acknowledged_at IS NULL')
    .run(Date.now(), 'dashboard', id).changes > 0;
}

// Task CRUD
export function getTasks() {
  return db.prepare('SELECT * FROM tasks ORDER BY sort_order, created_at DESC').all();
}

export function getTask(id) {
  return db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
}

export const TASK_STATUSES = ['backlog', 'planned', 'active', 'awaiting', 'complete'];
export const TASK_PRIORITIES = ['critical', 'high', 'standard', 'low'];

// The only columns a request may change. Names from a request never reach SQL.
const TASK_COLUMNS = {
  title: 'title', description: 'description', status: 'status', priority: 'priority',
  oracle: 'oracle', assignee: 'assignee', tags: 'tags', subtasks: 'subtasks',
  category: 'category', sensitivity: 'sensitivity', domains: 'domains',
  sortOrder: 'sort_order', sort_order: 'sort_order',
  costUsd: 'cost_usd', cost_usd: 'cost_usd',
  tokensIn: 'tokens_in', tokens_in: 'tokens_in',
  tokensOut: 'tokens_out', tokens_out: 'tokens_out',
};
const LIST_COLUMNS = new Set(['tags', 'subtasks', 'domains']);
const NUMBER_COLUMNS = new Set(['sort_order', 'cost_usd', 'tokens_in', 'tokens_out']);

function taskValue(column, value) {
  if (LIST_COLUMNS.has(column)) {
    let list = value ?? [];
    if (typeof list === 'string') {
      try { list = JSON.parse(list); } catch { throw new UserError(`${column} must be a list`); }
    }
    if (!Array.isArray(list)) throw new UserError(`${column} must be a list`);
    return JSON.stringify(list);
  }
  if (NUMBER_COLUMNS.has(column)) {
    const n = Number(value ?? 0);
    if (!Number.isFinite(n)) throw new UserError(`${column} must be a number`);
    return n;
  }
  if (value !== null && typeof value === 'object') throw new UserError(`${column} must be text`);
  const text = value === null || value === undefined ? '' : String(value);
  if (column === 'title' && !text.trim()) throw new UserError('title is required');
  if (column === 'status' && !TASK_STATUSES.includes(text)) throw new UserError(`status must be one of: ${TASK_STATUSES.join(', ')}`);
  if (column === 'priority' && !TASK_PRIORITIES.includes(text)) throw new UserError(`priority must be one of: ${TASK_PRIORITIES.join(', ')}`);
  return text;
}

export function createTask(task) {
  const now = Date.now();
  const origin = String(task.origin || 'system');
  const log = Array.isArray(task.activityLog) ? task.activityLog : [{ ts: now, action: 'created', detail: `Task created by ${origin}` }];
  const row = {
    id: String(task.id),
    title: taskValue('title', task.title),
    description: taskValue('description', task.description),
    status: taskValue('status', task.status || 'backlog'),
    priority: taskValue('priority', task.priority || 'standard'),
    tags: taskValue('tags', task.tags),
    subtasks: taskValue('subtasks', task.subtasks),
    oracle: taskValue('oracle', task.oracle),
    session_id: String(task.sessionId || ''),
    telegram_msg_id: String(task.telegramMsgId || ''),
    origin,
    assignee: taskValue('assignee', task.assignee),
    origin_ref: String(task.originRef || ''),
    created_at: now,
    updated_at: now,
    activity_log: JSON.stringify(log),
    sort_order: taskValue('sort_order', task.sortOrder),
    category: taskValue('category', task.category || 'general'),
    sensitivity: taskValue('sensitivity', task.sensitivity || 'internal'),
    domains: taskValue('domains', task.domains),
  };
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO tasks (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`).run(row);
}

/** Update the known fields in `fields`; anything else is ignored. */
export function updateTask(id, fields) {
  const updates = new Map();
  for (const [key, value] of Object.entries(fields)) {
    const column = Object.hasOwn(TASK_COLUMNS, key) ? TASK_COLUMNS[key] : null;
    if (column) updates.set(column, taskValue(column, value));
  }
  if (updates.size === 0) return false;
  updates.set('updated_at', Date.now());
  const sets = [...updates.keys()].map((c) => `${c} = ?`).join(', ');
  return db.prepare(`UPDATE tasks SET ${sets} WHERE id = ?`).run(...updates.values(), id).changes > 0;
}

export function deleteTask(id) {
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
}

export function bulkUpdateTasks(ids, action, fields) {
  if (!ids.length) return { affected: 0 };
  const allowed = ['move', 'priority', 'delete'];
  if (!allowed.includes(action)) throw new Error(`Invalid bulk action: ${action}`);

  const run = db.transaction(() => {
    let affected = 0;
    if (action === 'delete') {
      const placeholders = ids.map(() => '?').join(',');
      const result = db.prepare(`DELETE FROM tasks WHERE id IN (${placeholders})`).run(...ids);
      affected = result.changes;
    } else if (action === 'move' && fields.status) {
      for (const id of ids) {
        if (transitionTaskStatus(id, fields.status, 'dashboard')) affected++;
      }
    } else if (action === 'priority' && fields.priority) {
      const now = Date.now();
      for (const id of ids) {
        const r = db.prepare('UPDATE tasks SET priority = ?, updated_at = ? WHERE id = ?').run(taskValue('priority', fields.priority), now, id);
        affected += r.changes;
      }
    }
    return { affected };
  });

  return run();
}

// Scrum query helpers
export function findTaskByOriginRef(originRef) {
  return db.prepare('SELECT * FROM tasks WHERE origin_ref = ?').get(originRef);
}

export function getTasksByAssignee(assignee) {
  return db.prepare('SELECT * FROM tasks WHERE assignee = ? ORDER BY sort_order, created_at DESC').all(assignee);
}

export function getTasksByStatus(status) {
  return db.prepare('SELECT * FROM tasks WHERE status = ? ORDER BY sort_order, created_at DESC').all(status);
}

export function getTasksByCategory(category) {
  return db.prepare('SELECT * FROM tasks WHERE category = ? ORDER BY sort_order, created_at DESC').all(category);
}

export function getTasksBySensitivity(sensitivity) {
  return db.prepare('SELECT * FROM tasks WHERE sensitivity = ? ORDER BY sort_order, created_at DESC').all(sensitivity);
}

export function appendTaskActivity(id, action, detail) {
  const task = db.prepare('SELECT activity_log FROM tasks WHERE id = ?').get(id);
  if (!task) return;
  let log;
  try { log = JSON.parse(task.activity_log || '[]'); } catch { log = []; }
  log.push({ ts: Date.now(), action, detail });
  // Keep last 50 entries
  if (log.length > 50) log = log.slice(-50);
  db.prepare('UPDATE tasks SET activity_log = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(log), Date.now(), id);
}

export function transitionTaskStatus(id, newStatus, actor) {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  if (!task) return null;
  taskValue('status', newStatus);
  const now = Date.now();
  const updates = { status: newStatus, updated_at: now };
  // Auto-timestamps on status transitions
  if (newStatus === 'active' && !task.started_at) updates.started_at = now;
  if (newStatus === 'complete' && !task.completed_at) updates.completed_at = now;
  // Build SQL
  const sets = Object.entries(updates).map(([k]) => `${k} = ?`);
  const vals = Object.values(updates);
  vals.push(id);
  db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  appendTaskActivity(id, 'status_change', `${task.status} → ${newStatus} by ${actor || 'unknown'}`);
  return db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
}

// Unified search across tasks, audit log
export function searchAll(query, limit = 20) {
  const q = `%${query.replace(/[\\%_]/g, '\\$&')}%`; // % and _ mean themselves here
  const tasks = db.prepare(`
    SELECT id, title, description, status, priority, assignee, created_at, 'task' as _type
    FROM tasks
    WHERE title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\'
    ORDER BY updated_at DESC LIMIT ?
  `).all(q, q, q, limit);

  const audit = db.prepare(`
    SELECT id, action, target, detail, timestamp as created_at, 'audit' as _type
    FROM audit_log
    WHERE action LIKE ? ESCAPE '\\' OR target LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\'
    ORDER BY timestamp DESC LIMIT ?
  `).all(q, q, q, limit);

  return { tasks, audit };
}

export default db;
