import {
  APP,
  COLOUR_PRESETS,
  DEFAULT_GRADE_SCALE,
  GRADE_SCALE_PRESETS,
  cloneGradeThresholds,
  persist,
} from './state.js';
import { escapeHTML } from './utils.js';
import { applyAppearanceFromSettings } from './theme.js';
import { closeOverlay, openOverlay, registerOverlayCloseCallback } from './ui/modal.js';
import { showToast } from './ui/toast.js';

export { applyAppearanceFromSettings };

let _settingsSnapshot = null;
let _draftSettings = null;
let _onSettingsSaved = null;
let _onOpenDataPrivacy = null;

function renderSwatches() {
  const container = document.getElementById('colourSwatches');
  if (!container || !_draftSettings) return;
  const activeIdx = _draftSettings.accentPreset ?? 0;
  const hasCustom = !!_draftSettings.accentCustom;

  container.innerHTML = COLOUR_PRESETS.map((p, i) => {
    const selected = !hasCustom && i === activeIdx;
    const fill = _draftSettings.darkMode ? p.dark : p.light;
    return `<button type="button" class="colour-swatch ${selected ? 'selected' : ''}" role="radio" aria-checked="${selected}" aria-label="${escapeHTML(p.name)}" title="${escapeHTML(p.name)}" data-preset-idx="${i}" style="background:${fill}"></button>`;
  }).join('');
}

function renderBoundariesEditor() {
  const wrap = document.getElementById('customBoundariesWrap');
  if (!wrap || !_draftSettings) return;
  const thresholds = _draftSettings.gradeThresholds || [];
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

export function openEditSettings() {
  _settingsSnapshot = JSON.parse(JSON.stringify(APP.settings));
  _draftSettings = JSON.parse(JSON.stringify(APP.settings));

  document.getElementById('cfg-name').value = _draftSettings.name || '';
  document.getElementById('cfg-uni').value = _draftSettings.uni || '';
  document.getElementById('cfg-dept').value = _draftSettings.dept || '';
  document.getElementById('cfg-code').value = _draftSettings.code || '';
  document.getElementById('cfg-dark').checked = !!_draftSettings.darkMode;
  document.getElementById('cfg-compact').checked = !!_draftSettings.compact;

  const scaleEl = document.getElementById('cfg-gradeScale');
  if (scaleEl) scaleEl.value = _draftSettings.gradeScale || DEFAULT_GRADE_SCALE;

  const preset = COLOUR_PRESETS[_draftSettings.accentPreset] || COLOUR_PRESETS[0];
  const picker = document.getElementById('cfg-customColour');
  if (picker) picker.value = _draftSettings.accentCustom || (_draftSettings.darkMode ? preset.dark : preset.light);

  renderSwatches();
  renderBoundariesEditor();
  openOverlay('settingsOverlay');
}

function rollbackSettingsDraft() {
  if (_settingsSnapshot) {
    applyAppearanceFromSettings(_settingsSnapshot);
  }
  _settingsSnapshot = null;
  _draftSettings = null;
}

function saveSettingsDraft() {
  if (!_draftSettings) return;
  _draftSettings.name = document.getElementById('cfg-name').value.trim();
  _draftSettings.uni = document.getElementById('cfg-uni').value.trim();
  _draftSettings.dept = document.getElementById('cfg-dept').value.trim();
  _draftSettings.code = document.getElementById('cfg-code').value.trim().toUpperCase();
  _draftSettings.darkMode = document.getElementById('cfg-dark').checked;
  _draftSettings.compact = document.getElementById('cfg-compact').checked;

  // Read custom thresholds cleanly
  const wrap = document.getElementById('customBoundariesWrap');
  if (wrap && Array.isArray(_draftSettings.gradeThresholds)) {
    wrap.querySelectorAll('input[data-boundary-idx]').forEach((inp) => {
      const idx = Number(inp.dataset.boundaryIdx);
      const val = parseFloat(inp.value);
      if (Number.isFinite(val) && _draftSettings.gradeThresholds[idx]) {
        _draftSettings.gradeThresholds[idx].min = Math.max(1, Math.min(99, Math.round(val)));
      }
    });
    _draftSettings.gradeThresholds.sort((a, b) => b.min - a.min);
  }

  Object.assign(APP.settings, _draftSettings);
  _settingsSnapshot = null;
  _draftSettings = null;

  persist();
  applyAppearanceFromSettings(APP.settings);
  closeOverlay('settingsOverlay', { invokeCallback: false });
  if (typeof _onSettingsSaved === 'function') _onSettingsSaved();
  showToast('Settings saved.');
}

export function initSettings({ onSaved, onOpenDataPrivacy }) {
  _onSettingsSaved = onSaved;
  _onOpenDataPrivacy = onOpenDataPrivacy;

  // Clicking backdrop/Escape/X rolls back any previewed changes cleanly
  registerOverlayCloseCallback('settingsOverlay', rollbackSettingsDraft);

  document.getElementById('cfg-dark')?.addEventListener('change', (e) => {
    if (!_draftSettings) return;
    _draftSettings.darkMode = e.target.checked;
    applyAppearanceFromSettings(_draftSettings);
    renderSwatches();
  });

  document.getElementById('cfg-compact')?.addEventListener('change', (e) => {
    if (!_draftSettings) return;
    _draftSettings.compact = e.target.checked;
    applyAppearanceFromSettings(_draftSettings);
  });

  document.getElementById('colourSwatches')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.colour-swatch');
    if (!btn || !_draftSettings) return;
    const idx = Number(btn.dataset.presetIdx);
    _draftSettings.accentPreset = idx;
    _draftSettings.accentCustom = '';
    const preset = COLOUR_PRESETS[idx] || COLOUR_PRESETS[0];
    const picker = document.getElementById('cfg-customColour');
    if (picker) picker.value = _draftSettings.darkMode ? preset.dark : preset.light;
    applyAppearanceFromSettings(_draftSettings);
    renderSwatches();
  });

  document.getElementById('cfg-customColour')?.addEventListener('input', (e) => {
    if (!_draftSettings) return;
    _draftSettings.accentCustom = e.target.value;
    applyAppearanceFromSettings(_draftSettings);
    renderSwatches();
  });

  document.getElementById('cfg-gradeScale')?.addEventListener('change', (e) => {
    if (!_draftSettings) return;
    const scale = e.target.value in GRADE_SCALE_PRESETS ? e.target.value : DEFAULT_GRADE_SCALE;
    _draftSettings.gradeScale = scale;
    _draftSettings.gradeThresholds = cloneGradeThresholds(scale);
    renderBoundariesEditor();
  });

  document.getElementById('settingsSaveBtn')?.addEventListener('click', saveSettingsDraft);
  document.getElementById('settingsCancelBtn')?.addEventListener('click', () => closeOverlay('settingsOverlay'));
  document.getElementById('settingsGoDataBtn')?.addEventListener('click', () => {
    closeOverlay('settingsOverlay');
    if (typeof _onOpenDataPrivacy === 'function') _onOpenDataPrivacy();
  });
}
