import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyActivitySeries, reportingDay} from '../public/labs/activity-series.js';

const dayNumber = iso => Date.parse(iso + 'T00:00:00Z') / 86400000;
const today = dayNumber('2026-04-02');
const empty = day => ({day, newMembers:0, active:0, posts:0, ink:0});
const report = {
  today, span:7, coverage:Date.parse('2026-03-31T04:00:00Z'),
  history:[], signups:[],
};

test('Boston midnight follows both changes of UTC offset', () => {
  for (const [timestamp, date] of [
    ['2026-03-08T04:59:59Z','2026-03-07'], ['2026-03-08T05:00:00Z','2026-03-08'],
    ['2026-03-09T03:59:59Z','2026-03-08'], ['2026-03-09T04:00:00Z','2026-03-09'],
    ['2026-11-01T04:00:00Z','2026-11-01'], ['2026-11-02T04:59:59Z','2026-11-01'],
    ['2026-11-02T05:00:00Z','2026-11-02'],
  ]) assert.equal(reportingDay(Date.parse(timestamp)), dayNumber(date));
});

test('daily rows start at coverage, cross month end and fill only measured empty days', () => {
  const first = dayNumber('2026-03-31');
  const series = dailyActivitySeries({
    ...report,
    history:[{day:today, active:2, posts:0, ink:0}, {day:first, active:2, posts:3, ink:22}],
    signups:[{day:today, signups:1}],
    // The same two members visited both days. Daily counts come from history.
    period:{active:2},
  });
  assert.deepEqual(series, [
    {...empty(first), active:2, posts:3, ink:22},
    empty(first + 1),
    {...empty(today), newMembers:1, active:2},
  ]);
});

test('today, seven days and thirty days include exactly their available calendar dates', () => {
  for (const span of [1, 7, 30]) {
    const series = dailyActivitySeries({
      ...report, span, coverage:Date.parse('2025-01-01T12:00:00Z'),
      signups:[{day:today, signups:3}],
    });
    assert.equal(series.length, span);
    assert.equal(series[0].day, today - span + 1);
    assert.deepEqual(series.at(-1), {...empty(today), newMembers:3});
  }
});
