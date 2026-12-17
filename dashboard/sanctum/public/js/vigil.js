// ═══════════════════════════════════════════════════════
// VIEW 1 — Overview (Main Dashboard)
// Panels: Sessions, Vitals, LLM Fuel, Crons, Alerts
// ═══════════════════════════════════════════════════════

const { escapeHtml, formatAge, formatTokens, formatCost } = window.sanctumUtils;
const state = window.sanctumState;
const api = window.sanctumApi;

const container = document.querySelector('#view-vigil');

export function init() {
  render();
  // Listen for SSE events
  window.addEventListener('sanctum:sessions', () => renderSessions());
  window.addEventListener('sanctum:system',   (e) => renderVitals(e.detail.vitals));
  window.addEventListener('sanctum:crons',    () => renderCrons());
  window.addEventListener('sanctum:cost',     () => renderFuel());
  window.addEventListener('sanctum:alert',    () => renderAlerts());

  // Clear All alerts button
  document.querySelector('#vigil-clear-alerts')?.addEventListener('click', clearAllAlerts);

  // Buttons inside the panels. Inline onclick handlers are blocked by the page's CSP.
  container.addEventListener('click', onPanelClick);

  // Export audit log
  document.querySelector('#vigil-export-audit')?.addEventListener('click', () => {
    window.open('/api/audit/export', '_blank');
  });

  // Show skeletons while waiting for SSE data
  const skel = window.sanctumUI?.showSkeleton;
  if (skel) {
    if (!state.sessions?.length) skel(document.querySelector('#vigil-sessions'), 2);
    if (!state.vitals) skel(document.querySelector('#vigil-vitals'), 3);
    skel(document.querySelector('#vigil-fuel'), 2);
    if (!state.crons?.length) skel(document.querySelector('#vigil-crons'), 3);
  }

  // Initial render with current state
  renderSessions();
  if (state.vitals) renderVitals(state.vitals);
  renderCrons();
  renderFuel();
  renderAlerts();
  renderPinnedDocs();
  renderSpendChart();
}

function render() {
  container.innerHTML = `
    <div id="vigil-status-banner" class="vigil-status-banner" style="display:none"></div>
    <div class="vigil-grid">
      <div class="panel panel-sessions">
        <div class="panel-header">
          <span class="panel-title">Active Sessions</span>
          <span id="vigil-session-count" style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-muted)">0 sessions</span>
        </div>
        <div class="panel-body">
          <div id="vigil-sessions" class="card-grid"></div>
        </div>
      </div>

      <div class="panel panel-vitals">
        <div class="panel-header">
          <span class="panel-title">System Vitals</span>
        </div>
        <div class="panel-body" id="vigil-vitals"></div>
      </div>

      <div class="panel panel-fuel">
        <div class="panel-header">
          <span class="panel-title">LLM Usage</span>
        </div>
        <div class="panel-body" id="vigil-fuel"></div>
      </div>

      <div class="panel panel-pinned" id="vigil-pinned-panel" style="grid-column:1/-1;display:none">
        <div class="panel-header">
          <span class="panel-title">📌 Pinned Documents</span>
        </div>
        <div class="panel-body" id="vigil-pinned" style="padding:8px"></div>
      </div>

      <div class="panel panel-spend-chart" style="grid-column:1/-1">
        <div class="panel-header">
          <span class="panel-title">LLM Spend (30d)</span>
        </div>
        <div class="panel-body" id="vigil-spend-chart" style="padding:12px;min-height:220px"></div>
      </div>

      <div class="panel panel-crons">
        <div class="panel-header">
          <span class="panel-title">Scheduled Jobs</span>
        </div>
        <div class="panel-body" id="vigil-crons" style="padding:0"></div>
      </div>

      <div class="panel panel-alerts">
        <div class="panel-header">
          <span class="panel-title">Alerts</span>
          <span id="vigil-alert-count" style="margin:0 auto 0 8px;font-family:var(--font-mono);font-size:0.65rem;color:var(--text-muted)"></span>
          <button class="btn btn-small" id="vigil-export-audit" style="margin-left:auto" title="Export audit log as CSV">Export Audit</button>
          <button class="btn btn-small" id="vigil-clear-alerts" style="display:none;margin-left:4px">Clear All</button>
        </div>
        <div class="panel-body" id="vigil-alerts" style="padding:0;max-height:200px;overflow-y:auto"></div>
      </div>
    </div>
  `;
}

// ─── Sessions Panel ──────────────────────────────────

// Derive a meaningful label from session data
function sessionLabel(s) {
  // Parse key for context: agent:main:telegram:direct:ID → "telegram direct"
  const [, agent, source, type] = (s.key || '').split(':');
  if (source === 'cron') return s.label || 'Scheduled job';
  if (s.label) return s.label;
  if (source === 'main') return `Main session (${agent})`;
  return [source, type].filter(Boolean).join(' ') || s.chatType || 'Session';
}

// Derive provider/source icon
function sessionSourceIcon(s) {
  const source = s.channel || (s.key || '').split(':')[2] || '';
  return { main: '◆', telegram: '✈', discord: '⬡', cron: '⏰', subagent: '↳' }[source] || '●';
}

// Running now, used in the last 5 minutes, or older
function sessionStatus(s) {
  if (s.running) return 'active';
  return s.updatedAt && Date.now() - s.updatedAt < 300000 ? 'idle' : 'dormant';
}

function renderSessions() {
  const el = document.querySelector('#vigil-sessions');
  const countEl = document.querySelector('#vigil-session-count');
  if (!el) return;

  const sessions = state.sessions || [];
  countEl.textContent = `${sessions.length} total · ${sessions.filter(s => s.running).length} running`;

  // Update topbar session count
  const indSessions = document.querySelector('#ind-sessions');
  if (indSessions) indSessions.textContent = sessions.length;

  if (!sessions.length) {
    el.innerHTML = '<div class="empty-state">No sessions yet.</div>';
    return;
  }

  // Running first, then most recent
  const sorted = [...sessions].sort((a, b) => Number(b.running) - Number(a.running) || (b.updatedAt || 0) - (a.updatedAt || 0));

  el.innerHTML = sorted.map(s => {
    const ageMs = s.updatedAt ? Date.now() - s.updatedAt : Infinity;
    const status = sessionStatus(s);
    const statusLabel = { active: 'RUNNING', idle: 'IDLE', dormant: 'DORMANT' }[status];
    const label = escapeHtml(sessionLabel(s));
    const icon = sessionSourceIcon(s);
    const model = escapeHtml(s.model || 'unknown');
    const provider = escapeHtml(s.provider || '');
    const context = s.totalTokens != null && s.contextTokens
      ? `${formatTokens(s.totalTokens)} of ${formatTokens(s.contextTokens)} context` : '';
    const age = formatAge(ageMs);
    const sessionId = s.sessionId ? s.sessionId.substring(0, 8) : '';

    return `
      <div class="card ${status} fade-in" data-session="${escapeHtml(s.key || '')}">
        <div class="session-card-header">
          <span class="session-badge ${status}">${statusLabel}</span>
          <span class="session-card-age">${age}</span>
        </div>
        <div class="session-card-label"><span class="session-card-icon">${icon}</span> ${label}</div>
        <div class="session-card-model">${model}${provider ? ` <span class="session-card-provider">via ${provider}</span>` : ''}</div>
        <div class="session-card-meta">
          ${context ? `<span>${context}</span>` : ''}
          ${s.status === 'failed' ? '<span style="color:var(--danger)">last run failed</span>' : ''}
          ${sessionId ? `<span class="session-card-id" title="${escapeHtml(s.sessionId || '')}">${escapeHtml(sessionId)}</span>` : ''}
        </div>
      </div>
    `;
  }).join('');

}

// ─── Vitals Panel ────────────────────────────────────
function renderVitals(vitals) {
  const el = document.querySelector('#vigil-vitals');
  if (!el || !vitals) return;

  const bars = [
    { label: 'CPU', value: vitals.cpu?.load || 0, unit: '%' },
    { label: 'RAM', value: vitals.memory?.percent || 0, unit: '%' },
    { label: 'Disk', value: vitals.disk?.percent || 0, unit: '%' },
  ];

  // Add GPU bar if available
  if (vitals.gpu && vitals.gpu.vramTotal > 0) {
    const vramPct = Math.round((vitals.gpu.vramUsed / vitals.gpu.vramTotal) * 100);
    bars.push({ label: 'VRAM', value: vramPct, unit: '%' });
  }

  el.innerHTML = bars.map(b => {
    const level = b.value > 85 ? 'high' : b.value > 60 ? 'medium' : 'low';
    return `
      <div class="vital-row">
        <span class="vital-label">${b.label}</span>
        <div class="vital-bar">
          <div class="vital-fill ${level}" style="width:${b.value}%"></div>
        </div>
        <span class="vital-value">${b.value.toFixed(0)}${b.unit}</span>
      </div>
    `;
  }).join('') + `
    <div style="margin-top:8px;font-family:var(--font-mono);font-size:0.65rem;color:var(--text-muted)">
      Uptime: ${formatAge((vitals.uptime || 0) * 1000)} ·
      ${vitals.cpu?.cores || '?'} cores ·
      ${vitals.memory ? (vitals.memory.total / (1024 ** 3)).toFixed(0) : '?'} GB RAM
      ${vitals.gpu ? ` · ${escapeHtml(vitals.gpu.name)}` : ''}
    </div>
  `;

  // Update status banner
  updateStatusBanner();
}

function updateStatusBanner() {
  const banner = document.querySelector('#vigil-status-banner');
  if (!banner) return;

  const health = state.providerHealth || {};
  const problems = [];
  if (state.gateway?.ok === false) problems.push(`OpenClaw gateway: ${state.gateway.error}`);
  // Ollama and speech are optional, so being off is a note and not an error.
  const notes = [];
  if (health.ollama && health.ollama.status !== 'ok') notes.push('Ollama is not running');
  if (health.speech && !['ok', 'disabled'].includes(health.speech.status)) notes.push('speech server is not answering');

  const [level, dot, text] = problems.length ? [' critical', 'red', problems.join(' · ')]
    : state.gateway?.ok !== true ? [' degraded', 'amber', 'Checking the OpenClaw gateway…']
    : notes.length ? [' degraded', 'amber', `Gateway is running · ${notes.join(' · ')}`]
    : ['', 'green', 'All systems running'];
  banner.style.display = '';
  banner.className = `vigil-status-banner${level}`;
  banner.innerHTML = `<span class="indicator-dot ${dot}"></span> ${escapeHtml(text)}`;
}

// ─── LLM Fuel Panel ─────────────────────────────────
function renderFuel() {
  const el = document.querySelector('#vigil-fuel');
  if (!el) return;

  const spend = state.spend;
  const orBal = state.orBalance;

  let html = '';

  // OpenRouter Credit
  if (orBal && orBal.usage !== undefined) {
    const used = orBal.usage || 0;
    const limit = orBal.limit || 0;
    const remaining = Math.max(0, limit - used);
    const pct = limit > 0 ? ((remaining / limit) * 100) : 0;
    const level = pct < 15 ? 'high' : pct < 40 ? 'medium' : 'low';
    html += `
      <div class="vital-row">
        <span class="vital-label" style="width:80px">OR Credit</span>
        <div class="vital-bar">
          <div class="vital-fill ${level}" style="width:${pct}%"></div>
        </div>
        <span class="vital-value">$${remaining.toFixed(2)}</span>
      </div>
    `;
    // Update topbar
    const indCredit = document.querySelector('#ind-or-credit');
    if (indCredit) indCredit.textContent = '$' + remaining.toFixed(2);
  }

  // Today's spend, against the daily limit if there is one
  if (spend?.today) {
    const cap = spend.cap || 0;
    const pct = cap > 0 ? Math.min(100, (spend.today.cost / cap) * 100) : 0;
    const level = pct > 85 ? 'high' : pct > 60 ? 'medium' : 'low';
    html += `
      <div class="vital-row">
        <span class="vital-label" style="width:80px">Today</span>
        <div class="vital-bar">
          <div class="vital-fill ${level}" style="width:${pct}%"></div>
        </div>
        <span class="vital-value" style="width:auto;white-space:nowrap">$${spend.today.cost.toFixed(2)}${cap > 0 ? ` / $${cap.toFixed(2)}` : ''}</span>
      </div>
      <div style="font-family:var(--font-mono);font-size:0.65rem;color:var(--text-muted);margin-top:6px">
        7 days: $${spend.week.cost.toFixed(2)} · 30 days: $${spend.month.cost.toFixed(2)}${cap > 0 ? '' : ' · no daily limit set'}
        ${spend.unpriced ? `<br>${spend.unpriced} calls have no known price, so the real cost is higher` : ''}
      </div>
    `;
  }

  // Per-model breakdown (today)
  if (spend?.byModel?.length) {
    html += '<div style="margin-top:12px;font-family:var(--font-mono);font-size:0.65rem;color:var(--text-muted)">';
    for (const row of spend.byModel) {
      html += `<div style="display:flex;justify-content:space-between;padding:2px 0">
        <span>${escapeHtml(row.model)}</span>
        <span style="color:var(--text-primary)">${formatCost(row.cost_usd)}</span>
      </div>`;
    }
    html += '</div>';
  }

  if (!html) {
    html = '<div class="empty-state">Cost data unavailable</div>';
  }
  el.innerHTML = html;
}

// ─── Pinned Documents Panel ──────────────────────────

// Configured in data/pinned-docs.json on the server. Without entries the panel is hidden.
async function renderPinnedDocs() {
  const docs = await api('/api/pinned-docs', { quiet: true }).catch(() => []);
  const el = document.querySelector('#vigil-pinned');
  if (!el || !docs.length) return;
  document.querySelector('#vigil-pinned-panel').style.display = '';

  el.innerHTML = docs.map(doc => {
    const linkHtml = doc.links.map(l => l.url
      ? `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-small" style="margin-right:6px;text-decoration:none">${escapeHtml(l.label)} ↗</a>`
      : `<button class="btn btn-small" style="margin-right:6px" data-open-file="${escapeHtml(l.path)}">${escapeHtml(l.label)}</button>`
    ).join('');
    const tagHtml = doc.tags.map(t =>
      `<span style="font-size:0.6rem;padding:1px 6px;border-radius:8px;background:var(--bg-hover);color:var(--text-muted)">${escapeHtml(t)}</span>`
    ).join(' ');

    return `
      <div style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:8px;background:var(--bg-card);margin-bottom:6px">
        <span style="font-size:1.4rem;line-height:1">${escapeHtml(doc.icon)}</span>
        <div style="flex:1;min-width:0">
          <div style="font-weight:600;font-size:0.85rem;margin-bottom:2px">${escapeHtml(doc.title)}</div>
          <div style="font-size:0.72rem;color:var(--text-muted);margin-bottom:6px">${escapeHtml(doc.description)}</div>
          <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">${linkHtml}${tagHtml}</div>
        </div>
      </div>
    `;
  }).join('');
}

// ─── Spend Chart Panel ───────────────────────────────
async function renderSpendChart() {
  const el = document.querySelector('#vigil-spend-chart');
  if (!el || typeof d3 === 'undefined') return;

  let data;
  try {
    data = await api('/api/spend/history?days=30', { quiet: true });
  } catch (err) {
    el.innerHTML = '<div class="empty-state">Spend history unavailable</div>';
    return;
  }

  const buckets = (data.buckets || []).map(b => ({
    date: new Date(`${b.date}T00:00:00`),
    cost: b.cost_usd || 0,
  }));

  if (!buckets.some(b => b.cost > 0)) {
    el.innerHTML = '<div class="empty-state">No spend in the last 30 days</div>';
    return;
  }

  el.innerHTML = '';

  const margin = { top: 16, right: 24, bottom: 32, left: 48 };
  const width = el.clientWidth - margin.left - margin.right;
  const height = 180;

  const svg = d3.select(el)
    .append('svg')
    .attr('width', width + margin.left + margin.right)
    .attr('height', height + margin.top + margin.bottom)
    .append('g')
    .attr('transform', `translate(${margin.left},${margin.top})`);

  const x = d3.scaleTime()
    .domain(d3.extent(buckets, d => d.date))
    .range([0, width]);

  const y = d3.scaleLinear()
    .domain([0, d3.max(buckets, d => d.cost) || 0.01])
    .nice()
    .range([height, 0]);

  // Area fill
  const area = d3.area()
    .x(d => x(d.date))
    .y0(height)
    .y1(d => y(d.cost))
    .curve(d3.curveMonotoneX);

  svg.append('path')
    .datum(buckets)
    .attr('fill', '#C09000')
    .attr('fill-opacity', 0.12)
    .attr('d', area);

  // Line
  const line = d3.line()
    .x(d => x(d.date))
    .y(d => y(d.cost))
    .curve(d3.curveMonotoneX);

  svg.append('path')
    .datum(buckets)
    .attr('fill', 'none')
    .attr('stroke', '#C09000')
    .attr('stroke-width', 2)
    .attr('d', line);

  // Axes
  svg.append('g')
    .attr('transform', `translate(0,${height})`)
    .call(d3.axisBottom(x).ticks(6).tickFormat(d3.timeFormat('%b %d')))
    .attr('color', 'var(--text-muted)')
    .selectAll('text')
    .attr('fill', 'var(--text-muted)')
    .style('font-size', '10px');

  svg.append('g')
    .call(d3.axisLeft(y).ticks(4).tickFormat(d => '$' + d.toFixed(2)))
    .attr('color', 'var(--text-muted)')
    .selectAll('text')
    .attr('fill', 'var(--text-muted)')
    .style('font-size', '10px');

  // Remove domain lines for cleaner look
  svg.selectAll('.domain').attr('stroke', 'var(--text-muted)').attr('stroke-opacity', 0.3);
  svg.selectAll('.tick line').attr('stroke', 'var(--text-muted)').attr('stroke-opacity', 0.2);

  // Tooltip dots + hover
  const tooltip = d3.select(el)
    .append('div')
    .style('position', 'absolute')
    .style('pointer-events', 'none')
    .style('background', 'rgba(0,0,0,0.85)')
    .style('border', '1px solid rgba(245,158,11,0.4)')
    .style('border-radius', '4px')
    .style('padding', '6px 10px')
    .style('font-size', '11px')
    .style('font-family', 'var(--font-mono)')
    .style('color', 'rgba(255,255,255,0.85)')
    .style('display', 'none');

  // Make container relative for tooltip positioning
  el.style.position = 'relative';

  svg.selectAll('.dot')
    .data(buckets)
    .enter()
    .append('circle')
    .attr('cx', d => x(d.date))
    .attr('cy', d => y(d.cost))
    .attr('r', 3.5)
    .attr('fill', '#C09000')
    .attr('stroke', '#0a0a0f')
    .attr('stroke-width', 1.5)
    .style('cursor', 'pointer')
    .on('mouseenter', (event, d) => {
      const dateStr = d3.timeFormat('%b %d, %Y')(d.date);
      tooltip
        .html(`${dateStr}<br><span style="color:#C09000">$${d.cost.toFixed(4)}</span>`)
        .style('display', 'block')
        .style('left', (event.offsetX + 12) + 'px')
        .style('top', (event.offsetY - 10) + 'px');
    })
    .on('mouseleave', () => tooltip.style('display', 'none'));
}

// ─── Crons Panel ─────────────────────────────────────
function renderCrons() {
  const el = document.querySelector('#vigil-crons');
  if (!el) return;

  const crons = state.crons || [];
  if (!crons.length) {
    el.innerHTML = '<div class="empty-state" style="padding:16px">No scheduled jobs configured</div>';
    return;
  }

  el.innerHTML = `
    <table class="mini-table">
      <thead><tr>
        <th>Job</th>
        <th>Schedule</th>
        <th>Status</th>
        <th>Last Run</th>
        <th></th>
      </tr></thead>
      <tbody>
        ${crons.map(c => {
          const statusColor = c.enabled
            ? (c.state?.lastRunStatus === 'ok' ? 'green' : c.state?.lastRunStatus === 'error' ? 'red' : 'amber')
            : '';
          const lastRun = c.state?.lastRunAtMs ? formatAge(Date.now() - c.state.lastRunAtMs) + ' ago' : '—';
          return `
            <tr>
              <td style="color:var(--text-primary)">${escapeHtml(c.name || c.id)}</td>
              <td>${escapeHtml(c.schedule?.expr || '—')}</td>
              <td>
                ${c.enabled
                  ? `<span class="indicator-dot ${statusColor}" style="display:inline-block;vertical-align:middle"></span>`
                  : '<span style="color:var(--text-muted)">OFF</span>'}
              </td>
              <td>${lastRun}</td>
              <td style="text-align:right">
                <button class="btn btn-small" data-cron-toggle="${escapeHtml(c.id)}" data-enable="${!c.enabled}" aria-label="${c.enabled ? 'Pause' : 'Resume'} ${escapeHtml(c.name || c.id)}">${c.enabled ? '⏸' : '▶'}</button>
                ${c.enabled ? `<button class="btn btn-small btn-amber" data-cron-run="${escapeHtml(c.id)}" aria-label="Run ${escapeHtml(c.name || c.id)} now">⚡</button>` : ''}
              </td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>
  `;
}

// ─── Panel Buttons ───────────────────────────────────
async function onPanelClick(e) {
  const btn = e.target.closest('[data-cron-toggle],[data-cron-run],[data-ack],[data-open-file]');
  if (!btn || btn.disabled) return;
  const { cronToggle, cronRun, ack, openFile } = btn.dataset;
  if (openFile) return window.sanctumOpenFile(openFile);

  btn.disabled = true;
  try {
    if (cronToggle) {
      const enabled = btn.dataset.enable === 'true';
      await api(`/api/crons/${encodeURIComponent(cronToggle)}/toggle`, { method: 'POST', body: { enabled } });
      const job = (state.crons || []).find(c => c.id === cronToggle);
      if (job) job.enabled = enabled;
      window.dispatchEvent(new CustomEvent('sanctum:crons', { detail: state.crons }));
    } else if (cronRun) {
      await api(`/api/crons/${encodeURIComponent(cronRun)}/run`, { method: 'POST' });
      window.sanctumUI.showToast('Job started', 'success');
    } else if (ack) {
      await api(`/api/alerts/${ack}/ack`, { method: 'POST' });
      state.alerts = state.alerts.filter(a => a.id !== Number(ack));
      renderAlerts();
    }
  } catch (err) {
    console.error('Action failed:', err); // api() already showed it
  } finally {
    btn.disabled = false;
  }
}

// ─── Alerts Panel ────────────────────────────────────
function renderAlerts() {
  const el = document.querySelector('#vigil-alerts');
  if (!el) return;
  const alerts = state.alerts || [];
  const clearBtn = document.querySelector('#vigil-clear-alerts');

  if (!alerts.length) {
    el.innerHTML = '<div class="empty-state" style="padding:16px">No alerts</div>';
    if (clearBtn) clearBtn.style.display = 'none';
    document.querySelector('#vigil-alert-count').textContent = '';
    return;
  }
  el.innerHTML = alerts.map(a => alertHtml(a)).join('');
  if (clearBtn) clearBtn.style.display = '';
  const countEl = document.querySelector('#vigil-alert-count');
  if (countEl) countEl.textContent = `${alerts.length} active`;
}

function alertHtml(a) {
  const typeStr = (a.type || '').toUpperCase();
  const isCrit = typeStr.includes('KILL') || typeStr.includes('EXCEEDED') || typeStr.includes('CRIT') || typeStr.includes('BREACH') || typeStr.includes('EMERGENCY');
  const isInfo = typeStr.includes('INFO') || typeStr.includes('STATUS');
  const severity = isCrit ? 'crit' : (isInfo ? 'info' : 'warn');
  return `
    <div class="alert-item alert-${severity} fade-in">
      <span class="alert-icon ${severity}"></span>
      <span style="flex:1;color:var(--text-secondary)">${escapeHtml(a.message || a.type)}</span>
      <span style="font-size:0.65rem;color:var(--text-muted)">${a.created_at ? new Date(a.created_at).toLocaleString() : ''}</span>
      <button class="btn btn-small" data-ack="${Number(a.id)}">ACK</button>
    </div>
  `;
}

async function clearAllAlerts() {
  const alerts = state.alerts || [];
  if (!alerts.length) return;
  try {
    await Promise.all(alerts.map(a => api(`/api/alerts/${a.id}/ack`, { method: 'POST', quiet: true })));
    state.alerts = [];
    renderAlerts();
    if (window.sanctumUI) window.sanctumUI.showToast('All alerts cleared', 'success');
  } catch (err) {
    console.error('Clear all alerts failed:', err);
    if (window.sanctumUI) window.sanctumUI.showToast('Failed to clear some alerts', 'error');
  }
}
