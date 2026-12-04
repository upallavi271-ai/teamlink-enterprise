// ---------------------------------------------------------------------------
// POSH RECORDS (HR gap area 7): the committee order, the annual return with its due date and acknowledgement, awareness sessions and
// committee workshops with who attended. HR's own bookkeeping, inside the confidential complaints section of Help Desk. Not confidential
// (no complaint appears here), so HR, Admin and the Super Admin may keep it whether or not complaints are switched on.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { NOT_SYSTEM_EMPLOYEE } = require('./systemAccounts');
const { EXITED } = require('./audience');
const attachments = require('./attachments');

const KINDS = ['Constitution order', 'Annual return', 'Awareness session', 'Committee workshop'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const bad = (error, status = 400) => ({ error, status });
const istToday = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isDay = (s) => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const line = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const text = (v, n) => String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, n);
const idsOf = (r) => { try { const v = JSON.parse(r.attendees || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const working = () => prisma.employee.findMany({ where: { AND: [{ employmentStatus: { notIn: EXITED } }, NOT_SYSTEM_EMPLOYEE] }, select: { id: true, name: true, employeeCode: true, department: true }, orderBy: { name: 'asc' } });

const view = (r, today) => ({
  id: r.id, kind: r.kind, title: r.title, year: r.year, dueOn: r.dueOn || '', doneOn: r.doneOn || '', note: r.note || '', attendees: idsOf(r), hasFile: !!r.fileStored, fileName: r.fileName || '',
  overdue: !r.doneOn && !!r.dueOn && r.dueOn < today, createdBy: r.createdByName || '',
});

async function list() {
  const today = istToday();
  const [rows, people] = await Promise.all([prisma.poshRecord.findMany({ orderBy: [{ createdAt: 'desc' }] }), working()]);
  const since = addDays(today, -365);
  const aware = new Set(rows.filter((r) => r.kind === 'Awareness session' && r.doneOn && r.doneOn >= since).flatMap(idsOf));
  const missing = people.filter((p) => !aware.has(p.id));
  const returns = rows.filter((r) => r.kind === 'Annual return');
  const lastYear = Number(today.slice(0, 4)) - 1;
  return {
    kinds: KINDS, rows: rows.map((r) => view(r, today)), people,
    awareness: { total: people.length, covered: people.length - missing.length, missing },
    lastYearReturn: { year: lastYear, filed: returns.some((r) => r.year === lastYear && r.doneOn) },
    overdue: rows.filter((r) => !r.doneOn && r.dueOn && r.dueOn < today).length,
  };
}

async function save(user, id, body) {
  const b = body || {};
  const old = id ? await prisma.poshRecord.findUnique({ where: { id } }) : null;
  if (id && !old) return bad('That record is not there any more.', 404);
  const kind = b.kind || (old && old.kind);
  if (!KINDS.includes(kind)) return bad('Choose what you are recording.');
  const title = line(b.title !== undefined ? b.title : old && old.title, 160) || kind;
  const dates = {};
  for (const k of ['dueOn', 'doneOn']) { // eslint-disable-line no-restricted-syntax
    const v = b[k] !== undefined ? b[k] : old && old[k];
    if (v && !isDay(String(v))) return bad('The date is not valid.');
    dates[k] = v || null;
  }
  if (!dates.dueOn && !dates.doneOn) return bad('Give the date it is due, or the date it was done.');
  const yearRaw = b.year !== undefined ? b.year : old && old.year;
  const year = yearRaw ? Number(yearRaw) : null;
  if (kind === 'Annual return' && !(Number.isInteger(year) && year >= 2013 && year <= 2100)) return bad('Give the year the annual return is for.');
  let attendees = old ? idsOf(old) : [];
  if (Array.isArray(b.attendees)) {
    const known = new Set((await working()).map((p) => p.id));
    attendees = [...new Set(b.attendees.map(String))].filter((x) => known.has(x) || attendees.includes(x));
  }
  const data = { kind, title, year, ...dates, note: text(b.note !== undefined ? b.note : old && old.note, 4000) || null, attendees: attendees.length ? JSON.stringify(attendees) : null };
  const row = id ? await prisma.poshRecord.update({ where: { id }, data }) : await prisma.poshRecord.create({ data: { ...data, createdByName: user.name || null } });
  await logAudit({ userId: user.id, action: id ? 'POSH record changed' : 'POSH record added', entity: 'PoshRecord', entityId: row.id, toValue: `${kind}: ${title}${attendees.length ? `, ${attendees.length} attended` : ''}` });
  return { record: view(row, istToday()) };
}

async function remove(user, id) {
  const r = await prisma.poshRecord.findUnique({ where: { id: String(id) } });
  if (!r) return bad('That record is not there any more.', 404);
  await prisma.poshRecord.delete({ where: { id: r.id } });
  if (r.fileStored) attachments.remove(r.fileStored);
  await logAudit({ userId: user.id, action: 'POSH record removed', entity: 'PoshRecord', entityId: r.id, fromValue: `${r.kind}: ${r.title}` });
  return { ok: true };
}

async function attach(user, id, file) {
  const r = await prisma.poshRecord.findUnique({ where: { id: String(id) } });
  if (!r) return bad('That record is not there any more.', 404);
  if (!file) return bad('Choose a file.');
  let s;
  try { s = attachments.store(file, { allowWord: true }); } catch (e) { return bad(attachments.MESSAGE[e.code] || 'Only PDF, Word and picture files can be attached.'); }
  await prisma.poshRecord.update({ where: { id: r.id }, data: { fileStored: s.billFile, fileName: s.billName, fileMime: s.billMime } });
  if (r.fileStored) attachments.remove(r.fileStored);
  await logAudit({ userId: user.id, action: 'POSH record file attached', entity: 'PoshRecord', entityId: r.id, toValue: s.billName });
  return { ok: true };
}

const raw = (id) => prisma.poshRecord.findUnique({ where: { id: String(id) } });

module.exports = { KINDS, list, save, remove, attach, raw };
