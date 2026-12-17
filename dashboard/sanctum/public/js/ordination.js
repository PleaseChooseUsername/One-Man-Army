// ═══════════════════════════════════════════════════════
// VIEW 3 — Scheduler (Job Management)
// Full: cron management, run history, manual trigger
// ═══════════════════════════════════════════════════════

const { escapeHtml, formatAge, formatTokens } = window.sanctumUtils;
const state = window.sanctumState;
const api = window.sanctumApi;

const container = document.querySelector('#view-ordination');

let selectedCronId = null;

export function init() {
  render();
  const update = () => { renderCronList(); renderTimeline(); };
  window.addEventListener('sanctum:crons', update);
  update();
}

function render() {
  container.innerHTML = `
    <div class="ord-layout">
      <!-- Left: Cron List -->
      <div class="ord-list-panel">
        <div class="panel">
          <div class="panel-header">
            <span class="panel-title">Scheduled Jobs</span>
            <span id="ord-cron-count" class="codex-count">0</span>
          </div>
          <div class="panel-body" id="ord-cron-list" style="padding:0"></div>
        </div>
        <!-- Summary Stats -->
        <div class="panel">
          <div class="panel-header">
            <span class="panel-title">Job Status Summary</span>
          </div>
          <div class="panel-body" id="ord-summary">
            <div class="empty-state">Waiting for data...</div>
          </div>
        </div>
      </div>

      <!-- Right: Detail & History -->
      <div class="ord-detail-panel">
        <div class="panel">
          <div class="panel-header">
            <span class="panel-title" id="ord-detail-title">Select a Job</span>
            <div id="ord-detail-actions" style="display:none;gap:6px">
              <button class="btn btn-small" id="ord-toggle-btn">Enable</button>
              <button class="btn btn-small btn-amber" id="ord-run-btn">⚡ Run Now</button>
            </div>
          </div>
          <div class="panel-body" id="ord-detail">
            <div class="empty-state">Select a job to view its details.</div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-header">
            <span class="panel-title">Execution History</span>
          </div>
          <div class="panel-body" id="ord-history">
            <div class="empty-state">Select a job to view its history</div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-header">
            <span class="panel-title">All Jobs — Last Run Today</span>
          </div>
          <div class="panel-body" id="ord-timeline" style="min-height:120px">
            <div class="empty-state">Loading timeline...</div>
          </div>
        </div>
      </div>
    </div>
  `;

  document.querySelector('#ord-toggle-btn')?.addEventListener('click', toggleSelectedCron);
  document.querySelector('#ord-run-btn')?.addEventListener('click', runSelectedCron);
}

// ─── Cron List ───────────────────────────────────────
function renderCronList() {
  const el = document.querySelector('#ord-cron-list');
  const countEl = document.querySelector('#ord-cron-count');
  if (!el) return;
  const crons = state.crons || [];
  if (countEl) countEl.textContent = crons.length;

  if (!crons.length) {
    el.innerHTML = '<div class="empty-state" style="padding:16px">No scheduled jobs configured</div>';
    return;
  }

  el.innerHTML = crons.map(c => {
    const isSelected = c.id === selectedCronId;
    const statusDot = c.enabled
      ? (c.state?.lastRunStatus === 'ok' || c.state?.lastRunStatus === 'success' ? 'green' : c.state?.lastRunStatus === 'error' ? 'red' : 'amber')
      : '';
    return `
      <div class="ord-cron-item ${isSelected ? 'selected' : ''}" data-cron-id="${escapeHtml(c.id)}">
        <div class="ord-cron-item-top">
          ${c.enabled ? `<span class="indicator-dot ${statusDot}"></span>` : '<span style="color:var(--text-muted);font-size:0.6rem">OFF</span>'}
          <span class="ord-cron-name">${escapeHtml(c.name || c.id)}</span>
        </div>
        <div class="ord-cron-item-sub">
          <span>${escapeHtml(scheduleText(c.schedule))}</span>
          <span>${c.state?.lastRunAtMs ? formatAge(Date.now() - c.state.lastRunAtMs) + ' ago' : 'never'}</span>
        </div>
      </div>
    `;
  }).join('');

  el.querySelectorAll('.ord-cron-item').forEach(item => {
    item.addEventListener('click', () => selectCron(item.dataset.cronId));
  });

  renderSummary(crons);

  // Re-render selected detail, unless its schedule is being edited right now
  const editing = document.querySelector('#ord-schedule-edit')?.style.display === 'flex';
  if (selectedCronId && !editing) renderDetail(selectedCronId);
}

// ─── Summary Stats ───────────────────────────────────
function renderSummary(crons) {
  const el = document.querySelector('#ord-summary');
  if (!el) return;
  const enabled = crons.filter(c => c.enabled).length;
  const ok = crons.filter(c => c.enabled && (c.state?.lastRunStatus === 'ok' || c.state?.lastRunStatus === 'success')).length;
  const errored = crons.filter(c => c.enabled && c.state?.lastRunStatus === 'error').length;
  const disabled = crons.length - enabled;

  el.innerHTML = `
    <div class="ord-stats-grid">
      <div class="ord-stat">
        <span class="ord-stat-value">${crons.length}</span>
        <span class="ord-stat-label">Total</span>
      </div>
      <div class="ord-stat">
        <span class="ord-stat-value" style="color:var(--green-primary)">${ok}</span>
        <span class="ord-stat-label">Healthy</span>
      </div>
      <div class="ord-stat">
        <span class="ord-stat-value" style="color:var(--danger)">${errored}</span>
        <span class="ord-stat-label">Errored</span>
      </div>
      <div class="ord-stat">
        <span class="ord-stat-value" style="color:var(--text-muted)">${disabled}</span>
        <span class="ord-stat-label">Disabled</span>
      </div>
    </div>
  `;
}

// ─── Cron Detail ─────────────────────────────────────
function selectCron(cronId) {
  selectedCronId = cronId;
  // Highlight in list
  document.querySelectorAll('.ord-cron-item').forEach(el => el.classList.remove('selected'));
  document.querySelector(`.ord-cron-item[data-cron-id="${CSS.escape(cronId)}"]`)?.classList.add('selected');
  renderDetail(cronId);
  loadHistory(cronId);
}

function renderDetail(cronId) {
  const c = (state.crons || []).find(x => x.id === cronId);
  const titleEl = document.querySelector('#ord-detail-title');
  const actEl = document.querySelector('#ord-detail-actions');
  const el = document.querySelector('#ord-detail');
  if (!c || !el) {
    if (el) el.innerHTML = '<div class="empty-state">Job not found</div>';
    return;
  }

  if (titleEl) titleEl.textContent = c.name || c.id;
  if (actEl) {
    actEl.style.display = 'flex';
    document.querySelector('#ord-toggle-btn').textContent = c.enabled ? 'Disable' : 'Enable';
  }

  const scheduleExpr = c.schedule?.expr || '';
  const humanSchedule = cronToHuman(scheduleExpr);
  const editable = c.schedule?.kind === 'cron'; // one-time and interval jobs have no cron expression

  el.innerHTML = `
    <div class="ord-detail-grid">
      <div class="ord-detail-field" style="grid-column:1/-1">
        <span class="ord-detail-label">Schedule</span>
        <div id="ord-schedule-display" style="display:flex;align-items:center;gap:8px">
          <span class="ord-detail-value">${escapeHtml(scheduleText(c.schedule))}</span>
          <span style="font-size:0.7rem;color:var(--text-muted)">${escapeHtml([humanSchedule !== scheduleExpr && humanSchedule, editable && (c.schedule.tz || 'gateway time zone')].filter(Boolean).join(' · '))}</span>
          ${editable ? '<button class="btn btn-small" id="ord-edit-schedule-btn" style="margin-left:auto;font-size:0.65rem">Edit</button>' : ''}
        </div>
        <div id="ord-schedule-edit" style="display:none;gap:8px;align-items:center">
          <input type="text" id="ord-schedule-input" value="${escapeHtml(scheduleExpr)}" placeholder="*/15 * * * *" style="font-family:var(--font-mono);font-size:0.75rem;padding:4px 8px;background:var(--bg-input,rgba(255,255,255,0.06));border:1px solid var(--border-dim);color:var(--text-primary);border-radius:4px;width:160px">
          <span id="ord-schedule-preview" style="font-size:0.7rem;color:var(--text-muted)"></span>
          <button class="btn btn-small" id="ord-schedule-save" style="font-size:0.65rem;border-color:var(--green-primary);color:var(--green-primary)">Save</button>
          <button class="btn btn-small" id="ord-schedule-cancel" style="font-size:0.65rem">Cancel</button>
        </div>
      </div>
      <div class="ord-detail-field">
        <span class="ord-detail-label">Status</span>
        <span class="ord-detail-value">${c.enabled ? '<span style="color:var(--green-primary)">ENABLED</span>' : '<span style="color:var(--text-muted)">DISABLED</span>'}</span>
      </div>
      <div class="ord-detail-field">
        <span class="ord-detail-label">Next Run</span>
        <span class="ord-detail-value">${c.enabled && c.state?.nextRunAtMs ? new Date(c.state.nextRunAtMs).toLocaleString() : '—'}</span>
      </div>
      <div class="ord-detail-field">
        <span class="ord-detail-label">Last Run</span>
        <span class="ord-detail-value">${c.state?.lastRunAtMs ? new Date(c.state.lastRunAtMs).toLocaleString() : '—'}</span>
      </div>
      <div class="ord-detail-field">
        <span class="ord-detail-label">Last Duration</span>
        <span class="ord-detail-value">${c.state?.lastDurationMs ? (c.state.lastDurationMs / 1000).toFixed(1) + 's' : '—'}</span>
      </div>
      <div class="ord-detail-field">
        <span class="ord-detail-label">Last Status</span>
        <span class="ord-detail-value">${formatRunStatus(c.state?.lastRunStatus)}</span>
      </div>
      <div class="ord-detail-field">
        <span class="ord-detail-label">Last Delivery</span>
        <span class="ord-detail-value">${escapeHtml(c.state?.lastDeliveryStatus || '—')}</span>
      </div>
      ${c.state?.lastRunStatus === 'error' && c.state.lastError ? `
        <div class="ord-detail-field" style="grid-column:1/-1">
          <span class="ord-detail-label">Last Error</span>
          <div class="ord-detail-prompt" style="color:var(--danger)">${escapeHtml(c.state.lastError)}</div>
        </div>
      ` : ''}
      ${c.payload?.message ? `
        <div class="ord-detail-field" style="grid-column:1/-1">
          <span class="ord-detail-label">Prompt</span>
          <div class="ord-detail-prompt">${escapeHtml(c.payload.message)}</div>
        </div>
      ` : ''}
    </div>
  `;

  // Bind schedule edit controls
  const editBtn = document.querySelector('#ord-edit-schedule-btn');
  const editPanel = document.querySelector('#ord-schedule-edit');
  const displayPanel = document.querySelector('#ord-schedule-display');
  const schedInput = document.querySelector('#ord-schedule-input');
  const previewEl = document.querySelector('#ord-schedule-preview');
  const saveBtn = document.querySelector('#ord-schedule-save');
  const cancelBtn = document.querySelector('#ord-schedule-cancel');

  if (editBtn && editPanel) {
    const updatePreview = () => {
      const val = schedInput.value.trim();
      const human = cronToHuman(val);
      previewEl.textContent = human && human !== val ? human : '';
    };

    editBtn.addEventListener('click', () => {
      displayPanel.style.display = 'none';
      editPanel.style.display = 'flex';
      schedInput.focus();
      updatePreview();
    });

    cancelBtn.addEventListener('click', () => {
      editPanel.style.display = 'none';
      displayPanel.style.display = 'flex';
      schedInput.value = scheduleExpr;
    });

    schedInput.addEventListener('input', updatePreview);

    saveBtn.addEventListener('click', async () => {
      const newSchedule = schedInput.value.trim();
      if (!newSchedule) return;
      saveBtn.disabled = true;
      try {
        await api(`/api/crons/${encodeURIComponent(cronId)}/schedule`, {
          method: 'POST', body: { schedule: newSchedule }
        });
        c.schedule = { ...c.schedule, expr: newSchedule };
        editPanel.style.display = 'none';
        window.sanctumUI.showToast('Schedule updated', 'success');
        refresh();
      } catch (err) {
        console.error('Schedule update failed:', err); // api() already showed it
      } finally {
        saveBtn.disabled = false;
      }
    });
  }
}

function scheduleText(schedule) {
  if (!schedule) return '—';
  if (schedule.kind === 'every' && schedule.everyMs) return `every ${formatAge(schedule.everyMs)}`;
  if (schedule.kind === 'at' && schedule.at) return `once, ${new Date(schedule.at).toLocaleString()}`;
  return schedule.expr || schedule.kind || '—';
}

function cronToHuman(expr) {
  if (!expr) return '';
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return expr;
  const [min, hour, dom, mon, dow] = parts;

  // */N * * * * -> Every N minutes
  if (/^\*\/(\d+)$/.test(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    const n = parseInt(min.slice(2));
    return n === 1 ? 'Every minute' : `Every ${n} minutes`;
  }
  // 0 N * * * -> At N:00 daily
  if (min === '0' && /^\d+$/.test(hour) && dom === '*' && mon === '*' && dow === '*') {
    return `At ${hour.padStart(2, '0')}:00 daily`;
  }
  // N M * * * -> At M:N daily (specific minute)
  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && mon === '*' && dow === '*') {
    return `At ${hour.padStart(2, '0')}:${min.padStart(2, '0')} daily`;
  }
  // 0 0 * * 0 -> Weekly on Sunday
  if (min === '0' && hour === '0' && dom === '*' && mon === '*' && dow === '0') {
    return 'Weekly on Sunday';
  }
  // 0 0 * * N -> Weekly on <day>
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  if (min === '0' && hour === '0' && dom === '*' && mon === '*' && /^\d$/.test(dow) && parseInt(dow) < 7) {
    return `Weekly on ${days[parseInt(dow)]}`;
  }
  return expr;
}

function formatRunStatus(status) {
  if (!status) return '—';
  if (status === 'ok' || status === 'success') return '<span style="color:var(--green-primary)">✓ OK</span>';
  if (status === 'error') return '<span style="color:var(--danger)">✗ ERROR</span>';
  return escapeHtml(status);
}

// ─── Run History ─────────────────────────────────────
async function loadHistory(cronId) {
  const el = document.querySelector('#ord-history');
  if (!el) return;
  el.innerHTML = '<div class="empty-state">Loading history...</div>';

  try {
    const history = await api(`/api/crons/${encodeURIComponent(cronId)}/history`);
    if (cronId !== selectedCronId) return; // another job was selected meanwhile
    if (!history || !history.length) {
      el.innerHTML = '<div class="empty-state">No execution records yet</div>';
      return;
    }
    el.innerHTML = `
      <table class="mini-table">
        <thead><tr>
          <th>Started</th>
          <th>Duration</th>
          <th>Status</th>
          <th>Model</th>
          <th>Tokens</th>
        </tr></thead>
        <tbody>
          ${history.map(h => `
            <tr${h.error ? ` title="${escapeHtml(h.error)}"` : ''}>
              <td>${h.started_at ? new Date(h.started_at).toLocaleString() : '—'}</td>
              <td>${h.duration_ms ? (h.duration_ms / 1000).toFixed(1) + 's' : '—'}</td>
              <td>${formatRunStatus(h.status)}</td>
              <td>${escapeHtml(h.model || '—')}</td>
              <td>${h.tokens_used ? formatTokens(h.tokens_used) : '—'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  } catch {
    el.innerHTML = '<div class="empty-state">History not available</div>';
  }
}

// ─── Timeline ────────────────────────────────────────
function renderTimeline() {
  const el = document.querySelector('#ord-timeline');
  if (!el) return;
  const crons = state.crons || [];
  if (!crons.length) {
    el.innerHTML = '<div class="empty-state">No jobs configured</div>';
    return;
  }

  // Today (local time): when each job last ran
  const dayMs = 24 * 60 * 60 * 1000;
  const startOfDay = new Date().setHours(0, 0, 0, 0);

  el.innerHTML = `
    <div class="ord-timeline-header">
      <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
    </div>
    ${crons.map(c => {
      const last = c.state?.lastRunAtMs || 0;
      const pct = last >= startOfDay ? Math.min(100, ((last - startOfDay) / dayMs) * 100) : -1;
      const statusClass = c.state?.lastRunStatus === 'ok' || c.state?.lastRunStatus === 'success' ? 'green' : c.state?.lastRunStatus === 'error' ? 'red' : 'amber';
      return `
        <div class="ord-timeline-row">
          <span class="ord-timeline-label">${escapeHtml(c.name || c.id)}</span>
          <div class="ord-timeline-bar">
            ${pct >= 0 ? `<div class="ord-timeline-dot ${statusClass}" style="left:${pct}%" title="${new Date(c.state.lastRunAtMs).toLocaleTimeString()}"></div>` : ''}
          </div>
        </div>
      `;
    }).join('')}
  `;
}

// ─── Actions ─────────────────────────────────────────
function refresh() {
  window.dispatchEvent(new CustomEvent('sanctum:crons', { detail: state.crons }));
}

async function toggleSelectedCron() {
  const c = (state.crons || []).find(x => x.id === selectedCronId);
  if (!c) return;
  const btn = document.querySelector('#ord-toggle-btn');
  btn.disabled = true;
  try {
    await api(`/api/crons/${encodeURIComponent(c.id)}/toggle`, { method: 'POST', body: { enabled: !c.enabled } });
    c.enabled = !c.enabled;
    refresh();
  } catch (err) {
    console.error('Toggle failed:', err); // api() already showed it
  } finally {
    btn.disabled = false;
  }
}

async function runSelectedCron() {
  if (!selectedCronId) return;
  const btn = document.querySelector('#ord-run-btn');
  btn.disabled = true;
  try {
    await api(`/api/crons/${encodeURIComponent(selectedCronId)}/run`, { method: 'POST' });
    window.sanctumUI.showToast('Job started. It appears in the history when it is done.', 'success');
  } catch (err) {
    console.error('Run failed:', err); // api() already showed it
  } finally {
    btn.disabled = false;
  }
}
