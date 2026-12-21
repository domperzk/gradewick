let _toastTimer = null;
let _undoHandler = null;

export function initToast() {
  const undoBtn = document.getElementById('toastUndoBtn');
  if (undoBtn) {
    undoBtn.addEventListener('click', () => {
      const fn = _undoHandler;
      hideToast();
      if (typeof fn === 'function') fn();
    });
  }
}

export function hideToast() {
  clearTimeout(_toastTimer);
  _toastTimer = null;
  _undoHandler = null;
  const toast = document.getElementById('toast');
  const undoBtn = document.getElementById('toastUndoBtn');
  if (toast) toast.classList.remove('show');
  if (undoBtn) undoBtn.hidden = true;
}

export function showToast(msg, { undoFn = null, duration = null } = {}) {
  const toast = document.getElementById('toast');
  const textEl = document.getElementById('toastText');
  const undoBtn = document.getElementById('toastUndoBtn');
  if (!toast || !textEl) return;

  clearTimeout(_toastTimer);
  textEl.textContent = msg;
  _undoHandler = typeof undoFn === 'function' ? undoFn : null;
  if (undoBtn) undoBtn.hidden = !_undoHandler;

  toast.classList.add('show');
  const ms = duration ?? (_undoHandler ? 5000 : 2600);
  _toastTimer = setTimeout(() => {
    hideToast();
  }, ms);
}
