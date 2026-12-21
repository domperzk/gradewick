// Accessible modal manager with focus trapping, focus restoration,
// Escape handling, clean browser history sync, and custom confirm/alert dialogs.

const _openStack = [];
const _closeCallbacks = new Map();
let _ignoreNextPopState = false;
let _confirmResolve = null;

function getFocusable(container) {
  return [...container.querySelectorAll(
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )].filter((el) => el.offsetParent !== null && !el.hidden);
}

export function registerOverlayCloseCallback(id, fn) {
  _closeCallbacks.set(id, fn);
}

export function isAnyOverlayOpen() {
  return _openStack.length > 0;
}

export function openOverlay(id, { focusSelector = null } = {}) {
  const overlay = document.getElementById(id);
  if (!overlay) return;
  if (_openStack.some((entry) => entry.id === id)) return;

  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  overlay.classList.add('open');
  document.body.classList.add('overlay-is-open');

  let pushedHistory = false;
  try {
    history.pushState({ gradewickModal: id }, '');
    pushedHistory = true;
  } catch { /* ignore */ }

  _openStack.push({ id, opener, pushedHistory });

  requestAnimationFrame(() => {
    const target = focusSelector
      ? overlay.querySelector(focusSelector)
      : overlay.querySelector('input:not([type="hidden"]), select, textarea, button.btn-primary, button');
    if (target && typeof target.focus === 'function') {
      target.focus();
    }
  });
}

export function closeOverlay(id, { fromPopState = false, invokeCallback = true } = {}) {
  const idx = _openStack.findIndex((entry) => entry.id === id);
  const overlay = document.getElementById(id);
  if (overlay) overlay.classList.remove('open');

  let entry = null;
  if (idx !== -1) {
    entry = _openStack.splice(idx, 1)[0];
  }

  if (_openStack.length === 0) {
    document.body.classList.remove('overlay-is-open');
  }

  if (invokeCallback && _closeCallbacks.has(id)) {
    const cb = _closeCallbacks.get(id);
    if (typeof cb === 'function') cb();
  }

  if (entry?.pushedHistory && !fromPopState && history.state?.gradewickModal === id) {
    _ignoreNextPopState = true;
    history.back();
  }

  if (entry?.opener && document.contains(entry.opener)) {
    entry.opener.focus();
  }
}

export function confirmDialog({
  title = 'Confirm action',
  message = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = true,
} = {}) {
  return new Promise((resolve) => {
    const titleEl = document.getElementById('confirmTitle');
    const msgEl = document.getElementById('confirmMessage');
    const okBtn = document.getElementById('confirmOkBtn');
    const cancelBtn = document.getElementById('confirmCancelBtn');

    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    if (okBtn) {
      okBtn.textContent = confirmLabel;
      okBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    }
    if (cancelBtn) {
      cancelBtn.textContent = cancelLabel;
      cancelBtn.hidden = false;
    }

    _confirmResolve = resolve;
    openOverlay('confirmOverlay', { focusSelector: '#confirmCancelBtn' });
  });
}

export function alertDialog({ title = 'Notice', message = '', okLabel = 'Close' } = {}) {
  return new Promise((resolve) => {
    const titleEl = document.getElementById('confirmTitle');
    const msgEl = document.getElementById('confirmMessage');
    const okBtn = document.getElementById('confirmOkBtn');
    const cancelBtn = document.getElementById('confirmCancelBtn');

    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    if (okBtn) {
      okBtn.textContent = okLabel;
      okBtn.className = 'btn btn-primary';
    }
    if (cancelBtn) cancelBtn.hidden = true;

    _confirmResolve = () => resolve();
    openOverlay('confirmOverlay', { focusSelector: '#confirmOkBtn' });
  });
}

function resolveConfirm(result) {
  const fn = _confirmResolve;
  _confirmResolve = null;
  closeOverlay('confirmOverlay', { invokeCallback: false });
  if (typeof fn === 'function') fn(result);
}

export function initModalSystem(onCloseSidebar) {
  // Confirm dialog buttons
  document.getElementById('confirmOkBtn')?.addEventListener('click', () => resolveConfirm(true));
  document.getElementById('confirmCancelBtn')?.addEventListener('click', () => resolveConfirm(false));

  // Backdrop click & data-close-overlay buttons
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-overlay]');
    if (closeBtn) {
      const id = closeBtn.dataset.closeOverlay;
      if (id === 'confirmOverlay') resolveConfirm(false);
      else closeOverlay(id);
      return;
    }

    if (e.target.classList.contains('overlay') && e.target.classList.contains('open')) {
      const id = e.target.id;
      if (id === 'confirmOverlay') resolveConfirm(false);
      else closeOverlay(id);
    }
  });

  // Escape & Tab focus trapping
  document.addEventListener('keydown', (e) => {
    if (_openStack.length > 0) {
      const top = _openStack[_openStack.length - 1];
      const overlay = document.getElementById(top.id);

      if (e.key === 'Escape') {
        e.preventDefault();
        if (top.id === 'confirmOverlay') resolveConfirm(false);
        else closeOverlay(top.id);
        return;
      }

      if (e.key === 'Tab' && overlay) {
        const focusables = getFocusable(overlay);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
      return;
    }

    if (e.key === 'Escape' && typeof onCloseSidebar === 'function') {
      onCloseSidebar();
    }
  });

  window.addEventListener('popstate', () => {
    if (_ignoreNextPopState) {
      _ignoreNextPopState = false;
      return;
    }
    if (_openStack.length > 0) {
      const top = _openStack[_openStack.length - 1];
      if (top.id === 'confirmOverlay') {
        const fn = _confirmResolve;
        _confirmResolve = null;
        closeOverlay('confirmOverlay', { fromPopState: true, invokeCallback: false });
        if (typeof fn === 'function') fn(false);
      } else {
        closeOverlay(top.id, { fromPopState: true });
      }
    }
  });
}
