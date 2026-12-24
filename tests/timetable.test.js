import test from 'node:test';
import assert from 'node:assert/strict';

import { parseIcal, ttEventTypeTag, ttModuleKey } from '../js/views/timetable.js';

test('parseIcal treats Warwick Tabula VALUE=DATE-TIME events as timed, not all-day', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:tabula-timed-1',
    'DTSTART;VALUE=DATE-TIME:20270112T110000Z',
    'DTEND;VALUE=DATE-TIME:20270112T120000Z',
    'SUMMARY:CS261 Software Engineering CS261L',
    'LOCATION:L3 (2nd Floor)',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:tabula-allday-1',
    'DTSTART;VALUE=DATE:20270115',
    'DTEND;VALUE=DATE:20270116',
    'SUMMARY:Term 2 Study Day',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:bare-allday-1',
    'DTSTART:20270118',
    'SUMMARY:Reading Day',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const events = parseIcal(ics);
  assert.equal(events.length, 3);

  const timed = events.find((e) => e.uid === 'tabula-timed-1');
  assert.equal(timed.allDay, false);
  assert.equal(timed.start.toISOString(), '2027-01-12T11:00:00.000Z');
  assert.equal(timed.end.toISOString(), '2027-01-12T12:00:00.000Z');

  const allDayParam = events.find((e) => e.uid === 'tabula-allday-1');
  assert.equal(allDayParam.allDay, true);

  const allDayBare = events.find((e) => e.uid === 'bare-allday-1');
  assert.equal(allDayBare.allDay, true);
});

test('ttModuleKey and ttEventTypeTag handle numeric and alphanumeric Warwick codes', () => {
  assert.equal(ttModuleKey('CS261 Software Engineering CS261L'), 'CS261');
  assert.equal(ttEventTypeTag('CS261 Software Engineering CS261L'), 'Lecture');

  assert.equal(ttModuleKey('ES2C7 Engineering Mathematics and Data Analytics ES2C7L {1-10}'), 'ES2C7');
  assert.equal(ttEventTypeTag('ES2C7 Engineering Mathematics and Data Analytics ES2C7L {1-10}'), 'Lecture');

  assert.equal(ttModuleKey('ES2D6 Semiconductor Materials and Devices ES2D6P lab'), 'ES2D6');
  assert.equal(ttEventTypeTag('ES2D6 Semiconductor Materials and Devices ES2D6P lab'), 'Practical');

  assert.equal(ttModuleKey('ES2C0 Analogue Electronic Design ES2C0L (in IMC0.02)'), 'ES2C0');
  assert.equal(ttEventTypeTag('ES2C0 Analogue Electronic Design ES2C0L (in IMC0.02)'), 'Lecture');

  assert.equal(ttModuleKey('ES2E3/ES3B2L {30}'), 'ES2E3');
  assert.equal(ttEventTypeTag('ES2E3/ES3B2L {30}'), 'Lecture');

  assert.equal(ttModuleKey('CS241 Operating Systems and Computer Networks CS241L revision {32}'), 'CS241');
  assert.equal(ttEventTypeTag('CS241 Operating Systems and Computer Networks CS241L revision {32}'), 'Lecture');
});
