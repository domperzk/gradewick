import {
  APP,
  clearAllStorage,
  createDefaultState,
  dismissBackupBanner,
  getStorageBytes,
  migrateData,
  persist,
  recordBackupExported,
  setAppState,
  shouldShowBackupBanner,
  snoozeBackupBanner,
} from './state.js';
import {
  getComponentScore,
  gradeClass,
  modTotal,
  overallDegreeMark,
  totalCats,
  yearMark,
} from './calculations.js';
import { downloadFile, escapeHTML, fmtDate } from './utils.js';
import { alertDialog, closeOverlay, confirmDialog, openOverlay } from './ui/modal.js';
import { showToast } from './ui/toast.js';
import { applyAppearanceFromSettings } from './theme.js';

let _pendingRestoreData = null;
let _onDataChanged = null;

function countWorkspaceStats(data) {
  const years = Array.isArray(data?.years) ? data.years : [];
  const totalModules = years.reduce((s, y) => s + (y.modules?.length || 0), 0);
  const totalComponents = years.reduce(
    (s, y) => s + (y.modules || []).reduce((ms, m) => ms + (m.components?.length || 0), 0),
    0
  );
  const totalMarks = years.reduce((s, y) => {
    const mods = Array.isArray(y.modules) ? y.modules : [];
    return (
      s +
      mods.reduce(
        (ms, m) => ms + (m.components || []).filter((c) => getComponentScore(c, y.marks).hasMark).length,
        0
      )
    );
  }, 0);
  const totalTopics = years.reduce((s, y) => {
    if (!y.checklist) return s;
    return s + Object.values(y.checklist).reduce((cs, cl) => cs + (cl?.topics?.length || 0), 0);
  }, 0);
  const totalTimetableEvents = Object.values(data?.timetables || {}).reduce(
    (s, list) => s + (Array.isArray(list) ? list.length : 0),
    0
  );
  return {
    years: years.length,
    totalModules,
    totalComponents,
    totalMarks,
    totalTopics,
    totalTimetableEvents,
  };
}

export function buildDataHealthSummary() {
  const el = document.getElementById('dataHealthSummary');
  if (!el) return;
  const stats = countWorkspaceStats(APP);
  const storageKB = (getStorageBytes() / 1024).toFixed(1);

  el.innerHTML = `
    <div class="data-health-card">
      <div class="dhc-val">${stats.years}</div>
      <div class="dhc-lbl">Academic years</div>
    </div>
    <div class="data-health-card">
      <div class="dhc-val">${stats.totalModules}</div>
      <div class="dhc-lbl">Modules</div>
    </div>
    <div class="data-health-card">
      <div class="dhc-val">${stats.totalMarks}</div>
      <div class="dhc-lbl">Grades entered</div>
    </div>
    <div class="data-health-card">
      <div class="dhc-val">${stats.totalTopics}</div>
      <div class="dhc-lbl">Revision topics</div>
    </div>
    <div class="data-health-card">
      <div class="dhc-val">${stats.totalTimetableEvents}</div>
      <div class="dhc-lbl">Timetable events</div>
    </div>
    <div class="data-health-card">
      <div class="dhc-val">${storageKB}<span class="dhc-unit"> KB</span></div>
      <div class="dhc-lbl">Storage used</div>
    </div>
  `;
}

export function openDataPrivacy() {
  buildDataHealthSummary();
  openOverlay('dataPrivacyOverlay');
}

export function exportDataJSON() {
  const dateStamp = new Date().toISOString().slice(0, 10);
  downloadFile(`gradewick-backup-${dateStamp}.json`, JSON.stringify(APP, null, 2), 'application/json');
  recordBackupExported();
  hideBackupBanner();
  showToast('JSON backup downloaded.');
}

export function exportDataCSV() {
  const rows = [['Year', 'Academic Year', 'Module Code', 'Module Name', 'CATS', 'Component', 'Category', 'Weight (%)', 'Mark (%)', 'Date']];
  APP.years.forEach((yr) => {
    yr.modules.forEach((mod) => {
      if (!mod.components.length) {
        rows.push([yr.label, yr.acyr || '', mod.code || '', mod.name, mod.cats, '—', '—', '—', '', '']);
      } else {
        mod.components.forEach((c) => {
          const sc = getComponentScore(c, yr.marks);
          const mark = sc.hasMark && sc.effectiveMark !== null ? sc.effectiveMark.toFixed(1) : '';
          const ruleSuffix = sc.subSummary && sc.subSummary.bestOf < sc.subSummary.totalCount
            ? ` (Best ${sc.subSummary.bestOf}/${sc.subSummary.totalCount})`
            : '';
          rows.push([yr.label, yr.acyr || '', mod.code || '', mod.name, mod.cats, `${c.name}${ruleSuffix}`, c.category || '', c.weight, mark, c.date || '']);
        });
      }
    });
  });

  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const dateStamp = new Date().toISOString().slice(0, 10);
  downloadFile(`gradewick-grades-${dateStamp}.csv`, csv, 'text/csv;charset=utf-8');
  showToast('CSV spreadsheet downloaded.');
}

function promptImportJSON() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const parsed = JSON.parse(String(ev.target?.result || ''));
        if (!parsed || !Array.isArray(parsed.years) || !parsed.settings) {
          throw new Error('This file is not a valid Gradewick backup.');
        }
        const previewCopy = migrateData(JSON.parse(JSON.stringify(parsed)));
        _pendingRestoreData = previewCopy;
        openRestorePreview(previewCopy, file.name);
      } catch (err) {
        await alertDialog({
          title: 'Could not read backup',
          message: err.message || 'Invalid JSON file.',
        });
      }
    };
    reader.readAsText(file);
  });
  input.click();
}

function openRestorePreview(data, filename) {
  const stats = countWorkspaceStats(data);
  const statsEl = document.getElementById('restorePreviewStats');
  const metaEl = document.getElementById('restorePreviewMeta');

  if (statsEl) {
    statsEl.innerHTML = `
      <div class="data-health-card"><div class="dhc-val">${stats.years}</div><div class="dhc-lbl">Years</div></div>
      <div class="data-health-card"><div class="dhc-val">${stats.totalModules}</div><div class="dhc-lbl">Modules</div></div>
      <div class="data-health-card"><div class="dhc-val">${stats.totalMarks}</div><div class="dhc-lbl">Grades</div></div>
      <div class="data-health-card"><div class="dhc-val">${stats.totalTopics}</div><div class="dhc-lbl">Topics</div></div>
      <div class="data-health-card"><div class="dhc-val">${stats.totalTimetableEvents}</div><div class="dhc-lbl">Events</div></div>
      <div class="data-health-card"><div class="dhc-val">${stats.totalComponents}</div><div class="dhc-lbl">Assessments</div></div>
    `;
  }
  if (metaEl) {
    const parts = [filename, data.settings?.dept, data.settings?.code].filter(Boolean);
    metaEl.textContent = parts.join(' · ');
  }

  closeOverlay('dataPrivacyOverlay');
  openOverlay('restorePreviewOverlay');
}

function confirmRestore() {
  if (!_pendingRestoreData) return;
  setAppState(_pendingRestoreData);
  _pendingRestoreData = null;
  persist({ recordEdit: false });
  recordBackupExported();
  applyAppearanceFromSettings(APP.settings);
  closeOverlay('restorePreviewOverlay');
  if (typeof _onDataChanged === 'function') _onDataChanged();
  showToast('Backup restored.');
}

async function handleHardReset() {
  const first = await confirmDialog({
    title: 'Reset all Gradewick data?',
    message: 'This permanently deletes all academic years, modules, marks, checklists, class timetables, and settings from this browser.',
    confirmLabel: 'Reset everything',
    danger: true,
  });
  if (!first) return;

  clearAllStorage();
  setAppState(createDefaultState());
  persist({ recordEdit: false });
  applyAppearanceFromSettings(APP.settings);
  closeOverlay('dataPrivacyOverlay');
  hideBackupBanner();
  if (typeof _onDataChanged === 'function') _onDataChanged();
  showToast('All local data has been reset.');
}

// ── Backup Reminder Banner ──────────────────────────────────────────────────
export function refreshBackupBanner() {
  const banner = document.getElementById('backupBanner');
  if (!banner) return;
  banner.hidden = !shouldShowBackupBanner();
}

export function hideBackupBanner() {
  const banner = document.getElementById('backupBanner');
  if (banner) banner.hidden = true;
}

// ── Print / PDF Transcript ──────────────────────────────────────────────────
export function printTranscript() {
  const container = document.getElementById('printTranscript');
  if (!container) return;

  const s = APP.settings;
  const overall = overallDegreeMark();
  const todayStr = fmtDate(new Date());

  const yearsHtml = APP.years.map((yr) => {
    const ym = yearMark(yr);
    const rows = yr.modules.map((m) => {
      const t = modTotal(m, yr.marks);
      const compSummary = m.components.map((c) => {
        const sc = getComponentScore(c, yr.marks);
        const subNote = sc.subSummary && sc.subSummary.bestOf < sc.subSummary.totalCount
          ? `, best ${sc.subSummary.bestOf}/${sc.subSummary.totalCount}`
          : '';
        return `${c.name} (${c.weight}%${subNote}${sc.hasMark && sc.effectiveMark !== null ? `: ${sc.effectiveMark.toFixed(1)}%` : ''})`;
      }).join('; ');
      return `<tr>
        <td class="mono">${escapeHTML(m.code)}</td>
        <td><strong>${escapeHTML(m.name)}</strong>${compSummary ? `<div style="font-size:10.5px;color:#555;margin-top:2px">${escapeHTML(compSummary)}</div>` : ''}</td>
        <td class="pt-num">${m.cats}</td>
        <td class="pt-num">${t !== null ? `${t.toFixed(1)}%` : '—'}</td>
        <td>${t !== null ? escapeHTML(gradeClass(t)) : 'In progress'}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="5">No modules recorded.</td></tr>';

    return `<div class="pt-year">
      <div class="pt-year-hdr">
        <span>${escapeHTML(yr.label)} ${yr.acyr ? `(${escapeHTML(yr.acyr)})` : ''} · ${totalCats(yr)} CATS${yr.weighting ? ` · ${yr.weighting}% degree weight` : ''}</span>
        <span class="mono">${ym !== null ? `${ym.toFixed(1)}% (${escapeHTML(gradeClass(ym))})` : 'No confirmed average'}</span>
      </div>
      <table class="pt-table">
        <thead><tr><th>Code</th><th>Module &amp; Assessments</th><th class="pt-num">CATS</th><th class="pt-num">Mark</th><th>Classification</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }).join('');

  container.innerHTML = `
    <div class="pt-header">
      <div>
        <div class="pt-title">${escapeHTML(s.name ? `${s.name} — Academic Summary` : 'Gradewick Academic Summary')}</div>
        <div class="pt-sub">${escapeHTML([s.uni, s.dept, s.courseTitle || s.code].filter(Boolean).join(' · ') || 'University of Warwick')}</div>
      </div>
      <div class="mono" style="font-size:11px;color:#444">Generated ${escapeHTML(todayStr)}</div>
    </div>
    <div class="pt-summary">
      <div><div style="font-size:10px;text-transform:uppercase;color:#555">Projected Degree Average</div><div class="mono" style="font-size:20px;font-weight:700">${overall !== null ? `${overall.toFixed(1)}%` : '—'}</div></div>
      <div><div style="font-size:10px;text-transform:uppercase;color:#555">Classification</div><div style="font-size:20px;font-weight:700">${overall !== null ? escapeHTML(gradeClass(overall)) : '—'}</div></div>
      <div><div style="font-size:10px;text-transform:uppercase;color:#555">Academic Years</div><div class="mono" style="font-size:20px;font-weight:700">${APP.years.length}</div></div>
    </div>
    ${yearsHtml}
    <div class="pt-footer">Unofficial student-maintained summary exported from Gradewick (local browser storage). Always verify final marks on Tabula / eVision.</div>
  `;

  window.print();
}

export function initDataPrivacy({ onDataChanged }) {
  _onDataChanged = onDataChanged;

  document.getElementById('exportCsvBtn')?.addEventListener('click', exportDataCSV);
  document.getElementById('exportJsonBtn')?.addEventListener('click', exportDataJSON);
  document.getElementById('importJsonBtn')?.addEventListener('click', promptImportJSON);
  document.getElementById('confirmRestoreBtn')?.addEventListener('click', confirmRestore);
  document.getElementById('hardResetBtn')?.addEventListener('click', handleHardReset);
}
