import { APP, getYear, persist } from '../state.js';
import {
  getComponentSimState,
  getFutureModuleGrade,
  getSimulatedDegreeAverage,
  getSimulatedYearAverage,
  getTargetThresholds,
  getThresholdByMin,
  getWeightedComponents,
  gradeClass,
  gradeColor,
  modEnteredWeight,
  modTotal,
  normaliseSimGrade,
  solveModuleForTarget,
  solveYearForTarget,
  yearMark,
} from '../calculations.js';
import { catBadgeHtml, escapeHTML, roundMark } from '../utils.js';
import { icon } from '../icons.js';
import { confirmDialog } from '../ui/modal.js';
import { showToast } from '../ui/toast.js';

export function buildSimulator(yr) {
  if (!yr.futureModuleGrades) yr.futureModuleGrades = {};
  if (!yr.futureComponentGrades) yr.futureComponentGrades = {};

  if (!yr.modules || !yr.modules.length) {
    return `<div class="empty-state-card">
      <div class="empty-state-icon">${icon('target', 22)}</div>
      <div class="empty-state-title">No modules to simulate</div>
      <div class="empty-state-sub">Add modules and assessment components first to model what-if scenarios and solve for degree targets.</div>
      <button type="button" class="btn btn-primary" data-action="open-add-module" data-yid="${escapeHTML(yr.id)}">${icon('plus', 14)} Add module</button>
    </div>`;
  }

  const targets = getTargetThresholds();
  const totalW = APP.years.reduce((s, y) => s + (Number(y.weighting) || 0), 0);
  let selTarget = APP.overviewTargetGrade !== undefined ? APP.overviewTargetGrade : (targets[0]?.min || 70);
  if (targets.length && !targets.some((t) => Number(t.min) === Number(selTarget))) {
    selTarget = targets[0].min;
  }
  const targetObj = getThresholdByMin(selTarget) || { label: `${selTarget}%`, min: selTarget };

  const simYearAvg = getSimulatedYearAverage(yr);
  const simDegAvg = totalW > 0 ? getSimulatedDegreeAverage(yr) : null;

  // Degree Target Planner — accurately accounts for locked marks & completed current year
  let targetSection = '';
  let requiredYearMarkForDegree = selTarget;
  if (totalW > 0 && targets.length) {
    let otherKnownSum = 0;
    let remainingW = 0;
    const currentConfirmed = yearMark(yr);
    const currentW = Number(yr.weighting) || 0;

    APP.years.forEach((y) => {
      const w = Number(y.weighting) || 0;
      if (!w) return;
      const ym = yearMark(y);
      if (ym !== null) otherKnownSum += ym * w;
      else remainingW += w;
    });

    const targetBtns = targets.map((t) => `
      <button type="button" class="ov-target-btn ${Number(selTarget) === Number(t.min) ? 'active' : ''}"
              data-action="sim-set-target" data-yid="${escapeHTML(yr.id)}" data-min="${t.min}">
        ${escapeHTML(t.label)} (${t.min}%+)
      </button>
    `).join('');

    let needHtml = '';
    if (remainingW === 0) {
      const finalAvg = otherKnownSum / totalW;
      const met = roundMark(finalAvg) >= selTarget;
      needHtml = met
        ? `<div class="ov-target-result ov-target-ok">All weighted years are confirmed. Degree average is <strong>${finalAvg.toFixed(1)}%</strong> (${escapeHTML(gradeClass(finalAvg))}).</div>`
        : `<div class="ov-target-result ov-target-warn">All weighted years are confirmed at <strong>${finalAvg.toFixed(1)}%</strong>, below ${escapeHTML(targetObj.label)}.</div>`;
    } else if (currentW === 0) {
      needHtml = `<div class="ov-target-result">${escapeHTML(yr.label)} currently has 0% degree weighting. You can still simulate modules below for your year average.</div>`;
    } else if (currentConfirmed !== null) {
      const neededOther = (selTarget * totalW - otherKnownSum) / remainingW;
      needHtml = `<div class="ov-target-result">${escapeHTML(yr.label)} is already 100% confirmed at <strong>${currentConfirmed.toFixed(1)}%</strong>. Remaining ungraded weighted years need <strong>${neededOther.toFixed(1)}%</strong> for ${escapeHTML(targetObj.label)}.</div>`;
    } else {
      const neededAvg = (selTarget * totalW - otherKnownSum) / remainingW;
      requiredYearMarkForDegree = neededAvg;
      if (neededAvg <= 0) {
        needHtml = `<div class="ov-target-result ov-target-ok">You have already secured enough marks for <strong>${escapeHTML(targetObj.label)}</strong>.</div>`;
      } else if (neededAvg > 100) {
        needHtml = `<div class="ov-target-result ov-target-warn"><strong>${escapeHTML(targetObj.label)}</strong> is not achievable from confirmed marks in other years (requires ${neededAvg.toFixed(1)}%).</div>`;
      } else {
        needHtml = `<div class="ov-target-result">To reach <strong>${escapeHTML(targetObj.label)} (${selTarget}%+)</strong> overall, ${escapeHTML(yr.label)} and remaining ungraded weighted years need an average of <strong style="color:${gradeColor(neededAvg)}">${neededAvg.toFixed(1)}%</strong>.</div>`;
      }
    }

    targetSection = `
      <div class="ov-target-planner">
        <div class="ov-section-title">${icon('target', 15)} Degree Target</div>
        <div class="ov-section-sub">Select a classification target, then drag sliders below or click Solve to auto-fill remaining assessments.</div>
        <div class="ov-target-btns">${targetBtns}</div>
        ${needHtml}
      </div>`;
  }

  // Live Summary + Solve for Target toolbar
  const liveToolbar = `
    <div class="sim-toolbar">
      <div class="sim-live-summary">
        <div class="sim-live-item">
          <span class="sim-live-lbl">Projected ${escapeHTML(yr.label)}</span>
          <span class="sim-live-val" id="sim-live-yr-${escapeHTML(yr.id)}" style="color:${simYearAvg !== null ? gradeColor(simYearAvg) : 'var(--tx3)'}">
            ${simYearAvg !== null ? `${simYearAvg.toFixed(1)}% · ${escapeHTML(gradeClass(simYearAvg))}` : '—'}
          </span>
        </div>
        ${simDegAvg !== null ? `
        <div class="sim-live-item">
          <span class="sim-live-lbl">Projected Degree</span>
          <span class="sim-live-val" id="sim-live-deg-${escapeHTML(yr.id)}" style="color:${gradeColor(simDegAvg)}">
            ${simDegAvg.toFixed(1)}% · ${escapeHTML(gradeClass(simDegAvg))}
          </span>
        </div>` : ''}
      </div>
      <div class="btn-row">
        <button type="button" class="btn btn-primary btn-sm"
                data-action="sim-solve-year" data-yid="${escapeHTML(yr.id)}" data-target="${Number.isFinite(requiredYearMarkForDegree) ? requiredYearMarkForDegree : selTarget}">
          ${icon('target', 13)} Solve year for ${escapeHTML(targetObj.label)}
        </button>
      </div>
    </div>`;

  const cardsHtml = yr.modules.map((mod) => {
    const projected = getFutureModuleGrade(yr, mod);
    const realTotal = modTotal(mod, yr.marks);
    const ew = modEnteredWeight(mod, yr.marks);
    const weightedComps = getWeightedComponents(mod);
    const unlockedComps = weightedComps.filter((c) => getComponentSimState(yr, mod, c).source !== 'locked');

    const lockSummary = realTotal !== null
      ? 'All assessments locked from Modules'
      : ew > 0
        ? `${ew}% locked · ${roundMark(100 - ew)}% simulated`
        : 'All assessments simulated';

    const unlockedAvg = unlockedComps.length
      ? roundMark(unlockedComps.reduce((s, c) => s + getComponentSimState(yr, mod, c).value, 0) / unlockedComps.length)
      : roundMark(projected);

    const compRows = weightedComps.map((c) => {
      const st = getComponentSimState(yr, mod, c);
      const isLocked = st.source === 'locked';
      const contrib = (st.value * c.weight) / 100;

      const sourceTag = isLocked
        ? '<span class="fut-lock-badge">Locked</span>'
        : st.source === 'simulated'
          ? '<span class="fut-edited-tag">Simulated</span>'
          : '<span class="fut-baseline-tag">Default</span>';

      const controls = isLocked
        ? `<div class="mono" style="font-weight:600;color:${gradeColor(st.value)}">${st.value.toFixed(1)}% (Modules)</div><div></div>`
        : `<div class="fut-slider-wrap">
            <input type="range" class="fut-slider" min="0" max="100" step="0.5" value="${st.value.toFixed(1)}"
                   aria-label="Simulated mark slider for ${escapeHTML(c.name)}"
                   data-action="sim-comp-slider" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-cid="${escapeHTML(c.id)}" />
          </div>
          <input id="futcomp-${escapeHTML(yr.id)}-${escapeHTML(mod.id)}-${escapeHTML(c.id)}"
                 class="inp inp-num" type="number" inputmode="decimal" min="0" max="100" step="0.1" value="${st.value.toFixed(1)}"
                 aria-label="Simulated mark for ${escapeHTML(c.name)}"
                 data-action="sim-comp-input" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-cid="${escapeHTML(c.id)}" />`;

      return `<div class="fut-comp-row ${isLocked ? 'locked' : ''}" data-sim-row="${escapeHTML(c.id)}">
        <div class="fut-comp-main">
          <span class="fut-comp-name">${escapeHTML(c.name)}</span>
          <span class="fut-comp-wt">${c.weight}% · ${catBadgeHtml(c.category)} ${sourceTag}</span>
        </div>
        ${controls}
        <span class="fut-comp-contrib" id="futcontrib-${escapeHTML(c.id)}">+${contrib.toFixed(1)} pts</span>
      </div>`;
    }).join('') || '<div class="muted-note">No weighted assessment components yet.</div>';

    const hasSimData = yr.futureModuleGrades[mod.id] !== undefined ||
      weightedComps.some((c) => yr.futureComponentGrades[c.id] !== undefined);

    const presetControls = unlockedComps.length || !weightedComps.length
      ? `<div class="fut-impact-row">
          <span class="fut-impact-lbl">Quick-fill unlocked assessments</span>
          <div class="fut-preset-row">
            <button type="button" class="btn btn-ghost btn-xs" data-action="sim-fill-mod" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-val="70">First (70%)</button>
            <button type="button" class="btn btn-ghost btn-xs" data-action="sim-fill-mod" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-val="60">2:1 (60%)</button>
            <button type="button" class="btn btn-ghost btn-xs" data-action="sim-solve-mod" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" data-target="${selTarget}">Solve for ${escapeHTML(targetObj.label)}</button>
            <input id="futall-${escapeHTML(yr.id)}-${escapeHTML(mod.id)}" type="number" inputmode="decimal" class="inp inp-num"
                   value="${unlockedAvg.toFixed(1)}" min="0" max="100" step="0.1"
                   aria-label="Set all unlocked assessments in ${escapeHTML(mod.code)}"
                   data-action="sim-mod-all" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}" />
          </div>
        </div>`
      : '';

    return `<div class="card future-mod-card" id="futcard-${escapeHTML(yr.id)}-${escapeHTML(mod.id)}">
      <button type="button" class="fut-card-hdr" data-action="toggle-card" data-card-id="futcard-${escapeHTML(yr.id)}-${escapeHTML(mod.id)}" aria-expanded="false">
        <div>
          <span class="mod-code">${escapeHTML(mod.code)}</span>
          <div style="font-size:14.5px;font-weight:700;margin-top:4px">${escapeHTML(mod.name)}</div>
          <div class="fut-card-meta">${mod.cats} CATS · ${weightedComps.length} component${weightedComps.length !== 1 ? 's' : ''} · ${lockSummary}</div>
        </div>
        <div class="fut-module-summary">
          <span class="fut-module-summary-label">${realTotal !== null ? 'Confirmed' : 'Projected'}</span>
          <span class="fut-module-summary-value" id="futmodval-${escapeHTML(yr.id)}-${escapeHTML(mod.id)}" style="color:${gradeColor(projected)}">${projected.toFixed(1)}%</span>
          ${icon('chevronDown', 16, 'chevron')}
        </div>
      </button>
      <div class="mod-body">
        <div class="fut-impact-grid">
          ${presetControls}
          ${compRows}
          ${hasSimData ? `<div><button type="button" class="btn btn-ghost btn-xs" data-action="sim-reset-mod" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(mod.id)}">Reset ${escapeHTML(mod.code)} simulation</button></div>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');

  const anySimData = Object.keys(yr.futureModuleGrades).length > 0 || Object.keys(yr.futureComponentGrades).length > 0;
  const resetZone = `
    <div class="reset-zone">
      <div class="reset-zone-title">${icon('sliders', 15)} Simulator Reset — ${escapeHTML(yr.label)}</div>
      <div class="reset-zone-sub">Clear simulated estimates. Real marks entered in Modules are never changed.</div>
      <div class="reset-group">
        <div>
          <div class="reset-group-label is-danger">Reset all simulated grades</div>
          <div class="reset-group-desc">Return all unlocked assessments in ${escapeHTML(yr.label)} to their baseline defaults.</div>
        </div>
        <div class="reset-btns">
          <button type="button" class="btn btn-danger btn-sm" ${anySimData ? '' : 'disabled'} data-action="sim-reset-all" data-yid="${escapeHTML(yr.id)}">Reset simulator</button>
        </div>
      </div>
    </div>`;

  return `<p class="sim-intro">Model what-if scenarios for ungraded assessments. Confirmed marks entered in <strong>Modules</strong> stay locked.</p>${targetSection}${liveToolbar}${cardsHtml}${resetZone}`;
}

/**
 * Update numeric readouts in-place during live slider drag or typing without
 * tearing down DOM focus.
 */
export function liveUpdateSimComponent(yid, mid, cid, rawVal, { sourceEl = null } = {}) {
  const yr = getYear(yid);
  const mod = yr?.modules.find((m) => m.id === mid);
  const comp = mod?.components.find((c) => c.id === cid);
  if (!yr || !mod || !comp) return;
  if (!yr.futureComponentGrades) yr.futureComponentGrades = {};

  const v = normaliseSimGrade(rawVal, 70);
  yr.futureComponentGrades[cid] = v;
  persist({ recordEdit: false });

  // Sync paired slider / number input
  const row = document.querySelector(`[data-sim-row="${CSS.escape(cid)}"]`);
  if (row) {
    const slider = row.querySelector('input[type="range"]');
    const numInp = row.querySelector('input[type="number"]');
    if (slider && slider !== sourceEl) slider.value = v.toFixed(1);
    if (numInp && numInp !== sourceEl) numInp.value = v.toFixed(1);
    const contribEl = document.getElementById(`futcontrib-${cid}`);
    if (contribEl) contribEl.textContent = `+${((v * comp.weight) / 100).toFixed(1)} pts`;

    // Swap Default badge -> Simulated badge
    const baseTag = row.querySelector('.fut-baseline-tag');
    if (baseTag) {
      baseTag.className = 'fut-edited-tag';
      baseTag.textContent = 'Simulated';
    }
  }

  // Sync module header & "Set all unlocked" input so it never goes stale
  const modAvg = getFutureModuleGrade(yr, mod);
  const modValEl = document.getElementById(`futmodval-${yid}-${mid}`);
  if (modValEl) {
    modValEl.textContent = `${modAvg.toFixed(1)}%`;
    modValEl.style.color = gradeColor(modAvg);
  }

  const unlocked = getWeightedComponents(mod).filter((c) => getComponentSimState(yr, mod, c).source !== 'locked');
  if (unlocked.length) {
    const avgUnlocked = unlocked.reduce((s, c) => s + getComponentSimState(yr, mod, c).value, 0) / unlocked.length;
    const allInp = document.getElementById(`futall-${yid}-${mid}`);
    if (allInp && allInp !== sourceEl) allInp.value = avgUnlocked.toFixed(1);
  }

  // Sync live year & degree summary bar
  const yrAvg = getSimulatedYearAverage(yr);
  const yrEl = document.getElementById(`sim-live-yr-${yid}`);
  if (yrEl && yrAvg !== null) {
    yrEl.textContent = `${yrAvg.toFixed(1)}% · ${gradeClass(yrAvg)}`;
    yrEl.style.color = gradeColor(yrAvg);
  }

  const degAvg = getSimulatedDegreeAverage(yr);
  const degEl = document.getElementById(`sim-live-deg-${yid}`);
  if (degEl && degAvg !== null) {
    degEl.textContent = `${degAvg.toFixed(1)}% · ${gradeClass(degAvg)}`;
    degEl.style.color = gradeColor(degAvg);
  }
}

export function fillModuleSimulation(yid, mid, val) {
  const yr = getYear(yid);
  const mod = yr?.modules.find((m) => m.id === mid);
  if (!yr || !mod) return;
  if (!yr.futureModuleGrades) yr.futureModuleGrades = {};
  if (!yr.futureComponentGrades) yr.futureComponentGrades = {};

  const v = normaliseSimGrade(val, 70);
  const weighted = getWeightedComponents(mod);
  if (!weighted.length) {
    yr.futureModuleGrades[mid] = v;
  } else {
    weighted.forEach((c) => {
      if (getComponentSimState(yr, mod, c).source !== 'locked') {
        yr.futureComponentGrades[c.id] = v;
      }
    });
    yr.futureModuleGrades[mid] = v;
  }
  persist();
}

export function applySolveModule(yid, mid, targetMark) {
  const yr = getYear(yid);
  const mod = yr?.modules.find((m) => m.id === mid);
  if (!yr || !mod) return;
  const res = solveModuleForTarget(yr, mod, Number(targetMark));
  if (res.needed === null) {
    showToast(`${mod.code} has no unlocked assessments left.`);
    return;
  }
  fillModuleSimulation(yid, mid, res.needed);
  if (!res.possible) {
    showToast(`${targetMark}% is not achievable in ${mod.code} (would require ${res.rawNeeded}%). Filled 100%.`);
  } else if (res.alreadyMet) {
    showToast(`${mod.code} has already met ${targetMark}%.`);
  } else {
    showToast(`Filled ${res.needed.toFixed(1)}% across unlocked assessments in ${mod.code}.`);
  }
}

export function applySolveYear(yid, targetYearMark) {
  const yr = getYear(yid);
  if (!yr) return;
  const res = solveYearForTarget(yr, Number(targetYearMark));
  if (res.needed === null) {
    showToast('No unlocked assessments remain in this year.');
    return;
  }
  yr.modules.forEach((mod) => {
    fillModuleSimulation(yid, mod.id, res.needed);
  });
  if (!res.possible) {
    showToast(`Target requires ${res.rawNeeded}% across remaining work (not achievable). Filled 100%.`);
  } else if (res.alreadyMet) {
    showToast('Target is already met from your confirmed marks.');
  } else {
    showToast(`Filled ${res.needed.toFixed(1)}% across all unlocked assessments.`);
  }
}

export async function resetSimModule(yid, mid) {
  const yr = getYear(yid);
  const mod = yr?.modules.find((m) => m.id === mid);
  if (!yr || !mod) return false;
  const ok = await confirmDialog({
    title: `Reset ${mod.code} simulation?`,
    message: 'Clear simulated marks for this module and return unlocked assessments to baseline defaults.',
    confirmLabel: 'Reset simulation',
    danger: true,
  });
  if (!ok) return false;

  if (yr.futureModuleGrades) delete yr.futureModuleGrades[mid];
  if (yr.futureComponentGrades) (mod.components || []).forEach((c) => delete yr.futureComponentGrades[c.id]);
  persist();
  showToast(`${mod.code} simulation reset.`);
  return true;
}

export async function resetSimAll(yid) {
  const yr = getYear(yid);
  if (!yr) return false;
  const ok = await confirmDialog({
    title: `Reset simulator for ${yr.label}?`,
    message: 'Clear all simulated grades for this year. Real marks entered in Modules will not be affected.',
    confirmLabel: 'Reset simulator',
    danger: true,
  });
  if (!ok) return false;

  yr.futureModuleGrades = {};
  yr.futureComponentGrades = {};
  persist();
  showToast('Grade Simulator reset.');
  return true;
}
