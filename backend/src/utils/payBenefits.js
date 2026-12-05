// ---------------------------------------------------------------------------
// PAY AND BENEFITS (HR gap area 12, 2026-12-05; questions 268-278, 486, 513). A section inside Payroll & Compensation.
//
// EVERYTHING HERE IS A RECORD OR A COMPARISON. Nothing changes a salary structure, a payroll record, leave or attendance: an approved
// revision round or special payment is still entered where it is entered today, and this section only says whether it has been.
//
//   Benefits, who is on them, what was used          Nominees for PF / gratuity / insurance
//   Pay ranges by designation and the pay matrix      Yearly salary revision round (Super Admin approves)
//   Special payment requests (Super Admin approves)   A second person's check of incentives and special payments
//   Maternity cases
//
//   Who: whoever may edit Payroll & Compensation manages (the routes check it). Maternity: HR, Admin, Super Admin. Employees see their
//   own benefits and nominees only, and only once the Super Admin switches that on (OFF to start).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const { withoutSystemAccounts } = require('./systemAccounts');
const { EXITED } = require('./audience');

const SETTINGS_KEY = 'paybenefits.settings';
const DEFAULTS = { employeesOn: false };
const KINDS = ['Health insurance', 'Accident insurance', 'Life insurance', 'Retirement', 'Travel or meals', 'Wellness', 'Other'];
const MEMBER_STATUS = ['Asked', 'Enrolled', 'Declined', 'Ended'];
const SCHEMES = ['PF', 'Gratuity', 'Insurance'];
const SPECIAL_KINDS = ['Joining bonus', 'Retention bonus', 'Special allowance', 'Performance bonus', 'Festival bonus', 'Other'];

const BENEFIT_FIELDS = [
  { key: 'name', type: 'text', required: true, label: 'Benefit' },
  { key: 'kind', type: 'select', options: KINDS, required: true, label: 'Kind' },
  { key: 'provider', type: 'text', label: 'Provider' },
  { key: 'whoCanJoin', type: 'text', label: 'Who can have it', max: 300 },
  { key: 'details', type: 'long', label: 'What it gives' },
  { key: 'howToClaim', type: 'long', label: 'How to claim' },
  { key: 'renewalDate', type: 'date', label: 'Renews on' },
  { key: 'yearlyCost', type: 'money', label: 'Cost per person a year (Rs)' },
  { key: 'canAsk', type: 'bool', label: 'Employees can ask to join' },
  { key: 'active', type: 'bool', label: 'In use' },
];
const MEMBER_FIELDS = [
  { key: 'benefitId', type: 'text', required: true, label: 'Benefit' },
  { key: 'employeeId', type: 'text', required: true, label: 'Employee' },
  { key: 'status', type: 'select', options: MEMBER_STATUS, required: true, label: 'Status' },
  { key: 'dependants', type: 'long', label: 'Family members covered' },
  { key: 'fromDate', type: 'date', label: 'Covered from' },
  { key: 'endDate', type: 'date', label: 'Covered until' },
  { key: 'note', type: 'text', label: 'Note', max: 500 },
];
const USE_FIELDS = [
  { key: 'benefitId', type: 'text', required: true, label: 'Benefit' },
  { key: 'employeeId', type: 'text', required: true, label: 'Employee' },
  { key: 'usedOn', type: 'date', required: true, label: 'Date used' },
  { key: 'amount', type: 'money', label: 'Amount (Rs)' },
  { key: 'note', type: 'text', label: 'What for', max: 500 },
];
const BAND_FIELDS = [
  { key: 'designation', type: 'text', required: true, label: 'Designation' },
  { key: 'minMonthly', type: 'money', required: true, label: 'Lowest monthly pay' },
  { key: 'maxMonthly', type: 'money', required: true, label: 'Highest monthly pay' },
  { key: 'marketMonthly', type: 'money', label: 'Market monthly pay' },
  { key: 'source', type: 'text', label: 'Where the market figure is from', max: 300 },
  { key: 'asOn', type: 'date', label: 'Figure as on' },
];
const MATERNITY_FIELDS = [
  { key: 'employeeId', type: 'text', required: true, label: 'Employee' },
  { key: 'expectedOn', type: 'date', required: true, label: 'Expected date' },
  { key: 'noticeOn', type: 'date', label: 'Told the company on' },
  { key: 'leaveFrom', type: 'date', label: 'Leave from' },
  { key: 'leaveTo', type: 'date', label: 'Leave to' },
  { key: 'medicalBonusOn', type: 'date', label: 'Medical bonus paid on' },
  { key: 'medicalBonusAmount', type: 'money', label: 'Medical bonus (Rs)' },
  { key: 'crecheNote', type: 'text', label: 'Creche arrangement', max: 500 },
  { key: 'nursingBreaksFrom', type: 'date', label: 'Nursing breaks from' },
  { key: 'note', type: 'long', label: 'Note' },
];

const settings = () => K.setting(SETTINGS_KEY, DEFAULTS);
const monthlyOf = (s) => (!s ? 0 : K.money(s.payMode === 'Stipend' ? s.stipend || 0 : (s.basic || 0) + (s.hra || 0) + (s.bonus || 0) + (s.specialAllowance || 0) + (s.conveyance || 0)));
const median = (list) => { if (!list.length) return null; const a = [...list].sort((x, y) => x - y); const m = Math.floor(a.length / 2); return K.money(a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2); };
const norm = (s) => String(s || '').trim().toLowerCase();

// Everybody working now, with the monthly gross of the salary structure on file (0 = none).
async function working() {
  const rows = await prisma.employee.findMany({
    where: withoutSystemAccounts({ employmentStatus: { notIn: EXITED } }),
    select: { id: true, name: true, employeeCode: true, department: true, designation: true, salaryStructure: true },
    orderBy: { name: 'asc' },
  });
  return rows.map((e) => ({ id: e.id, name: e.name, code: e.employeeCode, department: e.department || '', designation: e.designation || '', monthly: monthlyOf(e.salaryStructure) }));
}
// Names for any id, people who have left included.
async function namesOf(ids) {
  const rows = await prisma.employee.findMany({ where: { id: { in: [...new Set(ids)].filter(Boolean) } }, select: { id: true, name: true, employeeCode: true, department: true, designation: true } });
  return new Map(rows.map((e) => [e.id, e]));
}
const withNames = async (rows) => {
  const m = await namesOf(rows.map((r) => r.employeeId));
  return rows.map((r) => ({ ...r, name: m.get(r.employeeId)?.name || 'Removed employee', code: m.get(r.employeeId)?.employeeCode || '', department: m.get(r.employeeId)?.department || '' }));
};
const employeeThere = async (id) => !!(id && await prisma.employee.findUnique({ where: { id: String(id) }, select: { id: true } }));

async function context(user, { manage = false } = {}) {
  const s = await settings();
  const me = await K.ownEmployee(user);
  return { manage, hr: K.isHr(user), canApprove: K.isSuper(user), employeesOn: !!s.employeesOn, mine: !!(s.employeesOn && me) };
}
async function saveSettings(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin switches this on or off.', 403);
  return K.saveSetting(user, SETTINGS_KEY, { employeesOn: K.yes((body || {}).employeesOn) }, 'Pay and benefits settings changed');
}

// ---- benefits ---------------------------------------------------------------
async function benefits() {
  const [list, members, uses, people] = await Promise.all([
    prisma.hrBenefit.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] }),
    prisma.hrBenefitMember.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.hrBenefitUse.findMany({ orderBy: { usedOn: 'desc' } }),
    working(),
  ]);
  const title = new Map(list.map((b) => [b.id, b.name]));
  const since = K.addDays(K.istToday(), -365);
  const summary = list.map((b) => {
    const on = members.filter((m) => m.benefitId === b.id && m.status === 'Enrolled');
    const used = uses.filter((u) => u.benefitId === b.id && u.usedOn >= since);
    return {
      id: b.id, name: b.name, enrolled: on.length, asked: members.filter((m) => m.benefitId === b.id && m.status === 'Asked').length,
      usedBy: new Set(used.map((u) => u.employeeId)).size, claims: used.length, amount: K.money(used.reduce((a, u) => a + u.amount, 0)),
      yearlyCost: b.yearlyCost ? K.money(b.yearlyCost * on.length) : null,
    };
  });
  const named = (rows) => rows.map((r) => ({ ...r, benefit: title.get(r.benefitId) || 'Removed benefit' }));
  return {
    kinds: KINDS, statuses: MEMBER_STATUS, benefits: list, summary,
    members: named(await withNames(members)), uses: named(await withNames(uses)),
    people: people.map(({ id, name, code }) => ({ id, name, code })),
  };
}
async function saveBenefit(user, id, body) {
  return K.save(user, 'hrBenefit', 'HrBenefit', BENEFIT_FIELDS, id, body, {}, (r) => r.name);
}
async function removeBenefit(user, id) {
  if (await prisma.hrBenefitMember.count({ where: { benefitId: String(id) } })) return K.bad('People are recorded on this benefit. Untick "In use" instead of removing it.', 409);
  if (await prisma.hrBenefitUse.count({ where: { benefitId: String(id) } })) return K.bad('Use is recorded for this benefit. Untick "In use" instead of removing it.', 409);
  return K.remove(user, 'hrBenefit', 'HrBenefit', id);
}
async function checkLink(body, old) {
  const benefitId = body.benefitId ?? old?.benefitId;
  const employeeId = body.employeeId ?? old?.employeeId;
  if (!benefitId || !await prisma.hrBenefit.findUnique({ where: { id: String(benefitId) } })) return K.bad('Choose the benefit.');
  if (!await employeeThere(employeeId)) return K.bad('Choose the employee.');
  return null;
}
async function saveMember(user, id, body) {
  const old = id ? await prisma.hrBenefitMember.findUnique({ where: { id: String(id) } }) : null;
  const wrong = await checkLink(body, old);
  if (wrong) return wrong;
  const benefitId = String(body.benefitId ?? old.benefitId);
  const employeeId = String(body.employeeId ?? old.employeeId);
  const status = body.status ?? old?.status;
  if (['Asked', 'Enrolled'].includes(status) && await prisma.hrBenefitMember.findFirst({ where: { benefitId, employeeId, status: { in: ['Asked', 'Enrolled'] }, NOT: { id: old?.id || '' } } })) return K.bad('This person is already recorded on this benefit.', 409);
  const decided = status !== 'Asked' && status !== old?.status ? { decidedByName: user.name || null, decidedAt: new Date() } : {};
  return K.save(user, 'hrBenefitMember', 'HrBenefitMember', MEMBER_FIELDS, id, body, decided, (r) => `${r.status} ${r.employeeId}`);
}
const removeMember = (user, id) => K.remove(user, 'hrBenefitMember', 'HrBenefitMember', id, (r) => r.employeeId);
async function saveUse(user, id, body) {
  const old = id ? await prisma.hrBenefitUse.findUnique({ where: { id: String(id) } }) : null;
  const wrong = await checkLink(body, old);
  if (wrong) return wrong;
  return K.save(user, 'hrBenefitUse', 'HrBenefitUse', USE_FIELDS, id, { ...body, amount: body.amount === '' ? 0 : body.amount }, (o) => (o ? {} : { createdByName: user.name || null }), (r) => `${r.usedOn} ${r.amount}`);
}
const removeUse = (user, id) => K.remove(user, 'hrBenefitUse', 'HrBenefitUse', id, (r) => `${r.usedOn} ${r.amount}`);

// ---- nominees ---------------------------------------------------------------
const ageOn = (dob, day) => Math.floor((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${dob}T00:00:00Z`)) / (365.25 * 86400000));

// A scheme's nominees are saved as a whole set (shares add up to 100). The old set is kept, marked as replaced.
async function saveNominees(user, employeeId, body) {
  const { scheme, nominees } = body || {};
  if (!SCHEMES.includes(scheme)) return K.bad('Choose PF, Gratuity or Insurance.');
  if (!Array.isArray(nominees) || !nominees.length || nominees.length > 8) return K.bad('Add between 1 and 8 nominees.');
  const today = K.istToday();
  const rows = [];
  for (const n of nominees) { // eslint-disable-line no-restricted-syntax
    const name = String(n.name || '').trim().slice(0, 120);
    const relationship = String(n.relationship || '').trim().slice(0, 60);
    const sharePct = Number(n.sharePct);
    if (!name || !relationship) return K.bad('Every nominee needs a name and a relationship.');
    if (!Number.isInteger(sharePct) || sharePct < 1 || sharePct > 100) return K.bad('Every share is a whole number from 1 to 100.');
    const dateOfBirth = n.dateOfBirth ? String(n.dateOfBirth).slice(0, 10) : null;
    if (dateOfBirth && (!K.isDay(dateOfBirth) || dateOfBirth > today)) return K.bad(`The date of birth of ${name} is not a valid date.`);
    const guardian = String(n.guardian || '').trim().slice(0, 120) || null;
    if (dateOfBirth && ageOn(dateOfBirth, today) < 18 && !guardian) return K.bad(`${name} is under 18. Write the guardian's name.`);
    rows.push({ employeeId, scheme, name, relationship, sharePct, dateOfBirth, guardian, savedByName: user.name || null });
  }
  const total = rows.reduce((a, r) => a + r.sharePct, 0);
  if (total !== 100) return K.bad(`The shares add up to ${total}. They must add up to 100.`);
  await prisma.$transaction([
    prisma.hrNomination.updateMany({ where: { employeeId, scheme, replacedAt: null }, data: { replacedAt: new Date() } }),
    ...rows.map((data) => prisma.hrNomination.create({ data })),
  ]);
  // names of family members stay out of the audit line
  await K.audit(user, 'Nominees saved', 'HrNomination', employeeId, `${scheme}: ${rows.length} nominee(s)`);
  return { ok: true };
}
async function saveNomineesFor(user, employeeId, body) {
  if (!await employeeThere(employeeId)) return K.bad('Choose the employee.');
  return saveNominees(user, String(employeeId), body);
}
async function nominations() {
  const [people, current, old] = await Promise.all([
    working(),
    prisma.hrNomination.findMany({ where: { replacedAt: null }, orderBy: [{ scheme: 'asc' }, { sharePct: 'desc' }] }),
    prisma.hrNomination.count({ where: { replacedAt: { not: null } } }),
  ]);
  const has = new Set(current.map((n) => `${n.employeeId}|${n.scheme}`));
  const missing = people.map((p) => ({ employeeId: p.id, name: p.name, code: p.code, department: p.department, missing: SCHEMES.filter((s) => !has.has(`${p.id}|${s}`)) })).filter((p) => p.missing.length);
  // a nomination's own `name` is the nominee; keep it before the employee's name is put on the row
  return { schemes: SCHEMES, rows: await withNames(current.map((n) => ({ ...n, nominee: n.name }))), missing, replaced: old, people: people.map(({ id, name, code }) => ({ id, name, code })) };
}

// ---- the employee's own view --------------------------------------------------
async function myEmployee(user) {
  if (!(await settings()).employeesOn) return K.bad('Benefits and nominees are not switched on yet.', 403);
  const me = await K.ownEmployee(user);
  return me || K.bad('Your login is not linked to an employee record.', 404);
}
async function mine(user) {
  const me = await myEmployee(user);
  if (me.error) return me;
  const [list, members, nominees] = await Promise.all([
    prisma.hrBenefit.findMany({ where: { active: true }, orderBy: { name: 'asc' } }),
    prisma.hrBenefitMember.findMany({ where: { employeeId: me.id }, orderBy: { createdAt: 'desc' } }),
    prisma.hrNomination.findMany({ where: { employeeId: me.id, replacedAt: null }, orderBy: [{ scheme: 'asc' }, { sharePct: 'desc' }] }),
  ]);
  return {
    schemes: SCHEMES,
    // the company's own cost per person is not part of what an employee is shown
    benefits: list.map(({ yearlyCost, createdAt, active, ...b }) => ({ ...b, mine: members.find((m) => m.benefitId === b.id) || null })), // eslint-disable-line no-unused-vars
    nominees,
  };
}
async function askToJoin(user, benefitId, body) {
  const me = await myEmployee(user);
  if (me.error) return me;
  const b = await prisma.hrBenefit.findUnique({ where: { id: String(benefitId) } });
  if (!b || !b.active || !b.canAsk) return K.bad('This benefit does not take requests.', 404);
  if (await prisma.hrBenefitMember.findFirst({ where: { benefitId: b.id, employeeId: me.id, status: { in: ['Asked', 'Enrolled'] } } })) return K.bad('You have already asked, or you are already on it.', 409);
  const row = await prisma.hrBenefitMember.create({ data: { benefitId: b.id, employeeId: me.id, status: 'Asked', dependants: String((body || {}).dependants || '').trim().slice(0, 2000) || null } });
  await K.audit(user, 'Benefit asked for', 'HrBenefitMember', row.id, b.name);
  return { ok: true };
}
async function saveMine(user, body) {
  const me = await myEmployee(user);
  return me.error ? me : saveNominees(user, me.id, body);
}

// ---- pay ranges and the matrix ----------------------------------------------
async function matrix() {
  const [people, bands] = await Promise.all([working(), prisma.hrPayBand.findMany({ orderBy: { designation: 'asc' } })]);
  const bandOf = new Map(bands.map((b) => [norm(b.designation), b]));
  const groups = new Map();
  people.forEach((p) => {
    const key = norm(p.designation);
    if (!groups.has(key)) groups.set(key, { designation: p.designation || 'No designation', list: [] });
    groups.get(key).list.push(p);
  });
  const outside = [];
  const rows = [...groups.entries()].map(([key, g]) => {
    const paid = g.list.filter((p) => p.monthly > 0);
    const amounts = paid.map((p) => p.monthly);
    const band = bandOf.get(key) || null;
    let below = 0; let above = 0;
    if (band) {
      paid.forEach((p) => {
        const where = p.monthly < band.minMonthly ? 'Below the range' : p.monthly > band.maxMonthly ? 'Above the range' : null;
        if (!where) return;
        if (where === 'Below the range') below += 1; else above += 1;
        outside.push({ employeeId: p.id, name: p.name, code: p.code, department: p.department, designation: p.designation, monthly: p.monthly, min: band.minMonthly, max: band.maxMonthly, where });
      });
    }
    return {
      designation: g.designation, people: g.list.length, noSalary: g.list.length - paid.length,
      departments: [...new Set(g.list.map((p) => p.department).filter(Boolean))].length,
      lowest: amounts.length ? Math.min(...amounts) : null, median: median(amounts), highest: amounts.length ? Math.max(...amounts) : null,
      min: band?.minMonthly ?? null, max: band?.maxMonthly ?? null, market: band?.marketMonthly ?? null, below: band ? below : null, above: band ? above : null,
    };
  }).sort((a, b) => a.designation.localeCompare(b.designation));
  return { bands, matrix: rows, outside, noRange: rows.filter((r) => r.min === null).length, designations: rows.map((r) => r.designation).filter((d) => d !== 'No designation') };
}
async function saveBand(user, id, body) {
  const old = id ? await prisma.hrPayBand.findUnique({ where: { id: String(id) } }) : null;
  const min = Number(body.minMonthly ?? old?.minMonthly);
  const max = Number(body.maxMonthly ?? old?.maxMonthly);
  if (Number.isFinite(min) && Number.isFinite(max) && max < min) return K.bad('The highest pay is below the lowest pay.');
  const designation = String(body.designation ?? old?.designation ?? '').trim();
  const all = await prisma.hrPayBand.findMany({ select: { id: true, designation: true } });
  if (all.some((b) => b.id !== old?.id && norm(b.designation) === norm(designation))) return K.bad('This designation already has a pay range.', 409);
  return K.save(user, 'hrPayBand', 'HrPayBand', BAND_FIELDS, id, body, {}, (r) => r.designation);
}
const removeBand = (user, id) => K.remove(user, 'hrPayBand', 'HrPayBand', id, (r) => r.designation);

// ---- the salary revision round ------------------------------------------------
const roundTotals = (lines) => {
  const current = K.money(lines.reduce((a, l) => a + l.currentMonthly, 0));
  const proposed = K.money(lines.reduce((a, l) => a + l.proposedMonthly, 0));
  return { people: lines.length, current, proposed, monthly: K.money(proposed - current), yearly: K.money((proposed - current) * 12), pct: current ? Math.round(((proposed - current) / current) * 1000) / 10 : null };
};
async function rounds() {
  const [list, lines] = await Promise.all([prisma.hrRevisionRound.findMany({ orderBy: { createdAt: 'desc' } }), prisma.hrRevisionLine.findMany()]);
  return { rounds: list.map((r) => ({ ...r, ...roundTotals(lines.filter((l) => l.roundId === r.id)) })) };
}
async function round(id) {
  const r = await prisma.hrRevisionRound.findUnique({ where: { id: String(id) } });
  if (!r) return K.bad('That round is not there any more.', 404);
  const lines = await prisma.hrRevisionLine.findMany({ where: { roundId: r.id } });
  const people = await working();
  const nowPay = new Map(people.map((p) => [p.id, p.monthly]));
  const rows = (await withNames(lines)).map((l) => ({
    ...l, increase: K.money(l.proposedMonthly - l.currentMonthly), pct: l.currentMonthly ? Math.round(((l.proposedMonthly - l.currentMonthly) / l.currentMonthly) * 1000) / 10 : null,
    // read from the salary structure as it is today: the round itself never writes it
    nowMonthly: nowPay.has(l.employeeId) ? nowPay.get(l.employeeId) : null,
    entered: r.status === 'Approved' && nowPay.has(l.employeeId) && nowPay.get(l.employeeId) >= l.proposedMonthly - 1,
  })).sort((a, b) => a.name.localeCompare(b.name));
  return {
    round: r, lines: rows, totals: roundTotals(lines), notEntered: r.status === 'Approved' ? rows.filter((l) => !l.entered).length : null,
    people: people.filter((p) => p.monthly > 0).map(({ id: pid, name, code, monthly }) => ({ id: pid, name, code, monthly })),
    departments: [...new Set(people.map((p) => p.department).filter(Boolean))].sort(),
  };
}
async function createRound(user, body) {
  const name = String((body || {}).name || '').trim().slice(0, 120);
  const effectiveMonth = String((body || {}).effectiveMonth || '');
  if (!name) return K.bad('Give the round a name.');
  if (!K.isMonth(effectiveMonth)) return K.bad('Choose the month the new pay starts.');
  const row = await prisma.hrRevisionRound.create({ data: { name, effectiveMonth, note: String(body.note || '').trim().slice(0, 2000) || null, createdById: user.id, createdByName: user.name || null } });
  await K.audit(user, 'Salary revision round started', 'HrRevisionRound', row.id, `${name} from ${effectiveMonth}`);
  return { round: row };
}
async function draftRound(id) {
  const r = await prisma.hrRevisionRound.findUnique({ where: { id: String(id) } });
  if (!r) return K.bad('That round is not there any more.', 404);
  if (!['Draft', 'Returned'].includes(r.status)) return K.bad('Only a draft or returned round can be changed.', 409);
  return r;
}
async function setLine(user, id, body) {
  const r = await draftRound(id);
  if (r.error) return r;
  const person = (await working()).find((p) => p.id === String((body || {}).employeeId));
  if (!person) return K.bad('Choose a working employee.');
  if (!person.monthly) return K.bad('This person has no salary structure yet.');
  const proposed = Number(body.proposedMonthly);
  if (!Number.isFinite(proposed) || proposed <= 0) return K.bad('Write the new monthly pay.');
  const data = { currentMonthly: person.monthly, proposedMonthly: K.money(proposed), reason: String(body.reason || '').trim().slice(0, 500) || null };
  await prisma.hrRevisionLine.upsert({ where: { roundId_employeeId: { roundId: r.id, employeeId: person.id } }, create: { roundId: r.id, employeeId: person.id, ...data }, update: data });
  await K.audit(user, 'Salary revision line saved', 'HrRevisionRound', r.id, `${person.code || person.id}: ${data.currentMonthly} to ${data.proposedMonthly}`);
  return { ok: true };
}
// Add everybody (or one department) with the same percentage. People already in the round are left as they are.
async function addMany(user, id, body) {
  const r = await draftRound(id);
  if (r.error) return r;
  const percent = Number((body || {}).percent);
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) return K.bad('Write a percentage above 0, up to 100.');
  const department = String(body.department || '');
  const there = new Set((await prisma.hrRevisionLine.findMany({ where: { roundId: r.id }, select: { employeeId: true } })).map((l) => l.employeeId));
  const add = (await working()).filter((p) => p.monthly > 0 && !there.has(p.id) && (!department || p.department === department));
  if (!add.length) return K.bad('There is nobody left to add.');
  await prisma.$transaction(add.map((p) => prisma.hrRevisionLine.create({ data: { roundId: r.id, employeeId: p.id, currentMonthly: p.monthly, proposedMonthly: Math.round(p.monthly * (1 + percent / 100)), reason: `${percent}% for ${department || 'everyone'}` } })));
  await K.audit(user, 'Salary revision lines added', 'HrRevisionRound', r.id, `${add.length} people at ${percent}%`);
  return { added: add.length };
}
async function removeLine(user, id, lineId) {
  const r = await draftRound(id);
  if (r.error) return r;
  const out = await prisma.hrRevisionLine.deleteMany({ where: { id: String(lineId), roundId: r.id } });
  if (!out.count) return K.bad('That line is not there any more.', 404);
  await K.audit(user, 'Salary revision line removed', 'HrRevisionRound', r.id);
  return { ok: true };
}
async function removeRound(user, id) {
  const r = await draftRound(id);
  if (r.error) return r;
  await prisma.$transaction([prisma.hrRevisionLine.deleteMany({ where: { roundId: r.id } }), prisma.hrRevisionRound.delete({ where: { id: r.id } })]);
  await K.audit(user, 'Salary revision round removed', 'HrRevisionRound', r.id, r.name);
  return { ok: true };
}
async function sendRound(user, id) {
  const r = await draftRound(id);
  if (r.error) return r;
  if (!await prisma.hrRevisionLine.count({ where: { roundId: r.id } })) return K.bad('Add at least one person first.');
  await prisma.hrRevisionRound.update({ where: { id: r.id }, data: { status: 'Waiting approval', decisionNote: null, decidedAt: null, decidedByName: null } });
  await K.audit(user, 'Salary revision round sent for approval', 'HrRevisionRound', r.id, r.name);
  return { ok: true };
}
async function decideRound(user, id, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin approves a revision round.', 403);
  const r = await prisma.hrRevisionRound.findUnique({ where: { id: String(id) } });
  if (!r) return K.bad('That round is not there any more.', 404);
  if (r.status !== 'Waiting approval') return K.bad('This round is not waiting for approval.', 409);
  const approve = (body || {}).decision === 'approve';
  const note = String((body || {}).note || '').trim().slice(0, 1000) || null;
  if (!approve && !note) return K.bad('Write why it is being returned.');
  await prisma.hrRevisionRound.update({ where: { id: r.id }, data: { status: approve ? 'Approved' : 'Returned', decisionNote: note, decidedByName: user.name || null, decidedAt: new Date() } });
  await K.audit(user, `Salary revision round ${approve ? 'approved' : 'returned'}`, 'HrRevisionRound', r.id, r.name);
  return { ok: true };
}

// ---- special payments, and the second person's check -------------------------
async function special() {
  const rows = await prisma.hrSpecialPay.findMany({ orderBy: { createdAt: 'desc' } });
  const people = await working();
  return { kinds: SPECIAL_KINDS, rows: await withNames(rows), people: people.map(({ id, name, code }) => ({ id, name, code })) };
}
async function askSpecial(user, body) {
  const b = body || {};
  if (!await employeeThere(b.employeeId)) return K.bad('Choose the employee.');
  if (!SPECIAL_KINDS.includes(b.kind)) return K.bad('Choose the kind of payment.');
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0) return K.bad('Write the amount.');
  if (!K.isMonth(b.payMonth)) return K.bad('Choose the pay month.');
  const reason = String(b.reason || '').trim().slice(0, 1000);
  if (!reason) return K.bad('Write the reason.');
  const row = await prisma.hrSpecialPay.create({ data: { employeeId: String(b.employeeId), kind: b.kind, amount: K.money(amount), payMonth: b.payMonth, reason, askedById: user.id, askedByName: user.name || null } });
  await K.audit(user, 'Special payment asked for', 'HrSpecialPay', row.id, `${b.kind} ${row.amount} for ${b.payMonth}`);
  return { row };
}
async function decideSpecial(user, id, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin approves a special payment.', 403);
  const row = await prisma.hrSpecialPay.findUnique({ where: { id: String(id) } });
  if (!row) return K.bad('That request is not there any more.', 404);
  if (row.status !== 'Waiting') return K.bad('This request is already decided.', 409);
  const approve = (body || {}).decision === 'approve';
  const note = String((body || {}).note || '').trim().slice(0, 1000) || null;
  if (!approve && !note) return K.bad('Write why it is rejected.');
  const me = await K.ownEmployee(user);
  if (me && me.id === row.employeeId) return K.bad('You cannot decide a payment to yourself.', 403);
  await prisma.hrSpecialPay.update({ where: { id: row.id }, data: { status: approve ? 'Approved' : 'Rejected', decisionNote: note, decidedById: user.id, decidedByName: user.name || null, decidedAt: new Date() } });
  await K.audit(user, `Special payment ${approve ? 'approved' : 'rejected'}`, 'HrSpecialPay', row.id, `${row.kind} ${row.amount}`);
  return { ok: true };
}
async function markEntered(user, id) {
  const row = await prisma.hrSpecialPay.findUnique({ where: { id: String(id) } });
  if (!row) return K.bad('That request is not there any more.', 404);
  if (row.status !== 'Approved') return K.bad('Only an approved payment can be marked as entered in payroll.', 409);
  await prisma.hrSpecialPay.update({ where: { id: row.id }, data: { status: 'Entered' } });
  await K.audit(user, 'Special payment entered in payroll', 'HrSpecialPay', row.id, `${row.kind} ${row.amount}`);
  return { ok: true };
}
const removeSpecial = async (user, id) => {
  const row = await prisma.hrSpecialPay.findUnique({ where: { id: String(id) } });
  if (row && row.status !== 'Waiting') return K.bad('A decided request is kept.', 409);
  return K.remove(user, 'hrSpecialPay', 'HrSpecialPay', id, (r) => `${r.kind} ${r.amount}`);
};

// Incentive awards and special payments approved in the last six months, with who checked the amount a second time.
async function checkItems() {
  const since = new Date(Date.now() - 183 * 86400000);
  const [awards, extra, checks] = await Promise.all([
    prisma.incentiveAward.findMany({ where: { status: { in: ['Approved', 'Paid'] }, updatedAt: { gte: since } }, orderBy: { updatedAt: 'desc' } }),
    prisma.hrSpecialPay.findMany({ where: { status: { in: ['Approved', 'Entered'] }, createdAt: { gte: since } }, orderBy: { createdAt: 'desc' } }),
    prisma.hrPayCheck.findMany(),
  ]);
  const checkOf = new Map(checks.map((c) => [`${c.source}|${c.sourceId}`, c]));
  const items = [
    ...awards.map((a) => ({ source: 'incentive', sourceId: a.id, employeeId: a.employeeId, what: a.ruleName || 'Incentive', month: a.payMonth || a.month, amount: a.amount, madeBy: a.createdById, approvedById: a.decidedById, approvedBy: a.decidedByName })),
    ...extra.map((x) => ({ source: 'special', sourceId: x.id, employeeId: x.employeeId, what: x.kind, month: x.payMonth, amount: x.amount, madeBy: x.askedById, approvedById: x.decidedById, approvedBy: x.decidedByName })),
  ];
  return (await withNames(items)).map((i) => {
    const c = checkOf.get(`${i.source}|${i.sourceId}`) || null;
    // a changed amount makes an old check out of date
    return { ...i, checkedBy: c?.checkedByName || null, checkedAt: c?.createdAt || null, note: c?.note || null, changed: !!c && Math.abs(c.amount - i.amount) > 0.5 };
  });
}
async function checks(user) {
  const items = await checkItems();
  const rows = items.map(({ madeBy, approvedById, ...i }) => ({ ...i, mayCheck: madeBy !== user.id && approvedById !== user.id && (!i.checkedBy || i.changed) }));
  return { rows, waiting: rows.filter((r) => !r.checkedBy || r.changed).length };
}
async function check(user, body) {
  const b = body || {};
  const item = (await checkItems()).find((i) => i.source === b.source && i.sourceId === b.sourceId);
  if (!item) return K.bad('That payment is not on the list.', 404);
  if (item.madeBy === user.id || item.approvedById === user.id) return K.bad('A second person checks: not the one who entered or approved it.', 403);
  const data = { amount: item.amount, checkedById: user.id, checkedByName: user.name || null, note: String(b.note || '').trim().slice(0, 500) || null, createdAt: new Date() };
  await prisma.hrPayCheck.upsert({ where: { source_sourceId: { source: item.source, sourceId: item.sourceId } }, create: { source: item.source, sourceId: item.sourceId, ...data }, update: data });
  await K.audit(user, 'Payment checked by a second person', 'HrPayCheck', item.sourceId, `${item.what} ${item.amount}`);
  return { ok: true };
}

// ---- maternity -----------------------------------------------------------------
const PRESENT = ['Present', 'Late', 'Work From Home', 'WFH', 'On Duty'];
async function maternity() {
  const cases = await prisma.hrMaternityCase.findMany({ orderBy: { expectedOn: 'desc' } });
  const rows = [];
  for (const c of cases) { // eslint-disable-line no-restricted-syntax
    const from = K.addDays(c.expectedOn, -365);
    const days = await prisma.attendance.findMany({ where: { employeeId: c.employeeId, date: { gte: from, lt: c.expectedOn } }, select: { status: true } }); // eslint-disable-line no-await-in-loop
    const worked = days.reduce((a, d) => a + (PRESENT.includes(d.status) ? 1 : d.status === 'Half Day' ? 0.5 : 0), 0);
    rows.push({ ...c, daysWorked: worked, eligible: worked >= 80 });
  }
  const people = await working();
  return { rows: await withNames(rows), people: people.map(({ id, name, code }) => ({ id, name, code })) };
}
async function saveMaternity(user, id, body) {
  const old = id ? await prisma.hrMaternityCase.findUnique({ where: { id: String(id) } }) : null;
  if (!await employeeThere(body.employeeId ?? old?.employeeId)) return K.bad('Choose the employee.');
  return K.save(user, 'hrMaternityCase', 'HrMaternityCase', MATERNITY_FIELDS, id, body, {}, () => 'maternity case');
}
const removeMaternity = (user, id) => K.remove(user, 'hrMaternityCase', 'HrMaternityCase', id, () => 'maternity case');

// ---- downloads ------------------------------------------------------------------
const table = (name, headers, rows) => ({ name, headers, rows });
async function tableFor(what, { roundId } = {}) {
  if (what === 'matrix') {
    const m = await matrix();
    return table('Pay matrix', ['Designation', 'People', 'Without salary', 'Lowest', 'Middle', 'Highest', 'Range from', 'Range to', 'Market', 'Below range', 'Above range'],
      m.matrix.map((r) => [r.designation, r.people, r.noSalary, r.lowest, r.median, r.highest, r.min, r.max, r.market, r.below, r.above]));
  }
  if (what === 'enrolments' || what === 'utilisation') {
    const b = await benefits();
    if (what === 'enrolments') return table('Benefit enrolments', ['Benefit', 'Employee code', 'Name', 'Status', 'From', 'Until', 'Family covered'], b.members.map((m) => [m.benefit, m.code, m.name, m.status, m.fromDate, m.endDate, m.dependants]));
    return table('Benefit use last 12 months', ['Benefit', 'Enrolled', 'Used by', 'Claims', 'Amount', 'Company cost a year'], b.summary.map((s) => [s.name, s.enrolled, s.usedBy, s.claims, s.amount, s.yearlyCost]));
  }
  if (what === 'nominations') {
    const n = await nominations();
    return table('Nominees', ['Employee code', 'Name', 'Scheme', 'Nominee', 'Relationship', 'Share %', 'Date of birth', 'Guardian'],
      [...n.rows.map((r) => [r.code, r.name, r.scheme, r.nominee, r.relationship, r.sharePct, r.dateOfBirth, r.guardian]), ...n.missing.map((m) => [m.code, m.name, m.missing.join(', '), 'No nominee', '', '', '', ''])]);
  }
  if (what === 'special') {
    const s = await special();
    return table('Special payments', ['Employee code', 'Name', 'Kind', 'Amount', 'Pay month', 'Reason', 'Status', 'Asked by', 'Decided by'], s.rows.map((r) => [r.code, r.name, r.kind, r.amount, r.payMonth, r.reason, r.status, r.askedByName, r.decidedByName]));
  }
  if (what === 'revisions') {
    const list = (await rounds()).rounds;
    const out = [];
    for (const r of roundId ? list.filter((x) => x.id === roundId) : list) { // eslint-disable-line no-restricted-syntax
      const d = await round(r.id); // eslint-disable-line no-await-in-loop
      d.lines.forEach((l) => out.push([r.name, r.effectiveMonth, r.status, l.code, l.name, l.department, l.currentMonthly, l.proposedMonthly, l.increase, l.pct, r.status === 'Approved' ? (l.entered ? 'Yes' : 'No') : '']));
    }
    return table('Salary revision report', ['Round', 'From month', 'Status', 'Employee code', 'Name', 'Department', 'Current monthly', 'New monthly', 'Increase', 'Increase %', 'In salary structure'], out);
  }
  return K.bad('There is no such list.', 404);
}

module.exports = {
  KINDS, SCHEMES, monthlyOf, context, saveSettings,
  benefits, saveBenefit, removeBenefit, saveMember, removeMember, saveUse, removeUse,
  nominations, saveNomineesFor, mine, askToJoin, saveMine,
  matrix, saveBand, removeBand,
  rounds, round, createRound, setLine, addMany, removeLine, removeRound, sendRound, decideRound,
  special, askSpecial, decideSpecial, markEntered, removeSpecial, checks, check,
  maternity, saveMaternity, removeMaternity, table: tableFor,
};
