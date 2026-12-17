// ═══════════════════════════════════════════════════════
// Dashboard UI Primitives — Shared toast, spinner, states
// ═══════════════════════════════════════════════════════

/**
 * Show a non-blocking toast notification.
 * @param {string} message
 * @param {'info'|'success'|'error'|'warning'} type
 */
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;

  container.appendChild(toast);

  // Trigger slide-in animation
  requestAnimationFrame(() => toast.classList.add('visible'));

  // Auto-dismiss after 3s
  setTimeout(() => {
    toast.classList.remove('visible');
    toast.classList.add('dismissing');
    toast.addEventListener('transitionend', () => toast.remove(), { once: true });
    // Fallback removal if transitionend doesn't fire
    setTimeout(() => { if (toast.parentNode) toast.remove(); }, 500);
  }, 3000);
}

/**
 * Show a centered spinner inside a container.
 * @param {HTMLElement} container
 */
function showSpinner(container) {
  if (!container) return;
  container.innerHTML = '<div class="spinner-wrapper"><div class="spinner"></div></div>';
}

/**
 * Semantic helper — no-op since render replaces container content.
 * @param {HTMLElement} container
 */
function hideSpinner(container) {
  // No-op: container will be replaced by the next render call.
}

/**
 * Show an empty state with optional action link.
 * @param {HTMLElement} container
 * @param {string} message
 * @param {{ label: string, onclick: Function }|null} action
 */
function showEmptyState(container, message, action = null) {
  if (!container) return;
  let html = `<div class="empty-state">${window.sanctumUtils.escapeHtml(message)}`;
  if (action) {
    html += `<br><a href="#" class="empty-state-action">${window.sanctumUtils.escapeHtml(action.label)}</a>`;
  }
  html += '</div>';
  container.innerHTML = html;

  if (action) {
    const link = container.querySelector('.empty-state-action');
    if (link) {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        action.onclick();
      });
    }
  }
}

/**
 * Show an error state with red text and retry suggestion.
 * @param {HTMLElement} container
 * @param {string} message
 */
function showError(container, message) {
  if (!container) return;
  container.innerHTML = `<div class="error-state">
    <span class="error-state-icon">!</span>
    <span>${window.sanctumUtils.escapeHtml(message)}</span>
    <br><span class="error-state-hint">Check the console or retry the operation.</span>
  </div>`;
}

/**
 * Show an undo toast with countdown progress bar.
 * After timeoutMs, calls onConfirm. If user clicks Undo, cancels the action.
 * @param {string} message - Text to display (e.g. "Task deleted.")
 * @param {Function} onConfirm - Called when countdown expires (executes the destructive action)
 * @param {Object} [options]
 * @param {number} [options.timeoutMs=5000] - Countdown duration in ms
 * @param {Function} [options.onUndo] - Called when user clicks Undo
 * @returns {Function} cancel - Call to programmatically cancel (same as clicking Undo)
 */
function showUndoToast(message, onConfirm, options = {}) {
  const timeoutMs = options.timeoutMs || 5000;
  const onUndo = options.onUndo || null;
  const container = document.getElementById('toast-container');
  if (!container) { onConfirm(); return () => {}; }

  let cancelled = false;
  let timerHandle = null;

  const toast = document.createElement('div');
  toast.className = 'toast toast-undo';
  toast.innerHTML = `
    <div class="toast-undo-body">
      <span>${window.sanctumUtils.escapeHtml(message)}</span>
      <button class="toast-undo-btn">Undo</button>
    </div>
    <div class="toast-undo-progress" style="width:100%"></div>
  `;

  container.appendChild(toast);
  const progressBar = toast.querySelector('.toast-undo-progress');
  const undoBtn = toast.querySelector('.toast-undo-btn');

  // Animate in
  requestAnimationFrame(() => {
    toast.classList.add('visible');
    // Start progress bar countdown
    progressBar.style.transition = `width ${timeoutMs}ms linear`;
    requestAnimationFrame(() => { progressBar.style.width = '0%'; });
  });

  function dismiss() {
    toast.classList.remove('visible');
    toast.classList.add('dismissing');
    toast.addEventListener('transitionend', () => toast.remove(), { once: true });
    setTimeout(() => { if (toast.parentNode) toast.remove(); }, 500);
  }

  function cancel() {
    if (cancelled) return;
    cancelled = true;
    clearTimeout(timerHandle);
    dismiss();
  }

  undoBtn.addEventListener('click', () => {
    cancel();
    if (onUndo) onUndo();
    showToast('Action undone.', 'info');
  });

  timerHandle = setTimeout(() => {
    if (!cancelled) {
      dismiss();
      onConfirm();
    }
  }, timeoutMs);

  return cancel;
}

/**
 * Show skeleton loading placeholders with shimmer animation.
 * @param {HTMLElement} container
 * @param {number} count - Number of skeleton lines
 */
function showSkeleton(container, count = 3) {
  if (!container) return;
  container.innerHTML = Array.from({ length: count },
    () => '<div class="skeleton-line"></div>'
  ).join('');
}

// Export to global namespace
window.sanctumUI = {
  showToast,
  showUndoToast,
  showSpinner,
  hideSpinner,
  showEmptyState,
  showError,
  showSkeleton,
};
