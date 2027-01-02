// EXPENSE PAYMENT DATES (founder 2026-12-22). One place for "when must it be paid, was it, how much is left", over the SAME Office & Expenses rows:
// planned date = dueDate (else the bill date, as the register already decides), actual date = paymentDate, part payments = ExpensePayment.
// Status is worked out from those, never stored: Upcoming, Pending (due today), Overdue (from the next day), Partially Paid, Paid, Paid Late.
const prisma = require('../db');

const R = (n) => Math.round((Number(n) || 0) * 100) / 100;
const istToday = (at = Date.now()) => new Date(at + 330 * 60000).toISOString().slice(0, 10);
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const netOf = (e) => R(Number(e.monthlyAmount || 0) - Number(e.tdsAmount || 0)); // the bill includes GST; TDS is held back

function view(e, payments = [], today = istToday()) {
  const amount = netOf(e);
  const planned = day(e.dueDate) || day(e.expenseDate);
  const done = e.paidStatus !== 'Unpaid';
  let partPaid = R(payments.reduce((s, p) => s + p.amount, 0));
  if (!done && partPaid >= amount - 0.5) partPaid = 0; // a bill put back to Pending: the earlier payments no longer count
  const actual = done ? (day(e.paymentDate) || null) : null;
  const late = !!(done && actual && day(e.dueDate) && actual > day(e.dueDate)); // late only against a date somebody planned
  const overdue = !done && !!planned && planned < today;
  const section = done ? 'completed' : (planned && planned > today ? 'upcoming' : 'due');
  const status = done ? (late ? 'Paid Late' : 'Paid') : (partPaid > 0 ? 'Partially Paid' : overdue ? 'Overdue' : section === 'upcoming' ? 'Upcoming' : 'Pending');
  return {
    id: e.id, code: e.expenseCode || null, name: e.vendor || e.description || e.category, detail: e.description || e.category || '',
    amount, planned, dated: !!day(e.dueDate), actual, status, section, overdue, late, partPaid: done ? 0 : partPaid, paidAmount: done ? amount : partPaid, balance: done ? 0 : R(amount - partPaid),
    days: !done && planned ? daysBetween(today, planned) : null, mode: done ? (e.paymentMode || null) : null, reference: e.paymentReference || null,
    payments: payments.map((p) => ({ amount: p.amount, paidOn: p.paidOn, mode: p.mode, reference: p.reference, by: p.byName })),
  };
}

async function load(today = istToday()) {
  const [rows, pays] = await Promise.all([
    prisma.officeExpense.findMany({ where: { approvalStatus: { not: 'REJECTED' } } }),
    prisma.expensePayment.findMany({ orderBy: { createdAt: 'asc' } }),
  ]);
  const by = new Map();
  pays.forEach((p) => { if (!by.has(p.expenseId)) by.set(p.expenseId, []); by.get(p.expenseId).push(p); });
  return rows.filter((e) => e.entryKind !== 'hand').map((e) => view(e, by.get(e.id) || [], today)); // a hand loan is not an expense
}

// ---- the daily reminder: 3 days before, 2 days before, 1 day before, on the day, and every day after until paid. One message per person, once a day. ----
const KEY = 'expense.dueReminders.day';
const rs = (n) => `Rs ${R(n).toLocaleString('en-IN')}`;
function message(list) {
  const open = list.filter((x) => x.section !== 'completed');
  const groups = [['Due today', open.filter((x) => x.days === 0)], ['Due tomorrow', open.filter((x) => x.days === 1)], ['Due in 2 days', open.filter((x) => x.days === 2)], ['Due in 3 days', open.filter((x) => x.days === 3)], ['Overdue', open.filter((x) => x.overdue)]];
  const lines = groups.filter(([, g]) => g.length).map(([label, g]) => {
    const top = [...g].sort((a, b) => b.balance - a.balance).slice(0, 4).map((x) => `${String(x.name).slice(0, 40)} ${rs(x.balance)}`).join(', ');
    return `${label}: ${g.length} (${rs(g.reduce((s, x) => s + x.balance, 0))}) - ${top}${g.length > 4 ? `, and ${g.length - 4} more` : ''}`;
  });
  return lines.join('\n');
}

async function run(at = Date.now()) {
  const today = istToday(at);
  if (new Date(at + 330 * 60000).getUTCHours() < 9) return { skipped: 'before 9 am' };
  const claimed = await prisma.$transaction(async (tx) => {
    const row = await tx.appSetting.findUnique({ where: { key: KEY } });
    if (row && row.value === today) return false;
    await tx.appSetting.upsert({ where: { key: KEY }, update: { value: today }, create: { key: KEY, value: today } });
    return true;
  });
  if (!claimed) return { skipped: 'already sent today' };
  const text = message(await load(today));
  if (!text) return { sent: 0 };
  const { users } = await require('./accountsRecipients').reminderRecipients(); // eslint-disable-line global-require
  const { pushNotification } = require('./notify'); // eslint-disable-line global-require
  for (const u of users) await pushNotification({ userId: u.id, title: 'Payments to make', message: text, open: '/accounts/dashboard' });
  return { sent: users.length };
}

function start() {
  const tick = () => {
    try { if (!require('./sandbox').isSandbox()) run().catch((e) => console.error('[expense-due]', e.message)); } catch { /* not ready */ } // eslint-disable-line global-require
  };
  setTimeout(tick, 60000).unref();
  setInterval(tick, 30 * 60000).unref();
}

module.exports = { view, load, run, message, start, istToday, netOf };
