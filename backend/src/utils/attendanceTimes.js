// ---------------------------------------------------------------------------
// HOW MANY TIMES (founder 2026-12-31) - Attendance -> Dashboard -> Attendance report.
//
// Under Absent / Half day / On leave / Late / Early logout of a period of more than one day, the people can be split by how many of those
// days each person has: "1 or more", "Exactly 1 / 2 / 3", "2 / 3 / 5 or more". The screen counts the days it lists; the report's Excel
// takes the same choice as ?times=eq:2 (exactly 2 days) or ?times=ge:3 (3 or more days) and keeps only those people's days, so the file
// has the same rows as the list.
// ---------------------------------------------------------------------------
const SPEC = /^(eq|ge):(\d{1,3})$/;

// 'eq:2' -> { op: 'eq', n: 2 }; anything else (also 'ge:0') -> null (no filter)
function parseTimes(raw) {
  const m = SPEC.exec(String(raw || ''));
  if (!m || Number(m[2]) < 1) return null;
  return { op: m[1], n: Number(m[2]) };
}

// the rows (one per person per day) of the people who have that many of them; rows need an employeeId
function filterByTimes(rows, spec) {
  if (!spec) return rows;
  const per = new Map();
  rows.forEach((x) => per.set(x.employeeId, (per.get(x.employeeId) || 0) + 1));
  return rows.filter((x) => (spec.op === 'eq' ? per.get(x.employeeId) === spec.n : per.get(x.employeeId) >= spec.n));
}

// words for a file name / title: "exactly 2 times", "3 or more times"
function timesWords(spec) {
  if (!spec) return '';
  if (spec.op === 'eq') return `exactly ${spec.n} ${spec.n === 1 ? 'time' : 'times'}`;
  return `${spec.n} or more times`;
}

module.exports = { parseTimes, filterByTimes, timesWords };
