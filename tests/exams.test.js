import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

import { excelSerialToString, parseCsvRows, parseXlsxBuffer } from '../js/xlsx-lite.js';
import {
  applyExamsToYear,
  normaliseExamDate,
  normaliseExamDuration,
  normaliseExamTime,
  normaliseReadingTime,
  parseExamTableRows,
  parsePastedExamText,
} from '../js/exam-parser.js';
import {
  EXAM_PERIODS_2026_27,
  findExamPeriod,
  getActiveExamNotification,
  getExamPeriodStatus,
} from '../js/exam-periods.js';

/**
 * Minimal ZIP builder for generating real deflate-compressed .xlsx buffers in tests.
 */
function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const { name, content, compress = true } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.from(content, 'utf8');
    const compBuf = compress ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = compress ? 8 : 0;

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 6);
    localHdr.writeUInt16LE(method, 8);
    localHdr.writeUInt32LE(0, 14);
    localHdr.writeUInt32LE(compBuf.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, compBuf);

    const cdHdr = Buffer.alloc(46);
    cdHdr.writeUInt32LE(0x02014b50, 0);
    cdHdr.writeUInt16LE(20, 4);
    cdHdr.writeUInt16LE(20, 6);
    cdHdr.writeUInt16LE(0, 8);
    cdHdr.writeUInt16LE(method, 10);
    cdHdr.writeUInt32LE(0, 16);
    cdHdr.writeUInt32LE(compBuf.length, 20);
    cdHdr.writeUInt32LE(rawBuf.length, 24);
    cdHdr.writeUInt16LE(nameBuf.length, 28);
    cdHdr.writeUInt16LE(0, 30);
    cdHdr.writeUInt16LE(0, 32);
    cdHdr.writeUInt32LE(offset, 42);

    cdParts.push(cdHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function makeSyntheticWarwickXlsx() {
  const sharedStrings = [
    'SUMMER 2027 EXAMINATION TIMETABLE',
    'Module Code',
    'Paper Code',
    'Paper Title',
    'Slot',
    'Date',
    'Time',
    'Duration',
    'Reading Time',
    'Room/Platform',
    'ST120-10',
    'ST1200',
    'Introduction to Probability',
    'AM',
    'Y',
    'JUNCTION_1/JUNCTION_2',
    'CS126-15',
    'CS1269',
    'Design of Information Structures (Resit)',
    'PM',
    'Panorama Room, Rootes Building',
  ];

  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">
${sharedStrings.map((s) => `<si><t>${s}</t></si>`).join('')}
</sst>`;

  // Style 0 = General, Style 1 = built-in date (numFmtId=14), Style 2 = custom time (numFmtId=164)
  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt formatCode="hh:mm" numFmtId="164"/>
  </numFmts>
  <cellXfs count="3">
    <xf numFmtId="0"/>
    <xf numFmtId="14"/>
    <xf numFmtId="164"/>
  </cellXfs>
</styleSheet>`;

  // 46535 = 2027-05-28; 0.3819444444 = 09:10; 0.0833333333 = 02:00; 0.5833333333 = 14:00
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c></row>
    <row r="5">
      <c r="A5" t="s"><v>1</v></c>
      <c r="B5" t="s"><v>2</v></c>
      <c r="C5" t="s"><v>3</v></c>
      <c r="D5" t="s"><v>4</v></c>
      <c r="E5" t="s"><v>5</v></c>
      <c r="F5" t="s"><v>6</v></c>
      <c r="G5" t="s"><v>7</v></c>
      <c r="H5" t="s"><v>8</v></c>
      <c r="I5" t="s"><v>9</v></c>
    </row>
    <row r="6">
      <c r="A6" t="s"><v>10</v></c>
      <c r="B6" t="s"><v>11</v></c>
      <c r="C6" t="s"><v>12</v></c>
      <c r="D6" t="s"><v>13</v></c>
      <c r="E6" s="1"><v>46535</v></c>
      <c r="F6" s="2"><v>0.3819444444</v></c>
      <c r="G6" s="2"><v>0.0833333333</v></c>
      <c r="H6" t="s"><v>14</v></c>
      <c r="I6" t="s"><v>15</v></c>
    </row>
    <row r="7">
      <c r="A7" t="s"><v>16</v></c>
      <c r="B7" t="s"><v>17</v></c>
      <c r="C7" t="s"><v>18</v></c>
      <c r="D7" t="s"><v>19</v></c>
      <c r="E7" s="1"><v>46536</v></c>
      <c r="F7" s="2"><v>0.5833333333</v></c>
      <c r="G7" s="2"><v>0.0833333333</v></c>
      <c r="H7" s="0"/>
      <c r="I7" t="s"><v>20</v></c>
    </row>
  </sheetData>
</worksheet>`;

  return buildZip([
    { name: 'xl/sharedStrings.xml', content: sharedStringsXml },
    { name: 'xl/styles.xml', content: stylesXml },
    { name: 'xl/worksheets/sheet1.xml', content: sheetXml },
  ]);
}

test('excelSerialToString converts Excel date and time serials accurately', () => {
  assert.equal(excelSerialToString(46177), '2026-06-04');
  assert.equal(excelSerialToString(46535), '2027-05-28');
  assert.equal(excelSerialToString(9.5 / 24), '09:30');
  assert.equal(excelSerialToString(14 / 24), '14:00');
});

test('parseCsvRows preserves embedded multi-line quoted cells (ES2D3-15 quirk)', () => {
  const csv = [
    'SUMMER 2026 EXAMINATION TIMETABLE,,,,,,,,',
    'Module Code,Paper Code,Paper Title,Slot,Date,Time,Duration,Reading Time,Room/Platform',
    'ES2D3-15,ES2D30,"Motor Vehicle Technology\nMotor Vehicle Technology\nMotor Vehicle Technology",PM,27/05/2026,14:00,02:00,,JUNCTION_1',
    'PX3A6-15,PX3A60,Stars,AM,6/4/2026,09:30,02:00,,OC1.05',
  ].join('\n');

  const rows = parseCsvRows(csv);
  assert.equal(rows.length, 4);
  const parsed = parseExamTableRows(rows);
  assert.equal(parsed.foundHeader, true);
  assert.equal(parsed.exams['ES2D3-15'].length, 1);
  assert.equal(parsed.exams['ES2D3-15'][0].title, 'Motor Vehicle Technology');
  assert.equal(parsed.exams['ES2D3-15'][0].date, '2026-05-27');
  // Auto-inferred Summer 2026 window fixes PX3A6-15 US-format typo 6/4/2026 -> 2026-06-04
  assert.equal(parsed.exams['PX3A6-15'][0].date, '2026-06-04');
  assert.equal(parsed.dateFixes, 1);
});

test('parseXlsxBuffer parses deflate-compressed .xlsx including self-closing empty cells', async () => {
  const buf = makeSyntheticWarwickXlsx();
  const rows = await parseXlsxBuffer(buf);
  const parsed = parseExamTableRows(rows, { includeResits: false });

  assert.equal(parsed.foundHeader, true);
  assert.equal(parsed.totalAdded, 1);
  assert.equal(parsed.resitsSkipped, 1);
  assert.equal(parsed.exams['ST120-10'][0].date, '2027-05-28');
  assert.equal(parsed.exams['ST120-10'][0].time, '09:10');
  assert.equal(parsed.exams['ST120-10'][0].duration, '2h 0m');
  assert.equal(parsed.exams['ST120-10'][0].readingTime, '20 mins');
  assert.equal(parsed.exams['ST120-10'][0].location, 'JUNCTION_1/JUNCTION_2');

  // With includeResits=true, CS126-15 (after self-closing empty cell H7) keeps its venue in col I!
  const withResits = parseExamTableRows(rows, { includeResits: true });
  assert.equal(withResits.totalAdded, 2);
  assert.equal(withResits.exams['CS126-15'][0].date, '2027-05-29');
  assert.equal(withResits.exams['CS126-15'][0].location, 'Panorama Room, Rootes Building');
});

test('multi-paper modules are preserved and matched by keyword in applyExamsToYear', () => {
  const rows = [
    ['Module Code', 'Paper Code', 'Paper Title', 'Slot', 'Date', 'Time', 'Duration', 'Reading Time', 'Room/Platform'],
    ['FR201-30', 'FR2011', 'Modern French Language II - Writing', 'AM', '19/05/2027', '09:30', '02:00', '', 'OC0.03'],
    ['FR201-30', 'FR2012', 'Modern French Language II - Translation', 'PM', '24/05/2027', '14:00', '01:30', 'Y', 'OC1.05'],
  ];
  const parsed = parseExamTableRows(rows);
  assert.equal(parsed.exams['FR201-30'].length, 2);

  const yr = {
    id: 'y2',
    label: 'Year 2',
    modules: [
      {
        id: 'm1',
        code: 'FR201-30',
        name: 'Modern French Language II',
        cats: 30,
        components: [
          { id: 'c1', name: 'Translation Exam', category: 'Exam', weight: 40 },
          { id: 'c2', name: 'Writing Exam', category: 'Exam', weight: 40 },
          { id: 'c3', name: 'Oral Coursework', category: 'Coursework', weight: 20 },
        ],
      },
    ],
  };

  const res = applyExamsToYear(yr, parsed.exams);
  assert.equal(res.matchedModules, 1);
  assert.equal(res.matchedComponents, 2);
  assert.equal(yr.modules[0].components[0].date, '2027-05-24'); // Translation matched Paper 2
  assert.equal(yr.modules[0].components[0].readingTime, '20 mins');
  assert.equal(yr.modules[0].components[1].date, '2027-05-19'); // Writing matched Paper 1
  assert.equal(yr.modules[0].components[2].date, undefined); // Coursework untouched
});

test('parsePastedExamText parses both TSV with headers and free-form personalised lines with seat numbers', () => {
  const freeForm = `MA139-15  26/05/2026  09:30  03:00  Chancellor's Suite, Rootes Building  Seat B12
CS126-15  28 May 2026  14:00  2h 0m  Panorama Room, Rootes Building  Seat A14`;
  const parsed = parsePastedExamText(freeForm);
  assert.equal(parsed.totalAdded, 2);
  assert.equal(parsed.exams['MA139-15'][0].date, '2026-05-26');
  assert.equal(parsed.exams['MA139-15'][0].time, '09:30');
  assert.equal(parsed.exams['MA139-15'][0].duration, '3h 0m');
  assert.equal(parsed.exams['MA139-15'][0].seat, 'B12');
  assert.equal(parsed.exams['MA139-15'][0].location, "Chancellor's Suite, Rootes Building");

  assert.equal(parsed.exams['CS126-15'][0].date, '2026-05-28');
  assert.equal(parsed.exams['CS126-15'][0].seat, 'A14');
  assert.equal(parsed.exams['CS126-15'][0].location, 'Panorama Room, Rootes Building');

  const tsv = [
    'Module Code\tDate\tStart Time\tDuration\tVenue\tSeat',
    'EC107-30\t02/06/2027\t09:30\t03:00\tSports and Wellness Hub\tC42',
  ].join('\n');
  const parsedTsv = parsePastedExamText(tsv);
  assert.equal(parsedTsv.totalAdded, 1);
  assert.equal(parsedTsv.exams['EC107-30'][0].seat, 'C42');
  assert.equal(parsedTsv.exams['EC107-30'][0].location, 'Sports and Wellness Hub');
});

test('normaliser helpers handle dates, times, durations, and reading times cleanly', () => {
  assert.equal(normaliseExamDate('6/4/2026', { periodStart: '2026-05-18', periodEnd: '2026-06-25' }), '2026-06-04');
  assert.equal(normaliseExamDate('28/05/2026'), '2026-05-28');
  assert.equal(normaliseExamTime('9:10:00'), '09:10');
  assert.equal(normaliseExamDuration('02:30'), '2h 30m');
  assert.equal(normaliseReadingTime('Y'), '20 mins');
  assert.equal(normaliseReadingTime('N'), '');
});

test('2026/27 exam periods calendar and smart release notifications work across phases', () => {
  assert.equal(EXAM_PERIODS_2026_27.length, 8);
  assert.equal(findExamPeriod('Summer 2027')?.id, 'summer-2027');

  // 2026-12-22: December 2026 has ended (18 Dec), January 2027 personalised timetables are out (w/c 7 Dec)
  const dec22 = getActiveExamNotification(new Date('2026-12-22T12:00:00Z'), []);
  assert.equal(dec22?.period.id, 'jan-2027');
  assert.equal(dec22?.phase, 'personalised');

  // Dismissing jan-2027 suppresses it
  const dec22Dismissed = getActiveExamNotification(new Date('2026-12-22T12:00:00Z'), ['jan-2027']);
  assert.equal(dec22Dismissed, null);

  // 2027-04-14: Summer 2027 (priority 1) beats May 2027 / Summer DA (priority 3/4) on general release week
  const apr14 = getActiveExamNotification(new Date('2027-04-14T12:00:00Z'), []);
  assert.equal(apr14?.period.id, 'summer-2027');
  assert.equal(apr14?.phase, 'general');

  // 2027-05-20: Summer 2027 exams are ongoing
  const may20 = getActiveExamNotification(new Date('2027-05-20T12:00:00Z'), []);
  assert.equal(may20?.period.id, 'summer-2027');
  assert.equal(may20?.phase, 'ongoing');

  // 2027-10-01: Outside all 2026/27 windows
  assert.equal(getActiveExamNotification(new Date('2027-10-01T12:00:00Z'), []), null);

  // Status badges
  assert.equal(getExamPeriodStatus(findExamPeriod('dec-2026'), new Date('2026-12-22T12:00:00Z')).key, 'past');
  assert.equal(getExamPeriodStatus(findExamPeriod('jan-2027'), new Date('2026-12-22T12:00:00Z')).key, 'personalised');
  assert.equal(getExamPeriodStatus(findExamPeriod('summer-2027'), new Date('2026-12-22T12:00:00Z')).key, 'upcoming');
});

test('scripts/parse-timetable.mjs CLI parses a .xlsx file cleanly into JSON via --out', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gradewick-exam-test-'));
  try {
    const xlsxPath = path.join(tmpDir, 'EXJUN27.xlsx');
    const outPath = path.join(tmpDir, 'exams.json');
    fs.writeFileSync(xlsxPath, makeSyntheticWarwickXlsx());

    execFileSync(
      process.execPath,
      ['scripts/parse-timetable.mjs', xlsxPath, '--period=Summer 2027', `--out=${outPath}`],
      { cwd: path.resolve('.'), stdio: 'pipe' }
    );

    const output = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.equal(output.period, 'Summer 2027');
    assert.equal(output.periodId, 'summer-2027');
    assert.equal(Object.keys(output.exams).length, 1);
    assert.equal(output.exams['ST120-10'][0].date, '2027-05-28');
    assert.equal(output.exams['ST120-10'][0].readingTime, '20 mins');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
