// ---------------------------------------------------------------------------
// COMPLIANCE CALENDAR, STATUTORY RECORDS, SELF-AUDITS AND AUDIT FINDINGS (founder 2026-11-25 "yes"; HR audit questions 150-160,
// 439-449, 487-493). Lives inside Administration > HR audit checks as extra sections; there is no menu entry of its own.
//
// ADDITIVE. It writes only its six Compliance* tables (and the audit log). It READS Employee, SalaryStructure and the exit records
// for the gratuity register, and changes none of them. Payroll, PF, ESI and PT are not touched.
//
//   calendar    obligations that fall due again and again (PF on the 15th, the TDS return every quarter ...), with an owner and a
//               person to escalate to; each period is marked done with the challan or acknowledgement number, or "not applicable".
//               Nothing is due before the day HR started it, so a new list does not open with months of "overdue".
//   records     notices, penalties, inspections, registrations and licences (with renewal dates), law changes.
//   audits      a self-audit with a checklist, run again every month / quarter / half-year / year, with a sign-off.
//   findings    what was found, root cause, corrective action, owner, target date. "Done" is not "closed": a second person has to
//               check the fix and write what they saw. A finding that looks like an older one is marked as a repeat.
//   gratuity    who has, or soon will have, 5 years of service, and an estimate of what is owed (read only).
// Everybody who may open the HR audit checks can read it (utils/scope.js hrmsGlobal); only HR, Admin and Super Admin change anything.
// Reminders are OFF until HR switches them on (AppSetting "compliance.settings").
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { hrmsGlobal } = require('./scope');
const { withoutSystemAccounts } = require('./systemAccounts');
const exitDate = require('./exitDate');
const { istToday, isDay, daysBetween, pretty, cleanLine, cleanText } = require('./docRegister');
const { isHr } = require('./goals');

const SETTINGS_KEY = 'compliance.settings';
const SENT_KEY = 'compliance.sent';
const STATE_KEY = 'compliance.sweep';
const DAY = 86400000;
const AREAS = ['PF', 'ESI', 'Professional tax', 'TDS', 'Labour welfare fund', 'POSH', 'Shops and establishment', 'Bonus', 'Gratuity', 'Other'];
const FREQS = ['Monthly', 'Quarterly', 'Yearly', 'One-off'];
const RECORD_KINDS = ['Notice', 'Penalty', 'Inspection', 'Registration or licence', 'Law change', 'Other'];
const AUDIT_FREQS = { Monthly: 1, Quarterly: 3, 'Half-yearly': 6, Yearly: 12 };
const SEVERITIES = ['High', 'Medium', 'Low'];
const ROOT_KINDS = ['People', 'Process', 'System', 'Policy', 'Training', 'Other'];
const FINDING_SOURCES = ['Self-audit', 'Inspection', 'Notice', 'Other'];
const FINDING_STATUSES = ['Open', 'In progress', 'Done, waiting for check', 'Closed'];
const GRATUITY_YEARS = 5;
const GRATUITY_CAP = 2000000;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const bad = (error, status = 400) => ({ error, status });
const HR_ONLY = () => bad('Only HR and Admin can change this.', 403);
const parse = (s, fallback) => { try { const v = JSON.parse(s || ''); return v === null || v === undefined ? fallback : v; } catch { return fallback; } };
const yes = (v) => v === true || v === 'true';
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const lastDayOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addMonthsYm = (ym, n) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthLabel = (ym) => `${MON[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
const mdValid = (md) => /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(md)) && Number(String(md).slice(3)) <= lastDayOf(2024, Number(String(md).slice(0, 2)));
const mdPretty = (md) => `${Number(md.slice(3))} ${MON[Number(md.slice(0, 2)) - 1]}`;
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;
const addHist = (row, who, action, note) => JSON.stringify([...parse(row && row.history, []), { at: new Date().toISOString(), by: who ? who.name : 'System', action, ...(note ? { note } : {}) }].slice(-60));
const money = (n) => `Rs ${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

/** Who is asking: everybody who may open the HR audit checks reads; HR, Admin and Super Admin change. */
function actor(user) {
  return { user, read: hrmsGlobal(user), write: isHr(user), superAdmin: [user && user.role, user && user.hrmsRole].includes('SUPER_ADMIN') };
}
const audit = (a, action, entity, entityId, toValue) => logAudit({ userId: a.user.id, action, entity, entityId, ...(toValue ? { toValue: String(toValue).slice(0, 200) } : {}) });

// --- settings ----------------------------------------------------------------------------------------------------------------------------
async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } }).catch(() => null);
  const v = parse(row && row.value, {});
  const wage = Number(v.minWageMonthly);
  const esc = Number(v.escalateAfterDays);
  return {
    enabled: v.enabled === true,
    minWageMonthly: Number.isFinite(wage) && wage > 0 ? Math.round(wage) : null,
    escalateAfterDays: Number.isInteger(esc) && esc >= 1 && esc <= 30 ? esc : 3,
    enabledByName: v.enabledByName || null,
  };
}
async function saveSettings(a, body) {
  if (!a.write) return HR_ONLY();
  const b = body || {};
  const cur = await getSettings();
  const next = { ...cur };
  if (b.enabled !== undefined) { next.enabled = yes(b.enabled); next.enabledByName = next.enabled ? a.user.name : null; }
  if (b.minWageMonthly !== undefined) {
    if (b.minWageMonthly === '' || b.minWageMonthly === null) next.minWageMonthly = null;
    else { const n = Number(b.minWageMonthly); if (!Number.isFinite(n) || n <= 0 || n > 1000000) return bad('The minimum monthly wage is an amount in rupees.'); next.minWageMonthly = Math.round(n); }
  }
  if (b.escalateAfterDays !== undefined) {
    const n = Number(b.escalateAfterDays);
    if (!Number.isInteger(n) || n < 1 || n > 30) return bad('Escalate after a whole number of days, 1 to 30.');
    next.escalateAfterDays = n;
  }
  await prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, update: { value: JSON.stringify(next) }, create: { key: SETTINGS_KEY, value: JSON.stringify(next) } });
  await audit(a, 'Compliance settings changed', 'ComplianceSettings', SETTINGS_KEY, `reminders ${next.enabled ? 'on' : 'off'}`);
  return { settings: await getSettings() };
}

// --- the calendar: obligations ------------------------------------------------------------------------------------------------------------
function scheduleText(frequency, sch) {
  if (sch.type === 'monthly') return `${ordinal(sch.day)} of ${sch.offset ? 'the next month' : 'the same month'}`;
  if (sch.type === 'dates') return `Every year on ${(sch.dates || []).map(mdPretty).join(', ')}`;
  if (sch.type === 'once') return `Once, on ${pretty(sch.on)}`;
  return '';
}
const shapeItem = (it) => { const sch = parse(it.schedule, {}); return { ...it, schedule: sch, scheduleText: scheduleText(it.frequency, sch) }; };

function parseSchedule(b) {
  const frequency = FREQS.includes(b.frequency) ? b.frequency : null;
  if (!frequency) return bad('Choose how often it is due.');
  if (frequency === 'Monthly') {
    const day = Number(b.dueDay);
    const offset = b.monthOffset === undefined || b.monthOffset === '' ? 1 : Number(b.monthOffset);
    if (!Number.isInteger(day) || day < 1 || day > 31) return bad('The due day is a day of the month, 1 to 31.');
    if (![0, 1].includes(offset)) return bad('It is due in the same month or the next month.');
    return { frequency, schedule: { type: 'monthly', day, offset } };
  }
  if (frequency === 'Quarterly' || frequency === 'Yearly') {
    const dates = [...new Set((Array.isArray(b.dates) ? b.dates : String(b.dates || '').split(',')).map((d) => String(d).trim()).filter(Boolean))].sort();
    if (!dates.length) return bad('Give the due date or dates, as month-day, for example 01-31.');
    if (dates.some((d) => !mdValid(d))) return bad('A due date is not a month-day like 07-31.');
    if (frequency === 'Yearly' && dates.length !== 1) return bad('A yearly obligation has one due date a year.');
    if (frequency === 'Quarterly' && (dates.length < 2 || dates.length > 6)) return bad('Give the dates of each quarter (2 to 6 dates a year).');
    return { frequency, schedule: { type: 'dates', dates } };
  }
  if (!isDay(String(b.dueOn || ''))) return bad('Choose the date it is due.');
  return { frequency, schedule: { type: 'once', on: String(b.dueOn) } };
}

/** The due periods of an obligation: [{ periodKey, period, dueOn }]. Nothing before `startFrom`. */
function occurrencesOf(item, today, horizonDays, { ignoreStart = false } = {}) {
  const sch = parse(item.schedule, {});
  const start = ignoreStart ? '0000-01-01' : (item.startFrom || today);
  const horizon = addDays(today, horizonDays);
  const from = ignoreStart ? addDays(today, -400) : start;
  const out = [];
  const push = (periodKey, period, dueOn) => { if (dueOn >= start && dueOn <= horizon) out.push({ periodKey, period, dueOn }); };
  if (sch.type === 'monthly') {
    let ym = addMonthsYm(from.slice(0, 7), -2);
    const endYm = horizon.slice(0, 7);
    for (let i = 0; i < 80 && ym <= endYm; i += 1) {
      const dueYm = addMonthsYm(ym, sch.offset || 0);
      const day = Math.min(sch.day, lastDayOf(Number(dueYm.slice(0, 4)), Number(dueYm.slice(5))));
      push(ym, monthLabel(ym), `${dueYm}-${String(day).padStart(2, '0')}`);
      ym = addMonthsYm(ym, 1);
    }
  } else if (sch.type === 'dates') {
    for (let y = Number(from.slice(0, 4)) - 1; y <= Number(horizon.slice(0, 4)); y += 1) {
      (sch.dates || []).forEach((md) => { if (Number(md.slice(3)) <= lastDayOf(y, Number(md.slice(0, 2)))) push(`${y}-${md}`, '', `${y}-${md}`); });
    }
  } else if (sch.type === 'once' && isDay(sch.on) && sch.on <= horizon) out.push({ periodKey: 'once', period: '', dueOn: sch.on });
  return out;
}

async function peopleFind(q) {
  const needle = cleanLine(q, 60);
  const rows = await prisma.employee.findMany({
    where: withoutSystemAccounts({ employmentStatus: { notIn: ['Relieved', 'Exited', 'Terminated', 'Exit Process'] }, ...(needle ? { OR: [{ name: { contains: needle } }, { employeeCode: { contains: needle } }] } : {}) }),
    select: { id: true, name: true, employeeCode: true, department: true, designation: true, userId: true }, orderBy: { name: 'asc' }, take: 30,
  });
  return rows;
}
async function ownerOf(id) {
  if (!id) return null;
  return prisma.employee.findUnique({ where: { id: String(id) }, select: { id: true, name: true, userId: true } });
}

async function listItems() {
  const rows = await prisma.complianceItem.findMany({ orderBy: [{ active: 'desc' }, { area: 'asc' }, { name: 'asc' }] });
  return { rows: rows.map(shapeItem), areas: AREAS, frequencies: FREQS };
}

async function itemFields(b, existing) {
  const name = cleanLine(b.name, 140);
  if (!name) return bad('Give the obligation a name.');
  const area = AREAS.includes(b.area) ? b.area : 'Other';
  const sch = parseSchedule(b);
  if (sch.error) return sch;
  const startFrom = b.startFrom ? String(b.startFrom) : (existing ? existing.startFrom : `${istToday().slice(0, 7)}-01`);
  if (!isDay(startFrom)) return bad('Choose the day it starts counting from.');
  const owner = await ownerOf(b.ownerEmployeeId);
  const esc = await ownerOf(b.escalateToId);
  if (b.ownerEmployeeId && !owner) return bad('The owner was not found.');
  if (b.escalateToId && !esc) return bad('The person to escalate to was not found.');
  return {
    data: {
      name, area, frequency: sch.frequency, schedule: JSON.stringify(sch.schedule), startFrom, location: cleanLine(b.location, 100) || null, note: cleanText(b.note, 600) || null,
      ownerEmployeeId: owner ? owner.id : null, ownerName: owner ? owner.name : null, escalateToId: esc ? esc.id : null, escalateToName: esc ? esc.name : null,
      applies: b.applies === undefined ? (existing ? existing.applies : true) : yes(b.applies),
    },
  };
}
async function createItem(a, body) {
  if (!a.write) return HR_ONLY();
  const f = await itemFields(body || {}, null);
  if (f.error) return f;
  const it = await prisma.complianceItem.create({ data: { ...f.data, createdByName: a.user.name } });
  await audit(a, 'Compliance obligation added', 'ComplianceItem', it.id, it.name);
  return { id: it.id };
}
async function updateItem(a, id, body) {
  if (!a.write) return HR_ONLY();
  const it = await prisma.complianceItem.findUnique({ where: { id: String(id) } });
  if (!it) return bad('Not found.', 404);
  const b = body || {};
  if (b.active !== undefined && b.name === undefined) {
    await prisma.complianceItem.update({ where: { id: it.id }, data: { active: yes(b.active) } });
    await audit(a, `Compliance obligation ${yes(b.active) ? 'shown' : 'hidden'}`, 'ComplianceItem', it.id, it.name);
    return { ok: true };
  }
  const f = await itemFields(b, it);
  if (f.error) return f;
  await prisma.complianceItem.update({ where: { id: it.id }, data: f.data });
  await audit(a, 'Compliance obligation changed', 'ComplianceItem', it.id, f.data.name);
  return { ok: true };
}

// The usual statutory dates. Every one is a starting point: the dates differ by state and by how the company is registered.
const STARTER_ITEMS = [
  ['PF contribution and monthly return', 'PF', { frequency: 'Monthly', dueDay: 15, monthOffset: 1 }, 'Employer and employee share, with the monthly return (ECR).'],
  ['ESI contribution and return', 'ESI', { frequency: 'Monthly', dueDay: 15, monthOffset: 1 }, 'Employer and employee share for the month.'],
  ['Professional tax payment and return', 'Professional tax', { frequency: 'Monthly', dueDay: 10, monthOffset: 1 }, 'The date differs by state. Confirm it for your state.'],
  ['TDS on salary: deposit', 'TDS', { frequency: 'Monthly', dueDay: 7, monthOffset: 1 }, 'Tax cut from salaries, deposited with the government.'],
  ['TDS on salary: quarterly return (24Q)', 'TDS', { frequency: 'Quarterly', dates: ['01-31', '05-31', '07-31', '10-31'] }, 'Usual dates; confirm with your accountant.'],
  ['Form 16 to employees', 'TDS', { frequency: 'Yearly', dates: ['06-15'] }, 'Tax certificate for each employee, once a year.'],
  ['Labour welfare fund', 'Labour welfare fund', { frequency: 'Yearly', dates: ['01-31'] }, 'Applies only in some states and the date differs by state. Confirm, or mark it not applicable.'],
  ['POSH annual report', 'POSH', { frequency: 'Yearly', dates: ['01-31'] }, 'Annual report of the Internal Committee, if it applies to you. Confirm the date.'],
  ['Shops and establishment registration renewal', 'Shops and establishment', { frequency: 'Yearly', dates: ['12-31'] }, 'Set the date from your registration certificate, for each office.'],
  ['Statutory bonus payment', 'Bonus', { frequency: 'Yearly', dates: ['11-30'] }, 'Only if the Bonus Act applies to you. Confirm the date.'],
];
async function starterItems(a) {
  if (!a.write) return HR_ONLY();
  if (await prisma.complianceItem.count()) return bad('The list already has entries.', 409);
  const startFrom = `${istToday().slice(0, 7)}-01`;
  for (const [name, area, when, note] of STARTER_ITEMS) {
    const sch = parseSchedule(when);
    await prisma.complianceItem.create({ data: { name, area, frequency: sch.frequency, schedule: JSON.stringify(sch.schedule), startFrom, note: `${note} (usual date, please confirm)`, createdByName: `${a.user.name} (starter list)` } }); // eslint-disable-line no-await-in-loop
  }
  await audit(a, 'Compliance starter list added', 'ComplianceItem', 'starter', `${STARTER_ITEMS.length} obligations`);
  return { made: STARTER_ITEMS.length };
}

// --- the calendar: what is due ------------------------------------------------------------------------------------------------------------
const statusOf = (left) => (left < 0 ? 'Overdue' : left <= 7 ? 'Due soon' : left <= 30 ? 'This month' : 'Later');

async function dueRows(today) {
  const [items, dones] = await Promise.all([prisma.complianceItem.findMany({ where: { active: true, applies: true } }), prisma.complianceDone.findMany()]);
  const doneBy = new Map(dones.map((d) => [`${d.itemId}|${d.periodKey}`, d]));
  const rows = [];
  items.forEach((it) => {
    occurrencesOf(it, today, 120).forEach((o) => {
      const d = doneBy.get(`${it.id}|${o.periodKey}`);
      const left = daysBetween(today, o.dueOn);
      rows.push({
        itemId: it.id, name: it.name, area: it.area, location: it.location, ownerName: it.ownerName, ownerEmployeeId: it.ownerEmployeeId, escalateToName: it.escalateToName,
        escalateToId: it.escalateToId, periodKey: o.periodKey, period: o.period, dueOn: o.dueOn, daysLeft: left,
        status: d ? d.status : statusOf(left), done: d ? { doneOn: d.doneOn, doneByName: d.doneByName, reference: d.reference, amount: d.amount, note: d.note, status: d.status } : null,
      });
    });
  });
  return rows;
}
const open = (r) => !r.done;

async function calendar(a, { bucket = 'attention', q = '' } = {}) {
  const today = istToday();
  const all = await dueRows(today);
  const notDone = all.filter(open);
  const doneRecent = all.filter((r) => r.done && daysBetween(r.done.doneOn, today) <= 180);
  const BUCKETS = {
    attention: notDone.filter((r) => r.daysLeft <= 7),
    overdue: notDone.filter((r) => r.daysLeft < 0),
    next30: notDone.filter((r) => r.daysLeft <= 30),
    all: notDone,
    done: doneRecent,
  };
  const needle = cleanLine(q, 60).toLowerCase();
  const pickRows = (BUCKETS[bucket] || BUCKETS.attention).filter((r) => !needle || `${r.name} ${r.area} ${r.ownerName || ''} ${r.location || ''}`.toLowerCase().includes(needle));
  pickRows.sort(bucket === 'done' ? (x, y) => y.done.doneOn.localeCompare(x.done.doneOn) : (x, y) => x.dueOn.localeCompare(y.dueOn) || x.name.localeCompare(y.name));
  return { today, bucket: BUCKETS[bucket] ? bucket : 'attention', counts: Object.fromEntries(Object.entries(BUCKETS).map(([k, v]) => [k, v.length])), rows: pickRows, can: { write: a.write } };
}

async function markDone(a, itemId, body) {
  if (!a.write) return HR_ONLY();
  const b = body || {};
  const it = await prisma.complianceItem.findUnique({ where: { id: String(itemId) } });
  if (!it) return bad('Not found.', 404);
  const today = istToday();
  const periodKey = String(b.periodKey || '');
  if (!occurrencesOf(it, today, 400, { ignoreStart: true }).some((o) => o.periodKey === periodKey)) return bad('That period is not one of this obligation\'s periods.');
  const status = b.status === 'Not applicable' ? 'Not applicable' : 'Done';
  const doneOn = String(b.doneOn || today);
  if (!isDay(doneOn) || doneOn > today) return bad('The date it was done cannot be in the future.');
  const note = cleanText(b.note, 600);
  if (status === 'Not applicable' && !note) return bad('Write why it does not apply this time.');
  let amount = null;
  if (b.amount !== undefined && b.amount !== '' && b.amount !== null) { amount = Number(b.amount); if (!Number.isFinite(amount) || amount < 0) return bad('The amount is a number of rupees.'); }
  const data = { status, doneOn, doneByName: a.user.name, reference: cleanLine(b.reference, 120) || null, amount, note: note || null };
  await prisma.complianceDone.upsert({ where: { itemId_periodKey: { itemId: it.id, periodKey } }, update: data, create: { itemId: it.id, periodKey, ...data } });
  await audit(a, `Compliance ${status === 'Done' ? 'done' : 'marked not applicable'}`, 'ComplianceItem', it.id, `${it.name} ${periodKey}`);
  return { ok: true };
}
async function undoDone(a, itemId, periodKey) {
  if (!a.write) return HR_ONLY();
  const it = await prisma.complianceItem.findUnique({ where: { id: String(itemId) } });
  const row = it && await prisma.complianceDone.findUnique({ where: { itemId_periodKey: { itemId: it.id, periodKey: String(periodKey) } } });
  if (!row) return bad('Not found.', 404);
  await prisma.complianceDone.delete({ where: { id: row.id } });
  await audit(a, 'Compliance done mark removed', 'ComplianceItem', it.id, `${it.name} ${periodKey}`);
  return { ok: true };
}

// --- statutory records -------------------------------------------------------------------------------------------------------------------
function validityOf(r, today) {
  if (!r.validUntil) return null;
  const left = daysBetween(today, r.validUntil);
  return left < 0 ? { text: `Expired ${-left} day${left === -1 ? '' : 's'} ago`, tone: 'bad' } : left <= 60 ? { text: `Expires in ${left} day${left === 1 ? '' : 's'}`, tone: 'warn' } : { text: `Valid until ${pretty(r.validUntil)}`, tone: 'good' };
}
async function listRecords(a, { kind = '', status = '', q = '', period = '' } = {}) {
  const today = istToday();
  const all = await prisma.complianceRecord.findMany({ orderBy: [{ onDate: 'desc' }, { createdAt: 'desc' }] });
  const needle = cleanLine(q, 60).toLowerCase();
  const since = period === '12m' ? addDays(today, -365) : '';
  const rows = all.filter((r) => (!kind || r.kind === kind) && (!status || r.status === status) && (!since || (r.onDate || r.dueOn || r.validUntil || r.createdAt.toISOString().slice(0, 10)) >= since)
    && (!needle || `${r.title} ${r.authority || ''} ${r.refNo || ''} ${r.location || ''} ${r.note || ''}`.toLowerCase().includes(needle)))
    .map((r) => ({ ...r, validity: validityOf(r, today), late: r.status === 'Open' && !!r.dueOn && r.dueOn < today }));
  const penalty = rows.filter((r) => ['Penalty', 'Notice'].includes(r.kind) && r.amount);
  return {
    rows, kinds: RECORD_KINDS, can: { write: a.write },
    totals: { count: rows.length, open: rows.filter((r) => r.status === 'Open').length, penaltyAmount: penalty.reduce((s, r) => s + r.amount, 0), notices: rows.filter((r) => ['Notice', 'Penalty'].includes(r.kind)).length },
  };
}
function recordFields(b) {
  const kind = RECORD_KINDS.includes(b.kind) ? b.kind : null;
  const title = cleanLine(b.title, 160);
  if (!kind) return bad('Choose what kind of record it is.');
  if (!title) return bad('Give the record a title.');
  const dates = {};
  for (const k of ['onDate', 'dueOn', 'validUntil']) {
    const v = b[k] === undefined || b[k] === null ? '' : String(b[k]);
    if (v && !isDay(v)) return bad('A date is not a date.');
    dates[k] = v || null;
  }
  let amount = null;
  if (b.amount !== undefined && b.amount !== '' && b.amount !== null) { amount = Number(b.amount); if (!Number.isFinite(amount) || amount < 0) return bad('The amount is a number of rupees.'); }
  return { data: { kind, title, ...dates, amount, authority: cleanLine(b.authority, 140) || null, location: cleanLine(b.location, 100) || null, refNo: cleanLine(b.refNo, 100) || null, ownerName: cleanLine(b.ownerName, 100) || null, note: cleanText(b.note, 1500) || null } };
}
async function saveRecord(a, id, body) {
  if (!a.write) return HR_ONLY();
  const f = recordFields(body || {});
  if (f.error) return f;
  if (id) {
    const old = await prisma.complianceRecord.findUnique({ where: { id: String(id) } });
    if (!old) return bad('Not found.', 404);
    await prisma.complianceRecord.update({ where: { id: old.id }, data: f.data });
    await audit(a, 'Statutory record changed', 'ComplianceRecord', old.id, f.data.title);
    return { id: old.id };
  }
  const r = await prisma.complianceRecord.create({ data: { ...f.data, createdByName: a.user.name } });
  await audit(a, 'Statutory record added', 'ComplianceRecord', r.id, `${r.kind}: ${r.title}`);
  return { id: r.id };
}
async function closeRecord(a, id, body) {
  if (!a.write) return HR_ONLY();
  const r = await prisma.complianceRecord.findUnique({ where: { id: String(id) } });
  if (!r) return bad('Not found.', 404);
  const reopen = (body || {}).reopen === true;
  const note = cleanText((body || {}).note, 600);
  if (!reopen && !note) return bad('Write how it was closed.');
  await prisma.complianceRecord.update({ where: { id: r.id }, data: reopen ? { status: 'Open', closeNote: null } : { status: 'Closed', closeNote: note } });
  await audit(a, reopen ? 'Statutory record reopened' : 'Statutory record closed', 'ComplianceRecord', r.id, r.title);
  return { ok: true };
}

// --- self-audits ---------------------------------------------------------------------------------------------------------------------------
const nextDue = (doneOn, frequency) => { const ym = addMonthsYm(doneOn.slice(0, 7), AUDIT_FREQS[frequency] || 1); return `${ym}-${String(Math.min(Number(doneOn.slice(8)), lastDayOf(Number(ym.slice(0, 4)), Number(ym.slice(5))))).padStart(2, '0')}`; };
function auditShape(x, today, lastRun) {
  const due = x.nextDueOn;
  const left = due ? daysBetween(today, due) : null;
  return { ...x, checklist: parse(x.checklist, []), lastRun: lastRun || null, status: !x.active ? 'Hidden' : left === null ? 'Not scheduled' : left < 0 ? 'Overdue' : left <= 14 ? 'Due soon' : 'Scheduled', daysLeft: left };
}
async function listAudits(a) {
  const today = istToday();
  const [audits, runs] = await Promise.all([prisma.complianceAudit.findMany({ orderBy: [{ active: 'desc' }, { title: 'asc' }] }), prisma.complianceAuditRun.findMany({ orderBy: { createdAt: 'desc' }, take: 300 })]);
  const lastBy = new Map();
  runs.forEach((r) => { if (!lastBy.has(r.auditId)) lastBy.set(r.auditId, r); });
  const shape = (r) => ({ ...r, results: parse(r.results, []) });
  return {
    rows: audits.map((x) => auditShape(x, today, lastBy.has(x.id) ? shape(lastBy.get(x.id)) : null)),
    runs: runs.slice(0, 60).map(shape), frequencies: Object.keys(AUDIT_FREQS), can: { write: a.write },
  };
}
function checklistOf(list) {
  const items = (Array.isArray(list) ? list : String(list || '').split('\n')).map((t) => cleanLine(typeof t === 'string' ? t : t && t.text, 200)).filter(Boolean);
  return items.map((text, i) => ({ id: `c${i + 1}`, text })).slice(0, 40);
}
async function saveAudit(a, id, body) {
  if (!a.write) return HR_ONLY();
  const b = body || {};
  if (id && b.active !== undefined && b.title === undefined) { await prisma.complianceAudit.update({ where: { id: String(id) }, data: { active: yes(b.active) } }); return { ok: true }; }
  const title = cleanLine(b.title, 140);
  const frequency = AUDIT_FREQS[b.frequency] ? b.frequency : null;
  const checklist = checklistOf(b.checklist);
  if (!title) return bad('Give the audit a name.');
  if (!frequency) return bad('Choose how often it is done.');
  if (!checklist.length) return bad('Write at least one thing to check.');
  const nextDueOn = b.nextDueOn ? String(b.nextDueOn) : null;
  if (nextDueOn && !isDay(nextDueOn)) return bad('The next date is not a date.');
  const data = { title, frequency, area: cleanLine(b.area, 80) || null, ownerName: cleanLine(b.ownerName, 100) || null, checklist: JSON.stringify(checklist) };
  if (id) {
    const old = await prisma.complianceAudit.findUnique({ where: { id: String(id) } });
    if (!old) return bad('Not found.', 404);
    await prisma.complianceAudit.update({ where: { id: old.id }, data: { ...data, ...(nextDueOn ? { nextDueOn } : {}) } });
    await audit(a, 'Self-audit changed', 'ComplianceAudit', old.id, title);
    return { id: old.id };
  }
  const x = await prisma.complianceAudit.create({ data: { ...data, nextDueOn: nextDueOn || istToday(), createdByName: a.user.name } });
  await audit(a, 'Self-audit added', 'ComplianceAudit', x.id, title);
  return { id: x.id };
}
const STARTER_AUDITS = [
  ['Monthly payroll check', 'Payroll', 'Monthly', ['Salary figures match attendance and leave', 'New joiners and leavers are in payroll, from the right date', 'PF, ESI and professional tax amounts are checked', 'TDS is checked', 'The bank file matches the payslips']],
  ['Quarterly HR records audit', 'HR records', 'Quarterly', ['Employee files have ID, bank, PAN and UAN', 'Employee documents are valid and not expired', 'Every employee has a reporting manager', 'People who left have no working login', 'Mandatory policies are accepted', 'Exit clearances of leavers are finished']],
  ['Yearly statutory compliance audit', 'Statutory', 'Yearly', ['Every filing of the year was done on time', 'Statutory registers are kept up to date', 'Notices received were answered', 'Registrations and licences are renewed', 'Law changes of the year were looked at']],
];
async function starterAudits(a) {
  if (!a.write) return HR_ONLY();
  if (await prisma.complianceAudit.count()) return bad('The list already has entries.', 409);
  const today = istToday();
  const monthEnd = `${today.slice(0, 7)}-${String(lastDayOf(Number(today.slice(0, 4)), Number(today.slice(5, 7)))).padStart(2, '0')}`;
  const qEndMonth = Math.ceil(Number(today.slice(5, 7)) / 3) * 3;
  const qEnd = `${today.slice(0, 4)}-${String(qEndMonth).padStart(2, '0')}-${lastDayOf(Number(today.slice(0, 4)), qEndMonth)}`;
  const fyYear = Number(today.slice(5, 7)) <= 3 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) + 1;
  const due = { Monthly: monthEnd, Quarterly: qEnd, Yearly: `${fyYear}-03-31` };
  for (const [title, area, frequency, items] of STARTER_AUDITS) {
    await prisma.complianceAudit.create({ data: { title, area, frequency, checklist: JSON.stringify(checklistOf(items)), nextDueOn: due[frequency], createdByName: `${a.user.name} (starter list)` } }); // eslint-disable-line no-await-in-loop
  }
  await audit(a, 'Self-audit starter list added', 'ComplianceAudit', 'starter', `${STARTER_AUDITS.length} audits`);
  return { made: STARTER_AUDITS.length };
}

async function runAudit(a, id, body) {
  if (!a.write) return HR_ONLY();
  const b = body || {};
  const x = await prisma.complianceAudit.findUnique({ where: { id: String(id) } });
  if (!x) return bad('Not found.', 404);
  const list = parse(x.checklist, []);
  const given = Array.isArray(b.results) ? b.results : [];
  const results = list.map((c, i) => {
    const g = given[i] || {};
    return { text: c.text, result: ['OK', 'Not OK', 'N/A'].includes(g.result) ? g.result : null, note: cleanLine(g.note, 300) };
  });
  if (results.some((r) => !r.result)) return bad('Answer every line: OK, Not OK or N/A.');
  if (results.some((r) => r.result === 'Not OK' && !r.note)) return bad('Write what is wrong on every line marked Not OK.');
  const doneOn = String(b.doneOn || istToday());
  if (!isDay(doneOn) || doneOn > istToday()) return bad('The audit date cannot be in the future.');
  const signOff = yes(b.signOff);
  const run = await prisma.complianceAuditRun.create({
    data: { auditId: x.id, doneOn, byName: a.user.name, results: JSON.stringify(results), summary: cleanText(b.summary, 1000) || null, signedOffByName: signOff ? a.user.name : null, signedOffOn: signOff ? istToday() : null },
  });
  await prisma.complianceAudit.update({ where: { id: x.id }, data: { lastDoneOn: doneOn, nextDueOn: nextDue(doneOn, x.frequency) } });
  let raised = 0;
  if (yes(b.raiseFindings)) {
    for (const r of results.filter((q) => q.result === 'Not OK')) {
      await createFinding(a, { title: `${x.title}: ${r.text}`, source: 'Self-audit', sourceRef: `${x.title}, ${pretty(doneOn)}`, area: x.area, severity: 'Medium', rootCause: r.note, ownerName: x.ownerName, targetOn: addDays(istToday(), 30) }); // eslint-disable-line no-await-in-loop
      raised += 1;
    }
  }
  await audit(a, 'Self-audit done', 'ComplianceAuditRun', run.id, `${x.title}: ${results.filter((r) => r.result === 'Not OK').length} not OK`);
  return { id: run.id, notOk: results.filter((r) => r.result === 'Not OK').length, raised, nextDueOn: nextDue(doneOn, x.frequency) };
}

// --- audit findings ----------------------------------------------------------------------------------------------------------------------
const words = (s) => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 4));
function similar(x, y) {
  const a = words(x); const b = words(y);
  if (!a.size || !b.size) return 0;
  let hit = 0; a.forEach((w) => { if (b.has(w)) hit += 1; });
  return hit / (a.size + b.size - hit);
}
async function nextCode() {
  const all = await prisma.complianceFinding.findMany({ select: { code: true } });
  const top = all.reduce((m, f) => Math.max(m, Number(String(f.code).replace(/\D/g, '')) || 0), 0);
  return `F-${String(top + 1).padStart(3, '0')}`;
}
async function createFinding(a, body) {
  if (!a.write) return HR_ONLY();
  const b = body || {};
  const title = cleanLine(b.title, 200);
  if (!title) return bad('Write what was found.');
  const source = FINDING_SOURCES.includes(b.source) ? b.source : 'Other';
  const severity = SEVERITIES.includes(b.severity) ? b.severity : 'Medium';
  const targetOn = b.targetOn ? String(b.targetOn) : null;
  if (targetOn && !isDay(targetOn)) return bad('The target date is not a date.');
  const area = cleanLine(b.area, 80) || null;
  const older = await prisma.complianceFinding.findMany({ where: { createdAt: { gte: new Date(Date.now() - 730 * DAY) } }, select: { id: true, code: true, title: true, area: true } });
  const match = older.map((f) => ({ f, score: similar(title, f.title) + ((area && f.area === area) ? 0.05 : 0) })).filter((m) => m.score >= 0.5).sort((x, y) => y.score - x.score)[0];
  const code = await nextCode();
  const f = await prisma.complianceFinding.create({
    data: {
      code, title, source, sourceRef: cleanLine(b.sourceRef, 160) || null, area, severity, rootCauseKind: ROOT_KINDS.includes(b.rootCauseKind) ? b.rootCauseKind : null,
      rootCause: cleanText(b.rootCause, 800) || null, action: cleanText(b.action, 800) || null, ownerName: cleanLine(b.ownerName, 100) || null, targetOn,
      repeatOfId: match ? match.f.id : null, createdByName: a.user.name, history: addHist(null, a.user, 'Raised'),
    },
  });
  await audit(a, 'Audit finding raised', 'ComplianceFinding', f.id, `${code}: ${title}`);
  return { id: f.id, code, repeatOf: match ? match.f.code : null };
}
async function listFindings(a, { status = '', q = '' } = {}) {
  const today = istToday();
  const all = await prisma.complianceFinding.findMany({ orderBy: { createdAt: 'desc' } });
  const codeOf = new Map(all.map((f) => [f.id, f.code]));
  const repeats = new Map();
  all.forEach((f) => { if (f.repeatOfId) repeats.set(f.repeatOfId, (repeats.get(f.repeatOfId) || 0) + 1); });
  const needle = cleanLine(q, 60).toLowerCase();
  const rows = all.filter((f) => (!status || f.status === status || (status === 'Not closed' && f.status !== 'Closed')) && (!needle || `${f.code} ${f.title} ${f.ownerName || ''} ${f.area || ''}`.toLowerCase().includes(needle)))
    .map((f) => ({
      ...f, history: parse(f.history, []), repeatOfCode: f.repeatOfId ? codeOf.get(f.repeatOfId) || null : null, timesRepeated: repeats.get(f.id) || 0,
      late: f.status !== 'Closed' && !!f.targetOn && f.targetOn < today,
      can: { start: a.write && f.status === 'Open', done: a.write && ['Open', 'In progress'].includes(f.status), verify: a.write && f.status === 'Done, waiting for check' && (a.superAdmin || f.doneById !== a.user.id), reopen: a.write && f.status === 'Closed' },
    }));
  return {
    rows, statuses: FINDING_STATUSES, severities: SEVERITIES, rootKinds: ROOT_KINDS, sources: FINDING_SOURCES, can: { write: a.write },
    totals: { open: all.filter((f) => f.status !== 'Closed').length, late: all.filter((f) => f.status !== 'Closed' && f.targetOn && f.targetOn < today).length, repeats: all.filter((f) => f.repeatOfId).length, waiting: all.filter((f) => f.status === 'Done, waiting for check').length },
  };
}
async function actOnFinding(a, id, body) {
  if (!a.write) return HR_ONLY();
  const b = body || {};
  const f = await prisma.complianceFinding.findUnique({ where: { id: String(id) } });
  if (!f) return bad('Not found.', 404);
  const note = cleanText(b.note, 800);
  const action = String(b.action || '');
  const today = istToday();
  let data; let label;
  if (action === 'start') {
    if (f.status !== 'Open') return bad('Only an open finding can be started.', 409);
    data = { status: 'In progress' }; label = 'Started';
  } else if (action === 'done') {
    if (!['Open', 'In progress'].includes(f.status)) return bad('This finding is already done or closed.', 409);
    if (!note) return bad('Write what was done to fix it, and where the proof is.');
    data = { status: 'Done, waiting for check', closureNote: note, doneById: a.user.id, doneOn: today }; label = 'Fix done';
  } else if (action === 'verify') {
    if (f.status !== 'Done, waiting for check') return bad('Nothing to check on this finding.', 409);
    if (!a.superAdmin && f.doneById === a.user.id) return bad('A second person has to check the fix. You marked it done.', 403);
    if (!note) return bad('Write what you saw that shows the fix is in place.');
    data = { status: 'Closed', verifiedByName: a.user.name, verifiedOn: today, verifyNote: note }; label = 'Checked and closed';
  } else if (action === 'reject') {
    if (f.status !== 'Done, waiting for check') return bad('Nothing to check on this finding.', 409);
    if (!a.superAdmin && f.doneById === a.user.id) return bad('A second person has to check the fix. You marked it done.', 403);
    if (!note) return bad('Write what is still missing.');
    data = { status: 'In progress', verifyNote: note }; label = 'Check failed, back in progress';
  } else if (action === 'reopen') {
    if (f.status !== 'Closed') return bad('Only a closed finding can be reopened.', 409);
    if (!note) return bad('Write why it is reopened.');
    data = { status: 'In progress', verifiedByName: null, verifiedOn: null, verifyNote: null }; label = 'Reopened';
  } else if (action === 'edit') {
    const targetOn = b.targetOn ? String(b.targetOn) : null;
    if (targetOn && !isDay(targetOn)) return bad('The target date is not a date.');
    data = {
      rootCauseKind: ROOT_KINDS.includes(b.rootCauseKind) ? b.rootCauseKind : f.rootCauseKind, rootCause: b.rootCause !== undefined ? cleanText(b.rootCause, 800) || null : f.rootCause,
      action: b.action2 !== undefined ? cleanText(b.action2, 800) || null : f.action, ownerName: b.ownerName !== undefined ? cleanLine(b.ownerName, 100) || null : f.ownerName,
      targetOn, severity: SEVERITIES.includes(b.severity) ? b.severity : f.severity,
    };
    label = 'Details changed';
  } else return bad('Unknown action.');
  await prisma.complianceFinding.update({ where: { id: f.id }, data: { ...data, history: addHist(f, a.user, label, note) } });
  await audit(a, `Audit finding: ${label}`.slice(0, 120), 'ComplianceFinding', f.id, `${f.code}: ${f.title}`);
  return { ok: true, status: data.status || f.status };
}

// --- gratuity register (read only) -------------------------------------------------------------------------------------------------------
function serviceOn(joined, upTo) {
  const days = daysBetween(joined, upTo);
  const years = Math.floor(days / 365.25);
  const months = Math.floor((days - years * 365.25) / 30.4375);
  return { days, years, months, text: `${years} year${years === 1 ? '' : 's'} ${months} month${months === 1 ? '' : 's'}` };
}
const eligibleOn = (joined) => { const y = Number(joined.slice(0, 4)) + GRATUITY_YEARS; return `${y}-${joined.slice(5)}`; };
const estimateOf = (basic, svc) => Math.min(GRATUITY_CAP, Math.round(((Number(basic) || 0) * 15 / 26) * (svc.years + (svc.months >= 6 ? 1 : 0))));

async function gratuity(a) {
  const today = istToday();
  const ctx = require('./hrAuditChecks').makeContext(); // eslint-disable-line global-require
  const [working, gone, exits] = await Promise.all([ctx.working(), ctx.gone(), ctx.exits()]);
  const structs = await prisma.salaryStructure.findMany({ where: { employeeId: { in: [...working, ...gone].map((e) => e.id) } }, select: { employeeId: true, payMode: true, basic: true } });
  const sBy = new Map(structs.map((s) => [s.employeeId, s]));
  const dayOf = (v) => (v instanceof Date && !Number.isNaN(v.getTime()) ? new Date(v.getTime() + 330 * 60000).toISOString().slice(0, 10) : null);
  const rows = [];
  const base = (e) => ({ employeeId: e.id, name: e.name, code: e.employeeCode || '', department: e.department || '', designation: e.designation || '' });
  working.forEach((e) => {
    const joined = dayOf(e.dateOfJoining);
    if (!joined) return;
    const svc = serviceOn(joined, today);
    const due = eligibleOn(joined);
    const left = daysBetween(today, due);
    const status = left <= 0 ? 'Eligible' : left <= 183 ? 'Within 6 months' : null;
    if (!status) return;
    const s = sBy.get(e.id);
    const noPay = !s || s.payMode === 'Stipend' || !(s.basic > 0);
    rows.push({ ...base(e), group: 'Working', joinedOn: joined, service: svc.text, eligibleOn: due, status, basic: s ? s.basic : null, estimate: status === 'Eligible' && !noPay ? estimateOf(s.basic, svc) : null, note: !s ? 'No salary recorded' : s.payMode === 'Stipend' ? 'Stipend: no gratuity worked out' : status === 'Eligible' ? 'If paid today' : 'Becomes eligible on the date shown' });
  });
  gone.forEach((e) => {
    const v = exits.get(e.id);
    const left = v ? exitDate.dateOf(v.record, v.detail) : null;
    const joined = dayOf(e.dateOfJoining);
    if (!left || !joined || left < addDays(today, -365)) return;
    const svc = serviceOn(joined, left);
    if (svc.years < GRATUITY_YEARS) return;
    const s = sBy.get(e.id);
    const noPay = !s || s.payMode === 'Stipend' || !(s.basic > 0);
    const payBy = addDays(left, 30);
    rows.push({ ...base(e), group: 'Left', joinedOn: joined, service: svc.text, eligibleOn: eligibleOn(joined), status: payBy < today ? 'Payable, overdue' : 'Payable', basic: s ? s.basic : null, estimate: noPay ? null : estimateOf(s.basic, svc), note: `Left on ${pretty(left)}. Gratuity is to be paid within 30 days (by ${pretty(payBy)}). Check that it was paid.` });
  });
  const rank = { 'Payable, overdue': 0, Payable: 1, Eligible: 2, 'Within 6 months': 3 };
  rows.sort((x, y) => rank[x.status] - rank[y.status] || x.name.localeCompare(y.name));
  const sum = (list) => list.reduce((t, r) => t + (r.estimate || 0), 0);
  return {
    today, rows,
    totals: {
      eligibleNow: rows.filter((r) => r.status === 'Eligible').length, within6Months: rows.filter((r) => r.status === 'Within 6 months').length, leftToPay: rows.filter((r) => r.group === 'Left').length,
      liabilityToday: sum(rows.filter((r) => r.status === 'Eligible')), owedToLeavers: sum(rows.filter((r) => r.group === 'Left')),
    },
    notes: `An estimate: last basic salary x 15 / 26 x years of service (a part year of 6 months or more counts as a full year), at most ${money(GRATUITY_CAP)}. It does not include dearness allowance and does not decide who is eligible. Some courts count 4 years and 240 days as 5 years. Check the figures with your accountant.`,
  };
}

// --- overview, exports and reminders -------------------------------------------------------------------------------------------------------
async function overview(a) {
  const today = istToday();
  const [rows, recs, finds, audits, settings] = await Promise.all([dueRows(today), prisma.complianceRecord.findMany(), prisma.complianceFinding.findMany({ where: { status: { not: 'Closed' } } }), prisma.complianceAudit.findMany({ where: { active: true } }), getSettings()]);
  const nd = rows.filter(open);
  return {
    settings, can: { write: a.write },
    calendar: { overdue: nd.filter((r) => r.daysLeft < 0).length, dueSoon: nd.filter((r) => r.daysLeft >= 0 && r.daysLeft <= 7).length, next30: nd.filter((r) => r.daysLeft >= 0 && r.daysLeft <= 30).length },
    records: { openNotices: recs.filter((r) => ['Notice', 'Penalty', 'Inspection'].includes(r.kind) && r.status === 'Open').length, expiring: recs.filter((r) => r.validUntil && r.status === 'Open' && daysBetween(today, r.validUntil) <= 60).length },
    findings: { open: finds.length, late: finds.filter((f) => f.targetOn && f.targetOn < today).length, waiting: finds.filter((f) => f.status === 'Done, waiting for check').length },
    audits: { overdue: audits.filter((x) => x.nextDueOn && x.nextDueOn < today).length },
  };
}

async function exportRows(a, key) {
  const today = istToday();
  if (key === 'calendar') {
    const rows = (await dueRows(today)).sort((x, y) => x.dueOn.localeCompare(y.dueOn));
    return { title: 'Compliance calendar', columns: ['Obligation', 'Area', 'Location', 'Period', 'Due on', 'Status', 'Owner', 'Escalate to', 'Done on', 'Reference', 'Amount', 'Note'], rows: rows.map((r) => [r.name, r.area, r.location || '', r.period || '', pretty(r.dueOn), r.status, r.ownerName || '', r.escalateToName || '', r.done ? pretty(r.done.doneOn) : '', r.done ? r.done.reference || '' : '', r.done && r.done.amount != null ? r.done.amount : '', r.done ? r.done.note || '' : '']) };
  }
  if (key === 'records') {
    const out = await listRecords(a, {});
    return { title: 'Statutory records', columns: ['Kind', 'Title', 'Authority', 'Location', 'Reference', 'Date', 'Due', 'Valid until', 'Amount', 'Status', 'Owner', 'Note'], rows: out.rows.map((r) => [r.kind, r.title, r.authority || '', r.location || '', r.refNo || '', r.onDate ? pretty(r.onDate) : '', r.dueOn ? pretty(r.dueOn) : '', r.validUntil ? pretty(r.validUntil) : '', r.amount != null ? r.amount : '', r.status, r.ownerName || '', r.note || '']) };
  }
  if (key === 'findings') {
    const out = await listFindings(a, {});
    return { title: 'Audit findings', columns: ['No', 'Finding', 'Source', 'Area', 'Severity', 'Root cause', 'Corrective action', 'Owner', 'Target', 'Status', 'Fix done', 'Checked by', 'Checked on', 'Repeat of'], rows: out.rows.map((f) => [f.code, f.title, f.source, f.area || '', f.severity, `${f.rootCauseKind ? `${f.rootCauseKind}: ` : ''}${f.rootCause || ''}`, f.action || '', f.ownerName || '', f.targetOn ? pretty(f.targetOn) : '', f.status, f.closureNote || '', f.verifiedByName || '', f.verifiedOn ? pretty(f.verifiedOn) : '', f.repeatOfCode || '']) };
  }
  if (key === 'gratuity') {
    const out = await gratuity(a);
    return { title: 'Gratuity register', columns: ['ID', 'Name', 'Department', 'Designation', 'Group', 'Joined', 'Service', 'Eligible on', 'Status', 'Basic salary', 'Estimate', 'Note'], rows: out.rows.map((r) => [r.code, r.name, r.department, r.designation, r.group, pretty(r.joinedOn), r.service, pretty(r.eligibleOn), r.status, r.basic != null ? r.basic : '', r.estimate != null ? r.estimate : '', r.note]) };
  }
  return null;
}

// Reminders: the owner, HR, and (when it stays late) the person to escalate to. Each is told once, and an overdue one once a week.
async function hrUserIds() {
  const users = await prisma.user.findMany({ where: { status: 'Active', OR: [{ role: 'HR' }, { hrmsRole: 'HR' }] }, select: { id: true } });
  if (users.length) return users.map((u) => u.id);
  return (await prisma.user.findMany({ where: { status: 'Active', role: 'SUPER_ADMIN' }, select: { id: true } })).map((u) => u.id);
}
async function userOfEmployee(id) {
  if (!id) return null;
  const e = await prisma.employee.findUnique({ where: { id: String(id) }, select: { userId: true } });
  return e && e.userId;
}
async function sweep({ now = Date.now(), force = false, notify = null } = {}) {
  const st = await getSettings();
  if (!st.enabled) return { skipped: true, reason: 'Reminders are switched off.' };
  const today = istToday(now);
  const hour = new Date(now + 330 * 60000).getUTCHours();
  const stateRow = await prisma.appSetting.findUnique({ where: { key: STATE_KEY } }).catch(() => null);
  if (!force && (parse(stateRow && stateRow.value, {}).lastRun === today || hour < 9)) return { skipped: true };
  const send = notify || require('./notify').notifyUsers; // eslint-disable-line global-require
  const sentRow = await prisma.appSetting.findUnique({ where: { key: SENT_KEY } }).catch(() => null);
  const sent = parse(sentRow && sentRow.value, {});
  const hr = await hrUserIds();
  const told = { calendar: 0, escalated: 0, records: 0, findings: 0, audits: 0 };
  const fresh = (key, weekly) => !sent[key] || (weekly && daysBetween(sent[key], today) >= 7);
  const go = async (key, weekly, users, title, message, section, counter) => {
    if (!fresh(key, weekly)) return;
    const ids = [...new Set(users.filter(Boolean))];
    if (!ids.length) return;
    await send(ids, { title, message, open: `/admin/hr-audit?section=${section}` }).catch(() => null);
    sent[key] = today;
    told[counter] += 1;
  };
  for (const r of (await dueRows(today)).filter(open)) {
    const mark = r.daysLeft < 0 ? 'od' : r.daysLeft === 0 ? 'm0' : r.daysLeft <= 7 ? 'm7' : null;
    if (!mark) continue; // eslint-disable-line no-continue
    const ownerUser = await userOfEmployee(r.ownerEmployeeId); // eslint-disable-line no-await-in-loop
    const what = `${r.name}${r.period ? ` (${r.period})` : ''}`;
    const title = mark === 'od' ? `⚠️ Overdue: ${what}` : mark === 'm0' ? `📅 Due today: ${what}` : `📅 Due in ${r.daysLeft} days: ${what}`;
    const message = `${what} is due on ${pretty(r.dueOn)}${r.ownerName ? `. Owner: ${r.ownerName}` : ''}. Mark it done with the challan or acknowledgement number.`;
    await go(`cal:${r.itemId}:${r.periodKey}:${mark}`, mark === 'od', [ownerUser, ...hr], title, message, 'calendar', 'calendar'); // eslint-disable-line no-await-in-loop
    if (mark === 'od' && -r.daysLeft >= st.escalateAfterDays && r.escalateToId) {
      const escUser = await userOfEmployee(r.escalateToId); // eslint-disable-line no-await-in-loop
      await go(`cal:${r.itemId}:${r.periodKey}:esc`, true, [escUser], `⚠️ Still overdue: ${what}`, `${what} was due on ${pretty(r.dueOn)} and is still not done. Owner: ${r.ownerName || 'not named'}.`, 'calendar', 'escalated'); // eslint-disable-line no-await-in-loop
    }
  }
  for (const r of await prisma.complianceRecord.findMany({ where: { status: 'Open' } })) {
    for (const [field, label] of [['dueOn', 'is due'], ['validUntil', 'runs out']]) {
      if (!r[field]) continue; // eslint-disable-line no-continue
      const left = daysBetween(today, r[field]);
      const mark = left < 0 ? 'od' : left === 0 ? 'm0' : left <= 7 ? 'm7' : left <= 30 ? 'm30' : left <= 60 && field === 'validUntil' ? 'm60' : null;
      if (!mark) continue; // eslint-disable-line no-continue
      await go(`rec:${r.id}:${field}:${mark}`, mark === 'od', hr, left < 0 ? `⚠️ Passed: ${r.title}` : `📋 ${r.title} ${label} in ${left} day${left === 1 ? '' : 's'}`, `${r.kind}: ${r.title} ${label} on ${pretty(r[field])}.`, 'records', 'records'); // eslint-disable-line no-await-in-loop
    }
  }
  for (const f of await prisma.complianceFinding.findMany({ where: { status: { not: 'Closed' } } })) {
    if (f.targetOn && f.targetOn < today) await go(`fnd:${f.id}:od`, true, hr, `⚠️ Finding overdue: ${f.code}`, `${f.title} was to be fixed by ${pretty(f.targetOn)}.${f.ownerName ? ` Owner: ${f.ownerName}.` : ''}`, 'findings', 'findings'); // eslint-disable-line no-await-in-loop
  }
  for (const x of await prisma.complianceAudit.findMany({ where: { active: true } })) {
    if (!x.nextDueOn) continue; // eslint-disable-line no-continue
    const left = daysBetween(today, x.nextDueOn);
    const mark = left < 0 ? 'od' : left === 0 ? 'm0' : left <= 7 ? 'm7' : null;
    if (mark) await go(`aud:${x.id}:${x.nextDueOn}:${mark}`, mark === 'od', hr, left < 0 ? `⚠️ Self-audit overdue: ${x.title}` : `🔎 Self-audit due ${left === 0 ? 'today' : `in ${left} days`}: ${x.title}`, `${x.title} is due on ${pretty(x.nextDueOn)}.`, 'audits', 'audits'); // eslint-disable-line no-await-in-loop
  }
  const keep = Object.fromEntries(Object.entries(sent).filter(([, v]) => daysBetween(v, today) <= 120));
  await prisma.appSetting.upsert({ where: { key: SENT_KEY }, update: { value: JSON.stringify(keep) }, create: { key: SENT_KEY, value: JSON.stringify(keep) } });
  await prisma.appSetting.upsert({ where: { key: STATE_KEY }, update: { value: JSON.stringify({ lastRun: today }) }, create: { key: STATE_KEY, value: JSON.stringify({ lastRun: today }) } });
  return { told };
}
let timer = null;
function startSchedule() {
  if (timer) return;
  timer = setInterval(() => { sweep().catch((e) => console.error('[compliance] reminders failed: %s', e && e.message)); }, 3600000); // eslint-disable-line no-console
  if (timer.unref) timer.unref();
}

module.exports = {
  actor, getSettings, saveSettings, listItems, createItem, updateItem, starterItems, peopleFind, calendar, markDone, undoDone,
  listRecords, saveRecord, closeRecord, listAudits, saveAudit, starterAudits, runAudit, createFinding, listFindings, actOnFinding,
  gratuity, overview, exportRows, sweep, startSchedule, occurrencesOf, similar, estimateOf, serviceOn,
  AREAS, RECORD_KINDS, FINDING_STATUSES,
};
