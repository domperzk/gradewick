import { APP } from '../state.js';
import {
  borderlineZone,
  getTargetThresholds,
  gradeClass,
  gradeColor,
  gradedDegreeWeighting,
  modPartial,
  modTotal,
  overallDegreeMark,
  totalCats,
  yearMark,
  yearProvisionalMark,
} from '../calculations.js';
import { escapeHTML, roundMark } from '../utils.js';
import { icon } from '../icons.js';

function buildOverviewYearsChart(targetMin) {
  const rows = APP.years.map((yr) => {
    const confirmed = yearMark(yr);
    const prov = confirmed === null ? yearProvisionalMark(yr) : null;
    const val = confirmed !== null ? confirmed : (prov?.mark ?? null);
    return { label: yr.label, weight: yr.weighting || 0, val, isConfirmed: confirmed !== null };
  }).filter((r) => r.val !== null);

  if (!rows.length) return '';

  const rowH = 30;
  const topPad = 14;
  const bottomPad = 24;
  const leftW = 110;
  const rightW = 54;
  const chartW = 600;
  const plotW = chartW - leftW - rightW;
  const totalH = topPad + rows.length * rowH + bottomPad;
  const xFor = (pct) => leftW + (Math.max(0, Math.min(100, pct)) / 100) * plotW;

  const grid = [0, 40, 50, 60, 70, 100].map((t) => `
    <line x1="${xFor(t)}" y1="${topPad - 4}" x2="${xFor(t)}" y2="${totalH - bottomPad}" stroke="var(--b1)" stroke-width="1" />
    <text x="${xFor(t)}" y="${totalH - 6}" text-anchor="middle" class="svg-chart-axis">${t}%</text>
  `).join('');

  const targetLine = targetMin
    ? `<line x1="${xFor(targetMin)}" y1="${topPad - 6}" x2="${xFor(targetMin)}" y2="${totalH - bottomPad}" stroke="var(--accent-text)" stroke-width="1.5" stroke-dasharray="4 3" />`
    : '';

  const bars = rows.map((r, i) => {
    const y = topPad + i * rowH;
    const w = Math.max(2, (Math.min(100, r.val) / 100) * plotW);
    const fill = gradeColor(r.val);
    return `<g>
      <text x="${leftW - 8}" y="${y + 15}" text-anchor="end" class="svg-chart-label">${escapeHTML(r.label)}${r.weight ? ` (${r.weight}%)` : ''}</text>
      <rect x="${leftW}" y="${y + 4}" width="${plotW}" height="15" rx="4" fill="var(--s2)" />
      <rect x="${leftW}" y="${y + 4}" width="${w}" height="15" rx="4" fill="${fill}" opacity="${r.isConfirmed ? '0.9' : '0.45'}" />
      <text x="${leftW + plotW + 8}" y="${y + 15}" class="svg-chart-val">${r.val.toFixed(1)}%</text>
    </g>`;
  }).join('');

  return `<div class="dashboard-card">
    <div class="dashboard-card-title">${icon('barChart', 15)} Year Averages</div>
    <div class="svg-chart-wrap">
      <svg class="svg-chart" viewBox="0 0 ${chartW} ${totalH}" role="img" aria-label="Year averages bar chart">
        ${grid}${bars}${targetLine}
      </svg>
    </div>
  </div>`;
}

function buildOverviewTargetPlanner() {
  const targets = getTargetThresholds();
  const totalW = APP.years.reduce((s, y) => s + (Number(y.weighting) || 0), 0);
  if (!totalW || !targets.length) return '';

  let sel = APP.overviewTargetGrade !== undefined ? APP.overviewTargetGrade : targets[0].min;
  if (!targets.some((t) => Number(t.min) === Number(sel))) sel = targets[0].min;
  const targetObj = targets.find((t) => Number(t.min) === Number(sel)) || targets[0];

  let knownSum = 0;
  let unknownW = 0;
  APP.years.forEach((yr) => {
    const w = Number(yr.weighting) || 0;
    if (!w) return;
    const ym = yearMark(yr);
    if (ym !== null) knownSum += ym * w;
    else unknownW += w;
  });

  const targetBtns = targets.map((t) => `
    <button type="button" class="ov-target-btn ${Number(sel) === Number(t.min) ? 'active' : ''}"
            data-action="set-overview-target" data-min="${t.min}">
      ${escapeHTML(t.label)} (${t.min}%+)
    </button>
  `).join('');

  let resultHtml = '';
  if (unknownW === 0) {
    const overall = overallDegreeMark();
    if (overall !== null) {
      const achieved = roundMark(overall) >= sel;
      resultHtml = achieved
        ? `<div class="ov-target-result ov-target-ok">Target achieved. Current weighted degree average is <strong>${overall.toFixed(1)}%</strong>.</div>`
        : `<div class="ov-target-result ov-target-warn">Target not met with current marks. Current weighted degree average is <strong>${overall.toFixed(1)}%</strong>.</div>`;
    } else {
      resultHtml = '<div class="ov-target-result">Enter marks in your modules to calculate your degree target.</div>';
    }
  } else {
    const needed = (sel * totalW - knownSum) / unknownW;
    if (needed <= 0) {
      resultHtml = `<div class="ov-target-result ov-target-ok">You have already secured enough marks for a <strong>${escapeHTML(targetObj.label)}</strong>.</div>`;
    } else if (needed > 100) {
      resultHtml = `<div class="ov-target-result ov-target-warn">A <strong>${escapeHTML(targetObj.label)}</strong> is not achievable from current confirmed marks in graded years (would require ${needed.toFixed(1)}%).</div>`;
    } else {
      const breakdown = APP.years.filter((yr) => (Number(yr.weighting) || 0) > 0 && yearMark(yr) === null)
        .map((yr) => `
          <div class="ov-target-yr-row">
            <span class="ov-target-yr-lbl">${escapeHTML(yr.label)} (${yr.weighting}% weight)</span>
            <span class="ov-target-yr-val" style="color:${gradeColor(needed)}">${needed.toFixed(1)}% average needed</span>
          </div>
        `).join('');
      resultHtml = `<div class="ov-target-result">
        To achieve <strong>${escapeHTML(targetObj.label)} (${sel}%+)</strong>, your remaining weighted years need:
        <div class="ov-target-breakdown">${breakdown}</div>
      </div>`;
    }
  }

  return `<div class="ov-target-planner">
    <div class="ov-section-title">${icon('target', 15)} Degree Target Planner</div>
    <div class="ov-section-sub">Choose a target classification to calculate the average needed in remaining ungraded years.</div>
    <div class="ov-target-btns">${targetBtns}</div>
    ${resultHtml}
  </div>`;
}

export function buildOverview() {
  const totalW = APP.years.reduce((s, y) => s + (Number(y.weighting) || 0), 0);
  const hasWeightings = totalW > 0;
  const confirmedOverall = overallDegreeMark({ includeProvisional: false });
  const provisionalOverall = confirmedOverall === null ? overallDegreeMark({ includeProvisional: true }) : null;
  const displayMark = confirmedOverall ?? provisionalOverall;
  const gradedW = gradedDegreeWeighting({ includeProvisional: confirmedOverall === null });

  let overallHtml = '';
  if (hasWeightings) {
    const rounded = roundMark(displayMark);
    const col = rounded !== null ? gradeColor(rounded) : 'var(--tx4)';
    const cls = rounded !== null ? gradeClass(rounded) : '';
    const bl = rounded !== null ? borderlineZone(rounded) : null;
    const subText = rounded !== null
      ? `${confirmedOverall === null ? 'Provisional · ' : ''}Weighted across ${gradedW}% graded of ${totalW}% total degree weighting`
      : `${totalW}% total degree weighting assigned · enter marks to see projection`;

    overallHtml = `
      <div class="ov-overall-card">
        <div class="ov-overall-label">Projected Degree Classification</div>
        <div class="ov-overall-row">
          <div class="ov-overall-mark" style="color:${col}">${rounded !== null ? `${rounded.toFixed(1)}%` : '—'}</div>
          ${cls ? `<div class="ov-overall-cls" style="color:${col}">${escapeHTML(cls)}</div>` : ''}
          ${bl ? `<span class="borderline-pill">Borderline ${escapeHTML(bl.targetLabel)} (${bl.gap.toFixed(1)} below)</span>` : ''}
        </div>
        <div class="ov-overall-sub">${escapeHTML(subText)}</div>
      </div>`;
  } else {
    overallHtml = `
      <div class="ov-overall-card ov-overall-muted">
        <div class="ov-overall-label">Projected Degree Classification</div>
        <div class="ov-overall-mark" style="color:var(--tx4)">—</div>
        <div class="ov-overall-sub">Assign year weightings below (or edit any year in the sidebar) to calculate your degree average.</div>
      </div>`;
  }

  const targetMin = APP.overviewTargetGrade || getTargetThresholds()[0]?.min || 70;
  const chartHtml = buildOverviewYearsChart(targetMin);

  const yearCards = APP.years.map((yr) => {
    const ym = yearMark(yr);
    const prov = ym === null ? yearProvisionalMark(yr) : null;
    const shownMark = ym ?? prov?.mark ?? null;
    const totalMods = yr.modules.length;
    const completedMods = yr.modules.filter((m) => modTotal(m, yr.marks) !== null).length;
    const completedCats = yr.modules.reduce((s, m) => s + (modTotal(m, yr.marks) !== null ? (Number(m.cats) || 0) : 0), 0);
    const totalCatsYr = totalCats(yr);
    const wt = Number(yr.weighting) || 0;

    const col = shownMark !== null ? gradeColor(shownMark) : 'var(--tx4)';
    const cls = shownMark !== null ? gradeClass(shownMark) : '';

    const pills = yr.modules.map((m) => {
      const t = modTotal(m, yr.marks);
      const p = modPartial(m, yr.marks);
      const val = t !== null
        ? `<span class="ps">${t.toFixed(1)}%</span>`
        : p && p.runningAvg !== null
          ? `<span>${p.runningAvg.toFixed(1)}%</span>`
          : '<span style="color:var(--tx4)">—</span>';
      return `<span class="yr-pill">${escapeHTML(m.code)} ${val}</span>`;
    }).join('');

    const wtLabel = wt ? `${wt}% weight` : 'Set weight';
    const wtCls = wt ? 'ov-yr-card-wt ov-wt-set' : 'ov-yr-card-wt';

    return `
      <div class="ov-yr-card">
        <div class="ov-yr-card-hdr">
          <button type="button" class="ov-yr-open-btn" data-action="switch-year" data-yid="${escapeHTML(yr.id)}">
            ${escapeHTML(yr.label)}${yr.acyr ? `<span class="ov-yr-acyr">${escapeHTML(yr.acyr)}</span>` : ''}
          </button>
          <span id="ov-wt-slot-${escapeHTML(yr.id)}">
            <button type="button" class="${wtCls}" data-action="ov-edit-weight" data-yid="${escapeHTML(yr.id)}" title="Edit degree weighting">
              ${escapeHTML(wtLabel)} ${icon('edit', 11)}
            </button>
          </span>
        </div>
        <div class="ov-yr-card-mark" style="color:${col}">
          ${shownMark !== null ? `${shownMark.toFixed(1)}%` : '—'}
          ${cls ? `<span class="ov-yr-card-cls">${escapeHTML(cls)}${ym === null && prov ? ' (provisional)' : ''}</span>` : ''}
        </div>
        <div class="ov-yr-card-meta">${completedMods} / ${totalMods} modules · ${completedCats} / ${totalCatsYr} CATS</div>
        <div class="yr-pills">${pills || '<span class="muted-note">No modules</span>'}</div>
      </div>`;
  }).join('');

  return overallHtml + buildOverviewTargetPlanner() + chartHtml + `<div class="ov-yr-grid">${yearCards}</div>`;
}
