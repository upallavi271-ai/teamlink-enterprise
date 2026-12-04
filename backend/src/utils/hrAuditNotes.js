// ---------------------------------------------------------------------------
// WHAT HR WRITES AGAINST A FLAGGED ITEM, and the limits the lists use (HR gap area 5, 2026-12-03).
//
// The HR audit checks stay read-only on everybody's records. The only things written here are:
//   * HrAuditNote   HR's own proof or explanation against a flagged item (an approval for a salary change, work-completion proof for a
//                   vendor bill, a contract-labour review, why a full and final is late, "accounts closed" for a leaver, an exit
//                   interview, a retention action). A note never changes the record it is about.
//   * AppSetting "hraudit.limits"   the numbers the lists compare against. The defaults are the numbers the checks always used.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');

const LIMITS_KEY = 'hraudit.limits';
const DEFAULTS = {
  lateLimit: 5, absentLimit: 3, helpdeskDays: 3, correctionsPerMonth: 5, requestDays: 7, officeFrom: 7, officeTo: 21, watchSignals: 3,
};
const BOUNDS = {
  lateLimit: [1, 30, 'Late marks in 30 days'],
  absentLimit: [1, 30, 'Days absent in 30 days'],
  helpdeskDays: [1, 90, 'Days a Help Desk ticket may stay open'],
  correctionsPerMonth: [1, 31, 'Attendance corrections allowed in a month'],
  requestDays: [1, 90, 'Days a request may wait'],
  officeFrom: [0, 12, 'Office hours start (24 hour clock)'],
  officeTo: [13, 24, 'Office hours end (24 hour clock)'],
  watchSignals: [2, 6, 'Signs needed to appear in the watch list'],
};

// kind -> { words, needs: fields that must be filled }
const KINDS = {
  salaryApproval: { words: 'Approval for a salary change', needs: ['note'] },
  vendorWork: { words: 'Work-completion proof for a vendor bill', needs: ['note'] },
  clraReview: { words: 'Contract labour review', needs: ['note', 'onDate'] },
  fnfDelay: { words: 'Reason a full and final is late', needs: ['note'] },
  accountsClosed: { words: 'Email and other accounts closed', needs: ['note', 'onDate'] },
  exitInterview: { words: 'Exit interview', needs: ['onDate'] },
  retentionAction: { words: 'Retention action', needs: ['title', 'dueOn'] },
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s) => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const text = (v, max) => String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, max);
const bad = (error, status = 400) => ({ error, status });

async function limits() {
  const row = await prisma.appSetting.findUnique({ where: { key: LIMITS_KEY } }).catch(() => null);
  let saved = {};
  try { saved = JSON.parse((row && row.value) || '{}') || {}; } catch { saved = {}; }
  const out = { ...DEFAULTS };
  Object.keys(DEFAULTS).forEach((k) => {
    const n = Number(saved[k]);
    if (Number.isInteger(n) && n >= BOUNDS[k][0] && n <= BOUNDS[k][1]) out[k] = n;
  });
  return out;
}

async function saveLimits(body, user) {
  const now = await limits();
  const next = { ...now };
  for (const k of Object.keys(DEFAULTS)) { // eslint-disable-line no-restricted-syntax
    if (body[k] === undefined || body[k] === '') continue; // eslint-disable-line no-continue
    const n = Number(body[k]);
    if (!Number.isInteger(n) || n < BOUNDS[k][0] || n > BOUNDS[k][1]) return bad(`"${BOUNDS[k][2]}" is a whole number from ${BOUNDS[k][0]} to ${BOUNDS[k][1]}.`);
    next[k] = n;
  }
  const value = JSON.stringify(next);
  await prisma.appSetting.upsert({ where: { key: LIMITS_KEY }, create: { key: LIMITS_KEY, value, updatedById: user.id }, update: { value, updatedById: user.id } });
  await logAudit({ userId: user.id, action: 'HR audit limits changed', entity: 'HrAudit', entityId: 'limits', fromValue: JSON.stringify(now), toValue: value });
  return { limits: next };
}

const view = (n) => ({
  id: n.id, kind: n.kind, words: KINDS[n.kind] ? KINDS[n.kind].words : n.kind, subjectId: n.subjectId, employeeId: n.employeeId,
  title: n.title || '', note: n.note || '', data: (() => { try { return JSON.parse(n.data || '{}') || {}; } catch { return {}; } })(),
  onDate: n.onDate || '', dueOn: n.dueOn || '', status: n.status || '', fileName: n.fileName || '', hasFile: !!n.fileStored,
  createdByName: n.createdByName || '', createdAt: n.createdAt,
});

async function list(kind, subjectId) {
  const where = {};
  if (kind) where.kind = kind;
  if (subjectId) where.subjectId = subjectId;
  const rows = await prisma.hrAuditNote.findMany({ where, orderBy: { createdAt: 'desc' }, take: 1000 });
  return rows.map(view);
}

// Map(subjectId -> the newest note of one kind)
async function newestBy(kind) {
  const rows = await prisma.hrAuditNote.findMany({ where: { kind }, orderBy: { createdAt: 'desc' } });
  const out = new Map();
  rows.forEach((r) => { if (!out.has(r.subjectId)) out.set(r.subjectId, r); });
  return out;
}

function clean(body, kind) {
  const spec = KINDS[kind];
  if (!spec) return bad('That kind of note is not known.');
  const data = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : {};
  const kept = {};
  Object.keys(data).slice(0, 20).forEach((k) => { kept[k.slice(0, 40)] = typeof data[k] === 'boolean' ? data[k] : text(data[k], 1000); });
  const row = {
    title: text(body.title, 160) || null,
    note: text(body.note, 4000) || null,
    data: Object.keys(kept).length ? JSON.stringify(kept) : null,
    onDate: body.onDate ? String(body.onDate) : null,
    dueOn: body.dueOn ? String(body.dueOn) : null,
    status: text(body.status, 40) || null,
  };
  if (row.onDate && !isDay(row.onDate)) return bad('The date is not valid.');
  if (row.dueOn && !isDay(row.dueOn)) return bad('The due date is not valid.');
  const missing = spec.needs.filter((f) => !row[f]);
  if (missing.length) {
    const words = { note: 'what you checked', onDate: 'the date', dueOn: 'the due date', title: 'the action' };
    return bad(`Please fill in ${missing.map((m) => words[m]).join(' and ')}.`);
  }
  return { row };
}

async function add(body, user) {
  const kind = String(body.kind || '');
  const c = clean(body, kind);
  if (c.error) return c;
  const subjectId = text(body.subjectId, 80);
  if (kind !== 'retentionAction' && !subjectId) return bad('What the note is about is missing.');
  let employeeId = text(body.employeeId, 80) || null;
  if (employeeId && !(await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true } }))) employeeId = null;
  const row = await prisma.hrAuditNote.create({
    data: { ...c.row, kind, subjectId: subjectId || 'company', employeeId, status: c.row.status || (kind === 'retentionAction' ? 'Open' : null), createdById: user.id, createdByName: user.name || null },
  });
  await logAudit({ userId: user.id, action: `HR audit note added: ${KINDS[kind].words}`, entity: 'HrAuditNote', entityId: row.id, toValue: (row.title || row.note || row.onDate || '').slice(0, 200) });
  return { note: view(row) };
}

async function update(id, body, user) {
  const old = await prisma.hrAuditNote.findUnique({ where: { id } });
  if (!old) return bad('That note is not there any more.', 404);
  const merged = { ...view(old), ...body };
  const c = clean(merged, old.kind);
  if (c.error) return c;
  const row = await prisma.hrAuditNote.update({ where: { id }, data: c.row });
  await logAudit({ userId: user.id, action: `HR audit note changed: ${KINDS[old.kind] ? KINDS[old.kind].words : old.kind}`, entity: 'HrAuditNote', entityId: id, fromValue: `${old.status || ''} ${old.note || ''}`.trim().slice(0, 200), toValue: `${row.status || ''} ${row.note || ''}`.trim().slice(0, 200) });
  return { note: view(row) };
}

async function remove(id, user) {
  const old = await prisma.hrAuditNote.findUnique({ where: { id } });
  if (!old) return bad('That note is not there any more.', 404);
  await prisma.hrAuditNote.delete({ where: { id } });
  if (old.fileStored) require('./attachments').remove(old.fileStored); // eslint-disable-line global-require
  await logAudit({ userId: user.id, action: `HR audit note removed: ${KINDS[old.kind] ? KINDS[old.kind].words : old.kind}`, entity: 'HrAuditNote', entityId: id, fromValue: (old.title || old.note || '').slice(0, 200) });
  return { ok: true };
}

async function setFile(id, stored, user) {
  const old = await prisma.hrAuditNote.findUnique({ where: { id } });
  if (!old) return bad('That note is not there any more.', 404);
  const row = await prisma.hrAuditNote.update({ where: { id }, data: { fileStored: stored.billFile, fileName: stored.billName, fileMime: stored.billMime } });
  if (old.fileStored) require('./attachments').remove(old.fileStored); // eslint-disable-line global-require
  await logAudit({ userId: user.id, action: 'HR audit note file attached', entity: 'HrAuditNote', entityId: id, toValue: row.fileName });
  return { note: view(row) };
}

const raw = (id) => prisma.hrAuditNote.findUnique({ where: { id } });

module.exports = { DEFAULTS, BOUNDS, KINDS, limits, saveLimits, list, newestBy, add, update, remove, setFile, raw, view };
