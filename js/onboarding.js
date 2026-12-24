import { APP, markOnboardingSeen, persist } from './state.js';
import { loadCourses } from './data.js';
import {
  catBadgeHtml,
  currentAcademicStartYear,
  escapeHTML,
  formatAcademicYear,
  inferCategory,
  makeId,
  sanitizeUrl,
} from './utils.js';
import { icon } from './icons.js';
import { closeOverlay, confirmDialog, openOverlay } from './ui/modal.js';
import { showToast } from './ui/toast.js';

let _courses = [];
let _selectedDept = null;
let _selectedCourse = null;
let _yearWeightings = [];
let _currentYearIdx = 0;
let _importMode = 'replace';
let _onComplete = null;

const YEAR_ORDER = ['Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Intermediate Year', 'Final Year'];

const WEIGHTING_PRESETS = {
  1: [{ label: 'Master\'s / 1-yr (100%)', weights: [100] }],
  2: [{ label: '2-yr (50 / 50)', weights: [50, 50] }],
  3: [
    { label: '0 / 50 / 50', weights: [0, 50, 50] },
    { label: '0 / 30 / 70', weights: [0, 30, 70] },
    { label: '10 / 30 / 60', weights: [10, 30, 60] },
  ],
  4: [
    { label: '0 / 20 / 30 / 50', weights: [0, 20, 30, 50] },
    { label: '10 / 20 / 30 / 40', weights: [10, 20, 30, 40] },
    { label: '0 / 25 / 37.5 / 37.5', weights: [0, 25, 37.5, 37.5] },
  ],
  5: [{ label: '0 / 20 / 20 / 30 / 30', weights: [0, 20, 20, 30, 30] }],
};

function hasExistingUserData() {
  return APP.years.some(
    (y) => (y.modules?.length || 0) > 0 || Object.keys(y.marks || {}).length > 0
  );
}

function getCourseDurationYears(c) {
  const populatedKeys = Object.keys(c.years || {}).filter((k) => (c.years[k]?.length || 0) > 0);
  let durationYears = 3;
  if (c.duration) {
    const m = c.duration.match(/(\d+)\s*years?/i);
    if (m) {
      durationYears = parseInt(m[1], 10);
    } else {
      const low = c.duration.toLowerCase();
      if (low.includes('five') || low.includes('5')) durationYears = 5;
      else if (low.includes('four') || low.includes('4')) durationYears = 4;
      else if (low.includes('two') || low.includes('2')) durationYears = 2;
      else if (low.includes('one') || low.includes('1')) durationYears = 1;
    }
  }
  return Math.max(durationYears, populatedKeys.length, 1);
}

function getCoreModulesByYear(c) {
  const years = c.years || {};
  const keys = Object.keys(years).filter((k) => Array.isArray(years[k]) && years[k].length > 0);
  keys.sort((a, b) => {
    const ia = YEAR_ORDER.indexOf(a);
    const ib = YEAR_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  return keys.map((k) => ({ yearLabel: k, modules: years[k] }));
}

function getDepts() {
  return [...new Set(_courses.map((c) => c.department))].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

function getCoursesForDept(dept) {
  return _courses
    .filter((c) => c.department === dept)
    .sort((a, b) => a.course.localeCompare(b.course));
}

function goStep(step) {
  [0, 1, 2, 3].forEach((i) => {
    const el = document.getElementById(`cp-step-${i}`);
    if (el) el.hidden = i !== step;
  });
  if (step === 1) renderDepts();
  if (step === 2) renderCourses();
  if (step === 3) renderPreview();
}

async function ensureCoursesLoaded() {
  const grid = document.getElementById('cp-dept-grid');
  if (_courses.length) return true;
  if (grid) {
    grid.innerHTML = '<div class="muted-note" style="grid-column:1/-1;padding:18px;text-align:center">Loading Warwick course catalogue…</div>';
  }
  try {
    _courses = await loadCourses();
    return true;
  } catch {
    if (grid) {
      grid.innerHTML = '<div class="danger-zone" style="grid-column:1/-1"><div class="danger-zone-title">Course list unavailable</div><div class="danger-zone-desc">Could not load the Warwick course list right now. Try refreshing, or add your modules yourself.</div></div>';
    }
    return false;
  }
}

const DEPT_ALIASES = {
  'Mathematics Institute': 'maths math mathematics mmath',
  'Department of Computer Science': 'cs compsci computing software cyber',
  'Department of Statistics': 'stats stat morse data science',
  'Warwick Business School': 'wbs business management finance accounting',
  'Economics': 'econ econs ppe epais',
  'Department of Politics & International Studies': 'pais politics ppe ir international',
  'School of Engineering': 'eng engineering mechanical civil electrical systems',
  'Department of Physics': 'phys physics astrophysics',
  'Department of Chemistry': 'chem chemistry',
  'School of Life Sciences': 'bio biology biomed biochemistry neuroscience',
  'Warwick Medical School': 'wms medicine medical health',
  'Department of Psychology': 'psych psychology',
  'Law School': 'law llb legal',
  'Global Sustainable Development': 'gsd sustainability',
  'School of Modern Languages & Cultures': 'smlc languages french german spanish italian',
  'WMG (Warwick Manufacturing Group)': 'wmg cyber manufacturing',
  'English & Comparative Literary Studies': 'english lit literature',
};

function deptMatchesQuery(dept, q) {
  if (!q) return true;
  const lowDept = dept.toLowerCase();
  if (lowDept.includes(q)) return true;
  const alias = DEPT_ALIASES[dept];
  if (alias && alias.includes(q)) return true;
  return _courses.some(
    (c) =>
      c.department === dept &&
      ((c.course || '').toLowerCase().includes(q) || (c.ucas || '').toLowerCase().includes(q))
  );
}

async function renderDepts(query = '') {
  const ok = await ensureCoursesLoaded();
  if (!ok) return;
  const grid = document.getElementById('cp-dept-grid');
  if (!grid) return;

  const q = query.trim().toLowerCase();
  const depts = getDepts().filter((d) => deptMatchesQuery(d, q));
  if (!depts.length) {
    grid.innerHTML = '<div class="muted-note" style="grid-column:1/-1;padding:12px 0">No departments match your search.</div>';
    return;
  }

  grid.innerHTML = depts.map((d) => {
    const count = getCoursesForDept(d).length;
    return `<button type="button" class="cp-card ${_selectedDept === d ? 'selected' : ''}" data-dept="${escapeHTML(d)}">
      <div class="cp-card-title">${escapeHTML(d)}</div>
      <div class="cp-card-sub">${count} course${count !== 1 ? 's' : ''}</div>
    </button>`;
  }).join('');
}

function renderCourses(query = '') {
  const lbl = document.getElementById('cp-dept-label');
  if (lbl) lbl.textContent = _selectedDept || '';
  const grid = document.getElementById('cp-course-grid');
  if (!grid) return;

  const q = query.trim().toLowerCase();
  const courses = getCoursesForDept(_selectedDept).filter(
    (c) => !q || c.course.toLowerCase().includes(q) || (c.ucas || '').toLowerCase().includes(q)
  );
  if (!courses.length) {
    grid.innerHTML = '<div class="muted-note" style="grid-column:1/-1;padding:12px 0">No courses match your search.</div>';
    return;
  }

  grid.innerHTML = courses.map((c) => {
    const selected = _selectedCourse && _selectedCourse.course === c.course && _selectedCourse.department === c.department;
    return `<button type="button" class="cp-card ${selected ? 'selected' : ''}" data-course="${escapeHTML(c.course)}">
      <div class="cp-card-title">${escapeHTML(c.course)}</div>
      <div class="cp-card-sub">${escapeHTML([c.qualification, c.ucas].filter(Boolean).join(' · '))}</div>
      ${c.duration ? `<div class="cp-card-sub">${escapeHTML(c.duration)}</div>` : ''}
    </button>`;
  }).join('');
}

function renderWeightingControls(numYears) {
  const box = document.getElementById('cp-weighting-box');
  if (!box) return;
  const presets = WEIGHTING_PRESETS[numYears] || WEIGHTING_PRESETS[3];
  const curStart = currentAcademicStartYear();
  const year1Start = curStart - _currentYearIdx;

  const yearPickerHtml = numYears > 1
    ? `<div class="cp-curyear-block">
        <div class="cp-list-label">Which year are you in now?</div>
        <div class="cp-wt-presets">
          ${Array.from({ length: numYears }, (_, idx) => `
            <button type="button" class="btn btn-xs ${idx === _currentYearIdx ? 'btn-primary' : 'btn-ghost'}" data-cur-year="${idx}">
              Year ${idx + 1}
            </button>
          `).join('')}
        </div>
        <div class="form-help">Sets Year ${_currentYearIdx + 1} to ${escapeHTML(formatAcademicYear(curStart))} so only your current year gets exam dates.</div>
      </div>`
    : '';

  const presetBtns = presets.map((p, idx) =>
    `<button type="button" class="btn btn-ghost btn-xs" data-wt-preset="${idx}">${escapeHTML(p.label)}</button>`
  ).join('');

  const inputs = _yearWeightings.map((w, i) => `
    <label class="cp-wt-field">
      <span>Year ${i + 1} · ${escapeHTML(formatAcademicYear(year1Start + i))} (%)</span>
      <input type="number" inputmode="decimal" class="form-inp form-inp-mono form-inp-xs" data-wt-year="${i}" min="0" max="100" step="0.5" value="${w}" />
    </label>
  `).join('');

  box.innerHTML = `
    ${yearPickerHtml}
    <div class="cp-list-label">Degree year weightings</div>
    <div class="cp-wt-presets">${presetBtns}</div>
    <div class="cp-wt-inputs">${inputs}</div>
  `;
}

function renderPreview() {
  if (!_selectedCourse) return;
  const c = _selectedCourse;
  const yearMods = getCoreModulesByYear(c);
  const numYears = getCourseDurationYears(c);
  _currentYearIdx = 0;
  const defaultPresets = WEIGHTING_PRESETS[numYears] || WEIGHTING_PRESETS[3];
  _yearWeightings = [...(defaultPresets[0]?.weights || Array(numYears).fill(0))];
  while (_yearWeightings.length < numYears) _yearWeightings.push(0);
  _yearWeightings = _yearWeightings.slice(0, numYears);

  const totalMods = yearMods.reduce((s, y) => s + y.modules.length, 0);
  const withAssessments = yearMods.reduce(
    (s, y) => s + y.modules.filter((m) => Array.isArray(m.components) && m.components.length > 0).length,
    0
  );

  const hdr = document.getElementById('cp-preview-header');
  if (hdr) {
    hdr.innerHTML = `
      <div class="cp-preview-header-title">${escapeHTML(c.course)}</div>
      <div class="cp-preview-header-meta">${escapeHTML([c.department, c.qualification, c.duration, c.ucas ? `UCAS ${c.ucas}` : ''].filter(Boolean).join(' · '))}</div>
      <div class="cp-preview-header-counts">${totalMods} core module${totalMods !== 1 ? 's' : ''} across ${numYears} year${numYears !== 1 ? 's' : ''} · ${withAssessments} with suggested assessment weightings</div>
      <div class="cp-preview-note">These weightings come from the Warwick catalogue. You can edit any weighting or add Best N of M rules in <strong>Modules</strong> afterwards.</div>
    `;
  }

  renderWeightingControls(numYears);

  // Show replace vs add choice if the user already has modules or marks
  const modeBox = document.getElementById('cp-mode-box');
  if (modeBox) {
    if (hasExistingUserData()) {
      _importMode = 'replace';
      modeBox.hidden = false;
      modeBox.innerHTML = `
        <div class="cp-list-label">You already have data here</div>
        <div class="cp-mode-options">
          <label class="checkbox-inline">
            <input type="radio" name="cpImportMode" value="replace" checked />
            <span>Replace current years &amp; modules</span>
          </label>
          <label class="checkbox-inline">
            <input type="radio" name="cpImportMode" value="add" />
            <span>Add as new years (keep existing)</span>
          </label>
        </div>
      `;
    } else {
      _importMode = 'replace';
      modeBox.hidden = true;
      modeBox.innerHTML = '';
    }
  }

  const listEl = document.getElementById('cp-preview-list');
  if (!listEl) return;
  if (!yearMods.length) {
    listEl.innerHTML = '<div class="muted-note">No core modules listed for this course. Blank year tabs will be created so you can add modules yourself.</div>';
    return;
  }

  let html = '';
  yearMods.forEach((ym) => {
    html += `<div class="cp-preview-yr">${escapeHTML(ym.yearLabel)}</div>`;
    ym.modules.forEach((m) => {
      const safeUrl = sanitizeUrl(m.url);
      const urlLink = safeUrl
        ? `<a href="${escapeHTML(safeUrl)}" target="_blank" rel="noopener noreferrer" class="mod-url-link" title="Open official Warwick module page">${icon('externalLink', 11)}</a>`
        : '';
      html += `<div class="cp-preview-mod">
        <span class="cp-preview-code">${escapeHTML(m.code)}</span>
        <span class="cp-preview-name">${escapeHTML(m.name)} ${urlLink}</span>
        <span class="cp-preview-cats">${m.cats} CATS</span>
      </div>`;
      if (m.components?.length) {
        html += m.components.map((comp) => `
          <div style="display:flex;align-items:center;gap:6px;padding:2px 8px 2px 18px;font-size:11.5px;color:var(--tx3)">
            ${catBadgeHtml(inferCategory(comp.name))}
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHTML(comp.name)}</span>
            <span class="mono" style="color:var(--accent-text);font-weight:600">${comp.weight}%</span>
          </div>
        `).join('');
      }
    });
  });
  listEl.innerHTML = html;
}

async function confirmCourseImport() {
  if (!_selectedCourse) return;
  const c = _selectedCourse;

  // Read live weighting inputs
  document.querySelectorAll('#cp-weighting-box input[data-wt-year]').forEach((inp) => {
    const idx = Number(inp.dataset.wtYear);
    const val = Math.max(0, Math.min(100, parseFloat(inp.value) || 0));
    _yearWeightings[idx] = val;
  });

  const existingData = hasExistingUserData();
  if (existingData && _importMode === 'replace') {
    const ok = await confirmDialog({
      title: 'Replace current course?',
      message: 'This replaces your current years, modules, marks, checklists and timetables with the new course.',
      confirmLabel: 'Replace and load',
      danger: true,
    });
    if (!ok) return;
  }

  APP.settings.uni = 'University of Warwick';
  APP.settings.dept = c.department;
  APP.settings.code = c.ucas || '';
  APP.settings.courseTitle = c.course;

  const numYears = getCourseDurationYears(c);
  const safeCurIdx = Math.max(0, Math.min(numYears - 1, _currentYearIdx));
  const year1Start = currentAcademicStartYear() - safeCurIdx;

  const newYears = [];
  for (let i = 1; i <= numYears; i++) {
    newYears.push({
      id: makeId('y'),
      label: `Year ${i}`,
      acyr: formatAcademicYear(year1Start + (i - 1)),
      modules: [],
      marks: {},
      checklist: {},
      futureModuleGrades: {},
      futureComponentGrades: {},
      weighting: _yearWeightings[i - 1] ?? 0,
    });
  }

  const populatedKeys = Object.keys(c.years || {}).filter((k) => Array.isArray(c.years[k]) && c.years[k].length > 0);
  populatedKeys.sort((a, b) => {
    const ia = YEAR_ORDER.indexOf(a);
    const ib = YEAR_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  populatedKeys.forEach((yrKey) => {
    let targetIdx = 0;
    if (yrKey.startsWith('Year ')) {
      targetIdx = parseInt(yrKey.replace('Year ', ''), 10) - 1;
    } else if (yrKey === 'Intermediate Year') {
      targetIdx = numYears > 3 ? 2 : 1;
    } else if (yrKey === 'Final Year') {
      targetIdx = numYears - 1;
    }
    targetIdx = Math.max(0, Math.min(numYears - 1, targetIdx));

    const targetYear = newYears[targetIdx];
    (c.years[yrKey] || []).forEach((m) => {
      const code = String(m.code || '').trim().toUpperCase();
      if (!code || targetYear.modules.some((existing) => existing.code === code)) return;

      const modId = makeId('m');
      const components = (m.components || []).map((comp) => ({
        id: makeId('c'),
        name: comp.name,
        weight: Number(comp.weight) || 0,
        category: inferCategory(comp.name),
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

      targetYear.modules.push({
        id: modId,
        code,
        name: m.name || code,
        cats: Number.isFinite(Number(m.cats)) ? Number(m.cats) : 15,
        components,
        url: sanitizeUrl(m.url),
        split: m.split || '',
      });
      targetYear.checklist[modId] = { topics: [] };
    });
  });

  if (_importMode === 'add' && existingData) {
    APP.years.push(...newYears);
  } else {
    APP.years = newYears;
    APP.timetables = {};
  }

  APP.activeYear = newYears[safeCurIdx]?.id || newYears[0].id;
  APP.activeOverview = false;
  APP.lastTab = {};

  markOnboardingSeen();
  persist();
  closeOverlay('coursePickerOverlay');
  if (typeof _onComplete === 'function') _onComplete();
  showToast(`${c.course} loaded.`);
}

export function showCourseOnboarding(firstRun = false) {
  _selectedDept = null;
  _selectedCourse = null;

  const titleEl = document.getElementById('cpTitle');
  const subEl = document.getElementById('cpSub');
  if (titleEl) titleEl.textContent = firstRun ? 'Set up your course' : 'Warwick Course Setup';
  if (subEl) subEl.textContent = 'Load your Warwick course automatically, or add modules yourself.';

  goStep(0);
  openOverlay('coursePickerOverlay');
}

function skipOnboarding() {
  markOnboardingSeen();
  persist({ recordEdit: false });
  closeOverlay('coursePickerOverlay');
}

export function initOnboarding({ onComplete }) {
  _onComplete = onComplete;

  document.getElementById('cpStartCourseBtn')?.addEventListener('click', () => goStep(1));
  document.getElementById('cpManualBtn')?.addEventListener('click', skipOnboarding);
  document.getElementById('cpCloseBtn')?.addEventListener('click', skipOnboarding);
  document.getElementById('cpSkipStep3Btn')?.addEventListener('click', skipOnboarding);
  document.getElementById('cpConfirmBtn')?.addEventListener('click', confirmCourseImport);

  document.getElementById('coursePickerOverlay')?.addEventListener('click', (e) => {
    const backBtn = e.target.closest('[data-cp-step]');
    if (backBtn) {
      goStep(Number(backBtn.dataset.cpStep));
      return;
    }

    const deptCard = e.target.closest('[data-dept]');
    if (deptCard) {
      _selectedDept = deptCard.dataset.dept;
      _selectedCourse = null;
      const inp = document.getElementById('cp-dept-search');
      if (inp) inp.value = '';
      goStep(2);
      return;
    }

    const courseCard = e.target.closest('[data-course]');
    if (courseCard) {
      const name = courseCard.dataset.course;
      _selectedCourse = _courses.find(
        (c) => c.department === _selectedDept && c.course === name
      ) || null;
      const inp = document.getElementById('cp-course-search');
      if (inp) inp.value = '';
      goStep(3);
      return;
    }

    const curYearBtn = e.target.closest('[data-cur-year]');
    if (curYearBtn && _selectedCourse) {
      // Preserve any custom weightings the user already typed before re-rendering
      document.querySelectorAll('#cp-weighting-box input[data-wt-year]').forEach((inp) => {
        const idx = Number(inp.dataset.wtYear);
        const val = parseFloat(inp.value);
        if (Number.isFinite(val)) _yearWeightings[idx] = val;
      });
      _currentYearIdx = Number(curYearBtn.dataset.curYear);
      renderWeightingControls(getCourseDurationYears(_selectedCourse));
      return;
    }

    const presetBtn = e.target.closest('[data-wt-preset]');
    if (presetBtn && _selectedCourse) {
      const numYears = getCourseDurationYears(_selectedCourse);
      const presets = WEIGHTING_PRESETS[numYears] || WEIGHTING_PRESETS[3];
      const chosen = presets[Number(presetBtn.dataset.wtPreset)];
      if (chosen) {
        _yearWeightings = [...chosen.weights];
        renderWeightingControls(numYears);
      }
    }
  });

  document.getElementById('cp-mode-box')?.addEventListener('change', (e) => {
    if (e.target.name === 'cpImportMode') {
      _importMode = e.target.value;
    }
  });

  document.getElementById('cp-dept-search')?.addEventListener('input', (e) => renderDepts(e.target.value));
  document.getElementById('cp-course-search')?.addEventListener('input', (e) => renderCourses(e.target.value));
}
