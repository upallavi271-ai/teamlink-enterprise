// Interview Dashboard numbers (premium redesign, founder 2026-12-09). Pure functions over the rows GET /ats/calendar already sends
// (data.recruitment), so every number comes from the same records, and the same permission scope, as the Interview Calendar.
// Nothing here is typed in or made up: no rows, no numbers.

const DAY = 86400000;
const IST = 330 * 60000;

/** The IST calendar day (YYYY-MM-DD) of a moment. */
export const dayOf = (v) => (v ? new Date(new Date(v).getTime() + IST).toISOString().slice(0, 10) : '');
const shift = (day, n) => new Date(new Date(`${day}T00:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);
const span = (from, to) => Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / DAY) + 1;

/** Completed = the interview happened (feedback may still be due); Pending = booked and still to happen; Rescheduled = moved to a new time. */
const COMPLETED = ['COMPLETED', 'PENDING_FEEDBACK', 'FEEDBACK_SUBMITTED', 'FEEDBACK_SENT'];
const PENDING = ['SCHEDULED', 'CONFIRMED', 'STARTED'];
export function bucketOf(status) {
  if (COMPLETED.includes(status)) return 'completed';
  if (PENDING.includes(status)) return 'pending';
  if (status === 'RESCHEDULED') return 'rescheduled';
  return 'other'; // cancelled, did not attend
}

const rowsWithDate = (rows) => (Array.isArray(rows) ? rows : []).filter((r) => r && r.interviewAt);

/** The window the page shows: the last N days up to today. */
export function lastDays(n, now = new Date()) {
  const to = dayOf(now);
  return { from: shift(to, -(n - 1)), to };
}

const empty = () => ({ total: 0, completed: 0, pending: 0, rescheduled: 0, other: 0 });
const count = (rows) => rows.reduce((a, r) => { a.total += 1; a[bucketOf(r.status)] += 1; return a; }, empty());
const pct = (cur, prev) => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null);

/** Trend buckets across the window: daily for a week or less, else 6 equal slices. */
function slices(from, to) {
  const days = span(from, to);
  const n = days <= 7 ? days : 6;
  const size = days / n;
  return Array.from({ length: n }, (_, i) => {
    const a = shift(from, Math.round(i * size));
    const b = i === n - 1 ? to : shift(from, Math.round((i + 1) * size) - 1);
    return { from: a, to: b, label: a === b ? a.slice(5) : `${a.slice(5)}` };
  });
}

const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

/**
 * Everything the dashboard draws, for one window {from, to} (IST days). Interviews dated in the window count, and so does every interview still ahead
 * (a booked interview is pending whatever the window). "vs previous period" compares the days in the window with the same number of days just before.
 */
export function summarize(allRows, win, now = new Date()) {
  const rows = rowsWithDate(allRows);
  const today = dayOf(now);
  const inPast = rows.filter((r) => { const d = dayOf(r.interviewAt); return d >= win.from && d <= win.to; });
  const ahead = rows.filter((r) => dayOf(r.interviewAt) > win.to && dayOf(r.interviewAt) > today);
  const current = [...inPast, ...ahead];
  const len = span(win.from, win.to);
  const prevFrom = shift(win.from, -len);
  const prevTo = shift(win.from, -1);
  const previous = rows.filter((r) => { const d = dayOf(r.interviewAt); return d >= prevFrom && d <= prevTo; });

  const totals = count(current);
  const was = count(inPast);
  const before = count(previous);
  const change = { total: pct(was.total, before.total), completed: pct(was.completed, before.completed), pending: pct(was.pending, before.pending), rescheduled: pct(was.rescheduled, before.rescheduled) };

  const sl = slices(win.from, win.to);
  const trend = sl.map((s) => count(inPast.filter((r) => { const d = dayOf(r.interviewAt); return d >= s.from && d <= s.to; })));
  const series = {
    labels: sl.map((s) => s.label),
    total: trend.map((t) => t.total), completed: trend.map((t) => t.completed), pending: trend.map((t) => t.pending), rescheduled: trend.map((t) => t.rescheduled),
  };

  const byRole = new Map();
  current.forEach((r) => { const t = (r.requirement && r.requirement.title) || 'No role'; byRole.set(t, (byRole.get(t) || 0) + 1); });
  const roles = [...byRole.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([name, n]) => ({ name, n }));

  const byDay = [0, 0, 0, 0, 0, 0, 0];
  current.forEach((r) => { byDay[new Date(`${dayOf(r.interviewAt)}T00:00:00Z`).getUTCDay()] += 1; });
  const busiest = byDay.map((n, i) => ({ n, i })).sort((a, b) => b.n - a.n).slice(0, 2).filter((x) => x.n > 0);

  const soon = rows.filter((r) => bucketOf(r.status) === 'pending' && new Date(r.interviewAt).getTime() >= now.getTime() && new Date(r.interviewAt).getTime() <= now.getTime() + 2 * DAY).length;
  const overdue = rows.filter((r) => ['SCHEDULED', 'CONFIRMED', 'STARTED', 'RESCHEDULED'].includes(r.status) && new Date(r.interviewAt).getTime() < now.getTime()).length;
  const feedbackDue = current.filter((r) => r.status === 'PENDING_FEEDBACK').length;
  const selected = current.filter((r) => r.result === 'Selected').length;
  const decided = current.filter((r) => ['Selected', 'Rejected'].includes(r.result)).length;

  return {
    totals, change, series, roles,
    completionRate: totals.total > 0 ? Math.round((totals.completed / totals.total) * 100) : null,
    insights: {
      soon, overdue, feedbackDue, selected, decided,
      selectionRate: decided > 0 ? Math.round((selected / decided) * 100) : null,
      topRole: roles[0] || null,
      busiest: busiest.map((b) => ({ name: WEEKDAYS[b.i], n: b.n })),
      busiestShare: current.length > 0 && busiest.length ? Math.round((busiest.reduce((a, b) => a + b.n, 0) / current.length) * 100) : null,
    },
    today,
  };
}

/**
 * The table under the charts. Upcoming (default): interviews still to happen or moved to a new time, soonest first. Completed: the latest done.
 * Pending / Rescheduled narrow the upcoming list.
 */
export function tableRows(allRows, tab, now = new Date(), limit = 8) {
  const rows = rowsWithDate(allRows);
  const t = now.getTime();
  const when = (r) => new Date(r.interviewAt).getTime();
  let list;
  if (tab === 'completed') list = rows.filter((r) => bucketOf(r.status) === 'completed').sort((a, b) => when(b) - when(a));
  else {
    const live = rows.filter((r) => ['pending', 'rescheduled'].includes(bucketOf(r.status)) && when(r) >= t - DAY / 2);
    const picked = tab === 'pending' ? live.filter((r) => bucketOf(r.status) === 'pending') : tab === 'rescheduled' ? live.filter((r) => bucketOf(r.status) === 'rescheduled') : live;
    list = picked.sort((a, b) => when(a) - when(b));
  }
  return { rows: list.slice(0, limit), total: list.length };
}
