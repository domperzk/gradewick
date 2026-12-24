import { APP, getYear, persist } from '../state.js';
import {
  evalSubItems,
  getComponentScore,
  getWeightedComponents,
  gradeClass,
  gradeColor,
  hasEnteredMark,
  hasSubItems,
  modEnteredWeight,
  modPartial,
  modTotal,
  moduleWeightStatus,
  totalCats,
} from '../calculations.js';
import { getCachedModule, isModulesLoaded, loadExamTimetable, lookupModule, searchModules } from '../data.js';
import { applyExamsToYear, getAutoSyncTargetYears, inspectYearOfficialExams } from '../exam-parser.js';
import { undismissExamNotice } from '../exam-periods.js';
import {
  CATEGORIES,
  buildModuleReportUrl,
  catBadgeHtml,
  daysUntilDate,
  escapeHTML,
  fmtDate,
  inferCategory,
  makeId,
  parseDate,
  roundMark,
  sanitizeUrl,
} from '../utils.js';
import { icon } from '../icons.js';
import { closeOverlay, confirmDialog, openOverlay } from '../ui/modal.js';
import { showToast } from '../ui/toast.js';

let _meYid = null;
let _meModId = null;
let _selectedCatalogueMod = null;

let _ceYid = null;
let _ceModId = null;
let _ceCompId = null;
let _ceCategoryManuallyChosen = false;
let _ceSubItems = [];
let _ceBestOf = null;

let _onMutate = null;
let _onOpenDataPrivacy = null;

export function buildModules(yr) {
  const totalYrCats = totalCats(yr);
  const toolbar = `
    <div class="section-toolbar">
      <div class="section-toolbar-meta">${yr.modules.length} module${yr.modules.length !== 1 ? 's' : ''} · ${totalYrCats} CATS total</div>
      <button type="button" class="btn btn-primary btn-sm" data-action="open-add-module" data-yid="${escapeHTML(yr.id)}">
        ${icon('plus', 14)} Add module
      </button>
    </div>`;

  if (!yr.modules || !yr.modules.length) {
    return toolbar + `
      <div class="empty-state-card">
        <div class="empty-state-icon">${icon('book', 22)}</div>
        <div class="empty-state-title">No modules in ${escapeHTML(yr.label)}</div>
        <div class="empty-state-sub">Search 3,399 Warwick modules to load CATS and weightings, or add your own.</div>
        <button type="button" class="btn btn-primary" data-action="open-add-module" data-yid="${escapeHTML(yr.id)}">${icon('plus', 14)} Add module</button>
      </div>`;
  }

  const cardsHtml = yr.modules.map((mod) => {
    const ws = moduleWeightStatus(mod);
    const total = modTotal(mod, yr.marks);
    const partial = modPartial(mod, yr.marks);
    const ew = modEnteredWeight(mod, yr.marks);
    const dictEntry = getCachedModule(mod.code);

    let pillTxt = '—';
    let pillStyle = '';
    if (total !== null) {
      const col = gradeColor(total);
      pillTxt = `${total.toFixed(1)}%`;
      pillStyle = `color:${col};border-color:${col}`;
    } else if (partial && partial.runningAvg !== null) {
      pillTxt = `${partial.runningAvg.toFixed(1)}% (${ew}%)`;
    }

    const safeUrl = sanitizeUrl(mod.url || dictEntry?.url || '');
    const urlLink = safeUrl
      ? `<a href="${escapeHTML(safeUrl)}" target="_blank" rel="noopener noreferrer" class="mod-url-link" title="Open official Warwick module page">${icon('externalLink', 11)} Module page</a>`
      : '';
    const reportLink = `<a href="${escapeHTML(buildModuleReportUrl(mod))}" target="_blank" rel="noopener noreferrer" class="mod-report-link" title="Flag outdated Warwick weighting or CATS on GitHub">${icon('flag', 11)} Report wrong weighting / CATS</a>`;

    const splitText = mod.split || dictEntry?.split || '';
    const isMultipleSplit = splitText.toLowerCase() === 'multiple';
    const splitBadge = splitText
      ? `<span class="mod-split-badge" title="${isMultipleSplit ? 'Warwick lists more than one assessment split for this module. Tap any weight to change it.' : escapeHTML(splitText)}">${escapeHTML(splitText)}</span>`
      : '';
    const multiSplitHint = isMultipleSplit
      ? `<div class="mod-multi-hint">${icon('sliders', 13)} <span>Warwick lists more than one assessment split for this module. Tap any weight below to match yours.</span></div>`
      : '';

    const progress = ws.totalWeight > 0
      ? Math.min(100, Math.max(0, Math.round((ew / ws.totalWeight) * 100)))
      : 0;

    const weightWarnHtml = (ws.hasComponents && !ws.isValid)
      ? `<div class="mod-weight-warn" role="alert">
          <div class="mod-weight-warn-left">
            ${icon('alert', 14)}
            <span>Weights add up to ${ws.totalWeight}%. They need to total 100% for a confirmed mark.</span>
          </div>
          <button type="button" class="btn btn-ghost btn-xs" data-action="normalise-weights" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}">Adjust to 100%</button>
        </div>`
      : '';

    const compRows = (mod.components || []).map((c) => {
      const sc = getComponentScore(c, yr.marks);
      const sub = sc.subSummary;
      const isSub = !!sub;
      const d = parseDate(c.date);
      const du = d ? daysUntilDate(d) : null;

      let statusHtml = '';
      if (sc.isComplete) {
        statusHtml = '<span class="badge badge-ok">Graded</span>';
      } else if (sc.isPartial) {
        statusHtml = `<span class="badge badge-partial">${sub.enteredCount}/${sub.bestOf} graded</span>`;
      } else if (d && du < 0) {
        statusHtml = '<span class="badge badge-overdue">Overdue</span>';
      } else if (d) {
        statusHtml = '<span class="badge badge-pending">Pending</span>';
      } else {
        statusHtml = '<span class="badge badge-nodate">No date</span>';
      }

      const flags = [];
      if (c.passFail) flags.push('<span class="comp-flag">Pass / Fail</span>');
      if (isSub) {
        const ruleTxt = sub.bestOf < sub.totalCount
          ? `Best ${sub.bestOf} of ${sub.totalCount}`
          : `Avg of ${sub.totalCount}`;
        flags.push(`<span class="comp-flag comp-flag-sub">${ruleTxt} · ${sub.enteredCount}/${sub.totalCount}</span>`);
      }
      if (c.cappedAt !== null && c.cappedAt !== undefined) {
        const capApplied = sc.hasMark && sc.rawMark !== null && sc.rawMark > c.cappedAt;
        flags.push(`<span class="comp-flag comp-flag-cap">Cap ${c.cappedAt}%${capApplied ? ` (eff ${sc.effectiveMark.toFixed(1)}%)` : ''}</span>`);
      }

      const subTrayId = `subtray-${yr.id}-${mod.id}-${c.id}`;
      const markCellHtml = isSub
        ? `<div class="comp-mark-wrap comp-mark-sub-wrap">
            <button type="button" class="comp-sub-toggle" data-action="toggle-subitems" data-target="${escapeHTML(subTrayId)}" aria-expanded="false">
              <span class="mono comp-sub-score" style="${sc.effectiveMark !== null ? `color:${gradeColor(sc.effectiveMark)}` : ''}">${sc.effectiveMark !== null ? `${sc.effectiveMark.toFixed(1)}%` : 'Enter'}</span>
              <span class="comp-sub-toggle-lbl">${sub.enteredCount}/${sub.totalCount}</span>
              ${icon('chevronDown', 13, 'comp-sub-chev')}
            </button>
          </div>`
        : `<div class="comp-mark-wrap">
            <input id="inp-${escapeHTML(c.id)}" class="inp inp-num" type="number" inputmode="decimal" min="0" max="100" step="0.1"
                   placeholder="—" value="${sc.hasMark ? escapeHTML(yr.marks?.[c.id]) : ''}"
                   aria-label="Mark for ${escapeHTML(c.name)}"
                   data-action="comp-mark-input" data-yid="${escapeHTML(yr.id)}" data-cid="${escapeHTML(c.id)}" />
            <span class="comp-mark-unit">%</span>
          </div>`;

      const mainRow = `<tr class="${sc.isComplete ? 'is-graded' : ''}">
        <td class="comp-name-cell" data-label="Component">
          <div class="comp-name-txt">${escapeHTML(c.name)}</div>
          ${flags.length ? `<div class="comp-sub-tags">${flags.join('')}</div>` : ''}
        </td>
        <td data-label="Category">${catBadgeHtml(c.category)}</td>
        <td class="comp-wt-cell" data-label="Weight">
          <button type="button" class="comp-wt-btn" title="Edit weight or split into Best N of M"
                  data-action="open-comp-edit" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-cid="${escapeHTML(c.id)}">
            ${c.passFail ? 'P/F' : `${c.weight}%`}
          </button>
        </td>
        <td data-label="Mark">${markCellHtml}</td>
        <td class="comp-date-cell" data-label="Date">${c.date ? fmtDate(c.date) : '—'}</td>
        <td data-label="Status">${statusHtml}</td>
        <td class="comp-actions-cell">
          <button type="button" class="icon-btn" aria-label="Edit ${escapeHTML(c.name)}" title="Edit component"
                  data-action="open-comp-edit" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-cid="${escapeHTML(c.id)}">
            ${icon('edit', 14)}
          </button>
        </td>
      </tr>`;

      if (!isSub) return mainRow;

      const subItemCards = (c.subItems || []).map((si) => {
        const isCounted = sub.countedIds.has(si.id);
        const isDropped = sub.droppedIds.has(si.id);
        const stateCls = isDropped ? 'is-dropped' : isCounted ? 'is-counted' : '';
        const badgeTxt = isDropped ? 'Dropped' : isCounted ? 'Counts' : '';
        return `<div class="subitem-inline-card ${stateCls}">
          <div class="subitem-inline-top">
            <span class="subitem-inline-name">${escapeHTML(si.name)}</span>
            ${badgeTxt ? `<span class="subitem-pill ${isDropped ? 'is-dropped' : 'is-counted'}">${badgeTxt}</span>` : ''}
          </div>
          <div class="comp-mark-wrap">
            <input id="subinp-${escapeHTML(c.id)}-${escapeHTML(si.id)}" class="inp inp-num subitem-inline-inp"
                   type="number" inputmode="decimal" min="0" max="100" step="0.1" placeholder="—"
                   value="${hasEnteredMark(si.mark) ? escapeHTML(si.mark) : ''}"
                   aria-label="${escapeHTML(c.name)} — ${escapeHTML(si.name)} mark"
                   data-action="comp-subitem-mark" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-cid="${escapeHTML(c.id)}" data-siid="${escapeHTML(si.id)}" />
            <span class="comp-mark-unit">%</span>
          </div>
        </div>`;
      }).join('');

      const ruleSummary = sub.bestOf < sub.totalCount
        ? `Best ${sub.bestOf} of ${sub.totalCount} count${sub.droppedIds.size ? ` · ${sub.droppedIds.size} lowest dropped` : ''}`
        : `Average of all ${sub.totalCount} items`;

      const subRow = `<tr class="comp-subitems-row" id="${escapeHTML(subTrayId)}">
        <td colspan="7">
          <div class="subitem-inline-tray">
            <div class="subitem-inline-hdr">
              <div class="subitem-inline-meta">
                <strong>${escapeHTML(ruleSummary)}</strong>
                ${sub.effectiveAvg !== null ? `<span class="mono" style="color:${gradeColor(sub.effectiveAvg)};font-weight:600">→ ${sub.effectiveAvg.toFixed(1)}%</span>` : ''}
              </div>
              <button type="button" class="btn btn-ghost btn-xs"
                      data-action="open-comp-edit" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-cid="${escapeHTML(c.id)}">
                ${icon('sliders', 12)} Edit rule / items
              </button>
            </div>
            <div class="subitem-inline-grid">${subItemCards}</div>
          </div>
        </td>
      </tr>`;

      return mainRow + subRow;
    }).join('');

    let weightedHtml = '';
    if (total !== null) {
      weightedHtml = `<div class="mod-weighted">
        <span class="mod-wlbl">Confirmed module mark</span>
        <span class="mod-wscore" style="color:${gradeColor(total)}">${total.toFixed(1)}% · ${escapeHTML(gradeClass(total))}</span>
      </div>`;
    } else if (partial && partial.runningAvg !== null) {
      const remaining = getWeightedComponents(mod).filter((c) => !getComponentScore(c, yr.marks).isComplete).length;
      weightedHtml = `<div class="mod-weighted">
        <span class="mod-wlbl">Running average (${remaining} assessment${remaining !== 1 ? 's' : ''} remaining)</span>
        <span class="mod-wscore" style="color:var(--tx2)">${partial.runningAvg.toFixed(1)}% · ${partial.earnedPoints.toFixed(1)}/${ew} pts</span>
      </div>`;
    }

    return `<div class="card mod-card" id="modcard-${escapeHTML(yr.id)}-${escapeHTML(mod.id)}">
      <div class="mod-card-summary" data-action="toggle-card" data-card-id="modcard-${escapeHTML(yr.id)}-${escapeHTML(mod.id)}">
        <div class="mod-hdr">
          <button type="button" class="mod-hdr-toggle" aria-expanded="false" aria-controls="modbody-${escapeHTML(yr.id)}-${escapeHTML(mod.id)}">
            <span class="mod-code">${escapeHTML(mod.code)}</span>
            <span class="mod-title-wrap">
              <span class="mod-name-row">
                <span class="mod-name">${escapeHTML(mod.name)}</span>
                ${splitBadge}
              </span>
            </span>
            <span class="mod-pill" style="${pillStyle}">${escapeHTML(pillTxt)}</span>
            <span class="mod-cats">${mod.cats} CATS</span>
            ${icon('chevronDown', 16, 'chevron')}
          </button>
          <button type="button" class="icon-btn" aria-label="Edit ${escapeHTML(mod.name)}" title="Edit module"
                  data-action="open-mod-edit" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}">
            ${icon('edit', 14)}
          </button>
        </div>
        <div class="mod-url-row">${urlLink}${reportLink}</div>
        ${weightWarnHtml}
        <div class="mod-progress-bar-track"><div class="mod-progress-bar-fill" style="width:${progress}%"></div></div>
        <div class="mod-progress-label">${progress}% graded</div>
      </div>
      <div class="mod-body" id="modbody-${escapeHTML(yr.id)}-${escapeHTML(mod.id)}">
        ${multiSplitHint}
        <div class="comp-tbl-wrap">
          <table class="comp-tbl">
            <thead>
              <tr><th>Component</th><th>Category</th><th>Weight</th><th>Mark</th><th>Date</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>${compRows || '<tr><td colspan="7" class="muted-note">No assessment components yet. Add one below.</td></tr>'}</tbody>
          </table>
        </div>
        <button type="button" class="btn-add-dashed" data-action="open-comp-edit" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-cid="">
          ${icon('plus', 14)} Add assessment component
        </button>
        ${weightedHtml}
      </div>
    </div>`;
  }).join('');

  const resetZone = `
    <div class="reset-zone">
      <div class="reset-zone-title">Reset options (${escapeHTML(yr.label)})</div>
      <div class="reset-zone-sub">Clear marks or modules for this year. For full backups or a full wipe, open <button type="button" class="cp-back-btn" data-action="open-data-privacy">Data &amp; Privacy</button>.</div>
      <div class="reset-group">
        <div>
          <div class="reset-group-label">Clear marks</div>
          <div class="reset-group-desc">Clear all marks in ${escapeHTML(yr.label)}, keeping your modules and assessments.</div>
        </div>
        <div class="reset-btns">
          <button type="button" class="btn btn-ghost btn-sm" data-action="clear-year-scores" data-yid="${escapeHTML(yr.id)}">Clear marks</button>
        </div>
      </div>
      <div class="reset-group">
        <div>
          <div class="reset-group-label is-danger">Remove all modules</div>
          <div class="reset-group-desc">Delete all modules, marks and checklist items in ${escapeHTML(yr.label)}.</div>
        </div>
        <div class="reset-btns">
          <button type="button" class="btn btn-danger btn-sm" data-action="clear-year-modules" data-yid="${escapeHTML(yr.id)}">Remove all modules</button>
        </div>
      </div>
    </div>`;

  return toolbar + cardsHtml + resetZone;
}

// ── Module Add / Edit Modal + Searchable Catalogue ──────────────────────────
export function openModEdit(yid, modId = null) {
  _meYid = yid;
  _meModId = modId || null;
  _selectedCatalogueMod = null;

  const yr = getYear(yid);
  const mod = modId ? yr?.modules.find((m) => m.id === modId) : null;

  const modEditEyebrow = document.getElementById('modEditEyebrow');
  if (modEditEyebrow) modEditEyebrow.textContent = mod ? 'Edit Module' : 'Add Module';
  document.getElementById('modEditTitle').textContent = mod ? `${mod.code} · ${mod.name}` : 'Add Module';
  document.getElementById('me-code').value = mod ? mod.code : '';
  document.getElementById('me-name').value = mod ? mod.name : '';
  document.getElementById('me-cats').value = mod ? mod.cats : '';
  document.getElementById('deleteModBtn').style.display = mod ? 'inline-flex' : 'none';

  const modReportBar = document.getElementById('modReportBar');
  const modReportLink = document.getElementById('modReportLink');
  if (modReportBar && modReportLink) {
    modReportBar.hidden = !mod;
    if (mod) modReportLink.href = buildModuleReportUrl(mod);
  }

  const catSection = document.getElementById('modCatalogueSection');
  const searchInp = document.getElementById('me-catalogue-search');
  const resultsEl = document.getElementById('me-catalogue-results');
  const previewEl = document.getElementById('me-catalogue-preview');
  if (catSection) catSection.hidden = !!mod;
  if (searchInp) searchInp.value = '';
  if (resultsEl) {
    resultsEl.innerHTML = '';
    resultsEl.classList.remove('open');
  }
  if (previewEl) {
    previewEl.hidden = true;
    previewEl.innerHTML = '';
  }

  openOverlay('modEditOverlay', { focusSelector: mod ? '#me-name' : '#me-catalogue-search' });
}

function renderCataloguePreview(entry) {
  const previewEl = document.getElementById('me-catalogue-preview');
  if (!previewEl) return;
  if (!entry) {
    previewEl.hidden = true;
    previewEl.innerHTML = '';
    return;
  }
  const compPills = (entry.components || []).map(
    (c) => `<span class="yr-pill">${escapeHTML(c.name)} <strong>${c.weight}%</strong></span>`
  ).join('');

  previewEl.hidden = false;
  previewEl.innerHTML = `
    <div class="catalogue-preview-title">${escapeHTML(entry.code)} · ${escapeHTML(entry.name)} (${entry.cats} CATS)</div>
    <div class="muted-note">${escapeHTML([entry.dept, entry.split].filter(Boolean).join(' · '))}</div>
    <div class="catalogue-preview-comps">${compPills || '<span class="muted-note">No breakdown in the catalogue. Add assessments manually after saving.</span>'}</div>
  `;
}

async function saveModEdit() {
  const code = document.getElementById('me-code').value.trim().toUpperCase();
  const name = document.getElementById('me-name').value.trim();
  const cats = parseFloat(document.getElementById('me-cats').value);
  const safeCats = Number.isFinite(cats) && cats >= 0 ? cats : 0;

  if (!code || !name) {
    showToast('Enter both a module code and title.');
    return;
  }

  const yr = getYear(_meYid);
  if (!yr) return;

  let targetMod = null;
  let codeChanged = false;

  if (_meModId) {
    const mod = yr.modules.find((m) => m.id === _meModId);
    if (mod) {
      codeChanged = mod.code !== code;
      mod.code = code;
      mod.name = name;
      mod.cats = safeCats;
      targetMod = mod;
    }
  } else {
    let dictEntry = _selectedCatalogueMod && _selectedCatalogueMod.code === code
      ? _selectedCatalogueMod
      : null;
    if (!dictEntry) {
      try { dictEntry = await lookupModule(code); } catch { dictEntry = null; }
    }

    const nid = makeId('m');
    const components = (dictEntry?.components || []).map((c) => ({
      id: makeId('c'),
      name: c.name,
      weight: Number(c.weight) || 0,
      category: inferCategory(c.name),
      date: '',
      time: '',
      duration: '',
      location: '',
      readingTime: '',
      seat: '',
      openBook: '',
      passFail: false,
      cappedAt: null,
      subItems: [],
      bestOf: null,
    }));

    const newMod = {
      id: nid,
      code,
      name,
      cats: safeCats,
      components,
      url: sanitizeUrl(dictEntry?.url || ''),
      split: dictEntry?.split || '',
    };
    yr.modules.push(newMod);
    if (!yr.checklist) yr.checklist = {};
    yr.checklist[nid] = { topics: [] };
    targetMod = newMod;
  }

  // Check for matching official exam on new modules (or when a module code changes)
  let examToastNote = '';
  if (targetMod && (!_meModId || codeChanged)) {
    try {
      const examData = await loadExamTimetable();
      if (examData?.exams && Object.keys(examData.exams).length) {
        const singleModYear = { ...yr, modules: [targetMod] };
        const info = inspectYearOfficialExams(singleModYear, examData);
        if (info.totalMatched > 0) {
          const periodLabel = examData.period || 'Warwick';
          const targets = getAutoSyncTargetYears(APP.years, yr.id, examData);
          if (examData.periodId) undismissExamNotice(examData.periodId);

          if (targets.some((t) => t.id === yr.id)) {
            const res = applyExamsToYear(singleModYear, examData.exams, {
              mode: 'auto',
              source: 'official',
              period: periodLabel,
              periodId: examData.periodId || '',
            });
            if (res.changedComponents > 0) {
              examToastNote = ` Filled in ${periodLabel} exam date.`;
            }
          } else if (info.pendingCount > 0) {
            examToastNote = ` Found a ${periodLabel} exam you can auto-fill.`;
          }
        }
      }
    } catch { /* ignore offline exam timetable */ }
  }

  persist();
  closeOverlay('modEditOverlay');
  _onMutate?.(_meYid);
  const baseToast = _meModId ? 'Module updated.' : `${code} added.`;
  showToast(`${baseToast}${examToastNote}`, examToastNote ? { duration: 4000 } : undefined);
}

async function deleteCurrentMod() {
  const yr = getYear(_meYid);
  const mod = yr?.modules.find((m) => m.id === _meModId);
  if (!yr || !mod) return;

  const ok = await confirmDialog({
    title: `Delete ${mod.code}?`,
    message: `Remove "${mod.name}" along with its assessments, entered marks, and revision topics.`,
    confirmLabel: 'Delete module',
    danger: true,
  });
  if (!ok) return;

  // Snapshot for 5s Undo
  const snapshot = JSON.parse(JSON.stringify({
    modules: yr.modules,
    marks: yr.marks,
    checklist: yr.checklist,
    futureModuleGrades: yr.futureModuleGrades,
    futureComponentGrades: yr.futureComponentGrades,
  }));

  if (yr.futureModuleGrades) delete yr.futureModuleGrades[mod.id];
  if (yr.futureComponentGrades) (mod.components || []).forEach((c) => delete yr.futureComponentGrades[c.id]);
  if (yr.marks) (mod.components || []).forEach((c) => delete yr.marks[c.id]);
  if (yr.checklist) delete yr.checklist[mod.id];
  yr.modules = yr.modules.filter((m) => m.id !== mod.id);

  const yid = yr.id;
  persist();
  closeOverlay('modEditOverlay');
  _onMutate?.(yid);

  showToast(`Deleted ${mod.code}.`, {
    undoFn: () => {
      const target = getYear(yid);
      if (!target) return;
      Object.assign(target, snapshot);
      persist();
      _onMutate?.(yid);
      showToast(`Restored ${mod.code}.`);
    },
  });
}

export function normaliseModuleWeights(yid, mid) {
  const yr = getYear(yid);
  const mod = yr?.modules.find((m) => m.id === mid);
  if (!yr || !mod) return;

  const weighted = getWeightedComponents(mod);
  if (!weighted.length) return;

  const currentSum = weighted.reduce((s, c) => s + (Number(c.weight) || 0), 0);
  if (currentSum <= 0) {
    const even = roundMark(100 / weighted.length);
    weighted.forEach((c, idx) => {
      c.weight = idx === weighted.length - 1 ? roundMark(100 - even * (weighted.length - 1)) : even;
    });
  } else {
    let acc = 0;
    weighted.forEach((c, idx) => {
      if (idx === weighted.length - 1) {
        c.weight = roundMark(100 - acc);
      } else {
        const scaled = roundMark((Number(c.weight) / currentSum) * 100);
        c.weight = scaled;
        acc = roundMark(acc + scaled);
      }
    });
  }

  persist();
  _onMutate?.(yid);
  showToast(`Adjusted ${mod.code} weights to 100%.`);
}

// ── Component Add / Edit Modal ──────────────────────────────────────────────
function syncCatSelector(selectedCat) {
  document.querySelectorAll('#catSelector .cat-sel-btn').forEach((btn) => {
    btn.className = 'cat-sel-btn';
    if (btn.dataset.cat === selectedCat) {
      if (selectedCat === 'Exam') btn.classList.add('active-exam');
      else if (selectedCat === 'Coursework') btn.classList.add('active-cw');
      else if (selectedCat === 'Essays') btn.classList.add('active-essay');
      else if (selectedCat === 'Class Test') btn.classList.add('active-test');
      else if (selectedCat === 'Other') btn.classList.add('active-other');
    }
  });
}

function selectCat(catVal, { manual = true } = {}) {
  if (manual) _ceCategoryManuallyChosen = true;
  document.getElementById('ce-category').value = catVal;
  syncCatSelector(catVal);
  const customWrap = document.getElementById('ce-category-custom-wrap');
  const customInp = document.getElementById('ce-category-custom');
  if (customWrap) {
    const isOther = catVal === 'Other';
    customWrap.hidden = !isOther;
    if (!isOther && customInp) customInp.value = '';
  }
}

function selectOpenBook(val) {
  document.getElementById('ce-openBook').value = val;
  document.querySelectorAll('#obGroup .ob-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.val === val);
  });
}

function getSubItemBaseName() {
  const raw = (document.getElementById('ce-name')?.value || '').trim();
  const low = raw.toLowerCase();
  if (low.includes('quiz')) return 'Quiz';
  if (low.includes('sheet')) return 'Sheet';
  if (low.includes('lab')) return 'Lab';
  if (low.includes('test')) return 'Test';
  if (low.includes('essay')) return 'Essay';
  if (low.includes('homework') || low.includes('hw')) return 'Homework';
  return 'Assignment';
}

function syncSubItemsFromDOM() {
  const listEl = document.getElementById('ce-subItemsList');
  if (!listEl) return;
  listEl.querySelectorAll('.subitem-edit-row').forEach((row) => {
    const item = _ceSubItems.find((s) => s.id === row.dataset.siId);
    if (!item) return;
    const nameInp = row.querySelector('.subitem-edit-name');
    const markInp = row.querySelector('.subitem-edit-mark');
    if (nameInp) item.name = nameInp.value;
    if (markInp) {
      const raw = markInp.value.trim();
      if (raw === '') item.mark = '';
      else {
        const n = parseFloat(raw);
        item.mark = Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : '';
      }
    }
  });
  const bestEl = document.getElementById('ce-bestOf');
  if (bestEl) {
    const raw = bestEl.value.trim();
    const n = parseInt(raw, 10);
    _ceBestOf = raw !== '' && Number.isFinite(n) && n >= 1 ? n : null;
  }
}

function updateSubItemsPreviewOnly() {
  const totalEl = document.getElementById('ce-bestOfTotal');
  if (totalEl) totalEl.textContent = `of ${_ceSubItems.length}`;

  const capped = !!document.getElementById('ce-capped')?.checked;
  const capValRaw = parseFloat(document.getElementById('ce-capVal')?.value);
  const cappedAt = capped && Number.isFinite(capValRaw) ? Math.max(0, Math.min(100, capValRaw)) : null;

  const evalRes = evalSubItems({
    subItems: _ceSubItems,
    bestOf: _ceBestOf,
    cappedAt,
  });

  // Update Counted / Dropped pills in place
  const listEl = document.getElementById('ce-subItemsList');
  if (listEl && evalRes) {
    listEl.querySelectorAll('.subitem-edit-row').forEach((row) => {
      const id = row.dataset.siId;
      const badge = row.querySelector('.subitem-pill');
      const isCounted = evalRes.countedIds.has(id);
      const isDropped = evalRes.droppedIds.has(id);
      row.classList.toggle('is-counted', isCounted);
      row.classList.toggle('is-dropped', isDropped);
      if (badge) {
        badge.className = `subitem-pill ${isDropped ? 'is-dropped' : isCounted ? 'is-counted' : 'is-empty'}`;
        badge.textContent = isDropped ? 'Dropped' : isCounted ? 'Counts' : '—';
      }
    });
  }

  const prevEl = document.getElementById('ce-subItemsPreview');
  if (!prevEl) return;
  if (!evalRes) {
    prevEl.innerHTML = 'Add at least one assignment below.';
    return;
  }
  const ruleLbl = evalRes.bestOf < evalRes.totalCount
    ? `Best ${evalRes.bestOf} of ${evalRes.totalCount}`
    : `All ${evalRes.totalCount} averaged`;
  if (evalRes.effectiveAvg === null) {
    prevEl.innerHTML = `<span>${ruleLbl}</span><span class="muted-note">Enter marks below to preview average</span>`;
  } else {
    const droppedNote = evalRes.droppedIds.size
      ? ` · ${evalRes.droppedIds.size} dropped`
      : '';
    prevEl.innerHTML = `<span>${ruleLbl}${droppedNote}</span><strong class="mono" style="color:${gradeColor(evalRes.effectiveAvg)}">${evalRes.effectiveAvg.toFixed(1)}%</strong>`;
  }
}

function renderSubItemsEditor() {
  const useEl = document.getElementById('ce-useSubItems');
  const wrap = document.getElementById('ce-subItemsWrap');
  const markInp = document.getElementById('ce-mark');
  const markHelp = document.getElementById('ce-mark-sub-note');
  const bestEl = document.getElementById('ce-bestOf');
  const genEl = document.getElementById('ce-genCount');
  const listEl = document.getElementById('ce-subItemsList');

  const enabled = !!useEl?.checked;
  if (wrap) wrap.hidden = !enabled;
  if (markInp) {
    markInp.disabled = enabled;
    if (enabled) markInp.placeholder = 'Auto';
    else markInp.placeholder = 'Optional';
  }
  if (markHelp) markHelp.hidden = !enabled;

  if (!enabled) return;

  if (bestEl) {
    bestEl.max = String(Math.max(1, _ceSubItems.length));
    bestEl.value = _ceBestOf ? String(Math.min(_ceBestOf, Math.max(1, _ceSubItems.length))) : '';
  }
  if (genEl && _ceSubItems.length >= 2) {
    genEl.value = String(_ceSubItems.length);
  }

  if (listEl) {
    listEl.innerHTML = _ceSubItems.map((si, idx) => `
      <div class="subitem-edit-row" data-si-id="${escapeHTML(si.id)}">
        <input type="text" class="form-inp subitem-edit-name" value="${escapeHTML(si.name)}" placeholder="Item ${idx + 1}" aria-label="Sub-assignment ${idx + 1} name" />
        <div class="comp-mark-wrap">
          <input type="number" inputmode="decimal" class="form-inp form-inp-mono subitem-edit-mark" min="0" max="100" step="0.1"
                 placeholder="—" value="${hasEnteredMark(si.mark) ? escapeHTML(si.mark) : ''}" aria-label="${escapeHTML(si.name || `Item ${idx + 1}`)} mark" />
          <span class="comp-mark-unit">%</span>
        </div>
        <span class="subitem-pill is-empty">—</span>
        <button type="button" class="icon-btn icon-btn-danger" data-remove-subitem="${escapeHTML(si.id)}" aria-label="Remove ${escapeHTML(si.name || `Item ${idx + 1}`)}" title="Remove">
          ${icon('x', 13)}
        </button>
      </div>
    `).join('');
  }

  updateSubItemsPreviewOnly();
}

function updateWeightSumHint() {
  const hintEl = document.getElementById('ce-weightSumHint');
  if (!hintEl) return;
  const yr = getYear(_ceYid);
  const mod = yr?.modules.find((m) => m.id === _ceModId);
  if (!mod) {
    hintEl.hidden = true;
    return;
  }
  const passFail = !!document.getElementById('ce-passFail')?.checked;
  const rawW = parseFloat(document.getElementById('ce-weight')?.value);
  const draftW = passFail ? 0 : (Number.isFinite(rawW) ? Math.max(0, Math.min(100, rawW)) : 0);

  const otherSum = (mod.components || [])
    .filter((c) => c.id !== _ceCompId && !c.passFail)
    .reduce((s, c) => s + (Number(c.weight) || 0), 0);
  const nextTotal = roundMark(otherSum + draftW) || 0;

  hintEl.hidden = false;
  if (nextTotal === 100) {
    hintEl.className = 'weight-sum-hint is-ok';
    hintEl.textContent = `Module weights total 100%`;
  } else {
    const diff = roundMark(Math.abs(100 - nextTotal));
    const dir = nextTotal < 100 ? `${diff}% short of 100%` : `${diff}% over 100%`;
    hintEl.className = 'weight-sum-hint is-warn';
    hintEl.textContent = `Module weights will total ${nextTotal}% (${dir})`;
  }
}

export function openCompEdit(yid, modId, compId = null) {
  _ceYid = yid;
  _ceModId = modId;
  _ceCompId = compId || null;
  // On existing components, never overwrite user's category on name typing
  _ceCategoryManuallyChosen = !!compId;

  const yr = getYear(yid);
  const mod = yr?.modules.find((m) => m.id === modId);
  const comp = compId ? mod?.components.find((c) => c.id === compId) : null;

  document.getElementById('compEditTitle').textContent = comp ? 'Edit Component' : 'Add Component';
  document.getElementById('ce-name').value = comp ? comp.name : '';
  document.getElementById('ce-weight').value = comp ? comp.weight : '';
  const markVal = comp && !hasSubItems(comp) && hasEnteredMark(yr?.marks?.[comp.id]) ? yr.marks[comp.id] : '';
  document.getElementById('ce-mark').value = markVal;
  document.getElementById('ce-date').value = comp?.date || '';
  document.getElementById('ce-time').value = comp?.time || '';
  document.getElementById('ce-duration').value = comp?.duration || '';
  document.getElementById('ce-location').value = comp?.location || '';
  document.getElementById('ce-readingTime').value = comp?.readingTime || '';
  document.getElementById('ce-seat').value = comp?.seat || '';

  const pfCheck = document.getElementById('ce-passFail');
  const capCheck = document.getElementById('ce-capped');
  const capWrap = document.getElementById('ce-capWrap');
  const capVal = document.getElementById('ce-capVal');
  if (pfCheck) pfCheck.checked = !!comp?.passFail;
  const hasCap = comp?.cappedAt !== null && comp?.cappedAt !== undefined && comp?.cappedAt !== '';
  if (capCheck) capCheck.checked = hasCap;
  if (capWrap) capWrap.hidden = !hasCap;
  if (capVal) capVal.value = hasCap ? comp.cappedAt : 40;

  // Sub-items ("Best N of M")
  const useSubCheck = document.getElementById('ce-useSubItems');
  const existingSub = hasSubItems(comp);
  _ceSubItems = existingSub
    ? comp.subItems.map((si) => ({ id: si.id || makeId('si'), name: si.name || '', mark: si.mark ?? '' }))
    : [];
  _ceBestOf = existingSub ? (comp.bestOf || null) : null;
  if (useSubCheck) useSubCheck.checked = existingSub;
  renderSubItemsEditor();

  selectOpenBook(comp?.openBook || '');
  document.getElementById('deleteCompBtn').style.display = comp ? 'inline-flex' : 'none';

  const compReportBar = document.getElementById('compReportBar');
  const compReportLink = document.getElementById('compReportLink');
  if (compReportBar && compReportLink) {
    compReportBar.hidden = !mod;
    if (mod) compReportLink.href = buildModuleReportUrl(mod);
  }
  updateWeightSumHint();

  const savedCat = comp ? (comp.category || 'Coursework') : 'Coursework';
  const isCustom = !CATEGORIES[savedCat];
  const customWrap = document.getElementById('ce-category-custom-wrap');
  const customInp = document.getElementById('ce-category-custom');
  if (isCustom) {
    document.getElementById('ce-category').value = 'Other';
    syncCatSelector('Other');
    if (customWrap) customWrap.hidden = false;
    if (customInp) customInp.value = savedCat;
  } else {
    selectCat(savedCat, { manual: !!comp });
  }

  openOverlay('compEditOverlay', { focusSelector: '#ce-name' });
}

function saveCompEdit() {
  const name = document.getElementById('ce-name').value.trim();
  const baseCat = document.getElementById('ce-category').value || 'Coursework';
  const customCatVal = document.getElementById('ce-category-custom')?.value.trim() || '';
  const category = baseCat === 'Other' && customCatVal ? customCatVal : baseCat;
  const passFail = !!document.getElementById('ce-passFail')?.checked;
  const weightRaw = parseFloat(document.getElementById('ce-weight').value);
  const weight = passFail ? 0 : (Number.isFinite(weightRaw) ? Math.max(0, Math.min(100, weightRaw)) : 0);
  const markStr = document.getElementById('ce-mark').value.trim();
  const capped = !!document.getElementById('ce-capped')?.checked;
  const capValRaw = parseFloat(document.getElementById('ce-capVal')?.value);
  const cappedAt = capped && Number.isFinite(capValRaw) ? Math.max(0, Math.min(100, capValRaw)) : null;

  const useSub = !!document.getElementById('ce-useSubItems')?.checked;
  let subItems = [];
  let bestOf = null;
  if (useSub) {
    syncSubItemsFromDOM();
    subItems = _ceSubItems.map((si, idx) => ({
      id: si.id || makeId('si'),
      name: String(si.name || '').trim() || `Item ${idx + 1}`,
      mark: hasEnteredMark(si.mark) ? Math.min(100, Math.max(0, parseFloat(si.mark))) : '',
    }));
    if (!subItems.length) {
      showToast('Add at least one sub-assignment or uncheck split mode.');
      return;
    }
    bestOf = _ceBestOf && _ceBestOf >= 1 ? Math.min(subItems.length, _ceBestOf) : null;
  }

  const date = document.getElementById('ce-date').value.trim();
  const time = document.getElementById('ce-time').value.trim();
  const duration = document.getElementById('ce-duration').value.trim();
  const location = document.getElementById('ce-location').value.trim();
  const readingTime = document.getElementById('ce-readingTime').value.trim();
  const seat = document.getElementById('ce-seat').value.trim();
  const openBook = document.getElementById('ce-openBook').value;

  if (!name || (!passFail && weight <= 0)) {
    showToast('Enter a component name and a weight above 0% (or mark as Pass/Fail).');
    return;
  }

  const yr = getYear(_ceYid);
  const mod = yr?.modules.find((m) => m.id === _ceModId);
  if (!yr || !mod) return;

  let targetId = _ceCompId;
  if (_ceCompId) {
    const comp = mod.components.find((c) => c.id === _ceCompId);
    if (comp) {
      const scheduleEdited =
        (comp.date || '') !== date ||
        (comp.time || '') !== time ||
        (comp.duration || '') !== duration ||
        (comp.location || '') !== location ||
        (comp.readingTime || '') !== readingTime;
      Object.assign(comp, {
        name, category, weight, date, time, duration, location, readingTime, seat, openBook, passFail, cappedAt, subItems, bestOf,
      });
      if (scheduleEdited) {
        comp.examSource = 'manual';
      }
    }
  } else {
    targetId = makeId('c');
    mod.components.push({
      id: targetId,
      name, category, weight, date, time, duration, location, readingTime, seat, openBook, passFail, cappedAt, subItems, bestOf,
      ...(date ? { examSource: 'manual' } : {}),
    });
  }

  if (!yr.marks) yr.marks = {};
  if (useSub) {
    // Sub-items are now the source of truth for this component's mark
    delete yr.marks[targetId];
  } else if (markStr === '') {
    delete yr.marks[targetId];
  } else {
    const parsedMark = parseFloat(markStr);
    if (Number.isFinite(parsedMark)) {
      yr.marks[targetId] = Math.min(100, Math.max(0, parsedMark));
    }
  }

  persist();
  closeOverlay('compEditOverlay');
  const openOpts = useSub
    ? { keepOpenCardId: `modcard-${_ceYid}-${_ceModId}`, keepOpenSubId: `subtray-${_ceYid}-${_ceModId}-${targetId}` }
    : { keepOpenCardId: `modcard-${_ceYid}-${_ceModId}` };
  _onMutate?.(_ceYid, openOpts);
  showToast(_ceCompId ? 'Component updated.' : 'Component added.');
}

async function deleteCurrentComp() {
  const yr = getYear(_ceYid);
  const mod = yr?.modules.find((m) => m.id === _ceModId);
  const comp = mod?.components.find((c) => c.id === _ceCompId);
  if (!yr || !mod || !comp) return;

  const ok = await confirmDialog({
    title: `Delete "${comp.name}"?`,
    message: `Remove this assessment component and any entered mark from ${mod.code}.`,
    confirmLabel: 'Delete component',
    danger: true,
  });
  if (!ok) return;

  const snapshotComps = JSON.parse(JSON.stringify(mod.components));
  const prevMark = yr.marks?.[comp.id];
  const prevSim = yr.futureComponentGrades?.[comp.id];
  const yid = yr.id;
  const mid = mod.id;
  const cid = comp.id;

  mod.components = mod.components.filter((c) => c.id !== cid);
  if (yr.marks) delete yr.marks[cid];
  if (yr.futureComponentGrades) delete yr.futureComponentGrades[cid];

  persist();
  closeOverlay('compEditOverlay');
  _onMutate?.(yid);

  showToast(`Deleted "${comp.name}".`, {
    undoFn: () => {
      const targetYr = getYear(yid);
      const targetMod = targetYr?.modules.find((m) => m.id === mid);
      if (!targetYr || !targetMod) return;
      targetMod.components = snapshotComps;
      if (prevMark !== undefined) targetYr.marks[cid] = prevMark;
      if (prevSim !== undefined) targetYr.futureComponentGrades[cid] = prevSim;
      persist();
      _onMutate?.(yid);
      showToast(`Restored "${comp.name}".`);
    },
  });
}

export async function clearYearScores(yid) {
  const yr = getYear(yid);
  if (!yr) return;
  const ok = await confirmDialog({
    title: `Clear marks in ${yr.label}?`,
    message: 'All entered assessment marks for this year will be removed. Your module structure will stay intact.',
    confirmLabel: 'Clear marks',
    danger: true,
  });
  if (!ok) return;

  const snapshotMarks = JSON.parse(JSON.stringify(yr.marks || {}));
  const snapshotMods = JSON.parse(JSON.stringify(yr.modules || []));
  yr.marks = {};
  (yr.modules || []).forEach((m) => {
    (m.components || []).forEach((c) => {
      if (Array.isArray(c.subItems)) {
        c.subItems.forEach((si) => { si.mark = ''; });
      }
    });
  });
  persist();
  _onMutate?.(yid);

  showToast(`Cleared marks for ${yr.label}.`, {
    undoFn: () => {
      const target = getYear(yid);
      if (!target) return;
      target.marks = snapshotMarks;
      target.modules = snapshotMods;
      persist();
      _onMutate?.(yid);
      showToast(`Restored marks for ${target.label}.`);
    },
  });
}

export async function clearYearModules(yid) {
  const yr = getYear(yid);
  if (!yr) return;
  const ok = await confirmDialog({
    title: `Remove all modules in ${yr.label}?`,
    message: 'All modules, assessments, marks, and revision topics for this year will be removed.',
    confirmLabel: 'Remove all modules',
    danger: true,
  });
  if (!ok) return;

  const snapshot = JSON.parse(JSON.stringify({
    modules: yr.modules,
    marks: yr.marks,
    checklist: yr.checklist,
    futureModuleGrades: yr.futureModuleGrades,
    futureComponentGrades: yr.futureComponentGrades,
  }));

  yr.modules = [];
  yr.marks = {};
  yr.checklist = {};
  yr.futureModuleGrades = {};
  yr.futureComponentGrades = {};
  persist();
  _onMutate?.(yid);

  showToast(`Removed modules in ${yr.label}.`, {
    undoFn: () => {
      const target = getYear(yid);
      if (!target) return;
      Object.assign(target, snapshot);
      persist();
      _onMutate?.(yid);
      showToast(`Restored modules in ${target.label}.`);
    },
  });
}

export function initModulesView({ onMutate, onOpenDataPrivacy }) {
  _onMutate = onMutate;
  _onOpenDataPrivacy = onOpenDataPrivacy;

  // Searchable Warwick Module Catalogue in Add Module modal
  let searchSeq = 0;
  const searchInp = document.getElementById('me-catalogue-search');
  const resultsEl = document.getElementById('me-catalogue-results');

  searchInp?.addEventListener('input', async (e) => {
    const q = e.target.value.trim();
    const mySeq = ++searchSeq;
    if (!q) {
      if (resultsEl) {
        resultsEl.innerHTML = '';
        resultsEl.classList.remove('open');
      }
      return;
    }
    if (!isModulesLoaded() && resultsEl) {
      resultsEl.innerHTML = '<div class="muted-note" style="padding:10px 12px">Loading Warwick module catalogue…</div>';
      resultsEl.classList.add('open');
    }
    try {
      const matches = await searchModules(q, 16);
      if (mySeq !== searchSeq || !resultsEl) return;
      if (!matches.length) {
        resultsEl.innerHTML = '<div class="muted-note" style="padding:10px 12px">No matching modules in the Warwick catalogue. You can enter it manually below.</div>';
        resultsEl.classList.add('open');
        return;
      }
      resultsEl.innerHTML = matches.map((m) => `
        <button type="button" class="catalogue-item" role="option" data-cat-code="${escapeHTML(m.code)}">
          <div class="catalogue-item-main">
            <div class="catalogue-item-top">
              <span class="mod-code">${escapeHTML(m.code)}</span>
              <span class="catalogue-item-name">${escapeHTML(m.name)}</span>
            </div>
            <div class="catalogue-item-dept">${escapeHTML([m.dept, m.split].filter(Boolean).join(' · '))}</div>
          </div>
          <span class="catalogue-item-cats">${m.cats} CATS</span>
        </button>
      `).join('');
      resultsEl.classList.add('open');
    } catch {
      if (resultsEl) {
        resultsEl.innerHTML = '<div class="muted-note" style="padding:10px 12px">Catalogue unavailable offline. Enter the module details below.</div>';
        resultsEl.classList.add('open');
      }
    }
  });

  resultsEl?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cat-code]');
    if (!btn) return;
    const entry = await lookupModule(btn.dataset.catCode);
    if (!entry) return;
    _selectedCatalogueMod = entry;
    document.getElementById('me-code').value = entry.code;
    document.getElementById('me-name').value = entry.name;
    document.getElementById('me-cats').value = entry.cats;
    renderCataloguePreview(entry);
    resultsEl.classList.remove('open');
  });

  // Also auto-fill if user types exact module code manually
  document.getElementById('me-code')?.addEventListener('blur', async (e) => {
    if (_meModId) return;
    const code = e.target.value.trim().toUpperCase();
    if (!code) return;
    try {
      const entry = await lookupModule(code);
      if (entry) {
        _selectedCatalogueMod = entry;
        const nameEl = document.getElementById('me-name');
        const catsEl = document.getElementById('me-cats');
        if (nameEl && !nameEl.value.trim()) nameEl.value = entry.name;
        if (catsEl && !catsEl.value.trim()) catsEl.value = entry.cats;
        renderCataloguePreview(entry);
      }
    } catch { /* ignore */ }
  });

  document.getElementById('modSaveBtn')?.addEventListener('click', saveModEdit);
  document.getElementById('deleteModBtn')?.addEventListener('click', deleteCurrentMod);

  // Component modal controls
  document.getElementById('catSelector')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-sel-btn');
    if (btn) selectCat(btn.dataset.cat, { manual: true });
  });
  document.getElementById('obGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.ob-btn');
    if (btn) selectOpenBook(btn.dataset.val);
  });
  document.getElementById('ce-name')?.addEventListener('input', (e) => {
    if (_ceCategoryManuallyChosen || _ceCompId) return;
    const inferred = inferCategory(e.target.value);
    selectCat(inferred, { manual: false });
  });
  document.getElementById('ce-weight')?.addEventListener('input', updateWeightSumHint);
  document.getElementById('ce-passFail')?.addEventListener('change', updateWeightSumHint);
  document.getElementById('ce-capped')?.addEventListener('change', (e) => {
    const wrap = document.getElementById('ce-capWrap');
    if (wrap) wrap.hidden = !e.target.checked;
    if (document.getElementById('ce-useSubItems')?.checked) updateSubItemsPreviewOnly();
  });
  document.getElementById('ce-capVal')?.addEventListener('input', () => {
    if (document.getElementById('ce-useSubItems')?.checked) updateSubItemsPreviewOnly();
  });

  // Best N of M sub-items editor listeners
  document.getElementById('ce-useSubItems')?.addEventListener('change', (e) => {
    if (e.target.checked && _ceSubItems.length === 0) {
      const base = getSubItemBaseName();
      const defaultCount = 5;
      _ceSubItems = Array.from({ length: defaultCount }, (_, i) => ({
        id: makeId('si'),
        name: `${base} ${i + 1}`,
        mark: '',
      }));
      _ceBestOf = 4;
    }
    renderSubItemsEditor();
  });

  document.getElementById('ce-bestOf')?.addEventListener('input', () => {
    syncSubItemsFromDOM();
    updateSubItemsPreviewOnly();
  });

  document.getElementById('ce-genSubItemsBtn')?.addEventListener('click', () => {
    syncSubItemsFromDOM();
    const raw = parseInt(document.getElementById('ce-genCount')?.value, 10);
    const targetCount = Number.isFinite(raw) ? Math.max(1, Math.min(30, raw)) : 5;
    const base = getSubItemBaseName();
    if (targetCount > _ceSubItems.length) {
      for (let i = _ceSubItems.length; i < targetCount; i++) {
        _ceSubItems.push({ id: makeId('si'), name: `${base} ${i + 1}`, mark: '' });
      }
    } else if (targetCount < _ceSubItems.length) {
      _ceSubItems = _ceSubItems.slice(0, targetCount);
    }
    if (_ceBestOf && _ceBestOf > _ceSubItems.length) _ceBestOf = _ceSubItems.length;
    renderSubItemsEditor();
  });

  document.getElementById('ce-addSubItemBtn')?.addEventListener('click', () => {
    syncSubItemsFromDOM();
    const base = getSubItemBaseName();
    _ceSubItems.push({ id: makeId('si'), name: `${base} ${_ceSubItems.length + 1}`, mark: '' });
    renderSubItemsEditor();
  });

  document.getElementById('ce-subItemsList')?.addEventListener('input', () => {
    syncSubItemsFromDOM();
    updateSubItemsPreviewOnly();
  });

  document.getElementById('ce-subItemsList')?.addEventListener('click', (e) => {
    const remBtn = e.target.closest('[data-remove-subitem]');
    if (!remBtn) return;
    syncSubItemsFromDOM();
    _ceSubItems = _ceSubItems.filter((s) => s.id !== remBtn.dataset.removeSubitem);
    if (_ceBestOf && _ceBestOf > _ceSubItems.length) {
      _ceBestOf = _ceSubItems.length || null;
    }
    renderSubItemsEditor();
  });

  document.getElementById('compSaveBtn')?.addEventListener('click', saveCompEdit);
  document.getElementById('deleteCompBtn')?.addEventListener('click', deleteCurrentComp);
}
