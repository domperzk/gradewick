// Lazy-loaded Warwick module & course catalogue datasets

let _modulesPromise = null;
let _coursesPromise = null;
let _examsPromise = null;
let _modulesList = null;
let _modulesDict = null;
let _coursesList = null;
let _examsData = null;

export function getCachedExamTimetable() {
  return _examsData;
}

export async function loadExamTimetable() {
  if (_examsData) return _examsData;
  if (!_examsPromise) {
    _examsPromise = fetch('data/exams.json', { cache: 'no-cache' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((payload) => {
        _examsData = payload && typeof payload === 'object' ? payload : { period: '', exams: {} };
        return _examsData;
      })
      .catch((err) => {
        _examsPromise = null;
        throw err;
      });
  }
  return _examsPromise;
}

export async function loadModules() {
  if (_modulesList) return _modulesList;
  if (!_modulesPromise) {
    _modulesPromise = fetch('data/modules.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((list) => {
        _modulesList = Array.isArray(list) ? list : [];
        _modulesDict = new Map();
        for (const m of _modulesList) {
          if (!m.code) continue;
          const upper = m.code.toUpperCase();
          _modulesDict.set(upper, m);
          const base = upper.split('-')[0];
          if (!_modulesDict.has(base)) _modulesDict.set(base, m);
        }
        return _modulesList;
      })
      .catch((err) => {
        _modulesPromise = null;
        throw err;
      });
  }
  return _modulesPromise;
}

export async function loadCourses() {
  if (_coursesList) return _coursesList;
  if (!_coursesPromise) {
    _coursesPromise = fetch('data/courses.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((list) => {
        _coursesList = Array.isArray(list) ? list : [];
        return _coursesList;
      })
      .catch((err) => {
        _coursesPromise = null;
        throw err;
      });
  }
  return _coursesPromise;
}

export function isModulesLoaded() {
  return !!_modulesList;
}

export function getCachedModule(code) {
  if (!_modulesDict || !code) return null;
  const upper = String(code).trim().toUpperCase();
  return _modulesDict.get(upper) || _modulesDict.get(upper.split('-')[0]) || null;
}

export async function lookupModule(code) {
  if (!code) return null;
  await loadModules();
  return getCachedModule(code);
}

export async function searchModules(query, limit = 18) {
  const list = await loadModules();
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];

  const exact = [];
  const starts = [];
  const includes = [];

  for (const m of list) {
    const code = (m.code || '').toLowerCase();
    const name = (m.name || '').toLowerCase();
    const dept = (m.dept || '').toLowerCase();

    if (code === q || code.split('-')[0] === q) {
      exact.push(m);
    } else if (code.startsWith(q) || name.startsWith(q)) {
      starts.push(m);
    } else if (code.includes(q) || name.includes(q) || dept.includes(q)) {
      includes.push(m);
    }

    if (exact.length + starts.length >= limit * 2 && includes.length >= limit) break;
  }

  return [...exact, ...starts, ...includes].slice(0, limit);
}
