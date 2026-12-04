// ---------------------------------------------------------------------------
// HR BUDGET AND COST (HR gap area 8, 2026-12-04; questions 102-112, 242). A section inside Payroll & Compensation. Read-only sums over
// what the app already records (payroll, claims, training costs, office bills, assets) plus the budget lines and the outside spend HR
// types in. Nothing here changes a salary, a claim or a bill.
//   Financial year: April to March, written "2026-27".
//   Who: Super Admin, Admin, HR and Accounts read; they type lines; only the Super Admin approves the budget.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const { NOT_SYSTEM_EMPLOYEE } = require('./systemAccounts');
const exitDate = require('./exitDate');
const { isCardPayment } = require('./cardPayment');
const { EXITED } = require('./audience');

const HEADS = ['Salaries', 'Employer contributions', 'Employee claims', 'Recruitment', 'Training', 'Engagement and welfare', 'Assets and stationery', 'Overtime', 'Other'];
const SETTINGS_KEY = 'hrbudget.settings';
const DEFAULTS = { warnAtPct: 80, replacementPct: 30, lostDays: 30, largeClaim: 10000 };
const WHO = ['SUPER_ADMIN', 'ADMIN', 'HR', 'ACCOUNTANT'];
const mayRead = (u) => K.hasRole(u, WHO);

const LINE_FIELDS = [
  { key: 'year', type: 'text', required: true, label: 'Financial year', max: 7 },
  { key: 'department', type: 'text', label: 'Department' },
  { key: 'head', type: 'select', options: HEADS, required: true, label: 'Head of expense' },
  { key: 'amount', type: 'money', required: true, label: 'Budget for the year' },
  { key: 'note', type: 'long', label: 'Note' },
];
const SPEND_FIELDS = [
  { key: 'month', type: 'month', required: true, label: 'Month' },
  { key: 'department', type: 'text', label: 'Department' },
  { key: 'head', type: 'select', options: HEADS, required: true, label: 'Head of expense' },
  { key: 'amount', type: 'money', required: true, label: 'Amount' },
  { key: 'note', type: 'text', required: true, label: 'What it was for' },
];

const RE = {
  Recruitment: /recruit|job ?portal|naukri|indeed|linkedin|resdex|agency|hiring|walk.?in|campus/i,
  Training: /train|course|certif|workshop|seminar|learning/i,
  'Engagement and welfare': /engage|celebrat|party|festival|welfare|team ?outing|gift|birthday|refresh|snack|sports|health ?check|insurance for staff/i,
  'Assets and stationery': /stationery|laptop|computer|furniture|printer|headset|mobile phone|sim card/i,
};

// An office bill's head: its category first (the office files job portals and assets under their own names), then its words.
// Payroll and tax categories are left out - salaries and employer contributions already come from the payroll runs.
const BY_CATEGORY = [['Recruitment', /^(job ?)?portals?$|^shine$|naukri|foundit|monster|indeed|linkedin|apna|work ?india/i], ['Assets and stationery', /^assets?$/i]];
const PAYROLL_CATEGORY = /^(salary|salaries|pf|esi|esic|pt|tds|gst)$/i;
function headOfBill(o) {
  const category = String(o.category || '').trim();
  if (PAYROLL_CATEGORY.test(category)) return null;
  const named = BY_CATEGORY.find(([, re]) => re.test(category));
  if (named) return named[0];
  const words = `${category} ${o.description || ''}`;
  return Object.keys(RE).find((h) => RE[h].test(words)) || null;
}

const yearOf = (day) => { const y = Number(day.slice(0, 4)); const s = Number(day.slice(5, 7)) >= 4 ? y : y - 1; return `${s}-${String((s + 1) % 100).padStart(2, '0')}`; };
const monthsOf = (fy) => Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(Number(fy.slice(0, 4)), 3 + i, 1)); return d.toISOString().slice(0, 7); });
const validFy = (fy) => /^\d{4}-\d{2}$/.test(String(fy || '')) && Number(String(fy).slice(5)) === (Number(String(fy).slice(0, 4)) + 1) % 100;

const dayStr = (v) => (v ? (v instanceof Date ? new Date(v.getTime() + 330 * 60000).toISOString() : String(v)).slice(0, 10) : null);

// Every rupee the app knows of in one financial year, as rows { month, department, head, amount, source }.
async function actuals(fy) {
  const months = monthsOf(fy);
  const set = new Set(months);
  const from = `${months[0]}-01`;
  const to = `${months[11]}-31`;
  const people = await prisma.employee.findMany({ where: NOT_SYSTEM_EMPLOYEE, select: { id: true, department: true } });
  const dept = new Map(people.map((e) => [e.id, e.department || 'No department']));
  const rows = [];
  const add = (month, department, head, amount, source) => { if (set.has(month) && amount) rows.push({ month, department: department || 'Company', head, amount: K.money(amount), source }); };

  const runs = await prisma.employeePayrollRun.findMany({ where: { month: { in: months }, status: { not: 'DRAFT' } }, select: { employeeId: true, month: true, earnedGross: true, incentive: true, arrears: true, pfEmployer: true, esiEmployer: true, gratuity: true } });
  runs.forEach((r) => {
    if (!dept.has(r.employeeId)) return;
    add(r.month, dept.get(r.employeeId), 'Salaries', (r.earnedGross || 0) + (r.incentive || 0) + (r.arrears || 0), 'Payroll');
    add(r.month, dept.get(r.employeeId), 'Employer contributions', (r.pfEmployer || 0) + (r.esiEmployer || 0) + (r.gratuity || 0), 'Payroll');
  });
  const claims = await prisma.employeeRecord.findMany({ where: { type: 'EXPENSE', status: { in: ['Approved', 'Paid', 'Reimbursed'] }, date: { gte: from, lte: to } }, select: { employeeId: true, date: true, amount: true } });
  claims.forEach((c) => add(c.date.slice(0, 7), dept.get(c.employeeId), 'Employee claims', c.amount, 'Employee claims'));
  const training = await prisma.trainCost.findMany().catch(() => []);
  training.forEach((t) => { const d = dayStr(t.onDate); if (d) add(d.slice(0, 7), t.department || (t.employeeId && dept.get(t.employeeId)), 'Training', t.amount, 'Training costs'); });
  const office = await prisma.officeExpense.findMany({ select: { category: true, description: true, monthlyAmount: true, expenseDate: true, createdAt: true, entryKind: true, approvalStatus: true } });
  // the same bills the Accounts screens count: no hand loans, no rejected bills, no credit-card settlements
  office.filter((o) => o.entryKind !== 'hand' && o.approvalStatus !== 'REJECTED' && !isCardPayment(o)).forEach((o) => {
    const head = headOfBill(o);
    const d = dayStr(o.expenseDate) || dayStr(o.createdAt);
    if (head && d) add(d.slice(0, 7), 'Company', head, o.monthlyAmount, 'Office expenses');
  });
  const assets = await prisma.asset.findMany({ where: { purchaseCost: { not: null } }, select: { purchaseCost: true, purchaseDate: true, assignedToId: true } });
  assets.forEach((a) => { const d = dayStr(a.purchaseDate); if (d) add(d.slice(0, 7), (a.assignedToId && dept.get(a.assignedToId)) || 'Company', 'Assets and stationery', a.purchaseCost, 'Assets bought'); });
  const outside = await prisma.hrSpend.findMany({ where: { month: { in: months } } });
  outside.forEach((s) => add(s.month, s.department || 'Company', s.head, s.amount, 'Typed in by HR'));
  return { months, rows };
}

async function overview(user, { year } = {}) {
  if (!mayRead(user)) return K.bad('The HR budget is for Admin, HR and Accounts.', 403);
  const fy = validFy(year) ? year : yearOf(K.istToday());
  const [{ months, rows }, lines, cfg, working] = await Promise.all([
    actuals(fy), prisma.hrBudgetLine.findMany({ where: { year: fy }, orderBy: [{ head: 'asc' }, { department: 'asc' }] }), K.setting(SETTINGS_KEY, DEFAULTS),
    prisma.employee.findMany({ where: { AND: [{ employmentStatus: { notIn: EXITED } }, NOT_SYSTEM_EMPLOYEE] }, select: { department: true } }),
  ]);
  const sum = (list) => K.money(list.reduce((n, r) => n + r.amount, 0));
  const plan = (filter) => K.money(lines.filter(filter).reduce((n, l) => n + l.amount, 0));
  const upto = months.filter((m) => m <= K.istToday().slice(0, 7)).length;
  const byHead = HEADS.map((head) => {
    const budget = plan((l) => l.head === head); const spent = sum(rows.filter((r) => r.head === head));
    const usedPct = budget ? Math.round((spent / budget) * 100) : null;
    return { head, budget, spent, left: budget ? K.money(budget - spent) : null, usedPct, alert: budget ? (spent > budget ? 'Over budget' : usedPct >= cfg.warnAtPct ? 'Near the limit' : '') : (spent ? 'No budget set' : '') };
  }).filter((h) => h.budget || h.spent);
  const departments = [...new Set([...rows.map((r) => r.department), ...lines.map((l) => l.department || 'Company')])].map((name) => {
    const heads = working.filter((e) => (e.department || 'No department') === name).length;
    const spent = sum(rows.filter((r) => r.department === name));
    const salary = sum(rows.filter((r) => r.department === name && r.head === 'Salaries'));
    const employer = sum(rows.filter((r) => r.department === name && r.head === 'Employer contributions'));
    return { name, people: heads, salary, employer, spent, budget: plan((l) => (l.department || 'Company') === name), costPerPerson: heads && upto ? Math.round(spent / heads / upto) : null };
  }).sort((a, b) => b.spent - a.spent);
  const monthly = months.map((m) => ({ month: m, spent: sum(rows.filter((r) => r.month === m)), salary: sum(rows.filter((r) => r.month === m && r.head === 'Salaries')) }));
  const total = sum(rows);
  const payMonths = new Set(rows.filter((r) => r.head === 'Salaries').map((r) => r.month)).size;
  return {
    year: fy, years: [yearOf(K.addDays(K.istToday(), -365)), yearOf(K.istToday()), yearOf(K.addDays(K.istToday(), 365))], heads: HEADS,
    totals: { budget: plan(() => true), spent: total, people: working.length, costPerPersonMonth: working.length && payMonths ? Math.round(total / working.length / payMonths) : null, payrollMonths: payMonths },
    byHead, departments, monthly,
    lines: lines.map((l) => ({ id: l.id, year: l.year, department: l.department || '', head: l.head, amount: l.amount, note: l.note || '', status: l.status, approvedBy: l.approvedByName || '' })),
    spend: (await prisma.hrSpend.findMany({ where: { month: { in: months } }, orderBy: { month: 'desc' } })),
    settings: cfg, canApprove: K.isSuper(user),
    notes: 'Salaries and employer contributions come from payroll runs that are past draft. Claims count once approved. Office bills count under recruitment or assets by their category (Portals, Shine, assets), and under training, welfare or the others by their words. An asset recorded both as a bill and with a price in the asset register counts twice. Spend made outside TeamLink counts only if typed in. Overtime has no pay rule, so it counts only what is typed in.',
  };
}

// What leavers of the last 12 months probably cost to replace. An estimate from stated assumptions, never a booked expense.
async function attritionCost(user) {
  if (!mayRead(user)) return K.bad('The HR budget is for Admin, HR and Accounts.', 403);
  const cfg = await K.setting(SETTINGS_KEY, DEFAULTS);
  const today = K.istToday();
  const gone = await prisma.employee.findMany({ where: { AND: [{ employmentStatus: { in: ['Exited', 'Relieved', 'Terminated'] } }, NOT_SYSTEM_EMPLOYEE] }, select: { id: true, name: true, employeeCode: true, department: true } });
  const exits = await exitDate.liveRecords(gone.map((e) => e.id));
  const since = K.addDays(today, -365);
  const left = gone.map((e) => ({ e, v: exits.get(e.id) })).map(({ e, v }) => ({ e, lwd: v ? exitDate.dateOf(v.record, v.detail) : null })).filter((x) => x.lwd && x.lwd >= since && x.lwd <= today);
  const pay = new Map((await prisma.salaryStructure.findMany({ where: { employeeId: { in: left.map((x) => x.e.id) } }, select: { employeeId: true, payMode: true, stipend: true, basic: true, hra: true, bonus: true, specialAllowance: true, conveyance: true } }))
    .map((s) => [s.employeeId, s.payMode === 'Stipend' ? s.stipend || 0 : (s.basic || 0) + (s.hra || 0) + (s.bonus || 0) + (s.specialAllowance || 0) + (s.conveyance || 0)]));
  const rows = left.map(({ e, lwd }) => {
    const monthly = pay.get(e.id) || 0;
    const replace = K.money(monthly * 12 * (cfg.replacementPct / 100));
    const lost = K.money((monthly / 30) * cfg.lostDays);
    return { employeeId: e.id, name: e.name, code: e.employeeCode || '', department: e.department || '', lwd, monthly, replace, lost, total: K.money(replace + lost) };
  }).sort((a, b) => b.total - a.total);
  return { rows, total: K.money(rows.reduce((n, r) => n + r.total, 0)), noSalary: rows.filter((r) => !r.monthly).length, assumptions: { replacementPct: cfg.replacementPct, lostDays: cfg.lostDays }, note: `An estimate: replacing a person is taken as ${cfg.replacementPct}% of their yearly pay, plus ${cfg.lostDays} days of pay for the work lost. Change the two numbers under Settings.` };
}

// Claims over the review limit (who approved is on the claim's own history).
async function largeClaims(user) {
  if (!mayRead(user)) return K.bad('The HR budget is for Admin, HR and Accounts.', 403);
  const cfg = await K.setting(SETTINGS_KEY, DEFAULTS);
  const rows = await prisma.employeeRecord.findMany({ where: { type: 'EXPENSE', amount: { gte: cfg.largeClaim }, date: { gte: K.addDays(K.istToday(), -365) } }, include: { employee: { select: { name: true, employeeCode: true, department: true } } }, orderBy: { amount: 'desc' }, take: 200 });
  return { limit: cfg.largeClaim, rows: rows.map((r) => ({ id: r.id, name: r.employee ? r.employee.name : '', department: r.employee ? r.employee.department : '', title: r.title, amount: r.amount, date: r.date, status: r.status })) };
}

async function saveSettings(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin changes these numbers.', 403);
  const c = K.clean([
    { key: 'warnAtPct', type: 'int', min: 1, max: 100, required: true, label: 'Warn at' }, { key: 'replacementPct', type: 'int', max: 200, required: true, label: 'Replacement cost' },
    { key: 'lostDays', type: 'int', max: 365, required: true, label: 'Days of work lost' }, { key: 'largeClaim', type: 'money', min: 1, required: true, label: 'Large claim' },
  ], body || {}, await K.setting(SETTINGS_KEY, DEFAULTS));
  if (c.error) return c;
  return { settings: await K.saveSetting(user, SETTINGS_KEY, c.data, 'HR budget settings changed') };
}

async function saveLine(user, id, body) {
  if (!mayRead(user)) return K.bad('Only Admin, HR and Accounts change the budget.', 403);
  const old = id ? await prisma.hrBudgetLine.findUnique({ where: { id } }) : null;
  if (!validFy(body.year || (old && old.year))) return K.bad('Write the financial year like 2026-27.');
  // a changed line goes back to draft: what was approved is no longer what is there
  return K.save(user, 'hrBudgetLine', 'HrBudgetLine', LINE_FIELDS, id, body, { status: 'Draft', approvedByName: null, approvedAt: null, createdByName: user.name || null }, (r) => `${r.year} ${r.head} ${r.department || 'company'}: ${r.amount}`);
}
async function approve(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin approves the budget.', 403);
  const year = String((body || {}).year || '');
  if (!validFy(year)) return K.bad('Choose the financial year.');
  const out = await prisma.hrBudgetLine.updateMany({ where: { year, status: 'Draft' }, data: { status: 'Approved', approvedByName: user.name || null, approvedAt: new Date() } });
  await K.audit(user, 'HR budget approved', 'HrBudgetLine', year, `${out.count} lines`);
  return { approved: out.count };
}
const removeLine = (user, id) => (mayRead(user) ? K.remove(user, 'hrBudgetLine', 'HrBudgetLine', id, (r) => `${r.year} ${r.head}`) : K.bad('Only Admin, HR and Accounts change the budget.', 403));
const saveSpend = (user, id, body) => (mayRead(user) ? K.save(user, 'hrSpend', 'HrSpend', SPEND_FIELDS, id, body, { createdByName: user.name || null }, (r) => `${r.month} ${r.head}: ${r.amount}`) : K.bad('Only Admin, HR and Accounts record spend.', 403));
const removeSpend = (user, id) => (mayRead(user) ? K.remove(user, 'hrSpend', 'HrSpend', id, (r) => `${r.month} ${r.head}`) : K.bad('Only Admin, HR and Accounts record spend.', 403));

async function table(user, { year, what } = {}) {
  const o = await overview(user, { year });
  if (o.error) return o;
  if (what === 'departments') return { name: `HR cost by department ${o.year}`, headers: ['Department', 'People', 'Salary', 'Employer share', 'All HR spend', 'Budget', 'Cost per person a month'], rows: o.departments.map((d) => [d.name, d.people, d.salary, d.employer, d.spent, d.budget, d.costPerPerson]) };
  if (what === 'months') return { name: `HR spend by month ${o.year}`, headers: ['Month', 'Salaries', 'All HR spend'], rows: o.monthly.map((m) => [m.month, m.salary, m.spent]) };
  return { name: `Budget against actual ${o.year}`, headers: ['Head', 'Budget', 'Spent', 'Left', 'Used %', 'Note'], rows: o.byHead.map((h) => [h.head, h.budget, h.spent, h.left, h.usedPct, h.alert]) };
}

module.exports = { HEADS, overview, actuals, attritionCost, largeClaims, saveSettings, saveLine, removeLine, approve, saveSpend, removeSpend, table, yearOf, mayRead };
