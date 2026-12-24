import { currentAcademicStartYear, formatAcademicYear, makeId } from './utils.js';

export const STORAGE_KEY = 'gradewick_state_v1';
export const ONBOARDING_KEY = 'gradewick_onboarding_seen_v1';
export const BACKUP_META_KEY = 'gradewick_backup_meta_v1';

// Legacy keys migrated once on boot
const LEGACY_APP_KEY = 'gradetracker_v7';
const LEGACY_ONBOARDING_KEY = 'gradetracker_course_onboarding_seen_v1';
const LEGACY_TT_STORAGE_KEY = 'gradewick_timetable_v1';
const LEGACY_TT_VIEW_KEY = 'gradewick_timetable_view';
const LEGACY_TT_LIST_PER_KEY = 'gradewick_timetable_list_period';
const LEGACY_TT_ANCHOR_KEY = 'gradewick_timetable_anchor';
const LEGACY_TT_WEEK_KEY = 'gradewick_timetable_week';
const LEGACY_TT_URL_KEY = 'gradewick_timetable_ical_url';

export const DEFAULT_SUBTAB = 'dashboard';

export const TAB_METADATA = [
  { id: 'dashboard',   defaultName: 'Dashboard',          iconName: 'dashboard',    core: true,  optional: false, desc: 'Overview, degree projection & upcoming deadlines' },
  { id: 'timetables',  defaultName: 'Timetable',          iconName: 'calendarDays', core: false, optional: false, desc: 'Weekly & monthly Warwick Tabula class schedule' },
  { id: 'assessments', defaultName: 'Assessments',        iconName: 'clipboard',    core: false, optional: false, desc: 'Exams, coursework deadlines & .ics calendar export' },
  { id: 'modules',     defaultName: 'Modules',            iconName: 'modules',      core: true,  optional: false, desc: 'Enter marks, Best N of M splits & module weightings' },
  { id: 'target',      defaultName: 'Grade Simulator',    iconName: 'target',       core: false, optional: false, desc: 'What-if grade sliders & target mark solver' },
  { id: 'checklist',   defaultName: 'Revision Checklist', iconName: 'checklist',    core: false, optional: true,  desc: 'Topic-by-topic revision progress tracker' },
];

export const CORE_TAB_IDS = ['dashboard', 'modules'];
export const DEFAULT_VISIBLE_TABS = ['dashboard', 'timetables', 'assessments', 'modules', 'target'];

export const DEFAULT_TAB_NAMES = {
  dashboard: 'Dashboard',
  timetables: 'Timetable',
  assessments: 'Assessments',
  modules: 'Modules',
  target: 'Grade Simulator',
  checklist: 'Revision Checklist',
};

export const COLOUR_PRESETS = [
  { name: 'Warwick Plum', light: '#4C1D6E', dark: '#7C3AED' },
  { name: 'Oxford Navy',  light: '#1E3A8A', dark: '#3B82F6' },
  { name: 'Teal',         light: '#0F766E', dark: '#14B8A6' },
  { name: 'Crimson',      light: '#9F1239', dark: '#E11D48' },
  { name: 'Forest',       light: '#166534', dark: '#16A34A' },
  { name: 'Amber',        light: '#92400E', dark: '#D97706' },
  { name: 'Slate',        light: '#334155', dark: '#64748B' },
  { name: 'Indigo',       light: '#3730A3', dark: '#6366F1' },
];

export const GRADE_SCALE_PRESETS = {
  'uk-honours': [
    { label: 'First', min: 70, color: '#047857' },
    { label: '2:1',   min: 60, color: '#1D4ED8' },
    { label: '2:2',   min: 50, color: '#B45309' },
    { label: 'Third', min: 40, color: '#C2410C' },
    { label: 'Fail',  min: 0,  color: '#C81E1E' },
  ],
  'uk-postgrad': [
    { label: 'Distinction', min: 70, color: '#047857' },
    { label: 'Merit',       min: 60, color: '#1D4ED8' },
    { label: 'Pass',        min: 50, color: '#B45309' },
    { label: 'Fail',        min: 0,  color: '#C81E1E' },
  ],
  'percentage-only': [],
};

export const DEFAULT_GRADE_SCALE = 'uk-honours';

export function cloneGradeThresholds(scale) {
  return JSON.parse(JSON.stringify(GRADE_SCALE_PRESETS[scale] || GRADE_SCALE_PRESETS[DEFAULT_GRADE_SCALE]));
}

export function createDefaultState() {
  const startYr = currentAcademicStartYear();
  return {
    version: 2,
    settings: {
      name: '',
      uni: 'University of Warwick',
      dept: '',
      code: '',
      courseTitle: '',
      darkMode: false,
      compact: false,
      accentPreset: 0,
      accentCustom: '',
      gradeScale: DEFAULT_GRADE_SCALE,
      gradeThresholds: cloneGradeThresholds(DEFAULT_GRADE_SCALE),
      dashboardTargetGrade: 70,
      showGradeTargets: true,
      tabNames: { ...DEFAULT_TAB_NAMES },
      visibleTabs: [...DEFAULT_VISIBLE_TABS],
    },
    years: [
      {
        id: 'y1',
        label: 'Year 1',
        acyr: formatAcademicYear(startYr),
        modules: [],
        marks: {},
        checklist: {},
        futureModuleGrades: {},
        futureComponentGrades: {},
        weighting: 0,
      },
    ],
    timetables: {},
    timetablePrefs: {
      view: 'week',
      listPeriod: 'week',
      anchor: null,
      showWeekends: false,
      lastIcalUrl: '',
    },
    activeYear: 'y1',
    activeOverview: false,
    lastTab: {},
    overviewTargetGrade: 70,
  };
}

export let APP = createDefaultState();

// Transient UI state (not persisted directly)
export const UI_STATE = {
  yearSubtabs: {},
  assessmentsFilter: {}, // { [yid]: { cat, status, mod, q, sort } }
};

export function setAppState(next) {
  APP = next;
  migrateData(APP);
}

let _saveTimer = null;
let _onStorageError = null;

export function setStorageErrorHandler(fn) {
  _onStorageError = fn;
}

export function migrateData(data = APP) {
  if (!data.settings) data.settings = {};
  const defaults = createDefaultState().settings;
  data.settings.name = data.settings.name ?? '';
  data.settings.uni = data.settings.uni ?? '';
  data.settings.dept = data.settings.dept ?? '';
  data.settings.code = data.settings.code ?? '';
  data.settings.courseTitle = data.settings.courseTitle ?? '';
  data.settings.darkMode = !!data.settings.darkMode;
  data.settings.compact = !!data.settings.compact;
  data.settings.accentPreset = Number.isInteger(data.settings.accentPreset) ? data.settings.accentPreset : 0;
  data.settings.accentCustom = data.settings.accentCustom || '';
  if (!data.settings.tabNames) data.settings.tabNames = { ...DEFAULT_TAB_NAMES };
  if (data.settings.tabNames.checklist === 'Exam Checklist') data.settings.tabNames.checklist = 'Revision Checklist';
  if (data.settings.tabNames.target === 'Target Grades') data.settings.tabNames.target = 'Grade Simulator';
  if (data.settings.tabNames.timetables === 'Timetables') data.settings.tabNames.timetables = 'Timetable';
  Object.keys(DEFAULT_TAB_NAMES).forEach((k) => {
    if (!data.settings.tabNames[k]) data.settings.tabNames[k] = DEFAULT_TAB_NAMES[k];
  });

  const validTabIds = new Set(Object.keys(DEFAULT_TAB_NAMES));
  if (!Array.isArray(data.settings.visibleTabs)) {
    const hasExistingChecklistTopics = Array.isArray(data.years) && data.years.some((yr) =>
      Object.values(yr?.checklist || {}).some((cl) => Array.isArray(cl?.topics) && cl.topics.length > 0)
    );
    const wasOnChecklist = Object.values(data.lastTab || {}).includes('checklist');
    data.settings.visibleTabs = hasExistingChecklistTopics || wasOnChecklist
      ? [...DEFAULT_VISIBLE_TABS, 'checklist']
      : [...DEFAULT_VISIBLE_TABS];
  } else {
    const seen = new Set();
    const cleaned = [];
    for (const id of data.settings.visibleTabs) {
      if (validTabIds.has(id) && !seen.has(id)) {
        seen.add(id);
        cleaned.push(id);
      }
    }
    for (const coreId of CORE_TAB_IDS) {
      if (!seen.has(coreId)) cleaned.push(coreId);
    }
    data.settings.visibleTabs = cleaned;
  }
  if (!data.settings.gradeScale || !(data.settings.gradeScale in GRADE_SCALE_PRESETS)) {
    data.settings.gradeScale = DEFAULT_GRADE_SCALE;
  }
  if (!Array.isArray(data.settings.gradeThresholds)) {
    data.settings.gradeThresholds = cloneGradeThresholds(data.settings.gradeScale);
  }
  if (data.settings.showGradeTargets === undefined) data.settings.showGradeTargets = true;
  if (data.settings.dashboardTargetGrade === undefined) data.settings.dashboardTargetGrade = defaults.dashboardTargetGrade;

  if (!data.lastTab || typeof data.lastTab !== 'object') data.lastTab = {};
  if (!data.timetables || typeof data.timetables !== 'object') data.timetables = {};
  if (!data.timetablePrefs || typeof data.timetablePrefs !== 'object') {
    data.timetablePrefs = { view: 'week', listPeriod: 'week', anchor: null, showWeekends: false, lastIcalUrl: '' };
  }
  if (!['day', 'week', 'month', 'list'].includes(data.timetablePrefs.view)) data.timetablePrefs.view = 'week';
  if (!['day', 'week', 'month'].includes(data.timetablePrefs.listPeriod)) data.timetablePrefs.listPeriod = 'week';
  if (data.timetablePrefs.showWeekends === undefined) data.timetablePrefs.showWeekends = false;

  if (!Array.isArray(data.years) || data.years.length === 0) {
    data.years = createDefaultState().years;
  }

  data.years.forEach((yr) => {
    if (!yr.id) yr.id = makeId('y');
    if (!yr.label) yr.label = 'Academic Year';
    if (!yr.marks || typeof yr.marks !== 'object') yr.marks = {};
    if (!yr.checklist || typeof yr.checklist !== 'object') yr.checklist = {};
    if (!yr.futureModuleGrades || typeof yr.futureModuleGrades !== 'object') yr.futureModuleGrades = {};
    if (!yr.futureComponentGrades || typeof yr.futureComponentGrades !== 'object') yr.futureComponentGrades = {};
    if (yr.weighting === undefined || !Number.isFinite(Number(yr.weighting))) yr.weighting = 0;

    // Migrate old checklist string arrays
    Object.keys(yr.checklist).forEach((mid) => {
      const cl = yr.checklist[mid];
      if (!cl || !Array.isArray(cl.topics)) return;
      if (cl.topics.some((t) => typeof t === 'string')) {
        const doneMap = cl.done || {};
        yr.checklist[mid] = {
          topics: cl.topics.map((name, i) => ({
            id: makeId('t'),
            name: String(name),
            status: doneMap[i] ? 'mastered' : 'not-started',
            subtopics: [],
          })),
        };
      }
    });

    const oldDates = yr.dates || {};
    if (!Array.isArray(yr.modules)) yr.modules = [];
    yr.modules.forEach((mod) => {
      if (!mod.id) mod.id = makeId('m');
      mod.code = String(mod.code || '').trim().toUpperCase();
      mod.cats = Number.isFinite(Number(mod.cats)) ? Number(mod.cats) : 0;
      if (!Array.isArray(mod.components)) mod.components = [];
      mod.components.forEach((c) => {
        if (!c.id) c.id = makeId('c');
        if (oldDates[c.id] && !c.date) c.date = oldDates[c.id];
        c.weight = Number.isFinite(Number(c.weight)) ? Number(c.weight) : 0;
        c.date = c.date || '';
        c.time = c.time || '';
        c.duration = c.duration || '';
        c.location = c.location || '';
        c.readingTime = c.readingTime ?? '';
        c.seat = c.seat ?? '';
        c.openBook = c.openBook ?? '';
        c.passFail = !!c.passFail;
        c.cappedAt = c.cappedAt !== undefined && c.cappedAt !== null && c.cappedAt !== '' ? Number(c.cappedAt) : null;
        if (!c.category || c.category === 'Coursework & Essays') c.category = 'Coursework';
        c.subItems = Array.isArray(c.subItems)
          ? c.subItems.map((si, idx) => ({
              id: si?.id || makeId('si'),
              name: String(si?.name || '').trim() || `Item ${idx + 1}`,
              mark:
                si?.mark !== '' && si?.mark !== null && si?.mark !== undefined && Number.isFinite(parseFloat(si.mark))
                  ? Math.min(100, Math.max(0, parseFloat(si.mark)))
                  : '',
            }))
          : [];
        c.bestOf =
          c.bestOf !== undefined &&
          c.bestOf !== null &&
          c.bestOf !== '' &&
          Number.isFinite(Number(c.bestOf)) &&
          Number(c.bestOf) >= 1
            ? Math.floor(Number(c.bestOf))
            : null;
      });
    });

    delete yr.dates;
    delete yr.labels;
  });

  // Clean up orphaned timetable keys
  const validYearIds = new Set(data.years.map((y) => y.id));
  Object.keys(data.timetables).forEach((yid) => {
    if (!validYearIds.has(yid)) delete data.timetables[yid];
  });

  if (!validYearIds.has(data.activeYear)) {
    data.activeYear = data.years[0].id;
  }
  if (typeof data.activeOverview !== 'boolean') {
    data.activeOverview = data.years.length > 1;
  }
  data.version = 2;
  return data;
}

export function loadApp() {
  let loaded = null;
  let migratedFromLegacy = false;

  try {
    const modernRaw = localStorage.getItem(STORAGE_KEY);
    if (modernRaw) {
      loaded = JSON.parse(modernRaw);
    } else {
      const legacyRaw = localStorage.getItem(LEGACY_APP_KEY);
      if (legacyRaw) {
        loaded = JSON.parse(legacyRaw);
        migratedFromLegacy = true;
      }
    }
  } catch {
    loaded = null;
  }

  // Migrate legacy onboarding flag
  try {
    if (!localStorage.getItem(ONBOARDING_KEY) && localStorage.getItem(LEGACY_ONBOARDING_KEY) === '1') {
      localStorage.setItem(ONBOARDING_KEY, '1');
    }
  } catch { /* ignore */ }

  const hadModernTtPrefs = !!(loaded && loaded.timetablePrefs);
  APP = loaded ? migrateData(loaded) : createDefaultState();

  // Merge legacy standalone timetable keys into APP.timetables if not already present
  try {
    const legacyTtRaw = localStorage.getItem(LEGACY_TT_STORAGE_KEY);
    if (legacyTtRaw) {
      const legacyTt = JSON.parse(legacyTtRaw);
      const validIds = new Set(APP.years.map((y) => y.id));
      let mergedAny = false;
      Object.entries(legacyTt).forEach(([yid, events]) => {
        if (validIds.has(yid) && Array.isArray(events) && events.length > 0 && !(APP.timetables[yid]?.length)) {
          APP.timetables[yid] = events;
          mergedAny = true;
        }
      });
      if (mergedAny) migratedFromLegacy = true;
    }

    const savedView = localStorage.getItem(LEGACY_TT_VIEW_KEY);
    if (['day', 'week', 'month', 'list'].includes(savedView) && !hadModernTtPrefs) {
      APP.timetablePrefs.view = savedView;
      migratedFromLegacy = true;
    }
    const savedPer = localStorage.getItem(LEGACY_TT_LIST_PER_KEY);
    if (['day', 'week', 'month'].includes(savedPer) && !hadModernTtPrefs) {
      APP.timetablePrefs.listPeriod = savedPer;
      migratedFromLegacy = true;
    }
    const savedAnchor = localStorage.getItem(LEGACY_TT_ANCHOR_KEY) || localStorage.getItem(LEGACY_TT_WEEK_KEY);
    if (savedAnchor && !APP.timetablePrefs.anchor) {
      APP.timetablePrefs.anchor = savedAnchor;
      migratedFromLegacy = true;
    }
    const savedUrl = localStorage.getItem(LEGACY_TT_URL_KEY);
    if (savedUrl && !APP.timetablePrefs.lastIcalUrl) {
      APP.timetablePrefs.lastIcalUrl = savedUrl;
      migratedFromLegacy = true;
    }
  } catch { /* ignore */ }

  if (migratedFromLegacy || !loaded) {
    persist({ recordEdit: false });
  }
}

export function persist({ recordEdit = true } = {}) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(APP));
  } catch {
    if (_onStorageError) _onStorageError('Unable to save changes. Browser storage may be full or blocked.');
    return false;
  }

  if (recordEdit) {
    incrementEditCount();
  }

  const el = document.getElementById('autosaveIndicator');
  if (el) {
    el.classList.add('saving');
    const lbl = el.querySelector('.autosave-lbl');
    if (lbl) lbl.textContent = 'Saving…';
    clearTimeout(_saveTimer);
    _saveTimer = setTimeout(() => {
      el.classList.remove('saving');
      if (lbl) lbl.textContent = 'Saved locally';
    }, 650);
  }
  return true;
}

export function clearAllStorage() {
  const keys = [
    STORAGE_KEY,
    ONBOARDING_KEY,
    BACKUP_META_KEY,
    LEGACY_APP_KEY,
    LEGACY_ONBOARDING_KEY,
    LEGACY_TT_STORAGE_KEY,
    LEGACY_TT_VIEW_KEY,
    LEGACY_TT_LIST_PER_KEY,
    LEGACY_TT_ANCHOR_KEY,
    LEGACY_TT_WEEK_KEY,
    LEGACY_TT_URL_KEY,
  ];
  keys.forEach((k) => {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
  });
}

export function getYear(yid) {
  return APP.years.find((y) => y.id === yid) || null;
}

export function activeYear() {
  return getYear(APP.activeYear) || APP.years[0] || null;
}

export function isTabVisible(tabId) {
  if (CORE_TAB_IDS.includes(tabId)) return true;
  const list = APP.settings?.visibleTabs;
  if (!Array.isArray(list)) return DEFAULT_VISIBLE_TABS.includes(tabId);
  return list.includes(tabId);
}

export function setTabVisible(tabId, visible) {
  if (!(tabId in DEFAULT_TAB_NAMES)) return false;
  if (CORE_TAB_IDS.includes(tabId) && !visible) return false;
  const current = new Set(Array.isArray(APP.settings?.visibleTabs) ? APP.settings.visibleTabs : DEFAULT_VISIBLE_TABS);
  if (visible) current.add(tabId);
  else current.delete(tabId);
  for (const coreId of CORE_TAB_IDS) current.add(coreId);
  APP.settings.visibleTabs = TAB_METADATA.map((t) => t.id).filter((id) => current.has(id));
  return true;
}

export function getSubtab(yid) {
  const st = UI_STATE.yearSubtabs[yid] || APP.lastTab?.[yid] || DEFAULT_SUBTAB;
  return st in DEFAULT_TAB_NAMES && isTabVisible(st) ? st : DEFAULT_SUBTAB;
}

export function setSubtab(yid, st) {
  UI_STATE.yearSubtabs[yid] = st;
  if (!APP.lastTab) APP.lastTab = {};
  APP.lastTab[yid] = st;
}

export function hasSeenOnboarding() {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingSeen() {
  try {
    localStorage.setItem(ONBOARDING_KEY, '1');
  } catch { /* ignore */ }
}

export function getStorageBytes() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || '';
    return new Blob([raw]).size;
  } catch {
    return 0;
  }
}

// ── Backup Reminder Metadata ────────────────────────────────────────────────
function readBackupMeta() {
  try {
    const raw = localStorage.getItem(BACKUP_META_KEY);
    return raw ? JSON.parse(raw) : { lastBackupAt: 0, editsSinceBackup: 0, snoozedUntil: 0, dismissed: false };
  } catch {
    return { lastBackupAt: 0, editsSinceBackup: 0, snoozedUntil: 0, dismissed: false };
  }
}

function writeBackupMeta(meta) {
  try {
    localStorage.setItem(BACKUP_META_KEY, JSON.stringify(meta));
  } catch { /* ignore */ }
}

function incrementEditCount() {
  const meta = readBackupMeta();
  meta.editsSinceBackup = (meta.editsSinceBackup || 0) + 1;
  writeBackupMeta(meta);
}

export function recordBackupExported() {
  const meta = readBackupMeta();
  meta.lastBackupAt = Date.now();
  meta.editsSinceBackup = 0;
  meta.snoozedUntil = 0;
  writeBackupMeta(meta);
}

export function snoozeBackupBanner(days = 7) {
  const meta = readBackupMeta();
  meta.snoozedUntil = Date.now() + days * 86400000;
  writeBackupMeta(meta);
}

export function dismissBackupBanner() {
  const meta = readBackupMeta();
  meta.dismissed = true;
  writeBackupMeta(meta);
}

export function shouldShowBackupBanner() {
  const meta = readBackupMeta();
  if (meta.dismissed) return false;
  const now = Date.now();
  if (meta.snoozedUntil && now < meta.snoozedUntil) return false;

  const hasMeaningfulData = APP.years.some((y) => {
    if (!(y.modules?.length > 0)) return false;
    if (Object.values(y.marks || {}).some((v) => v !== '' && v !== null && v !== undefined)) return true;
    return y.modules.some((m) =>
      (m.components || []).some((c) =>
        (c.subItems || []).some((si) => si.mark !== '' && si.mark !== null && si.mark !== undefined)
      )
    );
  });
  if (!hasMeaningfulData) return false;

  const fourteenDays = 14 * 86400000;
  const overdueByTime = meta.lastBackupAt > 0 && now - meta.lastBackupAt >= fourteenDays;
  const neverBackedUpAfterEdits = meta.lastBackupAt === 0 && (meta.editsSinceBackup || 0) >= 8;
  return overdueByTime || neverBackedUpAfterEdits;
}
