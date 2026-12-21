import { APP, GRADE_SCALE_PRESETS, DEFAULT_GRADE_SCALE } from './state.js';
import { roundMark } from './utils.js';

export function hasEnteredMark(v) {
  return v !== '' && v !== undefined && v !== null && Number.isFinite(parseFloat(v));
}

export function getGradeThresholds() {
  if (APP?.settings && Array.isArray(APP.settings.gradeThresholds)) {
    return APP.settings.gradeThresholds;
  }
  return GRADE_SCALE_PRESETS[DEFAULT_GRADE_SCALE];
}

export function getTargetThresholds() {
  return getGradeThresholds().filter((t) => t.min > 0).sort((a, b) => b.min - a.min);
}

export function getThresholdByMin(min) {
  return getTargetThresholds().find((t) => Number(t.min) === Number(min)) || getTargetThresholds()[0] || null;
}

export function gradeColor(m) {
  const thresholds = getGradeThresholds();
  const mark = roundMark(m);
  if (!thresholds.length || mark === null) return 'var(--accent-text)';
  const sorted = [...thresholds].sort((a, b) => b.min - a.min);
  const match = sorted.find((t) => mark >= t.min) || sorted[sorted.length - 1];
  return match?.color || 'var(--accent-text)';
}

export function gradeClass(m) {
  const thresholds = getGradeThresholds();
  if (!thresholds.length) return 'Percentage only';
  const mark = roundMark(m);
  if (mark === null) return '—';
  const sorted = [...thresholds].sort((a, b) => b.min - a.min);
  const match = sorted.find((t) => mark >= t.min) || sorted[sorted.length - 1];
  return match?.label || '—';
}

export function nextHigherThreshold(m) {
  const thresholds = getGradeThresholds();
  const mark = roundMark(m);
  if (!thresholds.length || mark === null) return null;
  const higher = thresholds
    .filter((t) => t.min > mark)
    .sort((a, b) => a.min - b.min)[0];
  if (!higher) return null;
  return {
    threshold: higher,
    gap: roundMark(higher.min - mark),
  };
}

/**
 * Warwick borderline zones: within 2.0 marks below any non-zero threshold
 * (e.g., 68.0–69.9% borderline First, 58.0–59.9% borderline 2:1).
 */
export function borderlineZone(m) {
  const next = nextHigherThreshold(m);
  if (!next) return null;
  if (next.gap > 0 && next.gap <= 2.0) {
    return {
      targetLabel: next.threshold.label,
      gap: next.gap,
    };
  }
  return null;
}

export function effectiveComponentMark(comp, rawVal) {
  if (!hasEnteredMark(rawVal)) return null;
  let val = Math.min(100, Math.max(0, parseFloat(rawVal)));
  if (comp && comp.cappedAt !== null && comp.cappedAt !== undefined && Number.isFinite(Number(comp.cappedAt))) {
    val = Math.min(val, Number(comp.cappedAt));
  }
  return val;
}

export function getWeightedComponents(mod) {
  return (mod?.components || []).filter((c) => !c.passFail);
}

export function moduleWeightStatus(mod) {
  const weighted = getWeightedComponents(mod);
  const totalWeight = roundMark(weighted.reduce((s, c) => s + (Number(c.weight) || 0), 0)) || 0;
  return {
    hasComponents: weighted.length > 0,
    totalWeight,
    isValid: weighted.length > 0 && totalWeight === 100,
    diff: roundMark(100 - totalWeight),
  };
}

export function totalCats(yr) {
  return (yr?.modules || []).reduce((s, m) => s + (Number(m.cats) || 0), 0);
}

/**
 * Confirmed module mark: only computed when component weights sum to 100%
 * and every weighted component has a mark entered.
 */
export function modTotal(mod, marks) {
  const status = moduleWeightStatus(mod);
  if (!status.isValid) return null;
  const weighted = getWeightedComponents(mod);
  let sum = 0;
  for (const c of weighted) {
    const eff = effectiveComponentMark(c, marks?.[c.id]);
    if (eff === null) return null;
    sum += eff * (Number(c.weight) / 100);
  }
  return sum;
}

/**
 * Partial module progress: earned weighted points, entered weight %, and
 * scaled running average on graded work so far.
 */
export function modPartial(mod, marks) {
  const weighted = getWeightedComponents(mod);
  let earnedPoints = 0;
  let enteredWeight = 0;
  let count = 0;
  for (const c of weighted) {
    const eff = effectiveComponentMark(c, marks?.[c.id]);
    if (eff !== null) {
      const w = Number(c.weight) || 0;
      earnedPoints += eff * (w / 100);
      enteredWeight += w;
      count++;
    }
  }
  if (count === 0) return null;
  const runningAvg = enteredWeight > 0 ? (earnedPoints / (enteredWeight / 100)) : null;
  return {
    earnedPoints,
    enteredWeight: roundMark(enteredWeight) || 0,
    runningAvg,
  };
}

export function modEnteredWeight(mod, marks) {
  const weighted = getWeightedComponents(mod);
  const sum = weighted
    .filter((c) => hasEnteredMark(marks?.[c.id]))
    .reduce((s, c) => s + (Number(c.weight) || 0), 0);
  return roundMark(sum) || 0;
}

/**
 * Confirmed year average: CATS-weighted across 100%-graded modules with valid weights.
 * Guarded against tc === 0 (returns null rather than NaN).
 */
export function yearMark(yr) {
  if (!yr || !Array.isArray(yr.modules)) return null;
  const parts = [];
  yr.modules.forEach((m) => {
    const t = modTotal(m, yr.marks);
    const cats = Number(m.cats) || 0;
    if (t !== null && cats > 0) parts.push({ cats, mark: t });
  });
  if (!parts.length) return null;
  const tc = parts.reduce((s, p) => s + p.cats, 0);
  if (tc <= 0) return null;
  return parts.reduce((s, p) => s + p.mark * p.cats, 0) / tc;
}

/**
 * Provisional / running year average: includes partially graded modules,
 * weighting each module by `CATS × (enteredWeight / 100)` so a small 10% quiz
 * doesn't disproportionately outweigh a completed 30-CATS module.
 */
export function yearProvisionalMark(yr) {
  if (!yr || !Array.isArray(yr.modules)) return null;
  let weightedSum = 0;
  let weightDenom = 0;
  let hasPartial = false;

  yr.modules.forEach((m) => {
    const cats = Number(m.cats) || 0;
    if (cats <= 0) return;
    const confirmed = modTotal(m, yr.marks);
    if (confirmed !== null) {
      weightedSum += confirmed * cats;
      weightDenom += cats;
      return;
    }
    const partial = modPartial(m, yr.marks);
    if (partial && partial.runningAvg !== null && partial.enteredWeight > 0) {
      const effectiveCats = cats * Math.min(1, partial.enteredWeight / 100);
      weightedSum += partial.runningAvg * effectiveCats;
      weightDenom += effectiveCats;
      hasPartial = true;
    }
  });

  if (weightDenom <= 0) return null;
  return {
    mark: weightedSum / weightDenom,
    gradedCatsEquiv: roundMark(weightDenom) || 0,
    hasPartial,
  };
}

export function overallDegreeMark({ includeProvisional = false } = {}) {
  let sum = 0;
  let gradedW = 0;
  for (const yr of APP.years) {
    const w = Number(yr.weighting) || 0;
    if (w <= 0) continue;
    let ym = yearMark(yr);
    if (ym === null && includeProvisional) {
      ym = yearProvisionalMark(yr)?.mark ?? null;
    }
    if (ym === null) continue;
    sum += ym * w;
    gradedW += w;
  }
  return gradedW > 0 ? sum / gradedW : null;
}

export function gradedDegreeWeighting({ includeProvisional = false } = {}) {
  return APP.years.reduce((s, y) => {
    const w = Number(y.weighting) || 0;
    if (w <= 0) return s;
    let ym = yearMark(y);
    if (ym === null && includeProvisional) {
      ym = yearProvisionalMark(y)?.mark ?? null;
    }
    return ym !== null ? s + w : s;
  }, 0);
}

// ── Simulator helpers ───────────────────────────────────────────────────────
export function normaliseSimGrade(val, fallback = 70) {
  const v = parseFloat(val);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(100, Math.max(0, v));
}

export function getComponentSimState(yr, mod, comp) {
  const locked = effectiveComponentMark(comp, yr?.marks?.[comp.id]);
  if (locked !== null) {
    return { value: locked, source: 'locked' };
  }
  if (yr?.futureComponentGrades && yr.futureComponentGrades[comp.id] !== undefined) {
    return { value: normaliseSimGrade(yr.futureComponentGrades[comp.id]), source: 'simulated' };
  }
  if (yr?.futureModuleGrades && yr.futureModuleGrades[mod.id] !== undefined) {
    return { value: normaliseSimGrade(yr.futureModuleGrades[mod.id]), source: 'simulated' };
  }
  // Baseline: use current module running average if available, else 70%
  const partial = modPartial(mod, yr?.marks);
  const baseline = partial && partial.runningAvg !== null ? roundMark(partial.runningAvg) : 70;
  return { value: baseline, source: 'baseline' };
}

export function getFutureModuleGrade(yr, mod) {
  const weighted = getWeightedComponents(mod);
  if (!weighted.length) {
    const stored = yr?.futureModuleGrades?.[mod.id];
    return normaliseSimGrade(stored, 70);
  }
  const totalW = weighted.reduce((s, c) => s + (Number(c.weight) || 0), 0);
  if (totalW <= 0) return 0;
  const rawSum = weighted.reduce((sum, comp) => {
    const st = getComponentSimState(yr, mod, comp);
    return sum + st.value * (Number(comp.weight) / 100);
  }, 0);
  // Normalize cleanly if weights don't sum to 100%
  return totalW === 100 ? rawSum : (rawSum / (totalW / 100));
}

export function getSimulatedYearAverage(yr) {
  if (!yr || !yr.modules.length) return null;
  let num = 0;
  let den = 0;
  yr.modules.forEach((m) => {
    const cats = Number(m.cats) || 0;
    if (cats <= 0) return;
    const real = modTotal(m, yr.marks);
    const val = real !== null ? real : getFutureModuleGrade(yr, m);
    num += val * cats;
    den += cats;
  });
  return den > 0 ? num / den : null;
}

export function getSimulatedDegreeAverage(activeYr) {
  let num = 0;
  let den = 0;
  APP.years.forEach((y) => {
    const w = Number(y.weighting) || 0;
    if (w <= 0) return;
    if (activeYr && y.id === activeYr.id) {
      const sim = getSimulatedYearAverage(y);
      if (sim !== null) {
        num += sim * w;
        den += w;
      }
      return;
    }
    const real = yearMark(y);
    if (real !== null) {
      num += real * w;
      den += w;
    }
  });
  return den > 0 ? num / den : null;
}

/**
 * Compute required mark across unlocked components in a single module to reach `targetMark`.
 */
export function solveModuleForTarget(yr, mod, targetMark) {
  const weighted = getWeightedComponents(mod);
  if (!weighted.length) return { possible: true, needed: targetMark, unlockedCount: 0 };

  let lockedPoints = 0;
  let unlockedWeight = 0;
  let unlockedCount = 0;

  weighted.forEach((c) => {
    const locked = effectiveComponentMark(c, yr.marks?.[c.id]);
    const w = Number(c.weight) || 0;
    if (locked !== null) {
      lockedPoints += locked * (w / 100);
    } else {
      unlockedWeight += w;
      unlockedCount++;
    }
  });

  if (unlockedWeight <= 0) {
    return { possible: lockedPoints >= targetMark, needed: null, unlockedCount: 0 };
  }
  const needed = (targetMark - lockedPoints) / (unlockedWeight / 100);
  return {
    possible: needed <= 100,
    alreadyMet: needed <= 0,
    needed: Math.min(100, Math.max(0, roundMark(needed))),
    rawNeeded: roundMark(needed),
    unlockedCount,
  };
}

/**
 * Compute required uniform mark across all unlocked components in a year to reach `targetYearMark`.
 */
export function solveYearForTarget(yr, targetYearMark) {
  let totalCatsDen = 0;
  let lockedWeighted = 0;
  let unlockedCatsWeight = 0;

  yr.modules.forEach((mod) => {
    const cats = Number(mod.cats) || 0;
    if (cats <= 0) return;
    const weighted = getWeightedComponents(mod);
    if (!weighted.length) return;
    totalCatsDen += cats;

    weighted.forEach((c) => {
      const frac = (Number(c.weight) || 0) / 100;
      const locked = effectiveComponentMark(c, yr.marks?.[c.id]);
      if (locked !== null) {
        lockedWeighted += locked * frac * cats;
      } else {
        unlockedCatsWeight += frac * cats;
      }
    });
  });

  if (totalCatsDen <= 0 || unlockedCatsWeight <= 0) {
    return { possible: false, needed: null, rawNeeded: null };
  }
  const needed = (targetYearMark * totalCatsDen - lockedWeighted) / unlockedCatsWeight;
  return {
    possible: needed <= 100,
    alreadyMet: needed <= 0,
    needed: Math.min(100, Math.max(0, roundMark(needed))),
    rawNeeded: roundMark(needed),
  };
}
