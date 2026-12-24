// Shared exam timetable normaliser & matcher for Warwick full spreadsheets (.xlsx/.csv),
// personalised student spreadsheets, pasted eVision/Tabula tables, and bundled data/exams.json.

function cleanText(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function dedupeRepeatedTitle(title) {
  const lines = String(title || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) return cleanText(title);
  // Deduplicate Warwick cells like "Motor Vehicle Technology\nMotor Vehicle Technology"
  const unique = [...new Set(lines)];
  return unique.join(' — ');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isDateWithinRange(iso, startIso, endIso) {
  if (!iso || !startIso || !endIso) return true;
  return iso >= startIso && iso <= endIso;
}

/**
 * Normalise dates from ISO (YYYY-MM-DD), UK (DD/MM/YYYY), or Warwick's occasional
 * Excel US-format typo (M/D/YYYY like 6/4/2026 inside a May-June period).
 */
export function normaliseExamDate(raw, { periodStart = '', periodEnd = '' } = {}) {
  const s = cleanText(raw);
  if (!s) return '';

  // Already ISO YYYY-MM-DD
  const isoM = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoM) {
    return `${isoM[1]}-${pad2(isoM[2])}-${pad2(isoM[3])}`;
  }

  // Slash format DD/MM/YYYY (default UK) or occasional M/D/YYYY typo
  const slashM = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slashM) {
    const a = parseInt(slashM[1], 10);
    const b = parseInt(slashM[2], 10);
    const y = slashM[3].length === 2 ? `20${slashM[3]}` : slashM[3];

    let day = a;
    let month = b;

    if (month > 12 && day <= 12) {
      // Unambiguously US M/D/YYYY
      [month, day] = [day, month];
    } else if (periodStart && periodEnd && a <= 12 && b <= 12 && a !== b) {
      const ukIso = `${y}-${pad2(b)}-${pad2(a)}`;
      const usIso = `${y}-${pad2(a)}-${pad2(b)}`;
      if (!isDateWithinRange(ukIso, periodStart, periodEnd) && isDateWithinRange(usIso, periodStart, periodEnd)) {
        day = b;
        month = a;
      }
    }

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${pad2(month)}-${pad2(day)}`;
    }
  }

  // Named month format e.g. "28 May 2026" or "28-May-26" or "Thu 28 May 2026"
  const MONTHS = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  const namedM = s.match(/(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s-]+(\d{2,4})/);
  if (namedM) {
    const d = parseInt(namedM[1], 10);
    const mo = MONTHS[namedM[2].slice(0, 3).toLowerCase()];
    const y = namedM[3].length === 2 ? `20${namedM[3]}` : namedM[3];
    if (mo && d >= 1 && d <= 31) {
      return `${y}-${pad2(mo)}-${pad2(d)}`;
    }
  }

  return '';
}

export function normaliseExamTime(raw) {
  const s = cleanText(raw);
  if (!s) return '';
  const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (m) return `${pad2(m[1])}:${m[2]}`;
  return s;
}

export function normaliseExamDuration(raw) {
  const s = cleanText(raw);
  if (!s) return '';
  const hm = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (hm) {
    const h = parseInt(hm[1], 10);
    const mins = parseInt(hm[2], 10);
    if (h === 0 && mins === 0) return '';
    if (h === 0) return `${mins}m`;
    return `${h}h ${mins}m`;
  }
  return s;
}

export function normaliseReadingTime(raw) {
  const s = cleanText(raw);
  if (!s) return '';
  const low = s.toLowerCase();
  if (low === 'y' || low === 'yes' || low === 'true') return '20 mins';
  if (low === 'n' || low === 'no' || low === 'false') return '';
  return s;
}

export function isResitRow(paperCode, title) {
  const t = String(title || '').toLowerCase();
  if (t.includes('resit') || t.includes('reassessment')) return true;
  // Warwick paper codes ending in '9' (e.g. CS1269, MA1399) are resit papers when title is ambiguous
  const pc = cleanText(paperCode).toUpperCase();
  if (/^[A-Z]{2,4}\d{2,3}9$/.test(pc) && t.includes('resit')) return true;
  return false;
}

function detectHeaderColumns(headerRow) {
  const norm = headerRow.map((h) => cleanText(h).toLowerCase());
  const findCol = (preds) => norm.findIndex((h) => preds.some((p) => (typeof p === 'string' ? h === p : p.test(h))));

  const code = findCol(['module code', 'module', /module\s*code/, /^code$/]);
  if (code === -1) return null;

  return {
    code,
    paperCode: findCol(['paper code', /paper\s*code/]),
    title: findCol(['paper title', 'exam title', 'title', /paper\s*name/, /module\s*name/]),
    slot: findCol(['slot']),
    date: findCol(['date', /exam\s*date/]),
    time: findCol(['time', 'start time', 'st time', /^st\.?\s*time$/, /^start(?:\s+time)?$/, /^(?!.*reading).*time$/]),
    duration: findCol(['duration', 'length', /dur/]),
    readingTime: findCol(['reading time', /reading/]),
    location: findCol(['room/platform', 'room', 'venue', 'location', 'platform', /room|venue|location/]),
    seat: findCol(['seat', 'seat number', 'seat no', /seat/]),
  };
}

function inferPeriodWindowFromTitleRows(rows) {
  const MONTH_WINDOWS = {
    december: ['12-01', '12-31'],
    january: ['01-01', '01-31'],
    march: ['03-01', '03-31'],
    april: ['04-15', '05-15'],
    may: ['05-01', '05-31'],
    summer: ['05-10', '07-10'],
    resit: ['08-15', '09-20'],
    resits: ['08-15', '09-20'],
  };
  for (const row of rows.slice(0, 6)) {
    if (!Array.isArray(row)) continue;
    const joined = row.map((c) => cleanText(c)).join(' ');
    const m = joined.match(/\b(december|january|march|april|may|summer|resits?)\b.*?\b(20\d{2})\b/i);
    if (m) {
      const win = MONTH_WINDOWS[m[1].toLowerCase()];
      const year = m[2];
      if (win) return { periodStart: `${year}-${win[0]}`, periodEnd: `${year}-${win[1]}` };
    }
  }
  return { periodStart: '', periodEnd: '' };
}

/**
 * Parse a 2D array of rows (from XLSX or CSV) into a structured map of moduleCode -> Paper[].
 * Preserves multi-paper modules (e.g. FR201-30 Writing & Translation) as arrays instead of overwriting.
 */
export function parseExamTableRows(rows, { includeResits = false, periodStart = '', periodEnd = '' } = {}) {
  const inferred = (!periodStart || !periodEnd) ? inferPeriodWindowFromTitleRows(rows) : null;
  const effStart = periodStart || inferred?.periodStart || '';
  const effEnd = periodEnd || inferred?.periodEnd || '';

  const examsByCode = {};
  let headerMap = null;
  let totalAdded = 0;
  let resitsSkipped = 0;
  let dateFixes = 0;

  for (const row of rows) {
    if (!Array.isArray(row) || row.every((c) => !cleanText(c))) continue;

    if (!headerMap) {
      const detected = detectHeaderColumns(row);
      if (detected) {
        headerMap = detected;
        continue;
      }
      continue;
    }

    const rawCode = cleanText(row[headerMap.code]).toUpperCase();
    if (!rawCode || !/^[A-Z]{2,4}[A-Z0-9]{2,5}(?:-\d+(?:\.\d+)?)?$/.test(rawCode)) continue;

    const paperCode = headerMap.paperCode >= 0 ? cleanText(row[headerMap.paperCode]).toUpperCase() : '';
    const title = headerMap.title >= 0 ? dedupeRepeatedTitle(row[headerMap.title]) : '';
    const resit = isResitRow(paperCode, title);

    if (resit && !includeResits) {
      resitsSkipped++;
      continue;
    }

    const rawDate = headerMap.date >= 0 ? row[headerMap.date] : '';
    const ukOnlyDate = normaliseExamDate(rawDate);
    const date = normaliseExamDate(rawDate, { periodStart: effStart, periodEnd: effEnd });
    if (ukOnlyDate && date && ukOnlyDate !== date) dateFixes++;

    const time = headerMap.time >= 0 ? normaliseExamTime(row[headerMap.time]) : '';
    const duration = headerMap.duration >= 0 ? normaliseExamDuration(row[headerMap.duration]) : '';
    const readingTime = headerMap.readingTime >= 0 ? normaliseReadingTime(row[headerMap.readingTime]) : '';
    const location = headerMap.location >= 0 ? cleanText(row[headerMap.location]) : '';
    const seat = headerMap.seat >= 0 ? cleanText(row[headerMap.seat]) : '';
    const slot = headerMap.slot >= 0 ? cleanText(row[headerMap.slot]) : '';

    const entry = {
      paperCode,
      title,
      slot,
      date,
      time,
      duration,
      readingTime,
      location,
      ...(seat ? { seat } : {}),
      ...(resit ? { isResit: true } : {}),
    };

    if (!examsByCode[rawCode]) examsByCode[rawCode] = [];
    // Deduplicate identical paperCode + date + time entries
    const dup = examsByCode[rawCode].some(
      (existing) =>
        existing.paperCode &&
        existing.paperCode === entry.paperCode &&
        existing.date === entry.date &&
        existing.time === entry.time
    );
    if (!dup) {
      examsByCode[rawCode].push(entry);
      totalAdded++;
    }
  }

  return {
    foundHeader: !!headerMap,
    exams: examsByCode,
    totalAdded,
    resitsSkipped,
    dateFixes,
  };
}

/**
 * Parse free-form pasted personalised timetable text (e.g. copied from Warwick eVision/Tabula).
 * Supports both TSV tables (with header row) and unstructured lines containing module code + date + time + seat.
 */
export function parsePastedExamText(text, { includeResits = false, periodStart = '', periodEnd = '' } = {}) {
  const raw = String(text || '').trim();
  if (!raw) return { exams: {}, totalAdded: 0, resitsSkipped: 0 };

  // First try tab-separated table with header row
  const tsvRows = raw.split(/\r?\n/).map((line) => line.split('\t'));
  if (tsvRows.some((r) => r.length >= 3)) {
    const tableAttempt = parseExamTableRows(tsvRows, { includeResits, periodStart, periodEnd });
    if (tableAttempt.foundHeader && tableAttempt.totalAdded > 0) {
      return tableAttempt;
    }
  }

  // Fallback: line-by-line smart extraction (module code + date + time + duration + seat + venue)
  const exams = {};
  let totalAdded = 0;
  let resitsSkipped = 0;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const codeMatch = line.match(/\b([A-Z]{2,4}\d{2,3}[A-Z0-9]?(?:-\d+(?:\.\d+)?)?)\b/i);
    if (!codeMatch) continue;
    const code = codeMatch[1].toUpperCase();

    if (!includeResits && /\bresit\b/i.test(line)) {
      resitsSkipped++;
      continue;
    }

    // Extract date (DD/MM/YYYY, YYYY-MM-DD, or DD Mon YYYY)
    const dateMatch =
      line.match(/\b(\d{4}-\d{2}-\d{2})\b/) ||
      line.match(/\b(\d{1,2}\/\d{1,2}\/\d{2,4})\b/) ||
      line.match(/\b(\d{1,2}[\s-](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s-]\d{2,4})\b/i);
    const date = dateMatch ? normaliseExamDate(dateMatch[1], { periodStart, periodEnd }) : '';
    if (!date) continue;

    // Extract start time and optional duration (HH:MM)
    const times = [...line.matchAll(/\b(\d{1,2}:\d{2})\b/g)].map((m) => m[1]);
    const time = times[0] ? normaliseExamTime(times[0]) : '';
    let duration = '';
    const durExplicit = line.match(/\b(\d+\s*h(?:\s*\d+\s*m)?|\d+\s*hrs?(?:\s*\d+\s*mins?)?)\b/i);
    if (durExplicit) {
      duration = cleanText(durExplicit[1]);
    } else if (times[1] && /^0?[0-4]:\d{2}$/.test(times[1])) {
      duration = normaliseExamDuration(times[1]);
    }

    // Extract seat number (e.g. "Seat A14", "Seat: 42", "Desk B12")
    const seatMatch = line.match(/\b(?:seat|desk)\s*[:#-]?\s*([A-Z]?\d{1,4}[A-Z]?)\b/i);
    const seat = seatMatch ? seatMatch[1].toUpperCase() : '';

    // Extract reading time if mentioned
    const readingTime = /\breading\s*time\b/i.test(line) ? '20 mins' : '';

    // Extract venue if tab-separated or recognisable Warwick exam venue
    let location = '';
    const tabCols = rawLine.split('\t').map((c) => cleanText(c)).filter(Boolean);
    if (tabCols.length >= 4) {
      const venueCandidate = tabCols.find((c) =>
        /junction|rootes|oculus|panorama|chancellor|was online|online platform|building|room|hall|arts centre/i.test(c)
      );
      if (venueCandidate) location = venueCandidate;
    } else {
      const lineNoSeat = line.replace(/\b(?:seat|desk)\s*[:#-]?\s*[A-Z]?\d{1,4}[A-Z]?\b/gi, '').trim();
      const venueMatch = lineNoSeat.match(
        /(JUNCTION_\d(?:\/JUNCTION_\d)?|WAS Online Platform|(?:Panorama Room|Chancellor'?s Suite|Rootes Restaurant|Sports and Wellness Hub|Butterworth Hall)[^\t]*|OC\d+\.\d+(?:\.\d+)?[^\t]*)/i
      );
      if (venueMatch) location = cleanText(venueMatch[1]).replace(/[,\s-]+$/, '');
    }

    if (!exams[code]) exams[code] = [];
    exams[code].push({
      paperCode: '',
      title: '',
      slot: '',
      date,
      time,
      duration,
      readingTime,
      location,
      ...(seat ? { seat } : {}),
    });
    totalAdded++;
  }

  return { exams, totalAdded, resitsSkipped };
}

/**
 * Look up exam papers for a module code (matches exact code e.g. CS126-15 or base code CS126).
 */
export function lookupExamPapers(examsMap, moduleCode) {
  if (!examsMap || !moduleCode) return [];
  const upper = String(moduleCode).trim().toUpperCase();
  const base = upper.split('-')[0];

  if (Array.isArray(examsMap[upper]) && examsMap[upper].length) return examsMap[upper];
  if (Array.isArray(examsMap[base]) && examsMap[base].length) return examsMap[base];

  // Fallback: match any entry sharing the same base code (e.g. CS143-10 <-> CS143-15)
  for (const [k, list] of Object.entries(examsMap)) {
    if (k.split('-')[0] === base && Array.isArray(list) && list.length) {
      return list;
    }
  }
  return [];
}

const STOP_TOKENS = new Set([
  'exam', 'examination', 'paper', 'centrally', 'timetabled', 'written',
  'campus', 'person', 'online', 'the', 'and', 'for', 'with',
]);

const PERIOD_BUCKETS = [
  { key: 'dec', re: /\b(?:december|dec)\b/i },
  { key: 'jan', re: /\b(?:january|jan)\b/i },
  { key: 'mar', re: /\b(?:march|mar)\b/i },
  { key: 'apr', re: /\b(?:april|apr)\b/i },
  { key: 'summer', re: /\b(?:summer|may|june|jun)\b/i },
  { key: 'resit', re: /\b(?:resit|reassessment|august|aug|september|sep)\b/i },
];

function detectTextPeriodKey(text) {
  const s = String(text || '');
  if (!s) return '';
  for (const b of PERIOD_BUCKETS) {
    if (b.re.test(s)) return b.key;
  }
  return '';
}

function detectDatePeriodKey(isoDate) {
  const m = String(isoDate || '').match(/^\d{4}-(\d{2})-\d{2}$/);
  if (!m) return '';
  const mo = parseInt(m[1], 10);
  if (mo === 12) return 'dec';
  if (mo === 1) return 'jan';
  if (mo === 3) return 'mar';
  if (mo === 4) return 'apr';
  if (mo === 5 || mo === 6 || mo === 7) return 'summer';
  if (mo === 8 || mo === 9) return 'resit';
  return '';
}

function detectPaperPeriodKey(paper, fallbackPeriod = '') {
  return (
    detectTextPeriodKey(paper?.title) ||
    detectDatePeriodKey(paper?.date) ||
    detectTextPeriodKey(fallbackPeriod)
  );
}

function isMidYearPaper(paper, periodKey) {
  if (periodKey === 'dec' || periodKey === 'jan' || periodKey === 'mar') return true;
  return /\bpart\s*(?:i|1)\b/i.test(paper?.title || '');
}

function isVisitingOnlyPaper(paper) {
  return /\bvisiting\s+(?:students?\s+)?only\b/i.test(paper?.title || '');
}

function isComponentGraded(comp, marks) {
  if (marks && comp?.id in marks) {
    const v = marks[comp.id];
    if (v !== '' && v !== null && v !== undefined && Number.isFinite(parseFloat(v))) return true;
  }
  if (Array.isArray(comp?.subItems) && comp.subItems.some((si) => {
    const v = si?.mark;
    return v !== '' && v !== null && v !== undefined && Number.isFinite(parseFloat(v));
  })) {
    return true;
  }
  return false;
}

/**
 * Derive the Warwick academic year string (e.g. "2026/27") from a bundled exam timetable payload.
 */
export function inferAcademicYearFromExams(examsDataOrMap) {
  const examsMap = examsDataOrMap?.exams && typeof examsDataOrMap.exams === 'object'
    ? examsDataOrMap.exams
    : examsDataOrMap;
  if (!examsMap || typeof examsMap !== 'object') return '';

  const counts = new Map();
  for (const list of Object.values(examsMap)) {
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      const m = String(p?.date || '').match(/^(\d{4})-(\d{2})-\d{2}$/);
      if (!m) continue;
      const y = parseInt(m[1], 10);
      const mo = parseInt(m[2], 10);
      const startYr = mo >= 8 ? y : y - 1;
      const acyr = `${startYr}/${String(startYr + 1).slice(-2)}`;
      counts.set(acyr, (counts.get(acyr) || 0) + 1);
    }
  }
  let best = '';
  let bestCnt = 0;
  for (const [acyr, cnt] of counts.entries()) {
    if (cnt > bestCnt) {
      best = acyr;
      bestCnt = cnt;
    }
  }
  return best;
}

function parseAcyrStartYear(acyr) {
  const m = String(acyr || '').trim().match(/^(\d{4})\s*[/–-]\s*(\d{2,4})$/);
  return m ? parseInt(m[1], 10) : null;
}

function defaultCurrentAcademicStartYear(date = new Date()) {
  return date.getMonth() >= 7 ? date.getFullYear() : date.getFullYear() - 1;
}

/**
 * Check whether a Gradewick year matches the academic year of an official exam timetable
 * (e.g. 2026/27). Prevents past years (2025/26) and future years (2027/28) from getting
 * current-year exam dates or notices.
 */
export function isYearEligibleForExams(yr, allYears = [], examsData = null, now = new Date()) {
  if (!yr) return false;
  const bundleAcyr = inferAcademicYearFromExams(examsData);
  const targetStart = parseAcyrStartYear(bundleAcyr) ?? defaultCurrentAcademicStartYear(now);
  const yrStart = parseAcyrStartYear(yr.acyr);

  if (yrStart !== null) {
    return yrStart === targetStart;
  }

  // Blank acyr: eligible only if no other year explicitly matches the target academic year
  const hasExplicitMatch = Array.isArray(allYears) && allYears.some(
    (other) => other && other.id !== yr.id && parseAcyrStartYear(other.acyr) === targetStart
  );
  return !hasExplicitMatch;
}

/**
 * Choose which years in APP.years should be auto-synced with a bundled official timetable.
 * Only syncs years matching the timetable's academic year (or blank acyr if no year matches).
 */
export function getAutoSyncTargetYears(years, _activeYearId, examsData) {
  if (!Array.isArray(years) || !years.length) return [];
  return years.filter((yr) => isYearEligibleForExams(yr, years, examsData));
}

function planModuleExamMatches(mod, papers, yrMarks, { mode = 'manual', period = '', periodId = '' } = {}) {
  const examComps = (mod.components || []).filter(
    (c) => c.category === 'Exam' || /\bexam(?:ination)?\b/i.test(c.name || '')
  );
  if (!examComps.length || !papers.length) return [];

  const candidates = [];

  examComps.forEach((comp, compIdx) => {
    const compPeriodKey = detectTextPeriodKey(comp.name);
    const compDatePeriodKey = detectDatePeriodKey(comp.date);
    const compTokens = cleanText(comp.name)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3 && !STOP_TOKENS.has(t));
    const compWantsVisiting = /\bvisiting\b/i.test(comp.name || '');
    const compGraded = isComponentGraded(comp, yrMarks);

    papers.forEach((paper, paperIdx) => {
      const paperPeriodKey = detectPaperPeriodKey(paper, period);

      // Never cross-assign conflicting named periods (e.g. January paper onto "Summer Exam", or Summer onto "Examination – January")
      if (compPeriodKey && paperPeriodKey && compPeriodKey !== paperPeriodKey) {
        return;
      }

      let score = 0;

      // Strong affinity if component already tracks this exact paper/period
      if (comp.examPaperCode && paper.paperCode && comp.examPaperCode === paper.paperCode) {
        score += 50;
      } else if (comp.examPeriodId && periodId && comp.examPeriodId === periodId && (!comp.date || comp.date === paper.date)) {
        score += 40;
      } else if (comp.date && paper.date && comp.date === paper.date) {
        score += 30;
      }

      // Period keyword match (e.g. "Examination – January" <-> January paper)
      if (compPeriodKey && paperPeriodKey && compPeriodKey === paperPeriodKey) {
        score += 20;
      }

      // General title/code keyword overlap (e.g. "Writing", "Translation", "Part I")
      const pLow = `${paper.title || ''} ${paper.paperCode || ''}`.toLowerCase();
      for (const tok of compTokens) {
        if (pLow.includes(tok)) score += 6;
      }

      // Deprioritise visiting-students-only papers when a regular paper exists
      if (isVisitingOnlyPaper(paper) && !compWantsVisiting) {
        score -= 10;
      }

      // Avoid overwriting a component already dated for a different exam period
      if (comp.date && paper.date && comp.date !== paper.date) {
        if (compDatePeriodKey && paperPeriodKey && compDatePeriodKey !== paperPeriodKey) {
          if (mode === 'auto') return;
          score -= 25;
        }
      }

      // Weight tie-breaker when a module has more exam components than papers in this period
      // (e.g. CX136-30 has 75% Summer + 25% Jan Part I; Jan should pick 25%, Summer should pick 75%)
      if (examComps.length > papers.length) {
        const w = Number(comp.weight) || 0;
        if (isMidYearPaper(paper, paperPeriodKey)) {
          score -= w / 1000;
        } else if (paperPeriodKey === 'summer') {
          score += w / 1000;
        }
      }

      // Deterministic tie-breaker
      score -= compIdx * 0.0001 + paperIdx * 0.00001;

      candidates.push({ comp, paper, compIdx, paperIdx, score, compGraded });
    });
  });

  candidates.sort((a, b) => b.score - a.score);

  const usedComps = new Set();
  const usedPapers = new Set();
  const chosen = [];

  for (const cand of candidates) {
    if (usedComps.has(cand.compIdx) || usedPapers.has(cand.paperIdx)) continue;
    usedComps.add(cand.compIdx);
    usedPapers.add(cand.paperIdx);
    chosen.push(cand);
  }

  return chosen;
}

function canAutoUpdateComponent(comp, paper, { periodId = '', compGraded = false } = {}) {
  if (compGraded) return { allowed: false, fillMissingOnly: false };
  if (comp.examSource === 'manual' || comp.examSource === 'imported') {
    return { allowed: false, fillMissingOnly: false };
  }
  if (!comp.date) {
    return { allowed: true, fillMissingOnly: false };
  }
  if (comp.examSource === 'official' && (!periodId || !comp.examPeriodId || comp.examPeriodId === periodId)) {
    return { allowed: true, fillMissingOnly: false };
  }
  // Legacy upgrade: component was auto-filled before examSource existed (same exact date, missing time/duration/venue)
  if (!comp.examSource && paper.date && comp.date === paper.date) {
    return { allowed: true, fillMissingOnly: true };
  }
  return { allowed: false, fillMissingOnly: false };
}

/**
 * Inspect how a Gradewick academic year matches a bundled official timetable without mutating state.
 */
export function inspectYearOfficialExams(yr, examsData) {
  const empty = { totalMatched: 0, filledCount: 0, pendingCount: 0, matchedCodes: [] };
  if (!yr || !Array.isArray(yr.modules) || !examsData?.exams) return empty;

  const period = examsData.period || '';
  const periodId = examsData.periodId || '';
  let totalMatched = 0;
  let filledCount = 0;
  let pendingCount = 0;
  const matchedCodes = [];

  for (const mod of yr.modules) {
    const papers = lookupExamPapers(examsData.exams, mod.code);
    if (!papers.length) continue;

    const pairs = planModuleExamMatches(mod, papers, yr.marks, { mode: 'auto', period, periodId });
    if (!pairs.length) continue;

    let modMatched = false;
    for (const { comp, paper, compGraded } of pairs) {
      totalMatched++;
      modMatched = true;
      const sameDate = !!(comp.date && paper.date && comp.date === paper.date);
      const missingStartTime = sameDate && !comp.time && !!paper.time;
      if (sameDate && !missingStartTime) {
        filledCount++;
      } else {
        const policy = canAutoUpdateComponent(comp, paper, { periodId, compGraded });
        if (policy.allowed) pendingCount++;
        else if (comp.date) filledCount++;
      }
    }
    if (modMatched) matchedCodes.push(mod.code);
  }

  return { totalMatched, filledCount, pendingCount, matchedCodes };
}

/**
 * Apply parsed exam papers to a Gradewick academic year's modules.
 * Uses global 1-to-1 scoring so a single paper never stamps multiple exam components,
 * respects period keywords (e.g. January vs Summer), and preserves user edits in auto mode.
 */
export function applyExamsToYear(yr, examsMap, options = {}) {
  const {
    mode = 'manual',
    source = mode === 'auto' ? 'official' : 'imported',
    period = '',
    periodId = '',
  } = options || {};

  if (!yr || !Array.isArray(yr.modules) || !examsMap) {
    return { matchedComponents: 0, matchedModules: 0, changedComponents: 0, alreadyMatchedComponents: 0, details: [] };
  }

  let matchedComponents = 0;
  let matchedModules = 0;
  let changedComponents = 0;
  let alreadyMatchedComponents = 0;
  const details = [];

  for (const mod of yr.modules) {
    const papers = lookupExamPapers(examsMap, mod.code);
    if (!papers.length) continue;

    const pairs = planModuleExamMatches(mod, papers, yr.marks, { mode, period, periodId });
    if (!pairs.length) continue;

    let modHadMatch = false;

    for (const { comp, paper, compGraded } of pairs) {
      let fillMissingOnly = false;
      if (mode === 'auto') {
        const policy = canAutoUpdateComponent(comp, paper, { periodId, compGraded });
        if (!policy.allowed) {
          if (comp.date && paper.date && comp.date === paper.date) alreadyMatchedComponents++;
          continue;
        }
        fillMissingOnly = policy.fillMissingOnly;
      }

      let changed = false;
      const applyField = (key, val) => {
        if (!val) return;
        if (fillMissingOnly && comp[key]) return;
        if (comp[key] !== val) {
          comp[key] = val;
          changed = true;
        }
      };

      applyField('date', paper.date);
      applyField('time', paper.time);
      applyField('duration', paper.duration);
      applyField('readingTime', paper.readingTime);
      applyField('location', paper.location);
      if (paper.seat) applyField('seat', paper.seat);

      if (source) {
        if (comp.examSource !== source) comp.examSource = source;
        if (source === 'official') {
          if (periodId) comp.examPeriodId = periodId;
          if (paper.paperCode) comp.examPaperCode = paper.paperCode;
        }
      }

      if (changed) changedComponents++;
      else alreadyMatchedComponents++;

      matchedComponents++;
      modHadMatch = true;
      details.push({
        moduleCode: mod.code,
        componentName: comp.name,
        paperCode: paper.paperCode,
        date: paper.date,
        time: paper.time,
        location: paper.location,
        changed,
      });
    }

    if (modHadMatch) matchedModules++;
  }

  return { matchedComponents, matchedModules, changedComponents, alreadyMatchedComponents, details };
}
