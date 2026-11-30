'use strict';
// ---------------------------------------------------------------------------
// WORK FROM HOME (founder 2026-11-30: "give me the button for the work from
// home features so that I give which employee is suitable").
//
// The Super Admin picks the people and the days (First day, and a Last day or
// "until I stop it"). On a working day inside those dates such a person reads
// "Present - work from home" without any check-in (utils/attendanceDays.js
// loadDays), so every screen and payroll count the day as worked.
//
// It only fills a day that would otherwise be EMPTY. A punch, a mark made by
// hand (for example Absent), an applied or approved leave, a holiday and a week
// off all stay exactly as they are. Days after a person's last working day are
// never filled. Nothing is written to the attendance records: remove the person
// and the days read as they did before.
//
// Stored in AppSetting "attendance.workFromHome" (no schema change):
//   [{ id, employeeId, from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' | null,
//      addedBy, addedAt, changedBy, changedAt }]
// ---------------------------------------------------------------------------

const crypto = require('crypto');

const KEY = 'attendance.workFromHome';
const MAX_BACK_DAYS = 62; // how far back a First day may reach (the same span as marking many days at once)
const LEFT = ['Relieved', 'Exited', 'Terminated'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const isDay = (s) => {
  if (!ISO.test(String(s || ''))) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const shiftDay = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayWords = (s) => (isDay(s) ? `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}` : '');
const periodWords = (p) => `from ${dayWords(p.from)}${p.to ? ` to ${dayWords(p.to)}` : ' until stopped'}`;

function parse(value) {
  let list = null;
  try { list = JSON.parse(value || '[]'); } catch { list = null; }
  return (Array.isArray(list) ? list : []).filter((p) => p && p.id && p.employeeId && isDay(p.from) && (!p.to || (isDay(p.to) && p.to >= p.from)));
}

async function list(db) {
  const row = await db.appSetting.findUnique({ where: { key: KEY } });
  return row ? parse(row.value) : [];
}

async function write(db, entries, userId) {
  const value = JSON.stringify(entries);
  await db.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value, updatedById: userId || null }, update: { value, updatedById: userId || null } });
}

// The last working day of the people in `ids` who have one; null = the person has left and no last working day is on file.
async function endsOf(db, ids) {
  const out = new Map();
  if (!ids.length) return out;
  const [people, exits] = await Promise.all([
    db.employee.findMany({ where: { id: { in: ids } }, select: { id: true, employmentStatus: true } }),
    require('./exitDate').exitDatesFor(ids), // eslint-disable-line global-require
  ]);
  people.forEach((e) => {
    if (exits.has(e.id)) out.set(e.id, exits.get(e.id).date);
    else if (LEFT.includes(e.employmentStatus)) out.set(e.id, null);
  });
  return out;
}

// Map(employeeId -> [{ from, to }]) for the attendance reader, already cut at each person's last working day.
async function periodsFor(db, ids) {
  const out = new Map();
  if (!ids || !ids.length) return out;
  const wanted = new Set(ids);
  const entries = (await list(db)).filter((p) => wanted.has(p.employeeId));
  if (!entries.length) return out;
  const ends = await endsOf(db, [...new Set(entries.map((p) => p.employeeId))]);
  entries.forEach((p) => {
    let { to } = p;
    if (ends.has(p.employeeId)) {
      const last = ends.get(p.employeeId);
      if (!last || last < p.from) return; // left: never filled after the last day, and not at all when that day is unknown
      if (!to || to > last) to = last;
    }
    if (!out.has(p.employeeId)) out.set(p.employeeId, []);
    out.get(p.employeeId).push({ from: p.from, to: to || null });
  });
  return out;
}

const covers = (periods, date) => !!periods && periods.some((p) => date >= p.from && (!p.to || date <= p.to));

// Two periods of one person may not share a day.
const overlaps = (a, b) => a.from <= (b.to || '9999-12-31') && b.from <= (a.to || '9999-12-31');

class WfhError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function checkDates(from, to) {
  if (!isDay(from)) throw new WfhError('Pick the first day of work from home.');
  if (to && !isDay(to)) throw new WfhError('The last day is not a date.');
  if (to && to < from) throw new WfhError('The last day is before the first day.');
}
function checkNotTooOld(from, today) {
  const oldest = shiftDay(today, -MAX_BACK_DAYS);
  if (from < oldest) throw new WfhError(`The first day can be ${dayWords(oldest)} at the earliest. For older days, mark attendance by hand.`);
}

// -> { added: [entry], skipped: [{ employeeId, name, reason }] }
async function add(db, { employeeIds, from, to }, actor, today) {
  const ids = [...new Set((Array.isArray(employeeIds) ? employeeIds : []).map(String).filter(Boolean))];
  if (!ids.length) throw new WfhError('Tick at least one employee.');
  const last = to || null;
  checkDates(from, last);
  checkNotTooOld(from, today);
  const people = await db.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, employmentStatus: true } });
  const ends = await endsOf(db, people.map((e) => e.id));
  return db.$transaction(async (tx) => {
    const entries = await list(tx);
    const added = []; const skipped = [];
    people.forEach((e) => {
      const skip = (reason) => skipped.push({ employeeId: e.id, name: e.name, reason });
      if (LEFT.includes(e.employmentStatus)) return skip('has left the company');
      if (ends.get(e.id) && ends.get(e.id) < from) return skip(`last working day is ${dayWords(ends.get(e.id))}`);
      const clash = entries.find((p) => p.employeeId === e.id && overlaps(p, { from, to: last }));
      if (clash) return skip(`already on work from home ${periodWords(clash)}`);
      const entry = { id: crypto.randomUUID(), employeeId: e.id, from, to: last, addedBy: actor.name, addedAt: new Date().toISOString() };
      entries.push(entry); added.push({ ...entry, name: e.name });
      return null;
    });
    if (added.length) await write(tx, entries, actor.id);
    return { added, skipped };
  });
}

// Change the dates of one entry. -> { before, entry }
async function change(db, id, patch, actor, today) {
  return db.$transaction(async (tx) => {
    const entries = await list(tx);
    const entry = entries.find((p) => p.id === id);
    if (!entry) throw new WfhError('That work from home entry is no longer there. Reopen the window.', 404);
    const before = { ...entry };
    const from = patch.from === undefined ? entry.from : patch.from;
    const to = patch.to === undefined ? entry.to : (patch.to || null);
    checkDates(from, to);
    if (from !== before.from) checkNotTooOld(from < before.from ? from : before.from, today);
    const clash = entries.find((p) => p.id !== id && p.employeeId === entry.employeeId && overlaps(p, { from, to }));
    if (clash) throw new WfhError(`These dates overlap another entry of the same person (${periodWords(clash)}).`);
    Object.assign(entry, { from, to, changedBy: actor.name, changedAt: new Date().toISOString() });
    await write(tx, entries, actor.id);
    return { before, entry };
  });
}

async function remove(db, id, actor) {
  return db.$transaction(async (tx) => {
    const entries = await list(tx);
    const entry = entries.find((p) => p.id === id);
    if (!entry) throw new WfhError('That work from home entry is no longer there. Reopen the window.', 404);
    await write(tx, entries.filter((p) => p.id !== id), actor.id);
    return entry;
  });
}

module.exports = {
  KEY, MAX_BACK_DAYS, LEFT, WfhError, parse, list, periodsFor, endsOf, covers, overlaps, periodWords, dayWords, shiftDay, add, change, remove,
};
