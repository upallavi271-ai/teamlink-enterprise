// THE MONTHLY PAYMENTS (founder 2026-11-30: "this month entha expense undi" - every payment that comes every month, its
// amount, GST and TDS, visible BEFORE any statement is imported, and ticked Paid by itself when the payment arrives).
// The list (the "plan") is kept in AppSetting 'office.monthlyPlan'; it can be read from the Office Expenditure Tracker
// workbook. Nothing here changes an expense or a bank line: Paid / Pending is worked out every time it is asked for.
//
// WHICH MONTH A PAYMENT COUNTS FOR (the founder's rule): its own month first; when that month's payments are all done,
// an earlier month still open (the nearest one first); the next month only when nothing of this or an earlier month is open.
const XLSX = require('xlsx');
const prisma = require('../db');
const { isCardPayment } = require('./cardPayment');

const KEY = 'office.monthlyPlan';
const R = (n) => Math.round((Number(n) || 0) * 100) / 100;
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
const addMonths = (m, n) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

function clean(raw, i) {
  const base = R(raw.base);
  const gstRate = R(raw.gstRate); const tdsRate = R(raw.tdsRate);
  const gst = raw.gst != null && raw.gst !== '' ? R(raw.gst) : R((base * gstRate) / 100);
  const tds = raw.tds != null && raw.tds !== '' ? R(raw.tds) : R((base * tdsRate) / 100);
  return {
    id: String(raw.id || `p${Date.now().toString(36)}${i}`).slice(0, 40),
    category: String(raw.category || '').trim().slice(0, 80),
    vendor: String(raw.vendor || '').trim().slice(0, 120),
    base, gstRate, gst, tdsRate, tds, net: R(base + gst - tds),
    day: Math.min(31, Math.max(1, Math.round(Number(raw.day) || 1))),
    every: [1, 2, 3, 6, 12].includes(Number(raw.every)) ? Number(raw.every) : 1,
    from: isMonth(raw.from) ? raw.from : new Date().toISOString().slice(0, 7),
    active: raw.active !== false,
    lastSeen: isMonth(raw.lastSeen) ? raw.lastSeen : null,
  };
}

// A payment that COVERS SEVERAL MONTHS (the sheet's "Months Covered": a yearly bill, a 12-month plan) is not due again,
// but each of those months carries its share of it (founder 2026-11-30: "month and months ki undali").
function cleanSpread(raw, i) {
  const net = R(raw.net);
  const months = Math.min(120, Math.max(1, Math.round(Number(raw.months) || 1)));
  const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.paidOn || '')) ? raw.paidOn : '';
  const from = isMonth(raw.from) ? raw.from : paidOn.slice(0, 7);
  return {
    id: String(raw.id || `s${i}-${norm(raw.category)}-${paidOn}`).slice(0, 60),
    category: String(raw.category || '').trim().slice(0, 80), vendor: String(raw.vendor || '').trim().slice(0, 120),
    paidOn, net, gst: R(raw.gst), tds: R(raw.tds), months, monthly: R(net / months), from, until: isMonth(from) ? addMonths(from, months - 1) : '',
  };
}
const shareOf = (list, month) => list.filter((x) => x.from && x.from <= month && month <= x.until)
  .map((x) => ({ ...x, month: monthsBetween(x.from, month) + 1 }));

// ---- reading the tracker workbook ------------------------------------------------------------------------------------
function readTracker(buffer) {
  let wb;
  try { wb = XLSX.read(buffer, { type: 'buffer' }); } catch (e) { return { error: 'That file could not be read as an Excel workbook.' }; }
  const sheet = wb.Sheets['Expenditure Tracker'] || wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
  const head = rows.findIndex((r) => r.some((c) => /^category$/i.test(String(c).trim())));
  if (head < 0) return { error: 'No "Category" column was found: choose the Office Expenditure Tracker workbook.' };
  const cols = rows[head].map((c) => String(c).replace(/\s+/g, ' ').trim().toLowerCase());
  const col = (re) => cols.findIndex((c) => re.test(c));
  const at = {
    covered: col(/months covered/), net: col(/net amount/),
    date: col(/^expense date/), category: col(/^category$/), freq: col(/frequency/), base: col(/bill amount|base/), gstRate: col(/^gst rate/), gst: col(/^gst amount/), tdsRate: col(/^tds rate/), tds: col(/^tds amount/), vendor: col(/paid to|vendor/),
  };
  if (at.date < 0 || at.base < 0 || at.freq < 0) return { error: 'The sheet needs the Expense Date, Payment Frequency and Bill Amount columns.' };
  const day = (v) => (typeof v === 'number' ? new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10) : (Number.isNaN(Date.parse(v)) ? '' : new Date(`${v} UTC`).toISOString().slice(0, 10)));
  const num = (v) => Number(String(v).replace(/[₹,\s]/g, '')) || 0;
  const pct = (v) => { const n = num(String(v).replace('%', '')); return n > 0 && n <= 1 ? R(n * 100) : R(n); };
  const every = { monthly: 1, 'bi-monthly': 2, quarterly: 3, 'half-yearly': 6, yearly: 12, annual: 12 };
  const lines = rows.slice(head + 1).map((r) => ({
    date: day(r[at.date]), category: String(r[at.category]).trim(), every: every[String(r[at.freq]).trim().toLowerCase()], base: num(r[at.base]),
    months: at.covered < 0 ? 1 : Math.round(num(r[at.covered])) || 1, net: at.net < 0 ? 0 : num(r[at.net]),
    gstRate: at.gstRate < 0 ? 0 : pct(r[at.gstRate]), gst: at.gst < 0 ? 0 : num(r[at.gst]), tdsRate: at.tdsRate < 0 ? 0 : pct(r[at.tdsRate]), tds: at.tds < 0 ? 0 : num(r[at.tds]), vendor: at.vendor < 0 ? '' : String(r[at.vendor]).trim(),
  })).filter((x) => x.date && x.category && x.base > 0);
  const repeating = lines.filter((x) => x.every);
  if (!repeating.length) return { error: 'No Monthly payment was found in the sheet.' };
  const newest = repeating.reduce((m, x) => (x.date.slice(0, 7) > m ? x.date.slice(0, 7) : m), '');
  const byCat = new Map();
  repeating.forEach((x) => { const k = norm(x.category); byCat.set(k, [...(byCat.get(k) || []), x]); });
  const items = [];
  byCat.forEach((list) => {
    const months = list.map((x) => x.date.slice(0, 7)).sort();
    const last = months[months.length - 1];
    // one entry for each payment of the latest month the category appears in (two salary runs stay two)
    list.filter((x) => x.date.slice(0, 7) === last).forEach((x) => items.push(clean({
      ...x, day: Number(x.date.slice(8, 10)), from: months[0], lastSeen: last, active: monthsBetween(last, newest) <= Math.max(2, x.every),
    }, items.length)));
  });
  const spread = lines.filter((x) => x.months > 1).map((x, i) => cleanSpread({
    ...x, paidOn: x.date, from: x.date.slice(0, 7), net: x.net || R(x.base + x.gst - x.tds),
  }, i));
  return {
    items: items.sort((a, b) => a.day - b.day || a.category.localeCompare(b.category)), spread, newest, oneTime: lines.length - repeating.length - lines.filter((x) => !x.every && x.months > 1).length,
  };
}

// ---- storing -----------------------------------------------------------------------------------------------------------
async function stored() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  try { const v = row ? JSON.parse(row.value) : {}; return { items: v.items || [], spread: v.spread || [] }; } catch (e) { return { items: [], spread: [] }; }
}
const load = async () => (await stored()).items;
async function save(items, user, spread) {
  if (!Array.isArray(items) || items.length > 200) return { error: 'Send the list of monthly payments (at most 200).' };
  const out = items.map(clean);
  const bad = out.find((x) => !x.category || !(x.base > 0));
  if (bad) return { error: `Every monthly payment needs a category and an amount${bad.category ? ` (${bad.category})` : ''}.` };
  if (spread !== undefined && (!Array.isArray(spread) || spread.length > 500)) return { error: 'The list of multi-month payments is not valid.' };
  const shares = spread === undefined ? (await stored()).spread : spread.map(cleanSpread).filter((x) => x.category && x.net > 0 && x.from);
  const value = JSON.stringify({ items: out, spread: shares });
  const by = user ? { updatedById: user.id, updatedByName: user.name || null } : {};
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value, ...by }, update: { value, ...by } });
  return { items: out, spread: shares };
}

// ---- which month each payment counts for -------------------------------------------------------------------------------
const fits = (item, e) => {
  const cat = norm(item.category);
  if (norm(e.category) === cat) return true;
  const near = Math.abs(Number(e.amount) - item.net) <= Math.max(1, item.net * 0.01);
  if (!near) return false;
  const words = `${norm(e.category)} ${norm(e.vendor)} ${norm(e.description)}`;
  const first = norm(String(item.category).split(/\s+/)[0]);
  const vendor = norm(String(item.vendor).split(/\s+/)[0]);
  return (first.length >= 4 && words.includes(first)) || (vendor.length >= 4 && words.includes(vendor));
};
const dueIn = (item, m) => item.active && m >= item.from && monthsBetween(item.from, m) % item.every === 0;
const full = (s) => s.paid >= s.item.net * 0.97 - 0.5;

function allocate(items, payments, upto) {
  const starts = items.filter((i) => i.active).map((i) => i.from).sort();
  const slots = new Map();
  if (starts.length) {
    for (let m = starts[0]; m <= upto; m = addMonths(m, 1)) {
      slots.set(m, items.filter((i) => dueIn(i, m)).map((item) => ({ month: m, item, paid: 0, matches: [] })));
    }
  }
  const used = new Set();
  payments.slice().sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id))).forEach((p) => {
    const m = p.date.slice(0, 7);
    // a line of the statement has no category: only its exact amount says what it is
    const ok = (s) => !full(s) && (p.kind === 'line' ? Math.abs(p.amount - s.item.net) <= 1 : fits(s.item, p));
    const earlier = [...slots.keys()].filter((k) => k < m).sort().reverse();
    let slot = null;
    for (const k of [m, ...earlier, addMonths(m, 1)]) {
      const open = (slots.get(k) || []).filter(ok);
      if (open.length) { slot = open.sort((a, b) => Math.abs(a.item.net - a.paid - p.amount) - Math.abs(b.item.net - b.paid - p.amount))[0]; break; }
    }
    if (!slot) return;
    slot.paid = R(slot.paid + p.amount);
    slot.matches.push({ kind: p.kind, code: p.code || null, date: p.date, amount: p.amount });
    used.add(`${p.kind}:${p.id}`);
  });
  return { slots, used };
}

async function monthView(month) {
  const { items, spread } = await stored();
  const shares = shareOf(spread, month);
  const from = items.map((i) => i.from).sort()[0] || month;
  const next = addMonths(month, 1);
  const since = `${from < month ? from : month}-01`;
  const [bills, lines] = await Promise.all([
    prisma.officeExpense.findMany({ where: { expenseDate: { gte: addMonths(since.slice(0, 7), -1) } } }),
    prisma.bankTransaction.findMany({ where: { type: 'Debit', excluded: false, createdBillId: null, billLinks: null, category: null, categoryKind: null, date: { gte: since } }, select: { id: true, date: true, amount: true, description: true } }),
  ]);
  const real = bills.filter((e) => e.entryKind !== 'hand' && e.approvalStatus !== 'REJECTED' && !isCardPayment(e) && e.expenseDate);
  const payments = [
    ...real.map((e) => ({ kind: 'expense', id: e.id, code: e.expenseCode, date: e.expenseDate.slice(0, 10), category: e.category, vendor: e.vendor, description: e.description, amount: R(Number(e.monthlyAmount || 0) - Number(e.tdsAmount || 0)) })),
    ...lines.map((t) => ({ kind: 'line', id: t.id, date: String(t.date).slice(0, 10), amount: R(t.amount), description: t.description })),
  ];
  const { slots, used } = allocate(items, payments, next);
  const rows = (slots.get(month) || []).map((s) => ({
    ...s.item, paid: s.paid, left: R(Math.max(0, s.item.net - s.paid)), status: full(s) ? 'Paid' : (s.paid > 0 ? 'Part paid' : 'Pending'),
    matches: s.matches,
  })).sort((a, b) => a.day - b.day || a.category.localeCompare(b.category));
  const sum = (list, f) => R(list.reduce((s, x) => s + f(x), 0));
  const inMonth = real.filter((e) => e.expenseDate.slice(0, 7) === month);
  const others = payments.filter((p) => p.kind === 'expense' && p.date.slice(0, 7) === month && !used.has(`expense:${p.id}`))
    .map((p) => ({ code: p.code, date: p.date, category: p.category, vendor: p.vendor || null, amount: p.amount }));
  return {
    month,
    items,
    rows,
    others,
    shares,
    spread,
    totals: {
      share: sum(shares, (x) => x.monthly),
      monthCost: R(sum(rows.filter((r) => !shares.some((x) => norm(x.category) === norm(r.category))), (r) => r.net) + sum(shares, (x) => x.monthly)),
      base: sum(rows, (r) => r.base), gst: sum(rows, (r) => r.gst), tds: sum(rows, (r) => r.tds), expected: sum(rows, (r) => r.net),
      paid: sum(rows, (r) => Math.min(r.paid, r.net)), pending: sum(rows, (r) => (r.status === 'Paid' ? 0 : r.left)),
      others: sum(others, (x) => x.amount),
      booked: sum(inMonth, (e) => Number(e.monthlyAmount || 0) - Number(e.tdsAmount || 0)), bookedCount: inMonth.length,
    },
  };
}

module.exports = { readTracker, load, save, monthView, allocate, clean, cleanSpread, shareOf };
