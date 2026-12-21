import {
  APP,
  COLOUR_PRESETS,
  DEFAULT_GRADE_SCALE,
  GRADE_SCALE_PRESETS,
  cloneGradeThresholds,
  persist,
} from './state.js';
import { escapeHTML } from './utils.js';
import { closeOverlay, openOverlay, registerOverlayCloseCallback } from './ui/modal.js';
import { showToast } from './ui/toast.js';

let _settingsSnapshot = null;
let _draftSettings = null;
let _onSettingsSaved = null;
let _onOpenDataPrivacy = null;

// ── WCAG Contrast & Colour Math ─────────────────────────────────────────────
function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { r: 76, g: 29, b: 110 };
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return '#' + [r, g, b].map((v) => clamp(v).toString(16).padStart(2, '0')).join('');
}

function mixRgb(a, b, t) {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

function relLuminance({ r, g, b }) {
  const lin = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(c1, c2) {
  const l1 = relLuminance(c1);
  const l2 = relLuminance(c2);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/** Adjust a base colour toward white (dark theme) or black (light theme) until contrast >= minRatio. */
function ensureContrastAgainst(baseRgb, bgRgb, minRatio, towardLight) {
  const target = towardLight ? { r: 245, g: 245, b: 252 } : { r: 16, g: 16, b: 22 };
  if (contrastRatio(baseRgb, bgRgb) >= minRatio) return baseRgb;
  let lo = 0;
  let hi = 1;
  let best = target;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const candidate = mixRgb(baseRgb, target, mid);
    if (contrastRatio(candidate, bgRgb) >= minRatio) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return best;
}

export function applyAppearanceFromSettings(settings = APP.settings) {
  const isDark = !!settings.darkMode;
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  document.documentElement.setAttribute('data-density', settings.compact ? 'compact' : 'normal');

  const preset = COLOUR_PRESETS[settings.accentPreset] || COLOUR_PRESETS[0];
  const baseHex = settings.accentCustom || (isDark ? preset.dark : preset.light);
  const baseRgb = hexToRgb(baseHex);

  const surfaceRgb = isDark ? { r: 24, g: 24, b: 33 } : { r: 255, g: 255, b: 255 };
  const whiteRgb = { r: 255, g: 255, b: 255 };
  const darkInkRgb = { r: 16, g: 16, b: 22 };

  // Button fill: ensure strong readability with either white or dark ink
  let btnRgb = baseRgb;
  const whiteContrast = contrastRatio(btnRgb, whiteRgb);
  const darkContrast = contrastRatio(btnRgb, darkInkRgb);
  let fgHex = '#FFFFFF';
  if (whiteContrast >= 4.5) {
    fgHex = '#FFFFFF';
  } else if (darkContrast >= 4.5) {
    fgHex = '#101016';
  } else {
    // Mid-luminance colour: darken slightly so white text passes WCAG AA >= 4.5
    btnRgb = ensureContrastAgainst(btnRgb, whiteRgb, 4.6, false);
    fgHex = '#FFFFFF';
  }

  const hoverRgb = mixRgb(btnRgb, isDark ? whiteRgb : darkInkRgb, 0.14);
  const textRgb = ensureContrastAgainst(baseRgb, surfaceRgb, 4.8, isDark);

  const root = document.documentElement.style;
  root.setProperty('--accent', rgbToHex(btnRgb));
  root.setProperty('--accent-hover', rgbToHex(hoverRgb));
  root.setProperty('--accent-fg', fgHex);
  root.setProperty('--accent-text', rgbToHex(textRgb));
  root.setProperty('--accent-bg', `rgba(${Math.round(textRgb.r)}, ${Math.round(textRgb.g)}, ${Math.round(textRgb.b)}, ${isDark ? 0.14 : 0.08})`);
  root.setProperty('--accent-border', `rgba(${Math.round(textRgb.r)}, ${Math.round(textRgb.g)}, ${Math.round(textRgb.b)}, ${isDark ? 0.34 : 0.24})`);
}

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
