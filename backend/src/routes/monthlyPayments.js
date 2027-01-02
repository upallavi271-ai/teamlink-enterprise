// PAYMENTS THAT COME EVERY MONTH (founder 2027-01-02: rent 20th, Claude 28th, ... "I will type the amount and it shows there").
// A reminder list only: nothing here is added to Office & Expenses or to any figure. The amount is typed for each month; Paid closes
// that month and the next one comes by itself. Kept in AppSetting; every change is in the audit log.
const express = require('express');
const crypto = require('crypto');
const prisma = require('../db');
const { requireAuth, requirePerm, requireProduct } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');

const KEY = 'accounts.monthly-payments';
const DAYS_BEFORE = 3;
const FIRST = '2027-01';
const DEFAULTS = [['salary-1', 'Salaries (1st)', 1], ['tds-arv', 'TDS returns - ARV', 5], ['pt', 'PT', 7], ['salary-10', 'Salaries (10th)', 10],
  ['airtel', 'Airtel bill', 14], ['esi', 'ESI', 14], ['pf', 'PF', 14], ['rent', 'Office rent', 20], ['claude', 'Claude', 28]]
  .map(([id, name, day]) => ({ id, name, day, from: FIRST }));

const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const nextMonth = (m) => { const [y, mm] = m.split('-').map(Number); return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`; };
// the 31st of a 30-day month is its last day
const dateIn = (month, day) => { const [y, m] = month.split('-').map(Number); return `${month}-${String(Math.min(day, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, '0')}`; };

// For each item: every month not yet paid that is due (or within 3 days), and the next one to come.
function build(data, today = istToday()) {
  const limit = addDays(today, DAYS_BEFORE);
  const due = [];
  const items = data.items.map((it) => {
    let next = null;
    for (let m = it.from || FIRST, i = 0; i < 240 && !next; m = nextMonth(m), i += 1) {
      const got = data.months[`${it.id}:${m}`] || {};
      if (got.paidOn) continue;
      const row = { id: it.id, month: m, name: it.name, date: dateIn(m, it.day), amount: got.amount || 0 };
      if (row.date <= limit) due.push(row);
      if (row.date >= today || m >= today.slice(0, 7)) next = row;
    }
    return { id: it.id, name: it.name, day: it.day, next };
  });
  due.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  items.sort((a, b) => a.day - b.day || a.name.localeCompare(b.name));
  return { today, due, items };
}

const read = async (db = prisma) => {
  const row = await db.appSetting.findUnique({ where: { key: KEY } });
  try { const v = row && JSON.parse(row.value); if (v && Array.isArray(v.items)) return { items: v.items, months: v.months || {} }; } catch { /* unreadable */ }
  return { items: DEFAULTS, months: {} };
};
const change = async (fn) => prisma.$transaction(async (tx) => {
  const data = await read(tx);
  const said = fn(data);
  if (said.error) return said;
  const value = JSON.stringify(data);
  await tx.appSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
  return said;
}, { timeout: 20000 });

const router = express.Router();
router.use(requireAuth);
router.use(requireProduct('accounts'));
router.use(requirePerm('accounts', 'accounts', 'Accounts Dashboard', 'view'));

const finish = async (req, res, out, action) => {
  if (out.error) return res.status(400).json({ error: out.error });
  await logAudit({ userId: req.user.id, action, entity: 'AppSetting', entityId: KEY, toValue: out.log }).catch(() => null);
  return res.json(build(await read()));
};

router.get('/', async (req, res) => res.json(build(await read())));

// the amount for one month, and/or Paid for that month
router.put('/:id/:month', async (req, res) => {
  const { id, month } = req.params;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: 'That month is not valid.' });
  const b = req.body || {};
  const amount = b.amount === undefined ? undefined : Math.round(Number(b.amount || 0) * 100) / 100;
  if (amount !== undefined && !(amount >= 0 && amount <= 100000000)) return res.status(400).json({ error: 'Type a valid amount.' });
  const out = await change((data) => {
    const it = data.items.find((x) => x.id === id);
    if (!it) return { error: 'That payment is not on the list.' };
    const k = `${id}:${month}`;
    const got = { ...(data.months[k] || {}) };
    if (amount !== undefined) got.amount = amount;
    if (b.paid) { got.paidOn = istToday(); got.by = req.user.name || req.user.email || 'Unknown'; }
    data.months[k] = got;
    return { log: `${it.name} ${month}: ${got.amount || 0}${b.paid ? ' paid' : ''}` };
  });
  return finish(req, res, out, b.paid ? 'Monthly payment marked paid' : 'Monthly payment amount');
});

router.post('/', async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const day = Number(req.body?.day);
  if (!name) return res.status(400).json({ error: 'Type what is to be paid.' });
  if (!Number.isInteger(day) || day < 1 || day > 31) return res.status(400).json({ error: 'The day is 1 to 31.' });
  const out = await change((data) => {
    // added after its day has passed: it starts from next month, not as "late"
    const today = istToday(); const m = today.slice(0, 7);
    data.items = [...data.items, { id: crypto.randomBytes(6).toString('hex'), name, day, from: dateIn(m, day) < today ? nextMonth(m) : m }];
    return { log: `${name}, day ${day}` };
  });
  return finish(req, res, out, 'Monthly payment added');
});

router.delete('/:id', async (req, res) => {
  const out = await change((data) => {
    const it = data.items.find((x) => x.id === req.params.id);
    if (!it) return { error: 'That payment is not on the list.' };
    data.items = data.items.filter((x) => x.id !== it.id); // what was typed and paid stays on record
    return { log: `${it.name}, day ${it.day}` };
  });
  return finish(req, res, out, 'Monthly payment removed');
});

module.exports = router;
module.exports.build = build;
module.exports.DEFAULTS = DEFAULTS;
