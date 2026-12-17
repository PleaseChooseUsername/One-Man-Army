// ═══════════════════════════════════════════════════════
// Mission Control — Main Application Controller
// Router, SSE client, auth flow, shared utilities
// ═══════════════════════════════════════════════════════

// ─── State ───────────────────────────────────────────
const state = {
  authenticated: false,
  needsSetup: false,
  sessions: [],
  crons: [],
  vitals: null,
  spend: null,
  orBalance: null,
  alerts: [],
  gateway: null,
  settings: { privacyMode: null, neutralTheme: null, titheCap: null },
};
window.sanctumState = state;

// ─── API Helper ──────────────────────────────────────
// With { quiet: true } errors are only thrown, not shown as a toast.
async function api(path, { quiet = false, ...opts } = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;

  const errMsg = data.error || 'Request failed';
  if (path.startsWith('/api/auth/')) throw new Error(errMsg); // the form shows it
  if (res.status === 401) {
    state.authenticated = false;
    disconnectSSE();
    showAuth();
    throw new Error('Unauthorized');
  }
  if (!quiet && window.sanctumUI) window.sanctumUI.showToast(errMsg, 'error');
  throw new Error(errMsg);
}
window.sanctumApi = api;

// ─── Auth Flow ───────────────────────────────────────
const $ = (sel) => document.querySelector(sel);

function showAuth() {
  $('#auth-overlay').style.display = '';
  $('#topbar').style.display = 'none';
  $('#nav-tabs').style.display = 'none';
  $('#main-content').style.display = 'none';
  $('#conn-status').style.display = 'none';

  if (state.needsSetup) {
    $('#auth-setup').style.display = '';
    $('#auth-login').style.display = 'none';
  } else {
    $('#auth-setup').style.display = 'none';
    $('#auth-login').style.display = '';
  }
}

function showDashboard() {
  $('#auth-overlay').style.display = 'none';
  $('#topbar').style.display = '';
  $('#nav-tabs').style.display = '';
  $('#main-content').style.display = '';
  $('#conn-status').style.display = '';
}

function showError(elId, msg) {
  const el = $(elId);
  el.textContent = msg;
  el.classList.add('visible');
  setTimeout(() => el.classList.remove('visible'), 5000);
}

// Setup step 1: create credentials
let setupToken = '';
$('#setup-submit').addEventListener('click', async () => {
  const username = $('#setup-username').value.trim();
  const password = $('#setup-password').value;
  const confirm = $('#setup-password-confirm').value;
  setupToken = $('#setup-token').value.trim();
  if (!setupToken) return showError('#setup-error', 'Setup token required');
  if (!username || !password) return showError('#setup-error', 'Username and password required');
  if (password.length < 8) return showError('#setup-error', 'Password must be 8+ characters');
  if (password !== confirm) return showError('#setup-error', 'Passwords do not match');
  try {
    const data = await api('/api/auth/setup', { method: 'POST', body: { setupToken, username, password } });
    $('#setup-qr').src = data.qrCode;
    $('#setup-secret').textContent = data.totpSecret;
    $('#setup-step1').style.display = 'none';
    $('#setup-step2').style.display = '';
  } catch (err) {
    showError('#setup-error', err.message);
  }
});

// Setup step 2: verify TOTP
$('#setup-verify').addEventListener('click', async () => {
  const code = $('#setup-totp').value.trim();
  if (code.length !== 6) return showError('#setup-error', 'Enter 6-digit code');
  try {
    await api('/api/auth/verify-totp', { method: 'POST', body: { setupToken, code } });
    state.authenticated = true;
    state.needsSetup = false;
    onAuthenticated();
  } catch (err) {
    showError('#setup-error', err.message);
  }
});

// Login
$('#login-submit').addEventListener('click', async () => {
  const username = $('#login-username').value.trim();
  const password = $('#login-password').value;
  const totpCode = $('#login-totp').value.trim();
  if (!username || !password || !totpCode) return showError('#login-error', 'All fields required');
  try {
    await api('/api/auth/login', { method: 'POST', body: { username, password, totpCode } });
    state.authenticated = true;
    onAuthenticated();
  } catch (err) {
    showError('#login-error', err.message);
  }
});

// Logout
$('#btn-logout').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  // Reload, so nothing from this session stays in the page.
  location.replace('/');
});

// Enter key handling for auth forms
for (const [field, button] of [
  ['#setup-password-confirm', '#setup-submit'], ['#setup-totp', '#setup-verify'],
  ['#login-password', '#login-submit'], ['#login-totp', '#login-submit'],
]) {
  $(field).addEventListener('keydown', (e) => { if (e.key === 'Enter') $(button).click(); });
}

// Focus trap for auth overlay — Tab/Shift+Tab cycles within the visible auth card
$('#auth-overlay').addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const visibleCard = $('#auth-overlay').querySelector('.auth-card[style*="display:"][style*="none"]') ? null :
    [...$('#auth-overlay').querySelectorAll('.auth-card')].find(c => c.style.display !== 'none');
  if (!visibleCard) return;
  const focusable = visibleCard.querySelectorAll('input:not([style*="display: none"]), button:not([style*="display: none"]), [tabindex="0"]');
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
});

// ─── SSE Client ──────────────────────────────────────
let eventSource = null;
let reconnectTimer = null;
let disconnectBannerTimer = null;
let wasDisconnected = false;

function disconnectSSE() {
  clearTimeout(reconnectTimer);
  if (eventSource) { eventSource.close(); eventSource = null; }
}

function connectSSE() {
  disconnectSSE();
  eventSource = new EventSource('/api/events');

  eventSource.onopen = () => {
    $('#conn-status').textContent = '● CONNECTED';
    $('#conn-status').classList.remove('offline');

    // Clear disconnect banner timer
    clearTimeout(disconnectBannerTimer);
    disconnectBannerTimer = null;

    // If we were disconnected, show "LINK RESTORED" briefly
    const banner = $('#disconnect-banner');
    if (wasDisconnected && banner) {
      banner.style.display = '';
      banner.classList.remove('severed');
      banner.classList.add('restored');
      banner.querySelector('.disconnect-banner-text').textContent = 'Connection restored';
      setTimeout(() => {
        banner.style.display = 'none';
        banner.classList.remove('restored');
      }, 2000);
      wasDisconnected = false;
    }
  };

  eventSource.onerror = () => {
    disconnectSSE();
    $('#conn-status').textContent = '○ Disconnected — Reconnecting';
    $('#conn-status').classList.add('offline');

    // Show disconnect banner after 5 seconds of being disconnected
    if (!disconnectBannerTimer) {
      disconnectBannerTimer = setTimeout(() => {
        const banner = $('#disconnect-banner');
        if (banner) {
          wasDisconnected = true;
          banner.style.display = '';
          banner.classList.add('severed');
          banner.classList.remove('restored');
          banner.querySelector('.disconnect-banner-text').textContent =
            'Connection lost — Data feed interrupted. Reconnecting...';
        }
      }, 5000);
    }

    // An ended session looks like a lost connection here, so ask which one it is.
    reconnectTimer = setTimeout(async () => {
      const status = await api('/api/auth/status', { quiet: true }).catch(() => null);
      if (status && !status.authenticated) {
        state.authenticated = false;
        clearTimeout(disconnectBannerTimer);
        disconnectBannerTimer = null;
        $('#disconnect-banner').style.display = 'none';
        return showAuth();
      }
      connectSSE();
    }, 5000);
  };

  // Listen for events
  eventSource.addEventListener('session.update', (e) => {
    state.sessions = JSON.parse(e.data);
    window.dispatchEvent(new CustomEvent('sanctum:sessions', { detail: state.sessions }));
  });
  eventSource.addEventListener('system.update', (e) => {
    const data = JSON.parse(e.data);
    state.vitals = data.vitals;
    state.orBalance = data.orBalance;
    state.providerHealth = data.providerHealth || null;
    state.gateway = data.gateway || null;
    updateGatewayIndicator();
    updateOpenRouterCredit();
    window.dispatchEvent(new CustomEvent('sanctum:system', { detail: data }));
  });
  eventSource.addEventListener('cron.update', (e) => {
    state.crons = JSON.parse(e.data);
    window.dispatchEvent(new CustomEvent('sanctum:crons', { detail: state.crons }));
  });
  eventSource.addEventListener('cost.update', (e) => {
    state.spend = JSON.parse(e.data);
    window.dispatchEvent(new CustomEvent('sanctum:cost', { detail: state.spend }));
    updateTopbarCost();
  });
  eventSource.addEventListener('alert', (e) => {
    const alert = JSON.parse(e.data);
    if (state.alerts.some((a) => a.id === alert.id)) return;
    state.alerts.unshift(alert);
    window.dispatchEvent(new CustomEvent('sanctum:alert', { detail: alert }));
  });
  eventSource.addEventListener('task.update', (e) => {
    window.dispatchEvent(new CustomEvent('sanctum:task', { detail: JSON.parse(e.data) }));
  });
  eventSource.addEventListener('setting.update', (e) => {
    const { key, value } = JSON.parse(e.data);
    state.settings[key] = value;
    if (key === 'neutralTheme') applyTheme(value === 'true');
  });
}

function updateGatewayIndicator() {
  const { ok, error } = state.gateway || {};
  const dot = $('#ind-gateway');
  dot.className = `indicator-dot ${ok === true ? 'green' : ok === false ? 'red' : ''}`;
  dot.title = ok === true ? 'Gateway is answering' : ok === false ? `Gateway problem: ${error}` : 'Checking the gateway';
}

function updateOpenRouterCredit() {
  const { limit, usage } = state.orBalance || {};
  $('#or-credit').style.display = limit ? '' : 'none'; // only with an OpenRouter key that has a limit
  if (limit) $('#ind-or-credit').textContent = `$${Math.max(0, limit - (usage || 0)).toFixed(2)}`;
}

function updateTopbarCost() {
  if (state.spend?.today) {
    $('#ind-cost').textContent = '$' + state.spend.today.cost.toFixed(2);
  }
}

// ─── Router (hash-based URL routing) ─────────────────
const views = {};
const viewModules = {};
const viewNames = ['vigil', 'codex', 'ordination', 'noosphere', 'reliquary'];

function switchView(name, opts = {}) {
  if (!viewNames.includes(name)) return;
  document.querySelectorAll('.view').forEach(v => {
    v.classList.remove('active', 'entering');
  });
  document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
  const view = $(`#view-${name}`);
  const tab = $(`.nav-tab[data-view="${name}"]`);
  if (view) {
    view.classList.add('active', 'entering');
    // Remove entering class after animation completes
    setTimeout(() => view.classList.remove('entering'), 350);
  }
  if (tab) tab.classList.add('active');
  // Initialize view module on first visit
  if (viewModules[name] && !views[name]) {
    views[name] = true;
    viewModules[name].init();
  }
  // Update hash without re-triggering hashchange if already correct
  if (!opts.fromHash) {
    const newHash = `#/${name}`;
    if (location.hash !== newHash) {
      location.hash = newHash;
    }
  }
  // Handle deep link targets after view is ready
  if (opts.deepLink) {
    requestAnimationFrame(() => handleDeepLink(name, opts.deepLink));
  }
}

function handleDeepLink(viewName, deepLink) {
  if (viewName === 'codex' && deepLink.startsWith('task/')) {
    const taskId = decodeURIComponent(deepLink.slice(5));
    if (taskId && viewModules.codex?.openTask) {
      viewModules.codex.openTask(taskId);
    }
  } else if (viewName === 'reliquary' && deepLink.startsWith('file/')) {
    const filePath = decodeURIComponent(deepLink.slice(5));
    if (filePath && viewModules.reliquary?.openFile) {
      viewModules.reliquary.openFile(filePath);
    }
  }
}

/** Open a workspace file in the Knowledge Base view. */
window.sanctumOpenFile = (path) => {
  switchView('reliquary');
  viewModules.reliquary?.openFile(path);
};

function parseHash() {
  const hash = location.hash || '';
  // Match #/viewName or #/viewName/deep/link/path
  const m = hash.match(/^#\/([a-z]+)(?:\/(.+))?$/);
  if (!m) return null;
  return { view: m[1], deepLink: m[2] || null };
}

function onHashChange() {
  if (!state.authenticated) return;
  const parsed = parseHash();
  if (parsed && viewNames.includes(parsed.view)) {
    switchView(parsed.view, { fromHash: true, deepLink: parsed.deepLink });
  }
}

window.addEventListener('hashchange', onHashChange);

document.querySelectorAll('.nav-tab').forEach(tab => {
  tab.addEventListener('click', () => switchView(tab.dataset.view));
});

// ─── Theme Toggle ────────────────────────────────────
function applyTheme(neutral) {
  if (neutral) {
    document.documentElement.setAttribute('data-theme', 'neutral');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
}

$('#btn-theme').addEventListener('click', async () => {
  const current = document.documentElement.getAttribute('data-theme') === 'neutral';
  const next = !current;
  applyTheme(next);
  try {
    await api('/api/settings/neutralTheme', { method: 'PUT', body: { value: String(next) } });
  } catch { /* ignore */ }
});

// ─── Kill All Sessions ───────────────────────────────────
let excommTimer = null;
$('#btn-excommunicate').addEventListener('click', () => {
  const btn = $('#btn-excommunicate');
  if (excommTimer) {
    // Second tap within 3s — execute
    clearTimeout(excommTimer);
    excommTimer = null;
    btn.style.animation = '';
    btn.textContent = 'Stopping…';
    btn.disabled = true;
    api('/api/kill-all', { method: 'POST', body: { reason: 'Kill All button in the dashboard' } })
      .then((r) => window.sanctumUI.showToast(r.message, 'success'))
      .catch((err) => console.error('Kill-all failed:', err)) // api() already showed it
      .finally(() => { btn.disabled = false; btn.textContent = '✕ Kill All'; });
  } else {
    // First tap — confirm
    btn.textContent = '⚠ Tap again to confirm';
    btn.style.animation = 'pulse 0.5s infinite';
    excommTimer = setTimeout(() => {
      btn.textContent = '✕ Kill All';
      btn.style.animation = '';
      excommTimer = null;
    }, 3000);
  }
});

// ─── Initialization ──────────────────────────────────
const emit = (name, detail) => window.dispatchEvent(new CustomEvent(`sanctum:${name}`, { detail }));

let started = false;
async function onAuthenticated() {
  showDashboard();
  connectSSE();
  if (started) return; // logged in again after the session ended: the views are there already
  started = true;

  // Fast, local data first
  const [settings, alerts] = await Promise.all([
    api('/api/settings').catch(() => ({})),
    api('/api/alerts').catch(() => []),
  ]);
  state.settings = settings;
  state.alerts = alerts;
  applyTheme(settings.neutralTheme === 'true');

  // Questions to the gateway take seconds: fill these in when they arrive
  const load = (path, key, event) => api(path, { quiet: true })
    .then((data) => { state[key] = data; emit(event, data); })
    .catch((err) => { state.gateway = { ok: false, error: err.message }; updateGatewayIndicator(); emit(event, state[key]); });
  load('/api/sessions', 'sessions', 'sessions');
  load('/api/crons', 'crons', 'crons');
  load('/api/spend', 'spend', 'cost').then(updateTopbarCost);

  // Load view modules dynamically
  try {
    const vigil = await import('/js/vigil.js');
    viewModules.vigil = vigil;
    vigil.init();
    views.vigil = true;

    // Voice calls are optional: show the button only when the server has them
    try {
      if ((await api('/api/voice/status', { quiet: true })).available) {
        const voiceMod = await import('/js/voice-call.js');
        $('#btn-voice-call').style.display = '';
        $('#btn-voice-call').addEventListener('click', () => voiceMod.openVoiceCall());
      }
    } catch (err) {
      console.error('[dashboard] Failed to load voice-call:', err);
    }
  } catch (err) {
    console.error('[dashboard] Failed to load vigil:', err);
  }

  // Load remaining views in parallel
  const otherViews = ['codex', 'ordination', 'noosphere', 'reliquary'];
  await Promise.all(otherViews.map(async (name) => {
    try {
      const mod = await import(`/js/${name}.js`);
      viewModules[name] = mod;
    } catch (err) {
      console.error(`[dashboard] Failed to load ${name}:`, err);
    }
  }));

  // Navigate to hash route if present, otherwise default to vigil
  const parsed = parseHash();
  if (parsed && viewNames.includes(parsed.view)) {
    switchView(parsed.view, { fromHash: true, deepLink: parsed.deepLink });
  } else {
    location.hash = '#/vigil';
  }
}

async function boot() {
  try {
    const status = await api('/api/auth/status');
    state.needsSetup = status.needsSetup;
    if (status.authenticated) {
      state.authenticated = true;
      onAuthenticated();
    } else {
      showAuth();
    }
  } catch {
    showAuth();
  }

  // Register service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

boot();

// ─── Keyboard Shortcuts ─────────────────────────────
function toggleShortcutsOverlay() {
  const overlay = $('#shortcuts-overlay');
  if (!overlay) return;
  overlay.style.display = overlay.style.display === 'none' ? '' : 'none';
}

function closeAllOverlays() {
  // Close shortcuts overlay
  const shortcuts = $('#shortcuts-overlay');
  if (shortcuts && shortcuts.style.display !== 'none') {
    shortcuts.style.display = 'none';
    return;
  }
  // Close codex modal if open
  const codexModal = $('#codex-modal');
  if (codexModal && codexModal.style.display !== 'none') {
    codexModal.style.display = 'none';
    return;
  }
}

document.addEventListener('keydown', (e) => {
  // Don't trigger shortcuts when typing in inputs
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) {
    if (e.key === 'Escape') {
      e.target.blur();
    }
    return;
  }
  // Don't trigger on modifier combos (except shift for ?)
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (!state.authenticated) return;

  switch (e.key) {
    case '1': switchView('vigil'); break;
    case '2': switchView('codex'); break;
    case '3': switchView('ordination'); break;
    case '4': switchView('noosphere'); break;
    case '5': switchView('reliquary'); break;
    case 'n': {
      // Create new task if on Sprint Board view
      const codexView = $('#view-codex');
      if (codexView && codexView.classList.contains('active')) {
        e.preventDefault();
        const addBtn = $('#codex-add-task');
        if (addBtn) addBtn.click();
      }
      break;
    }
    case '?': {
      e.preventDefault();
      toggleShortcutsOverlay();
      break;
    }
    case 'Escape': {
      closeAllOverlays();
      break;
    }
    case '/': {
      // Focus search input if visible
      const searchInputs = document.querySelectorAll('input[type="text"][placeholder*="earch"], input[type="search"]');
      for (const input of searchInputs) {
        if (input.offsetParent !== null) { // visible
          e.preventDefault();
          input.focus();
          break;
        }
      }
      break;
    }
  }
});

$('#shortcuts-close')?.addEventListener('click', () => {
  $('#shortcuts-overlay').style.display = 'none';
});
// Close shortcuts overlay on backdrop click
$('#shortcuts-overlay')?.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    e.currentTarget.style.display = 'none';
  }
});

// ─── Shared Utilities ────────────────────────────────
window.sanctumUtils = {
  formatAge(ms) {
    if (!ms) return '—';
    const s = Math.floor(ms / 1000);
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
    return `${Math.floor(s / 86400)}d`;
  },
  formatTokens(n) {
    if (!n) return '0';
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
    if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
    return String(n);
  },
  formatBytes(b) {
    if (!b) return '0 B';
    if (b >= 1_073_741_824) return (b / 1_073_741_824).toFixed(1) + ' GB';
    if (b >= 1_048_576) return (b / 1_048_576).toFixed(1) + ' MB';
    return (b / 1024).toFixed(1) + ' KB';
  },
  formatCost(usd) {
    if (!usd) return '$0.00';
    return '$' + usd.toFixed(4);
  },
  escapeHtml(str) {
    if (!str) return '';
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return String(str).replace(/[&<>"']/g, c => map[c]);
  },
};
