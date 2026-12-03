// ---------------------------------------------------------------------------
// PROFIT & LOSS + FORECAST (founder 2026-11-25: "Give me the profit and loss predictions for this invoice and expenses" ->
// "i need this in accounts"). Accounts > Reports > Profit & Loss. READ-ONLY: nothing here writes.
//
// One month's result, the way the books already read it (routes/office.js, accrual basis, GST left out on both sides):
//   income    = the fee on the month's invoices, before GST, after issued credit notes (creditNotes.billedOf); cancelled invoices left out
//   payroll   = the Salary entries of Office & Expenses; a month with none: the payroll run's gross (PayrollRun.totalGross)
//   statutory = PF / ESI / PT bills in office expenses
//   office    = every other office bill before GST (credit-card BILL PAYMENTS left out: utils/cardPayment.js)
//   left out  = "Salary" bills (the payroll's own bank payout - counted once, through payroll), "TDS" bills (tax deposited for others),
//               "assets" (equipment bought, not a running cost); "hand" entries and rejected bills, as everywhere in Accounts
//   result    = income − payroll − statutory − office
// The forecast runs from next month to March (the end of the financial year): joinings × fee per joining − the month's costs, with
// defaults taken from the latest months; the screen lets the person change every input.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const CNU = require('./creditNotes');

const R = (n) => Math.round(Number(n) || 0);
const ym = (v) => {
  if (!v) return '';
  const s = v instanceof Date ? v.toISOString() : String(v);
  return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : '';
};
const key = (s) => String(s || '').trim().toLowerCase();
const LEFT_OUT = { salary: 'salary', salaries: 'salary', tds: 'tds', assets: 'assets', asset: 'assets' };
const STATUTORY = new Set(['pf', 'esi', 'pt']);
const CHECK_KINDS = [
  ['open', 'This month is still running', 'Its office bills are not entered yet, so it has no result.'],
  ['nobills', 'Months with no office bills', 'No result is shown for these months until their bills are entered.'],
  ['twice', 'Entered twice', 'The same bill appears more than once (same category, amount, date and note).'],
  ['tds', 'Large payments filed under TDS', 'Payments of ₹1 lakh or more under TDS. They are left out of the costs; check they really are TDS.'],
  ['fee', 'Large amounts filed as Bank Fees', 'Bank fees are usually small; these are ₹10,000 or more (some are cash withdrawals). They are counted as costs.'],
];

// the financial year (April to March) a month belongs to: '2026-11' -> { start: '2026-04', end: '2027-03' }
function fyOf(month) {
  const [y, m] = month.split('-').map(Number);
  const s = m >= 4 ? y : y - 1;
  return { start: `${s}-04`, end: `${s + 1}-03`, label: `${s}-${String((s + 1) % 100).padStart(2, '0')}` };
}
function monthsBetween(a, b) {
  const out = [];
  let [y, m] = a.split('-').map(Number);
  const [y2, m2] = b.split('-').map(Number);
  while (y < y2 || (y === y2 && m <= m2)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; y += 1; } }
  return out;
}
const istMonth = (d = new Date()) => new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 7);

async function buildProfitLoss({
  today = new Date(), fy: fyWanted, month: monthWanted, from, to, yearly: yearlyWanted,
} = {}) {
  const now = istMonth(today);
  // a period picked with the Accounts calendar (founder 2026-12-01: the same picker as Invoices), read in whole months
  const monthOfDay = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? String(d).slice(0, 7) : '');
  const fromM = monthOfDay(from);
  const toM = monthOfDay(to);
  const ranged = !!(fromM && toM && fromM <= toM);
  const fy = fyWanted && /^\d{4}$/.test(String(fyWanted)) ? fyOf(`${fyWanted}-04`) : fyOf(ranged && toM < now ? toM : now);
  const lastShown = now < fy.end ? now : fy.end;
  const months = monthsBetween(ranged && fromM < fy.start && fromM >= '2020-01' ? fromM : fy.start, lastShown);
  const M = new Map(months.map((k) => [k, {
    month: k, invoices: 0, income: 0, gst: 0, tds: 0, received: 0, joinings: 0, feeByJoin: 0,
    payroll: 0, payrollPeople: 0, statutory: 0, office: 0, bills: 0, leftOut: { salary: 0, tds: 0, assets: 0 },
  }]));
  const at = (k) => M.get(k);

  const [invoices, pays, bills, runs, joined] = await Promise.all([
    prisma.invoice.findMany({ where: { status: { not: 'Cancelled' } }, include: { client: true, candidate: true, requirement: { include: { recruiter: true } } } }),
    prisma.invoicePayment.findMany({ select: { date: true, amount: true } }).catch(() => []),
    prisma.officeExpense.findMany(),
    prisma.payrollRun.findMany({ select: { month: true, totalGross: true, employees: true } }),
    prisma.application.findMany({ where: { stage: { in: ['JOINED', 'HIRED'] } }, select: { joiningDate: true, joinedAt: true } }),
  ]);
  await CNU.decorateNet(invoices);
  invoices.forEach((i) => {
    const m = at(ym(i.invoiceDate));
    if (m) { m.invoices += 1; m.income += CNU.billedOf(i); m.gst += CNU.gstBilledOf(i); m.tds += Number(i.netTds != null ? i.netTds : i.tds || 0); }
    const j = at(ym(i.joiningDate));
    if (j) j.feeByJoin += CNU.billedOf(i);
  });
  pays.forEach((p) => { const m = at(ym(p.date)); if (m) m.received += Number(p.amount || 0); });
  joined.forEach((a) => { const m = at(ym(a.joiningDate) || ym(a.joinedAt)); if (m) m.joinings += 1; });
  runs.forEach((r) => { const m = at(r.month); if (m) { m.payroll += Number(r.totalGross || 0); m.payrollPeople += Number(r.employees || 0); } });

  // bills, and the entries worth a second look
  const checks = [];
  const seen = new Map();
  bills.filter((e) => e.entryKind !== 'hand' && e.approvalStatus !== 'REJECTED' && !require('./cardPayment').isCardPayment(e)).forEach((e) => {
    const k = ym(e.expenseDate) || ym(e.createdAt);
    const base = Number(e.monthlyAmount || 0) - Number(e.gstAmount || 0);
    const cat = key(e.category);
    // A YEARLY bill is one payment for 12 months (founder 2026-12-03): each of the 12 months from its date carries 1/12.
    // Everything else sits wholly in its own month.
    const yearly = e.frequency === 'Yearly' && /^\d{4}-\d{2}$/.test(String(k || ''));
    const share = yearly ? base / 12 : base;
    // "Without yearly payments" (founder 2026-12-03): the month's own spending only.
    if (yearly && yearlyWanted === 'exclude') return;
    for (let n = 0; n < (yearly ? 12 : 1); n += 1) {
      const mk = yearly ? new Date(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7) : k;
      const m = at(mk);
      if (!m) continue; // eslint-disable-line no-continue
      m.bills += 1;
      if (LEFT_OUT[cat] === 'salary') {
        (m.salaryItems = m.salaryItems || []).push({ date: e.expenseDate || k, code: e.expenseCode || null, who: e.vendor || null, note: e.description || null, amount: R(share) });
      }
      if (LEFT_OUT[cat]) m.leftOut[LEFT_OUT[cat]] += share;
      else {
        if (STATUTORY.has(cat)) m.statutory += share; else m.office += share;
        const label = STATUTORY.has(cat) ? 'PF / ESI / PT' : (String(e.category || '').trim() || 'Other');
        m.costLines = m.costLines || new Map();
        m.costLines.set(label, (m.costLines.get(label) || 0) + share);
        m.costItems = m.costItems || new Map();
        if (!m.costItems.has(label)) m.costItems.set(label, []);
        m.costItems.get(label).push({
          date: e.expenseDate || k, code: e.expenseCode || null, who: e.vendor || null, note: yearly ? `${e.description || label} (yearly, month ${n + 1} of 12)` : (e.description || null), amount: R(share),
        });
      }
    }
    if (!at(k)) return;
    const sig = `${k}|${cat}|${R(e.monthlyAmount)}|${e.expenseDate || ''}|${e.description || ''}`;
    if (R(e.monthlyAmount) >= 10000 && seen.has(sig)) checks.push({ kind: 'twice', month: k, date: e.expenseDate || k, category: e.category, amount: R(e.monthlyAmount), note: e.description || '' });
    seen.set(sig, true);
    if (cat === 'tds' && base >= 100000) checks.push({ kind: 'tds', month: k, date: e.expenseDate || k, category: e.category, amount: R(base), note: e.description || '' });
    if (/bank fee/.test(cat) && base >= 10000) checks.push({ kind: 'fee', month: k, date: e.expenseDate || k, category: e.category, amount: R(base), note: e.description || '' });
  });

  // SALARY COMES FROM OFFICE & EXPENSES (founder 2026-12-03: "Expenses salary"): a month with Salary entries costs what
  // was entered there. A month with none still reads the payroll register, so it is never shown as costing no salary.
  months.forEach((k) => {
    const m = at(k);
    if (m.leftOut.salary > 0) { m.payroll = m.leftOut.salary; m.leftOut.salary = 0; }
  });

  const rows = months.map((k) => {
    const m = at(k);
    const open = k >= now; // this month is still running
    const noBills = m.bills === 0;
    const cost = m.payroll + m.statutory + m.office;
    return {
      month: k, open, noBills,
      invoices: m.invoices, joinings: m.joinings, income: R(m.income), gst: R(m.gst), tds: R(m.tds), final: R(m.income - m.tds), received: R(m.received),
      payroll: R(m.payroll), payrollPeople: m.payrollPeople, statutory: R(m.statutory), office: R(m.office), costs: R(cost),
      // profit / loss = FINAL amount (before GST less the TDS the clients cut) minus everything spent (founder 2026-12-02)
      result: open || noBills ? null : R(m.income - m.tds - cost),
      feePerJoining: m.joinings ? R(m.feeByJoin / m.joinings) : null,
      leftOut: { salary: R(m.leftOut.salary), tds: R(m.leftOut.tds), assets: R(m.leftOut.assets) },
    };
  });
  rows.filter((r) => r.noBills).forEach((r) => checks.push({ kind: r.open ? 'open' : 'nobills', month: r.month, date: r.month, amount: 0, note: '' }));

  const closed = rows.filter((r) => r.result !== null && r.month >= fy.start);
  const tot = (list, f) => R(list.reduce((s, r) => s + (Number(r[f]) || 0), 0));
  const last = (n) => closed.slice(-n);
  const avg = (list, f) => (list.length ? R(tot(list, f) / list.length) : 0);
  const withJoin = rows.filter((r) => r.joinings > 0 && r.feePerJoining).slice(-3);
  const latestPayroll = [...rows].reverse().find((r) => r.payroll > 0);
  const defaults = {
    joinings: withJoin.length ? R(withJoin.reduce((s, r) => s + r.joinings, 0) / withJoin.length) : 0,
    fee: withJoin.length ? R(withJoin.reduce((s, r) => s + r.feePerJoining * r.joinings, 0) / Math.max(1, withJoin.reduce((s, r) => s + r.joinings, 0))) : 0,
    payroll: latestPayroll ? latestPayroll.payroll : avg(last(3), 'payroll'),
    office: avg(last(6), 'office'),
    statutory: avg(last(6), 'statutory'),
  };
  const remaining = monthsBetween(now, fy.end).length; // this month (still running) to March
  const actual = tot(closed, 'result');

  // WHO AND WHAT MADE THE PROFIT OR LOSS (founder 2026-11-26: "evari valla entha profit, evari valla entha loss, dheyni valla profit,
  // dheyni valla loss"), for the closed months, or one closed month (?month=YYYY-MM):
  //   people  - each person's fees (the invoices of the joinings they recruited, by the app's own invoice attribution) against their
  //             gross pay (EmployeePayrollRun.grossPay): what they brought in, what they cost, the difference. Staff who bill nothing
  //             (TLs, HR, admin) show their pay as a cost.
  //   clients - which clients the income came from
  //   costs   - where the money went: salaries, then each office bill category
  const closedMonths = closed.map((r) => r.month);
  // The running month can be picked on its own (founder 2026-11-30); "All closed months" still leaves it out.
  let scope = monthWanted && (closedMonths.includes(monthWanted) || monthWanted === now) ? [monthWanted] : closedMonths;
  // a picked period: every month in it (up to this one) that has bills
  if (ranged) scope = rows.filter((r) => r.month >= fromM && r.month <= toM && !r.noBills).map((r) => r.month);
  const inScope = new Set(scope);
  const breakdown = await whoAndWhat({ invoices, scope: inScope, rows: rows.filter((r) => inScope.has(r.month)), at });

  // money owed now (every client invoice not paid in full, after notes)
  const owed = invoices.map((i) => CNU.pendingOf(i)).filter((p) => p > 0.5);

  // MONEY RECEIVED FROM INVOICES (founder 2026-12-03): every receipt of the period, the exact amount, and the bank statement
  // line it is matched to (a receipt with no line is said so). Read-only.
  const receiptMonths = new Set((ranged ? months.filter((k) => k >= fromM && k <= toM) : months));
  const allPays = await prisma.invoicePayment.findMany({ include: { invoice: { include: { client: true, candidate: true } } } });
  const inMonths = allPays.filter((p) => receiptMonths.has(ym(p.date)) && Number(p.amount) > 0 && p.invoice && p.invoice.status !== 'Cancelled');
  const lines = new Map((await prisma.bankTransaction.findMany({
    where: { id: { in: [...new Set(inMonths.map((p) => p.bankTxnId).filter(Boolean))] } },
    select: { id: true, date: true, amount: true, description: true, reference: true },
  })).map((t) => [t.id, t]));
  const receiptItems = inMonths.sort((a, b) => String(a.date).localeCompare(String(b.date))).map((p) => {
    const t = p.bankTxnId ? lines.get(p.bankTxnId) : null;
    return {
      date: p.date, client: p.invoice.client?.name || '', invoice: p.invoice.invoiceNumber || '', candidate: p.invoice.candidate?.name || '', amount: R2(p.amount), method: p.method || '',
      statement: t ? { date: t.date, amount: R2(t.amount), text: t.reference || t.description } : null,
    };
  });
  const sum2 = (list) => R2(list.reduce((n, x) => n + x.amount, 0));
  const receipts = {
    items: receiptItems, total: sum2(receiptItems),
    matched: sum2(receiptItems.filter((x) => x.statement)), unmatched: sum2(receiptItems.filter((x) => !x.statement)),
  };

  return {
    fy: fy.label, from: fy.start, to: fy.end, now,
    receipts,
    rows,
    period: { months: scope, label: scope.length === 1 ? scope[0] : (scope.length ? `${scope[0]} to ${scope[scope.length - 1]}` : '') },
    ...breakdown,
    totals: {
      months: closed.length, income: tot(closed, 'income'), final: tot(closed, 'final'), costs: tot(closed, 'costs'), result: actual,
      received: tot(rows, 'received'), invoiced: tot(rows, 'income'), joinings: tot(rows, 'joinings'),
      averageResult: closed.length ? R(actual / closed.length) : 0,
    },
    owed: { invoices: owed.length, amount: R(owed.reduce((s, p) => s + p, 0)) },
    forecast: { remainingMonths: remaining, actualSoFar: actual, defaults },
    // the entries worth a second look, one group per kind (each item: month, date, category, amount, note)
    checks: CHECK_KINDS.map(([kind, title, effect]) => {
      const items = checks.filter((c) => c.kind === kind);
      return items.length ? { kind, title, effect, count: items.length, amount: R(items.reduce((t, c) => t + (c.amount || 0), 0)), items } : null;
    }).filter(Boolean),
    rules: 'Salary is what is entered under Salary in Office & Expenses (payroll register only for a month with no such entry). Income is the fee on the month\'s invoices before GST, after credit notes. Final amount is that income less the TDS the clients cut (as Final amount on Invoices). Profit / loss = Final amount minus Spent. Costs are gross payroll, PF / ESI / PT and office bills before GST. Salary bills (the payroll\'s own payout), TDS deposits, assets bought and credit-card bill payments (what was bought on the card is the expense) are left out.',
  };
}

const R2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

async function whoAndWhat({ invoices, scope, rows, at }) {
  const inv = invoices.filter((i) => scope.has(ym(i.invoiceDate)));
  const income = R(inv.reduce((t, i) => t + CNU.billedOf(i), 0));
  // the recruiter of each invoice, the same way the Invoices page names it
  let whoOf = () => null;
  try {
    const { loadHierarchy } = require('./invoiceHierarchy'); // eslint-disable-line global-require
    const { placementFacts } = require('../routes/invoices'); // eslint-disable-line global-require
    const hier = await loadHierarchy();
    const factsOf = await placementFacts(inv, hier);
    whoOf = (i) => { const f = factsOf(i); return f && f.who ? f.who : null; };
  } catch (e) { console.error('[profit-loss] recruiter of an invoice', e.message); } // eslint-disable-line no-console
  const people = new Map();
  const person = (k, name) => { if (!people.has(k)) people.set(k, { key: k, name, role: '', income: 0, invoices: 0, pay: 0, months: new Set() }); return people.get(k); };
  const clients = new Map();
  inv.forEach((i) => {
    const fee = CNU.billedOf(i);
    const w = whoOf(i);
    const p = w && w.recruiterKey ? person(w.recruiterKey, w.recruiterName || 'Unknown') : person('none', 'Not linked to a recruiter');
    p.income += fee; p.invoices += 1;
    const item = {
      id: i.id, number: i.invoiceNumber || null, candidate: (i.candidate && i.candidate.name) || null, client: (i.client && i.client.name) || null, date: i.invoiceDate || null, amount: R(fee),
    };
    (p.items = p.items || []).push(item);
    const cn = (i.client && i.client.name) || 'Unknown client';
    const c = clients.get(cn) || { name: cn, income: 0, invoices: 0 };
    c.income += fee; c.invoices += 1; (c.items = c.items || []).push(item); clients.set(cn, c);
  });
  const pay = await prisma.employeePayrollRun.findMany({
    where: { month: { in: [...scope] } },
    select: { employeeId: true, month: true, grossPay: true, employee: { select: { name: true, designation: true, department: true } } },
  }).catch(() => []);
  pay.forEach((r) => {
    const p = person(`e:${r.employeeId}`, r.employee ? r.employee.name : 'Employee');
    p.pay += Number(r.grossPay || 0); p.months.add(r.month);
    if (r.employee) p.role = [r.employee.designation, r.employee.department].filter(Boolean).join(' · ');
  });
  const peopleRows = [...people.values()].map((p) => ({
    key: p.key, name: p.name, role: p.role, invoices: p.invoices, income: R(p.income), pay: R(p.pay), months: p.months.size,
    result: R(p.income - p.pay), items: p.items || [],
  })).sort((a, b) => b.result - a.result);
  // costs: salaries first, then each bill category, biggest first
  const lines = new Map();
  rows.forEach((r) => {
    const m = at(r.month);
    lines.set('Salaries (payroll)', (lines.get('Salaries (payroll)') || 0) + r.payroll); // from Expenses when entered
    (m.costLines || new Map()).forEach((v, k) => lines.set(k, (lines.get(k) || 0) + v));
  });
  const costTotal = R([...lines.values()].reduce((t, v) => t + v, 0));
  // what is behind each cost line: the bills of that category, or each person's pay under Salaries
  const behind = (name) => (name === 'Salaries (payroll)'
    ? [
      ...rows.flatMap((r) => at(r.month).salaryItems || []),
      ...pay.filter((r) => !at(r.month)?.salaryItems).map((r) => ({ date: r.month, code: null, who: r.employee ? r.employee.name : 'Employee', note: null, amount: R(r.grossPay) })),
    ]
    : rows.flatMap((r) => ((at(r.month).costItems || new Map()).get(name) || []))).sort((a, b) => b.amount - a.amount);
  const costRows = [...lines.entries()].map(([name, v]) => ({
    name, amount: R(v), share: costTotal ? Math.round((v / costTotal) * 1000) / 10 : 0, items: behind(name),
  }))
    .filter((c) => c.amount !== 0).sort((a, b) => b.amount - a.amount);
  const clientRows = [...clients.values()].map((c) => ({ ...c, income: R(c.income), share: income ? Math.round((c.income / income) * 1000) / 10 : 0 }))
    .sort((a, b) => b.income - a.income);
  return {
    people: peopleRows,
    clients: clientRows,
    costLines: costRows,
    summary: (() => { const final = R(income - rows.reduce((t, r) => t + (Number(r.tds) || 0), 0)); return { income, final, costs: costTotal, result: R(final - costTotal) }; })(),
  };
}

module.exports = { buildProfitLoss, fyOf, monthsBetween };
