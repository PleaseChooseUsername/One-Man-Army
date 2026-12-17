// ═══════════════════════════════════════════════════════
// VIEW 4 — Network (Model Topology / Config)
// Full: model chain, provider health, Tailscale, config
// ═══════════════════════════════════════════════════════

const { escapeHtml, formatAge, formatCost, formatTokens } = window.sanctumUtils;
const state = window.sanctumState;
const api = window.sanctumApi;

const container = document.querySelector('#view-noosphere');

let config = null;
let tailscaleData = null;

export function init() {
  render();
  loadAll();
  // Re-render cost data on SSE updates
  window.addEventListener('sanctum:cost', () => renderProviderStats());
  window.addEventListener('sanctum:system', () => renderProviderStats());
}

async function loadAll() {
  const [cfg, ts] = await Promise.all([
    api('/api/config').catch(() => null),
    api('/api/tailscale').catch(() => null),
  ]);
  config = cfg;
  tailscaleData = ts;
  renderTopology();
  renderProviderStats();
  renderTailscale();
  renderFullConfig();
}

function render() {
  container.innerHTML = `
    <div class="noo-grid">
      <!-- Model chain (full width) -->
      <div class="panel noo-topology-panel">
        <div class="panel-header">
          <span class="panel-title">Model Chain</span>
          <button class="btn btn-small" id="noo-refresh">↻ Refresh</button>
        </div>
        <div class="panel-body" id="noo-topology">
          <div class="empty-state">Loading configuration...</div>
        </div>
      </div>

      <!-- Provider Status -->
      <div class="panel">
        <div class="panel-header">
          <span class="panel-title">Provider Status & Usage</span>
        </div>
        <div class="panel-body" id="noo-providers">
          <div class="empty-state">Loading...</div>
        </div>
      </div>

      <!-- Tailscale -->
      <div class="panel">
        <div class="panel-header">
          <span class="panel-title">Tailscale Network Peers</span>
        </div>
        <div class="panel-body" id="noo-tailscale">
          <div class="empty-state">Loading...</div>
        </div>
      </div>

      <!-- System Summary (collapsible) -->
      <div class="panel noo-config-panel">
        <div class="panel-header" id="noo-config-toggle" style="cursor:pointer">
          <span class="panel-title">▸ System Summary</span>
        </div>
        <div class="panel-body" id="noo-config" style="display:none">
        </div>
      </div>
    </div>
  `;

  // Show skeletons while loading
  const skel = window.sanctumUI?.showSkeleton;
  if (skel) {
    skel(document.querySelector('#noo-topology'), 4);
    skel(document.querySelector('#noo-providers'), 3);
    skel(document.querySelector('#noo-tailscale'), 2);
  }

  document.querySelector('#noo-refresh')?.addEventListener('click', loadAll);
  document.querySelector('#noo-config-toggle')?.addEventListener('click', () => {
    const body = document.querySelector('#noo-config');
    const title = document.querySelector('#noo-config-toggle .panel-title');
    if (body.style.display === 'none') {
      body.style.display = '';
      title.textContent = '▾ System Summary';
    } else {
      body.style.display = 'none';
      title.textContent = '▸ System Summary';
    }
  });
}

// ─── Model Chain ─────────────────────────────────
function renderTopology() {
  const el = document.querySelector('#noo-topology');
  if (!el || !config) {
    if (el) el.innerHTML = '<div class="empty-state">Configuration unavailable</div>';
    return;
  }

  const primary = config.models?.primary || '—';
  const fallbacks = config.models?.fallbacks || [];

  // Extract provider from model string like "anthropic/claude-opus-5-5"
  function parseModel(m) {
    const parts = m.split('/');
    return { provider: parts.length > 1 ? parts[0] : 'unknown', model: parts.length > 1 ? parts.slice(1).join('/') : m };
  }

  const primaryParsed = parseModel(primary);

  el.innerHTML = `
    <div class="noo-chain">
      <!-- Primary model -->
      <div class="noo-oracle-card primary">
        <div class="noo-oracle-crown">★ PRIMARY MODEL</div>
        <div class="noo-oracle-model">${escapeHtml(primaryParsed.model)}</div>
        <div class="noo-oracle-provider">${escapeHtml(primaryParsed.provider)}</div>
      </div>
      ${fallbacks.length ? `
        <div class="noo-chain-arrow">▼ FALLBACK CHAIN</div>
        <div class="noo-fallback-chain">
          ${fallbacks.map((f, i) => {
            const p = parseModel(f);
            return `
              <div class="noo-oracle-card fallback">
                <div class="noo-oracle-rank">${i + 1}</div>
                <div class="noo-oracle-model">${escapeHtml(p.model)}</div>
                <div class="noo-oracle-provider">${escapeHtml(p.provider)}</div>
              </div>
              ${i < fallbacks.length - 1 ? '<span class="noo-chain-connector">→</span>' : ''}
            `;
          }).join('')}
        </div>
      ` : ''}
    </div>
  `;
}

// ─── Provider Status ─────────────────────────────────
function renderProviderStats() {
  const el = document.querySelector('#noo-providers');
  if (!el) return;

  const spend = state.spend;
  const orBal = state.orBalance;
  const health = state.providerHealth || {};

  // Determine known providers from config
  const providers = new Map();
  if (config) {
    const all = [config.models?.primary, ...(config.models?.fallbacks || [])].filter(Boolean);
    for (const m of all) {
      const prov = m.includes('/') ? m.split('/')[0] : 'unknown';
      if (!providers.has(prov)) providers.set(prov, { name: prov, models: [], cost: 0, calls: 0, tokens: 0 });
      providers.get(prov).models.push(m);
    }
  }

  // Merge spend data
  if (spend?.byModel?.length) {
    for (const row of spend.byModel) {
      const prov = row.provider || 'unknown';
      if (!providers.has(prov)) providers.set(prov, { name: prov, models: [], cost: 0, calls: 0, tokens: 0 });
      const p = providers.get(prov);
      const full = `${prov}/${row.model}`;
      if (!p.models.includes(full)) p.models.push(full);
      p.cost += row.cost_usd || 0;
      p.calls += row.calls || 0;
      p.tokens += (row.tokens_in || 0) + (row.tokens_out || 0);
    }
  }

  if (!providers.size) {
    el.innerHTML = '<div class="empty-state">No provider data available</div>';
    return;
  }

  function healthDot(h) {
    if (!h) return { color: 'var(--text-muted)', label: '' };
    if (h.status === 'disabled') return { color: 'var(--text-muted)', label: 'OFF' };
    if (h.status === 'ok') return { color: 'var(--green-primary)', label: 'ONLINE' };
    if (h.status === 'error') return { color: 'var(--amber-primary)', label: 'ERROR' };
    return { color: 'var(--danger)', label: 'OFFLINE' };
  }

  const provList = Array.from(providers.values());

  // Speech is a separate, optional service
  const speech = health.speech;
  const speechDot = healthDot(speech);
  const speechCard = `
    <div class="card noo-provider-card">
      <div class="noo-provider-header">
        <span class="indicator-dot" style="background:${speechDot.color}"></span>
        <span class="noo-provider-name">Voice calls</span>
        <span class="noo-health-badge" style="color:${speechDot.color}">${speechDot.label}</span>
      </div>
      <div class="noo-provider-stats">
        <span>${speech?.status === 'disabled' ? 'Set SPEECH_BASE_URL to turn them on' : 'Speech-to-text and text-to-speech server'}</span>
      </div>
    </div>
  `;

  el.innerHTML = `
    <div class="noo-provider-grid">
      ${provList.map(p => {
        // Only local providers can be checked without spending money
        const dot = healthDot(p.name === 'ollama' ? health.ollama : null);
        // Ollama: show running models
        const ollamaRunning = p.name === 'ollama' && health.ollama?.running?.length
          ? health.ollama.running.map(m => `<span class="noo-model-tag" style="border-color:var(--green-primary)">${escapeHtml(m.name)} (loaded)</span>`).join('')
          : '';
        return `
          <div class="card noo-provider-card">
            <div class="noo-provider-header">
              <span class="indicator-dot" style="background:${dot.color}"></span>
              <span class="noo-provider-name">${escapeHtml(p.name)}</span>
              ${p.name === 'ollama' ? '<span class="noo-free-badge">LOCAL</span>' : ''}
              <span class="noo-health-badge" style="color:${dot.color}">${dot.label}</span>
            </div>
            <div class="noo-provider-models">
              ${p.models.map(m => `<span class="noo-model-tag">${escapeHtml(m.split('/').slice(1).join('/') || m)}</span>`).join('')}
              ${ollamaRunning}
            </div>
            <div class="noo-provider-stats">
              <span>Cost today: ${formatCost(p.cost)}</span>
              ${p.tokens ? `<span>Tokens: ${formatTokens(p.tokens)}</span>` : ''}
            </div>
            ${p.name === 'openrouter' && orBal?.usage !== undefined ? `
              <div class="ord-detail-field" style="margin-top:6px">
                <span class="ord-detail-label">Credit Balance</span>
                <span class="ord-detail-value">$${(Math.max(0, (orBal.limit || 0) - (orBal.usage || 0))).toFixed(2)}</span>
              </div>
            ` : ''}
          </div>
        `;
      }).join('')}
      ${speechCard}
    </div>
  `;
}

// ─── Tailscale Network ───────────────────────────────
function renderTailscale() {
  const el = document.querySelector('#noo-tailscale');
  if (!el) return;

  if (!tailscaleData || tailscaleData.error) {
    el.innerHTML = '<div class="empty-state">Tailscale data unavailable</div>';
    return;
  }

  const self = tailscaleData.Self || {};
  const peers = tailscaleData.Peer || {};
  const peerList = Object.values(peers);

  el.innerHTML = `
    <div class="noo-ts-self">
      <div class="card active" style="margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
          <span class="indicator-dot green"></span>
          <span style="font-family:var(--font-mono);font-weight:600;color:var(--text-primary)">${escapeHtml(self.HostName || 'This Machine')}</span>
          <span class="session-badge active">SELF</span>
        </div>
        <div style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-secondary)">
          ${(self.TailscaleIPs || []).map(ip => escapeHtml(ip)).join(' · ')}
        </div>
        ${self.CurAddr ? `<div style="font-family:var(--font-mono);font-size:0.65rem;color:var(--text-muted);margin-top:2px">relay: ${escapeHtml(self.CurAddr)}</div>` : ''}
      </div>
    </div>
    ${peerList.length ? `
      <div class="noo-ts-peers">
        <table class="mini-table">
          <thead><tr><th>Peer</th><th>IP</th><th>OS</th><th>Status</th><th>Last Seen</th></tr></thead>
          <tbody>
            ${peerList.map(p => {
              const online = p.Online;
              const ips = (p.TailscaleIPs || []).slice(0, 1);
              const lastSeen = p.LastSeen ? formatAge(Date.now() - new Date(p.LastSeen).getTime()) : '—';
              return `
                <tr>
                  <td style="color:var(--text-primary)">${escapeHtml(p.HostName || p.DNSName || '—')}</td>
                  <td>${ips.map(ip => escapeHtml(ip)).join(', ') || '—'}</td>
                  <td>${escapeHtml(p.OS || '—')}</td>
                  <td><span class="indicator-dot ${online ? 'green' : 'red'}" style="display:inline-block;vertical-align:middle"></span> ${online ? 'Online' : 'Offline'}</td>
                  <td>${online ? 'now' : lastSeen + ' ago'}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    ` : '<div class="empty-state">No peers found</div>'}
  `;
}

// ─── System Summary ─────────────────────────────────
function renderFullConfig() {
  const el = document.querySelector('#noo-config');
  if (!el || !config) return;

  const rows = [];
  if (config.tts) {
    rows.push(`<tr><td>TTS</td><td>auto: ${escapeHtml(config.tts.auto)} · provider: ${escapeHtml(config.tts.provider || '—')}</td></tr>`);
  }
  if (config.memorySearch) {
    rows.push(`<tr><td>Memory Search</td><td>${escapeHtml(config.memorySearch.provider || '—')} / ${escapeHtml(config.memorySearch.model || '—')}</td></tr>`);
  }
  if (config.providers?.length) {
    for (const p of config.providers) {
      const modelNames = p.models.map(m => m.name || m.id).join(', ');
      rows.push(`<tr><td>Provider: ${escapeHtml(p.name)}</td><td>${escapeHtml(modelNames) || '—'}</td></tr>`);
    }
  }

  el.innerHTML = rows.length ? `
    <table class="mini-table">
      <thead><tr><th>Setting</th><th>Value</th></tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table>
  ` : '<div class="empty-state">No configuration data</div>';
}
