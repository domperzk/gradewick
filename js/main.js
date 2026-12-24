import {
  APP,
  CORE_TAB_IDS,
  DEFAULT_SUBTAB,
  DEFAULT_TAB_NAMES,
  TAB_METADATA,
  activeYear,
  dismissBackupBanner,
  getSubtab,
  getYear,
  hasSeenOnboarding,
  isTabVisible,
  loadApp,
  persist,
  setStorageErrorHandler,
  setSubtab,
  setTabVisible,
  shouldShowBackupBanner,
  snoozeBackupBanner,
} from './state.js';
import { currentAcademicStartYear, escapeHTML, formatAcademicYear, makeId, parseMarkInput } from './utils.js';
import { icon } from './icons.js';
import { applyAppearanceFromSettings } from './theme.js';
import { initToast, showToast } from './ui/toast.js';
import { closeOverlay, confirmDialog, initModalSystem, isAnyOverlayOpen, openOverlay } from './ui/modal.js';
import { buildDashboard, buildExamReleaseBanner } from './views/dashboard.js';
import { dismissExamNotice } from './exam-periods.js';
import { loadExamTimetable } from './data.js';
import { applyExamsToYear, getAutoSyncTargetYears } from './exam-parser.js';

let _yeEditId = null;

// ── Lazy Module Loaders (Code-Split Chunks) ─────────────────────────────────
const _mods = {};
const _promises = {};

function lazyLoad(key, importer, initFn) {
  if (_mods[key]) return Promise.resolve(_mods[key]);
  if (!_promises[key]) {
    _promises[key] = importer()
      .then((mod) => {
        _mods[key] = mod;
        if (typeof initFn === 'function') initFn(mod);
        return mod;
      })
      .catch((err) => {
        delete _promises[key];
        throw err;
      });
  }
  return _promises[key];
}

const loadOverview = () => lazyLoad('overview', () => import('./views/overview.js'));

const loadModulesView = () =>
  lazyLoad('modules', () => import('./views/modules.js'), (m) => {
    m.initModulesView({
      onMutate: (yid, opts) => refreshYearAndOverview(yid, opts),
      onOpenDataPrivacy: () => openDataPrivacyModal(),
    });
  });

const loadAssessmentsView = () =>
  lazyLoad('assessments', () => import('./views/assessments.js'), (m) => {
    m.initAssessmentsView({
      onMutate: (yid, opts) => refreshYearAndOverview(yid, opts),
      onOpenCompEdit: async (yid, mid, cid) => {
        const mods = await loadModulesView();
        mods.openCompEdit(yid, mid, cid);
      },
    });
  });

const loadTimetableView = () =>
  lazyLoad('timetables', () => import('./views/timetable.js'), (m) => {
    m.initTimetableView({
      onMutate: (yid) => {
        renderSubpane(yid, 'timetables');
        syncBackupBanner();
      },
      onNavigateToModule: (yid, mid, tab) => openModuleInYear(yid, mid, tab),
    });
  });

const loadChecklistView = () =>
  lazyLoad('checklist', () => import('./views/checklist.js'), (m) => {
    m.initChecklistView({
      onMutate: (yid, opts) => refreshYearAndOverview(yid, opts),
    });
  });

const loadSimulatorView = () => lazyLoad('target', () => import('./views/simulator.js'));

const loadSettings = () =>
  lazyLoad('settings', () => import('./settings.js'), (m) => {
    m.initSettings({
      onSaved: async (opts = {}) => {
        if (opts.headerOnly) {
          renderHeader();
          return;
        }
        if (opts.tabsChanged) {
          const yr = activeYear();
          renderSidebarNav(yr?.id);
          renderHeader();
          if (!APP.activeOverview && yr) {
            const curSt = getSubtab(yr.id);
            document.querySelectorAll(`#pane-${CSS.escape(yr.id)} > .subpane`).forEach((p) => {
              p.classList.toggle('active', p.id === `sp-${yr.id}-${curSt}`);
            });
            markAllPanesDirty();
            await renderSubpane(yr.id, curSt);
          }
          renderExamBanner();
          return;
        }
        await renderAll();
      },
      onOpenDataPrivacy: () => openDataPrivacyModal(),
    });
  });

const loadDataPrivacy = () =>
  lazyLoad('dataPrivacy', () => import('./data-privacy.js'), (m) => {
    m.initDataPrivacy({
      onDataChanged: async () => {
        await renderAll();
        await syncOfficialExams();
      },
    });
  });

const loadSupportHelp = () =>
  lazyLoad('supportHelp', () => import('./support-help.js'), (m) => {
    m.initSupportAndHelp();
  });

const loadOnboarding = () =>
  lazyLoad('onboarding', () => import('./onboarding.js'), (m) => {
    m.initOnboarding({
      onComplete: async () => {
        applyAppearanceFromSettings(APP.settings);
        await renderAll();
        await syncOfficialExams();
      },
    });
  });

const loadCommandPalette = () =>
  lazyLoad('cmdPalette', () => import('./ui/command-palette.js'), (m) => {
    m.initCommandPalette({
      switchOverview,
      switchYear,
      switchSubtab,
      openModuleInYear,
      openAddModule: async (yid) => {
        const mods = await loadModulesView();
        mods.openModEdit(yid, null);
      },
      openOnboarding: async () => {
        const ob = await loadOnboarding();
        ob.showCourseOnboarding(false);
      },
      toggleDarkMode: () => {
        APP.settings.darkMode = !APP.settings.darkMode;
        persist({ recordEdit: false });
        applyAppearanceFromSettings(APP.settings);
        showToast(APP.settings.darkMode ? 'Dark mode enabled.' : 'Light mode enabled.');
      },
      printTranscript: async () => {
        const dp = await loadDataPrivacy();
        dp.printTranscript();
      },
      exportBackup: async () => {
        const dp = await loadDataPrivacy();
        dp.exportDataJSON();
      },
      openSettings: async () => {
        const s = await loadSettings();
        s.openEditSettings();
      },
      openCustomizeTabs: async () => {
        const s = await loadSettings();
        s.openEditSettings({ section: 'tabs' });
      },
      openDataPrivacy: () => openDataPrivacyModal(),
      openHelp: async () => {
        const sh = await loadSupportHelp();
        sh.openHelp();
      },
    });
  });

async function openDataPrivacyModal() {
  const dp = await loadDataPrivacy();
  dp.openDataPrivacy();
}

function syncBackupBanner() {
  const banner = document.getElementById('backupBanner');
  if (!banner) return;
  banner.hidden = !shouldShowBackupBanner();
}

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

function renderExamBanner() {
  const slot = document.getElementById('examBannerSlot');
  if (!slot) return;
  if (APP.activeOverview) {
    slot.innerHTML = '';
    return;
  }
  const yr = activeYear();
  slot.innerHTML = yr ? buildExamReleaseBanner(yr) : '';
}

function renderSidebarNav(yid) {
  const nav = document.getElementById('sidebarNav');
  const yrLabel = document.getElementById('sidebarNavYearLabel');
  if (!nav) return;

  const yr = getYear(yid) || activeYear();
  if (yrLabel) yrLabel.textContent = yr ? yr.label : 'Active year';

  const st = yr ? getSubtab(yr.id) : DEFAULT_SUBTAB;
  const names = APP.settings.tabNames || DEFAULT_TAB_NAMES;

  nav.classList.toggle('is-dimmed', !!APP.activeOverview);

  const visibleTabs = TAB_METADATA.filter((t) => isTabVisible(t.id));

  const rows = visibleTabs.map((t) => {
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
                aria-label="Edit ${escapeHTML(label)}" title="Rename or hide section">
          ${icon('edit', 12)}
        </button>
      </div>`;
  });

  rows.push(`
    <button type="button" class="sidebar-quiet-btn customise-tabs-btn" data-action="open-customize-tabs">
      ${icon('sliders', 12)} Customise tabs
    </button>
  `);

  nav.innerHTML = rows.join('');
}

function captureOpenCards(container) {
  if (!container) return { cardIds: [], subIds: [] };
  const cardIds = [...container.querySelectorAll('.card.open')].map((c) => c.id);
  const subIds = [...container.querySelectorAll('.cl-subtopic-list.open, .comp-subitems-row.open')].map((s) => s.id);
  return { cardIds, subIds };
}

function restoreOpenCards(container, { cardIds = [], subIds = [] }, extra = {}) {
  if (!container) return;
  const allCards = new Set(cardIds);
  if (extra.keepOpenCardId) allCards.add(extra.keepOpenCardId);
  allCards.forEach((id) => {
    const card = document.getElementById(id);
    if (!card) return;
    card.classList.add('open');
    card.querySelector('.mod-hdr-toggle, [data-action="toggle-card"]')?.setAttribute('aria-expanded', 'true');
  });

  const allSubs = new Set(subIds);
  if (extra.keepOpenSubId) allSubs.add(extra.keepOpenSubId);
  allSubs.forEach((id) => {
    const sub = document.getElementById(id);
    if (!sub) return;
    sub.classList.add('open');
    const toggle = container.querySelector(`[data-target="${CSS.escape(id)}"]`);
    if (toggle) toggle.setAttribute('aria-expanded', 'true');
  });
}

function markAllPanesDirty() {
  document.querySelectorAll('#pane-overview, .subpane').forEach((el) => {
    el.dataset.dirty = '1';
  });
}

async function renderOverviewPane() {
  const pane = document.getElementById('pane-overview');
  if (!pane) return;
  const { buildOverview } = await loadOverview();
  pane.innerHTML = buildOverview();
  delete pane.dataset.dirty;
}

const SUBTAB_KEYS = ['dashboard', 'timetables', 'assessments', 'modules', 'target', 'checklist'];

async function renderSubpane(yid, st, opts = {}) {
  const yr = getYear(yid);
  const sp = document.getElementById(`sp-${yid}-${st}`);
  if (!yr || !sp) return;

  const prevOpen = captureOpenCards(sp);
  let html = '';

  if (st === 'dashboard') {
    html = buildDashboard(yr);
  } else if (st === 'modules') {
    const { buildModules } = await loadModulesView();
    html = buildModules(yr);
  } else if (st === 'assessments') {
    const { buildAssessments } = await loadAssessmentsView();
    html = buildAssessments(yr);
  } else if (st === 'timetables') {
    const { buildClassTimetable } = await loadTimetableView();
    html = buildClassTimetable(yr);
  } else if (st === 'target') {
    const { buildSimulator } = await loadSimulatorView();
    html = buildSimulator(yr);
  } else if (st === 'checklist') {
    const { buildChecklist } = await loadChecklistView();
    html = buildChecklist(yr);
  }

  sp.innerHTML = html;
  delete sp.dataset.dirty;
  restoreOpenCards(sp, prevOpen, opts);
}

async function renderActiveView(opts = {}) {
  if (APP.activeOverview) {
    await renderOverviewPane();
    return;
  }
  const yr = activeYear();
  if (!yr) return;
  const st = getSubtab(yr.id);
  await renderSubpane(yr.id, st, opts);
}

function buildYearPaneShells() {
  const cont = document.getElementById('yearPanes');
  if (!cont) return;

  const frag = document.createDocumentFragment();

  const ovPane = document.createElement('div');
  ovPane.className = `year-pane${APP.activeOverview ? ' active' : ''}`;
  ovPane.id = 'pane-overview';
  ovPane.dataset.dirty = '1';
  ovPane.style.display = APP.activeOverview ? 'block' : 'none';
  frag.appendChild(ovPane);

  APP.years.forEach((yr) => {
    const pane = document.createElement('div');
    const visible = !APP.activeOverview && yr.id === APP.activeYear;
    pane.className = `year-pane${visible ? ' active' : ''}`;
    pane.id = `pane-${yr.id}`;
    pane.style.display = visible ? 'block' : 'none';

    const activeSt = getSubtab(yr.id);
    pane.innerHTML = SUBTAB_KEYS.map(
      (k) => `<div class="subpane ${activeSt === k ? 'active' : ''}" id="sp-${escapeHTML(yr.id)}-${k}" data-dirty="1"></div>`
    ).join('');

    frag.appendChild(pane);
  });

  cont.innerHTML = '';
  cont.appendChild(frag);
}

async function renderAll() {
  renderHeader();
  renderYearsNav();
  buildYearPaneShells();
  renderSidebarNav(APP.activeYear);
  renderExamBanner();
  syncBackupBanner();
  await renderActiveView();
}

async function refreshYearAndOverview(yid, opts = {}) {
  markAllPanesDirty();
  renderHeader();
  renderExamBanner();
  syncBackupBanner();
  if (APP.activeOverview) {
    await renderOverviewPane();
  } else if (yid && yid === APP.activeYear) {
    const st = getSubtab(yid);
    await renderSubpane(yid, st, opts);
  }
}

// ── Navigation Actions ──────────────────────────────────────────────────────
async function switchYear(yid) {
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
  renderExamBanner();
  persist({ recordEdit: false });
  closeSidebar();

  const st = getSubtab(yid);
  const sp = document.getElementById(`sp-${yid}-${st}`);
  if (sp && (sp.dataset.dirty === '1' || !sp.innerHTML)) {
    await renderSubpane(yid, st);
  }
}

async function switchOverview() {
  APP.activeOverview = true;
  document.querySelectorAll('.year-pane').forEach((p) => {
    const show = p.id === 'pane-overview';
    p.style.display = show ? 'block' : 'none';
    p.classList.toggle('active', show);
  });
  renderYearsNav();
  renderSidebarNav(APP.activeYear);
  renderHeader();
  renderExamBanner();
  persist({ recordEdit: false });
  closeSidebar();
  await renderOverviewPane();
}

async function switchSubtab(yid, st) {
  if (!getYear(yid)) return;
  const targetSt = isTabVisible(st) ? st : DEFAULT_SUBTAB;
  setSubtab(yid, targetSt);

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
  const sp = document.getElementById(`sp-${yid}-${targetSt}`);
  sp?.classList.add('active');
  renderSidebarNav(yid);
  renderHeader();
  renderExamBanner();
  persist({ recordEdit: false });
  closeSidebar();

  if (sp && (sp.dataset.dirty === '1' || !sp.innerHTML)) {
    await renderSubpane(yid, targetSt);
  }
}

async function openModuleInYear(yid, modId, tab = 'modules') {
  await switchSubtab(yid, tab);
  const cardId = tab === 'checklist' ? `clcard-${yid}-${modId}` : `modcard-${yid}-${modId}`;
  const card = document.getElementById(cardId);
  if (card) {
    card.classList.add('open');
    card.querySelector('.mod-hdr-toggle, [data-action="toggle-card"]')?.setAttribute('aria-expanded', 'true');
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

// ── Year Edit & Tab Rename Modals ───────────────────────────────────────────
function openYearEdit(yid = null) {
  _yeEditId = yid || null;
  const yr = yid ? getYear(yid) : null;
  const curStart = currentAcademicStartYear();
  const curAcyr = formatAcademicYear(curStart);
  const nextStart = curStart + APP.years.length;

  const yearEditEyebrow = document.getElementById('yearEditEyebrow');
  if (yearEditEyebrow) yearEditEyebrow.textContent = yr ? 'Edit Year' : 'Add Year';
  document.getElementById('yearEditTitle').textContent = yr ? `Edit ${yr.label}` : 'New Academic Year';
  document.getElementById('ye-label').value = yr ? yr.label : `Year ${APP.years.length + 1}`;
  document.getElementById('ye-acyr').value = yr ? (yr.acyr || '') : formatAcademicYear(nextStart);
  document.getElementById('ye-weighting').value = yr ? (yr.weighting || 0) : 0;
  document.getElementById('deleteYearBtn').style.display = yr && APP.years.length > 1 ? 'inline-flex' : 'none';

  const curWrap = document.getElementById('yeCurrentYearWrap');
  const curBtn = document.getElementById('yeSetCurrentBtn');
  if (curWrap && curBtn) {
    const showSetCurrent = !!(yr && yr.acyr !== curAcyr);
    curWrap.hidden = !showSetCurrent;
    curBtn.textContent = `Set as my current year (${curAcyr})`;
  }
  openOverlay('yearEditOverlay');
}

async function setEditedYearAsCurrent() {
  if (!_yeEditId) return;
  const idx = APP.years.findIndex((y) => y.id === _yeEditId);
  if (idx === -1) return;

  const curStart = currentAcademicStartYear();
  const year1Start = curStart - idx;

  APP.years.forEach((y, i) => {
    const nextAcyr = formatAcademicYear(year1Start + i);
    y.acyr = nextAcyr;
    // Clear auto-filled official exam dates from years that are no longer the current year
    // (never touches user-edited or manually imported dates)
    if (i !== idx) {
      (y.modules || []).forEach((m) => {
        (m.components || []).forEach((c) => {
          if (c.examSource === 'official') {
            c.date = '';
            c.time = '';
            c.duration = '';
            c.readingTime = '';
            c.location = '';
            delete c.examSource;
            delete c.examPeriodId;
            delete c.examPaperCode;
          }
        });
      });
    }
  });

  const targetYr = APP.years[idx];
  APP.activeYear = targetYr.id;
  APP.activeOverview = false;
  persist();
  closeOverlay('yearEditOverlay');
  await renderAll();
  await syncOfficialExams();
  showToast(`${targetYr.label} set as your current year (${targetYr.acyr}).`);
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
  const defName = DEFAULT_TAB_NAMES[key] || '';
  const curName = APP.settings.tabNames?.[key] || defName;
  document.getElementById('te-key').value = key;
  const inp = document.getElementById('te-name');
  if (inp) {
    inp.value = curName;
    inp.placeholder = defName;
  }
  const resetBtn = document.getElementById('tabResetNameBtn');
  if (resetBtn) resetBtn.hidden = curName === defName;
  const hideBtn = document.getElementById('tabHideBtn');
  if (hideBtn) hideBtn.hidden = CORE_TAB_IDS.includes(key);
  openOverlay('tabEditOverlay', { focusSelector: '#te-name' });
}

function applyTabNameLive() {
  const key = document.getElementById('te-key')?.value;
  if (!key || !(key in DEFAULT_TAB_NAMES)) return;
  const raw = document.getElementById('te-name')?.value.trim() || '';
  const defName = DEFAULT_TAB_NAMES[key];
  const nextName = raw || defName;

  if (!APP.settings.tabNames) APP.settings.tabNames = { ...DEFAULT_TAB_NAMES };
  APP.settings.tabNames[key] = nextName;
  const resetBtn = document.getElementById('tabResetNameBtn');
  if (resetBtn) resetBtn.hidden = nextName === defName;
  persist({ recordEdit: false });
  renderSidebarNav(APP.activeYear);
  renderHeader();
}

function resetTabName() {
  const key = document.getElementById('te-key')?.value;
  if (!key || !(key in DEFAULT_TAB_NAMES)) return;
  const defName = DEFAULT_TAB_NAMES[key];
  const inp = document.getElementById('te-name');
  if (inp) inp.value = defName;
  applyTabNameLive();
}

async function hideEditedTab() {
  const key = document.getElementById('te-key')?.value;
  if (!key || CORE_TAB_IDS.includes(key)) return;
  const label = APP.settings.tabNames?.[key] || DEFAULT_TAB_NAMES[key] || 'Tab';
  setTabVisible(key, false);
  persist({ recordEdit: false });
  closeOverlay('tabEditOverlay');

  const yr = activeYear();
  renderSidebarNav(yr?.id);
  renderHeader();
  if (!APP.activeOverview && yr) {
    const nextSt = getSubtab(yr.id);
    document.querySelectorAll(`#pane-${CSS.escape(yr.id)} > .subpane`).forEach((p) => {
      p.classList.toggle('active', p.id === `sp-${yr.id}-${nextSt}`);
    });
    markAllPanesDirty();
    await renderSubpane(yr.id, nextSt);
  }
  renderExamBanner();

  showToast(`Hid ${label}. Bring it back in Customise tabs.`, {
    undoFn: async () => {
      setTabVisible(key, true);
      persist({ recordEdit: false });
      renderSidebarNav(APP.activeYear);
      markAllPanesDirty();
      await renderActiveView();
      showToast(`Restored ${label}.`);
    },
  });
}

// ── Inline Overview Weighting Editor ────────────────────────────────────────
function startOverviewWeightEdit(yid) {
  const slot = document.getElementById(`ov-wt-slot-${yid}`);
  const yr = getYear(yid);
  if (!slot || !yr) return;

  slot.innerHTML = `
    <span style="display:inline-flex;align-items:center;gap:4px">
      <input type="number" inputmode="decimal" class="form-inp form-inp-mono form-inp-xs" id="ov-wt-inp-${escapeHTML(yid)}"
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

// ── Mark Entry Handlers (Modules & Assessments) ─────────────────────────────
async function handleMarkChange(yid, compId, el) {
  const yr = getYear(yid);
  if (!yr) return;
  const raw = el.value.trim();
  if (raw === '') {
    delete yr.marks[compId];
  } else {
    const parsed = parseMarkInput(raw);
    if (parsed === null) {
      el.value = yr.marks?.[compId] !== undefined ? String(yr.marks[compId]) : '';
      showToast('Enter a percentage or fraction like 6/7.');
      return;
    }
    yr.marks[compId] = parsed;
    el.value = String(parsed);
  }
  persist();

  const focusedId = document.activeElement?.id || null;
  await refreshYearAndOverview(yid);
  if (focusedId) {
    document.getElementById(focusedId)?.focus();
  }
}

async function handleSubItemMarkChange(yid, mid, cid, siid, el) {
  const yr = getYear(yid);
  const mod = yr?.modules.find((m) => m.id === mid);
  const comp = mod?.components.find((c) => c.id === cid);
  const si = comp?.subItems?.find((s) => s.id === siid);
  if (!yr || !si) return;

  const raw = el.value.trim();
  if (raw === '') {
    si.mark = '';
  } else {
    const parsed = parseMarkInput(raw);
    if (parsed === null) {
      el.value = si.mark !== '' && si.mark !== undefined ? String(si.mark) : '';
      showToast('Enter a percentage or fraction like 6/7.');
      return;
    }
    si.mark = parsed;
    el.value = String(parsed);
  }
  persist();

  const focusedId = document.activeElement?.id || null;
  await refreshYearAndOverview(yid, {
    keepOpenCardId: `modcard-${yid}-${mid}`,
    keepOpenSubId: `subtray-${yid}-${mid}-${cid}`,
  });
  if (focusedId) {
    document.getElementById(focusedId)?.focus();
  }
}

// ── Delegated Global Event Handlers ─────────────────────────────────────────
function wireGlobalEvents() {
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
  const hint = document.getElementById('cmdKbdHint');
  if (hint) hint.textContent = isMac ? '⌘K' : 'Ctrl K';

  const openCmdPalette = async () => {
    closeSidebar();
    const cp = await loadCommandPalette();
    cp.openCommandPalette();
  };

  document.getElementById('cmdTriggerBtn')?.addEventListener('click', openCmdPalette);
  document.getElementById('mobileCmdTriggerBtn')?.addEventListener('click', openCmdPalette);

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const overlay = document.getElementById('cmdPaletteOverlay');
      if (overlay?.classList.contains('open')) {
        closeOverlay('cmdPaletteOverlay');
      } else if (!isAnyOverlayOpen()) {
        openCmdPalette();
      }
    }
  });

  document.getElementById('hamburgerBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = document.getElementById('sidebar')?.classList.contains('open');
    setSidebarOpen(!isOpen);
  });
  document.getElementById('sidebarOverlay')?.addEventListener('click', closeSidebar);

  document.getElementById('yearSaveBtn')?.addEventListener('click', saveYearEdit);
  document.getElementById('deleteYearBtn')?.addEventListener('click', deleteCurrentYear);
  document.getElementById('yeSetCurrentBtn')?.addEventListener('click', setEditedYearAsCurrent);
  ['ye-label', 'ye-acyr', 'ye-weighting'].forEach((id) => {
    document.getElementById(id)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveYearEdit();
      }
    });
  });

  const teNameEl = document.getElementById('te-name');
  teNameEl?.addEventListener('input', applyTabNameLive);
  teNameEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyTabNameLive();
      closeOverlay('tabEditOverlay');
    }
  });
  document.getElementById('tabResetNameBtn')?.addEventListener('click', resetTabName);
  document.getElementById('tabHideBtn')?.addEventListener('click', hideEditedTab);

  // Backup reminder banner controls (lazy-loads data-privacy only on Download)
  document.getElementById('backupBannerDownloadBtn')?.addEventListener('click', async () => {
    const dp = await loadDataPrivacy();
    dp.exportDataJSON();
  });
  document.getElementById('backupBannerLaterBtn')?.addEventListener('click', () => {
    snoozeBackupBanner(7);
    syncBackupBanner();
  });
  document.getElementById('backupBannerDismissBtn')?.addEventListener('click', () => {
    dismissBackupBanner();
    syncBackupBanner();
  });

  // Global delegated click handler
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;

    switch (action) {
      case 'open-onboarding':
        closeSidebar();
        (await loadOnboarding()).showCourseOnboarding(false);
        break;
      case 'open-data-privacy':
        closeSidebar();
        await openDataPrivacyModal();
        break;
      case 'open-support':
        closeSidebar();
        (await loadSupportHelp()).openSupport();
        break;
      case 'open-help':
        closeSidebar();
        (await loadSupportHelp()).openHelp();
        break;
      case 'open-settings':
        closeSidebar();
        (await loadSettings()).openEditSettings();
        break;
      case 'open-customize-tabs':
        closeSidebar();
        (await loadSettings()).openEditSettings({ section: 'tabs' });
        break;
      case 'print-transcript':
        (await loadDataPrivacy()).printTranscript();
        break;
      case 'switch-overview':
        await switchOverview();
        break;
      case 'switch-year':
        await switchYear(el.dataset.yid);
        break;
      case 'switch-subtab':
        await switchSubtab(el.dataset.yid, el.dataset.subtab);
        break;
      case 'goto-assessments':
        await switchSubtab(el.dataset.yid, 'assessments');
        break;
      case 'open-year-edit':
        openYearEdit(el.dataset.yid || null);
        break;
      case 'open-tab-edit':
        openTabEdit(el.dataset.key);
        break;
      case 'toggle-card': {
        const interactive = e.target.closest('a, input, select, textarea, label, button');
        if (interactive && interactive !== el && !interactive.classList.contains('mod-hdr-toggle')) {
          break;
        }
        const card = document.getElementById(el.dataset.cardId);
        if (!card) break;
        const willOpen = !card.classList.contains('open');
        card.classList.toggle('open', willOpen);
        const toggleBtn = el.matches('button') ? el : card.querySelector('.mod-hdr-toggle, [data-action="toggle-card"]');
        toggleBtn?.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        break;
      }
      case 'open-add-module':
        (await loadModulesView()).openModEdit(el.dataset.yid, null);
        break;
      case 'open-mod-edit':
        (await loadModulesView()).openModEdit(el.dataset.yid, el.dataset.mid);
        break;
      case 'open-comp-edit':
        (await loadModulesView()).openCompEdit(el.dataset.yid, el.dataset.mid, el.dataset.cid || null);
        break;
      case 'toggle-subitems': {
        const tray = document.getElementById(el.dataset.target);
        if (!tray) break;
        const willOpen = !tray.classList.contains('open');
        tray.classList.toggle('open', willOpen);
        el.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        break;
      }
      case 'normalise-weights':
        (await loadModulesView()).normaliseModuleWeights(el.dataset.yid, el.dataset.mid);
        break;
      case 'clear-year-scores':
        await (await loadModulesView()).clearYearScores(el.dataset.yid);
        break;
      case 'clear-year-modules':
        await (await loadModulesView()).clearYearModules(el.dataset.yid);
        break;

      // Dashboard & Overview actions
      case 'set-dashboard-target':
        APP.settings.dashboardTargetGrade = Number(el.dataset.min);
        persist({ recordEdit: false });
        await refreshYearAndOverview(APP.activeYear);
        break;
      case 'set-overview-target':
        APP.overviewTargetGrade = Number(el.dataset.min);
        persist({ recordEdit: false });
        await renderOverviewPane();
        break;
      case 'ov-edit-weight':
        startOverviewWeightEdit(el.dataset.yid);
        break;
      case 'ov-save-weight':
        saveOverviewWeightEdit(el.dataset.yid);
        break;
      case 'ov-cancel-weight':
        await renderOverviewPane();
        break;

      // Assessments actions
      case 'assess-filter-btn': {
        const av = await loadAssessmentsView();
        av.setAssessmentFilter(el.dataset.yid, el.dataset.key, el.dataset.val);
        await renderSubpane(el.dataset.yid, 'assessments');
        break;
      }
      case 'open-exam-view':
        (await loadAssessmentsView()).openExamView(el.dataset.yid, el.dataset.cid);
        break;
      case 'export-assessments-ics':
        (await loadAssessmentsView()).exportAssessmentsIcs(el.dataset.yid);
        break;
      case 'open-exam-import':
        (await loadAssessmentsView()).openExamImport(el.dataset.yid);
        break;
      case 'open-exam-import-from-banner': {
        const yid = el.dataset.yid || APP.activeYear;
        (await loadAssessmentsView()).openExamImport(yid);
        break;
      }
      case 'autofill-official-exams': {
        const yid = el.dataset.yid || APP.activeYear;
        await (await loadAssessmentsView()).autoFillOfficialExamsForYear(yid, { fromModal: false });
        break;
      }
      case 'open-exam-schedule':
        (await loadAssessmentsView()).openExamSchedule(el.dataset.yid || APP.activeYear);
        break;
      case 'dismiss-exam-notice':
        dismissExamNotice(el.dataset.periodId);
        await refreshYearAndOverview(APP.activeYear);
        break;

      // Class Timetable actions
      case 'tt-open-import':
        (await loadTimetableView()).ttOpenImport(el.dataset.yid);
        break;
      case 'tt-clear':
        await (await loadTimetableView()).ttClear(el.dataset.yid);
        break;
      case 'tt-set-view':
        (await loadTimetableView()).ttSetView(el.dataset.yid, el.dataset.view);
        break;
      case 'tt-set-period':
        (await loadTimetableView()).ttSetListPeriod(el.dataset.yid, el.dataset.period);
        break;
      case 'tt-toggle-weekends':
        (await loadTimetableView()).ttToggleWeekends(el.dataset.yid);
        break;
      case 'tt-nav':
        (await loadTimetableView()).ttNavigate(el.dataset.yid, Number(el.dataset.delta));
        break;
      case 'tt-today':
        (await loadTimetableView()).ttGoToday(el.dataset.yid);
        break;
      case 'tt-goto-day':
        if (e.target.closest('[data-action="tt-open-event"]')) break;
        (await loadTimetableView()).ttGoToDay(el.dataset.yid, el.dataset.iso);
        break;
      case 'tt-open-event':
        e.stopPropagation();
        (await loadTimetableView()).ttOpenEvent(el.dataset.yid, el.dataset.evKey);
        break;

      // Checklist actions
      case 'cl-expand-all':
        document.querySelectorAll(`#sp-${CSS.escape(el.dataset.yid)}-checklist .card`).forEach((c) => {
          c.classList.add('open');
          c.querySelector('.mod-hdr-toggle, [data-action="toggle-card"]')?.setAttribute('aria-expanded', 'true');
        });
        break;
      case 'cl-collapse-all':
        document.querySelectorAll(`#sp-${CSS.escape(el.dataset.yid)}-checklist .card`).forEach((c) => {
          c.classList.remove('open');
          c.querySelector('.mod-hdr-toggle, [data-action="toggle-card"]')?.setAttribute('aria-expanded', 'false');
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
        if (inp) (await loadChecklistView()).clQuickAddTopic(el.dataset.yid, el.dataset.mid, inp.value);
        break;
      }
      case 'cl-move-topic':
        (await loadChecklistView()).clMoveTopic(el.dataset.yid, el.dataset.mid, el.dataset.tid, Number(el.dataset.dir));
        break;
      case 'cl-delete-topic':
        (await loadChecklistView()).clDeleteTopic(el.dataset.yid, el.dataset.mid, el.dataset.tid);
        break;
      case 'cl-delete-subtopic':
        (await loadChecklistView()).clDeleteSubtopic(el.dataset.yid, el.dataset.mid, el.dataset.tid, el.dataset.sid);
        break;
      case 'open-topic-edit':
        (await loadChecklistView()).openTopicEdit(el.dataset.yid, el.dataset.mid);
        break;
      case 'cl-reset-mod':
        await (await loadChecklistView()).clResetMod(el.dataset.yid, el.dataset.mid);
        break;
      case 'cl-reset-all':
        await (await loadChecklistView()).clResetAll(el.dataset.yid);
        break;

      // Simulator actions
      case 'sim-set-target':
        APP.overviewTargetGrade = Number(el.dataset.min);
        persist({ recordEdit: false });
        markAllPanesDirty();
        await renderSubpane(el.dataset.yid, 'target');
        break;
      case 'sim-fill-mod': {
        const sim = await loadSimulatorView();
        sim.fillModuleSimulation(el.dataset.yid, el.dataset.mid, el.dataset.val);
        await renderSubpane(el.dataset.yid, 'target', { keepOpenCardId: `futcard-${el.dataset.yid}-${el.dataset.mid}` });
        break;
      }
      case 'sim-solve-mod': {
        const sim = await loadSimulatorView();
        sim.applySolveModule(el.dataset.yid, el.dataset.mid, el.dataset.target);
        await renderSubpane(el.dataset.yid, 'target', { keepOpenCardId: `futcard-${el.dataset.yid}-${el.dataset.mid}` });
        break;
      }
      case 'sim-solve-year': {
        const sim = await loadSimulatorView();
        sim.applySolveYear(el.dataset.yid, el.dataset.target);
        await renderSubpane(el.dataset.yid, 'target');
        break;
      }
      case 'sim-reset-mod': {
        const sim = await loadSimulatorView();
        if (await sim.resetSimModule(el.dataset.yid, el.dataset.mid)) {
          await renderSubpane(el.dataset.yid, 'target', { keepOpenCardId: `futcard-${el.dataset.yid}-${el.dataset.mid}` });
        }
        break;
      }
      case 'sim-reset-all': {
        const sim = await loadSimulatorView();
        if (await sim.resetSimAll(el.dataset.yid)) {
          await renderSubpane(el.dataset.yid, 'target');
        }
        break;
      }
      default:
        break;
    }
  });

  // Delegated change handler (marks, selects, checkboxes, simulator batch inputs)
  document.addEventListener('change', async (e) => {
    const el = e.target;
    const action = el.dataset?.action;
    if (!action) return;

    if (action === 'comp-mark-input') {
      await handleMarkChange(el.dataset.yid, el.dataset.cid, el);
    } else if (action === 'comp-subitem-mark') {
      await handleSubItemMarkChange(el.dataset.yid, el.dataset.mid, el.dataset.cid, el.dataset.siid, el);
    } else if (action === 'toggle-dashboard-targets') {
      APP.settings.showGradeTargets = !!el.checked;
      persist({ recordEdit: false });
      await refreshYearAndOverview(APP.activeYear);
    } else if (action === 'assess-filter-select') {
      const av = await loadAssessmentsView();
      av.setAssessmentFilter(el.dataset.yid, el.dataset.key, el.value);
      await renderSubpane(el.dataset.yid, 'assessments');
    } else if (action === 'cl-set-status') {
      (await loadChecklistView()).clSetStatus(el.dataset.yid, el.dataset.mid, el.dataset.tid, el.dataset.sid || null, el.value);
    } else if (action === 'sim-mod-all') {
      const sim = await loadSimulatorView();
      sim.fillModuleSimulation(el.dataset.yid, el.dataset.mid, el.value);
      await renderSubpane(el.dataset.yid, 'target', { keepOpenCardId: `futcard-${el.dataset.yid}-${el.dataset.mid}` });
    }
  });

  // Delegated live input handler (simulator sliders/inputs, assessment search)
  document.addEventListener('input', async (e) => {
    const el = e.target;
    const action = el.dataset?.action;
    if (!action) return;

    if (action === 'sim-comp-slider' || action === 'sim-comp-input') {
      const sim = _mods.target || (await loadSimulatorView());
      sim.liveUpdateSimComponent(el.dataset.yid, el.dataset.mid, el.dataset.cid, el.value, { sourceEl: el });
    } else if (action === 'assess-search') {
      const yid = el.dataset.yid;
      const selStart = el.selectionStart;
      const av = _mods.assessments || (await loadAssessmentsView());
      av.setAssessmentFilter(yid, 'q', el.value);
      await renderSubpane(yid, 'assessments');
      const nextInp = document.querySelector(`#sp-${CSS.escape(yid)}-assessments input[data-action="assess-search"]`);
      if (nextInp) {
        nextInp.focus();
        try { nextInp.setSelectionRange(selStart, selStart); } catch { /* ignore */ }
      }
    }
  });

  // Delegated keydown handler (inline quick-add Enter, block scientific notation on mark inputs)
  document.addEventListener('keydown', async (e) => {
    const el = e.target;
    const action = el.dataset?.action;
    if (!action) return;

    if ((action === 'sim-comp-input' || action === 'sim-mod-all') && ['e', 'E', '+', '-'].includes(e.key)) {
      e.preventDefault();
      return;
    }

    if (e.key === 'Enter' && (action === 'comp-mark-input' || action === 'comp-subitem-mark')) {
      e.preventDefault();
      el.blur();
      return;
    }

    if (e.key === 'Enter' && action === 'cl-quick-topic') {
      e.preventDefault();
      (await loadChecklistView()).clQuickAddTopic(el.dataset.yid, el.dataset.mid, el.value);
    } else if (e.key === 'Enter' && action === 'cl-quick-sub') {
      e.preventDefault();
      (await loadChecklistView()).clQuickAddSubtopic(el.dataset.yid, el.dataset.mid, el.dataset.tid, el.value);
    }
  });
}

// ── Automatic Official Exam Timetable Sync ──────────────────────────────────
async function syncOfficialExams({ targetYears = null } = {}) {
  try {
    const data = await loadExamTimetable();
    if (!data?.exams || !Object.keys(data.exams).length) return;

    const yearsToSync = Array.isArray(targetYears)
      ? targetYears
      : getAutoSyncTargetYears(APP.years, APP.activeYear, data);

    let totalChanged = 0;
    const matchedCodes = [];

    for (const yr of yearsToSync) {
      const res = applyExamsToYear(yr, data.exams, {
        mode: 'auto',
        source: 'official',
        period: data.period || '',
        periodId: data.periodId || '',
      });
      if (res.changedComponents > 0) {
        totalChanged += res.changedComponents;
        for (const d of res.details) {
          if (d.changed && d.moduleCode && !matchedCodes.includes(d.moduleCode)) {
            matchedCodes.push(d.moduleCode);
          }
        }
      }
    }

    if (totalChanged > 0) {
      persist({ recordEdit: false });
      await refreshYearAndOverview(APP.activeYear);
      const periodLabel = data.period || 'Warwick';
      const codePreview = matchedCodes.length && matchedCodes.length <= 3 ? ` (${matchedCodes.join(', ')})` : '';
      showToast(
        `Filled in ${totalChanged} ${periodLabel} exam${totalChanged === 1 ? '' : 's'}${codePreview}.`,
        { duration: 4500 }
      );
    } else {
      renderExamBanner();
    }
  } catch {
    // Offline or exams.json unavailable — fail silently
  }
}

// ── Boot Sequence ───────────────────────────────────────────────────────────
function boot() {
  initToast();
  setStorageErrorHandler((msg) => showToast(msg));

  loadApp();
  applyAppearanceFromSettings(APP.settings);

  initModalSystem(closeSidebar);
  wireGlobalEvents();
  renderAll().then(() => syncOfficialExams());

  // First-visit onboarding prompt (lazy-loaded only for brand-new users)
  const hasModules = APP.years.some((y) => (y.modules?.length || 0) > 0);
  const hasCustomProfile = !!(APP.settings.name || APP.settings.dept || APP.settings.code);
  if (!hasSeenOnboarding() && !hasModules && !hasCustomProfile) {
    setTimeout(async () => {
      const ob = await loadOnboarding();
      ob.showCourseOnboarding(true);
    }, 250);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
