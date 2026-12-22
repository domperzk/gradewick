import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateData } from '../js/state.js';
import { getComponentScore, modTotal } from '../js/calculations.js';
import { buildModuleReportUrl } from '../js/utils.js';

test('Pre-upgrade v1 localStorage payload migrates cleanly without losing marks or structure', () => {
  const preUpgradeState = {
    version: 2,
    settings: {
      name: 'Sam',
      uni: 'University of Warwick',
      dept: 'Mathematics Institute',
      code: 'G100',
      darkMode: true,
      tabNames: {
        dashboard: 'Dashboard',
        target: 'Target Grades',
        checklist: 'Exam Checklist',
      },
    },
    years: [
      {
        id: 'y1',
        label: 'Year 1',
        acyr: '2025/26',
        weighting: 0,
        dates: { c_exam: '2026-05-20' },
        marks: { c_cw: 74, c_exam: 82 },
        checklist: {
          m1: { topics: ['Integration', 'Series'], done: { 0: true } },
        },
        modules: [
          {
            id: 'm1',
            code: 'ma124-10',
            name: 'Mathematics by Computer',
            cats: '10',
            components: [
              // Pre-upgrade component shape (no subItems or bestOf keys)
              { id: 'c_cw', name: 'Coursework', weight: 40, category: 'Coursework & Essays' },
              { id: 'c_exam', name: 'Exam', weight: 60, category: 'Exam' },
            ],
          },
        ],
      },
    ],
    activeYear: 'y1',
    activeOverview: false,
  };

  const migrated = migrateData(structuredClone(preUpgradeState));
  const yr = migrated.years[0];
  const mod = yr.modules[0];

  assert.equal(migrated.settings.tabNames.checklist, 'Revision Checklist');
  assert.equal(migrated.settings.tabNames.target, 'Grade Simulator');
  assert.equal(mod.code, 'MA124-10');
  assert.equal(mod.cats, 10);

  // Legacy dates & category migrated cleanly
  assert.equal(mod.components[0].category, 'Coursework');
  assert.equal(mod.components[1].date, '2026-05-20');
  assert.equal(yr.dates, undefined);

  // New Best N of M fields defaulted without breaking existing direct marks
  assert.deepEqual(mod.components[0].subItems, []);
  assert.equal(mod.components[0].bestOf, null);
  assert.equal(getComponentScore(mod.components[0], yr.marks).effectiveMark, 74);
  assert.equal(getComponentScore(mod.components[1], yr.marks).effectiveMark, 82);
  assert.equal(modTotal(mod, yr.marks), 74 * 0.4 + 82 * 0.6);

  // Legacy checklist string array migrated with completion status preserved
  assert.equal(yr.checklist.m1.topics[0].name, 'Integration');
  assert.equal(yr.checklist.m1.topics[0].status, 'mastered');
  assert.equal(yr.checklist.m1.topics[1].status, 'not-started');
});

test('buildModuleReportUrl pre-fills GitHub Issues title and body with module metadata', () => {
  const url = buildModuleReportUrl({
    code: 'MA124-10',
    name: 'Mathematics by Computer',
    cats: 10,
    url: 'https://courses.warwick.ac.uk/modules/2026/MA124-10',
    components: [
      { name: 'Quizzes', weight: 10, passFail: false },
      { name: 'Individual Assignment', weight: 40, passFail: false },
      { name: 'Group Project', weight: 50, passFail: false },
    ],
  });

  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, 'https://github.com/domperzk/gradewick/issues/new');
  assert.ok(parsed.searchParams.get('title').includes('MA124-10'));
  const body = parsed.searchParams.get('body');
  assert.ok(body.includes('Quizzes: 10%'));
  assert.ok(body.includes('Individual Assignment: 40%'));
  assert.ok(body.includes('Group Project: 50%'));
  assert.ok(body.includes('10'));
});
