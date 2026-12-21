import {
  APP,
  DEFAULT_SUBTAB,
  DEFAULT_TAB_NAMES,
  UI_STATE,
  activeYear,
  getSubtab,
  getYear,
  hasSeenOnboarding,
  loadApp,
  persist,
  setStorageErrorHandler,
  setSubtab,
} from './state.js';
import { currentAcademicStartYear, escapeHTML, formatAcademicYear, makeId } from './utils.js';
import { icon } from './icons.js';
import { initToast, showToast } from './ui/toast.js';
import { closeOverlay, confirmDialog, initModalSystem, openOverlay } from './ui/modal.js';
import { initCommandPalette } from './ui/command-palette.js';
import { applyAppearanceFromSettings, initSettings, openEditSettings } from './settings.js';
import {
  exportDataJSON,
  initDataPrivacy,
  openDataPrivacy,
  printTranscript,
  refreshBackupBanner,
} from './data-privacy.js';
import { initSupportAndHelp, openHelp, openSupport } from './support-help.js';
import { initOnboarding, showCourseOnboarding } from './onboarding.js';
import { buildDashboard } from './views/dashboard.js';
import { buildOverview } from './views/overview.js';
import {
  buildModules,
  clearYearModules,
  clearYearScores,
  initModulesView,
  normaliseModuleWeights,
  openCompEdit,
  openModEdit,
} from './views/modules.js';
import {
  buildAssessments,
  exportAssessmentsIcs,
  initAssessmentsView,
  openExamImport,
  openExamView,
  setAssessmentFilter,
} from './views/assessments.js';
import {
  buildClassTimetable,
  initTimetableView,
  ttClear,
  ttGoToDay,
  ttGoToday,
  ttNavigate,
  ttOpenEvent,
  ttOpenImport,
  ttSetListPeriod,
  ttSetView,
  ttToggleWeekends,
} from './views/timetable.js';
import {
  buildChecklist,
  clMoveTopic,
  clQuickAddSubtopic,
  clQuickAddTopic,
  clResetAll,
  clResetMod,
  clSetStatus,
  initChecklistView,
  openTopicEdit,
} from './views/checklist.js';
import {
  applySolveModule,
  applySolveYear,
  buildSimulator,
  fillModuleSimulation,
  liveUpdateSimComponent,
  resetSimAll,
  resetSimModule,
} from './views/simulator.js';

let _yeEditId = null;

// ── Sidebar Mobile Drawer ───────────────────────────────────────────────────
function setSidebarOpen(open) {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebarOverlay');
  const burger = document.getElementById('hamburgerBtn');
  sidebar?.classList.toggle('open', open);
  overlay?.classList.toggle('open', open);
  document.body.classList.toggle('sidebar-is-open', open);
  burger?.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function closeSidebar() {
  setSidebarOpen(false);
}

// ── Timetables Wrapper (Class Timetable + Assessments & Deadlines) ──────────
function buildTimetablesWrapper(yr) {
  const activeTab = UI_STATE.internalTimetableTab[yr.id] || 'assessments';
  const switcher = `
    <div class="subtab-switch" role="tablist" aria-label="Timetable views">
      <button type="button" class="subtab-btn ${activeTab === 'assessments' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'assessments'}"
              data-action="switch-tt-sub" data-yid="${escapeHTML(yr.id)}" data-tab="assessments">
        ${icon('clipboard', 14)} Assessments &amp; Deadlines
      </button>
      <button type="button" class="subtab-btn ${activeTab === 'class' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'class'}"
              data-action="switch-tt-sub" data-yid="${escapeHTML(yr.id)}" data-tab="class">
        ${icon('calendarDays', 14)} Class Timetable
      </button>
    </div>`;

  const body = activeTab === 'class' ? buildClassTimetable(yr) : buildAssessments(yr);
  return switcher + body;
}

// ── Core Renderers ──────────────────────────────────────────────────────────
function renderHeader() {
  const s = APP.settings;
  const yr = activeYear();

  const logoSub = document.getElementById('logoSub');
  if (logoSub) logoSub.textContent = s.uni || 'University of Warwick';

  const eyeParts = [s.uni, s.dept, s.code].filter(Boolean);
  const eyebrow = document.getElementById('hdrEyebrow');
  if (eyebrow) eyebrow.textContent = eyeParts.length ? eyeParts.join(' · ') : 'Gradewick';

  const titleEl = document.getElementById('hdrTitle');
  if (!titleEl) return;

  const prefix = s.name ? `<span class="hl">${escapeHTML(s.name)}'s </span>` : '';
  if (APP.activeOverview) {
    titleEl.innerHTML = `${prefix}All Years Overview`;
    return;
  }

  const st = yr ? getSubtab(yr.id) : DEFAULT_SUBTAB;
  const tabName = st === 'dashboard'
    ? (yr?.label || 'Dashboard')
    : (s.tabNames?.[st] || DEFAULT_TAB_NAMES[st] || 'Dashboard');

  titleEl.innerHTML = `${prefix}${escapeHTML(tabName)}`;
}

function renderYearsNav() {
  const nav = document.getElementById('yearsNav');
  if (!nav) return;

  const ovActive = !!APP.activeOverview;
  const rows = [
    `<div class="year-row">
      <button type="button" class="year-tab-btn ${ovActive ? 'active' : ''}" data-action="switch-overview" aria-current="${ovActive ? 'page' : 'false'}">
        <span class="yr-left"><span class="yr-dot"></span><span class="yr-label">All Years</span></span>
        <span class="yr-meta">${APP.years.length}</span>
      </button>
    </div>`,
  ];

  APP.years.forEach((yr) => {
    const active = !ovActive && yr.id === APP.activeYear;
    rows.push(`
      <div class="year-row">
        <button type="button" class="year-tab-btn ${active ? 'active' : ''}" data-action="switch-year" data-yid="${escapeHTML(yr.id)}" aria-current="${active ? 'page' : 'false'}">
          <span class="yr-left"><span class="yr-dot"></span><span class="yr-label">${escapeHTML(yr.label)}</span></span>
          ${yr.weighting ? `<span class="yr-meta">${yr.weighting}%</span>` : ''}
        </button>
        <button type="button" class="icon-btn yr-edit-btn" data-action="open-year-edit" data-yid="${escapeHTML(yr.id)}" aria-label="Edit ${escapeHTML(yr.label)}" title="Edit year">
          ${icon('edit', 13)}
        </button>
      </div>
    `);
  });

  rows.push(`
    <button type="button" class="add-year-btn" data-action="open-year-edit" data-yid="">
      ${icon('plus', 13)} Add year
    </button>
  `);

  nav.innerHTML = rows.join('');
}

function renderSidebarNav(yid) {
  const nav = document.getElementById('sidebarNav');
  const yrLabel = document.getElementById('sidebarNavYearLabel');
  if (!nav) return;

  const yr = getYear(yid) || activeYear();
  if (yrLabel) yrLabel.textContent = yr ? yr.label : 'Active year';

  const st = yr ? getSubtab(yr.id) : DEFAULT_SUBTAB;
  const names = APP.settings.tabNames || DEFAULT_TAB_NAMES;

  // Clear active state on per-year tabs while viewing All Years Overview
  nav.classList.toggle('is-dimmed', !!APP.activeOverview);

  const tabs = [
    { id: 'dashboard', iconName: 'dashboard' },
    { id: 'timetables', iconName: 'calendarDays' },
    { id: 'modules', iconName: 'modules' },
    { id: 'checklist', iconName: 'checklist' },
    { id: 'target', iconName: 'target' },
  ];

  nav.innerHTML = tabs.map((t) => {
    const label = names[t.id] || DEFAULT_TAB_NAMES[t.id];
    const isActive = !APP.activeOverview && st === t.id;
    return `
      <div class="nav-row">
        <button type="button" class="nav-btn ${isActive ? 'active' : ''}"
                data-action="switch-subtab" data-yid="${escapeHTML(yr?.id || '')}" data-subtab="${t.id}"
                aria-current="${isActive ? 'page' : 'false'}">
          <span class="nav-btn-left">
            <span class="nav-icon">${icon(t.iconName, 14)}</span>
            <span class="nav-lbl">${escapeHTML(label)}</span>
          </span>
        </button>
        <button type="button" class="icon-btn nav-edit-btn" data-action="open-tab-edit" data-key="${t.id}"
                aria-label="Rename ${escapeHTML(label)}" title="Rename section">
          ${icon('edit', 12)}
        </button>
      </div>`;
  }).join('');
}

function captureOpenCards(pane) {
  if (!pane) return { cardIds: [], subIds: [] };
  const cardIds = [...pane.querySelectorAll('.card.open')].map((c) => c.id);
  const subIds = [...pane.querySelectorAll('.cl-subtopic-list.open')].map((s) => s.id);
  return { cardIds, subIds };
}

function restoreOpenCards(pane, { cardIds = [], subIds = [] }, extra = {}) {
  if (!pane) return;
  const allCards = new Set(cardIds);
  if (extra.keepOpenCardId) allCards.add(extra.keepOpenCardId);
  allCards.forEach((id) => {
    const card = document.getElementById(id);
    if (!card) return;
    card.classList.add('open');
    card.querySelector('[data-action="toggle-card"]')?.setAttribute('aria-expanded', 'true');
  });

  const allSubs = new Set(subIds);
  if (extra.keepOpenSubId) allSubs.add(extra.keepOpenSubId);
  allSubs.forEach((id) => {
    const sub = document.getElementById(id);
    if (sub) sub.classList.add('open');
  });
}

function renderOverviewPane() {
  const pane = document.getElementById('pane-overview');
  if (pane) pane.innerHTML = buildOverview();
}

function renderYearPane(yid, opts = {}) {
  const yr = getYear(yid);
  const pane = document.getElementById(`pane-${yid}`);
  if (!yr || !pane) return;

  const prevOpen = captureOpenCards(pane);
  const st = getSubtab(yid);

  pane.innerHTML = `
    <div class="subpane ${st === 'dashboard' ? 'active' : ''}" id="sp-${escapeHTML(yid)}-dashboard">${buildDashboard(yr)}</div>
    <div class="subpane ${st === 'timetables' ? 'active' : ''}" id="sp-${escapeHTML(yid)}-timetables">${buildTimetablesWrapper(yr)}</div>
    <div class="subpane ${st === 'modules' ? 'active' : ''}" id="sp-${escapeHTML(yid)}-modules">${buildModules(yr)}</div>
    <div class="subpane ${st === 'checklist' ? 'active' : ''}" id="sp-${escapeHTML(yid)}-checklist">${buildChecklist(yr)}</div>
    <div class="subpane ${st === 'target' ? 'active' : ''}" id="sp-${escapeHTML(yid)}-target">${buildSimulator(yr)}</div>
  `;

  restoreOpenCards(pane, prevOpen, opts);
}

function renderYearPanes() {
  const cont = document.getElementById('yearPanes');
  if (!cont) return;
  cont.innerHTML = '';

  const ovPane = document.createElement('div');
  ovPane.className = `year-pane${APP.activeOverview ? ' active' : ''}`;
  ovPane.id = 'pane-overview';
  ovPane.style.display = APP.activeOverview ? 'block' : 'none';
  cont.appendChild(ovPane);

  APP.years.forEach((yr) => {
    const pane = document.createElement('div');
    const visible = !APP.activeOverview && yr.id === APP.activeYear;
    pane.className = `year-pane${visible ? ' active' : ''}`;
    pane.id = `pane-${yr.id}`;
    pane.style.display = visible ? 'block' : 'none';
    cont.appendChild(pane);
    renderYearPane(yr.id);
  });

  renderOverviewPane();
}

function renderAll() {
  renderHeader();
  renderYearsNav();
  renderYearPanes();
  renderSidebarNav(APP.activeYear);
  refreshBackupBanner();
}

function refreshYearAndOverview(yid, opts = {}) {
  renderYearPane(yid, opts);
  renderOverviewPane();
  renderHeader();
  refreshBackupBanner();
}

// ── Navigation Actions ──────────────────────────────────────────────────────
function switchYear(yid) {
  if (!getYear(yid)) return;
  APP.activeYear = yid;
  APP.activeOverview = false;
  document.querySelectorAll('.year-pane').forEach((p) => {
    const show = p.id === `pane-${yid}`;
    p.style.display = show ? 'block' : 'none';
    p.classList.toggle('active', show);
  });
  renderYearsNav();
  renderSidebarNav(yid);
  renderHeader();
  persist({ recordEdit: false });
  closeSidebar();
}

function switchOverview() {
  APP.activeOverview = true;
  renderOverviewPane();
  document.querySelectorAll('.year-pane').forEach((p) => {
    const show = p.id === 'pane-overview';
    p.style.display = show ? 'block' : 'none';
    p.classList.toggle('active', show);
  });
  renderYearsNav();
  renderSidebarNav(APP.activeYear);
  renderHeader();
  persist({ recordEdit: false });
  closeSidebar();
}

function switchSubtab(yid, st) {
  if (!getYear(yid)) return;
  setSubtab(yid, st);

  if (APP.activeOverview || APP.activeYear !== yid) {
    APP.activeOverview = false;
    APP.activeYear = yid;
    document.querySelectorAll('.year-pane').forEach((p) => {
      const show = p.id === `pane-${yid}`;
      p.style.display = show ? 'block' : 'none';
      p.classList.toggle('active', show);
    });
    renderYearsNav();
  }

  document.querySelectorAll(`#pane-${CSS.escape(yid)} > .subpane`).forEach((p) => p.classList.remove('active'));
  document.getElementById(`sp-${yid}-${st}`)?.classList.add('active');
  renderSidebarNav(yid);
  renderHeader();
  persist({ recordEdit: false });
  closeSidebar();
}

function openModuleInYear(yid, modId, tab = 'modules') {
  switchSubtab(yid, tab);
  const cardId = tab === 'checklist' ? `clcard-${yid}-${modId}` : `modcard-${yid}-${modId}`;
  const card = document.getElementById(cardId);
  if (card) {
    card.classList.add('open');
    card.querySelector('[data-action="toggle-card"]')?.setAttribute('aria-expanded', 'true');
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

// ── Year Edit & Tab Rename Modals ───────────────────────────────────────────
function openYearEdit(yid = null) {
  _yeEditId = yid || null;
  const yr = yid ? getYear(yid) : null;
  const nextStart = currentAcademicStartYear() + APP.years.length;

  document.getElementById('yearEditEyebrow').textContent = yr ? 'Edit Year' : 'Add Year';
  document.getElementById('yearEditTitle').textContent = yr ? yr.label : 'New Academic Year';
  document.getElementById('ye-label').value = yr ? yr.label : `Year ${APP.years.length + 1}`;
  document.getElementById('ye-acyr').value = yr ? (yr.acyr || '') : formatAcademicYear(nextStart);
  document.getElementById('ye-weighting').value = yr ? (yr.weighting || 0) : 0;
  document.getElementById('deleteYearBtn').style.display = yr && APP.years.length > 1 ? 'inline-flex' : 'none';
  openOverlay('yearEditOverlay');
}

function saveYearEdit() {
  const label = document.getElementById('ye-label').value.trim();
  const acyr = document.getElementById('ye-acyr').value.trim();
  const weighting = Math.max(0, Math.min(100, parseFloat(document.getElementById('ye-weighting').value) || 0));
  if (!label) {
    showToast('Enter a year label.');
    return;
  }

  if (_yeEditId) {
    const yr = getYear(_yeEditId);
    if (yr) {
      yr.label = label;
      yr.acyr = acyr;
      yr.weighting = weighting;
    }
  } else {
    const nid = makeId('y');
    APP.years.push({
      id: nid,
      label,
      acyr,
      modules: [],
      marks: {},
      checklist: {},
      futureModuleGrades: {},
      futureComponentGrades: {},
      weighting,
    });
    APP.activeYear = nid;
    APP.activeOverview = false;
  }

  persist();
  closeOverlay('yearEditOverlay');
  renderAll();
  showToast(_yeEditId ? 'Year updated.' : `${label} added.`);
}

async function deleteCurrentYear() {
  if (APP.years.length <= 1) {
    showToast('At least one academic year is required.');
    return;
  }
  const yr = getYear(_yeEditId);
  if (!yr) return;
  const ok = await confirmDialog({
    title: `Delete ${yr.label}?`,
    message: `Delete "${yr.label}" along with all its modules, marks, checklists, and class timetable events.`,
    confirmLabel: 'Delete year',
    danger: true,
  });
  if (!ok) return;

  APP.years = APP.years.filter((y) => y.id !== _yeEditId);
  if (APP.timetables) delete APP.timetables[_yeEditId];
  if (APP.activeYear === _yeEditId) APP.activeYear = APP.years[0].id;
  persist();
  closeOverlay('yearEditOverlay');
  renderAll();
  showToast(`${yr.label} deleted.`);
}

function openTabEdit(key) {
  document.getElementById('te-key').value = key;
  document.getElementById('te-name').value = APP.settings.tabNames?.[key] || DEFAULT_TAB_NAMES[key] || '';
  openOverlay('tabEditOverlay');
}

function saveTabEdit() {
  const key = document.getElementById('te-key').value;
  const name = document.getElementById('te-name').value.trim();
  if (!name) {
    showToast('Enter a section name.');
    return;
  }
  if (!APP.settings.tabNames) APP.settings.tabNames = { ...DEFAULT_TAB_NAMES };
  APP.settings.tabNames[key] = name;
  persist();
  closeOverlay('tabEditOverlay');
  renderSidebarNav(APP.activeYear);
  renderHeader();
  showToast('Section renamed.');
}

// ── Inline Overview Weighting Editor ────────────────────────────────────────
function startOverviewWeightEdit(yid) {
  const slot = document.getElementById(`ov-wt-slot-${yid}`);
  const yr = getYear(yid);
  if (!slot || !yr) return;

  slot.innerHTML = `
    <span style="display:inline-flex;align-items:center;gap:4px">
      <input type="number" class="form-inp form-inp-mono form-inp-xs" id="ov-wt-inp-${escapeHTML(yid)}"
             min="0" max="100" step="0.5" value="${yr.weighting || 0}" aria-label="Degree weight percentage for ${escapeHTML(yr.label)}" />
      <button type="button" class="btn btn-primary btn-xs" data-action="ov-save-weight" data-yid="${escapeHTML(yid)}">Save</button>
      <button type="button" class="btn btn-ghost btn-xs" data-action="ov-cancel-weight">Cancel</button>
    </span>`;
  const inp = document.getElementById(`ov-wt-inp-${yid}`);
  if (inp) {
    inp.focus();
    inp.select();
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveOverviewWeightEdit(yid); }
      if (e.key === 'Escape') renderOverviewPane();
    });
  }
}

function saveOverviewWeightEdit(yid) {
  const inp = document.getElementById(`ov-wt-inp-${yid}`);
  const yr = getYear(yid);
  if (!inp || !yr) return;
  const val = Math.max(0, Math.min(100, parseFloat(inp.value) || 0));
  yr.weighting = val;
  persist();
  renderOverviewPane();
  renderYearsNav();
  showToast(val ? `${yr.label} set to ${val}% degree weight.` : `${yr.label} weight cleared.`);
}

// ── Mark Entry Handler (Modules & Assessments) ──────────────────────────────
function handleMarkChange(yid, compId, el) {
  const yr = getYear(yid);
  if (!yr) return;
  const raw = el.value.trim();
  if (raw === '') {
    delete yr.marks[compId];
  } else {
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed)) return;
    yr.marks[compId] = Math.min(100, Math.max(0, parsed));
  }
  persist();

  const focusedId = document.activeElement?.id || null;
  refreshYearAndOverview(yid);
  if (focusedId) {
    document.getElementById(focusedId)?.focus();
  }
}

// ── Delegated Global Event Handlers ─────────────────────────────────────────
function wireGlobalEvents() {
  document.getElementById('hamburgerBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = document.getElementById('sidebar')?.classList.contains('open');
    setSidebarOpen(!isOpen);
  });
  document.getElementById('sidebarOverlay')?.addEventListener('click', closeSidebar);

  document.getElementById('yearSaveBtn')?.addEventListener('click', saveYearEdit);
  document.getElementById('deleteYearBtn')?.addEventListener('click', deleteCurrentYear);
  document.getElementById('tabSaveBtn')?.addEventListener('click', saveTabEdit);

  // Global delegated click handler
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;

    switch (action) {
      case 'open-onboarding':
        closeSidebar();
        showCourseOnboarding(false);
        break;
      case 'open-data-privacy':
        closeSidebar();
        openDataPrivacy();
        break;
      case 'open-support':
        closeSidebar();
        openSupport();
        break;
      case 'open-help':
        closeSidebar();
        openHelp();
        break;
      case 'open-settings':
        closeSidebar();
        openEditSettings();
        break;
      case 'print-transcript':
        printTranscript();
        break;
      case 'switch-overview':
        switchOverview();
        break;
      case 'switch-year':
        switchYear(el.dataset.yid);
        break;
      case 'switch-subtab':
        switchSubtab(el.dataset.yid, el.dataset.subtab);
        break;
      case 'goto-assessments':
        UI_STATE.internalTimetableTab[el.dataset.yid] = 'assessments';
        switchSubtab(el.dataset.yid, 'timetables');
        refreshYearAndOverview(el.dataset.yid);
        break;
      case 'open-year-edit':
        openYearEdit(el.dataset.yid || null);
        break;
      case 'open-tab-edit':
        openTabEdit(el.dataset.key);
        break;
      case 'toggle-card': {
        const card = document.getElementById(el.dataset.cardId);
        if (!card) break;
        const willOpen = !card.classList.contains('open');
        card.classList.toggle('open', willOpen);
        el.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        break;
      }
      case 'open-add-module':
        openModEdit(el.dataset.yid, null);
        break;
      case 'open-mod-edit':
        openModEdit(el.dataset.yid, el.dataset.mid);
        break;
      case 'open-comp-edit':
        openCompEdit(el.dataset.yid, el.dataset.mid, el.dataset.cid || null);
        break;
      case 'normalise-weights':
        normaliseModuleWeights(el.dataset.yid, el.dataset.mid);
        break;
      case 'clear-year-scores':
        await clearYearScores(el.dataset.yid);
        break;
      case 'clear-year-modules':
        await clearYearModules(el.dataset.yid);
        break;

      // Dashboard & Overview actions
      case 'set-dashboard-target':
        APP.settings.dashboardTargetGrade = Number(el.dataset.min);
        persist({ recordEdit: false });
        refreshYearAndOverview(APP.activeYear);
        break;
      case 'set-overview-target':
        APP.overviewTargetGrade = Number(el.dataset.min);
        persist({ recordEdit: false });
        renderOverviewPane();
        break;
      case 'ov-edit-weight':
        startOverviewWeightEdit(el.dataset.yid);
        break;
      case 'ov-save-weight':
        saveOverviewWeightEdit(el.dataset.yid);
        break;
      case 'ov-cancel-weight':
        renderOverviewPane();
        break;

      // Timetables wrapper & Assessments actions
      case 'switch-tt-sub':
        UI_STATE.internalTimetableTab[el.dataset.yid] = el.dataset.tab;
        renderYearPane(el.dataset.yid);
        break;
      case 'assess-filter-btn':
        setAssessmentFilter(el.dataset.yid, el.dataset.key, el.dataset.val);
        renderYearPane(el.dataset.yid);
        break;
      case 'open-exam-view':
        openExamView(el.dataset.yid, el.dataset.cid);
        break;
      case 'export-assessments-ics':
        exportAssessmentsIcs(el.dataset.yid);
        break;
      case 'open-exam-import':
        openExamImport(el.dataset.yid);
        break;

      // Class Timetable actions
      case 'tt-open-import':
        ttOpenImport(el.dataset.yid);
        break;
      case 'tt-clear':
        await ttClear(el.dataset.yid);
        break;
      case 'tt-set-view':
        ttSetView(el.dataset.yid, el.dataset.view);
        break;
      case 'tt-set-period':
        ttSetListPeriod(el.dataset.yid, el.dataset.period);
        break;
      case 'tt-toggle-weekends':
        ttToggleWeekends(el.dataset.yid);
        break;
      case 'tt-nav':
        ttNavigate(el.dataset.yid, Number(el.dataset.delta));
        break;
      case 'tt-today':
        ttGoToday(el.dataset.yid);
        break;
      case 'tt-goto-day':
        if (e.target.closest('[data-action="tt-open-event"]')) break;
        ttGoToDay(el.dataset.yid, el.dataset.iso);
        break;
      case 'tt-open-event':
        e.stopPropagation();
        ttOpenEvent(el.dataset.yid, el.dataset.evKey);
        break;

      // Checklist actions
      case 'cl-expand-all':
        document.querySelectorAll(`#sp-${CSS.escape(el.dataset.yid)}-checklist .card`).forEach((c) => {
          c.classList.add('open');
          c.querySelector('[data-action="toggle-card"]')?.setAttribute('aria-expanded', 'true');
        });
        break;
      case 'cl-collapse-all':
        document.querySelectorAll(`#sp-${CSS.escape(el.dataset.yid)}-checklist .card`).forEach((c) => {
          c.classList.remove('open');
          c.querySelector('[data-action="toggle-card"]')?.setAttribute('aria-expanded', 'false');
        });
        break;
      case 'cl-toggle-sub': {
        const sub = document.getElementById(el.dataset.target);
        if (!sub) break;
        const willOpen = !sub.classList.contains('open');
        sub.classList.toggle('open', willOpen);
        el.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        break;
      }
      case 'cl-quick-topic-btn': {
        const inp = el.parentElement?.querySelector('input[data-action="cl-quick-topic"]');
        if (inp) clQuickAddTopic(el.dataset.yid, el.dataset.mid, inp.value);
        break;
      }
      case 'cl-move-topic':
        clMoveTopic(el.dataset.yid, el.dataset.mid, el.dataset.tid, Number(el.dataset.dir));
        break;
      case 'open-topic-edit':
        openTopicEdit(el.dataset.yid, el.dataset.mid);
        break;
      case 'cl-reset-mod':
        await clResetMod(el.dataset.yid, el.dataset.mid);
        break;
      case 'cl-reset-all':
        await clResetAll(el.dataset.yid);
        break;

      // Simulator actions
      case 'sim-set-target':
        APP.overviewTargetGrade = Number(el.dataset.min);
        persist({ recordEdit: false });
        renderYearPane(el.dataset.yid);
        renderOverviewPane();
        break;
      case 'sim-fill-mod':
        fillModuleSimulation(el.dataset.yid, el.dataset.mid, el.dataset.val);
        renderYearPane(el.dataset.yid, { keepOpenCardId: `futcard-${el.dataset.yid}-${el.dataset.mid}` });
        break;
      case 'sim-solve-mod':
        applySolveModule(el.dataset.yid, el.dataset.mid, el.dataset.target);
        renderYearPane(el.dataset.yid, { keepOpenCardId: `futcard-${el.dataset.yid}-${el.dataset.mid}` });
        break;
      case 'sim-solve-year':
        applySolveYear(el.dataset.yid, el.dataset.target);
        renderYearPane(el.dataset.yid);
        break;
      case 'sim-reset-mod':
        if (await resetSimModule(el.dataset.yid, el.dataset.mid)) {
          renderYearPane(el.dataset.yid, { keepOpenCardId: `futcard-${el.dataset.yid}-${el.dataset.mid}` });
        }
        break;
      case 'sim-reset-all':
        if (await resetSimAll(el.dataset.yid)) {
          renderYearPane(el.dataset.yid);
        }
        break;
      default:
        break;
    }
  });

  // Delegated change handler (marks, selects, checkboxes, simulator batch inputs)
  document.addEventListener('change', (e) => {
    const el = e.target;
    const action = el.dataset?.action;
    if (!action) return;

    if (action === 'comp-mark-input') {
      handleMarkChange(el.dataset.yid, el.dataset.cid, el);
    } else if (action === 'toggle-dashboard-targets') {
      APP.settings.showGradeTargets = !!el.checked;
      persist({ recordEdit: false });
      refreshYearAndOverview(APP.activeYear);
    } else if (action === 'assess-filter-select') {
      setAssessmentFilter(el.dataset.yid, el.dataset.key, el.value);
      renderYearPane(el.dataset.yid);
    } else if (action === 'cl-set-status') {
      clSetStatus(el.dataset.yid, el.dataset.mid, el.dataset.tid, el.dataset.sid || null, el.value);
    } else if (action === 'sim-mod-all') {
      fillModuleSimulation(el.dataset.yid, el.dataset.mid, el.value);
      renderYearPane(el.dataset.yid, { keepOpenCardId: `futcard-${el.dataset.yid}-${el.dataset.mid}` });
    }
  });

  // Delegated live input handler (simulator sliders/inputs, assessment search)
  document.addEventListener('input', (e) => {
    const el = e.target;
    const action = el.dataset?.action;
    if (!action) return;

    if (action === 'sim-comp-slider' || action === 'sim-comp-input') {
      liveUpdateSimComponent(el.dataset.yid, el.dataset.mid, el.dataset.cid, el.value, { sourceEl: el });
    } else if (action === 'assess-search') {
      const yid = el.dataset.yid;
      const selStart = el.selectionStart;
      setAssessmentFilter(yid, 'q', el.value);
      renderYearPane(yid);
      const nextInp = document.querySelector(`#sp-${CSS.escape(yid)}-timetables input[data-action="assess-search"]`);
      if (nextInp) {
        nextInp.focus();
        try { nextInp.setSelectionRange(selStart, selStart); } catch { /* ignore */ }
      }
    }
  });

  // Delegated keydown handler (inline quick-add Enter, block scientific notation on mark inputs)
  document.addEventListener('keydown', (e) => {
    const el = e.target;
    const action = el.dataset?.action;
    if (!action) return;

    if ((action === 'comp-mark-input' || action === 'sim-comp-input' || action === 'sim-mod-all') && ['e', 'E', '+', '-'].includes(e.key)) {
      e.preventDefault();
      return;
    }

    if (e.key === 'Enter' && action === 'cl-quick-topic') {
      e.preventDefault();
      clQuickAddTopic(el.dataset.yid, el.dataset.mid, el.value);
    } else if (e.key === 'Enter' && action === 'cl-quick-sub') {
      e.preventDefault();
      clQuickAddSubtopic(el.dataset.yid, el.dataset.mid, el.dataset.tid, el.value);
    }
  });
}

// ── Boot Sequence ───────────────────────────────────────────────────────────
function boot() {
  initToast();
  setStorageErrorHandler((msg) => showToast(msg));

  loadApp();
  applyAppearanceFromSettings(APP.settings);

  initModalSystem(closeSidebar);
  initSettings({
    onSaved: renderAll,
    onOpenDataPrivacy: openDataPrivacy,
  });
  initDataPrivacy({ onDataChanged: renderAll });
  initSupportAndHelp();
  initOnboarding({
    onComplete: () => {
      applyAppearanceFromSettings(APP.settings);
      renderAll();
    },
  });
  initModulesView({
    onMutate: (yid) => refreshYearAndOverview(yid),
    onOpenDataPrivacy: openDataPrivacy,
  });
  initAssessmentsView({
    onMutate: (yid) => refreshYearAndOverview(yid),
    onOpenCompEdit: (yid, mid, cid) => openCompEdit(yid, mid, cid),
  });
  initTimetableView({
    onMutate: (yid) => {
      renderYearPane(yid);
      refreshBackupBanner();
    },
    onNavigateToModule: (yid, mid, tab) => openModuleInYear(yid, mid, tab),
  });
  initChecklistView({
    onMutate: (yid, opts) => refreshYearAndOverview(yid, opts),
  });

  initCommandPalette({
    switchOverview,
    switchYear,
    switchSubtab,
    openModuleInYear,
    openAddModule: (yid) => openModEdit(yid, null),
    openOnboarding: () => showCourseOnboarding(false),
    toggleDarkMode: () => {
      APP.settings.darkMode = !APP.settings.darkMode;
      persist({ recordEdit: false });
      applyAppearanceFromSettings(APP.settings);
      showToast(APP.settings.darkMode ? 'Dark mode enabled.' : 'Light mode enabled.');
    },
    printTranscript,
    exportBackup: exportDataJSON,
    openSettings: openEditSettings,
    openDataPrivacy,
    openHelp,
  });

  wireGlobalEvents();
  renderAll();

  // First-visit onboarding prompt
  const hasModules = APP.years.some((y) => (y.modules?.length || 0) > 0);
  const hasCustomProfile = !!(APP.settings.name || APP.settings.dept || APP.settings.code);
  if (!hasSeenOnboarding() && !hasModules && !hasCustomProfile) {
    setTimeout(() => showCourseOnboarding(true), 250);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
