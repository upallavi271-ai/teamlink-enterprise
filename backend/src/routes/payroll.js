const express = require('express');
const prisma = require('../db');
const { requireAuth, requirePerm } = require('../middleware/auth');
const {
  employeeWhere, departmentWhere, accountsGlobal, matches, OUT_OF_SCOPE,
} = require('../utils/scope');

// Who this caller may see payroll for. The payroll SCREENS are already gated
// to Super Admin / Admin / Accountant by hrms/Payroll & Compensation/view; the
// question here is only which employees inside that. An unconfigured Accounts
// desk keeps the whole company (that is the job); a configured one, and any
// department-scoped lead who is ever granted payroll, is held to their
// departments; everybody else sees their own payslip and nothing more.
function payrollEmployeeWhere(req) {
  if (accountsGlobal(req.user)) return {};
  if (req.user.caps.payrollManage) return departmentWhere(req.user);
  return employeeWhere(req.user);
}
// Record-level twin, so editing a salary structure obeys the same rule the
// list does rather than a second, hand-written one.
function matchesScope(req, employee) {
  return matches(employee, payrollEmployeeWhere(req));
}
const { logAudit } = require('../utils/audit');
const { withoutSystemAccounts } = require('../utils/systemAccounts');
const { monthLabel } = require('../utils/attendanceMath');
const { can } = require('../utils/permissions');
const {
  computeStructure, structureFromRow, PT_SLAB, PT_STATE, DEFAULT_RULES, rulesFrom, ctcSum,
} = require('../utils/salaryRules');
const { renderPayslip, styleFor } = require('../utils/payslipPdf');
const NISH_PAYSLIP = require('../utils/payslipPdfNish'); // NISH Technologies' own payslip layout (PDF and on-screen data)
// Payroll -> Accounts (SPEC B): versioned structures, the per-employee engine.
const SV = require('../utils/salaryVersions');
const PE = require('../utils/payrollEngine');
const PEdit = require('../utils/payrollEdit'); // payroll edit and recalculate (2026-10-13)
const ST = require('../utils/salaryTemplates'); // extra salary structures: the Super Admin's own components (2026-11-28)
const PC = require('../utils/payrollCycle'); // payroll cycle (16th to 15th) - the dates behind a payroll month
const ANL = require('../utils/absentNoLeave');
const JD = require('../utils/payrollJoinDays'); // joined inside the pay period: days before joining apart from LOP
const PROV = require('../utils/payslipProvisional'); // a person's own calculated-not-yet-approved month, marked provisional (2026-11-24)

const router = express.Router();
router.use(requireAuth);


async function getPolicy() {
  let config = await prisma.hrConfig.findFirst();
  // basicPctOfCtc is passed explicitly: the column's default is still the old
  // 50% (see schema.prisma), the Standard Package is 40%.
  if (!config) config = await prisma.hrConfig.create({ data: { basicPctOfCtc: DEFAULT_RULES.basicPctOfCtc } });
  return config;
}

// CTC breakup — utils/salaryRules.js holds the rules (Standard Package: Basic
// 40% of CTC, HRA 40% of Basic, fixed Bonus, PF 12% of Basic, Gratuity 4.81%
// of Basic, Telangana PT slab, Special Allowance absorbs the rest so the pieces
// reconcile exactly to CTC). SalaryStructure.ctc is stored ANNUAL, as it always
// has been; the rules work on the monthly figure.
function salaryBreakup(annualCtc, cfg) {
  return computeStructure((Number(annualCtc) || 0) / 12, cfg);
}

// ---- Who may read whose payslip ---------------------------------------------
//
// Everybody reads their OWN payslips. Reading OTHER people's is for:
//   - the payroll desk (Payroll & Compensation / edit — Super Admin, Admin,
//     Accountant, HR), held to payrollEmployeeWhere() like every payroll list;
//   - the view-only oversight roles (Manager, Assistant Manager), who hold
//     `export` but no write action, held to their HRMS data scope.
// An employee and a TL hold only `view` — their own payslips, nothing more.
async function payslipReach(req) {
  const own = await prisma.employee.findUnique({ where: { userId: req.user.id }, select: { id: true } });
  const ownId = own ? own.id : null;
  if (req.user.caps.payrollManage) return { ownId, where: payrollEmployeeWhere(req) };
  // SECURITY (2026-10-13): no other reach. Manager / Assistant Manager / STL / TL read their OWN payslip only.
  return { ownId, where: null };
}
function reachWhere(reach) {
  if (!reach.where) return { employeeId: reach.ownId || '__no_employee__' };
  if (!Object.keys(reach.where).length) return {};
  return reach.ownId ? { OR: [{ employeeId: reach.ownId }, { employee: reach.where }] } : { employee: reach.where };
}
function reachAllows(reach, employee) {
  if (!employee) return false;
  if (reach.ownId && reach.ownId === employee.id) return true;
  return !!reach.where && matches(employee, reach.where);
}

router.get('/', async (req, res) => {
  // A payslip is the most personal HRMS record there is: your own, or — for
  // the payroll desk and the view-only oversight roles — the ones inside
  // your scope (payslipReach above).
  const reach = await payslipReach(req);
  const where = { ...reachWhere(reach) };
  if (req.query.employeeId) where.employeeId = req.query.employeeId;
  if (req.query.month) where.month = req.query.month;
  const payslips = await prisma.payslip.findMany({ where, include: { employee: true }, orderBy: { month: 'desc' } });
  // Calculated but not approved yet: the person's OWN month shows straight away, marked `provisional` (utils/payslipProvisional.js).
  // Never other people's: the register of everybody's payslips stays the approved ones.
  const own = reach.ownId && (!req.query.employeeId || req.query.employeeId === reach.ownId)
    ? await PROV.ownFor(reach.ownId, { month: req.query.month || null }) : [];
  const list = own.length ? PROV.newestFirst([...own, ...payslips]) : payslips;
  const split = await JD.splitter();
  const out = [];
  for (const p of list) {
    // eslint-disable-next-line no-await-in-loop
    const j = await split(p.month, { workingDays: p.workingDays, daysLop: p.lopDays, employeeId: p.employeeId }, p.employee && p.employee.dateOfJoining);
    out.push(j ? { ...p, lopDays: j.lopDays, join: j } : p);
  }
  res.json(out);
});

// ---- Salary structures ----

// THE PAYROLL OPERATOR'S SCREENS ARE GUARDED BY `edit`, NOT `view`.
//
// Salary structures, the run preview, past runs, F&F and the payroll reports
// are the operator's register — they are not an employee looking at their
// own payslip. Both used to sit behind the same `view`, which was harmless
// only while nobody but the Accounts desk held it. An employee holds it now,
// so the two are separated: SET.ACCOUNTS has edit, EMPLOYEE does not.
//
// GET '/' above is the employee's own payslip history and stays open — it is
// scoped by payslipReach() to their own rows.
// `note` = the component names kept with a salary on an extra structure (utils/salaryTemplates.js), else null.
function breakupOf(ss, cfg, note = null) {
  if (!ss) return null;
  if (ss.payMode === 'Stipend') return null;
  // Stored components win (they may carry HR's overrides); a row with only a
  // CTC on it is computed from the rules.
  if (Number(ss.basic) > 0) return ST.breakupWithNames(structureFromRow(ss), note, ss);
  return Number(ss.ctc) > 0 ? salaryBreakup(ss.ctc, cfg) : null;
}

router.get('/structure', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const cfg = await getPolicy();
  // Salary is the most department-sensitive record in HRMS, so the structure
  // list is held to the caller's departments like everything else.
  const employees = await prisma.employee.findMany({
    where: withoutSystemAccounts(payrollEmployeeWhere(req)), include: { salaryStructure: true }, orderBy: { name: 'asc' },
  });
  const notes = await ST.linesFor(employees.map((e) => e.salaryStructure && e.salaryStructure.currentVersionId));
  const rules = await cutsPolicy();
  res.json(
    employees.map((e) => {
      const ss = e.salaryStructure;
      const note = ss ? notes.get(ss.currentVersionId) : null;
      // employmentStatus: so the list can open on the people who are still here (ACTIVE EMPLOYEES FIRST, founder 2026-11-14); nothing else changes
      const x = cutsFor(ss, breakupOf(ss, cfg, note), rules); // net pay with every cut payroll makes
      return { employeeId: e.id, employeeCode: e.employeeCode, name: e.name, department: e.department, employmentStatus: e.employmentStatus, structure: ss, breakup: x.breakup, stipendCuts: x.stipendCuts };
    })
  );
});

// Old vs new salary as Excel (founder 2026-12-17): the payroll month before ?month against ?month, for the same
// people the list above shows and who may see it. Left employees are not in it. Read only.
router.get('/salary-change', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const SCS = require('../utils/salaryChangeSheet');
  const asked = String(req.query.month || '');
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10); // IST
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : (await PC.monthOf(today)).month;
  const earlier = SCS.previousMonth(month);
  const cfg = await getPolicy();
  const employees = await prisma.employee.findMany({
    where: withoutSystemAccounts({ AND: [payrollEmployeeWhere(req), { employmentStatus: { notIn: ['Relieved', 'Exited', 'Terminated', 'Absconded'] } }] }),
    include: { salaryStructure: true }, orderBy: [{ department: 'asc' }, { name: 'asc' }],
  });
  const ids = employees.map((e) => e.id);
  const [oldOnes, newOnes, withHistory] = await Promise.all([
    SV.versionsFor(ids, earlier),
    SV.versionsFor(ids, month),
    prisma.salaryStructureVersion.findMany({ where: { employeeId: { in: ids } }, distinct: ['employeeId'], select: { employeeId: true } }),
  ]);
  const hasHistory = new Set(withHistory.map((v) => v.employeeId));
  const notes = await ST.linesFor([...oldOnes.values(), ...newOnes.values()].map((v) => v.id));
  const [oldRules, newRules] = [await cutsPolicy(earlier), await cutsPolicy(month)];
  // one saved salary -> what the sheet shows of it
  const side = (ss, noteId, rules, m) => {
    if (!ss) return null;
    const x = cutsFor(ss, breakupOf(ss, cfg, noteId ? notes.get(noteId) || null : null), rules);
    if (ss.payMode === 'Stipend') {
      return Number(ss.stipend) > 0 ? { mode: 'Stipend', salary: Math.round(ss.stipend), net: Math.round(x.stipendCuts ? x.stipendCuts.net : ss.stipend) } : null;
    }
    return x.breakup ? { mode: 'Package', salary: Math.round(x.breakup.ctcCheck), net: Math.round(x.breakup.net) } : null;
  };
  const rows = employees.map((e) => {
    // a record saved before salary history was kept has only its current structure
    const only = (m) => (!hasHistory.has(e.id) && e.salaryStructure && String(e.salaryStructure.effectiveFrom || '') <= `${m}-31` ? e.salaryStructure : null);
    const was = oldOnes.get(e.id);
    const now = newOnes.get(e.id);
    return {
      code: e.employeeCode, name: e.name, department: e.department, designation: e.designation, status: e.employmentStatus,
      before: side(was || only(earlier), was && was.id, oldRules, earlier),
      after: side(now || only(month), now && now.id, newRules, month),
    };
  });
  const [before, after] = [await PC.cycleFor(earlier), await PC.cycleFor(month)];
  const wb = await SCS.workbook({ rows, periods: { before, after } });
  const buf = await wb.xlsx.writeBuffer();
  await logAudit(req, { action: 'EXPORT', entity: 'Payroll', label: `Old vs new salary (${month})`, detail: `${rows.length} employees` });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="salary-old-vs-new-${month}.xlsx"`);
  return res.send(Buffer.from(buf));
});

// The Standard Package reference card (and the live preview while HR types a
// CTC). Pure arithmetic — nothing is read about or written to any employee.
// ?monthlyCtc=25000 (default) · ?ctc=300000 (annual, older callers) · ?bonus=1000
router.get('/reference-structure', requirePerm(null, 'hrms', 'Payroll & Compensation', 'view'), async (req, res) => {
  const cfg = await getPolicy();
  const monthly = req.query.monthlyCtc != null && req.query.monthlyCtc !== ''
    ? Number(req.query.monthlyCtc)
    : (req.query.ctc != null && req.query.ctc !== '' ? Number(req.query.ctc) / 12 : 25000);
  const bonus = req.query.bonus != null && req.query.bonus !== '' ? Number(req.query.bonus) : undefined;
  const esiApplicable = req.query.esi === 'yes' ? true : (req.query.esi === 'no' ? false : null); // the person's own ESI choice (editor)
  const b = computeStructure(Number.isFinite(monthly) ? monthly : 0, cfg, { bonus, esiApplicable });
  res.json(withOwnCuts(b, fullMonth(versionOf(b, { esiApplicable }), await cutsPolicy())));
});

// The caller's OWN salary structure — the employee's side of Payroll &
// Compensation. Never anybody else's.
// WHAT A FULL MONTH ACTUALLY PAYS (founder 2026-12-03: ESI was missing on the employee's card, so net pay showed too high; 2026-12-04:
// "Yes, add it" to HR's screens too). The cuts are the payroll's own arithmetic for a full month (payrollEngine.computeEntry), so no
// salary screen can differ from the payslip on them. `month` picks the rules in force (stipend / PF settings start from a month).
async function cutsPolicy(month) {
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || '')) ? month : new Date().toISOString().slice(0, 7);
  return PE.forMonth(await PE.getPolicy(), m);
}
const fullMonth = (version, policy) => PE.computeEntry({ version, att: { workingDays: 30, daysPresent: 30, daysLop: 0 }, policy });

// the salary record a breakup stands for (a CTC-only record, the Standard Package example, typed figures)
const versionOf = (b, more = {}) => ({
  payMode: 'Package', basic: b.basic, hra: b.hra, bonus: b.bonus, specialAllowance: b.special, conveyance: b.conveyance || 0,
  employeePf: b.employeePf, employerPf: b.employerPf, professionalTax: b.professionalTax, gratuity: b.gratuity,
  tds: null, otherDeductions: 0, esiApplicable: null, ...more,
});

// A breakup (Standard Package or an extra structure) with ESI, TDS and other deductions in it. `otherExtra` = the "other deductions"
// that are not already listed under an extra structure's own names.
function withOwnCuts(breakup, p) {
  const named = breakup.lines ? breakup.lines.deductions.reduce((n, x) => n + x.amount, 0) : 0;
  return {
    ...breakup,
    takeHome: true,
    conveyance: p.conveyance, gross: p.grossPay,
    employeePf: p.pfEmployee, professionalTax: p.professionalTax, esi: p.esiEmployee, tds: p.tds,
    otherDeductions: p.otherDeductions, otherExtra: Math.max(0, p.otherDeductions - named),
    deductions: p.pfEmployee + p.esiEmployee + p.professionalTax + p.tds + p.otherDeductions,
    net: p.netPay,
    // the CTC these pieces make: the company ESI is inside it from 2026-12-15 (older records keep it outside)
    esiEmployer: p.esiEmployer,
    ctcCheck: ctcSum({ monthlyCtc: breakup.monthlyCtc, gross: p.grossPay, employerPf: breakup.employerPf, gratuity: breakup.gratuity, esiEmployer: p.esiEmployer }),
  };
}

// One saved salary -> { breakup, stipendCuts }. A stipend has no breakup; it carries cuts only when payroll would make one.
function cutsFor(ss, breakup, policy) {
  if (ss && ss.payMode === 'Stipend') {
    const p = fullMonth(ss, policy);
    const total = p.esiEmployee + p.tds + p.otherDeductions;
    return { breakup: null, stipendCuts: total > 0 ? { esi: p.esiEmployee, tds: p.tds, otherExtra: p.otherDeductions, deductions: total, net: p.netPay } : null };
  }
  if (!ss || !breakup) return { breakup, stipendCuts: null };
  const source = Number(ss.basic) > 0 ? ss : versionOf(breakup, { tds: ss.tds, otherDeductions: ss.otherDeductions, esiApplicable: ss.esiApplicable });
  return { breakup: withOwnCuts(breakup, fullMonth(source, policy)), stipendCuts: null };
}

// What payroll would take off figures HR is still typing in the Edit window. Pure arithmetic: nothing is read about anyone or saved.
router.post('/take-home-preview', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const b = req.body || {};
  const n = (v) => Math.max(-10000000, Math.min(10000000, Number(v) || 0));
  const typed = {
    basic: n(b.basic), hra: n(b.hra), bonus: n(b.bonus), special: n(b.specialAllowance), conveyance: n(b.conveyance),
    employeePf: n(b.employeePf), employerPf: n(b.employerPf), professionalTax: n(b.professionalTax), gratuity: n(b.gratuity),
    monthlyCtc: n(b.monthlyCtc), // the CTC typed in the editor, so the preview can show the pieces reaching it
  };
  const version = versionOf(typed, {
    tds: b.tds === '' || b.tds === null || b.tds === undefined ? null : n(b.tds),
    otherDeductions: n(b.otherDeductions),
    esiApplicable: b.esiApplicable === true || b.esiApplicable === false ? b.esiApplicable : null,
  });
  res.json(withOwnCuts({ ...typed, valid: typed.special >= 0 }, fullMonth(version, await cutsPolicy(String(b.effectiveFrom || '').slice(0, 7)))));
});

router.get('/my-structure', async (req, res) => {
  const me = await prisma.employee.findUnique({ where: { userId: req.user.id }, include: { salaryStructure: true } });
  if (!me) return res.json({ employee: null, structure: null, breakup: null });
  const cfg = await getPolicy();
  const ss = me.salaryStructure;
  const own = cutsFor(ss, breakupOf(ss, cfg, ss ? await ST.linesOf(ss.currentVersionId) : null), await cutsPolicy());
  return res.json({
    employee: { id: me.id, name: me.name, employeeCode: me.employeeCode, department: me.department, designation: me.designation },
    structure: ss ? { payMode: ss.payMode, ctc: ss.ctc, stipend: ss.stipend, updatedAt: ss.updatedAt } : null,
    breakup: own.breakup,
    stipendCuts: own.stipendCuts,
  });
});

router.get('/structure/:employeeId', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const emp = await prisma.employee.findUnique({ where: { id: req.params.employeeId }, include: { salaryStructure: true } });
  if (!emp) return res.status(404).json({ error: 'Employee not found' });
  if (!matchesScope(req, emp)) return res.status(403).json(OUT_OF_SCOPE);
  const cfg = await getPolicy();
  // Every version, newest first, with which months' payroll used it.
  const [versions, used, locked] = await Promise.all([
    prisma.salaryStructureVersion.findMany({ where: { employeeId: emp.id }, orderBy: { effectiveFrom: 'desc' } }),
    prisma.employeePayrollRun.findMany({ where: { employeeId: emp.id }, select: { month: true, status: true, salaryVersionId: true }, orderBy: { month: 'asc' } }),
    SV.lastLockedMonth(emp.id),
  ]);
  const notes = await ST.linesFor(versions.map((v) => v.id));
  const currentNote = emp.salaryStructure ? notes.get(emp.salaryStructure.currentVersionId) || null : null;
  return res.json({
    employee: { id: emp.id, name: emp.name, employeeCode: emp.employeeCode, department: emp.department, designation: emp.designation, dateOfJoining: emp.dateOfJoining },
    structure: emp.salaryStructure,
    breakup: breakupOf(emp.salaryStructure, cfg, currentNote),
    // the extra structure the current salary is on (null = Standard Package); extraOther = "Other deductions" beyond its own
    custom: currentNote && emp.salaryStructure.payMode !== 'Stipend' ? {
      structureId: currentNote.structureId, structureName: currentNote.structureName, definition: currentNote.definition,
      extraOther: ST.extraOtherOf(currentNote, emp.salaryStructure.otherDeductions),
    } : null,
    versions: versions.map((v) => ({
      ...v,
      breakup: v.payMode === 'Stipend' ? null : ST.breakupWithNames(structureFromRow(v), notes.get(v.id), v),
      runs: used.filter((r) => r.salaryVersionId === v.id).map((r) => ({ month: r.month, status: r.status })),
    })),
    // A new or edited version may only take effect after this month.
    lockedThrough: locked ? locked.month : null,
  });
});

// Removes a version nobody's payroll beyond DRAFT has used.
router.delete('/structure/versions/:versionId', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const v = await prisma.salaryStructureVersion.findUnique({ where: { id: req.params.versionId }, include: { employee: true } });
  if (!v) return res.status(404).json({ error: 'Version not found' });
  if (!matchesScope(req, v.employee)) return res.status(403).json(OUT_OF_SCOPE);
  const usedBy = await prisma.employeePayrollRun.findFirst({ where: { salaryVersionId: v.id, status: { not: 'DRAFT' } } });
  if (usedBy) return res.status(409).json({ error: `This version paid ${usedBy.month} (${usedBy.status}); it can no longer be removed.` });
  const locked = await SV.lastLockedMonth(v.employeeId);
  if (locked && v.effectiveFrom <= `${locked.month}-01`) return res.status(409).json({ error: `Removing it would change ${locked.month}'s payroll, which is already ${locked.status}.` });
  await prisma.salaryStructureVersion.delete({ where: { id: v.id } });
  await ST.setLines(v.id, null);
  await SV.relink(v.employeeId);
  await logAudit({ userId: req.user.id, action: 'Salary structure version removed', entity: 'SalaryStructureVersion', entityId: v.id, fromValue: v.effectiveFrom });
  return res.json({ ok: true });
});

const COMPONENT_FIELDS = ['basic', 'hra', 'bonus', 'specialAllowance', 'employerPf', 'employeePf', 'professionalTax', 'gratuity'];

// Saves ONE employee's structure AS A VERSION (SPEC B §2). Components are
// computed from the CTC HR enters (utils/salaryRules.js) and any component HR
// typed over is kept as typed. Nothing here ever runs for employees HR did
// not save.
//
// Body: { payMode, monthlyCtc | ctc (annual), bonus, components: { basic, … }, stipend,
//         structureId ('standard' | an extra structure's id; left out = stays on the one it is on),
//         effectiveFrom ('YYYY-MM'; default: the latest version's month, or the
//         joining month / this month for a first structure),
//         esiApplicable (true | false | null = automatic), tds (monthly, '' = policy),
//         otherDeductions (monthly), note }
//
// Same effectiveFrom as an existing version → that version is edited; a new
// month → a new version (the previous one ends the day before). Refused when
// the version would take effect on a month whose payroll is beyond DRAFT, so a
// revision never changes a past run. SalaryStructure is then re-mirrored to
// the latest version (the "current version" everything else reads).
router.put('/structure/:employeeId', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const inScope = await prisma.employee.findUnique({ where: { id: req.params.employeeId }, include: { salaryStructure: true } });
  if (!inScope) return res.status(404).json({ error: 'Employee not found' });
  if (!matchesScope(req, inScope)) return res.status(403).json(OUT_OF_SCOPE);
  const body = req.body || {};
  const { stipend } = body;
  const current = inScope.salaryStructure;
  const payMode = body.payMode || (current && current.payMode) || 'Package';
  if (!['Package', 'Stipend'].includes(payMode)) return res.status(400).json({ error: 'Pay mode must be Package or Stipend' });
  const cfg = await getPolicy();

  // Which month the version takes effect from.
  const latest = await prisma.salaryStructureVersion.findFirst({ where: { employeeId: inScope.id }, orderBy: { effectiveFrom: 'desc' } });
  let effectiveFrom;
  if (body.effectiveFrom) {
    effectiveFrom = SV.monthStart(body.effectiveFrom);
    if (!effectiveFrom) return res.status(400).json({ error: 'effectiveFrom must be a month (YYYY-MM)' });
  } else if (latest) {
    effectiveFrom = latest.effectiveFrom;
  } else {
    const doj = inScope.dateOfJoining ? new Date(inScope.dateOfJoining) : null;
    effectiveFrom = doj && !Number.isNaN(doj.getTime())
      ? `${doj.getFullYear()}-${String(doj.getMonth() + 1).padStart(2, '0')}-01`
      : `${new Date().toISOString().slice(0, 7)}-01`;
  }
  const locked = await SV.lastLockedMonth(inScope.id);
  if (locked && effectiveFrom <= `${locked.month}-01`) {
    return res.status(409).json({
      error: `${inScope.name}'s payroll for ${locked.month} is already ${PE.STATUS_LABEL[locked.status] || locked.status}. A revision can only take effect from the following month onwards.`,
      lockedThrough: locked.month,
    });
  }
  const sameMonth = await prisma.salaryStructureVersion.findUnique({ where: { employeeId_effectiveFrom: { employeeId: inScope.id, effectiveFrom } } });
  // The version this one starts from: the one it edits, else the one in force.
  const base = sameMonth || await SV.versionFor(inScope.id, effectiveFrom.slice(0, 7)) || latest || current;

  let annual = null;
  if (body.monthlyCtc != null && body.monthlyCtc !== '') annual = Math.round(Number(body.monthlyCtc)) * 12;
  else if (body.ctc != null && body.ctc !== '') annual = Number(body.ctc);
  if (annual != null && (!Number.isFinite(annual) || annual < 0)) return res.status(400).json({ error: 'CTC must be a positive amount' });
  if (annual == null) annual = base ? Number(base.ctc) || 0 : 0;
  if (payMode === 'Package' && !(annual > 0)) return res.status(400).json({ error: 'Enter the monthly CTC' });

  // Which structure the salary is on (utils/salaryTemplates.js). Left out of the request = the one the base version is on.
  const baseNote = base && base.id ? await ST.linesOf(base.id) : null;
  const baseStructure = baseNote && base.payMode !== 'Stipend' ? baseNote.structureId : ST.STANDARD;
  const asked = body.structureId === undefined || body.structureId === null ? null : String(body.structureId || ST.STANDARD);
  const structureId = asked || baseStructure;
  let custom = null; // { id, definition } when the salary is on an extra structure
  if (payMode === 'Package' && structureId !== ST.STANDARD) {
    const found = await ST.get(structureId);
    if (found) custom = { id: structureId, definition: found };
    else if (baseNote && baseNote.structureId === structureId) custom = { id: structureId, definition: baseNote.definition }; // deleted since: its own copy
    else return res.status(400).json({ error: 'That salary structure no longer exists. Choose another one.' });
    if (body.components && typeof body.components === 'object' && Object.keys(body.components).length) {
      return res.status(400).json({ error: `The parts come from the structure "${custom.definition.name}". Change them by editing the structure, or choose the Standard Package.` });
    }
  }
  const structureChanged = !!base && base.payMode !== 'Stipend' && payMode === 'Package' && structureId !== baseStructure;

  // HR's overrides, kept exactly as typed. Without a new CTC, the base
  // version's stored components carry over as overrides.
  const overrides = {};
  const ctcGiven = (body.monthlyCtc != null && body.monthlyCtc !== '') || (body.ctc != null && body.ctc !== '');
  // a paused structure works nothing out: not for a person moved onto it, not for a new CTC. Saved salaries on it stay as they are.
  if (custom && ST.isPaused(custom.definition) && (structureChanged || !base || (ctcGiven && annual !== (Number(base.ctc) || 0)))) {
    return res.status(400).json({ error: ST.pausedMessage(custom.definition) });
  }
  if (!ctcGiven && !structureChanged && base && payMode === 'Package' && Number(base.basic) > 0) COMPONENT_FIELDS.forEach((f) => { overrides[f] = Number(base[f]) || 0; });
  const typed = body.components && typeof body.components === 'object' ? body.components : {};
  for (const f of COMPONENT_FIELDS) {
    if (typed[f] === undefined || typed[f] === null || typed[f] === '') continue;
    const v = Number(typed[f]);
    if (!Number.isFinite(v)) return res.status(400).json({ error: `${f} must be a number` });
    overrides[f] = Math.round(v);
  }
  let stipendAmount = base ? Number(base.stipend) || 0 : 0;
  if (stipend != null && stipend !== '') {
    const v = Number(stipend);
    if (!Number.isFinite(v) || v < 0) return res.status(400).json({ error: 'Stipend must be a positive amount' });
    stipendAmount = v;
  }
  const pick = (k, fallback) => (Object.prototype.hasOwnProperty.call(body, k) ? body[k] : fallback);
  const esiRaw = pick('esiApplicable', base ? base.esiApplicable : null);
  const esiApplicable = esiRaw === true || esiRaw === 'true' ? true : (esiRaw === false || esiRaw === 'false' ? false : null);
  const tds = pick('tds', base ? base.tds : null);
  // coming from an extra structure, only what was typed on top of its own deductions carries over
  const baseOther = baseNote ? ST.extraOtherOf(baseNote, base.otherDeductions) : (base ? base.otherDeductions : 0);
  const otherDeductions = pick('otherDeductions', baseOther);
  if (tds !== null && tds !== '' && tds !== undefined && !(Number(tds) >= 0)) return res.status(400).json({ error: 'TDS must be 0 or more' });
  if (!(Number(otherDeductions || 0) >= 0)) return res.status(400).json({ error: 'Other deductions must be 0 or more' });

  const bonus = body.bonus != null && body.bonus !== '' ? Number(body.bonus) : undefined;
  let data;
  let note = null; // the component names kept with the version (extra structures only)
  if (custom) {
    // same structure and no new CTC: the saved parts stay as they are, even if the structure was edited since
    const keep = !ctcGiven && !structureChanged && !!baseNote && Number(base.basic) > 0;
    const built = ST.versionData({
      structureId: custom.id, definition: keep ? baseNote.definition : custom.definition, annualCtc: annual, cfg, esiApplicable, tds,
      extraOther: otherDeductions, esiFor: SV.esiFor,
    });
    if (built.error) return res.status(400).json({ error: built.error });
    data = built.data;
    note = built.snapshot;
  } else {
    data = SV.buildComponents({
      payMode, annualCtc: annual, bonus, overrides, stipend: stipendAmount, cfg, esiApplicable, tds, otherDeductions,
    });
    if (baseNote) data.conveyance = 0; // the extra structure's conveyance does not stay behind
  }
  data.note = body.note ? String(body.note).slice(0, 300) : (sameMonth ? sameMonth.note : null);

  const version = sameMonth
    ? await prisma.salaryStructureVersion.update({ where: { id: sameMonth.id }, data })
    : await prisma.salaryStructureVersion.create({ data: { employeeId: inScope.id, effectiveFrom, createdBy: req.user.name, ...data } });
  // Pay register (2026-10-28, utils/payrollRegister.js): a new revision keeps the PF rule (24% / 12% of earned basic, Fixed)
  // of the version it replaces, so the month's PF stays the register's.
  if (!sameMonth && base && base.id && payMode === 'Package' && !custom && !baseNote) {
    const REG = require('../utils/payrollRegister');
    const rule = await REG.pfRuleOf(base.id);
    if (rule) await REG.setPfRule(version.id, rule);
  }
  if (custom) await require('../utils/payrollRegister').setPfRule(version.id, null); // PF as the structure says
  await ST.setLines(version.id, note);
  const structure = await SV.relink(inScope.id);
  await logAudit({
    userId: req.user.id, action: sameMonth ? 'Salary structure version updated' : 'Salary structure version created',
    entity: 'SalaryStructure', entityId: structure.id, toValue: `effective ${effectiveFrom.slice(0, 7)} · CTC ${Math.round(annual / 12)}/month${note ? ` · structure ${note.structureName}` : ''}`,
  });
  // Drafts already calculated from what this changed must be recalculated
  // before they can be submitted (payrollEngine.transition checks this).
  const staleDrafts = await prisma.employeePayrollRun.findMany({
    where: { employeeId: inScope.id, status: 'DRAFT', month: { gte: effectiveFrom.slice(0, 7) } }, select: { month: true },
  });
  res.json({ structure, version, breakup: breakupOf(structure, cfg, note), staleDrafts: staleDrafts.map((d) => d.month) });
});

// ---- Extra salary structures (utils/salaryTemplates.js) ---------------------
// Add / edit / delete is the same right as the CTC split rules (configure); the list and the preview are for whoever sets salaries.

router.get('/structures', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const [templates, cfg, employees] = await Promise.all([
    ST.list(),
    getPolicy(),
    prisma.employee.findMany({ where: withoutSystemAccounts(payrollEmployeeWhere(req)), select: { salaryStructure: { select: { currentVersionId: true, payMode: true } } } }),
  ]);
  const current = employees.map((e) => e.salaryStructure).filter((s) => s && s.payMode !== 'Stipend');
  const notes = await ST.linesFor(current.map((s) => s.currentVersionId));
  const used = new Map();
  notes.forEach((n) => used.set(n.structureId, (used.get(n.structureId) || 0) + 1));
  const rules = rulesFrom(cfg);
  res.json({
    structures: templates.map((t) => ({ ...t, usedBy: used.get(t.id) || 0 })),
    defaults: { employeePct: rules.employeePfPctOfBasic, employerPct: rules.employerPfPctOfBasic, cap: rules.employeePfMonthlyCap, gratuityPct: rules.gratuityPctOfBasic },
  });
});

// The figures of a structure for a monthly CTC: a saved one (structureId) or one still being typed (definition). Writes nothing.
router.post('/structures/preview', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const body = req.body || {};
  const saved = body.structureId ? await ST.get(String(body.structureId)) : null;
  const typed = saved || body.definition;
  if (!typed) return res.status(404).json({ error: 'That salary structure no longer exists.' });
  if (saved && ST.isPaused(saved)) return res.json({ error: ST.pausedMessage(saved), breakup: null, paused: true });
  const policy = await getPolicy();
  const cleaned = ST.cleanDefinition({ ...typed, name: typed.name || 'New structure' }, policy);
  if (cleaned.error) return res.json({ error: cleaned.error, breakup: null });
  // the same figures a save would store: company ESI inside the CTC
  const result = ST.compute(cleaned.definition, Number(body.monthlyCtc) || 0, { cfg: policy, esiApplicable: body.esiApplicable === true || body.esiApplicable === false ? body.esiApplicable : null });
  let breakup = ST.breakupOfResult(result, cleaned.definition.name);
  if (!result.error && breakup) {
    const named = breakup.lines.deductions.reduce((n, x) => n + x.amount, 0);
    const version = versionOf(breakup, {
      tds: body.tds === '' || body.tds === null || body.tds === undefined ? null : Math.max(0, Number(body.tds) || 0),
      otherDeductions: named + Math.max(0, Math.round(Number(body.otherOnTop) || 0)),
      esiApplicable: body.esiApplicable === true || body.esiApplicable === false ? body.esiApplicable : null,
    });
    breakup = withOwnCuts(breakup, fullMonth(version, await cutsPolicy(String(body.effectiveFrom || '').slice(0, 7))));
  }
  return res.json({ error: result.error, breakup });
});

async function saveStructure(req, res, id) {
  const cleaned = ST.cleanDefinition(req.body, await getPolicy());
  if (cleaned.error) return res.status(400).json({ error: cleaned.error });
  const all = await ST.list();
  if (id && !all.some((t) => t.id === id)) return res.status(404).json({ error: 'That salary structure no longer exists.' });
  if (all.some((t) => t.id !== id && t.name.toLowerCase() === cleaned.definition.name.toLowerCase())) {
    return res.status(409).json({ error: `There is already a structure called "${cleaned.definition.name}".` });
  }
  const saved = await ST.save(id, cleaned.definition, req.user);
  await logAudit({
    userId: req.user.id, action: id ? 'Salary structure edited' : 'Salary structure added', entity: 'SalaryTemplate', entityId: saved.id,
    toValue: `${saved.name}: ${saved.components.map((c) => c.name).join(', ')}`.slice(0, 500),
  });
  return res.json(saved);
}
const configureStructures = requirePerm(null, 'hrms', 'Payroll & Compensation', 'configure');
router.post('/structures', configureStructures, (req, res) => saveStructure(req, res, null));
router.put('/structures/:id', configureStructures, (req, res) => saveStructure(req, res, req.params.id));
// Pause / Resume (founder 2026-12-29): a paused structure cannot be chosen or used for a new salary; saved salaries stay.
async function pauseStructure(req, res, paused) {
  const t = await ST.setPaused(req.params.id, paused, req.user);
  if (!t) return res.status(404).json({ error: 'That salary structure no longer exists.' });
  await logAudit({ userId: req.user.id, action: paused ? 'Salary structure paused' : 'Salary structure resumed', entity: 'SalaryTemplate', entityId: t.id, toValue: t.name });
  return res.json(t);
}
router.post('/structures/:id/pause', configureStructures, (req, res) => pauseStructure(req, res, true));
router.post('/structures/:id/resume', configureStructures, (req, res) => pauseStructure(req, res, false));
router.delete('/structures/:id', configureStructures, async (req, res) => {
  const t = await ST.get(req.params.id);
  if (!t) return res.status(404).json({ error: 'That salary structure no longer exists.' });
  await ST.remove(req.params.id);
  await logAudit({ userId: req.user.id, action: 'Salary structure deleted', entity: 'SalaryTemplate', entityId: req.params.id, fromValue: t.name });
  return res.json({ ok: true });
});

// ---- CTC Split Settings (how CTC is broken into components) ----

router.put('/ctc-settings', requirePerm(null, 'hrms', 'Payroll & Compensation', 'configure'), async (req, res) => {
  const fields = ['basicPctOfCtc', 'hraPctOfBasic', 'bonusFixedMonthly', 'bonusPctOfBasic', 'employeePfPctOfBasic', 'employerPfPctOfBasic', 'employeePfMonthlyCap', 'employerPfMonthlyCap', 'gratuityPctOfBasic', 'professionalTaxFlat',
    // SPEC B statutory settings: ESI rates / ceiling, default TDS %.
    'esiEmployeePct', 'esiEmployerPct', 'esiGrossCeiling', 'tdsDefaultPctOfGross'];
  const config = await getPolicy();
  const data = {};
  fields.forEach((f) => { if (req.body[f] != null) data[f] = Number(req.body[f]); });
  if (typeof req.body.esiEnabled === 'boolean') data.esiEnabled = req.body.esiEnabled;
  if (Object.values(data).some((v) => typeof v === 'number' && (!Number.isFinite(v) || v < 0))) {
    return res.status(400).json({ error: 'Settings must be numbers of 0 or more' });
  }
  const updated = await prisma.hrConfig.update({ where: { id: config.id }, data });
  await logAudit({ userId: req.user.id, action: 'CTC split settings updated', entity: 'HrConfig', entityId: updated.id });
  res.json(updated);
});

// ---- Payroll policy (how attendance turns into pay) ----

router.get('/policy', async (req, res) => {
  // The PT slab rides along so the settings screen can show it; it is edited
  // in utils/salaryRules.js, its one home.
  const st = await PC.getSettings({ fresh: true });
  res.json({ ...(await getPolicy()), ptSlab: PT_SLAB, ptState: PT_STATE, payrollCycle: st.cycle, absentNoLeave: st.absent, payrollCycleSaved: st.saved });
});

router.put('/policy', requirePerm(null, 'hrms', 'Payroll & Compensation', 'configure'), async (req, res) => {
  const {
    unmarkedDaysUnpaid, weekendsPaid, paidLeaveDaysPerMonth,
    payByHours, halfDayBySession, sessionSplit, halfDayHours, fullDayHours,
  } = req.body;
  const config = await getPolicy();
  const updated = await prisma.hrConfig.update({
    where: { id: config.id },
    data: {
      unmarkedDaysUnpaid: typeof unmarkedDaysUnpaid === 'boolean' ? unmarkedDaysUnpaid : undefined,
      weekendsPaid: typeof weekendsPaid === 'boolean' ? weekendsPaid : undefined,
      paidLeaveDaysPerMonth: paidLeaveDaysPerMonth != null ? Number(paidLeaveDaysPerMonth) : undefined,
      // The rest of the prototype's "How attendance affects pay" switches. Its
      // "minimum hours for a full / half day" are the same halfDayHours /
      // fullDayHours the attendance policy edits.
      payByHours: typeof payByHours === 'boolean' ? payByHours : undefined,
      halfDayBySession: typeof halfDayBySession === 'boolean' ? halfDayBySession : undefined,
      sessionSplit: sessionSplit != null ? String(sessionSplit) : undefined,
      halfDayHours: halfDayHours != null ? Number(halfDayHours) : undefined,
      fullDayHours: fullDayHours != null ? Number(fullDayHours) : undefined,
    },
  });
  await logAudit({ userId: req.user.id, action: 'Payroll policy updated', entity: 'HrConfig', entityId: updated.id });
  res.json(updated);
});

// ---- Full & Final settlement requests ----

router.get('/fnf', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const requests = await prisma.fnfRequest.findMany({ include: { employee: true }, orderBy: { createdAt: 'desc' } });
  // Full & Final follows the payroll cycle: the payroll month the last working day falls in,
  // and how many of its days were worked (the rest are not paid).
  const st = await PC.getSettings();
  res.json(requests.map((r) => {
    const m = PC.monthOfDate(String(r.lastWorkingDate).slice(0, 10), st.cycle);
    if (!m) return r;
    const c = PC.cycleOf(m.month, st.cycle);
    const last = String(r.lastWorkingDate).slice(0, 10);
    return { ...r, payrollMonth: c.key, payrollHeading: c.heading, payrollFrom: c.from, payrollTo: c.to, daysWorkedInCycle: Math.max(0, PC.daysBetween(c.from, last > c.to ? c.to : last)), cycleDays: c.days };
  }));
});

router.patch('/fnf/:id/process', requirePerm(null, 'hrms', 'Payroll & Compensation', 'approve'), async (req, res) => {
  const { settlementAmount } = req.body;
  const fnf = await prisma.fnfRequest.update({
    where: { id: req.params.id },
    data: { status: 'Processed', settlementAmount: settlementAmount != null ? Number(settlementAmount) : null, processedAt: new Date() },
  });
  await logAudit({ userId: req.user.id, action: 'F&F settlement processed', entity: 'FnfRequest', entityId: fnf.id });
  res.json(fnf);
});

// ---- Payroll calculation -----------------------------------------------------
// The per-employee engine lives in utils/payrollEngine.js (SPEC B): the salary
// structure VERSION effective in the month, the month's attendance input (the
// attendance module's day statuses, or HR's override), and one record per
// employee per month with its own approval status.

// Preview a cycle without writing anything — the Calculate step on Process
// Payroll. Since SPEC B this is the per-employee engine (utils/payrollEngine.js)
// in dry-run mode: the versioned structure effective that month and the
// month's attendance input. The row shape keeps the old keys the screen reads.
router.get('/preview', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const month = req.query.month;
  if (!PE.isMonth(month)) return res.status(400).json({ error: 'month is required (YYYY-MM)' });
  const existing = await prisma.payrollRun.findUnique({ where: { month } });
  const r = await PE.calculateMonth({ month, department: req.query.department || null, employeeWhere: payrollEmployeeWhere(req), dryRun: true });
  const rows = r.rows.map((x) => ({
    ...x, gross: x.grossPay, deductions: x.pfEmployee + x.esiEmployee + x.professionalTax + x.tds + x.otherDeductions,
    lopDays: x.daysLop, lateDays: 0, lateCut: 0, attendance: undefined,
  }));
  const hasEntries = await prisma.employeePayrollRun.count({ where: { month } });
  res.json({
    ...r, rows, totals: { ...r.totals, lateCuts: 0 },
    // "Already processed" now means: a month run from before the per-employee
    // records (it cannot be recalculated). Drafts can always be recalculated.
    alreadyProcessed: !!existing && !hasEntries, hasEntries: hasEntries > 0, run: existing,
  });
});

// Calculates the month for every payable employee in scope as DRAFT records
// (utils/payrollEngine.js). Idempotent: a DRAFT is recalculated in place;
// a record beyond DRAFT is never touched (reported as locked). Payslips are
// generated when a record is APPROVED, not here.
router.post('/run', requirePerm(null, 'hrms', 'Payroll & Compensation', 'create'), async (req, res) => {
  const { month, department } = req.body;
  if (!PE.isMonth(month)) return res.status(400).json({ error: 'month is required (YYYY-MM)' });
  const legacy = await prisma.payrollRun.findUnique({ where: { month } });
  const hasEntries = await prisma.employeePayrollRun.count({ where: { month } });
  if (legacy && !hasEntries && legacy.status === 'Paid') {
    return res.status(409).json({ error: `Payroll for ${monthLabel(month)} was processed and paid before per-employee records existed; it cannot be recalculated.`, run: legacy });
  }
  try {
    const r = await PE.calculateMonth({
      month, department: department || null, employeeWhere: payrollEmployeeWhere(req), actor: { id: req.user.id, name: req.user.name || req.user.email },
    });
    if (!r.rows.length && !r.locked.length) {
      return res.status(409).json({ error: 'Nobody in this run has a salary structure effective this month — set a CTC on Salary Structure first.', skipped: r.skipped });
    }
    return res.status(201).json({
      month, period: r.period, cycle: r.cycle, count: r.rows.length, created: r.created, updated: r.updated,
      locked: r.locked, skipped: r.skipped, run: r.run, totals: r.totals,
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

// ---- Payroll runs ----

router.get('/runs', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const runs = await prisma.payrollRun.findMany({ orderBy: { month: 'desc' }, include: { _count: { select: { entries: true } } } });
  // perEmployee: the month is run through per-employee records (SPEC B) and
  // is paid per record through Accounts; otherwise it is an older month run.
  // S3: "Posted to Accounts" / "Not posted" per month (one journal per month).
  // eslint-disable-next-line global-require
  const P = require('../utils/payrollPosting');
  const out = [];
  for (const { _count, ...r } of runs) {
    const perEmployee = _count.entries > 0;
    // eslint-disable-next-line no-await-in-loop
    const st = perEmployee ? await P.monthState(r.month) : null;
    out.push({
      ...r, perEmployee, records: _count.entries,
      accountsPosted: st ? st.posted : null, accountsJournalId: st && st.journalEntry ? st.journalEntry.id : null,
    });
  }
  res.json(out);
});

// Marks an OLDER month run (one with no per-employee records, e.g. August
// 2026) paid. A month with per-employee records is paid record by record —
// Mark paid posts the bank payment journal through Accounts.
router.patch('/runs/:id/paid', requirePerm(null, 'hrms', 'Payroll & Compensation', 'approve'), async (req, res) => {
  const existing = await prisma.payrollRun.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: 'Payroll run not found' });
  if (await prisma.employeePayrollRun.count({ where: { payrollRunId: existing.id } })) {
    return res.status(409).json({ error: 'This month is paid per employee: sync the approved records to Accounts, then use Mark paid on them.' });
  }
  if (existing.status === 'Paid') return res.status(409).json({ error: 'This run is already marked paid.' });
  const run = await prisma.payrollRun.update({ where: { id: req.params.id }, data: { status: 'Paid', paidAt: new Date() } });
  await logAudit({ userId: req.user.id, action: 'Payroll paid', entity: 'PayrollRun', entityId: run.id, fromValue: 'Processing', toValue: 'Paid' });
  res.json(run);
});

// ---- Reports: month-over-month comparison, payout by period, payout by department ----

router.get('/reports', requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit'), async (req, res) => {
  const runs = await prisma.payrollRun.findMany({ orderBy: { month: 'desc' } });
  const cfg = await getPolicy();
  const employees = await prisma.employee.findMany({ where: withoutSystemAccounts({ employmentStatus: { not: 'Relieved' } }), include: { salaryStructure: true } });

  let comparison = null;
  if (runs.length >= 2) {
    const [a, b] = runs;
    const delta = a.totalNet - b.totalNet;
    const pct = b.totalNet > 0 ? Math.round((delta / b.totalNet) * 1000) / 10 : 0;
    comparison = {
      current: { month: a.month, period: a.period, net: a.totalNet, employees: a.employees },
      previous: { month: b.month, period: b.period, net: b.totalNet, employees: b.employees },
      delta, pct, headcountDelta: a.employees - b.employees,
    };
  }

  const rules = await cutsPolicy();
  const byDepartment = {};
  employees.forEach((e) => {
    const key = e.department || 'Unassigned';
    const ss = e.salaryStructure;
    const x = cutsFor(ss, breakupOf(ss, cfg), rules); // ESI and the other cuts taken off, as payroll takes them
    const net = ss?.payMode === 'Stipend' ? (x.stipendCuts ? x.stipendCuts.net : Number(ss.stipend || 0)) : (x.breakup?.net || 0);
    if (!byDepartment[key]) byDepartment[key] = { department: key, employees: 0, net: 0 };
    byDepartment[key].employees += 1;
    byDepartment[key].net += net;
  });

  res.json({
    comparison,
    byPeriod: runs.map((r) => ({
      id: r.id, month: r.month, period: r.period, status: r.status, employees: r.employees,
      gross: r.totalGross, deductions: r.totalDeductions, lateCuts: r.totalLateCuts, net: r.totalNet,
      processedAt: r.processedAt, paidAt: r.paidAt,
    })),
    byDepartment: Object.values(byDepartment).sort((a, b) => b.net - a.net),
  });
});

// ---- A single payslip, laid out as the user's sample payslip ----
//
// ONE payload feeds the on-screen payslip (frontend components/PayslipView.jsx)
// and the PDF (utils/payslipPdf.js). Missing values are null; both print "—".

function companyAddress(co) {
  if (!co) return null;
  let text = (co.address || '').trim();
  const lower = text.toLowerCase();
  [co.city, co.state].forEach((part) => {
    if (part && !lower.includes(String(part).toLowerCase())) text = text ? `${text}, ${part}` : String(part);
  });
  if (co.pin && !text.includes(String(co.pin))) text = text ? `${text} - ${co.pin}` : String(co.pin);
  return text || null;
}

function fmtDoj(d) {
  if (!d) return null;
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

async function payslipPayload(slip) {
  const company = await prisma.company.findFirst();
  // The pay period behind the month name (utils/payrollCycle.js): "Pay period 16 Aug 2026 - 15 Sep 2026".
  const cyc = await PC.cycleFor(slip.month);
  const snap = slip.payrollEntryId ? await PE.readSnapshot(slip.month) : null;
  const awl = snap && snap.people && snap.people[slip.employeeId] ? snap.people[slip.employeeId].awl : null;
  const e = slip.employee;
  const isStipend = slip.payMode === 'Stipend';
  const gross = Number(slip.gross) || (slip.basic + slip.hra + (slip.bonus || 0) + (slip.specialAllowance || 0));
  const pf = Number(slip.employeePf) || 0;
  const pt = Number(slip.professionalTax) || 0;
  const lateCut = Number(slip.lateCut) || 0;
  const lopDays = Number(slip.lopDays) || 0;
  // Stored by the run since 2026-09-25. An older payslip did not store it, so
  // it is read back from the run's own arithmetic: whatever of gross the net,
  // PF, PT and late cut do not account for is what loss of pay took.
  let lopDeduction = Number(slip.lopDeduction) || 0;
  if (!lopDeduction && lopDays > 0 && !slip.payrollEntryId) lopDeduction = Math.max(0, Math.round(gross - pf - pt - lateCut - (Number(slip.netPay) || 0)));
  const workingDays = Number(slip.workingDays) > 0 ? Number(slip.workingDays) : null;
  // Joined inside the pay period (founder 2026-11-27): "before joining" is its own line, LOP is only what was lost after joining.
  const join = workingDays ? await (await JD.splitter())(slip.month, { workingDays, daysLop: lopDays, employeeId: slip.employeeId }, e.dateOfJoining) : null;
  const joinAmounts = join ? JD.amountsOf(lopDeduction, join) : null;
  const dayWord = (n) => `${n} day${n === 1 ? '' : 's'}`;

  // Recruiter-joinings incentive (Super Admin's decision, utils/recruiterJoinings.js):
  // its own earning line, already inside the run's gross.
  const incentive = Math.max(0, Number(slip.incentive) || 0);
  // Payroll edit (2026-10-13): added earning / deduction rows keep their own names on the payslip.
  // (a provisional payslip carries its rows with it: nothing is stored for it)
  const editLines = slip._lines !== undefined ? slip._lines : (slip.payrollEntryId ? await PEdit.payslipLines(slip.id) : null);
  // Extra salary structure (utils/salaryTemplates.js): the parts print under the structure's own names while they still add up.
  const slipRun = slip.payrollEntryId && !isStipend ? await prisma.employeePayrollRun.findUnique({ where: { id: slip.payrollEntryId }, select: { salaryVersionId: true } }) : null;
  const note = slipRun ? await ST.linesOf(slipRun.salaryVersionId) : null;
  const earnings = [
    ...(isStipend
      ? [{ label: 'Stipend', amount: gross - incentive }]
      : ST.matches(note, slip) ? note.earnings.filter((x) => x.amount !== 0).map((x) => ({ label: x.name, amount: x.amount })) : [
        { label: 'Basic', amount: slip.basic || 0 },
        { label: 'HRA', amount: slip.hra || 0 },
        // Payroll import (2026-10-06): the registers' Conveyance line, only when paid.
        ...(Number(slip.conveyance) > 0 ? [{ label: 'Conveyance', amount: Number(slip.conveyance) }] : []),
        { label: 'Bonus', amount: slip.bonus || 0 },
        { label: 'Special Allowance', amount: slip.specialAllowance || 0 },
      ]),
    ...(editLines && editLines.earnings.reduce((n, x) => n + x.amount, 0) === Math.round(Number(slip.arrears) || 0)
      ? editLines.earnings
      : (Number(slip.arrears) > 0 ? [{ label: 'Arrears', amount: Number(slip.arrears) }] : [])),
    ...(incentive > 0 ? [{ label: 'Incentive', amount: incentive }] : []),
  ];
  // Absent without leave: plain lines + the rupee amount (it is inside the LOP figure below).
  const awlLop = awl ? Number(awl.lop) || 0 : 0;
  const awlAmount = awlLop > 0 && workingDays ? Math.round(((Number(gross) - incentive - (Number(slip.arrears) || 0)) * awlLop) / workingDays) : 0;
  const deductions = [
    ...(isStipend ? [] : [{ label: 'PF', amount: pf }, { label: 'PT', amount: pt }]),
    // SPEC B lines, printed only when the run deducted them.
    ...(Number(slip.esiEmployee) > 0 ? [{ label: 'ESI', amount: Number(slip.esiEmployee) }] : []),
    ...(Number(slip.tds) > 0 ? [{ label: 'TDS', amount: Number(slip.tds) }] : []),
    ...(editLines && editLines.deductions.reduce((n, x) => n + x.amount, 0) === Math.round(Number(slip.otherDeductions) || 0)
      ? editLines.deductions
      : (Number(slip.otherDeductions) > 0 ? [{ label: 'Other Deductions', amount: Number(slip.otherDeductions) }] : [])),
    ...(!join && lopDeduction > 0 ? [{ label: `Unpaid days (${lopDays})`, amount: lopDeduction }] : []),
    ...(join && joinAmounts.beforeJoining > 0 ? [{ label: `${join.leftOn ? (join.joinedBefore ? 'Not with the company' : 'After leaving') : `Before ${join.word}`} (${dayWord(join.beforeDays)})`, amount: joinAmounts.beforeJoining }] : []),
    ...(join && joinAmounts.lop > 0 ? [{ label: `Unpaid days (${join.lopDays})`, amount: joinAmounts.lop }] : []),
    ...(lateCut > 0 ? [{ label: `Late arrivals (${slip.lateDays || 0})`, amount: lateCut }] : []),
  ];
  // an extra structure's own deductions print under their names instead of inside "Other Deductions"
  const otherAt = note ? deductions.findIndex((d) => d.label === 'Other Deductions') : -1;
  const own = otherAt >= 0 ? ST.splitOther(note, deductions[otherAt].amount) : null;
  if (own) deductions.splice(otherAt, 1, ...own.lines, ...(own.rest > 0 ? [{ label: 'Other Deductions', amount: own.rest }] : []));
  const totalDeductions = deductions.reduce((s, d) => s + (Number(d.amount) || 0), 0);

  const payload = {
    id: slip.id,
    month: slip.month,
    period: monthLabel(slip.month),
    // Name + dates, so nobody is confused: "Sep 2026" is the 16 Aug - 15 Sep period.
    periodTitle: `Salary slip: ${cyc.label}`, periodLabel: cyc.label,
    periodFrom: cyc.from, periodTo: cyc.to, periodDays: cyc.days, periodRange: cyc.fullRangeText,
    periodLine: `Pay period ${cyc.fullRangeText}`,
    payMode: slip.payMode || 'Package',
    generatedAt: slip.generatedAt,
    // true while the month is calculated but not approved: the screen and the PDF say so, the figures can still change
    provisional: !!slip.provisional,
    company: {
      name: (company && (company.legalName || company.name)) || 'TeamLink Consultants',
      address: companyAddress(company),
      // the same letterhead and contact line the letters print (utils/companyContact.js)
      letterhead: require('../utils/companyContact').forLetter(company), // eslint-disable-line global-require
    },
    employee: {
      id: e.id,
      employeeCode: e.employeeCode || null,
      name: e.name || null,
      panNumber: e.panNumber || null,
      uanNumber: e.uanNumber || null,
      esiNumber: e.esiNumber || null,
      pfNumber: e.pfNumber || null,
      dateOfJoining: fmtDoj(e.dateOfJoining),
      dateOfJoiningIso: e.dateOfJoining && !Number.isNaN(new Date(e.dateOfJoining).getTime()) ? new Date(e.dateOfJoining).toISOString().slice(0, 10) : null, // NISH payslip prints 2025-03-26
      department: e.department || null,
      designation: e.designation || null,
      location: e.location || e.branch || null,
      bankAccountNumber: e.bankAccountNumber || null,
      bankName: e.bankName || null,
    },
    workingDays,
    lopDays: join ? join.lopDays : lopDays,
    daysWorked: workingDays != null ? Math.max(0, workingDays - lopDays) : null,
    join: join ? { ...join, joinedText: fmtDoj(join.joinedOn), leftText: join.leftOn ? fmtDoj(join.leftOn) : null, amount: joinAmounts.beforeJoining } : null,
    monthlyGross: gross,
    earnings,
    deductions,
    gross,
    totalDeductions,
    netPay: Number(slip.netPay) || 0,
    lopDeduction,
    lateCut,
    absentNoLeave: awlLop > 0 ? {
      days: awl.days, halfDays: awl.halfDays || 0, dates: awl.dates || [], halfDates: awl.halfDates || [], perDay: awl.perDay, perHalf: awl.perHalf,
      lopDays: awlLop, amount: awlAmount, text: ANL.lineText(awl).replace(/LOP days/g, 'unpaid days'), // the payslip never says LOP (founder 2026-12-16)
    } : null,
  };
  // The NISH copy of the app (COMPANY_KEY=nish) shows NISH Technologies' own payslip on screen too (View / Print), from the same rows as its PDF
  // (utils/payslipPdfNish.js). TeamLink's payload carries null here and its screen is unchanged.
  payload.nishView = styleFor() === 'nish' ? NISH_PAYSLIP.screenModel(payload) : null;
  return payload;
}

async function slipForReader(req, res) {
  let slip;
  if (PROV.isProvisionalId(req.params.id)) {
    // a calculated month ("draft-<record id>"); approved since the list was opened -> the issued payslip of that month
    const found = await PROV.byId(req.params.id);
    slip = found ? (found.slip || found.issued) : null;
  } else {
    slip = await prisma.payslip.findUnique({ where: { id: req.params.id }, include: { employee: true } });
  }
  if (!slip) { res.status(404).json({ error: 'Payslip not found' }); return null; }
  const reach = await payslipReach(req);
  if (!reachAllows(reach, slip.employee)) {
    res.status(403).json({ error: "This isn't included in your role's permissions" });
    return null;
  }
  return slip;
}

router.get('/payslips/:id', async (req, res) => {
  const slip = await slipForReader(req, res);
  if (!slip) return undefined;
  const payload = await payslipPayload(slip);
  // "Edited" badge + the superseded older payslips: for people who can edit payroll only, never the employee.
  if (await can(req.user, 'hrms', 'hrms', 'Payroll & Compensation', 'edit')) payload.editInfo = await PEdit.editInfoFor(slip);
  return res.json(payload);
});

// THE LOP DATES BEHIND A PAYSLIP (founder 2026-11-19): the same breakdown as the payroll run's LOP click, opened from the payslip. Whoever may
// read the payslip (slipForReader: their own, or inside the payroll desk's scope) may read this; the payroll desk sees who edited / why HR typed
// the days, the employee does not (as for editInfo above). No salary amounts in it.
router.get('/payslips/:id/lop-breakdown', async (req, res) => {
  const slip = await slipForReader(req, res);
  if (!slip) return undefined;
  const run = slip.payrollEntryId
    ? await prisma.employeePayrollRun.findUnique({ where: { id: slip.payrollEntryId }, include: { employee: true } })
    : await prisma.employeePayrollRun.findUnique({ where: { employeeId_month: { employeeId: slip.employeeId, month: slip.month } }, include: { employee: true } });
  // a payslip of an older month without a per-employee record: its own stored figures
  const entry = run || {
    id: null, employeeId: slip.employeeId, employee: slip.employee, month: slip.month, status: null, attendanceSource: null,
    daysLop: slip.lopDays, workingDays: slip.workingDays, daysPresent: null,
  };
  const desk = await can(req.user, 'hrms', 'hrms', 'Payroll & Compensation', 'edit');
  return res.json(await require('../utils/payrollLopBreakdown').forEntry(entry, { desk: !!desk }));
});

router.get('/payslips/:id/pdf', async (req, res) => {
  const slip = await slipForReader(req, res);
  if (!slip) return undefined;
  const payload = await payslipPayload(slip);
  const safe = (s) => String(s || '').replace(/[^A-Za-z0-9_-]+/g, '-');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Payslip-${safe(payload.employee.employeeCode || payload.employee.name)}-${payload.month}${payload.provisional ? '-provisional' : ''}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  await logAudit({ userId: req.user.id, action: 'Payslip downloaded', entity: 'Payslip', entityId: slip.id, toValue: payload.provisional ? `${payload.month} (provisional)` : payload.month });
  renderPayslip(payload, res);
  return undefined;
});

// SPEC B — per-employee payroll records, attendance input, approval, sync to
// Accounts, mark paid and the compliance report (routes/payrollRuns.js).
require('./payrollCycle')(router, { payrollEmployeeWhere });
require('./payrollRuns')(router, { payrollEmployeeWhere, payslipPayload }); // payslipPayload: the emailed payslip is the downloaded one

module.exports = router;
module.exports.payslipPayload = payslipPayload;
// The one payslip reach rule, reused by the dashboard charts and exports
// (routes/insights.js) so they can never see more than GET / does.
module.exports.payslipReach = payslipReach;
module.exports.reachWhere = reachWhere;
// The payroll register's employee scope, reused by the payroll import/export
// specs (src/io/payroll-*.js) so a spreadsheet reaches exactly who the
// Salary Structure / Attendance input screens reach.
module.exports.payrollEmployeeWhere = payrollEmployeeWhere;
