import { APP, getYear, persist } from '../state.js';
import { escapeHTML, sanitizeUrl } from '../utils.js';
import { icon } from '../icons.js';
import { closeOverlay, confirmDialog, openOverlay } from '../ui/modal.js';
import { showToast } from '../ui/toast.js';

let _onMutate = null;
let _onNavigateToModule = null;
let _activeEventContext = null;

// ── Deterministic module colour hashing (0..7 -> CSS token classes) ─────────
export function ttModuleKey(summary) {
  if (!summary) return 'OTHER';
  const m = String(summary).match(/\b([A-Z]{2,4}\d{2,4})\b/i);
  if (m) return m[1].toUpperCase();
  const first = String(summary).trim().split(/\s+/)[0] || 'OTHER';
  return first.toUpperCase().slice(0, 8);
}

export function ttColourIndex(summary) {
  const key = ttModuleKey(summary);
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 8;
}

function ttEventTypeTag(summary) {
  if (!summary) return '';
  const m = String(summary).match(/[A-Z]{2,4}\d{2,4}([LSPW])\s*(?:\{.*\})?$/i);
  if (!m) return '';
  const map = { L: 'Lecture', P: 'Practical', S: 'Seminar', W: 'Workshop' };
  return map[m[1].toUpperCase()] || '';
}

// ── RFC 5545 iCal Parser (TZID, all-day, multi-day, basic RRULE + EXDATE) ───
function ttUnescape(s) {
  return String(s || '')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\[nN]/g, '\n')
    .replace(/\\\\/g, '\\');
}

function parseIcalDateTime(value, paramsStr = '') {
  if (!value) return { date: null, allDay: false };
  const s = value.trim();
  const isDateOnly = /VALUE=DATE\b/i.test(paramsStr) || /^\d{8}$/.test(s);

  if (isDateOnly) {
    const dm = s.match(/^(\d{4})(\d{2})(\d{2})/);
    if (!dm) return { date: null, allDay: true };
    return { date: new Date(+dm[1], +dm[2] - 1, +dm[3], 0, 0, 0), allDay: true };
  }

  const m = s.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return { date: null, allDay: false };
  const [, yy, mo, dd, hh, mi, ss, z] = m;

  if (z === 'Z') {
    return { date: new Date(Date.UTC(+yy, +mo - 1, +dd, +hh, +mi, +ss)), allDay: false };
  }

  // If TZID is specified and supported by Intl, resolve the wall-clock time accurately
  const tzMatch = paramsStr.match(/TZID=([^;:]+)/i);
  if (tzMatch) {
    const tz = tzMatch[1].replace(/^"|"$/g, '').trim();
    const resolved = wallClockInTimeZone(+yy, +mo, +dd, +hh, +mi, +ss, tz);
    if (resolved) return { date: resolved, allDay: false };
  }

  return { date: new Date(+yy, +mo - 1, +dd, +hh, +mi, +ss), allDay: false };
}

function wallClockInTimeZone(year, month, day, hour, minute, second, tz) {
  try {
    const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    });
    const parts = Object.fromEntries(fmt.formatToParts(utcGuess).map((p) => [p.type, p.value]));
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    const offsetMs = asUtc - utcGuess.getTime();
    return new Date(utcGuess.getTime() - offsetMs);
  } catch {
    return null;
  }
}

const ICAL_BYDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function expandRrule(ev) {
  if (!ev.rrule || !ev.start) return [ev];

  const rules = {};
  ev.rrule.split(';').forEach((pair) => {
    const [k, v] = pair.split('=');
    if (k && v) rules[k.toUpperCase()] = v.toUpperCase();
  });

  const freq = rules.FREQ;
  if (freq !== 'WEEKLY' && freq !== 'DAILY') return [ev];

  const interval = Math.max(1, parseInt(rules.INTERVAL || '1', 10) || 1);
  const count = rules.COUNT ? Math.min(200, parseInt(rules.COUNT, 10) || 1) : null;
  let until = null;
  if (rules.UNTIL) {
    until = parseIcalDateTime(rules.UNTIL).date;
  }
  const maxDate = until || new Date(ev.start.getTime() + 180 * 86400000);
  const durMs = ev.end ? Math.max(0, ev.end.getTime() - ev.start.getTime()) : 3600000;
  const exSet = new Set((ev.exdates || []).map((d) => d.toDateString()));
  const byDays = rules.BYDAY
    ? rules.BYDAY.split(',').map((d) => ICAL_BYDAY[d.slice(-2)]).filter((v) => v !== undefined)
    : null;

  const out = [];
  let generated = 0;
  const pushOccurrence = (occStart) => {
    generated++;
    if (exSet.has(occStart.toDateString())) return;
    out.push({
      ...ev,
      start: new Date(occStart),
      end: ev.end ? new Date(occStart.getTime() + durMs) : null,
      rrule: undefined,
      exdates: undefined,
    });
  };

  if (freq === 'DAILY') {
    let cur = new Date(ev.start);
    let safety = 0;
    while (cur <= maxDate && safety < 200 && (!count || generated < count)) {
      pushOccurrence(cur);
      cur = new Date(cur);
      cur.setDate(cur.getDate() + interval);
      safety++;
    }
  } else if (freq === 'WEEKLY') {
    const startMon = mondayOf(ev.start);
    let weekOffset = 0;
    let safety = 0;
    const daysToUse = byDays && byDays.length ? byDays : [ev.start.getDay()];

    while (safety < 60 && (!count || generated < count)) {
      const weekBase = addDays(startMon, weekOffset * 7);
      if (weekBase > maxDate) break;

      for (let dOff = 0; dOff < 7; dOff++) {
        const candidate = addDays(weekBase, dOff);
        candidate.setHours(ev.start.getHours(), ev.start.getMinutes(), ev.start.getSeconds(), 0);
        if (!daysToUse.includes(candidate.getDay())) continue;
        if (candidate < ev.start) continue;
        if (candidate > maxDate) break;
        if (count && generated >= count) break;
        pushOccurrence(candidate);
      }
      weekOffset += interval;
      safety++;
    }
  }

  return out.length ? out : [ev];
}

export function parseIcal(text) {
  const unfolded = String(text || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const rawEvents = [];
  let cur = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line === 'BEGIN:VEVENT') { cur = { exdates: [] }; continue; }
    if (line === 'END:VEVENT') {
      if (cur && cur.start && cur.summary) rawEvents.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const propRaw = line.slice(0, colonIdx);
    const prop = propRaw.split(';')[0].toUpperCase();
    const paramsStr = propRaw.includes(';') ? propRaw.slice(propRaw.indexOf(';') + 1) : '';
    const value = line.slice(colonIdx + 1);

    switch (prop) {
      case 'UID': cur.uid = value.trim(); break;
      case 'SUMMARY': cur.summary = ttUnescape(value); break;
      case 'DESCRIPTION': cur.description = ttUnescape(value); break;
      case 'LOCATION': cur.location = ttUnescape(value); break;
      case 'RRULE': cur.rrule = value.trim(); break;
      case 'DTSTART': {
        const parsed = parseIcalDateTime(value, paramsStr);
        cur.start = parsed.date;
        cur.allDay = parsed.allDay;
        break;
      }
      case 'DTEND': {
        const parsed = parseIcalDateTime(value, paramsStr);
        cur.end = parsed.date;
        break;
      }
      case 'EXDATE': {
        value.split(',').forEach((part) => {
          const parsed = parseIcalDateTime(part, paramsStr);
          if (parsed.date) cur.exdates.push(parsed.date);
        });
        break;
      }
      case 'ORGANIZER': {
        const cnMatch = propRaw.match(/CN=("[^"]+"|[^;:]+)/i);
        const emailMatch = value.match(/MAILTO:(.+)/i);
        cur.organiserName = cnMatch ? ttUnescape(cnMatch[1].replace(/^"|"$/g, '')) : '';
        cur.organiserEmail = emailMatch ? emailMatch[1].trim() : '';
        break;
      }
      default: break;
    }
  }

  const expanded = [];
  rawEvents.forEach((ev) => {
    expandRrule(ev).forEach((occ) => expanded.push(occ));
  });

  // Assign stable unique keys so recurring/edited Tabula events sharing a UID never collide
  return expanded.map((ev, idx) => ({
    ...ev,
    eventKey: `${ev.uid || 'ev'}__${ev.start ? ev.start.getTime() : idx}__${idx}`,
  }));
}

function serialiseEvent(ev) {
  return {
    eventKey: ev.eventKey || `${ev.uid || 'ev'}__${ev.start ? ev.start.getTime() : 0}`,
    uid: ev.uid || '',
    summary: ev.summary || '',
    description: ev.description || '',
    location: ev.location || '',
    organiserName: ev.organiserName || '',
    organiserEmail: ev.organiserEmail || '',
    allDay: !!ev.allDay,
    start: ev.start ? ev.start.toISOString() : null,
    end: ev.end ? ev.end.toISOString() : null,
  };
}

function deserialiseEvents(yid) {
  const raw = APP.timetables?.[yid] || [];
  return raw.map((ev, idx) => ({
    ...ev,
    eventKey: ev.eventKey || `${ev.uid || 'ev'}__${ev.start || idx}__${idx}`,
    start: ev.start ? new Date(ev.start) : null,
    end: ev.end ? new Date(ev.end) : null,
  })).filter((ev) => ev.start && !isNaN(ev.start.getTime()));
}

// ── Date Helpers ────────────────────────────────────────────────────────────
function mondayOf(date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function fmtDay(d) {
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtDayShort(d) {
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function fmtTime(d) {
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function getAnchor() {
  const raw = APP.timetablePrefs?.anchor;
  const d = raw ? new Date(raw) : new Date();
  const valid = isNaN(d.getTime()) ? new Date() : d;
  valid.setHours(0, 0, 0, 0);
  return valid;
}

function setAnchor(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  APP.timetablePrefs.anchor = d.toISOString();
  persist({ recordEdit: false });
}

function eventOccursOnDay(ev, dayDate) {
  if (!ev.start) return false;
  if (!ev.allDay && (!ev.end || sameDay(ev.start, ev.end))) {
    return sameDay(ev.start, dayDate);
  }
  const dayStart = new Date(dayDate);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = addDays(dayStart, 1);
  const evEnd = ev.end || new Date(ev.start.getTime() + 3600000);
  return ev.start < dayEnd && evEnd > dayStart;
}

function isMultiOrAllDay(ev) {
  if (ev.allDay) return true;
  if (ev.start && ev.end && !sameDay(ev.start, ev.end)) {
    // Allow events ending cleanly at midnight next day as timed if <= 14h
    const durHours = (ev.end - ev.start) / 3600000;
    return durHours >= 14;
  }
  return false;
}

// ── Overlapping Event Side-by-Side Column Layout ────────────────────────────
function layoutOverlappingEvents(dayEvents) {
  const items = dayEvents
    .map((ev) => {
      const startMins = ev.start.getHours() * 60 + ev.start.getMinutes();
      const endMins = ev.end
        ? Math.max(startMins + 30, ev.end.getHours() * 60 + ev.end.getMinutes() + (sameDay(ev.start, ev.end) ? 0 : 1440))
        : startMins + 60;
      return { ev, startMins, endMins, col: 0, totalCols: 1 };
    })
    .sort((a, b) => a.startMins - b.startMins || b.endMins - a.endMins);

  // Partition into connected overlap clusters
  const clusters = [];
  let current = [];
  let clusterEnd = -1;

  for (const item of items) {
    if (!current.length || item.startMins < clusterEnd) {
      current.push(item);
      clusterEnd = Math.max(clusterEnd, item.endMins);
    } else {
      clusters.push(current);
      current = [item];
      clusterEnd = item.endMins;
    }
  }
  if (current.length) clusters.push(current);

  for (const cluster of clusters) {
    const colEnds = [];
    for (const item of cluster) {
      let placed = -1;
      for (let c = 0; c < colEnds.length; c++) {
        if (colEnds[c] <= item.startMins) {
          placed = c;
          break;
        }
      }
      if (placed === -1) {
        placed = colEnds.length;
        colEnds.push(item.endMins);
      } else {
        colEnds[placed] = item.endMins;
      }
      item.col = placed;
    }
    const maxCols = colEnds.length;
    cluster.forEach((item) => { item.totalCols = maxCols; });
  }

  return items;
}

function computeHourBounds(timedEvents) {
  let startH = 8;
  let endH = 20;
  timedEvents.forEach((ev) => {
    const sh = ev.start.getHours();
    const eh = ev.end ? ev.end.getHours() + (ev.end.getMinutes() > 0 ? 1 : 0) : sh + 1;
    if (sh < startH) startH = sh;
    if (eh > endH) endH = Math.min(24, eh);
  });
  return { startH, endH };
}

// ── Main View Builders ──────────────────────────────────────────────────────
const SLOT_PX = 54;
const TT_VIEWS = [
  { id: 'day', icon: 'calendar', label: 'Day' },
  { id: 'week', icon: 'calendarDays', label: 'Week' },
  { id: 'month', icon: 'grid', label: 'Month' },
  { id: 'list', icon: 'list', label: 'List' },
];

export function buildClassTimetable(yr) {
  const events = deserialiseEvents(yr.id);
  if (!events.length) {
    return `
      <div class="empty-state-card">
        <div class="empty-state-icon">${icon('calendarDays', 22)}</div>
        <div class="empty-state-title">No class timetable imported</div>
        <div class="empty-state-sub">
          Export your Warwick timetable at <strong>tabula.warwick.ac.uk → My Student Profile → Timetable → Export as iCal</strong>, download the <code>.ics</code> file, and drop it in. Parsed 100% locally.
        </div>
        <button type="button" class="btn btn-primary" data-action="tt-open-import" data-yid="${escapeHTML(yr.id)}">
          ${icon('upload', 14)} Import .ics timetable
        </button>
      </div>`;
  }

  const view = APP.timetablePrefs?.view || 'week';
  const listPeriod = APP.timetablePrefs?.listPeriod || 'week';
  const hasWeekendEvents = events.some((ev) => {
    const d = ev.start.getDay();
    return d === 0 || d === 6;
  });
  const showWeekends = !!APP.timetablePrefs?.showWeekends || hasWeekendEvents;

  const viewBtns = TT_VIEWS.map((v) => `
    <button type="button" class="tt-flt ${view === v.id ? 'active' : ''}" data-action="tt-set-view" data-yid="${escapeHTML(yr.id)}" data-view="${v.id}">
      ${icon(v.icon, 13)} ${v.label}
    </button>
  `).join('');

  const periodBtns = view === 'list'
    ? `<div class="tt-list-period-row">
        ${['day', 'week', 'month'].map((p) => `
          <button type="button" class="tt-flt tt-flt-mini ${listPeriod === p ? 'active' : ''}" data-action="tt-set-period" data-yid="${escapeHTML(yr.id)}" data-period="${p}">
            ${p[0].toUpperCase()}${p.slice(1)}
          </button>
        `).join('')}
      </div>`
    : '';

  const weekendToggle = view === 'week' && !hasWeekendEvents
    ? `<button type="button" class="tt-flt tt-flt-mini ${APP.timetablePrefs?.showWeekends ? 'active' : ''}" data-action="tt-toggle-weekends" data-yid="${escapeHTML(yr.id)}">Weekends</button>`
    : '';

  const toolbar = `
    <div class="tt-view-toggle">
      ${viewBtns}
      ${periodBtns}
      ${weekendToggle}
      <div class="tt-spacer"></div>
      <button type="button" class="btn btn-ghost btn-sm" data-action="tt-open-import" data-yid="${escapeHTML(yr.id)}">
        ${icon('refresh', 13)} Re-import
      </button>
      <button type="button" class="btn btn-danger btn-sm" data-action="tt-clear" data-yid="${escapeHTML(yr.id)}">
        ${icon('trash', 13)} Clear
      </button>
    </div>`;

  let content = '';
  if (view === 'day') content = buildDayView(yr.id, events);
  else if (view === 'month') content = buildMonthView(yr.id, events);
  else if (view === 'list') content = buildListView(yr.id, events, listPeriod);
  else content = buildWeekView(yr.id, events, showWeekends);

  return toolbar + content;
}

function buildNavBar(yid, label, unit) {
  return `
    <div class="tt-week-nav">
      <button type="button" class="icon-btn" data-action="tt-nav" data-yid="${escapeHTML(yid)}" data-delta="-1" aria-label="Previous ${unit}" title="Previous ${unit}">
        ${icon('chevronLeft', 15)}
      </button>
      <div class="tt-week-label">${escapeHTML(label)}</div>
      <button type="button" class="icon-btn" data-action="tt-nav" data-yid="${escapeHTML(yid)}" data-delta="1" aria-label="Next ${unit}" title="Next ${unit}">
        ${icon('chevronRight', 15)}
      </button>
      <button type="button" class="btn btn-ghost btn-xs" data-action="tt-today" data-yid="${escapeHTML(yid)}">Today</button>
    </div>`;
}

function buildEventBlock(yid, item, startH) {
  const ev = item.ev;
  const top = Math.round(((item.startMins - startH * 60) / 60) * SLOT_PX);
  const durMins = Math.max(25, item.endMins - item.startMins);
  const height = Math.max(Math.round((durMins / 60) * SLOT_PX) - 2, 22);

  const widthPct = 100 / item.totalCols;
  const leftPct = item.col * widthPct;

  const colIdx = ttColourIndex(ev.summary);
  const code = ttModuleKey(ev.summary);
  const title = ev.summary
    .replace(/^[A-Z]{2,4}\d{2,4}\s*/i, '')
    .replace(/\s+[A-Z]{2,4}\d{2,4}[A-Z]?\s*(\{.*\})?$/, '')
    .trim() || ev.summary;
  const typeTag = ttEventTypeTag(ev.summary);

  return `
    <button type="button" class="tt-event-block tt-ev-c${colIdx}"
            style="top:${top}px;height:${height}px;left:calc(${leftPct}% + 2px);width:calc(${widthPct}% - 4px)"
            data-action="tt-open-event" data-yid="${escapeHTML(yid)}" data-ev-key="${escapeHTML(ev.eventKey)}"
            title="${escapeHTML(`${ev.summary} (${fmtTime(ev.start)}${ev.end ? `–${fmtTime(ev.end)}` : ''})`)}">
      <div class="tt-ev-code">${escapeHTML(code)}${typeTag ? ` <span class="tt-ev-type">${escapeHTML(typeTag)}</span>` : ''}</div>
      ${height >= 36 ? `<div class="tt-ev-title">${escapeHTML(title)}</div>` : ''}
      ${height >= 54 && ev.location ? `<div class="tt-ev-loc">${escapeHTML(ev.location)}</div>` : ''}
    </button>`;
}

function buildWeekView(yid, events, showWeekends) {
  const anchor = getAnchor();
  const mon = mondayOf(anchor);
  const numDays = showWeekends ? 7 : 5;
  const lastDay = addDays(mon, numDays - 1);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const days = Array.from({ length: numDays }, (_, i) => addDays(mon, i));
  const weekTimed = [];
  const allDayByCol = days.map((d) =>
    events.filter((ev) => eventOccursOnDay(ev, d) && isMultiOrAllDay(ev))
  );
  const timedByCol = days.map((d) => {
    const list = events.filter((ev) => eventOccursOnDay(ev, d) && !isMultiOrAllDay(ev));
    weekTimed.push(...list);
    return list;
  });

  const { startH, endH } = computeHourBounds(weekTimed);
  const hoursCount = Math.max(1, endH - startH);
  const gridHeight = hoursCount * SLOT_PX;

  const dayHeaders = days.map((d) => {
    const isToday = sameDay(d, today);
    const dayName = d.toLocaleDateString('en-GB', { weekday: 'short' });
    return `<div class="tt-col-hdr ${isToday ? 'tt-today-hdr' : ''}">
      <div class="tt-col-day">${escapeHTML(dayName)}</div>
      <div class="tt-col-date ${isToday ? 'tt-today-badge' : ''}">${d.getDate()}</div>
    </div>`;
  }).join('');

  const hasAnyAllDay = allDayByCol.some((list) => list.length > 0);
  const allDayRow = hasAnyAllDay
    ? `<div class="tt-allday-row cols-${numDays}">
        <div class="tt-allday-lbl">ALL DAY</div>
        ${allDayByCol.map((list) => `<div class="tt-allday-cell">${list.map((ev) => `
          <button type="button" class="tt-mv-chip tt-ev-c${ttColourIndex(ev.summary)}"
                  data-action="tt-open-event" data-yid="${escapeHTML(yid)}" data-ev-key="${escapeHTML(ev.eventKey)}">
            ${escapeHTML(ev.summary)}
          </button>`).join('')}</div>`).join('')}
      </div>`
    : '';

  let hourLines = '';
  let bgLines = '';
  for (let h = startH; h <= endH; h++) {
    const top = (h - startH) * SLOT_PX;
    hourLines += `<div class="tt-hour-line" style="top:${top}px"><span class="tt-hour-lbl">${String(h).padStart(2, '0')}:00</span></div>`;
    if (h < endH) bgLines += `<div class="tt-grid-bg-line" style="top:${top}px"></div>`;
  }

  const now = new Date();
  let nowLine = '';
  const todayIdx = days.findIndex((d) => sameDay(d, now));
  if (todayIdx !== -1) {
    const mins = (now.getHours() - startH) * 60 + now.getMinutes();
    const top = Math.round((mins / 60) * SLOT_PX);
    if (top >= 0 && top <= gridHeight) {
      nowLine = `<div class="tt-now-line" style="top:${top}px;left:calc(${todayIdx} * (100% / ${numDays}));width:calc(100% / ${numDays})">
        <span class="tt-now-dot"></span><span class="tt-now-bar"></span>
      </div>`;
    }
  }

  const dayCols = timedByCol.map((list) => {
    const laidOut = layoutOverlappingEvents(list);
    const blocks = laidOut.map((item) => buildEventBlock(yid, item, startH)).join('');
    return `<div class="tt-day-col">${bgLines}${blocks}</div>`;
  }).join('');

  return `
    ${buildNavBar(yid, `${fmtDayShort(mon)} – ${fmtDayShort(lastDay)}`, 'week')}
    <div class="tt-week-grid-wrap">
      <div class="tt-col-headers cols-${numDays}">
        <div class="tt-time-gutter"></div>
        ${dayHeaders}
      </div>
      ${allDayRow}
      <div class="tt-grid-body" style="height:${gridHeight}px">
        <div class="tt-gutter-col">${hourLines}</div>
        <div class="tt-events-area cols-${numDays}" style="height:${gridHeight}px">
          ${dayCols}
          ${nowLine}
        </div>
      </div>
    </div>`;
}

function buildDayView(yid, events) {
  const day = getAnchor();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const isToday = sameDay(day, today);

  const allDayEvents = events.filter((ev) => eventOccursOnDay(ev, day) && isMultiOrAllDay(ev));
  const timedEvents = events.filter((ev) => eventOccursOnDay(ev, day) && !isMultiOrAllDay(ev));

  const { startH, endH } = computeHourBounds(timedEvents);
  const hoursCount = Math.max(1, endH - startH);
  const gridHeight = hoursCount * SLOT_PX;

  let hourLines = '';
  let bgLines = '';
  for (let h = startH; h <= endH; h++) {
    const top = (h - startH) * SLOT_PX;
    hourLines += `<div class="tt-hour-line" style="top:${top}px"><span class="tt-hour-lbl">${String(h).padStart(2, '0')}:00</span></div>`;
    if (h < endH) bgLines += `<div class="tt-grid-bg-line" style="top:${top}px"></div>`;
  }

  const now = new Date();
  let nowLine = '';
  if (isToday) {
    const mins = (now.getHours() - startH) * 60 + now.getMinutes();
    const top = Math.round((mins / 60) * SLOT_PX);
    if (top >= 0 && top <= gridHeight) {
      nowLine = `<div class="tt-now-line" style="top:${top}px;left:0;width:100%"><span class="tt-now-dot"></span><span class="tt-now-bar"></span></div>`;
    }
  }

  const laidOut = layoutOverlappingEvents(timedEvents);
  const blocks = laidOut.map((item) => buildEventBlock(yid, item, startH)).join('');

  const allDayRow = allDayEvents.length
    ? `<div class="tt-allday-row cols-1">
        <div class="tt-allday-lbl">ALL DAY</div>
        <div class="tt-allday-cell">${allDayEvents.map((ev) => `
          <button type="button" class="tt-mv-chip tt-ev-c${ttColourIndex(ev.summary)}"
                  data-action="tt-open-event" data-yid="${escapeHTML(yid)}" data-ev-key="${escapeHTML(ev.eventKey)}">
            ${escapeHTML(ev.summary)}
          </button>`).join('')}</div>
      </div>`
    : '';

  return `
    ${buildNavBar(yid, fmtDay(day), 'day')}
    <div class="tt-week-grid-wrap">
      <div class="tt-col-headers cols-1">
        <div class="tt-time-gutter"></div>
        <div class="tt-col-hdr ${isToday ? 'tt-today-hdr' : ''}">
          <div class="tt-col-day">${escapeHTML(day.toLocaleDateString('en-GB', { weekday: 'long' }))}</div>
          <div class="tt-col-date ${isToday ? 'tt-today-badge' : ''}">${day.getDate()}</div>
        </div>
      </div>
      ${allDayRow}
      <div class="tt-grid-body" style="height:${gridHeight}px">
        <div class="tt-gutter-col">${hourLines}</div>
        <div class="tt-events-area cols-1" style="height:${gridHeight}px">
          <div class="tt-day-col">${bgLines}${blocks}</div>
          ${nowLine}
        </div>
      </div>
    </div>`;
}

function buildMonthView(yid, events) {
  const anchor = getAnchor();
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const lastOfMonth = new Date(year, month + 1, 0);
  const gridStart = mondayOf(firstOfMonth);
  const gridEnd = addDays(mondayOf(lastOfMonth), 6);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const monthLabel = anchor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const wdHeader = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    .map((d) => `<div class="tt-mv-wd">${d}</div>`)
    .join('');

  const MAX_CHIPS = 3;
  let cells = '';
  let cur = new Date(gridStart);
  while (cur <= gridEnd) {
    const inMonth = cur.getMonth() === month;
    const isToday = sameDay(cur, today);
    const cellDate = new Date(cur);
    const dayEvents = events
      .filter((ev) => eventOccursOnDay(ev, cellDate))
      .sort((a, b) => a.start - b.start);

    const chips = dayEvents.slice(0, MAX_CHIPS).map((ev) => {
      const colIdx = ttColourIndex(ev.summary);
      const code = ttModuleKey(ev.summary);
      return `<button type="button" class="tt-mv-chip tt-ev-c${colIdx}"
                      data-action="tt-open-event" data-yid="${escapeHTML(yid)}" data-ev-key="${escapeHTML(ev.eventKey)}"
                      title="${escapeHTML(ev.summary)}">${ev.allDay ? 'All day' : fmtTime(ev.start)} ${escapeHTML(code)}</button>`;
    }).join('');

    const more = dayEvents.length > MAX_CHIPS ? `<div class="tt-mv-more">+${dayEvents.length - MAX_CHIPS} more</div>` : '';
    const dot = dayEvents.length ? '<span class="tt-mv-dot"></span>' : '';

    cells += `<div class="tt-mv-cell ${inMonth ? '' : 'tt-mv-cell-out'} ${isToday ? 'tt-mv-cell-today' : ''}"
                   data-action="tt-goto-day" data-yid="${escapeHTML(yid)}" data-iso="${escapeHTML(cellDate.toISOString())}">
      <div class="tt-mv-date ${isToday ? 'tt-mv-date-today' : ''}">${cellDate.getDate()}${dot}</div>
      <div class="tt-mv-events">${chips}${more}</div>
    </div>`;
    cur = addDays(cur, 1);
  }

  return `
    ${buildNavBar(yid, monthLabel, 'month')}
    <div class="tt-mv-wrap">
      <div class="tt-mv-wd-row">${wdHeader}</div>
      <div class="tt-mv-grid">${cells}</div>
    </div>`;
}

function buildListView(yid, events, period) {
  const anchor = getAnchor();
  let rangeStart;
  let rangeEnd;
  let label;
  let navUnit;

  if (period === 'day') {
    rangeStart = new Date(anchor);
    rangeEnd = addDays(rangeStart, 1);
    label = fmtDay(anchor);
    navUnit = 'day';
  } else if (period === 'month') {
    rangeStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    rangeEnd = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1);
    label = anchor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    navUnit = 'month';
  } else {
    rangeStart = mondayOf(anchor);
    rangeEnd = addDays(rangeStart, 7);
    label = `${fmtDayShort(rangeStart)} – ${fmtDayShort(addDays(rangeStart, 6))}`;
    navUnit = 'week';
  }

  const nav = buildNavBar(yid, label, navUnit);
  const filtered = events
    .filter((ev) => ev.start && ev.start >= rangeStart && ev.start < rangeEnd)
    .sort((a, b) => a.start - b.start);

  if (!filtered.length) return nav + `<div class="tt-empty">No scheduled classes in this ${navUnit}.</div>`;

  const groups = new Map();
  filtered.forEach((ev) => {
    const key = ev.start.toDateString();
    if (!groups.has(key)) groups.set(key, { date: ev.start, events: [] });
    groups.get(key).events.push(ev);
  });

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let html = '<div class="tt-list-wrap">';
  for (const grp of groups.values()) {
    const isToday = sameDay(grp.date, today);
    html += `<div class="tt-list-day-hdr ${isToday ? 'tt-list-today' : ''}">
      ${isToday ? '<span class="tt-today-dot"></span>' : ''}${escapeHTML(fmtDay(grp.date))}
    </div>`;

    grp.events.forEach((ev) => {
      const colIdx = ttColourIndex(ev.summary);
      const typeTag = ttEventTypeTag(ev.summary);
      const duration = ev.end && !ev.allDay ? Math.round((ev.end - ev.start) / 60000) : null;
      const durStr = duration && duration > 0 ? `${Math.floor(duration / 60)}h${duration % 60 ? ` ${duration % 60}m` : ''}` : '';

      html += `
        <button type="button" class="tt-list-event tt-ev-c${colIdx}"
                data-action="tt-open-event" data-yid="${escapeHTML(yid)}" data-ev-key="${escapeHTML(ev.eventKey)}">
          <div class="tt-list-time">${ev.allDay ? 'All day' : `${fmtTime(ev.start)}${ev.end ? ` – ${fmtTime(ev.end)}` : ''}`}${durStr ? ` (${durStr})` : ''}</div>
          <div class="tt-list-title">
            <span class="tt-ev-code-pill">${escapeHTML(ttModuleKey(ev.summary))}</span>
            <span>${escapeHTML(ev.summary)}</span>
            ${typeTag ? `<span class="tt-ev-type">${escapeHTML(typeTag)}</span>` : ''}
          </div>
          ${ev.location ? `<div class="tt-list-loc">${icon('mapPin', 11)} ${escapeHTML(ev.location)}</div>` : ''}
        </button>`;
    });
  }
  html += '</div>';
  return nav + html;
}

// ── Actions ─────────────────────────────────────────────────────────────────
export function ttNavigate(yid, delta) {
  const anchor = getAnchor();
  const view = APP.timetablePrefs?.view || 'week';
  const period = view === 'list' ? (APP.timetablePrefs?.listPeriod || 'week') : view;

  if (period === 'day') {
    setAnchor(addDays(anchor, delta));
  } else if (period === 'month') {
    const d = new Date(anchor);
    d.setDate(1);
    d.setMonth(d.getMonth() + delta);
    setAnchor(d);
  } else {
    setAnchor(addDays(anchor, delta * 7));
  }
  _onMutate?.(yid);
}

export function ttGoToday(yid) {
  setAnchor(new Date());
  _onMutate?.(yid);
}

export function ttGoToDay(yid, iso) {
  setAnchor(new Date(iso));
  APP.timetablePrefs.view = 'day';
  persist({ recordEdit: false });
  _onMutate?.(yid);
}

export function ttSetView(yid, view) {
  APP.timetablePrefs.view = view;
  persist({ recordEdit: false });
  _onMutate?.(yid);
}

export function ttSetListPeriod(yid, period) {
  APP.timetablePrefs.listPeriod = period;
  persist({ recordEdit: false });
  _onMutate?.(yid);
}

export function ttToggleWeekends(yid) {
  APP.timetablePrefs.showWeekends = !APP.timetablePrefs.showWeekends;
  persist({ recordEdit: false });
  _onMutate?.(yid);
}

export async function ttClear(yid) {
  const ok = await confirmDialog({
    title: 'Clear class timetable?',
    message: 'Delete all imported class timetable events for this academic year.',
    confirmLabel: 'Clear timetable',
    danger: true,
  });
  if (!ok) return;

  const prev = JSON.parse(JSON.stringify(APP.timetables?.[yid] || []));
  delete APP.timetables[yid];
  persist();
  _onMutate?.(yid);
  showToast('Class timetable cleared.', {
    undoFn: () => {
      APP.timetables[yid] = prev;
      persist();
      _onMutate?.(yid);
      showToast('Class timetable restored.');
    },
  });
}

export function ttOpenEvent(yid, eventKey) {
  const events = deserialiseEvents(yid);
  const ev = events.find((e) => e.eventKey === eventKey);
  if (!ev) return;

  const code = ttModuleKey(ev.summary);
  const typeTag = ttEventTypeTag(ev.summary);
  const durMins = ev.start && ev.end && !ev.allDay ? Math.round((ev.end - ev.start) / 60000) : null;
  const durStr = ev.allDay ? 'All day' : (durMins ? `${Math.floor(durMins / 60)}h${durMins % 60 ? ` ${durMins % 60}m` : ''}` : '—');

  document.getElementById('ttev-modbadge').textContent = code;
  document.getElementById('ttev-typebadge').innerHTML = typeTag
    ? `<span class="badge badge-pending">${escapeHTML(typeTag)}</span>`
    : '';
  document.getElementById('ttev-title').textContent = ev.summary;

  let grid = '';
  grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('calendar', 12)} Date</div><div class="modal-det-val hl">${escapeHTML(fmtDay(ev.start))}</div></div>`;
  grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('clock', 12)} Time</div><div class="modal-det-val hl">${ev.allDay ? 'All day' : `${fmtTime(ev.start)}${ev.end ? ` – ${fmtTime(ev.end)}` : ''}`}</div></div>`;
  grid += `<div class="modal-det"><div class="modal-det-lbl">${icon('clock', 12)} Duration</div><div class="modal-det-val">${escapeHTML(durStr)}</div></div>`;
  if (ev.location) {
    grid += `<div class="modal-det full"><div class="modal-det-lbl">${icon('mapPin', 12)} Venue</div><div class="modal-det-val">${escapeHTML(ev.location)}</div></div>`;
  }
  if (ev.organiserName) {
    const emailLink = ev.organiserEmail
      ? ` <a href="mailto:${escapeHTML(ev.organiserEmail)}" class="mod-url-link" style="margin-left:6px">${escapeHTML(ev.organiserEmail)}</a>`
      : '';
    grid += `<div class="modal-det full"><div class="modal-det-lbl">${icon('user', 12)} Organiser</div><div class="modal-det-val">${escapeHTML(ev.organiserName)}${emailLink}</div></div>`;
  }
  document.getElementById('ttev-grid').innerHTML = grid;

  // Cross-link to matching tracked module in this year
  const yr = getYear(yid);
  const matchedMod = yr?.modules.find(
    (m) => m.code.toUpperCase() === code || m.code.toUpperCase().startsWith(`${code}-`)
  );
  const linksEl = document.getElementById('ttev-module-links');
  if (linksEl) {
    if (matchedMod) {
      _activeEventContext = { yid, modId: matchedMod.id };
      linksEl.hidden = false;
      linksEl.innerHTML = `
        <div>
          <div style="font-weight:700;font-size:13px">${escapeHTML(matchedMod.code)} · ${escapeHTML(matchedMod.name)}</div>
          <div class="muted-note">Tracked in ${escapeHTML(yr.label)}</div>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-ghost btn-xs" id="ttevOpenModulesBtn">Open in Modules</button>
          <button type="button" class="btn btn-ghost btn-xs" id="ttevOpenChecklistBtn">Open Checklist</button>
        </div>
      `;
    } else {
      _activeEventContext = null;
      linksEl.hidden = true;
      linksEl.innerHTML = '';
    }
  }

  const descEl = document.getElementById('ttev-desc');
  if (descEl) {
    if (ev.description?.trim()) {
      descEl.hidden = false;
      descEl.querySelector('.ttev-desc-body').textContent = ev.description.trim();
    } else {
      descEl.hidden = true;
    }
  }

  openOverlay('ttEventModal');
}

export function ttOpenImport(yid) {
  document.getElementById('ttImportYid').value = yid;
  const urlInp = document.getElementById('ttImportUrl');
  if (urlInp) urlInp.value = APP.timetablePrefs?.lastIcalUrl || '';
  const statusEl = document.getElementById('ttImportStatus');
  if (statusEl) statusEl.textContent = '';
  const fileInp = document.getElementById('ttIcsFileInput');
  if (fileInp) fileInp.value = '';
  openOverlay('ttImportOverlay');
}

function ingestIcalText(yid, text) {
  const statusEl = document.getElementById('ttImportStatus');
  if (!text.includes('BEGIN:VCALENDAR')) {
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--red)">This file does not look like a valid .ics calendar.</span>';
    return;
  }
  const events = parseIcal(text);
  if (!events.length) {
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--red)">No calendar events found in this file.</span>';
    return;
  }
  APP.timetables[yid] = events.map(serialiseEvent);
  persist();
  if (statusEl) statusEl.innerHTML = `<span style="color:var(--gn)">Imported ${events.length} timetable events locally.</span>`;
  showToast(`Imported ${events.length} timetable events.`);
  setTimeout(() => {
    closeOverlay('ttImportOverlay');
    _onMutate?.(yid);
  }, 550);
}

function handleIcsFile(file) {
  const yid = document.getElementById('ttImportYid')?.value;
  if (!file || !yid) return;
  const reader = new FileReader();
  reader.onload = (e) => ingestIcalText(yid, String(e.target?.result || ''));
  reader.readAsText(file);
}

async function handleDirectUrlImport() {
  const yid = document.getElementById('ttImportYid')?.value;
  const urlRaw = document.getElementById('ttImportUrl')?.value.trim() || '';
  const statusEl = document.getElementById('ttImportStatus');
  if (!yid) return;

  const safeUrl = sanitizeUrl(urlRaw);
  if (!safeUrl) {
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--red)">Enter a valid http:// or https:// calendar URL.</span>';
    return;
  }

  APP.timetablePrefs.lastIcalUrl = safeUrl;
  persist({ recordEdit: false });
  if (statusEl) statusEl.textContent = 'Fetching directly from browser…';

  // Direct fetch only — NEVER route private student URLs through third-party CORS proxies
  try {
    const res = await fetch(safeUrl, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const text = await res.text();
    ingestIcalText(yid, text);
  } catch (err) {
    if (statusEl) {
      statusEl.innerHTML = `<span style="color:var(--am)">Direct fetch blocked (${escapeHTML(err.message || 'CORS / authentication required')}). Gradewick does not use third-party proxies to protect your privacy. <a href="${escapeHTML(safeUrl)}" target="_blank" rel="noopener noreferrer" class="mod-url-link">Open this link while signed into Tabula</a> to download the <code>.ics</code> file, then drop it above.</span>`;
    }
  }
}

export function initTimetableView({ onMutate, onNavigateToModule }) {
  _onMutate = onMutate;
  _onNavigateToModule = onNavigateToModule;

  const dropzone = document.getElementById('ttIcsDropzone');
  const fileInput = document.getElementById('ttIcsFileInput');

  dropzone?.addEventListener('click', () => fileInput?.click());
  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleIcsFile(file);
  });
  fileInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleIcsFile(file);
  });

  document.getElementById('ttFetchUrlBtn')?.addEventListener('click', handleDirectUrlImport);

  document.getElementById('ttEventModal')?.addEventListener('click', (e) => {
    if (e.target.closest('#ttevOpenModulesBtn') && _activeEventContext) {
      const ctx = _activeEventContext;
      closeOverlay('ttEventModal');
      _onNavigateToModule?.(ctx.yid, ctx.modId, 'modules');
      return;
    }
    if (e.target.closest('#ttevOpenChecklistBtn') && _activeEventContext) {
      const ctx = _activeEventContext;
      closeOverlay('ttEventModal');
      _onNavigateToModule?.(ctx.yid, ctx.modId, 'checklist');
    }
  });
}
