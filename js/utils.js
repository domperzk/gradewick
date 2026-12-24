import { icon } from './icons.js';

export function makeId(prefix = '_') {
  return prefix + Math.random().toString(36).slice(2, 9);
}

export function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return '';
  }
  return '';
}

export function roundMark(val) {
  const n = parseFloat(val);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 10) / 10;
}

/**
 * Parse a student mark entered as a percentage ("72", "72.5", "72%")
 * or as a fraction ("6/7", "17 / 20", "7.5/10"). Returns a 0–100 number rounded to 1 d.p., or null if invalid.
 */
export function parseMarkInput(raw) {
  const s = String(raw ?? '').trim().replace(/%$/, '').trim();
  if (!s) return null;

  const frac = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (frac) {
    const num = parseFloat(frac[1]);
    const den = parseFloat(frac[2]);
    if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
    return Math.min(100, Math.max(0, Math.round((num / den) * 1000) / 10));
  }

  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n * 10) / 10));
}

export function currentAcademicStartYear(date = new Date()) {
  // Warwick academic year starts in late September; from August onwards show upcoming year.
  return date.getMonth() >= 7 ? date.getFullYear() : date.getFullYear() - 1;
}

export function formatAcademicYear(startYear) {
  return `${startYear}/${String(startYear + 1).slice(-2)}`;
}

export function parseDate(s) {
  if (!s) return null;
  const str = String(s).trim();
  const iso = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3], 12, 0, 0);

  const legacy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (legacy) return new Date(+legacy[3], +legacy[2] - 1, +legacy[1], 12, 0, 0);
  return null;
}

export function fmtDate(s) {
  const d = s instanceof Date ? s : parseDate(s);
  if (!d) return s ? escapeHTML(s) : '—';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function daysUntilDate(dateObj) {
  if (!dateObj) return null;
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const target = new Date(dateObj);
  target.setHours(12, 0, 0, 0);
  return Math.round((target - today) / 86400000);
}

export const STANDARD_CATEGORIES = ['Exam', 'Coursework', 'Essays', 'Class Test', 'Other'];

export const CATEGORIES = {
  Exam: { css: 'cat-exam', icon: 'clipboard', label: 'Exam' },
  Coursework: { css: 'cat-cw', icon: 'fileText', label: 'Coursework' },
  Essays: { css: 'cat-essay', icon: 'bookOpen', label: 'Essays' },
  'Class Test': { css: 'cat-test', icon: 'penTool', label: 'Class Test' },
  Other: { css: 'cat-other', icon: 'layers', label: 'Other' },
};

export function catClass(cat) {
  return (CATEGORIES[cat] || CATEGORIES.Other).css;
}

export function catBadgeHtml(cat) {
  const safeCat = String(cat || 'Coursework');
  const meta = CATEGORIES[safeCat] || { css: 'cat-other', icon: 'layers', label: safeCat };
  return `<span class="cat-badge ${meta.css}">${icon(meta.icon, 11)}${escapeHTML(meta.label)}</span>`;
}

export function inferCategory(name) {
  const n = (name || '').toLowerCase();
  if (
    n.includes('centrally-timetabled examination') ||
    n.includes('take home examination') ||
    n.includes('take-home examination') ||
    n.includes('oral examination') ||
    n.includes('oral exam') ||
    n.includes('final exam') ||
    n.includes('online examination') ||
    n.includes('in-person examination') ||
    (n.includes('examination') && !n.includes('pre-examination')) ||
    /\bexam\b/.test(n)
  ) {
    return 'Exam';
  }
  if (n.includes('essay') || n.includes('dissertation') || n.includes('literature review') || n.includes('book chapter') || n.includes('article review')) {
    return 'Essays';
  }
  if (n.includes('test') || n.includes('quiz') || n.includes('mcq') || n.includes('multiple choice') || n.includes('in-class')) {
    return 'Class Test';
  }
  if (
    n.includes('coursework') || n.includes('assignment') || n.includes('report') || n.includes('project') ||
    n.includes('lab') || n.includes('portfolio') || n.includes('presentation') || n.includes('poster')
  ) {
    return 'Coursework';
  }
  return 'Coursework';
}

export const GITHUB_REPO_URL = 'https://github.com/domperzk/gradewick';

export function buildModuleReportUrl(mod = null) {
  const base = `${GITHUB_REPO_URL}/issues/new`;
  const params = new URLSearchParams();
  if (mod && (mod.code || mod.name)) {
    const code = String(mod.code || '').trim().toUpperCase();
    const name = String(mod.name || '').trim();
    const comps = (mod.components || [])
      .map((c) => `- ${c.name}: ${c.passFail ? 'Pass/Fail' : `${c.weight}%`}`)
      .join('\n') || '- (none listed)';
    params.set('title', `[Module Data] ${code}${name ? ` ${name}` : ''} — wrong weighting / CATS`);
    params.set(
      'body',
      [
        '### Module Details',
        `- **Code:** ${code || 'N/A'}`,
        `- **Title:** ${name || 'N/A'}`,
        `- **Current CATS in Gradewick:** ${mod.cats ?? 'N/A'}`,
        mod.url ? `- **Warwick Module Page:** ${mod.url}` : '',
        '',
        '### Current Weightings in Gradewick',
        comps,
        '',
        '### Correct Weightings / CATS',
        '<!-- Please enter the correct CATS and/or assessment split for your course/stream -->',
        '',
      ]
        .filter((line) => line !== undefined)
        .join('\n')
    );
  } else {
    params.set('title', '[Module Data] Wrong weighting or CATS');
    params.set(
      'body',
      [
        '### Module Details',
        '- **Module Code:** ',
        '- **Module Title:** ',
        '- **Course / Year (if multiple streams):** ',
        '',
        '### Current vs Correct Weightings / CATS',
        '- **Currently in Gradewick:** ',
        '- **Should be:** ',
        '',
      ].join('\n')
    );
  }
  return `${base}?${params.toString()}`;
}

export function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
