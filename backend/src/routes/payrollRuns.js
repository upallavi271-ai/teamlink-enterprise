// ---------------------------------------------------------------------------
// PAYROLL RUNS — per employee per month (SPEC B §3-§6), registered on the
// /api/payroll router (routes/payroll.js), which has already authenticated.
//
//   GET    /entries?month=                      the month's records + the caller's access
//   GET    /entries/:id                         one record, its audit trail, sync log, payload
//   POST   /calculate {month, department?, employeeIds?, dryRun?}   drafts (idempotent)
//   GET    /attendance-inputs?month=            default (attendance module) + overrides
//   PUT    /attendance-inputs/:employeeId       HR's override {month, daysPresent, daysLop, workingDays?, reason}
//   DELETE /attendance-inputs/:employeeId?month=  back to the attendance default
//   POST   /entries/submit   {ids | month}      DRAFT -> PENDING_APPROVAL           (HR / payroll desk)
//   POST   /entries/reject   {ids, reason}      PENDING_APPROVAL -> DRAFT           (approvers)
//   POST   /entries/approve  {ids | month, sync?} PENDING_APPROVAL -> APPROVED       (approvers)
//                                               + payslip + journal payload queued (+ synced now)
//   POST   /entries/sync     {ids | month}      APPROVED -> SYNCED_TO_ACCOUNTS      (Accounts, SA/Admin)
//   POST   /entries/mark-paid {ids | month, paidDate?, bankTransactionId?, reference?}
//                                               SYNCED_TO_ACCOUNTS -> PAID          (Accounts, SA/Admin)
//   S3 (2026-10-05) — ONE journal per month (utils/payrollPosting.js):
//     approve that finalizes the month posts it automatically;
//   GET    /runs/:month/accounts                Posted / Not posted, the JE, the reason
//   POST   /runs/:month/post                    "Post to Accounts" (finalized, unposted)
//   POST   /runs/:month/reopen {reason}         reversal JE + records back to Draft
//   POST   /runs/:month/mark-paid {bankAccountId?, paidDate?, bankTransactionId?, reference?}
//                                               Dr Salary Payable / Cr Bank
//   GET    /runs/:month/bank-matches?bankAccountId=  statement debits = the month's net
//   (/entries/sync and /entries/mark-paid now take {month} and act on the month)
//   GET    /sync-logs?month=&status=            the delivery log
//   POST   /sync-logs/:id/retry                 retry one row
//   POST   /sync-logs/sweep                     run the automatic retry sweep now
//   GET    /reports/compliance?month=|year=&format=csv|xlsx
//   Payroll edit and recalculate (2026-10-13):
//   GET    /entries/:id/edit                    the editor: components, rules, lock reason, edit state
//   PUT    /entries/:id/edit                    save {fields, earnings, deductions, manual, reason, totals}
//   POST   /entries/:id/edit/recalc {apply?, reason?}  compare (apply:false) / apply the engine's own numbers
//   GET    /entries/:id/history                 versions + audit rows + superseded payslips
//   GET    /runs/:month/changes                 "Changes in this run": every edited record with deltas
//   POST   /adjustments {employeeId, sourceMonth, kind, amount, label, reason}   arrears / recovery -> next open month
//   GET    /adjustments?month=&employeeId=&sourceMonth=
//   edit = Payroll & Compensation / edit (SA, Admin, Accountant, HR); only while the month is Draft / Pending;
//   the person who edited a record cannot approve it; reopen = Payroll / configure (Super Admin, Admin).
//
// ACCESS (resolved by the permission engine, never a role list here):
//   prepare  hrms / Payroll & Compensation / create     — HR, Accounts, SA/Admin
//   approve  hrms / Payroll & Compensation / approve    — SA/Admin, Accountant
//            or accounts / Journal & Ledger / approve   — an Accounts role with approve
//   post     accounts / Journal & Ledger / create       — Accounts roles, SA/Admin
//   view     any of the above, or Payroll & Compensation / export (Manager /
//            Assistant Manager: view only — approve is not a chain feature for them)
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { can, DENIED } = require('../utils/permissions');
const { matches, OUT_OF_SCOPE } = require('../utils/scope');
const { logAudit } = require('../utils/audit');
const { monthLabel } = require('../utils/attendanceMath');
const { NOT_SYSTEM_EMPLOYEE } = require('../utils/systemAccounts');
const E = require('../utils/payrollEngine');
const PSM = require('../utils/payslipMail');
const PC = require('../utils/payrollCycle');
const S = require('../utils/payrollSync');
// S3 (2026-10-05): ONE journal per payroll month (utils/payrollPosting.js).
const P = require('../utils/payrollPosting');
const { compliance } = require('../utils/payrollReports');
const { toCsv, toXlsx } = require('../utils/tabularExport');
const REG = require('../utils/payrollRegister'); // pay-register columns of the export (2026-10-28)
const { rulesFrom } = require('../utils/salaryRules'); // the PF % and monthly limit, for the Details wording
const JD = require('../utils/payrollJoinDays'); // joined inside the pay period: days before joining apart from LOP
const SL = require('../utils/payrollSalaryLines'); // the Details window's salary breakup (founder 2026-11-27)
const CTC = require('../utils/payrollCtc'); // the Monthly CTC column (founder 2026-11-27)
const SD = require('../utils/payrollSalaryDate'); // salary credit date by the leaves (founder 2026-11-28, window 2026-12-12)
const BANK = require('../utils/payrollBankFile'); // bank details and the "Bank file" sheet of the Excel (founder 2026-12-10)
const { notifyDataIo } = require('../utils/dataIoNotify');
// Payroll edit and recalculate (user spec 2026-10-13, item 5): utils/payrollEdit.js
const PEdit = require('../utils/payrollEdit');
// Everybody on the list (founder 2026-11-24): the people with no record for the month, and why (utils/payrollMissing.js).
const { missingFor } = require('../utils/payrollMissing');
const { ipOf } = require('../utils/clientIp');

function sendTable(res, format, filename, headers, rows, sheet) {
  if (format === 'xlsx') {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}.xlsx"`);
    return res.send(toXlsx(headers, rows, sheet));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}.csv"`);
  return res.send(toCsv(headers, rows));
}

module.exports = function registerPayrollRuns(router, { payrollEmployeeWhere, payslipPayload }) {
  async function accessOf(req) {
    if (req.payrollAccess) return req.payrollAccess;
    const u = req.user;
    const [prepare, approveH, approveA, post, exportH, ledger, editH, reopenH] = await Promise.all([
      can(u, 'hrms', 'hrms', 'Payroll & Compensation', 'create'),
      can(u, 'hrms', 'hrms', 'Payroll & Compensation', 'approve'),
      can(u, 'accounts', 'accounts', 'Journal & Ledger', 'approve'),
      can(u, 'accounts', 'accounts', 'Journal & Ledger', 'create'),
      can(u, 'hrms', 'hrms', 'Payroll & Compensation', 'export'),
      can(u, 'accounts', 'accounts', 'Journal & Ledger', 'view'),
      can(u, 'hrms', 'hrms', 'Payroll & Compensation', 'edit'),
      can(u, 'hrms', 'hrms', 'Payroll & Compensation', 'configure'),
    ]);
    const approve = approveH || approveA;
    req.payrollAccess = { prepare, approve, post, ledger, edit: !!editH, reopen: !!reopenH, export: !!exportH, view: prepare || approve || post || exportH || ledger || !!editH };
    return req.payrollAccess;
  }
  const need = (flag) => async (req, res, next) => {
    try {
      const a = await accessOf(req);
      return a[flag] ? next() : res.status(403).json(DENIED);
    } catch (err) { return next(err); }
  };
  const actor = (req) => ({ id: req.user.id, name: req.user.name || req.user.email });
  const fail = (res, err) => {
    if (err && err.status) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
    throw err;
  };

  // The records a bulk action applies to: explicit ids, or every record of the
  // month in the `from` status — always cut to the caller's scope.
  async function targetEntries(req, fromStatus) {
    const where = { employee: payrollEmployeeWhere(req) };
    const ids = Array.isArray(req.body.ids) ? req.body.ids.filter(Boolean).map(String) : null;
    if (ids && ids.length) where.id = { in: ids };
    else if (E.isMonth(req.body.month)) { where.month = req.body.month; where.status = fromStatus; } else return null;
    const list = await prisma.employeePayrollRun.findMany({ where, include: { employee: true }, orderBy: { employee: { name: 'asc' } } });
    if (ids && ids.length && list.length !== ids.length) {
      const found = new Set(list.map((e) => e.id));
      return { list, missing: ids.filter((id) => !found.has(id)) };
    }
    return { list, missing: [] };
  }

  // Runs fn over the targets. Resolves { status, body }:
  //   200 everything moved (or nothing to do) · 207 a mix ·
  //   409 nothing moved because of the state machine · 502 Accounts refused /
  //   was unreachable (the sync log has the error) · 404 ids not found.
  async function runBulk(req, fromStatus, fn) {
    const t = await targetEntries(req, fromStatus);
    if (!t) return { status: 400, body: { error: 'Pass ids, or a month (YYYY-MM)' } };
    const results = t.missing.map((id) => ({ id, ok: false, code: 404, error: 'Not found or outside your scope' }));
    for (const e of t.list) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const r = await fn(e);
        const failed = r.ok === false;
        results.push({
          id: e.id, name: e.employee.name, ok: !failed, code: failed ? 502 : 200, status: (r.entry || r).status,
          error: failed ? (r.log && r.log.lastError) || r.error : undefined, syncError: r.syncError || undefined,
        });
      } catch (err) {
        if (!err.status) throw err;
        results.push({ id: e.id, name: e.employee.name, ok: false, code: err.status, status: err.extra && err.extra.status, error: err.message });
      }
    }
    const ok = results.filter((r) => r.ok).length;
    const codes = [...new Set(results.filter((r) => !r.ok).map((r) => r.code))];
    let status = 200;
    if (ok === 0 && codes.length) status = codes.length === 1 ? codes[0] : (codes.includes(502) ? 502 : 409);
    else if (ok < results.length) status = 207;
    return { status, body: { ok, failed: results.length - ok, results } };
  }
  async function bulk(req, res, fromStatus, fn) {
    const r = await runBulk(req, fromStatus, fn);
    return res.status(r.status).json(r.body);
  }

  // ---- Reads -------------------------------------------------------------------
  router.get('/entries', need('view'), async (req, res) => {
    const month = req.query.month;
    if (!E.isMonth(month)) return res.status(400).json({ error: 'month is required (YYYY-MM)' });
    const where = { month, employee: payrollEmployeeWhere(req) };
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.department) where.employee = { AND: [payrollEmployeeWhere(req), { department: String(req.query.department) }] };
    const [entries, run, logs] = await Promise.all([
      prisma.employeePayrollRun.findMany({
        where,
        include: { employee: { select: { id: true, name: true, employeeCode: true, dateOfJoining: true, department: true, designation: true, bankAccountNumber: true, bankName: true, ifscCode: true, panNumber: true, uanNumber: true } } },
        orderBy: { employee: { name: 'asc' } },
      }),
      prisma.payrollRun.findUnique({ where: { month } }),
      prisma.payrollSyncLog.findMany({ where: { month } }),
    ]);
    const editStates = await PEdit.readStates(entries.map((e) => e.id));
    const accessNow = await accessOf(req);
    const ctcOf = await CTC.monthlyCtcFor(entries); // register figure, else the salary structure
    // Everybody on the list: payable employees with NO record this month (no salary structure yet, a structure added since the last
    // Calculate, joins later ...) - shown under the table with the reason. Not asked for while a status filter is on.
    const missing = req.query.status ? [] : await missingFor({
      month, employeeWhere: payrollEmployeeWhere(req), department: req.query.department ? String(req.query.department) : null, haveIds: entries.map((e) => e.employeeId),
    });
    // joined inside the pay period: the days before joining are shown apart from LOP (utils/payrollJoinDays.js)
    const split = await JD.splitter();
    const joinOf = new Map();
    for (const e of entries) {
      // eslint-disable-next-line no-await-in-loop
      const j = await split(month, e, e.employee.dateOfJoining);
      if (j) joinOf.set(e.id, { ...j, amounts: JD.amountsOf(e.lopDeduction, j) });
    }
    const salary = await SD.forMonth(month, entries.map((e) => e.employeeId)); // null = the rule is off
    const logOf = new Map();
    logs.forEach((l) => { logOf.set(`${l.kind}|${l.employeePayrollRunId}`, l); });
    const sum = (k) => entries.reduce((n, e) => n + (Number(e[k]) || 0), 0);
    const byStatus = {};
    entries.forEach((e) => { byStatus[e.status] = (byStatus[e.status] || 0) + 1; });
    res.json({
      month, period: monthLabel(month), cycle: await PC.cycleFor(month), run, access: await accessOf(req), byStatus, missing,
      salaryDates: SD.summaryOf(salary),
      totals: {
        employees: entries.length, grossPay: sum('grossPay'), lopDeduction: sum('lopDeduction'), earnedGross: sum('earnedGross'),
        totalDeductions: sum('totalDeductions'), netPay: sum('netPay'), pfEmployer: sum('pfEmployer'), esiEmployer: sum('esiEmployer'),
      },
      entries: entries.map((e) => ({
        ...e,
        join: joinOf.get(e.id) || null,
        salaryDate: salary ? salary.of.get(e.employeeId) : null,
        statusLabel: E.STATUS_LABEL[e.status],
        monthlyCtc: ctcOf.has(e.id) ? ctcOf.get(e.id).value : null,
        monthlyCtcFrom: ctcOf.get(e.id) || null,
        lock: PEdit.lockOf(e, accessNow),
        edit: (() => {
          const st = editStates.get(e.id);
          const last = st && st.versions && st.versions.length > 1 ? st.versions[st.versions.length - 1] : null;
          return { edited: !!(st && st.edited), versions: st && st.versions ? Math.max(0, st.versions.length - 1) : 0, lastBy: last ? last.byName : null, lastAt: last ? last.at : null };
        })(),
        accrualSync: logOf.get(`ACCRUAL|${e.id}`) ? (({ payload, ...rest }) => rest)(logOf.get(`ACCRUAL|${e.id}`)) : null,
        paymentSync: logOf.get(`PAYMENT|${e.id}`) ? (({ payload, ...rest }) => rest)(logOf.get(`PAYMENT|${e.id}`)) : null,
      })),
    });
  });

  async function scopedEntry(req, res) {
    const e = await prisma.employeePayrollRun.findUnique({ where: { id: req.params.id }, include: { employee: true } });
    if (!e) { res.status(404).json({ error: 'Payroll record not found' }); return null; }
    if (!matches(e.employee, payrollEmployeeWhere(req))) { res.status(403).json(OUT_OF_SCOPE); return null; }
    return e;
  }

  // EXPORT THE MONTH'S CALCULATED PAYROLL (founder 2026-10-27: "process payroll lo export option pettu"): every record the
  // Payroll records table shows (the same scope, optional department), one row per employee, as Excel or CSV. PAN and UAN
  // numbers are left out of the file. Needs the Payroll export right. Bank details (founder 2026-12-10) are in the Excel only,
  // and only for people who may post payroll to Accounts (utils/payrollBankFile.js).
  router.get('/runs/:month/bank-file', need('export'), async (req, res) => {
    // THE BANK UPLOAD SHEET AS ITS OWN .xls (founder 2026-12-11). ?date=YYYY-MM-DD keeps one salary date. It is all bank details, so
    // only for people who may post payroll to Accounts.
    const month = req.params.month;
    if (!E.isMonth(month)) return res.status(400).json({ error: 'month is required (YYYY-MM)' });
    if (!req.payrollAccess.post) return res.status(403).json({ error: 'The bank file is for Super Admin, Admin and Accounts only.' });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : '';
    const entries = await prisma.employeePayrollRun.findMany({
      where: { month, employee: payrollEmployeeWhere(req) },
      include: { employee: { select: { name: true, bankAccountNumber: true, ifscCode: true } } },
    });
    const salary = await SD.forMonth(month, entries.map((e) => e.employeeId));
    const records = entries
      .map((e) => ({ employee: e.employee, net: REG.r2(e.netPay), date: salary && salary.of.get(e.employeeId) ? salary.of.get(e.employeeId).date : '', status: e.status }))
      .filter((r) => !date || r.date === date);
    const rows = BANK.sheetRows(await BANK.debitAccount(), records);
    if (!rows.length) return res.status(404).json({ error: 'Nobody is waiting to be paid in this list.' });
    await logAudit({ userId: req.user.id, action: 'Payroll bank file downloaded', entity: 'EmployeePayrollRun', toValue: `${month}${date ? ` (${date})` : ''} - ${rows.length} record(s)` });
    res.setHeader('Content-Type', 'application/vnd.ms-excel');
    res.setHeader('Content-Disposition', `attachment; filename="${BANK.uploadName(month, date, rows.length)}"`);
    res.setHeader('X-Bank-People', String(rows.length));
    res.setHeader('X-Bank-Missing', String(rows.filter((r) => !r[1] || !r[6]).length));
    return res.send(BANK.uploadXls(rows));
  });

  // PAYSLIPS BY EMAIL (utils/payslipMail.js). The Payroll edit right: the people who can already open every payslip in their scope.
  router.get('/runs/:month/payslip-mail', need('edit'), async (req, res) => {
    const month = req.params.month;
    if (!E.isMonth(month)) return res.status(400).json({ error: 'month is required (YYYY-MM)' });
    const cfg = await require('../utils/mailer').emailConfig();
    return res.json({ ...(await PSM.list(month, payrollEmployeeWhere(req))), mail: { ready: cfg.configured, reason: cfg.configured ? null : cfg.reason } });
  });

  router.post('/runs/:month/payslip-mail', need('edit'), async (req, res) => {
    const month = req.params.month;
    if (!E.isMonth(month)) return res.status(400).json({ error: 'month is required (YYYY-MM)' });
    const cfg = await require('../utils/mailer').emailConfig();
    if (!cfg.configured) return res.status(400).json({ error: `Email is not set up: ${cfg.reason}` });
    const asked = new Set(Array.isArray(req.body && req.body.employeeIds) ? req.body.employeeIds.map(String) : []);
    const ids = (await PSM.list(month, payrollEmployeeWhere(req))).people.filter((p) => asked.has(p.employeeId) && p.email).map((p) => p.employeeId);
    if (!ids.length) return res.status(400).json({ error: 'Tick at least one person who has an approved payslip and an email address.' });
    const job = PSM.start(month, ids, actor(req), payslipPayload);
    if (!job) return res.status(409).json({ error: 'Payslips of this month are being sent right now. Wait until that finishes.' });
    await logAudit({ userId: req.user.id, action: 'Payslip emails started', entity: 'EmployeePayrollRun', toValue: `${month} - ${ids.length} person(s)` });
    return res.status(202).json({ job });
  });

  router.get('/runs/:month/export', need('export'), async (req, res) => {
    const month = req.params.month;
    if (!E.isMonth(month)) return res.status(400).json({ error: 'month is required (YYYY-MM)' });
    const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
    const withBank = format === 'xlsx' && !!req.payrollAccess.post;
    const where = { month, employee: payrollEmployeeWhere(req) };
    if (req.query.department) where.employee = { AND: [payrollEmployeeWhere(req), { department: String(req.query.department) }] };
    const entries = await prisma.employeePayrollRun.findMany({
      where,
      include: { employee: { select: { name: true, employeeCode: true, dateOfJoining: true, department: true, designation: true, ...(withBank ? { bankAccountNumber: true, ifscCode: true } : {}) } } },
      orderBy: { employee: { name: 'asc' } },
    });
    const split = await JD.splitter();
    const joinOf = new Map();
    // eslint-disable-next-line no-await-in-loop
    for (const e of entries) joinOf.set(e.id, await split(month, e, e.employee.dateOfJoining));
    const edited = await PEdit.readStates(entries.map((e) => e.id));
    // Pay register layout (founder 2026-10-28): payable / non-payable days, the EARNED parts, the PF rule, amounts to the paisa.
    const pfRules = await REG.pfRulesFor(entries.map((e) => e.salaryVersionId));
    const ctcOf = await CTC.monthlyCtcFor(entries);
    const salary = await SD.forMonth(month, entries.map((e) => e.employeeId));
    const n = (v) => REG.r2(v);
    const headers = ['Employee ID', 'Name', 'Department', 'Designation', 'Pay type', 'Monthly CTC', 'Working days', 'Days present', 'Days before joining', 'Days after leaving', 'LOP days', 'Payable days', 'Non-payable days',
      'Basic', 'HRA', 'Special allowance', 'Conveyance', 'Bonus', 'Incentive', 'Other earnings', 'Gross', 'LOP amount', 'Earned gross',
      'Earned basic', 'Earned HRA', 'Earned conveyance', 'Earned special allowance', 'Earned bonus', 'Earned stipend', 'PF rule',
      'PF (employee)', 'ESI (employee)', 'Professional tax', 'TDS', 'Other deductions', 'Total deductions', 'Net pay',
      'PF (employer)', 'ESI (employer)', 'Gratuity', 'Status', 'Edited by hand', ...(salary ? ['Salary date', 'Leave days counted', 'Leave dates'] : []),
      ...(withBank ? BANK.EXTRA_HEADERS : [])];
    const debit = withBank ? await BANK.debitAccount() : null; // { accNo, ifsc }
    const payDate = (e) => (salary && salary.of.get(e.employeeId) ? salary.of.get(e.employeeId).date : '');
    const MONEY = ['monthlyCtc', 'basic', 'hra', 'specialAllowance', 'conveyance', 'bonus', 'incentive', 'arrears', 'grossPay', 'lopDeduction', 'earnedGross',
      'eBasic', 'eHra', 'eConveyance', 'eSpecial', 'eBonus', 'eStipend',
      'pfEmployee', 'esiEmployee', 'professionalTax', 'tds', 'otherDeductions', 'totalDeductions', 'netPay', 'pfEmployer', 'esiEmployer', 'gratuity'];
    const balance = E.forMonth(await E.getPolicy(), month).pfOnEarnedBasic;
    const view = entries.map((e) => {
      const ep = REG.earnedParts(e, { balance });
      const rule = pfRules.get(e.salaryVersionId);
      return {
        e, ep, join: joinOf.get(e.id) || null, monthlyCtc: ctcOf.has(e.id) ? ctcOf.get(e.id).value : 0, eBasic: ep.basic, eHra: ep.hra, eConveyance: ep.conveyance, eSpecial: ep.specialAllowance, eBonus: ep.bonus, eStipend: ep.stipend,
        pfRule: e.payMode === 'Stipend' ? '' : (rule ? (rule.mode === 'FIXED' ? `Fixed ${n(rule.amount).toFixed(2)}` : REG.pfRuleText(rule)) : 'Standard'),
      };
    });
    const val = (v, k) => (Object.prototype.hasOwnProperty.call(v, k) ? v[k] : v.e[k]);
    const rowOf = (v) => {
      const { e } = v;
      return [e.employee.employeeCode || '', e.employee.name, e.employee.department || '', e.employee.designation || '', e.payMode || '',
        v.monthlyCtc ? n(v.monthlyCtc) : '', e.workingDays ?? '', e.daysPresent ?? '', v.join ? (v.join.leftOn ? v.join.joinedBefore || '' : v.join.beforeDays) : '', v.join && v.join.leftOn ? v.join.afterDays : '', v.join ? v.join.lopDays : (e.daysLop ?? ''), v.ep.payable, v.ep.nonPayable,
        n(e.basic), n(e.hra), n(e.specialAllowance), n(e.conveyance), n(e.bonus), n(e.incentive), n(e.arrears), n(e.grossPay), n(e.lopDeduction), n(e.earnedGross),
        n(v.eBasic), n(v.eHra), n(v.eConveyance), n(v.eSpecial), n(v.eBonus), n(v.eStipend), v.pfRule,
        n(e.pfEmployee), n(e.esiEmployee), n(e.professionalTax), n(e.tds), n(e.otherDeductions), n(e.totalDeductions), n(e.netPay),
        n(e.pfEmployer), n(e.esiEmployer), n(e.gratuity), E.STATUS_LABEL[e.status] || e.status, (edited.get(e.id) || {}).edited ? 'Yes' : 'No',
        ...(salary ? salaryCells(salary.of.get(e.employeeId)) : []),
        ...(withBank ? BANK.extraCells(debit, e.employee, n(e.netPay), payDate(e)) : [])];
    };
    const salaryCells = (s) => (s ? [s.date, s.leaveDays, s.dates.map((x) => `${x.date}${x.value === 0.5 ? ' (half)' : ''}${x.waiting ? ' (waiting)' : ''}`).join(', ')] : ['', '', '']);
    const totalOf = (list, label) => {
      const t = (k) => n(list.reduce((sum, v) => sum + n(val(v, k)), 0));
      const days = (k) => list.reduce((sum, v) => sum + (Number(v.ep[k]) || 0), 0);
      const T = Object.fromEntries(MONEY.map((k) => [k, t(k)]));
      return ['', label, '', '', '', T.monthlyCtc, '', '', '', '', '', days('payable'), days('nonPayable'), T.basic, T.hra, T.specialAllowance, T.conveyance, T.bonus, T.incentive, T.arrears, T.grossPay,
        T.lopDeduction, T.earnedGross, T.eBasic, T.eHra, T.eConveyance, T.eSpecial, T.eBonus, T.eStipend, '',
        T.pfEmployee, T.esiEmployee, T.professionalTax, T.tds, T.otherDeductions, T.totalDeductions, T.netPay,
        T.pfEmployer, T.esiEmployer, T.gratuity, '', '', ...(salary ? ['', '', ''] : []), ...(withBank ? BANK.EXTRA_HEADERS.map(() => '') : [])];
    };
    const table = (list, label) => (list.length ? [...list.map(rowOf), totalOf(list, label)] : []);
    const rows = table(view, 'TOTAL');
    await logAudit({ userId: req.user.id, action: `Payroll exported (${format.toUpperCase()})`, entity: 'EmployeePayrollRun', toValue: `${month} - ${entries.length} record(s)${withBank ? ', with bank details' : ''}` });
    const fileName = `payroll-${month}${req.query.department ? `-${String(req.query.department).replace(/[^A-Za-z0-9]+/g, '-')}` : ''}`;
    // Excel: the pay register's two groups get their own sheets too (Group A = the packages, Stipend).
    const pkg = view.filter((v) => v.e.payMode !== 'Stipend');
    const stp = view.filter((v) => v.e.payMode === 'Stipend');
    if (format === 'xlsx') {
      // founder 2026-12-31: the download opens on the month's salary sheet with formulas (utils/payrollSheet.js); the register,
      // the two groups and the bank file stay as the sheets after it
      const sheets = [{ name: 'Payroll', headers, rows }];
      if (pkg.length && stp.length) sheets.push({ name: 'Group A', headers, rows: table(pkg, 'TOTAL Group A') }, { name: 'Stipend', headers, rows: table(stp, 'TOTAL Stipend') });
      if (withBank) {
        const records = view.map(({ e }) => ({ employee: e.employee, net: n(e.netPay), date: payDate(e), status: e.status }));
        sheets.push({ name: 'Bank file', headers: BANK.SHEET_HEADERS, rows: BANK.sheetRows(debit, records) });
      }
      const esiOf = new Map((await prisma.salaryStructureVersion.findMany({
        where: { id: { in: entries.map((e) => e.salaryVersionId).filter(Boolean) } }, select: { id: true, esiApplicable: true },
      })).map((v) => [v.id, v.esiApplicable]));
      const P27 = require('../utils/policy2027'); // eslint-disable-line global-require
      const monthRules = E.forMonth(await E.getPolicy(), month);
      const book = await require('../utils/payrollSheet').build({ // eslint-disable-line global-require
        month,
        items: view.map((v) => ({ e: v.e, monthlyCtc: v.monthlyCtc, esiApplicable: esiOf.get(v.e.salaryVersionId), edited: !!(edited.get(v.e.id) || {}).edited })),
        policy: monthRules,
        cycle: await require('../utils/payrollCycle').cycleFor(month), // eslint-disable-line global-require
        dayBasis: (await P27.appliesMonth(month)) ? P27.DAY_BASIS : (monthRules.salaryDayBasis || null),
        extraSheets: sheets,
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}.xlsx"`);
      return res.send(book);
    }
    return sendTable(res, format, fileName, headers, rows, 'Payroll');
  });

  router.get('/entries/:id', need('view'), async (req, res) => {
    const e = await scopedEntry(req, res);
    if (!e) return undefined;
    const [history, logs, version] = await Promise.all([
      E.historyOf(e.id),
      prisma.payrollSyncLog.findMany({ where: { employeePayrollRunId: e.id }, orderBy: { createdAt: 'asc' } }),
      e.salaryVersionId ? prisma.salaryStructureVersion.findUnique({ where: { id: e.salaryVersionId } }) : null,
    ]);
    // Details (founder 2026-10-28): the month's breakup in plain words - payable days, earned parts, the rules used.
    const regOn = await REG.isRegisterMonth(e.month);
    const pfRule = await REG.pfRuleOf(e.salaryVersionId);
    const monthPolicy = E.forMonth(await E.getPolicy(), e.month);
    const rr = rulesFrom(monthPolicy);
    const earnedPf = monthPolicy.pfOnEarnedBasic ? `${rr.employeePfPctOfBasic}% of the earned Basic, at most ₹${Number(rr.employeePfMonthlyCap).toLocaleString('en-IN')}` : null;
    const ep = REG.earnedParts(e, { balance: !!earnedPf });
    const breakup = {
      payableDays: ep.payable, nonPayableDays: ep.nonPayable, workingDays: e.workingDays,
      earned: { basic: ep.basic, hra: ep.hra, conveyance: ep.conveyance, specialAllowance: ep.specialAllowance, bonus: ep.bonus, stipend: ep.stipend },
      rules: regOn ? {
        mode: 'Pay register rules (to the paisa)',
        earned: 'Each part = full-month amount x payable days / days in the pay period, rounded to the paisa.',
        pf: e.payMode === 'Stipend' ? 'No PF on a stipend.' : pfRule ? (pfRule.mode === 'FIXED' ? `Fixed PF of ${REG.r2(pfRule.amount)} every month (not cut for LOP).` : `PF = ${pfRule.pct}% of the earned Basic.`) : "PF = the structure's PF x paid days / days in the pay period.",
        esi: e.payMode === 'Stipend' ? 'No ESI on a stipend.' : '0.75% of the earned pay, rounded up, only when the full-month gross is Rs 21,000 or less.',
        pt: e.payMode === 'Stipend' ? 'No PT on a stipend.' : 'Telangana PT on the earned pay: above Rs 20,000 = 200, above Rs 15,000 = 150, else 0.',
        tds: 'TDS = the monthly figure in the salary structure.',
      } : {
        mode: 'Standard rules (whole rupees)',
        earned: earnedPf
          ? 'Earned pay = (full gross + company PF) x paid days / payroll days, less the company PF. Special allowance is what is left after Basic and HRA.'
          : 'LOP amount = full gross x LOP days / payroll days, rounded to the rupee.',
        pf: earnedPf ? `PF = ${earnedPf}.` : E.forMonth(await E.getPolicy(), e.month).pfFixedAtLimit
          ? "PF = the structure's PF x paid days / payroll days; a PF at the monthly limit is taken in full."
          : "PF = the structure's PF x paid days / payroll days.",
        esi: e.payMode === 'Stipend' && E.forMonth(await E.getPolicy(), e.month).noStipendEsi
          ? 'No ESI on a stipend.'
          : '0.75% of the earned pay, rounded up, when the full-month gross is up to the ESI limit.',
        pt: "Telangana PT on the earned pay (never above the structure's PT).",
        tds: "TDS = the structure's monthly figure, else the policy %.",
      },
      attendance: { source: e.attendanceSource === 'OVERRIDE' ? 'Days typed / imported by HR' : 'From the attendance module', daysPresent: e.daysPresent },
      calculatedAt: e.calculatedAt, calculatedBy: e.calculatedBy,
    };
    const ctc = (await CTC.monthlyCtcFor([e])).get(e.id) || null;
    const join = await (await JD.splitter())(e.month, e, e.employee.dateOfJoining);
    // the salary breakup line by line, from the stored record (utils/payrollSalaryLines.js)
    const note = await require('../utils/salaryTemplates').linesOf(e.salaryVersionId); // component names of an extra structure
    const lines = SL.salaryLines(e, { state: await PEdit.readState(e.id), version, register: regOn, note, earnedPf });
    const salary = await SD.forMonth(e.month, [e.employeeId]);
    return res.json({
      lines, period: await PC.cycleFor(e.month),
      salaryDate: salary ? { ...salary.of.get(e.employeeId), ...SD.summaryOf(salary) } : null,
      entry: { ...e, join: join ? { ...join, amounts: JD.amountsOf(e.lopDeduction, join) } : null, statusLabel: E.STATUS_LABEL[e.status], monthlyCtc: ctc ? ctc.value : null, monthlyCtcFrom: ctc },
      version, history, syncLogs: logs, breakup,
      // This employee's share of the month's one journal entry.
      journalPayload: await P.employeeShare(e),
    });
  });

  // WHICH DATES ARE THE LOP DAYS (founder 2026-11-19): the dates behind a record's LOP number, each with its reason, attendance,
  // and the leave / correction / late request with its approval. Read-only; the same guards as the Details drawer above
  // (Payroll view right + the caller's payroll scope). utils/payrollLopBreakdown.js rebuilds it from the payroll's own rules.
  router.get('/entries/:id/lop-breakdown', need('view'), async (req, res) => {
    const e = await scopedEntry(req, res);
    if (!e) return undefined;
    return res.json(await require('../utils/payrollLopBreakdown').forEntry(e, { desk: true }));
  });

  // ---- Payroll edit and recalculate (utils/payrollEdit.js) ---------------------------------------
  const editFail = (res, err) => {
    if (err && err.status) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
    throw err;
  };
  router.get('/entries/:id/edit', need('view'), async (req, res) => {
    const e = await scopedEntry(req, res);
    if (!e) return undefined;
    return res.json(await PEdit.editorPayload(e, await accessOf(req)));
  });
  router.put('/entries/:id/edit', need('edit'), async (req, res) => {
    const e = await scopedEntry(req, res);
    if (!e) return undefined;
    try {
      const r = await PEdit.saveEdit({ entry: e, body: req.body || {}, actor: actor(req), ip: ipOf(req), access: await accessOf(req) });
      return res.json({ ok: true, version: r.version, before: r.before, after: r.after, changes: r.changes, status: r.entry.status, payload: await PEdit.editorPayload(r.entry, await accessOf(req)) });
    } catch (err) { return editFail(res, err); }
  });
  router.post('/entries/:id/edit/recalc', need('edit'), async (req, res) => {
    const e = await scopedEntry(req, res);
    if (!e) return undefined;
    try {
      if (!(req.body && req.body.apply)) {
        const c = await PEdit.engineCompare(e, await accessOf(req));
        return res.json({ same: c.same, changes: c.changes, before: c.before, after: c.after });
      }
      const r = await PEdit.applyEngine({ entry: e, actor: actor(req), ip: ipOf(req), reason: req.body.reason, access: await accessOf(req) });
      return res.json({ ok: true, version: r.version, before: r.before, after: r.after, changes: r.changes, payload: await PEdit.editorPayload(r.entry, await accessOf(req)) });
    } catch (err) { return editFail(res, err); }
  });
  router.get('/entries/:id/history', need('view'), async (req, res) => {
    const e = await scopedEntry(req, res);
    if (!e) return undefined;
    return res.json({
      ...(await PEdit.historyOf(e)), lock: PEdit.lockOf(e, await accessOf(req)), status: e.status, statusLabel: E.STATUS_LABEL[e.status],
      calculatedAt: e.calculatedAt, calculatedBy: e.calculatedBy, transitions: await E.historyOf(e.id),
    });
  });
  router.get('/runs/:month/changes', need('view'), async (req, res) => {
    if (!E.isMonth(req.params.month)) return res.status(400).json({ error: 'month must be YYYY-MM' });
    return res.json(await PEdit.changesInRun(req.params.month, payrollEmployeeWhere(req)));
  });
  router.post('/adjustments', need('edit'), async (req, res) => {
    const b = req.body || {};
    const emp = await prisma.employee.findUnique({ where: { id: String(b.employeeId || '') } });
    if (!emp) return res.status(404).json({ error: 'Employee not found' });
    if (!matches(emp, payrollEmployeeWhere(req))) return res.status(403).json(OUT_OF_SCOPE);
    try {
      const r = await PEdit.createAdjustment({ employeeId: emp.id, sourceMonth: b.sourceMonth, kind: b.kind, amount: b.amount, label: b.label, reason: b.reason, actor: actor(req), ip: ipOf(req) });
      return res.status(201).json(r);
    } catch (err) { return editFail(res, err); }
  });
  router.get('/adjustments', need('view'), async (req, res) => {
    const list = await PEdit.listAdjustments({ month: req.query.month || null, employeeId: req.query.employeeId || null, sourceMonth: req.query.sourceMonth || null });
    const ids = [...new Set(list.map((a) => a.employeeId))];
    const emps = await prisma.employee.findMany({ where: { AND: [{ id: { in: ids } }, payrollEmployeeWhere(req)] }, select: { id: true, name: true, employeeCode: true } });
    const of = new Map(emps.map((x) => [x.id, x]));
    return res.json(list.filter((a) => of.has(a.employeeId)).map((a) => ({ ...a, employeeName: of.get(a.employeeId).name, employeeCode: of.get(a.employeeId).employeeCode })));
  });

  // ---- Calculate (drafts) ----------------------------------------------------------
  router.post('/calculate', need('prepare'), async (req, res) => {
    try {
      const r = await E.calculateMonth({
        month: req.body.month,
        department: req.body.department || null,
        employeeIds: Array.isArray(req.body.employeeIds) && req.body.employeeIds.length ? req.body.employeeIds : null,
        employeeWhere: payrollEmployeeWhere(req),
        actor: actor(req),
        dryRun: !!req.body.dryRun,
      });
      return res.status(req.body.dryRun ? 200 : 201).json(r);
    } catch (err) { return fail(res, err); }
  });

  // ---- Attendance input -------------------------------------------------------------
  router.get('/attendance-inputs', need('view'), async (req, res) => {
    const month = req.query.month;
    if (!E.isMonth(month)) return res.status(400).json({ error: 'month is required (YYYY-MM)' });
    const policy = await E.getPolicy();
    const employees = await prisma.employee.findMany({
      where: { AND: [payrollEmployeeWhere(req), { employmentStatus: { in: E.PAYABLE_STATUSES } }, NOT_SYSTEM_EMPLOYEE] },
      orderBy: { name: 'asc' },
    });
    const { workingDays, map } = await E.attendanceInputs(employees, month, policy);
    const entries = await prisma.employeePayrollRun.findMany({ where: { month, employeeId: { in: employees.map((e) => e.id) } }, select: { employeeId: true, status: true } });
    const statusOf = new Map(entries.map((e) => [e.employeeId, e.status]));
    const split = await JD.splitter();
    const starts = new Map();
    // eslint-disable-next-line no-await-in-loop
    for (const e of employees) starts.set(e.id, await JD.startOf(month, { workingDays, employeeId: e.id }, e.dateOfJoining, split));
    res.json({
      month, period: monthLabel(month), cycle: await PC.cycleFor(month), workingDays,
      rows: employees.map((e) => ({
        employeeId: e.id, employeeCode: e.employeeCode, name: e.name, department: e.department,
        payrollStatus: statusOf.get(e.id) || null, ...map.get(e.id), join: starts.get(e.id) || null,
      })),
    });
  });

  router.put('/attendance-inputs/:employeeId', need('prepare'), async (req, res) => {
    const { month } = req.body || {};
    if (!E.isMonth(month)) return res.status(400).json({ error: 'month is required (YYYY-MM)' });
    const emp = await prisma.employee.findUnique({ where: { id: req.params.employeeId } });
    if (!emp) return res.status(404).json({ error: 'Employee not found' });
    if (!matches(emp, payrollEmployeeWhere(req))) return res.status(403).json(OUT_OF_SCOPE);
    const locked = await prisma.employeePayrollRun.findUnique({ where: { employeeId_month: { employeeId: emp.id, month } } });
    if (locked && locked.status !== 'DRAFT') {
      return res.status(409).json({ error: `${emp.name}'s ${monthLabel(month)} payroll is ${E.STATUS_LABEL[locked.status]} — attendance can only be changed before it is submitted.` });
    }
    const policy = await E.getPolicy();
    const { workingDays: defaultWd, map } = await E.attendanceDefaults([emp], month, policy);
    const wd = req.body.workingDays != null && req.body.workingDays !== '' ? Number(req.body.workingDays) : defaultWd;
    const present = Number(req.body.daysPresent);
    const lop = Number(req.body.daysLop);
    const reason = String(req.body.reason || '').trim();
    if (!Number.isFinite(wd) || wd <= 0 || wd > 31) return res.status(400).json({ error: 'Working days must be between 1 and 31' });
    if (!Number.isFinite(present) || present < 0 || present > wd) return res.status(400).json({ error: `Days present must be between 0 and ${wd}` });
    if (!Number.isFinite(lop) || lop < 0 || lop > wd) return res.status(400).json({ error: `LOP days must be between 0 and ${wd}` });
    if ((present * 2) % 1 || (lop * 2) % 1) return res.status(400).json({ error: 'Days are whole or half days' });
    if (!reason) return res.status(400).json({ error: 'A reason is required for an attendance override' });
    const early = JD.tooFew(emp.name, await JD.startOf(month, { workingDays: wd, employeeId: emp.id }, emp.dateOfJoining), lop);
    if (early) return res.status(400).json({ error: early });
    const auto = map.get(emp.id);
    const prev = await prisma.payrollAttendance.findUnique({ where: { employeeId_month: { employeeId: emp.id, month } } });
    const { year, monthNum } = E.monthParts(month);
    const data = {
      year, monthNum, workingDays: wd, daysPresent: present, daysLop: lop,
      autoDaysPresent: auto.daysPresent, autoDaysLop: auto.daysLop, reason,
      overriddenBy: req.user.id, overriddenByName: req.user.name, overriddenAt: new Date(),
    };
    const row = await prisma.payrollAttendance.upsert({
      where: { employeeId_month: { employeeId: emp.id, month } }, update: data, create: { employeeId: emp.id, month, ...data },
    });
    const from = prev ? `present ${prev.daysPresent}, LOP ${prev.daysLop} (override)` : `present ${auto.daysPresent}, LOP ${auto.daysLop} (attendance)`;
    await logAudit({
      userId: req.user.id, actorName: req.user.name, action: 'Payroll attendance overridden', entity: 'PayrollAttendance', entityId: row.id,
      field: 'attendance', fieldLabel: `${emp.name} · ${monthLabel(month)}`, fromValue: from, toValue: `present ${present}, LOP ${lop} of ${wd}`, reason,
    });
    return res.json({ row, auto });
  });

  router.delete('/attendance-inputs/:employeeId', need('prepare'), async (req, res) => {
    const month = req.query.month;
    if (!E.isMonth(month)) return res.status(400).json({ error: 'month is required (YYYY-MM)' });
    const emp = await prisma.employee.findUnique({ where: { id: req.params.employeeId } });
    if (!emp) return res.status(404).json({ error: 'Employee not found' });
    if (!matches(emp, payrollEmployeeWhere(req))) return res.status(403).json(OUT_OF_SCOPE);
    const locked = await prisma.employeePayrollRun.findUnique({ where: { employeeId_month: { employeeId: emp.id, month } } });
    if (locked && locked.status !== 'DRAFT') return res.status(409).json({ error: 'The payroll for this month is already submitted.' });
    const prev = await prisma.payrollAttendance.findUnique({ where: { employeeId_month: { employeeId: emp.id, month } } });
    if (!prev) return res.json({ ok: true });
    await prisma.payrollAttendance.delete({ where: { id: prev.id } });
    await logAudit({
      userId: req.user.id, actorName: req.user.name, action: 'Payroll attendance override removed', entity: 'PayrollAttendance', entityId: prev.id,
      field: 'attendance', fieldLabel: `${emp.name} · ${monthLabel(month)}`, fromValue: `present ${prev.daysPresent}, LOP ${prev.daysLop} (override)`, toValue: 'attendance default',
    });
    return res.json({ ok: true });
  });

  // ---- Transitions ---------------------------------------------------------------------
  router.post('/entries/submit', need('prepare'), (req, res) => bulk(req, res, 'DRAFT', (e) => E.transition(e.id, 'submit', actor(req))));

  router.post('/entries/reject', need('approve'), (req, res) => {
    if (!String(req.body.reason || '').trim()) return res.status(400).json({ error: 'A reason is required to send a record back' });
    return bulk(req, res, 'PENDING_APPROVAL', (e) => E.transition(e.id, 'reject', actor(req), { reason: String(req.body.reason).trim() }));
  });

  // Approve = finalize. When the approval leaves no record of the month in
  // Draft / Pending, the month's ONE journal is posted to Accounts at once
  // (S3.1). The approval stands even if posting fails — the month then shows
  // "Not posted" with the reason, a "Post to Accounts" button and the retry.
  router.post('/entries/approve', need('approve'), async (req, res) => {
    const r = await runBulk(req, 'PENDING_APPROVAL', (e) => E.transition(e.id, 'approve', actor(req)));
    const months = r.body.results.filter((x) => x.ok).length
      ? (await prisma.employeePayrollRun.findMany({ where: { id: { in: r.body.results.filter((x) => x.ok).map((x) => x.id) } }, select: { month: true } })).map((x) => x.month)
      : [];
    if (months.length) {
      const posting = await P.postIfFinalized(months, { id: req.user.id, name: `${req.user.name || req.user.email} (finalized)` });
      r.body.posting = posting;
    }
    return res.status(r.status).json(r.body);
  });

  // ---- The month and Accounts (S3) ----------------------------------------------
  const monthOf = (req) => (E.isMonth(req.params.month) ? req.params.month : null);
  const needAny = (...flags) => async (req, res, next) => {
    try {
      const a = await accessOf(req);
      return flags.some((f) => a[f]) ? next() : res.status(403).json(DENIED);
    } catch (err) { return next(err); }
  };

  router.get('/runs/:month/accounts', need('view'), async (req, res) => {
    const month = monthOf(req);
    if (!month) return res.status(400).json({ error: 'month must be YYYY-MM' });
    const st = await P.monthState(month);
    return res.json({ ...st, voucherNo: st.journalEntry ? await P.voucherNo(st.journalEntry) : null, access: await accessOf(req) });
  });

  // "Post to Accounts" — a finalized month that is not posted (e.g. a
  // mapping was missing, or Accounts was down). Same as the automatic post.
  router.post('/runs/:month/post', needAny('approve', 'post'), async (req, res) => {
    const month = monthOf(req);
    if (!month) return res.status(400).json({ error: 'month must be YYYY-MM' });
    try {
      const r = await P.postMonth(month, actor(req));
      if (!r.ok) return res.status(502).json({ error: `Could not post to Accounts: ${r.error}`, state: r.state });
      return res.json(r);
    } catch (err) { return fail(res, err); }
  });

  // Re-open to correct: the posted journal is REVERSED (never edited), the
  // records go back to Draft; finalizing again books a new journal.
  router.post('/runs/:month/reopen', needAny('approve', 'post'), async (req, res) => {
    const month = monthOf(req);
    if (!month) return res.status(400).json({ error: 'month must be YYYY-MM' });
    // An approved payroll is re-opened only by the Super Admin (the Payroll "configure" holders): 2026-10-13.
    if (!(await accessOf(req)).reopen) return res.status(403).json({ error: 'Only the Super Admin can reopen an approved payroll. Ask them to reopen it.' });
    const reason = String((req.body && req.body.reason) || '').trim();
    if (reason.length < 3) return res.status(400).json({ error: 'Say why the payroll is being re-opened.' });
    try {
      const r = await P.reverseMonth(month, actor(req), { toStatus: 'DRAFT', reason });
      if (!r.ok) return res.status(502).json({ error: `Could not book the reversal in Accounts: ${r.error}`, state: r.state });
      try {
        const who = await prisma.user.findMany({
          where: { role: { in: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'] }, NOT: [{ email: { contains: 'example.test' } }, { name: { contains: 'ZZTEST' } }] },
          select: { id: true },
        });
        await require('../utils/notify').notifyUsers(who.map((u) => u.id), { title: 'Payroll re-opened', message: `${req.user.name || 'The Super Admin'} re-opened ${monthLabel(month)} payroll (back to Calculated). Reason: ${reason}`, exceptUserId: req.user.id });
      } catch { /* the re-open stands even if a notification cannot be written */ }
      return res.json(r);
    } catch (err) { return fail(res, err); }
  });

  // Salary payment: Dr Salary Payable / Cr the chosen bank (S3.4).
  router.post('/runs/:month/mark-paid', need('post'), async (req, res) => {
    const month = monthOf(req);
    if (!month) return res.status(400).json({ error: 'month must be YYYY-MM' });
    const b = req.body || {};
    try {
      const r = await P.payMonth(month, actor(req), {
        bankAccountId: b.bankAccountId || null,
        paidDate: /^\d{4}-\d{2}-\d{2}$/.test(String(b.paidDate || '')) ? b.paidDate : null,
        bankTransactionId: b.bankTransactionId || null,
        reference: b.reference ? String(b.reference).slice(0, 120) : null,
      });
      if (!r.ok) return res.status(502).json({ error: `Could not book the payment in Accounts: ${r.error}`, state: r.state });
      return res.json(r);
    } catch (err) { return fail(res, err); }
  });

  router.get('/runs/:month/bank-matches', need('post'), async (req, res) => {
    const month = monthOf(req);
    if (!month) return res.status(400).json({ error: 'month must be YYYY-MM' });
    const [m, banks] = await Promise.all([
      P.bankMatches(month, req.query.bankAccountId ? String(req.query.bankAccountId) : null),
      prisma.bankAccount.findMany({ where: { active: true }, orderBy: { createdAt: 'asc' }, select: { id: true, bank: true, name: true, accNo: true } }),
    ]);
    return res.json({ ...m, banks: banks.map((x) => ({ id: x.id, label: `${x.bank}${x.accNo ? ` ·${String(x.accNo).slice(-4)}` : ''}${x.name ? ` — ${x.name}` : ''}` })) });
  });

  // The old per-record routes now act on the whole month.
  router.post('/entries/sync', needAny('approve', 'post'), async (req, res) => {
    if (!E.isMonth(req.body.month)) return res.status(400).json({ error: 'Payroll is posted to Accounts once for the whole month — pass the month (YYYY-MM).' });
    try {
      const r = await P.postMonth(req.body.month, actor(req));
      return res.status(r.ok ? 200 : 502).json(r.ok ? r : { error: r.error, state: r.state });
    } catch (err) { return fail(res, err); }
  });

  router.post('/entries/mark-paid', need('post'), async (req, res) => {
    if (!E.isMonth(req.body.month)) return res.status(400).json({ error: 'Salary is marked paid for the whole month — pass the month (YYYY-MM).' });
    try {
      const r = await P.payMonth(req.body.month, actor(req), {
        bankAccountId: req.body.bankAccountId || null, paidDate: req.body.paidDate || null,
        bankTransactionId: req.body.bankTransactionId || null, reference: req.body.reference || null,
      });
      return res.status(r.ok ? 200 : 502).json(r.ok ? r : { error: r.error, state: r.state });
    } catch (err) { return fail(res, err); }
  });

  // ---- Sync log ---------------------------------------------------------------------------
  router.get('/sync-logs', async (req, res) => {
    const a = await accessOf(req);
    if (!(a.post || a.approve || a.ledger)) return res.status(403).json(DENIED);
    const where = {};
    if (req.query.month) where.month = String(req.query.month);
    if (req.query.status) where.status = String(req.query.status);
    const logs = await prisma.payrollSyncLog.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 500 });
    const entries = await prisma.employeePayrollRun.findMany({
      where: { id: { in: logs.map((l) => l.employeePayrollRunId) } }, include: { employee: { select: { name: true, employeeCode: true } } },
    });
    const of = new Map(entries.map((e) => [e.id, e]));
    res.json(logs.map((l) => ({
      ...l, payload: l.payload ? JSON.parse(l.payload) : null,
      employeeName: of.get(l.employeePayrollRunId)?.employee.name || (String(l.kind).startsWith('MONTH') ? `Whole month · ${monthLabel(l.month)}` : null),
      employeeCode: of.get(l.employeePayrollRunId)?.employee.employeeCode || null,
      entryStatus: of.get(l.employeePayrollRunId)?.status || null,
    })));
  });

  router.post('/sync-logs/:id/retry', need('post'), async (req, res) => {
    try {
      const row = await prisma.payrollSyncLog.findUnique({ where: { id: req.params.id } });
      if (row && String(row.kind).startsWith('MONTH')) {
        // A month-level booking: run the same action again (idempotent).
        let r;
        if (row.kind === 'MONTH') r = await P.postMonth(row.month, actor(req));
        else if (row.kind === 'MONTH_PAYMENT') {
          const p = JSON.parse(row.payload || '{}');
          r = await P.payMonth(row.month, actor(req), { bankAccountId: p.bank_account_id || null, paidDate: p.date, bankTransactionId: p.bank_transaction_id || null });
        } else r = await P.reverseMonth(row.month, actor(req), { toStatus: 'DRAFT', reason: 'Retry of the reversal' });
        const log = await prisma.payrollSyncLog.findUnique({ where: { id: row.id } });
        return res.status(r.ok ? 200 : 502).json({ ok: r.ok, log, error: r.ok ? undefined : r.error });
      }
      const r = await S.retryLog(req.params.id, actor(req));
      return res.status(r.ok ? 200 : 502).json({ ok: r.ok, log: r.log, entry: r.entry, error: r.ok ? undefined : r.log && r.log.lastError });
    } catch (err) { return fail(res, err); }
  });

  router.post('/sync-logs/sweep', need('post'), async (req, res) => {
    res.json(await S.sweepOnce());
  });

  // ---- Compliance summary -------------------------------------------------------------------
  router.get('/reports/compliance', need('view'), async (req, res) => {
    const month = req.query.month;
    if (month && !E.isMonth(month)) return res.status(400).json({ error: 'month must be YYYY-MM' });
    const r = await compliance({ month: month || null, year: req.query.year || null, includeDraft: req.query.includeDraft === '1' });
    const fmt = req.query.format;
    if (fmt === 'csv' || fmt === 'xlsx') {
      await logAudit({ userId: req.user.id, action: `Payroll compliance exported (${fmt.toUpperCase()})`, entity: 'EmployeePayrollRun', toValue: month || String(r.year) });
      if (month) {
        const rows = r.rows.map((x) => [x.employeeCode || '', x.name, x.uan || '', x.esiNumber || '', x.pan || '', x.status, x.earnedGross,
          x.pfEmployee, x.pfEmployer, x.pfTotal, x.esiEmployee, x.esiEmployer, x.esiTotal, x.tds, x.professionalTax]);
        const t = r.totals;
        rows.push(['TOTAL', `${t.employees} employee(s)`, '', '', '', '', t.earnedGross, t.pfEmployee, t.pfEmployer, t.pfTotal, t.esiEmployee, t.esiEmployer, t.esiTotal, t.tds, t.professionalTax]);
        await notifyDataIo(req, { kind: 'export', module: 'Payroll', count: rows.length - 1, what: 'payroll compliance rows', format: fmt, detail: `Compliance report ${month}` });
        return sendTable(res, fmt, `payroll-compliance-${month}`,
          ['Code', 'Employee', 'UAN', 'ESI No', 'PAN', 'Status', 'Earned Gross', 'PF Employee', 'PF Employer', 'PF Total', 'ESI Employee', 'ESI Employer', 'ESI Total', 'TDS', 'PT'], rows, 'Compliance');
      }
      const rows = r.months.map((x) => [x.period, x.employees, x.earnedGross, x.pfEmployee, x.pfEmployer, x.pfTotal, x.esiEmployee, x.esiEmployer, x.esiTotal, x.tds, x.professionalTax]);
      const t = r.totals;
      rows.push(['TOTAL', t.employees, t.earnedGross, t.pfEmployee, t.pfEmployer, t.pfTotal, t.esiEmployee, t.esiEmployer, t.esiTotal, t.tds, t.professionalTax]);
      await notifyDataIo(req, { kind: 'export', module: 'Payroll', count: rows.length - 1, what: 'payroll compliance months', format: fmt, detail: `Compliance report ${r.year}` });
      return sendTable(res, fmt, `payroll-compliance-${r.year}`,
        ['Month', 'Employees', 'Earned Gross', 'PF Employee', 'PF Employer', 'PF Total', 'ESI Employee', 'ESI Employer', 'ESI Total', 'TDS', 'PT'], rows, 'Compliance');
    }
    return res.json(r);
  });
};
