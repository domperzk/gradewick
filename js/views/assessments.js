import { APP, UI_STATE, getYear, persist } from '../state.js';
import { getComponentScore, gradeClass, gradeColor, hasEnteredMark, hasSubItems } from '../calculations.js';
import {
  STANDARD_CATEGORIES,
  catBadgeHtml,
  daysUntilDate,
  downloadFile,
  escapeHTML,
  fmtDate,
  parseDate,
  parseMarkInput,
} from '../utils.js';
import { icon } from '../icons.js';
import { closeOverlay, openOverlay } from '../ui/modal.js';
import { showToast } from '../ui/toast.js';
import { loadExamTimetable } from '../data.js';
import {
  EXAM_PERIODS_2026_27,
  WARWICK_EXAM_DATES_URL,
  WARWICK_EXAM_TIMETABLES_URL,
  getExamPeriodStatus,
} from '../exam-periods.js';

let _onMutate = null;
let _onOpenCompEdit = null;
let _examViewContext = null;

function getFilterState(yid) {
  if (!UI_STATE.assessmentsFilter[yid]) {
    UI_STATE.assessmentsFilter[yid] = {
      cat: 'all',
      status: 'all',
      mod: 'all',
      q: '',
      sort: 'date',
    };
  }
  return UI_STATE.assessmentsFilter[yid];
}

export function setAssessmentFilter(yid, key, value) {
  const st = getFilterState(yid);
  st[key] = value;
}

export function buildAssessments(yr) {
  if (!yr || !yr.modules || !yr.modules.length) {
    return `<div class="empty-state-card">
      <div class="empty-state-icon">${icon('clipboard', 22)}</div>
      <div class="empty-state-title">No assessments yet</div>
      <div class="empty-state-sub">Add modules and assessments to track deadlines and exams here.</div>
      <button type="button" class="btn btn-primary" data-action="open-add-module" data-yid="${escapeHTML(yr?.id || '')}">${icon('plus', 14)} Add module</button>
    </div>`;
  }

  const allItems = [];
  const customCats = new Set();

  yr.modules.forEach((mod) => {
    (mod.components || []).forEach((c) => {
      const cat = c.category || 'Coursework';
      if (!STANDARD_CATEGORIES.includes(cat)) customCats.add(cat);
      const d = parseDate(c.date);
      const sc = getComponentScore(c, yr.marks);
      const graded = sc.isComplete;
      const daysUntil = d ? daysUntilDate(d) : null;
      const isOverdue = !graded && daysUntil !== null && daysUntil < 0;
      const isPending = !graded && daysUntil !== null && daysUntil >= 0;
      allItems.push({
        mod,
        comp: c,
        category: cat,
        date: d,
        mark: sc.hasMark && sc.effectiveMark !== null ? sc.effectiveMark : null,
        score: sc,
        graded,
        daysUntil,
        isOverdue,
        isPending,
      });
    });
  });

  const gradedCount = allItems.filter((i) => i.graded).length;
  const pendingCount = allItems.filter((i) => i.isPending).length;
  const overdueCount = allItems.filter((i) => i.isOverdue).length;

  const statsHtml = `
    <div class="tt-stats">
      <div class="tt-stat"><div class="tt-stat-lbl">Total</div><div class="tt-stat-val">${allItems.length}</div></div>
      <div class="tt-stat"><div class="tt-stat-lbl">Graded</div><div class="tt-stat-val" style="color:var(--gn)">${gradedCount}</div></div>
      <div class="tt-stat"><div class="tt-stat-lbl">Pending</div><div class="tt-stat-val" style="color:var(--accent-text)">${pendingCount}</div></div>
      <div class="tt-stat"><div class="tt-stat-lbl">Overdue</div><div class="tt-stat-val" style="color:${overdueCount ? 'var(--red)' : 'var(--tx3)'}">${overdueCount}</div></div>
    </div>`;

  const f = getFilterState(yr.id);
  const qLower = (f.q || '').trim().toLowerCase();

  let items = allItems.filter((item) => {
    if (f.mod !== 'all' && item.mod.id !== f.mod) return false;
    if (f.cat !== 'all') {
      if (f.cat === 'Other') {
        if (item.category !== 'Other' && STANDARD_CATEGORIES.includes(item.category)) return false;
      } else if (item.category !== f.cat) {
        return false;
      }
    }
    if (f.status === 'pending' && !item.isPending) return false;
    if (f.status === 'overdue' && !item.isOverdue) return false;
    if (f.status === 'graded' && !item.graded) return false;
    if (f.status === 'nodate' && item.date) return false;
    if (qLower) {
      const hay = `${item.mod.code} ${item.mod.name} ${item.comp.name} ${item.comp.location || ''} ${item.category}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  items.sort((a, b) => {
    if (f.sort === 'weight') return (b.comp.weight || 0) - (a.comp.weight || 0);
    if (f.sort === 'module') return a.mod.code.localeCompare(b.mod.code) || a.comp.name.localeCompare(b.comp.name);
    if (a.date && b.date) return a.date - b.date;
    if (a.date) return -1;
    if (b.date) return 1;
    return a.mod.code.localeCompare(b.mod.code);
  });

  const catOptions = [
    { val: 'all', label: 'All' },
    { val: 'Exam', label: 'Exams' },
    { val: 'Coursework', label: 'Coursework' },
    { val: 'Essays', label: 'Essays' },
    { val: 'Class Test', label: 'Class Tests' },
    ...[...customCats].sort().map((c) => ({ val: c, label: c })),
    { val: 'Other', label: 'Other' },
  ];

  const statusOptions = [
    { val: 'all', label: 'All' },
    { val: 'pending', label: 'Pending' },
    { val: 'overdue', label: 'Overdue' },
    { val: 'graded', label: 'Graded' },
    { val: 'nodate', label: 'No date' },
  ];

  const modOptions = yr.modules
    .map((m) => `<option value="${escapeHTML(m.id)}" ${f.mod === m.id ? 'selected' : ''}>${escapeHTML(m.code)} · ${escapeHTML(m.name)}</option>`)
    .join('');

  const toolbarHtml = `
    <div class="section-toolbar">
      <div class="section-toolbar-meta">Click any item for details, or type marks inline.</div>
      <div class="btn-row">
        <button type="button" class="btn btn-ghost btn-sm" data-action="open-exam-schedule" data-yid="${escapeHTML(yr.id)}">
          ${icon('calendar', 14)} 2026/27 Exam dates
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="open-exam-import" data-yid="${escapeHTML(yr.id)}">
          ${icon('upload', 14)} Add exam dates
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="export-assessments-ics" data-yid="${escapeHTML(yr.id)}">
          ${icon('download', 14)} Add to calendar
        </button>
      </div>
    </div>`;

  const filtersHtml = `
    <div class="tt-filters-group">
      <div class="tt-search-row">
        <input type="search" class="form-inp tt-search-input" value="${escapeHTML(f.q)}" placeholder="Search assessments, modules, or venues…"
               aria-label="Search assessments" data-action="assess-search" data-yid="${escapeHTML(yr.id)}" />
        <select class="form-inp tt-select-sm" aria-label="Filter by module" data-action="assess-filter-select" data-key="mod" data-yid="${escapeHTML(yr.id)}">
          <option value="all" ${f.mod === 'all' ? 'selected' : ''}>All modules</option>
          ${modOptions}
        </select>
        <select class="form-inp tt-select-sm" aria-label="Sort assessments" data-action="assess-filter-select" data-key="sort" data-yid="${escapeHTML(yr.id)}">
          <option value="date" ${f.sort === 'date' ? 'selected' : ''}>Sort: Date</option>
          <option value="weight" ${f.sort === 'weight' ? 'selected' : ''}>Sort: Weight</option>
          <option value="module" ${f.sort === 'module' ? 'selected' : ''}>Sort: Module</option>
        </select>
      </div>
      <div class="tt-filters">
        <span class="tt-filters-lbl">Category</span>
        ${catOptions.map((c) => `
          <button type="button" class="tt-flt ${f.cat === c.val ? 'active' : ''}"
                  data-action="assess-filter-btn" data-key="cat" data-val="${escapeHTML(c.val)}" data-yid="${escapeHTML(yr.id)}">
            ${escapeHTML(c.label)}
          </button>
        `).join('')}
      </div>
      <div class="tt-filters">
        <span class="tt-filters-lbl">Status</span>
        ${statusOptions.map((s) => `
          <button type="button" class="tt-flt ${f.status === s.val ? 'active' : ''}"
                  data-action="assess-filter-btn" data-key="status" data-val="${escapeHTML(s.val)}" data-yid="${escapeHTML(yr.id)}">
            ${escapeHTML(s.label)}
          </button>
        `).join('')}
      </div>
    </div>`;

  return `${statsHtml}${toolbarHtml}${filtersHtml}<div id="assess-list-${escapeHTML(yr.id)}">${buildAssessmentList(items, yr, f.sort)}</div>`;
}

function buildAssessmentList(items, yr, sortMode) {
  if (!items.length) return '<div class="tt-empty">No assessments match your current filters.</div>';

  const groups = new Map();
  items.forEach((item) => {
    let key = 'No date';
    if (sortMode === 'module') key = `${item.mod.code} · ${item.mod.name}`;
    else if (sortMode === 'weight') key = `${item.comp.weight}% weight`;
    else if (item.date) key = item.date.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });

  let html = '';
  for (const [grpLabel, gItems] of groups.entries()) {
    html += `<div class="tt-grp">
      <div class="tt-grp-hdr">
        <span class="tt-month">${escapeHTML(grpLabel)}</span>
        <span class="tt-line"></span>
        <span class="tt-cnt">${gItems.length} item${gItems.length !== 1 ? 's' : ''}</span>
      </div>`;

    gItems.forEach((item) => {
      const c = item.comp;
      const sc = item.graded
        ? 'done'
        : item.isOverdue || (item.daysUntil !== null && item.daysUntil <= 7)
          ? 'urgent'
          : item.daysUntil !== null && item.daysUntil <= 14
            ? 'soon'
            : '';

      const dateBlock = item.date
        ? `<div class="tt-date"><div class="tt-day">${item.date.getDate()}</div><div class="tt-mon">${escapeHTML(item.date.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase())}</div></div>`
        : '<div class="tt-date tt-tbd"><div class="tt-day">TBD</div><div class="tt-mon">No date</div></div>';

      let cdHtml = '';
      if (item.graded) {
        cdHtml = '<span class="tt-cd graded">Graded</span>';
      } else if (item.daysUntil !== null) {
        const cls = item.daysUntil <= 7 ? 'urgent' : item.daysUntil <= 14 ? 'soon' : '';
        const lbl = item.daysUntil === 0 ? 'Today' : item.daysUntil < 0 ? `Overdue ${Math.abs(item.daysUntil)}d` : `${item.daysUntil}d`;
        cdHtml = `<span class="tt-cd ${cls}">${lbl}</span>`;
      } else {
        cdHtml = '<span class="tt-cd">No date</span>';
      }

      const chips = [];
      if (item.score?.subSummary) {
        const s = item.score.subSummary;
        const lbl = s.bestOf < s.totalCount ? `Best ${s.bestOf}/${s.totalCount}` : `Avg ${s.totalCount}`;
        chips.push(`<span class="tt-meta-chip">${lbl} · ${s.enteredCount}/${s.totalCount}</span>`);
      }
      if (c.time || c.duration) {
        const timeText = [c.time, c.duration].filter(Boolean).join(' · ');
        chips.push(`<span class="tt-meta-chip">${icon('clock', 11)} ${escapeHTML(timeText)}</span>`);
      }
      if (c.readingTime) chips.push(`<span class="tt-meta-chip">${icon('bookOpen', 11)} ${escapeHTML(c.readingTime)} reading</span>`);
      if (c.location) chips.push(`<span class="tt-meta-chip">${icon('mapPin', 11)} ${escapeHTML(c.location)}</span>`);
      if (c.seat) chips.push(`<span class="tt-meta-chip">${icon('armchair', 11)} Seat ${escapeHTML(c.seat)}</span>`);
      if (c.openBook === 'yes') chips.push(`<span class="tt-meta-chip is-open">${icon('check', 11)} Open book</span>`);
      else if (c.openBook === 'no') chips.push(`<span class="tt-meta-chip is-closed">${icon('slash', 11)} Closed book</span>`);

      const inlineMarkHtml = item.score?.subSummary
        ? `<button type="button" class="btn btn-ghost btn-xs tt-sub-mark-btn"
                   data-action="open-exam-view" data-yid="${escapeHTML(yr.id)}" data-cid="${escapeHTML(c.id)}">
            ${item.mark !== null ? `${item.mark.toFixed(1)}%` : 'Scores'}
          </button>`
        : `<input type="text" autocomplete="off" class="inp tt-inline-mark"
                 placeholder="Mark" title="Enter a % or fraction like 6/7" value="${item.graded ? escapeHTML(yr.marks?.[c.id]) : ''}"
                 aria-label="Mark for ${escapeHTML(c.name)}"
                 data-action="comp-mark-input" data-yid="${escapeHTML(yr.id)}" data-cid="${escapeHTML(c.id)}" />`;

      html += `<div class="tt-item ${sc}">
        <button type="button" class="tt-item-main-btn" data-action="open-exam-view" data-yid="${escapeHTML(yr.id)}" data-cid="${escapeHTML(c.id)}">
          ${dateBlock}
          <div class="tt-info">
            <div class="tt-title">${escapeHTML(item.mod.name)}: ${escapeHTML(c.name)}</div>
            <div class="tt-meta">
              <span class="tt-mod">${escapeHTML(item.mod.code)}</span>
              ${catBadgeHtml(c.category)}
              <span class="tt-wt">${c.passFail ? 'Pass/Fail' : `${c.weight}%`}</span>
              ${chips.join('')}
            </div>
          </div>
        </button>
        <div class="tt-right">
          ${inlineMarkHtml}
          ${cdHtml}
          <button type="button" class="icon-btn" aria-label="Edit ${escapeHTML(c.name)}" title="Edit component"
                  data-action="open-comp-edit" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(item.mod.id)}" data-cid="${escapeHTML(c.id)}">
            ${icon('edit', 14)}
          </button>
        </div>
      </div>`;
    });

    html += '</div>';
  }
  return html;
}

export function openExamView(yid, compId) {
  const yr = getYear(yid);
  if (!yr) return;
  let mod = null;
  let comp = null;
  for (const m of yr.modules) {
    const found = (m.components || []).find((c) => c.id === compId);
    if (found) {
      mod = m;
      comp = found;
      break;
    }
  }
  if (!mod || !comp) return;
  _examViewContext = { yid, modId: mod.id, compId };

  const sc = getComponentScore(comp, yr.marks);
  const graded = sc.isComplete;
  const d = parseDate(comp.date);
  const du = d ? daysUntilDate(d) : null;

  document.getElementById('ev-modbadge').textContent = mod.code;
  document.getElementById('ev-catbadge').innerHTML = catBadgeHtml(comp.category);
  document.getElementById('ev-title').textContent = `${mod.name}: ${comp.name}`;

  const cdVal = document.getElementById('ev-cd-val');
  const cdLbl = document.getElementById('ev-cd-lbl');
  if (graded) {
    cdVal.textContent = 'Graded';
    cdVal.className = 'modal-cd-val done';
    cdLbl.textContent = 'Status';
  } else if (sc.isPartial && sc.subSummary) {
    cdVal.textContent = `${sc.subSummary.enteredCount} / ${sc.subSummary.bestOf} graded`;
    cdVal.className = 'modal-cd-val';
    cdLbl.textContent = 'Progress';
  } else if (d) {
    const txt = du < 0 ? `Overdue ${Math.abs(du)}d` : du === 0 ? 'Today' : `${du} days`;
    const cls = du <= 7 ? 'urgent' : du <= 14 ? 'soon' : '';
    cdVal.textContent = txt;
    cdVal.className = `modal-cd-val ${cls}`;
    cdLbl.textContent = du < 0 ? 'Status' : 'Time remaining';
  } else {
    cdVal.textContent = 'No date';
    cdVal.className = 'modal-cd-val';
    cdLbl.textContent = 'Schedule';
  }

  let grid = '';
  if (comp.date) grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('calendar', 12)} Date</div><div class="modal-det-val hl">${fmtDate(comp.date)}</div></div>`;
  if (comp.time) grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('clock', 12)} Time</div><div class="modal-det-val hl">${escapeHTML(comp.time)}</div></div>`;
  if (comp.duration) grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('clock', 12)} Duration</div><div class="modal-det-val">${escapeHTML(comp.duration)}</div></div>`;
  if (comp.readingTime) grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('bookOpen', 12)} Reading time</div><div class="modal-det-val">${escapeHTML(comp.readingTime)}</div></div>`;
  if (comp.location) grid += `<div class="modal-det full"><div class="modal-det-lbl">${icon('mapPin', 12)} Venue</div><div class="modal-det-val">${escapeHTML(comp.location)}</div></div>`;
  if (comp.seat) grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('armchair', 12)} Seat</div><div class="modal-det-val hl">${escapeHTML(comp.seat)}</div></div>`;
  if (comp.openBook) grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('book', 12)} Open book</div><div class="modal-det-val">${comp.openBook === 'yes' ? 'Open book' : 'Closed book'}</div></div>`;
  grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('scale', 12)} Weight</div><div class="modal-det-val">${comp.passFail ? 'Pass / Fail' : `${comp.weight}% of module`}</div></div>`;
  grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('layers', 12)} CATS</div><div class="modal-det-val">${mod.cats} CATS</div></div>`;
  if (sc.subSummary) {
    const ruleTxt = sc.subSummary.bestOf < sc.subSummary.totalCount
      ? `Best ${sc.subSummary.bestOf} of ${sc.subSummary.totalCount}`
      : `Average of ${sc.subSummary.totalCount}`;
    grid += `<div class="modal-det full"><div class="modal-det-lbl">${icon('sliders', 12)} Scoring rule</div><div class="modal-det-val">${escapeHTML(ruleTxt)}</div></div>`;
  }
  grid += `<div class="modal-det full" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
    <div><div class="modal-det-lbl">Details</div><div class="muted-note">Update date, time, venue, weight, or Best N of M rule</div></div>
    <button type="button" class="btn btn-ghost btn-sm" id="evEditCompBtn">${icon('edit', 13)} Edit component</button>
  </div>`;
  document.getElementById('ev-grid').innerHTML = grid;

  const markSection = document.getElementById('ev-mark');
  const mv = sc.hasMark && sc.effectiveMark !== null ? sc.effectiveMark : null;
  const col = mv !== null ? gradeColor(mv) : 'var(--tx3)';

  if (hasSubItems(comp)) {
    const sub = sc.subSummary;
    const subInputs = comp.subItems.map((si) => {
      const isCounted = sub.countedIds.has(si.id);
      const isDropped = sub.droppedIds.has(si.id);
      const pill = isDropped
        ? '<span class="subitem-pill is-dropped">Dropped</span>'
        : isCounted
          ? '<span class="subitem-pill is-counted">Counts</span>'
          : '<span class="subitem-pill is-empty">—</span>';
      return `<div class="ev-sub-row ${isDropped ? 'is-dropped' : ''}">
        <span class="ev-sub-name">${escapeHTML(si.name)}</span>
        <div class="comp-mark-wrap">
          <input type="text" autocomplete="off" class="form-inp form-inp-mono form-inp-xs ev-sub-inp"
                 data-ev-siid="${escapeHTML(si.id)}" placeholder="—" title="Enter a % or fraction like 6/7"
                 value="${hasEnteredMark(si.mark) ? escapeHTML(si.mark) : ''}" aria-label="${escapeHTML(si.name)} mark" />
          <span class="comp-mark-unit">%</span>
        </div>
        ${pill}
      </div>`;
    }).join('');

    markSection.innerHTML = `
      ${mv !== null ? `<div style="display:flex;align-items:baseline;gap:12px;margin-bottom:12px">
        <div class="modal-mark-big" style="color:${col}">${mv.toFixed(1)}%</div>
        <div style="font-weight:700;color:${col}">${escapeHTML(gradeClass(mv))}</div>
      </div>` : ''}
      <div class="ev-sub-list">${subInputs}</div>
      <div class="ev-mark-editor" style="margin-top:12px">
        <button type="button" class="btn btn-primary btn-sm" id="evSaveSubMarksBtn">Save scores</button>
        ${sc.hasMark ? '<button type="button" class="btn btn-ghost btn-sm" id="evClearSubMarksBtn">Clear all</button>' : ''}
      </div>
    `;
  } else {
    const rawMark = yr.marks?.[compId];
    markSection.innerHTML = `
      ${mv !== null ? `<div style="display:flex;align-items:baseline;gap:12px;margin-bottom:12px">
        <div class="modal-mark-big" style="color:${col}">${mv.toFixed(1)}%</div>
        <div style="font-weight:700;color:${col}">${escapeHTML(gradeClass(mv))}</div>
      </div>` : ''}
      <div class="ev-mark-editor">
        <label for="ev-quick-mark" class="sr-only">Mark percentage</label>
        <input type="text" autocomplete="off" id="ev-quick-mark" class="form-inp form-inp-mono form-inp-narrow" placeholder="e.g. 72 or 6/7" value="${sc.hasMark ? escapeHTML(rawMark) : ''}" />
        <button type="button" class="btn btn-primary btn-sm" id="evSaveMarkBtn">Save mark</button>
        ${sc.hasMark ? '<button type="button" class="btn btn-ghost btn-sm" id="evClearMarkBtn">Clear</button>' : ''}
      </div>
    `;
  }

  openOverlay('examViewOverlay');
}

// ── Export Assessments to .ics ──────────────────────────────────────────────
function pad2(n) { return String(n).padStart(2, '0'); }

function escapeIcsText(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

export function exportAssessmentsIcs(yid) {
  const yr = getYear(yid);
  if (!yr) return;

  const dated = [];
  yr.modules.forEach((mod) => {
    (mod.components || []).forEach((c) => {
      const d = parseDate(c.date);
      if (d) dated.push({ mod, comp: c, date: d });
    });
  });

  if (!dated.length) {
    showToast('Add dates to your assessments first before downloading a calendar file.');
    return;
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Gradewick//Warwick Assessments//EN',
    'CALSCALE:GREGORIAN',
  ];

  dated.forEach(({ mod, comp, date }) => {
    const y = date.getFullYear();
    const m = pad2(date.getMonth() + 1);
    const day = pad2(date.getDate());
    const uid = `gradewick-${comp.id}@gradewick.local`;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${stamp}`);

    const timeMatch = String(comp.time || '').match(/^(\d{1,2}):(\d{2})/);
    if (timeMatch) {
      const sh = parseInt(timeMatch[1], 10);
      const sm = parseInt(timeMatch[2], 10);
      let durMins = 120;
      const durH = String(comp.duration || '').match(/(\d+)\s*h/i);
      const durM = String(comp.duration || '').match(/(\d+)\s*m/i);
      if (durH || durM) {
        durMins = (durH ? parseInt(durH[1], 10) * 60 : 0) + (durM ? parseInt(durM[1], 10) : 0);
      }
      const startDate = new Date(y, date.getMonth(), date.getDate(), sh, sm, 0);
      const endDate = new Date(startDate.getTime() + Math.max(30, durMins) * 60000);
      lines.push(`DTSTART:${y}${m}${day}T${pad2(startDate.getHours())}${pad2(startDate.getMinutes())}00`);
      lines.push(`DTEND:${endDate.getFullYear()}${pad2(endDate.getMonth() + 1)}${pad2(endDate.getDate())}T${pad2(endDate.getHours())}${pad2(endDate.getMinutes())}00`);
    } else {
      const nextDay = new Date(y, date.getMonth(), date.getDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${y}${m}${day}`);
      lines.push(`DTEND;VALUE=DATE:${nextDay.getFullYear()}${pad2(nextDay.getMonth() + 1)}${pad2(nextDay.getDate())}`);
    }

    lines.push(`SUMMARY:${escapeIcsText(`${mod.code}: ${comp.name} (${comp.weight}%)`)}`);
    if (comp.location) lines.push(`LOCATION:${escapeIcsText(comp.location)}`);
    const descParts = [
      `Module: ${mod.code} ${mod.name}`,
      `Category: ${comp.category || 'Coursework'}`,
      `Weight: ${comp.weight}%`,
      comp.seat ? `Seat: ${comp.seat}` : '',
      comp.readingTime ? `Reading time: ${comp.readingTime}` : '',
      comp.openBook === 'yes' ? 'Open book' : comp.openBook === 'no' ? 'Closed book' : '',
    ].filter(Boolean);
    lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  const slug = yr.label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  downloadFile(`gradewick-${slug}-assessments.ics`, lines.join('\r\n'), 'text/calendar;charset=utf-8');
  showToast(`Downloaded calendar file with ${dated.length} assessment${dated.length !== 1 ? 's' : ''}.`);
}

// ── Import Exam Timetable (.xlsx / .csv / .ics / Paste / Official Auto-Fill) ─
async function importExamFileForYear(yid, file) {
  const yr = getYear(yid);
  const statusEl = document.getElementById('examImportStatus');
  if (!yr || !file) return;

  const includeResits = !!document.getElementById('examImportIncludeResits')?.checked;
  if (statusEl) statusEl.innerHTML = '<span class="muted-note">Reading exam timetable…</span>';

  try {
    const ext = String(file.name || '').toLowerCase().split('.').pop();
    const { applyExamsToYear, parseExamTableRows } = await import('../exam-parser.js');
    let examsMap = {};
    let dateFixes = 0;

    if (ext === 'xlsx') {
      const { parseXlsxBuffer } = await import('../xlsx-lite.js');
      const buf = await file.arrayBuffer();
      const rows = await parseXlsxBuffer(buf);
      const parsed = parseExamTableRows(rows, { includeResits });
      if (!parsed.foundHeader) {
        if (statusEl) statusEl.innerHTML = '<span style="color:var(--am)">Could not find a "Module Code" header row in this .xlsx file.</span>';
        return;
      }
      examsMap = parsed.exams;
      dateFixes = parsed.dateFixes;
    } else {
      const text = await file.text();
      if (text.includes('BEGIN:VCALENDAR')) {
        const { parseIcal } = await import('./timetable.js');
        const events = parseIcal(text);
        events.forEach((ev) => {
          if (!ev.start || !ev.summary) return;
          const m = ev.summary.match(/\b([A-Z]{2,4}\d{2,3}[A-Z0-9]?(?:-\d+)?)\b/i);
          if (!m) return;
          const code = m[1].toUpperCase();
          const y = ev.start.getFullYear();
          const mo = pad2(ev.start.getMonth() + 1);
          const da = pad2(ev.start.getDate());
          const time = `${pad2(ev.start.getHours())}:${pad2(ev.start.getMinutes())}`;
          let duration = '';
          if (ev.end) {
            const mins = Math.round((ev.end - ev.start) / 60000);
            if (mins > 0) duration = `${Math.floor(mins / 60)}h ${mins % 60}m`;
          }
          if (!examsMap[code]) examsMap[code] = [];
          examsMap[code].push({
            paperCode: '',
            title: ev.summary,
            date: `${y}-${mo}-${da}`,
            time,
            duration,
            readingTime: '',
            location: ev.location || '',
          });
        });
      } else {
        const { parseCsvRows } = await import('../xlsx-lite.js');
        const rows = parseCsvRows(text);
        const parsed = parseExamTableRows(rows, { includeResits });
        if (!parsed.foundHeader) {
          if (statusEl) statusEl.innerHTML = '<span style="color:var(--am)">Could not find a "Module Code" header row in this .csv file.</span>';
          return;
        }
        examsMap = parsed.exams;
        dateFixes = parsed.dateFixes;
      }
    }

    const res = applyExamsToYear(yr, examsMap, { mode: 'manual', source: 'imported' });
    if (res.matchedComponents === 0) {
      if (statusEl) statusEl.innerHTML = '<span style="color:var(--am)">No matching exam components found in this year. Check that your modules have an Exam component and matching module codes.</span>';
      return;
    }

    persist();
    _onMutate?.(yid);
    const fixNote = dateFixes ? ` (fixed ${dateFixes} date format quirk${dateFixes !== 1 ? 's' : ''})` : '';
    if (statusEl) statusEl.innerHTML = `<span style="color:var(--gn)">Updated ${res.matchedComponents} exam component${res.matchedComponents !== 1 ? 's' : ''} across ${res.matchedModules} module${res.matchedModules !== 1 ? 's' : ''}${fixNote}.</span>`;
    showToast(`Updated ${res.matchedComponents} exam date${res.matchedComponents !== 1 ? 's' : ''}.`);
    setTimeout(() => closeOverlay('examImportOverlay'), 800);
  } catch (err) {
    if (statusEl) statusEl.innerHTML = `<span style="color:var(--red)">Could not read file: ${escapeHTML(err?.message || 'Unknown error')}</span>`;
  }
}

async function importPastedExamsForYear(yid, rawText) {
  const yr = getYear(yid);
  const statusEl = document.getElementById('examImportStatus');
  if (!yr) return;
  if (!String(rawText || '').trim()) {
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--am)">Paste your personalised exam timetable rows first.</span>';
    return;
  }

  const includeResits = !!document.getElementById('examImportIncludeResits')?.checked;
  const { applyExamsToYear, parsePastedExamText } = await import('../exam-parser.js');
  const parsed = parsePastedExamText(rawText, { includeResits });
  if (!parsed.totalAdded) {
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--am)">No exam rows recognised. Include module codes and dates (e.g. CS126-15 28/05/2026 09:30 Seat A14).</span>';
    return;
  }

  const res = applyExamsToYear(yr, parsed.exams, { mode: 'manual', source: 'imported' });
  if (res.matchedComponents === 0) {
    if (statusEl) statusEl.innerHTML = `<span style="color:var(--am)">Found ${parsed.totalAdded} exam row${parsed.totalAdded !== 1 ? 's' : ''}, but none matched an Exam in ${escapeHTML(yr.label)}.</span>`;
    return;
  }

  persist();
  _onMutate?.(yid);
  if (statusEl) statusEl.innerHTML = `<span style="color:var(--gn)">Updated ${res.matchedComponents} exam component${res.matchedComponents !== 1 ? 's' : ''} across ${res.matchedModules} module${res.matchedModules !== 1 ? 's' : ''}.</span>`;
  showToast(`Updated ${res.matchedComponents} exam date${res.matchedComponents !== 1 ? 's' : ''}.`);
  setTimeout(() => closeOverlay('examImportOverlay'), 800);
}

export async function autoFillOfficialExamsForYear(yid, { fromModal = false } = {}) {
  const yr = getYear(yid);
  const statusEl = fromModal ? document.getElementById('examImportStatus') : null;
  if (!yr) return;
  try {
    const data = await loadExamTimetable();
    if (!data?.exams || !Object.keys(data.exams).length) {
      if (statusEl) statusEl.innerHTML = '<span style="color:var(--am)">No official Warwick exam timetable is ready yet.</span>';
      else showToast('No official Warwick exam timetable is ready yet.');
      return;
    }
    const { applyExamsToYear } = await import('../exam-parser.js');
    const res = applyExamsToYear(yr, data.exams, {
      mode: 'manual',
      source: 'official',
      period: data.period || '',
      periodId: data.periodId || '',
    });
    if (res.matchedComponents === 0) {
      if (statusEl) statusEl.innerHTML = `<span style="color:var(--am)">None of your ${escapeHTML(yr.label)} exam components matched the bundled ${escapeHTML(data.period || 'Warwick')} timetable.</span>`;
      else showToast(`No matching ${data.period || 'Warwick'} exams found in ${yr.label}.`);
      return;
    }
    persist();
    _onMutate?.(yid);
    if (statusEl) statusEl.innerHTML = `<span style="color:var(--gn)">Filled in ${res.matchedComponents} ${escapeHTML(data.period || 'Warwick')} exam${res.matchedComponents !== 1 ? 's' : ''}. Check your personalised timetable for your exact room and seat.</span>`;
    showToast(`Filled in ${res.matchedComponents} ${data.period || 'Warwick'} exam date${res.matchedComponents !== 1 ? 's' : ''}.`);
    if (fromModal) setTimeout(() => closeOverlay('examImportOverlay'), 900);
  } catch {
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--red)">Could not load exam timetable.</span>';
    else showToast('Could not load exam timetable.');
  }
}

async function renderOfficialExamBundleBox(yid) {
  const box = document.getElementById('examOfficialBox');
  if (!box) return;
  const yr = getYear(yid);
  box.innerHTML = '<div class="muted-note">Checking Warwick exam timetable…</div>';

  try {
    const data = await loadExamTimetable();
    const totalMods = Object.keys(data?.exams || {}).length;
    if (!totalMods) {
      box.innerHTML = `
        <div class="exam-official-empty">
          <strong>No official timetable published for this period yet</strong>
          <span>When Warwick releases the full timetable, matching exams will fill in automatically. You can also paste your personalised timetable or upload a file below.</span>
        </div>`;
      return;
    }
    const { inferAcademicYearFromExams, inspectYearOfficialExams, isYearEligibleForExams } = await import('../exam-parser.js');
    const eligible = isYearEligibleForExams(yr, APP.years, data);
    const bundleAcyr = inferAcademicYearFromExams(data);
    if (!eligible && bundleAcyr && yr?.acyr) {
      box.innerHTML = `
        <div class="exam-official-empty">
          <strong>${escapeHTML(data.period || 'Warwick Exam Timetable')} is for ${escapeHTML(bundleAcyr)}</strong>
          <span>${escapeHTML(yr.label)} is set to ${escapeHTML(yr.acyr)}, so ${escapeHTML(data.period || 'these')} exam dates won't auto-fill here. Switch to your ${escapeHTML(bundleAcyr)} year, or edit ${escapeHTML(yr.label)} in the sidebar if it's your current year.</span>
        </div>`;
      return;
    }
    const info = inspectYearOfficialExams(yr, data);
    const totalMatched = info.totalMatched;
    const allFilled = totalMatched > 0 && info.pendingCount === 0;
    const codesNote = info.matchedCodes.length
      ? ` (${info.matchedCodes.slice(0, 4).join(', ')}${info.matchedCodes.length > 4 ? ` +${info.matchedCodes.length - 4} more` : ''})`
      : '';
    const subText = totalMatched === 0
      ? `None of your ${yr?.modules?.length || 0} modules in ${escapeHTML(yr?.label || 'this year')} have a central ${escapeHTML(data.period || 'Warwick')} exam${data.updatedAt ? ` · updated ${escapeHTML(data.updatedAt)}` : ''}.`
      : allFilled
        ? `Filled in <strong>${info.filledCount}</strong> exam${info.filledCount !== 1 ? 's' : ''} in ${escapeHTML(yr?.label || 'this year')}${escapeHTML(codesNote)}${data.updatedAt ? ` · updated ${escapeHTML(data.updatedAt)}` : ''}.`
        : `Found <strong>${totalMatched}</strong> exam${totalMatched !== 1 ? 's' : ''} in ${escapeHTML(yr?.label || 'this year')}${escapeHTML(codesNote)}${data.updatedAt ? ` · updated ${escapeHTML(data.updatedAt)}` : ''}.`;
    const btnLabel = allFilled ? 'Refresh dates' : 'Auto-fill dates';

    box.innerHTML = `
      <div class="exam-official-ready">
        <div>
          <div class="exam-official-title">${escapeHTML(data.period || 'Warwick Exam Timetable')} ${allFilled ? 'ready' : 'available'}</div>
          <div class="exam-official-sub">${subText}</div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="examAutoFillOfficialBtn" ${totalMatched ? '' : 'disabled'}>
          ${icon('calendar', 13)} ${btnLabel}
        </button>
      </div>
      <div class="form-help" style="margin-top:6px">Official dates fill in automatically. Check your personalised Warwick timetable for your exact room and seat.</div>`;
  } catch {
    box.innerHTML = '<div class="muted-note">Could not load the official timetable right now. Paste your personalised timetable or upload a file below.</div>';
  }
}

export function openExamImport(yid) {
  document.getElementById('examImportYid').value = yid;
  const st = document.getElementById('examImportStatus');
  if (st) st.textContent = '';
  const inp = document.getElementById('examImportFileInput');
  if (inp) inp.value = '';
  const pasteEl = document.getElementById('examImportPasteInput');
  if (pasteEl) pasteEl.value = '';
  const resitEl = document.getElementById('examImportIncludeResits');
  if (resitEl) resitEl.checked = false;
  openOverlay('examImportOverlay');
  renderOfficialExamBundleBox(yid);
}

export function openExamSchedule(yid) {
  const body = document.getElementById('examScheduleBody');
  if (body) {
    const rows = EXAM_PERIODS_2026_27.map((p) => {
      const st = getExamPeriodStatus(p);
      return `
        <div class="exam-period-card is-${st.key}">
          <div class="exam-period-top">
            <div class="exam-period-name">${escapeHTML(p.label)}</div>
            <span class="exam-period-badge is-${st.key}">${escapeHTML(st.label)}</span>
          </div>
          <div class="exam-period-dates">${icon('calendar', 12)} <strong>${escapeHTML(p.examDatesLabel)}</strong> · ${escapeHTML(p.types)}</div>
          <div class="exam-period-pubs">
            <span>Full timetable: <strong>${escapeHTML(p.timetableReleaseLabel)}</strong></span>
            <span>Personalised: <strong>${escapeHTML(p.personalisedReleaseLabel)}</strong></span>
          </div>
          ${p.note ? `<div class="exam-period-note">${escapeHTML(p.note)}</div>` : ''}
        </div>`;
    }).join('');

    body.innerHTML = `
      <p class="modal-hint-text">Official 2026/27 central Warwick exam periods and release dates. Departments may run local exams outside these dates.</p>
      <div class="exam-period-list">${rows}</div>
      <div class="modal-actions" style="margin-top:14px">
        ${yid ? `<button type="button" class="btn btn-primary btn-sm" id="examScheduleImportBtn" data-yid="${escapeHTML(yid)}">${icon('upload', 13)} Add / auto-fill exam dates</button>` : ''}
        <a href="${escapeHTML(WARWICK_EXAM_TIMETABLES_URL)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">Warwick Timetables ${icon('externalLink', 12)}</a>
        <a href="${escapeHTML(WARWICK_EXAM_DATES_URL)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">Official Dates Page ${icon('externalLink', 12)}</a>
      </div>`;
  }
  openOverlay('examScheduleOverlay');
}

export function initAssessmentsView({ onMutate, onOpenCompEdit }) {
  _onMutate = onMutate;
  _onOpenCompEdit = onOpenCompEdit;

  document.getElementById('examViewOverlay')?.addEventListener('click', (e) => {
    if (e.target.closest('#evEditCompBtn') && _examViewContext) {
      const ctx = _examViewContext;
      closeOverlay('examViewOverlay');
      _onOpenCompEdit?.(ctx.yid, ctx.modId, ctx.compId);
      return;
    }
    if (e.target.closest('#evSaveMarkBtn') && _examViewContext) {
      const yr = getYear(_examViewContext.yid);
      const val = document.getElementById('ev-quick-mark')?.value.trim() ?? '';
      if (!yr) return;
      if (val === '') delete yr.marks[_examViewContext.compId];
      else {
        const parsed = parseMarkInput(val);
        if (parsed === null) {
          showToast('Enter a percentage or fraction like 6/7.');
          return;
        }
        yr.marks[_examViewContext.compId] = parsed;
      }
      persist();
      _onMutate?.(yr.id);
      closeOverlay('examViewOverlay');
      showToast('Mark updated.');
      return;
    }
    if (e.target.closest('#evClearMarkBtn') && _examViewContext) {
      const yr = getYear(_examViewContext.yid);
      if (!yr) return;
      delete yr.marks[_examViewContext.compId];
      persist();
      _onMutate?.(yr.id);
      closeOverlay('examViewOverlay');
      showToast('Mark cleared.');
      return;
    }
    if (e.target.closest('#evSaveSubMarksBtn') && _examViewContext) {
      const yr = getYear(_examViewContext.yid);
      const mod = yr?.modules.find((m) => m.id === _examViewContext.modId);
      const comp = mod?.components.find((c) => c.id === _examViewContext.compId);
      if (!yr || !comp || !Array.isArray(comp.subItems)) return;
      let hadInvalid = false;
      document.querySelectorAll('#ev-mark .ev-sub-inp').forEach((inp) => {
        const si = comp.subItems.find((s) => s.id === inp.dataset.evSiid);
        if (!si) return;
        const val = inp.value.trim();
        if (val === '') si.mark = '';
        else {
          const parsed = parseMarkInput(val);
          if (parsed === null) hadInvalid = true;
          else si.mark = parsed;
        }
      });
      if (hadInvalid) {
        showToast('Enter percentages or fractions like 6/7.');
        return;
      }
      persist();
      _onMutate?.(yr.id);
      closeOverlay('examViewOverlay');
      showToast('Scores updated.');
      return;
    }
    if (e.target.closest('#evClearSubMarksBtn') && _examViewContext) {
      const yr = getYear(_examViewContext.yid);
      const mod = yr?.modules.find((m) => m.id === _examViewContext.modId);
      const comp = mod?.components.find((c) => c.id === _examViewContext.compId);
      if (!yr || !comp || !Array.isArray(comp.subItems)) return;
      comp.subItems.forEach((si) => { si.mark = ''; });
      persist();
      _onMutate?.(yr.id);
      closeOverlay('examViewOverlay');
      showToast('Scores cleared.');
    }
  });

  document.getElementById('examViewOverlay')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'ev-quick-mark') {
      e.preventDefault();
      document.getElementById('evSaveMarkBtn')?.click();
    }
  });

  document.getElementById('examImportFileInput')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    const yid = document.getElementById('examImportYid')?.value;
    if (file && yid) importExamFileForYear(yid, file);
  });

  document.getElementById('examImportPasteBtn')?.addEventListener('click', () => {
    const yid = document.getElementById('examImportYid')?.value;
    const raw = document.getElementById('examImportPasteInput')?.value || '';
    if (yid) importPastedExamsForYear(yid, raw);
  });

  document.getElementById('examOfficialBox')?.addEventListener('click', (e) => {
    if (e.target.closest('#examAutoFillOfficialBtn')) {
      const yid = document.getElementById('examImportYid')?.value;
      if (yid) autoFillOfficialExamsForYear(yid, { fromModal: true });
    }
  });

  document.getElementById('examScheduleBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('#examScheduleImportBtn');
    if (!btn) return;
    const yid = btn.dataset.yid;
    closeOverlay('examScheduleOverlay');
    if (yid) openExamImport(yid);
  });
}
