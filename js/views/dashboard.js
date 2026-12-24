import { APP, isTabVisible } from '../state.js';
import {
  borderlineZone,
  getComponentScore,
  getGradeThresholds,
  getTargetThresholds,
  getThresholdByMin,
  gradeClass,
  gradeColor,
  modEnteredWeight,
  modPartial,
  modTotal,
  moduleWeightStatus,
  nextHigherThreshold,
  overallDegreeMark,
  totalCats,
  yearMark,
  yearProvisionalMark,
} from '../calculations.js';
import { catBadgeHtml, daysUntilDate, escapeHTML, fmtDate, parseDate, roundMark } from '../utils.js';
import { icon } from '../icons.js';
import { WARWICK_EXAM_TIMETABLES_URL, getActiveExamNotification, getDismissedExamNotices } from '../exam-periods.js';
import { getCachedExamTimetable } from '../data.js';
import { inspectYearOfficialExams } from '../exam-parser.js';

function formatMatchedCodes(codes) {
  if (!codes.length) return '';
  if (codes.length <= 4) return codes.join(', ');
  return `${codes.slice(0, 4).join(', ')} +${codes.length - 4} more`;
}

export function buildExamReleaseBanner(yr) {
  const notice = getActiveExamNotification();
  const bundle = getCachedExamTimetable();
  const hasBundle = !!(bundle?.exams && Object.keys(bundle.exams).length > 0);
  const dismissed = new Set(getDismissedExamNotices());

  const bundlePeriodId = bundle?.periodId || '';
  const bundleDismissed = bundlePeriodId ? dismissed.has(bundlePeriodId) : false;

  if (!notice && (!hasBundle || bundleDismissed)) return '';

  const periodId = notice?.period?.id || bundlePeriodId;
  const periodLabel = bundle?.period || notice?.period?.label || 'Warwick Exam';
  const sameBundlePeriod =
    hasBundle &&
    (!notice ||
      bundlePeriodId === notice.period.id ||
      String(bundle.period || '').toLowerCase() === String(notice.period.label || '').toLowerCase());

  const syncInfo = sameBundlePeriod && yr ? inspectYearOfficialExams(yr, bundle) : null;

  let kicker = 'Warwick Exam Timetable Notice';
  let headline = notice?.headline || `${periodLabel} exam timetable available`;
  let detail = notice?.detail || 'Check your exam dates and verify exact room splits & seat numbers on your personalised Warwick timetable.';
  let primaryActionHtml = `
    <button type="button" class="btn btn-primary btn-xs" data-action="open-exam-import-from-banner" data-yid="${escapeHTML(yr?.id || '')}">
      ${icon('upload', 12)} Import exam dates
    </button>`;

  if (syncInfo && syncInfo.pendingCount > 0) {
    const n = syncInfo.pendingCount;
    const codesTxt = formatMatchedCodes(syncInfo.matchedCodes);
    kicker = `Warwick Exam Timetable · ${n} match${n === 1 ? '' : 'es'} found`;
    headline = `Found ${n} matching ${periodLabel} exam${n === 1 ? '' : 's'} for ${yr.label}`;
    detail = `${codesTxt} — auto-fill official dates, start times, and venues into Assessments, then verify your seat number on your personalised timetable.`;
    primaryActionHtml = `
      <button type="button" class="btn btn-primary btn-xs" data-action="autofill-official-exams" data-yid="${escapeHTML(yr?.id || '')}">
        ${icon('calendar', 12)} Auto-fill ${n} exam${n === 1 ? '' : 's'}
      </button>
      <button type="button" class="btn btn-ghost btn-xs" data-action="open-exam-import-from-banner" data-yid="${escapeHTML(yr?.id || '')}">
        ${icon('upload', 12)} Import / paste
      </button>`;
  } else if (syncInfo && syncInfo.filledCount > 0) {
    const n = syncInfo.filledCount;
    const codesTxt = formatMatchedCodes(syncInfo.matchedCodes);
    kicker = 'Warwick Exam Timetable · Auto-filled';
    headline = `Found & auto-filled ${n} ${periodLabel} exam${n === 1 ? '' : 's'} (${codesTxt})`;
    detail = `Official dates, start times, and venues are synced in Assessments. Always verify exact hall splits and seat numbers on your personalised Warwick timetable.`;
    primaryActionHtml = `
      <button type="button" class="btn btn-primary btn-xs" data-action="open-exam-import-from-banner" data-yid="${escapeHTML(yr?.id || '')}">
        ${icon('upload', 12)} Add seat / import
      </button>`;
  } else if (sameBundlePeriod && yr?.modules?.length && notice) {
    detail = `None of your ${yr.label} modules have centrally timetabled ${periodLabel} exams. ${notice.detail}`;
  } else if (!notice) {
    return '';
  }

  return `
    <div class="exam-release-banner" role="status">
      <div class="exam-release-main">
        <div class="exam-release-kicker">
          ${icon('calendar', 13)}
          <span>${escapeHTML(kicker)}</span>
        </div>
        <div class="exam-release-title">${escapeHTML(headline)}</div>
        <div class="exam-release-sub">${escapeHTML(detail)}</div>
      </div>
      <div class="exam-release-actions">
        ${primaryActionHtml}
        <button type="button" class="btn btn-ghost btn-xs" data-action="open-exam-schedule" data-yid="${escapeHTML(yr?.id || '')}">
          2026/27 dates
        </button>
        <a href="${escapeHTML(WARWICK_EXAM_TIMETABLES_URL)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-xs">
          Warwick ${icon('externalLink', 11)}
        </a>
        <button type="button" class="icon-btn exam-release-dismiss" aria-label="Dismiss ${escapeHTML(periodLabel)} exam notice" title="Dismiss for this exam period"
                data-action="dismiss-exam-notice" data-period-id="${escapeHTML(periodId)}">
          ${icon('x', 13)}
        </button>
      </div>
    </div>`;
}

function buildModuleChartSvg(yr, targetMin) {
  const rows = (yr.modules || []).map((m) => {
    const confirmed = modTotal(m, yr.marks);
    const partial = confirmed === null ? modPartial(m, yr.marks) : null;
    const val = confirmed !== null ? confirmed : (partial?.runningAvg ?? null);
    return {
      code: m.code,
      name: m.name,
      val,
      isConfirmed: confirmed !== null,
      cats: m.cats,
    };
  }).filter((r) => r.val !== null);

  if (!rows.length) return '';

  const rowH = 28;
  const topPad = 14;
  const bottomPad = 24;
  const leftW = 86;
  const rightW = 54;
  const chartW = 600;
  const plotW = chartW - leftW - rightW;
  const totalH = topPad + rows.length * rowH + bottomPad;

  const xFor = (pct) => leftW + (Math.max(0, Math.min(100, pct)) / 100) * plotW;

  const gridLines = [0, 40, 50, 60, 70, 100].map((tick) => {
    const x = xFor(tick);
    return `
      <line x1="${x}" y1="${topPad - 4}" x2="${x}" y2="${totalH - bottomPad}" stroke="var(--b1)" stroke-width="1" />
      <text x="${x}" y="${totalH - 6}" text-anchor="middle" class="svg-chart-axis">${tick}%</text>
    `;
  }).join('');

  const targetLine = Number.isFinite(targetMin) && targetMin > 0
    ? `<line x1="${xFor(targetMin)}" y1="${topPad - 6}" x2="${xFor(targetMin)}" y2="${totalH - bottomPad}" stroke="var(--accent-text)" stroke-width="1.5" stroke-dasharray="4 3" />`
    : '';

  const bars = rows.map((r, idx) => {
    const y = topPad + idx * rowH;
    const barW = Math.max(2, (Math.min(100, r.val) / 100) * plotW);
    const fill = gradeColor(r.val);
    const opacity = r.isConfirmed ? '0.9' : '0.45';
    return `
      <g>
        <text x="${leftW - 8}" y="${y + 15}" text-anchor="end" class="svg-chart-label">${escapeHTML(r.code.split('-')[0])}</text>
        <rect x="${leftW}" y="${y + 4}" width="${plotW}" height="14" rx="4" fill="var(--s2)" />
        <rect x="${leftW}" y="${y + 4}" width="${barW}" height="14" rx="4" fill="${fill}" opacity="${opacity}">
          <title>${escapeHTML(r.code)} ${escapeHTML(r.name)}: ${r.val.toFixed(1)}% (${r.isConfirmed ? 'Confirmed' : 'Provisional'})</title>
        </rect>
        <text x="${leftW + plotW + 8}" y="${y + 15}" class="svg-chart-val">${r.val.toFixed(1)}%</text>
      </g>
    `;
  }).join('');

  return `
    <div class="svg-chart-wrap">
      <svg class="svg-chart" viewBox="0 0 ${chartW} ${totalH}" role="img" aria-label="Module marks breakdown bar chart">
        ${gridLines}
        ${bars}
        ${targetLine}
      </svg>
      <div class="svg-chart-legend">
        <span class="svg-legend-item"><span class="svg-legend-swatch" style="background:var(--accent)"></span>Confirmed module</span>
        <span class="svg-legend-item"><span class="svg-legend-swatch" style="background:var(--accent);opacity:0.45"></span>Provisional (in progress)</span>
        ${targetMin ? `<span class="svg-legend-item"><span class="svg-legend-swatch" style="border-top:2px dashed var(--accent-text);height:0;width:14px"></span>Target (${targetMin}%)</span>` : ''}
      </div>
    </div>
  `;
}

function buildDegreeBoundaryCard(yr) {
  const thresholds = getGradeThresholds();
  const overall = overallDegreeMark();

  const renderMarkBlock = (mark, sourceNote) => {
    const rounded = roundMark(mark);
    const col = gradeColor(rounded);
    const cls = gradeClass(rounded);
    const next = nextHigherThreshold(rounded);
    const bl = borderlineZone(rounded);

    let gapText = '';
    if (!thresholds.length) {
      gapText = 'Classification labels are disabled in Settings.';
    } else if (next) {
      gapText = `${next.gap.toFixed(1)} marks below ${next.threshold.label} (${next.threshold.min}%).`;
    } else {
      gapText = `Meeting the ${cls} classification threshold.`;
    }

    const blBadge = bl
      ? `<span class="borderline-pill">Borderline ${escapeHTML(bl.targetLabel)} (${bl.gap.toFixed(1)} below)</span>`
      : '';

    return `<div class="dashboard-card degree-boundary-card">
      <div>
        <div class="dashboard-card-title">${icon('award', 15)} Projected Degree Classification</div>
        <div class="degree-boundary-mark" style="color:${col}">${rounded.toFixed(1)}%</div>
        <div class="degree-boundary-class" style="color:${col}">
          <span>${escapeHTML(thresholds.length ? cls : 'Percentage only')}</span>
          ${blBadge}
        </div>
      </div>
      <div class="degree-boundary-gap">
        <div>${escapeHTML(gapText)}</div>
        ${sourceNote ? `<div class="degree-boundary-sub">${escapeHTML(sourceNote)}</div>` : ''}
      </div>
    </div>`;
  };

  if (overall !== null) {
    return renderMarkBlock(overall, 'Weighted across graded degree years.');
  }

  // Fallback strictly to the currently viewed year (confirmed first, then provisional)
  const currentConfirmed = yearMark(yr);
  if (currentConfirmed !== null) {
    return renderMarkBlock(
      currentConfirmed,
      `Based on ${yr.label} confirmed marks. Set year weightings in All Years for a full degree projection.`
    );
  }

  const currentProv = yearProvisionalMark(yr);
  if (currentProv) {
    return renderMarkBlock(
      currentProv.mark,
      `Provisional average for ${yr.label} (${currentProv.gradedCatsEquiv} graded CATS equivalent).`
    );
  }

  return `<div class="dashboard-card degree-boundary-card">
    <div>
      <div class="dashboard-card-title">${icon('award', 15)} Projected Degree Classification</div>
      <div class="degree-boundary-muted">Enter marks in Modules to calculate your projected classification.</div>
    </div>
  </div>`;
}

function getUpcomingDeadlines(yr, limit = 5) {
  const items = [];
  (yr.modules || []).forEach((mod) => {
    (mod.components || []).forEach((comp) => {
      const d = parseDate(comp.date);
      if (!d) return;
      const du = daysUntilDate(d);
      const sc = getComponentScore(comp, yr.marks);
      const graded = sc.isComplete;
      // Include upcoming deadlines AND overdue ungraded items so nothing gets hidden
      if (du < 0 && graded) return;
      items.push({
        modId: mod.id,
        compId: comp.id,
        modName: mod.name,
        modCode: mod.code,
        compName: comp.name,
        date: d,
        dateRaw: comp.date,
        daysUntil: du,
        category: comp.category || 'Coursework',
        graded,
        mark: sc.hasMark && sc.effectiveMark !== null ? sc.effectiveMark : null,
      });
    });
  });
  return items.sort((a, b) => a.date - b.date).slice(0, limit);
}

function buildUpcomingDeadlinesCard(yr) {
  const items = getUpcomingDeadlines(yr, 5);
  let body = '';
  if (!items.length) {
    body = '<div class="muted-note">No upcoming or overdue deadlines dated in this year.</div>';
  } else {
    body = `<div class="deadline-list">${items.map((item) => {
      let status = '';
      if (item.graded) {
        status = `<span class="badge badge-ok">Graded · ${item.mark.toFixed(1)}%</span>`;
      } else if (item.daysUntil < 0) {
        status = `<span class="badge badge-overdue">Overdue · ${Math.abs(item.daysUntil)}d</span>`;
      } else if (item.daysUntil === 0) {
        status = `<span class="badge badge-overdue">Due today</span>`;
      } else {
        status = `<span class="deadline-date">${fmtDate(item.dateRaw)} (${item.daysUntil}d)</span>`;
      }
      return `<div class="deadline-row ${item.graded ? 'graded' : ''}">
        <div class="deadline-main">
          ${catBadgeHtml(item.category)}
          <div class="deadline-text">
            <div class="deadline-title">${escapeHTML(item.compName)}</div>
            <div class="deadline-module">${escapeHTML(item.modCode)} · ${escapeHTML(item.modName)}</div>
          </div>
        </div>
        ${status}
      </div>`;
    }).join('')}</div>`;
  }

  const viewAllBtn = isTabVisible('assessments')
    ? `<button type="button" class="btn btn-ghost btn-xs" data-action="goto-assessments" data-yid="${escapeHTML(yr.id)}">View all</button>`
    : '';

  return `<div class="dashboard-card">
    <div class="dashboard-card-hdr">
      <div class="dashboard-card-title">${icon('calendar', 15)} Upcoming Deadlines</div>
      ${viewAllBtn}
    </div>
    ${body}
  </div>`;
}

function buildDashboardTargetsCard(yr) {
  const thresholds = getTargetThresholds();
  if (!thresholds.length) return '';
  const visible = APP.settings.showGradeTargets !== false;
  let selected = APP.settings.dashboardTargetGrade || thresholds[0].min;
  if (!thresholds.some((t) => Number(t.min) === Number(selected))) selected = thresholds[0].min;
  const target = getThresholdByMin(selected) || thresholds[0];

  const buttons = thresholds.map((t) => `
    <button type="button" class="target-choice-btn ${Number(selected) === Number(t.min) ? 'active' : ''}"
            data-action="set-dashboard-target" data-min="${t.min}">
      ${escapeHTML(t.label)} (${t.min}%+)
    </button>`).join('');

  let rows = '';
  if (visible) {
    const modules = (yr.modules || []).filter((mod) => {
      const status = moduleWeightStatus(mod);
      if (!status.isValid) return false;
      const entered = modEnteredWeight(mod, yr.marks);
      return entered > 0 && entered < 100;
    });

    if (!modules.length) {
      rows = '<div class="muted-note">Enter at least one mark in an in-progress module to calculate required remaining marks.</div>';
    } else {
      rows = modules.map((mod) => {
        const enteredWeight = modEnteredWeight(mod, yr.marks);
        const partial = modPartial(mod, yr.marks);
        const earned = partial ? partial.earnedPoints : 0;
        const remainingWeight = roundMark(100 - enteredWeight);
        const neededMark = (target.min - earned) / (remainingWeight / 100);

        let copy = '';
        let cls = '';
        if (neededMark <= 0) {
          cls = 'is-reached';
          copy = `Target already secured for <strong>${escapeHTML(target.label)}</strong>.`;
        } else if (neededMark > 100) {
          cls = 'is-impossible';
          copy = `Requires <strong>${neededMark.toFixed(1)}%</strong> on the remaining <strong>${remainingWeight}%</strong> — <strong>not achievable</strong> from current marks.`;
        } else {
          copy = `Need <strong>${neededMark.toFixed(1)}%</strong> across the remaining <strong>${remainingWeight}%</strong> to reach <strong>${escapeHTML(target.label)}</strong>.`;
        }

        return `<div class="grade-target-row">
          <div>
            <div class="grade-target-mod">${escapeHTML(mod.code)} · ${escapeHTML(mod.name)}</div>
            <div class="grade-target-copy ${cls}">${copy}</div>
          </div>
          <div class="grade-target-meta">${enteredWeight}% graded</div>
        </div>`;
      }).join('');
    }
  }

  return `<div class="dashboard-card dashboard-targets-card">
    <div class="toggle-row">
      <div>
        <div class="dashboard-card-title" style="margin-bottom:2px">${icon('target', 15)} Required Remaining Marks</div>
        <div class="toggle-sub">Average needed on ungraded assessments per module</div>
      </div>
      <label class="toggle-switch">
        <input type="checkbox" data-action="toggle-dashboard-targets" ${visible ? 'checked' : ''} aria-label="Show required remaining marks" />
        <span class="toggle-track"></span>
      </label>
    </div>
    ${visible ? `<div class="target-btn-row">${buttons}</div>${rows}` : ''}
  </div>`;
}

export function buildDashboard(yr) {
  if (!yr || !yr.modules || !yr.modules.length) {
    return `
      <div class="empty-state-card">
        <div class="empty-state-icon">${icon('graduationCap', 22)}</div>
        <div class="empty-state-title">No modules in ${escapeHTML(yr?.label || 'this year')} yet</div>
        <div class="empty-state-sub">Import your Warwick degree structure or search the module catalogue to start tracking grades.</div>
        <div class="btn-row" style="justify-content:center">
          <button type="button" class="btn btn-primary" data-action="open-add-module" data-yid="${escapeHTML(yr?.id || '')}">${icon('plus', 14)} Add a module</button>
          <button type="button" class="btn btn-ghost" data-action="open-onboarding">${icon('graduationCap', 14)} Course Setup</button>
        </div>
      </div>`;
  }

  const confirmed = yearMark(yr);
  const provisional = yearProvisionalMark(yr);
  const totalYearCats = totalCats(yr);
  const completedCats = yr.modules.reduce((s, m) => s + (modTotal(m, yr.marks) !== null ? (Number(m.cats) || 0) : 0), 0);
  const catsPct = totalYearCats > 0 ? Math.min(100, Math.round((completedCats / totalYearCats) * 100)) : 0;

  let scoresHtml = '';
  if (confirmed !== null) {
    scoresHtml += `
      <div class="yr-score-block">
        <div class="yr-score-sublabel">Confirmed average</div>
        <div class="yr-score-inline">
          <div class="yr-grade-num" style="color:${gradeColor(confirmed)}">${confirmed.toFixed(1)}%</div>
          <div class="yr-grade-cls" style="color:${gradeColor(confirmed)}">${escapeHTML(gradeClass(confirmed))}</div>
        </div>
      </div>`;
  }
  if (provisional && (confirmed === null || provisional.hasPartial)) {
    const isPrimary = confirmed === null;
    scoresHtml += `
      <div class="yr-score-block">
        <div class="yr-score-sublabel">Provisional running average</div>
        <div class="yr-score-inline">
          <div class="yr-grade-num ${isPrimary ? '' : 'yr-grade-num-sm'}" style="color:${gradeColor(provisional.mark)}">${provisional.mark.toFixed(1)}%</div>
          <div class="yr-grade-cls" style="color:${gradeColor(provisional.mark)}">${escapeHTML(gradeClass(provisional.mark))}</div>
        </div>
      </div>`;
  }
  if (!scoresHtml) {
    scoresHtml = `
      <div class="yr-score-block">
        <div class="yr-score-inline">
          <div class="yr-grade-num" style="color:var(--tx4)">—</div>
          <div class="yr-grade-cls" style="color:var(--tx4)">No marks entered</div>
        </div>
      </div>`;
  }

  const pills = yr.modules.map((m) => {
    const ws = moduleWeightStatus(m);
    const t = modTotal(m, yr.marks);
    const p = modPartial(m, yr.marks);
    if (ws.hasComponents && !ws.isValid) {
      return `<span class="yr-pill yr-pill-warn" title="Component weights total ${ws.totalWeight}% instead of 100%">${escapeHTML(m.code)} · ${ws.totalWeight}% wt</span>`;
    }
    let valHtml = '<span style="color:var(--tx4)">—</span>';
    if (t !== null) valHtml = `<span class="ps">${t.toFixed(1)}%</span>`;
    else if (p && p.runningAvg !== null) valHtml = `<span>${p.runningAvg.toFixed(1)}% (${p.enteredWeight}%)</span>`;
    return `<span class="yr-pill">${escapeHTML(m.code)} ${valHtml}</span>`;
  }).join('');

  const targetMin = APP.settings.dashboardTargetGrade || getTargetThresholds()[0]?.min || 70;
  const chartSvg = buildModuleChartSvg(yr, targetMin);

  const yearOverviewCard = `
    <div class="year-overview">
      <div class="year-overview-kicker">${escapeHTML(yr.label)} ${yr.acyr ? `· ${escapeHTML(yr.acyr)}` : ''}</div>
      <div class="year-overview-scores">${scoresHtml}</div>
      <div class="cats-bar-wrap">
        <div class="cats-bar-hdr">
          <span>Confirmed CATS progress</span>
          <span>${completedCats} / ${totalYearCats} CATS (${catsPct}%)</span>
        </div>
        <div class="cats-bar-track"><div class="cats-bar-fill" style="width:${catsPct}%"></div></div>
      </div>
      <div class="yr-pills">${pills}</div>
    </div>`;

  const chartCard = chartSvg
    ? `<div class="dashboard-card">
        <div class="dashboard-card-title">${icon('barChart', 15)} Module Breakdown</div>
        ${chartSvg}
      </div>`
    : '';

  return (
    buildDegreeBoundaryCard(yr) +
    yearOverviewCard +
    chartCard +
    buildUpcomingDeadlinesCard(yr) +
    buildDashboardTargetsCard(yr)
  );
}
