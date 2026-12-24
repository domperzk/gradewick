import {
  APP,
  COLOUR_PRESETS,
  CORE_TAB_IDS,
  DEFAULT_GRADE_SCALE,
  DEFAULT_TAB_NAMES,
  GRADE_SCALE_PRESETS,
  TAB_METADATA,
  cloneGradeThresholds,
  isTabVisible,
  persist,
  setTabVisible,
} from './state.js';
import { escapeHTML } from './utils.js';
import { applyAppearanceFromSettings } from './theme.js';
import { closeOverlay, openOverlay, registerOverlayCloseCallback } from './ui/modal.js';

export { applyAppearanceFromSettings };

let _onSettingsChanged = null;
let _onOpenDataPrivacy = null;
let _statusTimer = null;

function pulseSavedStatus() {
  const el = document.getElementById('settingsAutosaveStatus');
  if (!el) return;
  el.textContent = 'Saved';
  el.classList.add('is-saved');
  clearTimeout(_statusTimer);
  _statusTimer = setTimeout(() => {
    el.textContent = 'All changes save automatically';
    el.classList.remove('is-saved');
  }, 1200);
}

function renderSwatches() {
  const container = document.getElementById('colourSwatches');
  if (!container) return;
  const activeIdx = APP.settings.accentPreset ?? 0;
  const hasCustom = !!APP.settings.accentCustom;

  container.innerHTML = COLOUR_PRESETS.map((p, i) => {
    const selected = !hasCustom && i === activeIdx;
    const fill = APP.settings.darkMode ? p.dark : p.light;
    return `<button type="button" class="colour-swatch ${selected ? 'selected' : ''}" role="radio" aria-checked="${selected}" aria-label="${escapeHTML(p.name)}" title="${escapeHTML(p.name)}" data-preset-idx="${i}" style="background:${fill}"></button>`;
  }).join('');
}

function renderTabsEditor() {
  const wrap = document.getElementById('settingsTabsList');
  if (!wrap) return;

  const toggleable = TAB_METADATA.filter((t) => !CORE_TAB_IDS.includes(t.id));
  wrap.innerHTML = toggleable.map((t) => {
    const label = APP.settings.tabNames?.[t.id] || DEFAULT_TAB_NAMES[t.id] || t.defaultName;
    const checked = isTabVisible(t.id);
    const badge = t.optional ? '<span class="tab-opt-badge">Optional</span>' : '';
    return `
      <div class="toggle-row">
        <div>
          <div class="toggle-label">${escapeHTML(label)} ${badge}</div>
          <div class="toggle-sub">${escapeHTML(t.desc)}</div>
        </div>
        <label class="toggle-switch">
          <input type="checkbox" data-tab-toggle="${escapeHTML(t.id)}" ${checked ? 'checked' : ''} aria-label="Show ${escapeHTML(label)} tab" />
          <span class="toggle-track"></span>
        </label>
      </div>`;
  }).join('');
}

function renderBoundariesEditor() {
  const wrap = document.getElementById('customBoundariesWrap');
  if (!wrap) return;
  const thresholds = APP.settings.gradeThresholds || [];
  if (!thresholds.length) {
    wrap.innerHTML = '<div class="form-help">Classification labels are disabled in Percentage only mode.</div>';
    return;
  }

  wrap.innerHTML = thresholds.map((t, idx) => {
    const isFail = t.min === 0 && idx === thresholds.length - 1;
    return `<div class="boundary-row">
      <span class="boundary-lbl">
        <span class="boundary-dot" style="background:${escapeHTML(t.color || '#666')}"></span>
        <span>${escapeHTML(t.label)}</span>
      </span>
      ${isFail
        ? '<span class="mono" style="font-size:11.5px;color:var(--tx3)">&lt; lowest pass</span>'
        : `<span class="resit-cap-input-wrap">
            <span class="resit-cap-lbl">Min %</span>
            <input type="number" class="form-inp form-inp-mono form-inp-xs" data-boundary-idx="${idx}" min="1" max="99" step="1" value="${Number(t.min)}" aria-label="Minimum percentage for ${escapeHTML(t.label)}" />
          </span>`}
    </div>`;
  }).join('');
}

function syncProfileFieldsToState({ notify = true } = {}) {
  const nameEl = document.getElementById('cfg-name');
  const uniEl = document.getElementById('cfg-uni');
  const deptEl = document.getElementById('cfg-dept');
  const codeEl = document.getElementById('cfg-code');
  if (!nameEl || !uniEl || !deptEl || !codeEl) return false;

  const nextName = nameEl.value.trim();
  const nextUni = uniEl.value.trim();
  const nextDept = deptEl.value.trim();
  const nextCode = codeEl.value.trim().toUpperCase();

  const changed =
    APP.settings.name !== nextName ||
    APP.settings.uni !== nextUni ||
    APP.settings.dept !== nextDept ||
    APP.settings.code !== nextCode;

  if (!changed) return false;

  APP.settings.name = nextName;
  APP.settings.uni = nextUni;
  APP.settings.dept = nextDept;
  APP.settings.code = nextCode;
  persist({ recordEdit: false });
  if (notify) {
    pulseSavedStatus();
    _onSettingsChanged?.({ headerOnly: true });
  }
  return true;
}

function syncBoundariesToState({ sort = false } = {}) {
  const wrap = document.getElementById('customBoundariesWrap');
  if (!wrap || !Array.isArray(APP.settings.gradeThresholds)) return false;

  let changed = false;
  wrap.querySelectorAll('input[data-boundary-idx]').forEach((inp) => {
    const idx = Number(inp.dataset.boundaryIdx);
    const val = parseFloat(inp.value);
    if (Number.isFinite(val) && APP.settings.gradeThresholds[idx]) {
      const clamped = Math.max(1, Math.min(99, Math.round(val)));
      if (APP.settings.gradeThresholds[idx].min !== clamped) {
        APP.settings.gradeThresholds[idx].min = clamped;
        changed = true;
      }
    }
  });
  if (sort) {
    APP.settings.gradeThresholds.sort((a, b) => b.min - a.min);
  }
  if (changed) {
    persist({ recordEdit: false });
    pulseSavedStatus();
    _onSettingsChanged?.({ fullRender: true });
  }
  return changed;
}

export function openEditSettings({ section = null } = {}) {
  document.getElementById('cfg-name').value = APP.settings.name || '';
  document.getElementById('cfg-uni').value = APP.settings.uni || '';
  document.getElementById('cfg-dept').value = APP.settings.dept || '';
  document.getElementById('cfg-code').value = APP.settings.code || '';
  document.getElementById('cfg-dark').checked = !!APP.settings.darkMode;
  document.getElementById('cfg-compact').checked = !!APP.settings.compact;

  const scaleEl = document.getElementById('cfg-gradeScale');
  if (scaleEl) scaleEl.value = APP.settings.gradeScale || DEFAULT_GRADE_SCALE;

  const preset = COLOUR_PRESETS[APP.settings.accentPreset] || COLOUR_PRESETS[0];
  const picker = document.getElementById('cfg-customColour');
  if (picker) picker.value = APP.settings.accentCustom || (APP.settings.darkMode ? preset.dark : preset.light);

  renderSwatches();
  renderTabsEditor();
  renderBoundariesEditor();
  openOverlay('settingsOverlay');

  if (section === 'tabs') {
    requestAnimationFrame(() => {
      document.getElementById('settingsTabsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
}

export function initSettings({ onSaved, onOpenDataPrivacy }) {
  _onSettingsChanged = onSaved;
  _onOpenDataPrivacy = onOpenDataPrivacy;

  // Closing via X, backdrop, Escape, or Done keeps and flushes all changes automatically
  registerOverlayCloseCallback('settingsOverlay', () => {
    const profileChanged = syncProfileFieldsToState({ notify: false });
    const boundsChanged = syncBoundariesToState({ sort: true });
    if (profileChanged && !boundsChanged) {
      _onSettingsChanged?.({ headerOnly: true });
    }
  });

  // Live profile auto-save
  ['cfg-name', 'cfg-uni', 'cfg-dept', 'cfg-code'].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener('input', () => syncProfileFieldsToState({ notify: true }));
    el?.addEventListener('change', () => syncProfileFieldsToState({ notify: true }));
  });

  // Appearance auto-save
  document.getElementById('cfg-dark')?.addEventListener('change', (e) => {
    APP.settings.darkMode = e.target.checked;
    applyAppearanceFromSettings(APP.settings);
    const preset = COLOUR_PRESETS[APP.settings.accentPreset] || COLOUR_PRESETS[0];
    const picker = document.getElementById('cfg-customColour');
    if (picker && !APP.settings.accentCustom) picker.value = APP.settings.darkMode ? preset.dark : preset.light;
    renderSwatches();
    persist({ recordEdit: false });
    pulseSavedStatus();
  });

  document.getElementById('cfg-compact')?.addEventListener('change', (e) => {
    APP.settings.compact = e.target.checked;
    applyAppearanceFromSettings(APP.settings);
    persist({ recordEdit: false });
    pulseSavedStatus();
  });

  document.getElementById('colourSwatches')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.colour-swatch');
    if (!btn) return;
    const idx = Number(btn.dataset.presetIdx);
    APP.settings.accentPreset = idx;
    APP.settings.accentCustom = '';
    const preset = COLOUR_PRESETS[idx] || COLOUR_PRESETS[0];
    const picker = document.getElementById('cfg-customColour');
    if (picker) picker.value = APP.settings.darkMode ? preset.dark : preset.light;
    applyAppearanceFromSettings(APP.settings);
    renderSwatches();
    persist({ recordEdit: false });
    pulseSavedStatus();
  });

  document.getElementById('cfg-customColour')?.addEventListener('input', (e) => {
    APP.settings.accentCustom = e.target.value;
    applyAppearanceFromSettings(APP.settings);
    renderSwatches();
    persist({ recordEdit: false });
    pulseSavedStatus();
  });

  // Tabs & optional features auto-save
  document.getElementById('settingsTabsList')?.addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-tab-toggle]');
    if (!inp) return;
    const tabId = inp.dataset.tabToggle;
    setTabVisible(tabId, inp.checked);
    persist({ recordEdit: false });
    pulseSavedStatus();
    _onSettingsChanged?.({ tabsChanged: true });
  });

  // Grading scale & boundaries auto-save
  document.getElementById('cfg-gradeScale')?.addEventListener('change', (e) => {
    const scale = e.target.value in GRADE_SCALE_PRESETS ? e.target.value : DEFAULT_GRADE_SCALE;
    APP.settings.gradeScale = scale;
    APP.settings.gradeThresholds = cloneGradeThresholds(scale);
    renderBoundariesEditor();
    persist({ recordEdit: false });
    pulseSavedStatus();
    _onSettingsChanged?.({ fullRender: true });
  });

  document.getElementById('customBoundariesWrap')?.addEventListener('change', () => {
    syncBoundariesToState({ sort: true });
    renderBoundariesEditor();
  });

  document.getElementById('settingsGoDataBtn')?.addEventListener('click', () => {
    closeOverlay('settingsOverlay');
    if (typeof _onOpenDataPrivacy === 'function') _onOpenDataPrivacy();
  });
}
