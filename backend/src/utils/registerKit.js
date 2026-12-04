// ---------------------------------------------------------------------------
// A SMALL KIT FOR HR'S OWN REGISTERS (HR gap areas 8-11, 2026-12-04): checking a typed record against a field list, saving it with an
// audit line, and the usual helpers. The HR budget, internal openings, contract workers and remote-work registers use it.
// Field: { key, type: text|long|date|month|int|money|bool|select, label, required, max, options, min }
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const bad = (error, status = 400) => ({ error, status });
const istToday = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const gap = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const isDay = (s) => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
const rolesOf = (u) => [u && u.role, u && u.hrmsRole, u && u.accountsRole];
const hasRole = (u, list) => rolesOf(u).some((r) => list.includes(r));
const isSuper = (u) => hasRole(u, ['SUPER_ADMIN']);
const isHr = (u) => [u && u.role, u && u.hrmsRole].some((r) => ['HR', 'ADMIN', 'SUPER_ADMIN'].includes(r));
const yes = (v) => v === true || v === 'true';
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;

// body + the old row -> { data } with only the listed keys, or { error }
function clean(fields, body, old) {
  const data = {};
  for (const f of fields) { // eslint-disable-line no-restricted-syntax
    let v = body[f.key] !== undefined ? body[f.key] : (old ? old[f.key] : undefined);
    const label = f.label || f.key;
    const empty = v === undefined || v === null || v === '';
    if (empty) {
      if (f.required) return bad(`Please fill in "${label}".`);
      if (f.type === 'bool') data[f.key] = false; else data[f.key] = null;
      continue; // eslint-disable-line no-continue
    }
    if (f.type === 'bool') v = yes(v);
    else if (f.type === 'date') { v = String(v).slice(0, 10); if (!isDay(v)) return bad(`"${label}" is not a valid date.`); }
    else if (f.type === 'month') { v = String(v); if (!isMonth(v)) return bad(`"${label}" is not a valid month.`); }
    else if (f.type === 'int' || f.type === 'money') {
      v = Number(v);
      const min = f.min !== undefined ? f.min : 0;
      if (!Number.isFinite(v) || v < min || (f.max !== undefined && v > f.max) || (f.type === 'int' && !Number.isInteger(v))) return bad(`"${label}" must be a number${f.max !== undefined ? ` from ${min} to ${f.max}` : ` of ${min} or more`}.`);
      if (f.type === 'money') v = money(v);
    } else if (f.type === 'select') {
      v = String(v);
      if (!f.options.includes(v)) return bad(`Choose "${label}" from the list.`);
    } else v = String(v).replace(/\r/g, '').trim().slice(0, f.max || (f.type === 'long' ? 8000 : 200));
    if (f.required && v === '') return bad(`Please fill in "${label}".`);
    data[f.key] = v === '' ? null : v;
  }
  const from = data.fromDate || data.startOn || data.openOn || data.agreementStart;
  const to = data.toDate || data.endOn || data.closesOn || data.agreementEnd;
  if (from && to && to < from) return bad('The end date is before the start date.');
  return { data };
}

const audit = (user, action, entity, entityId, words) => logAudit({ userId: user ? user.id : null, action, entity, entityId, ...(words ? { toValue: String(words).slice(0, 200) } : {}) });

// Add or change one row of a register. extra: columns the caller sets itself. -> { row } | { error, status }
async function save(user, model, entity, fields, id, body, extra = {}, words = (r) => r.title || r.name || '') {
  const old = id ? await prisma[model].findUnique({ where: { id: String(id) } }) : null;
  if (id && !old) return bad('That record is not there any more.', 404);
  const c = clean(fields, body || {}, old);
  if (c.error) return c;
  const data = { ...c.data, ...(typeof extra === 'function' ? extra(old, c.data) : extra) };
  const row = old ? await prisma[model].update({ where: { id: old.id }, data }) : await prisma[model].create({ data });
  await audit(user, `${entity} ${old ? 'changed' : 'added'}`, entity, row.id, words(row));
  return { row };
}
async function remove(user, model, entity, id, words = (r) => r.title || r.name || '') {
  const old = await prisma[model].findUnique({ where: { id: String(id) } });
  if (!old) return bad('That record is not there any more.', 404);
  await prisma[model].delete({ where: { id: old.id } });
  await audit(user, `${entity} removed`, entity, old.id, words(old));
  return { ok: true };
}

// An AppSetting kept as JSON, with defaults.
async function setting(key, defaults) {
  const row = await prisma.appSetting.findUnique({ where: { key } }).catch(() => null);
  let v = {};
  try { v = JSON.parse((row && row.value) || '{}') || {}; } catch { v = {}; }
  return { ...defaults, ...v };
}
async function saveSetting(user, key, value, action) {
  const text = JSON.stringify(value);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: text, updatedById: user.id }, update: { value: text, updatedById: user.id } });
  await audit(user, action, 'Settings', key, text);
  return value;
}

const ownEmployee = (user) => prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true, name: true, employeeCode: true, department: true, designation: true, reportingManagerId: true } });

module.exports = { bad, istToday, addDays, gap, isDay, isMonth, hasRole, isSuper, isHr, yes, money, clean, save, remove, setting, saveSetting, audit, ownEmployee };
