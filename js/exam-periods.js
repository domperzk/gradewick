// Official University of Warwick 2026/27 centrally timetabled examination periods & publication dates
// Source: https://warwick.ac.uk/services/academicoffice/modules_marks_assessments/students/examination_dates/

export const WARWICK_EXAM_DATES_URL =
  'https://warwick.ac.uk/services/academicoffice/modules_marks_assessments/students/examination_dates/';

export const WARWICK_EXAM_TIMETABLES_URL =
  'https://warwick.ac.uk/services/academicoffice/modules_marks_assessments/timetables/';

export const EXAM_NOTICE_DISMISS_KEY = 'gradewick_dismissed_exam_notices_v1';

export const EXAM_PERIODS_2026_27 = [
  {
    id: 'dec-2026',
    label: 'December 2026',
    types: 'In-person and online',
    timetableRelease: '2026-11-16',
    timetableReleaseLabel: 'w/c 16 Nov 2026',
    personalisedRelease: '2026-11-23',
    personalisedReleaseLabel: 'w/c 23 Nov 2026',
    examStart: '2026-12-14',
    examEnd: '2026-12-18',
    examDatesLabel: 'Mon 14 Dec – Fri 18 Dec 2026',
    note: '',
    bannerPriority: 2,
  },
  {
    id: 'jan-2027',
    label: 'January 2027',
    types: 'In-person and online',
    timetableRelease: '2026-11-30',
    timetableReleaseLabel: 'w/c 30 Nov 2026',
    personalisedRelease: '2026-12-07',
    personalisedReleaseLabel: 'w/c 7 Dec 2026',
    examStart: '2027-01-11',
    examEnd: '2027-01-15',
    examDatesLabel: 'Mon 11 Jan – Fri 15 Jan 2027',
    note: '',
    bannerPriority: 1,
  },
  {
    id: 'mar-2027',
    label: 'March 2027',
    types: 'In-person and online',
    timetableRelease: '2027-01-11',
    timetableReleaseLabel: 'w/c 11 Jan 2027',
    personalisedRelease: '2027-01-18',
    personalisedReleaseLabel: 'w/c 18 Jan 2027',
    examStart: '2027-03-08',
    examEnd: '2027-03-19',
    examDatesLabel: 'Mon 8 Mar – Fri 19 Mar 2027',
    note: '',
    bannerPriority: 2,
  },
  {
    id: 'apr-2027',
    label: 'April 2027',
    types: 'In-person and online',
    timetableRelease: '2027-03-15',
    timetableReleaseLabel: 'w/c 15 Mar 2027',
    personalisedRelease: '2027-03-22',
    personalisedReleaseLabel: 'w/c 22 Mar 2027',
    examStart: '2027-04-26',
    examEnd: '2027-05-07',
    examDatesLabel: 'Mon 26 Apr – Fri 7 May 2027',
    note: 'Excludes Mon 3 May 2027 (Early May bank holiday).',
    bannerPriority: 2,
  },
  {
    id: 'may-2027',
    label: 'May 2027',
    types: 'In-person and online',
    timetableRelease: '2027-04-12',
    timetableReleaseLabel: 'w/c 12 Apr 2027',
    personalisedRelease: '2027-04-19',
    personalisedReleaseLabel: 'w/c 19 Apr 2027',
    examStart: '2027-05-10',
    examEnd: '2027-05-14',
    examDatesLabel: 'Mon 10 May – Fri 14 May 2027',
    note: '',
    bannerPriority: 3,
  },
  {
    id: 'summer-2027',
    label: 'Summer 2027',
    types: 'In-person and online',
    timetableRelease: '2027-04-12',
    timetableReleaseLabel: 'w/c 12 Apr 2027',
    personalisedRelease: '2027-04-19',
    personalisedReleaseLabel: 'w/c 19 Apr 2027',
    examStart: '2027-05-17',
    examEnd: '2027-06-24',
    examDatesLabel: 'Mon 17 May – Thu 24 Jun 2027',
    note: 'Excludes Mon 31 May 2027 (Spring bank holiday).',
    bannerPriority: 1,
  },
  {
    id: 'summer-da-2027',
    label: 'Summer Degree Apprenticeship 2027',
    types: 'In-person and online',
    timetableRelease: '2027-04-12',
    timetableReleaseLabel: 'w/c 12 Apr 2027',
    personalisedRelease: '2027-04-19',
    personalisedReleaseLabel: 'w/c 19 Apr 2027',
    examStart: '2027-06-28',
    examEnd: '2027-07-02',
    examDatesLabel: 'Mon 28 Jun – Fri 2 Jul 2027',
    note: '',
    bannerPriority: 4,
  },
  {
    id: 'resits-2027',
    label: 'Resits and Deferrals 2027',
    types: 'In-person and online',
    timetableRelease: '2027-08-02',
    timetableReleaseLabel: 'w/c 2 Aug 2027',
    personalisedRelease: '2027-08-02',
    personalisedReleaseLabel: 'w/c 2 Aug 2027',
    examStart: '2027-08-24',
    examEnd: '2027-09-08',
    examDatesLabel: 'Tue 24 Aug – Wed 8 Sep 2027',
    note: '',
    bannerPriority: 1,
  },
];

function toIsoDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function findExamPeriod(idOrLabel) {
  const needle = String(idOrLabel || '').trim().toLowerCase();
  if (!needle) return null;
  return (
    EXAM_PERIODS_2026_27.find((p) => p.id.toLowerCase() === needle) ||
    EXAM_PERIODS_2026_27.find((p) => p.label.toLowerCase() === needle) ||
    EXAM_PERIODS_2026_27.find((p) => p.label.toLowerCase().includes(needle)) ||
    null
  );
}

export function getDismissedExamNotices() {
  try {
    const raw = localStorage.getItem(EXAM_NOTICE_DISMISS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function dismissExamNotice(periodId) {
  if (!periodId) return;
  try {
    const current = new Set(getDismissedExamNotices());
    current.add(periodId);
    localStorage.setItem(EXAM_NOTICE_DISMISS_KEY, JSON.stringify([...current]));
  } catch { /* ignore */ }
}

export function undismissExamNotice(periodId) {
  if (!periodId) return;
  try {
    const current = new Set(getDismissedExamNotices());
    if (!current.has(periodId)) return;
    current.delete(periodId);
    localStorage.setItem(EXAM_NOTICE_DISMISS_KEY, JSON.stringify([...current]));
  } catch { /* ignore */ }
}

/**
 * Return the most relevant active exam timetable release notification for `now`,
 * or null if outside all publication/exam windows or already dismissed.
 */
export function getActiveExamNotification(now = new Date(), dismissedIds = null) {
  const todayIso = toIsoDate(now);
  const dismissed = new Set(Array.isArray(dismissedIds) ? dismissedIds : getDismissedExamNotices());

  const active = EXAM_PERIODS_2026_27.filter(
    (p) => !dismissed.has(p.id) && todayIso >= p.timetableRelease && todayIso <= p.examEnd
  );

  if (!active.length) return null;

  // Prefer higher-priority student periods (e.g. Summer 2027 over Summer DA when released on the same Monday),
  // then the soonest upcoming exam window.
  active.sort((a, b) => a.bannerPriority - b.bannerPriority || a.examStart.localeCompare(b.examStart));
  const period = active[0];

  let phase = 'general';
  let headline = `${period.label} exam timetable is out (${period.timetableReleaseLabel})`;
  let detail = `Personalised timetables with seat numbers come out ${period.personalisedReleaseLabel}. Exams run ${period.examDatesLabel}.`;

  if (todayIso >= period.examStart) {
    phase = 'ongoing';
    headline = `${period.label} exams are underway (${period.examDatesLabel})`;
    detail = 'Check your start times, rooms and seat numbers on your personalised Warwick timetable.';
  } else if (todayIso >= period.personalisedRelease) {
    phase = 'personalised';
    headline = `${period.label} personalised timetables are out (${period.personalisedReleaseLabel})`;
    detail = `Exams run ${period.examDatesLabel}. Add your room and seat numbers in Assessments.`;
  }

  return {
    period,
    phase,
    headline,
    detail,
  };
}

/**
 * Determine status badge for each period in the 2026/27 Exam Dates reference list.
 */
export function getExamPeriodStatus(period, now = new Date()) {
  const todayIso = toIsoDate(now);
  if (todayIso > period.examEnd) return { key: 'past', label: 'Completed' };
  if (todayIso >= period.examStart) return { key: 'ongoing', label: 'In progress' };
  if (todayIso >= period.personalisedRelease) return { key: 'personalised', label: 'Personalised out' };
  if (todayIso >= period.timetableRelease) return { key: 'released', label: 'Timetable out' };
  return { key: 'upcoming', label: 'Upcoming' };
}
