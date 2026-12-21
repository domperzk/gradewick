import { APP, DEFAULT_TAB_NAMES } from '../state.js';
import { escapeHTML } from '../utils.js';
import { closeOverlay, isAnyOverlayOpen, openOverlay } from './modal.js';

let _actions = null;
let _items = [];
let _selectedIdx = 0;

function buildCommands(query) {
  const q = String(query || '').trim().toLowerCase();
  const list = [];

  const add = (group, label, sub, run) => {
    const haystack = `${group} ${label} ${sub}`.toLowerCase();
    if (!q || haystack.includes(q)) {
      list.push({ group, label, sub, run });
    }
  };

  // Views & Navigation
  add('Navigation', 'All Years Overview', 'Degree summary & planner', () => _actions.switchOverview());
  APP.years.forEach((yr) => {
    add('Academic Years', yr.label, yr.acyr || `${yr.modules.length} modules`, () => _actions.switchYear(yr.id));
  });

  const curYr = APP.years.find((y) => y.id === APP.activeYear) || APP.years[0];
  if (curYr) {
    Object.entries(DEFAULT_TAB_NAMES).forEach(([key, defName]) => {
      const label = APP.settings.tabNames?.[key] || defName;
      add('Views', label, curYr.label, () => _actions.switchSubtab(curYr.id, key));
    });
  }

  // Tracked modules across all years
  APP.years.forEach((yr) => {
    (yr.modules || []).forEach((mod) => {
      add('Modules', `${mod.code} · ${mod.name}`, `${yr.label} · ${mod.cats} CATS`, () => {
        _actions.openModuleInYear(yr.id, mod.id);
      });
    });
  });

  // Quick Actions
  if (curYr) {
    add('Actions', 'Add module', curYr.label, () => _actions.openAddModule(curYr.id));
  }
  add('Actions', 'Course Setup', 'Import Warwick degree structure', () => _actions.openOnboarding());
  add('Actions', 'Toggle dark mode', APP.settings.darkMode ? 'Switch to light theme' : 'Switch to dark theme', () => _actions.toggleDarkMode());
  add('Actions', 'Print / Save PDF Transcript', 'Academic summary', () => _actions.printTranscript());
  add('Actions', 'Download JSON backup', 'Local backup', () => _actions.exportBackup());
  add('Actions', 'Open Settings', 'Profile, theme, grading boundaries', () => _actions.openSettings());
  add('Actions', 'Open Data & Privacy', 'Storage, import, export', () => _actions.openDataPrivacy());
  add('Actions', 'Open Help & FAQ', 'Documentation', () => _actions.openHelp());

  return list.slice(0, 24);
}

function renderList() {
  const listEl = document.getElementById('cmdList');
  if (!listEl) return;

  if (!_items.length) {
    listEl.innerHTML = '<div class="cmd-empty">No matching commands or modules.</div>';
    return;
  }

  let html = '';
  let lastGroup = '';
  _items.forEach((item, idx) => {
    if (item.group !== lastGroup) {
      html += `<div class="cmd-group-lbl">${escapeHTML(item.group)}</div>`;
      lastGroup = item.group;
    }
    html += `<button type="button" class="cmd-item ${idx === _selectedIdx ? 'selected' : ''}" role="option" aria-selected="${idx === _selectedIdx}" data-cmd-idx="${idx}">
      <span>${escapeHTML(item.label)}</span>
      <span class="cmd-item-sub">${escapeHTML(item.sub)}</span>
    </button>`;
  });
  listEl.innerHTML = html;

  const active = listEl.querySelector('.cmd-item.selected');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function runCommand(idx) {
  const item = _items[idx];
  if (!item) return;
  closeOverlay('cmdPaletteOverlay');
  item.run();
}

export function openCommandPalette() {
  const input = document.getElementById('cmdInput');
  if (input) input.value = '';
  _items = buildCommands('');
  _selectedIdx = 0;
  renderList();
  openOverlay('cmdPaletteOverlay', { focusSelector: '#cmdInput' });
}

export function initCommandPalette(actions) {
  _actions = actions;

  // Show Ctrl+K on non-Mac platforms
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
  const hint = document.getElementById('cmdKbdHint');
  if (hint) hint.textContent = isMac ? '⌘K' : 'Ctrl K';

  document.getElementById('cmdTriggerBtn')?.addEventListener('click', openCommandPalette);

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const overlay = document.getElementById('cmdPaletteOverlay');
      if (overlay?.classList.contains('open')) {
        closeOverlay('cmdPaletteOverlay');
      } else if (!isAnyOverlayOpen()) {
        openCommandPalette();
      }
    }
  });

  const input = document.getElementById('cmdInput');
  input?.addEventListener('input', (e) => {
    _items = buildCommands(e.target.value);
    _selectedIdx = 0;
    renderList();
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (_items.length) {
        _selectedIdx = (_selectedIdx + 1) % _items.length;
        renderList();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (_items.length) {
        _selectedIdx = (_selectedIdx - 1 + _items.length) % _items.length;
        renderList();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      runCommand(_selectedIdx);
    }
  });

  document.getElementById('cmdList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cmd-idx]');
    if (btn) runCommand(Number(btn.dataset.cmdIdx));
  });
}
