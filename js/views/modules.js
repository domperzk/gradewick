import { APP, getYear, persist } from '../state.js';
import {
  effectiveComponentMark,
  getWeightedComponents,
  gradeClass,
  gradeColor,
  hasEnteredMark,
  modEnteredWeight,
  modPartial,
  modTotal,
  moduleWeightStatus,
  totalCats,
} from '../calculations.js';
import { getCachedModule, lookupModule, searchModules } from '../data.js';
import {
  CATEGORIES,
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
        <div class="empty-state-sub">Search across 3,399 Warwick modules to pre-fill CATS and assessment breakdowns, or add a custom module.</div>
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

    const splitText = mod.split || dictEntry?.split || '';
    const splitBadge = splitText ? `<span class="mod-split-badge">${escapeHTML(splitText)}</span>` : '';

    const progress = ws.totalWeight > 0
      ? Math.min(100, Math.max(0, Math.round((ew / ws.totalWeight) * 100)))
      : 0;

    const weightWarnHtml = (ws.hasComponents && !ws.isValid)
      ? `<div class="mod-weight-warn" role="alert">
          <div class="mod-weight-warn-left">
            ${icon('alert', 14)}
            <span>Component weights total ${ws.totalWeight}% — must equal 100% to confirm module mark.</span>
          </div>
          <button type="button" class="btn btn-ghost btn-xs" data-action="normalise-weights" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}">Normalise to 100%</button>
        </div>`
      : '';

    const compRows = (mod.components || []).map((c) => {
      const rawMark = yr.marks?.[c.id];
      const hasMark = hasEnteredMark(rawMark);
      const eff = hasMark ? effectiveComponentMark(c, rawMark) : null;
      const d = parseDate(c.date);
      const du = d ? daysUntilDate(d) : null;

      let statusHtml = '';
      if (hasMark) {
        statusHtml = '<span class="badge badge-ok">Graded</span>';
      } else if (d && du < 0) {
        statusHtml = '<span class="badge badge-overdue">Overdue</span>';
      } else if (d) {
        statusHtml = '<span class="badge badge-pending">Pending</span>';
      } else {
        statusHtml = '<span class="badge badge-nodate">No date</span>';
      }

      const flags = [];
      if (c.passFail) flags.push('<span class="comp-flag">Pass / Fail</span>');
      if (c.cappedAt !== null && c.cappedAt !== undefined) {
        const capApplied = hasMark && parseFloat(rawMark) > c.cappedAt;
        flags.push(`<span class="comp-flag comp-flag-cap">Cap ${c.cappedAt}%${capApplied ? ` (eff ${eff.toFixed(1)}%)` : ''}</span>`);
      }

      return `<tr class="${hasMark ? 'is-graded' : ''}">
        <td class="comp-name-cell">
          <div>${escapeHTML(c.name)}</div>
          ${flags.length ? `<div class="comp-sub-tags">${flags.join('')}</div>` : ''}
        </td>
        <td>${catBadgeHtml(c.category)}</td>
        <td class="comp-wt-cell">${c.passFail ? 'P/F' : `${c.weight}%`}</td>
        <td>
          <div class="comp-mark-wrap">
            <input id="inp-${escapeHTML(c.id)}" class="inp inp-num" type="number" min="0" max="100" step="0.1"
                   placeholder="—" value="${hasMark ? escapeHTML(rawMark) : ''}"
                   aria-label="Mark for ${escapeHTML(c.name)}"
                   data-action="comp-mark-input" data-yid="${escapeHTML(yr.id)}" data-cid="${escapeHTML(c.id)}" />
            <span class="comp-mark-unit">%</span>
          </div>
        </td>
        <td class="comp-date-cell">${c.date ? fmtDate(c.date) : '—'}</td>
        <td>${statusHtml}</td>
        <td>
          <button type="button" class="icon-btn" aria-label="Edit ${escapeHTML(c.name)}" title="Edit component"
                  data-action="open-comp-edit" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-cid="${escapeHTML(c.id)}">
            ${icon('edit', 14)}
          </button>
        </td>
      </tr>`;
    }).join('');

    let weightedHtml = '';
    if (total !== null) {
      weightedHtml = `<div class="mod-weighted">
        <span class="mod-wlbl">Confirmed module mark</span>
        <span class="mod-wscore" style="color:${gradeColor(total)}">${total.toFixed(1)}% · ${escapeHTML(gradeClass(total))}</span>
      </div>`;
    } else if (partial && partial.runningAvg !== null) {
      const remaining = getWeightedComponents(mod).filter((c) => !hasEnteredMark(yr.marks?.[c.id])).length;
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
        ${urlLink ? `<div class="mod-url-row">${urlLink}</div>` : ''}
        ${weightWarnHtml}
        <div class="mod-progress-bar-track"><div class="mod-progress-bar-fill" style="width:${progress}%"></div></div>
        <div class="mod-progress-label">${progress}% graded</div>
      </div>
      <div class="mod-body" id="modbody-${escapeHTML(yr.id)}-${escapeHTML(mod.id)}">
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
      <div class="reset-zone-title">${icon('sliders', 15)} Year Reset Options — ${escapeHTML(yr.label)}</div>
      <div class="reset-zone-sub">Manage marks and modules for this year. For global backups or a full wipe, open <button type="button" class="cp-back-btn" data-action="open-data-privacy">Data &amp; Privacy</button>.</div>
      <div class="reset-group">
        <div>
          <div class="reset-group-label">Clear entered marks</div>
          <div class="reset-group-desc">Remove all marks in ${escapeHTML(yr.label)} while keeping your modules and assessments.</div>
        </div>
        <div class="reset-btns">
          <button type="button" class="btn btn-ghost btn-sm" data-action="clear-year-scores" data-yid="${escapeHTML(yr.id)}">Clear marks</button>
        </div>
      </div>
      <div class="reset-group">
        <div>
          <div class="reset-group-label is-danger">Remove all modules</div>
          <div class="reset-group-desc">Delete all modules, marks, and checklist items in ${escapeHTML(yr.label)}.</div>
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

  document.getElementById('modEditEyebrow').textContent = mod ? 'Edit Module' : 'Add Module';
  document.getElementById('modEditTitle').textContent = mod ? `${mod.code} · ${mod.name}` : 'Add Module';
  document.getElementById('me-code').value = mod ? mod.code : '';
  document.getElementById('me-name').value = mod ? mod.name : '';
  document.getElementById('me-cats').value = mod ? mod.cats : '';
  document.getElementById('deleteModBtn').style.display = mod ? 'inline-flex' : 'none';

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
    <div class="catalogue-preview-comps">${compPills || '<span class="muted-note">No component breakdown in catalogue — add assessments manually after saving.</span>'}</div>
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

  if (_meModId) {
    const mod = yr.modules.find((m) => m.id === _meModId);
    if (mod) {
      mod.code = code;
      mod.name = name;
      mod.cats = safeCats;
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
    }));

    yr.modules.push({
      id: nid,
      code,
      name,
      cats: safeCats,
      components,
      url: sanitizeUrl(dictEntry?.url || ''),
      split: dictEntry?.split || '',
    });
    if (!yr.checklist) yr.checklist = {};
    yr.checklist[nid] = { topics: [] };
  }

  persist();
  closeOverlay('modEditOverlay');
  _onMutate?.(_meYid);
  showToast(_meModId ? 'Module updated.' : `${code} added.`);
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
  showToast(`Normalised ${mod.code} weights to 100%.`);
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
  const markVal = comp && hasEnteredMark(yr?.marks?.[comp.id]) ? yr.marks[comp.id] : '';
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

  selectOpenBook(comp?.openBook || '');
  document.getElementById('deleteCompBtn').style.display = comp ? 'inline-flex' : 'none';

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
      Object.assign(comp, {
        name, category, weight, date, time, duration, location, readingTime, seat, openBook, passFail, cappedAt,
      });
    }
  } else {
    targetId = makeId('c');
    mod.components.push({
      id: targetId,
      name, category, weight, date, time, duration, location, readingTime, seat, openBook, passFail, cappedAt,
    });
  }

  if (!yr.marks) yr.marks = {};
  if (markStr === '') {
    delete yr.marks[targetId];
  } else {
    const parsedMark = parseFloat(markStr);
    if (Number.isFinite(parsedMark)) {
      yr.marks[targetId] = Math.min(100, Math.max(0, parsedMark));
    }
  }

  persist();
  closeOverlay('compEditOverlay');
  _onMutate?.(_ceYid);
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

  const snapshot = JSON.parse(JSON.stringify(yr.marks || {}));
  yr.marks = {};
  persist();
  _onMutate?.(yid);

  showToast(`Cleared marks for ${yr.label}.`, {
    undoFn: () => {
      const target = getYear(yid);
      if (!target) return;
      target.marks = snapshot;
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
        resultsEl.innerHTML = '<div class="muted-note" style="padding:10px 12px">Catalogue unavailable offline — enter module details manually below.</div>';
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
  document.getElementById('ce-capped')?.addEventListener('change', (e) => {
    const wrap = document.getElementById('ce-capWrap');
    if (wrap) wrap.hidden = !e.target.checked;
  });

  document.getElementById('compSaveBtn')?.addEventListener('click', saveCompEdit);
  document.getElementById('deleteCompBtn')?.addEventListener('click', deleteCurrentComp);
}
