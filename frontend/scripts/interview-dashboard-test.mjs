// node scripts/interview-dashboard-test.mjs - the Interview Dashboard numbers (pages/ats/interviewDashboardData.js)
import assert from 'node:assert/strict';
import { bucketOf, lastDays, summarize, tableRows } from '../src/pages/ats/interviewDashboardData.js';

const now = new Date('2026-12-09T06:00:00Z'); // 11:30 IST
const row = (id, at, status, over = {}) => ({ id, interviewAt: at, status, requirement: { title: 'Java Developer' }, result: '—', ...over });
const rows = [
  row(1, '2026-12-08T05:00:00Z', 'COMPLETED', { result: 'Selected' }),
  row(2, '2026-12-07T05:00:00Z', 'PENDING_FEEDBACK'),
  row(3, '2026-12-10T05:00:00Z', 'SCHEDULED'),
  row(4, '2026-12-12T05:00:00Z', 'RESCHEDULED', { requirement: { title: 'Data Analyst' } }),
  row(5, '2026-12-05T05:00:00Z', 'CANCELLED'),
  row(6, '2026-11-30T05:00:00Z', 'COMPLETED', { result: 'Rejected' }), // before a 7-day window, inside the previous one
  row(7, null, 'SCHEDULED'), // no date: left out
];

assert.equal(bucketOf('FEEDBACK_SENT'), 'completed');
assert.equal(bucketOf('CONFIRMED'), 'pending');
assert.equal(bucketOf('RESCHEDULED'), 'rescheduled');
assert.equal(bucketOf('NO_SHOW'), 'other');

const win = lastDays(7, now);
assert.deepEqual(win, { from: '2026-12-03', to: '2026-12-09' });
const s = summarize(rows, win, now);
// window: 1, 2, 5 in the last 7 days; 3 and 4 are still ahead and count too; 6 and the undated row do not
assert.deepEqual(s.totals, { total: 5, completed: 2, pending: 1, rescheduled: 1, other: 1 });
assert.equal(s.completionRate, 40);
assert.equal(s.change.total, 200); // the 7 days before hold interview 6 only: 3 in the window vs 1 -> +200%
assert.equal(s.change.completed, 100); // 2 vs 1
assert.equal(s.change.rescheduled, null); // nothing to compare with
assert.deepEqual(s.roles, [{ name: 'Java Developer', n: 4 }, { name: 'Data Analyst', n: 1 }]);
assert.equal(s.insights.feedbackDue, 1);
assert.equal(s.insights.selected, 1);
assert.equal(s.insights.soon, 1); // interview 3, tomorrow
assert.equal(s.series.total.reduce((a, b) => a + b, 0), 3); // only the days of the window
assert.equal(s.series.labels.length, 7);

// no rows: zeros, no rate, no percentages, nothing invented
const z = summarize([], win, now);
assert.deepEqual(z.totals, { total: 0, completed: 0, pending: 0, rescheduled: 0, other: 0 });
assert.equal(z.completionRate, null);
assert.equal(z.change.total, null);
assert.deepEqual(z.roles, []);

// the table
assert.deepEqual(tableRows(rows, 'upcoming', now).rows.map((r) => r.id), [3, 4]);
assert.deepEqual(tableRows(rows, 'pending', now).rows.map((r) => r.id), [3]);
assert.deepEqual(tableRows(rows, 'rescheduled', now).rows.map((r) => r.id), [4]);
assert.deepEqual(tableRows(rows, 'completed', now).rows.map((r) => r.id), [1, 2, 6]);
console.log('interview dashboard data: ok');
