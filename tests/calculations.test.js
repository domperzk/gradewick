import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evalSubItems,
  getComponentScore,
  getComponentSimState,
  isYearFullyConfirmed,
  modEnteredWeight,
  modPartial,
  modTotal,
  moduleWeightStatus,
  solveModuleForTarget,
  solveYearForTarget,
  yearMark,
} from '../js/calculations.js';

test('Best N of M drops lowest score and updates dynamically when scores change', () => {
  const comp = {
    id: 'c1',
    name: 'Coursework',
    weight: 20,
    passFail: false,
    cappedAt: null,
    bestOf: 4,
    subItems: [
      { id: 's1', name: 'A1', mark: 80 },
      { id: 's2', name: 'A2', mark: 70 },
      { id: 's3', name: 'A3', mark: 90 },
      { id: 's4', name: 'A4', mark: 60 },
      { id: 's5', name: 'A5', mark: 50 },
    ],
  };

  const res = evalSubItems(comp);
  assert.equal(res.effectiveAvg, 75);
  assert.equal(res.isComplete, true);
  assert.equal(res.isPartial, false);
  assert.equal(res.progressFrac, 1);
  assert.equal(res.droppedIds.size, 1);
  assert.ok(res.droppedIds.has('s5'));
  assert.ok(res.countedIds.has('s1') && res.countedIds.has('s4'));

  // Updating s5 to 100 should now drop s4 (60) and count s5
  comp.subItems[4].mark = 100;
  const updated = evalSubItems(comp);
  assert.equal(updated.effectiveAvg, 85);
  assert.equal(updated.droppedIds.size, 1);
  assert.ok(updated.droppedIds.has('s4'));
  assert.ok(updated.countedIds.has('s5'));
});

test('Partial entries fewer than N contribute proportionally and stay unconfirmed', () => {
  const cw = {
    id: 'c1',
    name: 'Weekly Sheets',
    weight: 20,
    passFail: false,
    cappedAt: null,
    bestOf: 4,
    subItems: [
      { id: 's1', name: 'Sheet 1', mark: 80 },
      { id: 's2', name: 'Sheet 2', mark: 90 },
      { id: 's3', name: 'Sheet 3', mark: '' },
      { id: 's4', name: 'Sheet 4', mark: '' },
      { id: 's5', name: 'Sheet 5', mark: '' },
    ],
  };
  const exam = {
    id: 'c2',
    name: 'Exam',
    weight: 80,
    passFail: false,
    cappedAt: null,
    subItems: [],
    bestOf: null,
  };
  const mod = { id: 'm1', code: 'MA124-10', cats: 10, components: [cw, exam] };
  const marks = {};

  const sc = getComponentScore(cw, marks);
  assert.equal(sc.hasMark, true);
  assert.equal(sc.isPartial, true);
  assert.equal(sc.isComplete, false);
  assert.equal(sc.effectiveMark, 85);
  assert.equal(sc.weightFraction, 0.5);

  assert.equal(modTotal(mod, marks), null);
  assert.equal(modEnteredWeight(mod, marks), 10);
  const partial = modPartial(mod, marks);
  assert.equal(partial.runningAvg, 85);
  assert.equal(partial.earnedPoints, 8.5);
  assert.equal(partial.enteredWeight, 10);

  // Simulator keeps partial component unlocked using its running average as baseline
  const simState = getComponentSimState({ marks }, mod, cw);
  assert.equal(simState.source, 'baseline');
  assert.equal(simState.value, 85);
});

test('Exactly N entries out of M confirms component without requiring Mth mark', () => {
  const cw = {
    id: 'c1',
    name: 'Problem Sheets',
    weight: 20,
    passFail: false,
    cappedAt: null,
    bestOf: 4,
    subItems: [
      { id: 's1', name: 'S1', mark: 80 },
      { id: 's2', name: 'S2', mark: 70 },
      { id: 's3', name: 'S3', mark: 90 },
      { id: 's4', name: 'S4', mark: 60 },
      { id: 's5', name: 'S5', mark: '' },
    ],
  };
  const exam = {
    id: 'c2',
    name: 'Exam',
    weight: 80,
    passFail: false,
    cappedAt: null,
    subItems: [],
    bestOf: null,
  };
  const mod = { id: 'm1', code: 'MA124-10', cats: 10, components: [cw, exam] };

  assert.equal(modTotal(mod, { c2: 70 }), 71);
  assert.equal(getComponentSimState({ marks: {} }, mod, cw).source, 'locked');
});

test('Ties in Best N of M stably count top N and drop exactly M - N items', () => {
  const comp = {
    id: 'c1',
    name: 'Quizzes',
    weight: 10,
    passFail: false,
    cappedAt: null,
    bestOf: 4,
    subItems: [
      { id: 'q1', name: 'Q1', mark: 80 },
      { id: 'q2', name: 'Q2', mark: 80 },
      { id: 'q3', name: 'Q3', mark: 70 },
      { id: 'q4', name: 'Q4', mark: 70 },
      { id: 'q5', name: 'Q5', mark: 70 },
    ],
  };
  const res = evalSubItems(comp);
  assert.equal(res.countedIds.size, 4);
  assert.equal(res.droppedIds.size, 1);
  assert.ok(res.droppedIds.has('q5'));
  assert.equal(res.effectiveAvg, 75);
});

test('N >= M and bestOf=null count all sub-items with none dropped', () => {
  const baseItems = [
    { id: 'a1', name: 'A1', mark: 60 },
    { id: 'a2', name: 'A2', mark: 80 },
    { id: 'a3', name: 'A3', mark: 70 },
  ];

  const r1 = evalSubItems({ id: 'c1', bestOf: 5, subItems: baseItems });
  assert.equal(r1.bestOf, 3);
  assert.equal(r1.droppedIds.size, 0);
  assert.equal(r1.effectiveAvg, 70);
  assert.equal(r1.isComplete, true);

  const r2 = evalSubItems({ id: 'c2', bestOf: null, subItems: baseItems });
  assert.equal(r2.bestOf, 3);
  assert.equal(r2.droppedIds.size, 0);
  assert.equal(r2.effectiveAvg, 70);
  assert.equal(r2.isComplete, true);
});

test('Empty / ungraded sub-items return ungraded state', () => {
  const comp = {
    id: 'c1',
    weight: 25,
    bestOf: 3,
    subItems: [
      { id: 'a1', name: 'A1', mark: '' },
      { id: 'a2', name: 'A2', mark: null },
      { id: 'a3', name: 'A3', mark: '' },
      { id: 'a4', name: 'A4', mark: '' },
    ],
  };
  const sc = getComponentScore(comp, {});
  assert.equal(sc.hasMark, false);
  assert.equal(sc.isComplete, false);
  assert.equal(sc.isPartial, false);
  assert.equal(sc.effectiveMark, null);
  assert.equal(sc.weightFraction, 0);
});

test('Resit cap applies cleanly to Best N of M effective average', () => {
  const comp = {
    id: 'c1',
    weight: 50,
    cappedAt: 40,
    bestOf: 2,
    subItems: [
      { id: 'a1', name: 'A1', mark: 80 },
      { id: 'a2', name: 'A2', mark: 70 },
      { id: 'a3', name: 'A3', mark: 30 },
    ],
  };
  const res = evalSubItems(comp);
  assert.equal(res.rawAvg, 75);
  assert.equal(res.effectiveAvg, 40);
});

test('Simulator target solvers account for locked Best N of M components', () => {
  const cw = {
    id: 'c1',
    name: 'Coursework',
    weight: 20,
    passFail: false,
    cappedAt: null,
    bestOf: 4,
    subItems: [
      { id: 's1', name: 'S1', mark: 80 },
      { id: 's2', name: 'S2', mark: 70 },
      { id: 's3', name: 'S3', mark: 90 },
      { id: 's4', name: 'S4', mark: 60 },
      { id: 's5', name: 'S5', mark: 50 },
    ],
  };
  const exam = { id: 'c2', name: 'Exam', weight: 80, passFail: false, cappedAt: null, subItems: [], bestOf: null };
  const mod = { id: 'm1', code: 'MA124-10', cats: 10, components: [cw, exam] };
  const yr = { id: 'y1', modules: [mod], marks: {} };

  assert.equal(moduleWeightStatus(mod).isValid, true);

  // Need 70 overall: 15 pts locked from cw -> (70 - 15) / 0.8 = 68.75 -> 68.8
  const modSolved = solveModuleForTarget(yr, mod, 70);
  assert.equal(modSolved.possible, true);
  assert.equal(modSolved.needed, 68.8);

  const yrSolved = solveYearForTarget(yr, 70);
  assert.equal(yrSolved.possible, true);
  assert.equal(yrSolved.needed, 68.8);
});

test('isYearFullyConfirmed only returns true when every credit-bearing module is 100% graded', () => {
  const m1 = { id: 'm1', code: 'CS249-15', cats: 15, components: [{ id: 'c1', weight: 100 }] };
  const m2 = { id: 'm2', code: 'CS255-15', cats: 15, components: [{ id: 'c2', weight: 100 }] };
  const m0 = { id: 'm0', code: 'FP0A4-0', cats: 0, components: [] };

  // Only 1 of 2 modules graded -> yearMark exists, but year is NOT fully confirmed
  const partialYear = { id: 'y2', modules: [m1, m2, m0], marks: { c1: 64 } };
  assert.equal(yearMark(partialYear), 64);
  assert.equal(isYearFullyConfirmed(partialYear), false);

  // All credit-bearing modules graded -> year IS fully confirmed (0-CATS module ignored)
  const doneYear = { id: 'y2', modules: [m1, m2, m0], marks: { c1: 64, c2: 76 } };
  assert.equal(yearMark(doneYear), 70);
  assert.equal(isYearFullyConfirmed(doneYear), true);

  // Empty year -> false
  assert.equal(isYearFullyConfirmed({ id: 'y3', modules: [], marks: {} }), false);
});
