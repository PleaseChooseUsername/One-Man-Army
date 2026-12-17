// ═══════════════════════════════════════════════════════
// VIEW 2 — Sprint Board (Task Kanban)
// Full implementation: modal editing, drag-drop, subtasks
// ═══════════════════════════════════════════════════════

const { escapeHtml, formatAge, formatCost } = window.sanctumUtils;
const state = window.sanctumState;
const api = window.sanctumApi;

const container = document.querySelector('#view-codex');

const COLUMNS = [
  { key: 'backlog',   label: 'BACKLOG',      color: 'var(--text-muted)',    icon: '📋' },
  { key: 'planned',   label: 'PLANNED',      color: 'var(--blue-primary)',  icon: '📐' },
  { key: 'active',    label: 'ACTIVE',  color: 'var(--green-primary)',   icon: '⚡' },
  { key: 'awaiting',  label: 'AWAITING',     color: 'var(--amber-primary)', icon: '⏳' },
  { key: 'complete',  label: 'COMPLETE',     color: 'var(--green-primary)', icon: '✅' },
];

const PRIORITIES = ['critical', 'high', 'standard', 'low'];
const PRIORITY_COLORS = { critical: 'var(--danger)', high: 'var(--amber-primary)', standard: 'var(--text-muted)', low: 'var(--text-muted)' };

let draggedTaskId = null;
let selectedTaskIds = new Set();
let lastClickedTaskId = null;

export { openModal as openTask };

export function init() {
  render();
  loadTasks();
  // Listen for SSE task updates
  window.addEventListener('sanctum:task', () => loadTasks());
}

async function loadTasks() {
  try {
    const tasks = await api('/api/tasks');
    state.tasks = tasks;
    renderTasks();
  } catch { /* ignore */ }
}

function render() {
  container.innerHTML = `
    <div class="codex-header">
      <span class="codex-title">Sprint Board</span>
      <div style="display:flex;gap:8px;align-items:center">
        <select id="codex-filter-category" class="codex-select">
          <option value="">All Categories</option>
          <option value="personal">Personal</option>
          <option value="professional">Professional</option>
          <option value="hybrid">Hybrid</option>
          <option value="system">System</option>
          <option value="general">General</option>
        </select>
        <select id="codex-filter-assignee" class="codex-select">
          <option value="">All Assignees</option>
        </select>
        <select id="codex-filter-priority" class="codex-select">
          <option value="">All Priorities</option>
          ${PRIORITIES.map(p => `<option value="${p}">${p.toUpperCase()}</option>`).join('')}
        </select>
        <button class="btn btn-small" id="codex-export-csv" title="Export tasks as CSV">Export CSV</button>
        <button class="btn btn-small" id="codex-add-task">+ New Task</button>
      </div>
    </div>
    <div id="codex-bulk-toolbar" class="codex-bulk-toolbar" style="display:none">
      <span class="codex-bulk-count" id="codex-bulk-count">0 selected</span>
      <select id="codex-bulk-status" class="codex-select">
        <option value="">Move to Status...</option>
        ${COLUMNS.map(c => `<option value="${c.key}">${c.label}</option>`).join('')}
      </select>
      <select id="codex-bulk-priority" class="codex-select">
        <option value="">Set Priority...</option>
        ${PRIORITIES.map(p => `<option value="${p}">${p.toUpperCase()}</option>`).join('')}
      </select>
      <button class="btn btn-small btn-red" id="codex-bulk-delete">Delete Selected</button>
      <button class="btn btn-small" id="codex-bulk-clear">Clear Selection</button>
    </div>
    <div id="codex-board" class="codex-board">
      ${COLUMNS.map(c => `
        <div class="codex-column" data-status="${c.key}">
          <div class="panel-header" style="border-bottom-color:${c.color}">
            <span class="panel-title">${c.icon} ${c.label}</span>
            <span id="codex-count-${c.key}" class="codex-count">0</span>
          </div>
          <div class="codex-column-body" id="codex-col-${c.key}"
               data-status="${c.key}"></div>
        </div>
      `).join('')}
    </div>
    <!-- Task Modal -->
    <div id="codex-modal" class="codex-modal" style="display:none">
      <div class="codex-modal-content">
        <div class="codex-modal-header">
          <span id="codex-modal-title" class="panel-title">New Task</span>
          <button class="btn btn-small" id="codex-modal-close">✕</button>
        </div>
        <div class="modal-tabs" id="cm-tabs">
          <button type="button" class="modal-tab-btn active" data-tab="details">Details</button>
          <button type="button" class="modal-tab-btn" data-tab="assignment">Assignment</button>
          <button type="button" class="modal-tab-btn" data-tab="history" id="cm-history-tab" style="display:none">History</button>
        </div>
        <form id="codex-modal-form">
          <input type="hidden" id="cm-id">

          <!-- Tab: Details -->
          <div class="modal-tab-content active" data-tab="details">
            <div class="form-group" id="cm-title-group">
              <label for="cm-title">Mission Title</label>
              <input type="text" id="cm-title" required>
              <div class="validation-error" id="cm-title-error">Title is required</div>
            </div>
            <div class="form-group">
              <label for="cm-desc">Description</label>
              <textarea id="cm-desc" rows="3" class="codex-textarea" maxlength="500"></textarea>
              <div class="codex-char-count"><span id="cm-desc-count">0</span> / 500</div>
            </div>
            <div class="codex-form-row">
              <div class="form-group" style="flex:1">
                <label for="cm-status">Status</label>
                <select id="cm-status" class="codex-select">
                  ${COLUMNS.map(c => `<option value="${c.key}">${c.label}</option>`).join('')}
                </select>
              </div>
              <div class="form-group" style="flex:1">
                <label for="cm-priority">Priority</label>
                <select id="cm-priority" class="codex-select">
                  ${PRIORITIES.map(p => `<option value="${p}">${p.toUpperCase()}</option>`).join('')}
                </select>
              </div>
            </div>
            <!-- Subtasks -->
            <div class="form-group">
              <label>Subtasks</label>
              <div id="cm-subtasks"></div>
              <button type="button" class="btn btn-small" id="cm-add-subtask" style="margin-top:6px">+ Add Subtask</button>
            </div>
          </div>

          <!-- Tab: Assignment -->
          <div class="modal-tab-content" data-tab="assignment">
            <div class="codex-form-row">
              <div class="form-group" style="flex:1">
                <label for="cm-category">Category</label>
                <select id="cm-category" class="codex-select">
                  <option value="general">General</option>
                  <option value="personal">Personal</option>
                  <option value="professional">Professional</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="system">System</option>
                </select>
              </div>
              <div class="form-group" style="flex:1">
                <label for="cm-sensitivity">Sensitivity</label>
                <select id="cm-sensitivity" class="codex-select">
                  <option value="public">PUBLIC</option>
                  <option value="internal" selected>INTERNAL</option>
                  <option value="confidential">CONFIDENTIAL</option>
                  <option value="restricted">RESTRICTED</option>
                </select>
              </div>
            </div>
            <div class="form-group">
              <label for="cm-domains">Domains (comma-separated)</label>
              <input type="text" id="cm-domains" placeholder="e.g. health, finance, engineering, marketing">
            </div>
            <div class="codex-form-row">
              <div class="form-group" style="flex:1">
                <label for="cm-oracle">Model</label>
                <input type="text" id="cm-oracle" placeholder="e.g. claude-opus-5-5">
              </div>
              <div class="form-group" style="flex:1">
                <label for="cm-assignee">Assignee</label>
                <input type="text" id="cm-assignee" placeholder="e.g. chief-of-staff, cfo, engineer">
              </div>
            </div>
            <div class="codex-form-row">
              <div class="form-group" style="flex:1">
                <label for="cm-tags">Tags (comma-separated)</label>
                <input type="text" id="cm-tags" placeholder="e.g. infra, security">
              </div>
              <div class="form-group" style="flex:1">
                <label for="cm-origin-ref">Origin Ref</label>
                <input type="text" id="cm-origin-ref" placeholder="e.g. nightly:2026-03-06:job-i" disabled>
              </div>
            </div>
            <!-- Meta (shown only in edit mode) -->
            <div id="cm-meta" style="display:none;margin-top:12px;padding-top:12px;border-top:1px solid var(--border-dim)">
              <div class="codex-meta-row">
                <span>Origin:</span><span id="cm-origin">—</span>
              </div>
              <div class="codex-meta-row">
                <span>Assignee:</span><span id="cm-assignee-display">—</span>
              </div>
              <div class="codex-meta-row">
                <span>Created:</span><span id="cm-created">—</span>
              </div>
              <div class="codex-meta-row">
                <span>Updated:</span><span id="cm-updated">—</span>
              </div>
              <div class="codex-meta-row">
                <span>Cost:</span><span id="cm-cost">—</span>
              </div>
              <div class="codex-meta-row">
                <span>Tokens:</span><span id="cm-tokens">—</span>
              </div>
            </div>
          </div>

          <!-- Tab: History -->
          <div class="modal-tab-content" data-tab="history">
            <div id="cm-activity-entries" class="codex-activity-log"></div>
          </div>

          <div class="codex-modal-actions">
            <button type="button" class="btn btn-red btn-small" id="cm-delete" style="display:none">Delete</button>
            <div style="flex:1"></div>
            <button type="button" class="btn btn-small" id="codex-modal-cancel">Cancel</button>
            <button type="submit" class="btn btn-small" id="cm-save-btn" style="border-color:var(--green-primary);color:var(--green-primary)">Save</button>
          </div>
        </form>
      </div>
    </div>
  `;

  // Event bindings
  document.querySelector('#codex-export-csv').addEventListener('click', () => {
    window.open('/api/tasks/export?format=csv', '_blank');
  });
  document.querySelector('#codex-add-task').addEventListener('click', () => openModal());
  document.querySelector('#codex-modal-close').addEventListener('click', closeModal);
  document.querySelector('#codex-modal-cancel').addEventListener('click', closeModal);
  document.querySelector('#codex-modal').addEventListener('click', (e) => {
    if (e.target.id === 'codex-modal') closeModal();
  });
  document.querySelector('#codex-modal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    saveTask();
  });
  document.querySelector('#cm-delete').addEventListener('click', deleteCurrentTask);
  document.querySelector('#cm-add-subtask').addEventListener('click', addSubtaskRow);
  document.querySelector('#codex-filter-category').addEventListener('change', renderTasks);
  document.querySelector('#codex-filter-priority').addEventListener('change', renderTasks);
  document.querySelector('#codex-filter-assignee').addEventListener('change', renderTasks);

  // Bulk action bindings
  document.querySelector('#codex-bulk-status').addEventListener('change', (e) => {
    if (e.target.value) bulkAction('move', { status: e.target.value });
    e.target.value = '';
  });
  document.querySelector('#codex-bulk-priority').addEventListener('change', (e) => {
    if (e.target.value) bulkAction('priority', { priority: e.target.value });
    e.target.value = '';
  });
  document.querySelector('#codex-bulk-delete').addEventListener('click', () => {
    if (confirm(`Delete ${selectedTaskIds.size} selected mission(s)?`)) bulkAction('delete', {});
  });
  document.querySelector('#codex-bulk-clear').addEventListener('click', clearSelection);

  // Modal tab switching
  document.querySelector('#cm-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.modal-tab-btn');
    if (!btn) return;
    const tab = btn.dataset.tab;
    document.querySelectorAll('#cm-tabs .modal-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('#codex-modal-form .modal-tab-content').forEach(c => c.classList.toggle('active', c.dataset.tab === tab));
  });

  // Validation: title required on blur
  document.querySelector('#cm-title').addEventListener('blur', () => {
    const group = document.querySelector('#cm-title-group');
    if (!document.querySelector('#cm-title').value.trim()) {
      group.classList.add('invalid');
    } else {
      group.classList.remove('invalid');
    }
  });
  // Clear validation on input
  document.querySelector('#cm-title').addEventListener('input', () => {
    if (document.querySelector('#cm-title').value.trim()) {
      document.querySelector('#cm-title-group').classList.remove('invalid');
    }
  });
  // Character count for description
  document.querySelector('#cm-desc').addEventListener('input', updateDescCharCount);

  // Show skeleton loaders in columns while tasks load
  const skel = window.sanctumUI?.showSkeleton;
  if (skel) {
    for (const col of COLUMNS) {
      skel(document.querySelector(`#codex-col-${col.key}`), 2);
    }
  }

  // Drag-drop: set up column drop zones
  for (const col of COLUMNS) {
    const zone = document.querySelector(`#codex-col-${col.key}`);
    zone.addEventListener('dragover', onDragOver);
    zone.addEventListener('dragleave', onDragLeave);
    zone.addEventListener('drop', onDrop);
  }

  // Mobile accordion: toggle column collapse on header click
  setupMobileAccordion();
}

function setupMobileAccordion() {
  const isMobile = window.matchMedia('(max-width: 768px)').matches;
  document.querySelectorAll('.codex-column').forEach((col, i) => {
    // Expand the first column by default on mobile
    if (isMobile && i === 0) col.classList.add('expanded');

    const header = col.querySelector('.panel-header');
    if (!header) return;
    header.addEventListener('click', (e) => {
      // Only act as accordion on mobile
      if (!window.matchMedia('(max-width: 768px)').matches) return;
      // Don't toggle if clicking a button inside header
      if (e.target.closest('button')) return;
      col.classList.toggle('expanded');
    });
  });
}

// ─── Drag & Drop ─────────────────────────────────────
function onDragStart(e) {
  draggedTaskId = e.target.dataset.taskId;
  e.target.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
}

function onDragEnd(e) {
  e.target.classList.remove('dragging');
  draggedTaskId = null;
  document.querySelectorAll('.codex-column-body').forEach(el => el.classList.remove('drag-over'));
}

function onDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  e.currentTarget.classList.add('drag-over');
}

function onDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}

async function onDrop(e) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  const newStatus = e.currentTarget.dataset.status;
  if (!draggedTaskId || !newStatus) return;

  try {
    await api(`/api/tasks/${encodeURIComponent(draggedTaskId)}`, {
      method: 'PUT',
      body: { status: newStatus },
    });
    loadTasks();
  } catch (err) {
    console.error('Move task failed:', err);
  }
}

// ─── Task Rendering ──────────────────────────────────
function renderTasks() {
  const tasks = state.tasks || [];
  const filterPri = document.querySelector('#codex-filter-priority')?.value || '';
  const filterAssignee = document.querySelector('#codex-filter-assignee')?.value || '';
  const filterCategory = document.querySelector('#codex-filter-category')?.value || '';
  let filtered = tasks;
  if (filterPri) filtered = filtered.filter(t => t.priority === filterPri);
  if (filterAssignee) filtered = filtered.filter(t => t.assignee === filterAssignee);
  if (filterCategory) filtered = filtered.filter(t => t.category === filterCategory);

  // Populate assignee dropdown with unique values
  const assigneeSelect = document.querySelector('#codex-filter-assignee');
  if (assigneeSelect) {
    const assignees = [...new Set(tasks.map(t => t.assignee).filter(Boolean))].sort();
    const current = assigneeSelect.value;
    assigneeSelect.innerHTML = '<option value="">All Assignees</option>' +
      assignees.map(a => `<option value="${escapeHtml(a)}" ${a === current ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('');
  }

  for (const col of COLUMNS) {
    const el = document.querySelector(`#codex-col-${col.key}`);
    const count = document.querySelector(`#codex-count-${col.key}`);
    const colTasks = filtered.filter(t => t.status === col.key);
    if (count) count.textContent = colTasks.length;
    if (!el) continue;
    if (!colTasks.length) {
      el.innerHTML = `<div class="empty-state" style="font-size:0.7rem;padding:16px">No tasks in ${col.label}</div>`;
      continue;
    }

    // COMPLETE column: collapse to 5, show "Show N more" button
    const COMPLETE_VISIBLE = 5;
    if (col.key === 'complete' && colTasks.length > COMPLETE_VISIBLE) {
      const sorted = [...colTasks].sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));
      const visible = sorted.slice(0, COMPLETE_VISIBLE);
      const hidden = sorted.slice(COMPLETE_VISIBLE);
      el.innerHTML = visible.map(taskCardHtml).join('') +
        `<div class="codex-complete-hidden" style="display:none">${hidden.map(taskCardHtml).join('')}</div>` +
        `<button class="codex-show-more" data-expanded="false">Show ${hidden.length} more</button>`;
      el.querySelector('.codex-show-more')?.addEventListener('click', (e) => {
        const btn = e.target;
        const hiddenDiv = el.querySelector('.codex-complete-hidden');
        if (btn.dataset.expanded === 'false') {
          hiddenDiv.style.display = '';
          btn.textContent = 'Show less';
          btn.dataset.expanded = 'true';
        } else {
          hiddenDiv.style.display = 'none';
          btn.textContent = `Show ${hidden.length} more`;
          btn.dataset.expanded = 'false';
        }
      });
    } else {
      el.innerHTML = colTasks.map(taskCardHtml).join('');
    }

    // Bind drag events + click to edit / shift+click to select
    el.querySelectorAll('.codex-task-card').forEach(card => {
      card.addEventListener('dragstart', onDragStart);
      card.addEventListener('dragend', onDragEnd);
      card.addEventListener('click', (e) => {
        const taskId = card.dataset.taskId;
        if (e.shiftKey) {
          e.preventDefault();
          if (selectedTaskIds.has(taskId)) {
            selectedTaskIds.delete(taskId);
            card.classList.remove('selected');
          } else {
            selectedTaskIds.add(taskId);
            card.classList.add('selected');
          }
          lastClickedTaskId = taskId;
          updateBulkToolbar();
          return;
        }
        // Normal click opens modal only if no selection active
        if (selectedTaskIds.size > 0) {
          // Clicking without shift clears selection and opens modal
          clearSelection();
        }
        openModal(taskId);
      });
      // Restore selected state after re-render
      if (selectedTaskIds.has(card.dataset.taskId)) {
        card.classList.add('selected');
      }
    });
  }
}

const SENSITIVITY_BADGE_COLORS = {
  public: 'var(--green-primary)',
  internal: 'var(--blue-primary)',
  confidential: 'var(--amber-primary)',
  restricted: 'var(--danger)',
};

const CATEGORY_ICONS = {
  personal: '👤',
  professional: '💼',
  hybrid: '🔗',
  system: '⚙',
  general: '',
};

function taskCardHtml(t) {
  const priColor = PRIORITY_COLORS[t.priority] || 'var(--text-muted)';
  const subtasks = parseJson(t.subtasks, []);
  const doneCount = subtasks.filter(s => s.done).length;
  const tags = parseJson(t.tags, []);
  const isAgent = t.origin && t.origin !== 'system';
  const originBadge = isAgent
    ? `<span class="codex-origin-badge codex-origin-agent" title="Origin: ${escapeHtml(t.origin)}">⚙</span>`
    : `<span class="codex-origin-badge codex-origin-human" title="Origin: system">📋</span>`;

  const sensitivity = t.sensitivity || 'internal';
  const sensBadgeColor = SENSITIVITY_BADGE_COLORS[sensitivity] || 'var(--text-muted)';
  const sensBadge = sensitivity !== 'internal'
    ? `<span class="codex-sensitivity-badge" style="border-color:${sensBadgeColor};color:${sensBadgeColor}" title="Sensitivity: ${sensitivity}">${sensitivity.toUpperCase().slice(0, 4)}</span>`
    : '';

  const category = t.category || 'general';
  const catIcon = CATEGORY_ICONS[category] || '';
  const catBadge = catIcon ? `<span class="codex-category-badge" title="Category: ${category}">${catIcon}</span>` : '';

  return `
    <div class="codex-task-card card fade-in" draggable="true"
         data-task-id="${escapeHtml(t.id)}">
      <div class="codex-card-top">
        ${originBadge}
        ${catBadge}
        ${t.priority !== 'standard' ? `<span class="codex-priority-dot" style="background:${priColor}"></span>` : ''}
        <span class="codex-card-title">${escapeHtml(t.title)}</span>
        ${sensBadge}
      </div>
      ${t.description ? `<div class="codex-card-desc">${escapeHtml(t.description).slice(0, 100)}${t.description.length > 100 ? '…' : ''}</div>` : ''}
      <div class="codex-card-footer">
        ${t.assignee ? `<span class="codex-assignee" title="Assignee">${escapeHtml(t.assignee)}</span>` : ''}
        ${tags.length ? `<span class="codex-tag">${tags.map(escapeHtml).join('</span><span class="codex-tag">')}</span>` : ''}
        ${t.oracle ? `<span class="codex-oracle">⚙ ${escapeHtml(t.oracle)}</span>` : ''}
        ${subtasks.length ? `<span class="codex-subtask-count">${doneCount}/${subtasks.length}</span>` : ''}
        ${t.cost_usd > 0 ? `<span class="codex-cost">${formatCost(t.cost_usd)}</span>` : ''}
      </div>
    </div>
  `;
}

function parseJson(val, fallback) {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try { return JSON.parse(val); } catch { return fallback; }
}

// ─── Validation helpers ──────────────────────────────
const DESC_MAX_LENGTH = 500;

function updateDescCharCount() {
  const desc = document.querySelector('#cm-desc');
  const counter = document.querySelector('#cm-desc-count');
  if (!desc || !counter) return;
  const len = desc.value.length;
  counter.textContent = len;
  counter.closest('.codex-char-count').classList.toggle('over-limit', len >= DESC_MAX_LENGTH);
}

function validateModal() {
  let valid = true;
  const titleEl = document.querySelector('#cm-title');
  const titleGroup = document.querySelector('#cm-title-group');
  if (!titleEl.value.trim()) {
    titleGroup.classList.add('invalid');
    if (valid) titleEl.focus();
    valid = false;
  } else {
    titleGroup.classList.remove('invalid');
  }
  return valid;
}

// ─── Task Modal ──────────────────────────────────────
function openModal(taskId) {
  const modal = document.querySelector('#codex-modal');
  const form = document.querySelector('#codex-modal-form');
  form.reset();
  document.querySelector('#cm-subtasks').innerHTML = '';
  document.querySelector('#cm-title-group').classList.remove('invalid');
  document.querySelector('#cm-save-btn').disabled = false;

  // Reset to Details tab
  document.querySelectorAll('#cm-tabs .modal-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === 'details'));
  document.querySelectorAll('#codex-modal-form .modal-tab-content').forEach(c => c.classList.toggle('active', c.dataset.tab === 'details'));

  if (taskId) {
    const t = (state.tasks || []).find(x => x.id === taskId);
    if (!t) return;
    document.querySelector('#codex-modal-title').textContent = 'Edit Task';
    document.querySelector('#cm-id').value = t.id;
    document.querySelector('#cm-title').value = t.title;
    document.querySelector('#cm-desc').value = t.description || '';
    document.querySelector('#cm-status').value = t.status;
    document.querySelector('#cm-priority').value = t.priority || 'standard';
    document.querySelector('#cm-oracle').value = t.oracle || '';
    document.querySelector('#cm-assignee').value = t.assignee || '';
    document.querySelector('#cm-tags').value = parseJson(t.tags, []).join(', ');
    document.querySelector('#cm-origin-ref').value = t.origin_ref || '';
    document.querySelector('#cm-category').value = t.category || 'general';
    document.querySelector('#cm-sensitivity').value = t.sensitivity || 'internal';
    document.querySelector('#cm-domains').value = parseJson(t.domains, []).join(', ');
    document.querySelector('#cm-delete').style.display = '';
    document.querySelector('#cm-meta').style.display = '';
    document.querySelector('#cm-origin').textContent = t.origin || '—';
    document.querySelector('#cm-assignee-display').textContent = t.assignee || '—';
    document.querySelector('#cm-created').textContent = t.created_at ? new Date(t.created_at).toLocaleString() : '—';
    document.querySelector('#cm-updated').textContent = t.updated_at ? new Date(t.updated_at).toLocaleString() : '—';
    document.querySelector('#cm-cost').textContent = t.cost_usd ? formatCost(t.cost_usd) : '—';
    document.querySelector('#cm-tokens').textContent = (t.tokens_in || t.tokens_out)
      ? `${(t.tokens_in || 0).toLocaleString()} in / ${(t.tokens_out || 0).toLocaleString()} out` : '—';

    // Activity log — render as timeline
    const actLog = parseJson(t.activity_log, []);
    const historyTab = document.querySelector('#cm-history-tab');
    const actEntries = document.querySelector('#cm-activity-entries');
    if (actLog.length) {
      historyTab.style.display = '';
      actEntries.innerHTML = renderActivityTimeline(actLog);
    } else {
      historyTab.style.display = 'none';
      actEntries.innerHTML = '<div class="empty-state" style="font-size:0.7rem;padding:12px">No activity recorded</div>';
    }

    // Load subtasks
    const subtasks = parseJson(t.subtasks, []);
    for (const st of subtasks) addSubtaskRow(null, st);
  } else {
    document.querySelector('#codex-modal-title').textContent = 'New Task';
    document.querySelector('#cm-id').value = '';
    document.querySelector('#cm-priority').value = 'standard';
    document.querySelector('#cm-assignee').value = '';
    document.querySelector('#cm-delete').style.display = 'none';
    document.querySelector('#cm-meta').style.display = 'none';
    document.querySelector('#cm-history-tab').style.display = 'none';
  }

  updateDescCharCount();
  modal.style.display = '';
  document.querySelector('#cm-title').focus();
}

function renderActivityTimeline(entries) {
  if (!entries.length) return '';
  const sorted = entries.slice().reverse().slice(0, 30);
  return `<div class="timeline">${sorted.map(e => {
    const ts = e.ts ? new Date(e.ts) : null;
    const timeStr = ts ? formatAge(Date.now() - ts.getTime()) + ' ago' : '';
    const subtasksHtml = e.subtasks?.length ? `
      <div class="timeline-subtasks">
        ${e.subtasks.map(s => `
          <div class="timeline-subtask">
            <input type="checkbox" ${s.done ? 'checked' : ''} disabled>
            <span>${escapeHtml(s.text || '')}</span>
          </div>
        `).join('')}
      </div>
    ` : '';
    return `
      <div class="timeline-entry">
        <div class="timeline-dot"></div>
        <div class="timeline-time">${escapeHtml(timeStr)}</div>
        <div class="timeline-action">${escapeHtml(e.action || '')}</div>
        ${e.detail ? `<div class="timeline-detail">${escapeHtml(e.detail)}</div>` : ''}
        ${subtasksHtml}
      </div>
    `;
  }).join('')}</div>`;
}

function closeModal() {
  document.querySelector('#codex-modal').style.display = 'none';
}

function addSubtaskRow(e, subtask) {
  const container = document.querySelector('#cm-subtasks');
  const row = document.createElement('div');
  row.className = 'codex-subtask-row';
  row.innerHTML = `
    <input type="checkbox" class="codex-st-done" ${subtask?.done ? 'checked' : ''}>
    <input type="text" class="codex-st-text" value="${escapeHtml(subtask?.text || '')}" placeholder="Subtask description">
    <button type="button" class="btn btn-small btn-red codex-st-remove">✕</button>
  `;
  row.querySelector('.codex-st-remove').addEventListener('click', () => row.remove());
  container.appendChild(row);
  if (!subtask) row.querySelector('.codex-st-text').focus();
}

function gatherSubtasks() {
  const rows = document.querySelectorAll('#cm-subtasks .codex-subtask-row');
  const subtasks = [];
  for (const row of rows) {
    const text = row.querySelector('.codex-st-text').value.trim();
    if (!text) continue;
    subtasks.push({ text, done: row.querySelector('.codex-st-done').checked });
  }
  return subtasks;
}

async function saveTask() {
  if (!validateModal()) return;

  const saveBtn = document.querySelector('#cm-save-btn');
  const id = document.querySelector('#cm-id').value;
  const title = document.querySelector('#cm-title').value.trim();

  const body = {
    title,
    description: document.querySelector('#cm-desc').value.trim(),
    status: document.querySelector('#cm-status').value,
    priority: document.querySelector('#cm-priority').value,
    oracle: document.querySelector('#cm-oracle').value.trim(),
    assignee: document.querySelector('#cm-assignee').value.trim(),
    tags: document.querySelector('#cm-tags').value.split(',').map(s => s.trim()).filter(Boolean),
    subtasks: gatherSubtasks(),
    category: document.querySelector('#cm-category').value,
    sensitivity: document.querySelector('#cm-sensitivity').value,
    domains: document.querySelector('#cm-domains').value.split(',').map(s => s.trim()).filter(Boolean),
  };

  // Prevent double-submit
  saveBtn.disabled = true;
  try {
    if (id) {
      await api(`/api/tasks/${encodeURIComponent(id)}`, { method: 'PUT', body });
    } else {
      await api('/api/tasks', { method: 'POST', body });
    }
    closeModal();
    loadTasks();
  } catch (err) {
    console.error('Save task failed:', err);
    saveBtn.disabled = false;
  }
}

function deleteCurrentTask() {
  const id = document.querySelector('#cm-id').value;
  if (!id) return;

  const task = (state.tasks || []).find(x => x.id === id);
  const taskTitle = task ? task.title : 'Mission';
  closeModal();

  // Optimistically remove from local state for immediate UI feedback
  const previousTasks = [...(state.tasks || [])];
  state.tasks = (state.tasks || []).filter(t => t.id !== id);
  renderTasks();

  // Show undo toast — actual API deletion happens only after countdown expires
  window.sanctumUI.showUndoToast(`"${taskTitle}" deleted.`, async () => {
    try {
      await api(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
      loadTasks();
    } catch (err) {
      console.error('Delete task failed:', err);
      state.tasks = previousTasks;
      renderTasks();
      window.sanctumUI.showToast('Failed to delete task.', 'error');
    }
  }, {
    onUndo: () => {
      // Restore local state on undo
      state.tasks = previousTasks;
      renderTasks();
    },
  });
}

// ─── Bulk Operations ─────────────────────────────────
function updateBulkToolbar() {
  const toolbar = document.querySelector('#codex-bulk-toolbar');
  const countEl = document.querySelector('#codex-bulk-count');
  if (!toolbar) return;
  if (selectedTaskIds.size > 0) {
    toolbar.style.display = '';
    if (countEl) countEl.textContent = `${selectedTaskIds.size} selected`;
  } else {
    toolbar.style.display = 'none';
  }
}

function clearSelection() {
  selectedTaskIds.clear();
  lastClickedTaskId = null;
  document.querySelectorAll('.codex-task-card.selected').forEach(c => c.classList.remove('selected'));
  updateBulkToolbar();
}

async function bulkAction(action, fields) {
  if (!selectedTaskIds.size) return;
  const ids = [...selectedTaskIds];
  try {
    await api('/api/tasks/bulk', {
      method: 'POST',
      body: { ids, action, fields },
    });
    clearSelection();
    loadTasks();
  } catch (err) {
    console.error('Bulk action failed:', err);
  }
}
