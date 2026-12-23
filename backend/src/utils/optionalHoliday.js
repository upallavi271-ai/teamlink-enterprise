// ---------------------------------------------------------------------------
// OPTIONAL HOLIDAYS, ONE OF EACH PAIR (founder 2026-12-22: "if one optional holiday is taken another must freeze, per employee";
// "Ramzan taken -> Telangana Formation Day freezes, Bonalu taken -> Bathukamma freezes").
//
//   * Holiday rows of type 'Optional' with the same Holiday.choiceGroup are a choice: each person takes ONE of them. The others freeze
//     for that person only.
//   * Taking one is a LeaveRequest of type 'Optional Holiday' for that one date, approved by the Team Lead like other leave.
//   * It is a PAID HOLIDAY, not leave: once approved, attendance reads that date as a holiday for that person (utils/attendanceDays.js),
//     and nothing that adds up leave days counts it (no balance used, no pay-month quota, no Casual / Sick / Earned).
//   * Waiting or approved freezes the partner; rejected or cancelled frees it again.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const TYPE = 'Optional Holiday';
const LIVE = ['Pending', 'Approved', 'Cancellation Requested'];
const TAKEN = ['Approved', 'Cancellation Requested'];
// for `where` clauses that add up leave days
const NOT_LEAVE = { not: TYPE };

const is = (type) => String(type || '').trim().toLowerCase() === TYPE.toLowerCase();
const day = (v) => String(v || '').slice(0, 10);
const todayIst = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const dmy = (iso) => day(iso).split('-').reverse().join('-');

const optionalRows = () => prisma.holiday.findMany({ where: { type: 'Optional' }, orderBy: { date: 'asc' } });
const partnersOf = (h, rows) => (h.choiceGroup ? rows.filter((x) => x.id !== h.id && x.choiceGroup === h.choiceGroup) : []);

// What each optional holiday means for one person -> Map(holidayId -> { state, because? })
//   state: 'open' | 'pending' | 'taken' | 'frozen' (because = the partner taken) | 'past' | 'on-leave'
async function statesFor(employeeId, rows = null, today = todayIst()) {
  const list = rows || await optionalRows();
  if (!list.length) return new Map();
  const dates = list.map((h) => day(h.date)).sort();
  const reqs = await prisma.leaveRequest.findMany({
    where: { employeeId, status: { in: LIVE }, fromDate: { lte: dates[dates.length - 1] }, toDate: { gte: dates[0] } },
    select: { type: true, status: true, fromDate: true, toDate: true },
  });
  const own = (h) => reqs.find((r) => is(r.type) && day(r.fromDate) === day(h.date));
  return new Map(list.map((h) => {
    const mine = own(h);
    if (mine) return [h.id, { state: mine.status === 'Pending' ? 'pending' : 'taken' }];
    const other = partnersOf(h, list).find((x) => own(x));
    if (other) return [h.id, { state: 'frozen', because: { name: other.name, date: day(other.date) } }];
    if (day(h.date) < today) return [h.id, { state: 'past' }];
    const away = reqs.some((r) => day(r.fromDate) <= day(h.date) && day(r.toDate || r.fromDate) >= day(h.date));
    return [h.id, { state: away ? 'on-leave' : 'open' }];
  }));
}

// What stops this person taking the optional holiday of that date (null = nothing). A second request for the same day is refused by the
// duplicate check of the leave form. self: the person is applying for themselves.
async function refusal({ employeeId, date, self = false }) {
  const rows = await optionalRows();
  const h = rows.find((x) => day(x.date) === day(date));
  if (!h) return 'That date is not an optional holiday on the holiday calendar.';
  if (self && day(date) < todayIst()) return `${h.name} has passed: an optional holiday is taken before its date.`;
  const st = (await statesFor(employeeId, rows)).get(h.id);
  if (st.state === 'frozen') {
    return `${h.name} is frozen ${self ? 'for you' : 'for this person'}: ${st.because.name} (${dmy(st.because.date)}) is already taken, and only one of the two can be taken.`;
  }
  return null;
}

// ---- attendance ---------------------------------------------------------------
const isTaken = (l) => is(l.type) && TAKEN.includes(l.status);

// The approved ones among these leave rows -> Map(`${employeeId}|${date}` -> the holiday's name)
function takenDays(leaves, holidays) {
  const names = new Map(holidays.filter((h) => h.type === 'Optional').map((h) => [day(h.date), h.name]));
  return new Map(leaves.filter(isTaken).map((l) => [`${l.employeeId}|${day(l.fromDate)}`, `${names.get(day(l.fromDate)) || 'Optional holiday'} (optional holiday)`]));
}

// ---- the holiday calendar -----------------------------------------------------
// Make `id` and `withId` one choice (withId empty: no partner). -> an error message, or null when done.
async function setPartner(id, withId) {
  const rows = await optionalRows();
  const me = rows.find((r) => r.id === id);
  if (!me) return withId ? 'Only an optional holiday can be part of a choice.' : null;
  const other = withId ? rows.find((r) => r.id === withId) : null;
  if (withId && (!other || other.id === id)) return 'Pick another optional holiday to choose with.';
  const leaving = [me.choiceGroup, other && other.choiceGroup].filter(Boolean);
  if (leaving.length) await prisma.holiday.updateMany({ where: { choiceGroup: { in: leaving } }, data: { choiceGroup: null } });
  if (other) await prisma.holiday.updateMany({ where: { id: { in: [id, other.id] } }, data: { choiceGroup: `pair-${id}` } });
  return null;
}

// A holiday that stops being optional leaves its choice (and frees its partner).
async function dropFromChoice(holiday) {
  if (holiday && holiday.choiceGroup) await prisma.holiday.updateMany({ where: { choiceGroup: holiday.choiceGroup }, data: { choiceGroup: null } });
}

module.exports = {
  TYPE, LIVE, NOT_LEAVE, is, isTaken, optionalRows, partnersOf, statesFor, refusal, takenDays, setPartner, dropFromChoice, todayIst,
};
