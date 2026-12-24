import { APP, COLOUR_PRESETS } from './state.js';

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

  let btnRgb = baseRgb;
  const whiteContrast = contrastRatio(btnRgb, whiteRgb);
  const darkContrast = contrastRatio(btnRgb, darkInkRgb);
  let fgHex = '#FFFFFF';
  if (whiteContrast >= 4.5) {
    fgHex = '#FFFFFF';
  } else if (darkContrast >= 4.5) {
    fgHex = '#101016';
  } else {
    btnRgb = ensureContrastAgainst(btnRgb, whiteRgb, 4.6, false);
    fgHex = '#FFFFFF';
  }

  const hoverRgb = mixRgb(btnRgb, isDark ? whiteRgb : darkInkRgb, 0.14);
  const textRgb = ensureContrastAgainst(baseRgb, surfaceRgb, isDark ? 5.8 : 4.8, isDark);

  const root = document.documentElement.style;
  root.setProperty('--accent', rgbToHex(btnRgb));
  root.setProperty('--accent-hover', rgbToHex(hoverRgb));
  root.setProperty('--accent-fg', fgHex);
  root.setProperty('--accent-text', rgbToHex(textRgb));
  root.setProperty('--accent-bg', `rgba(${Math.round(textRgb.r)}, ${Math.round(textRgb.g)}, ${Math.round(textRgb.b)}, ${isDark ? 0.14 : 0.08})`);
  root.setProperty('--accent-border', `rgba(${Math.round(textRgb.r)}, ${Math.round(textRgb.g)}, ${Math.round(textRgb.b)}, ${isDark ? 0.34 : 0.24})`);
}
