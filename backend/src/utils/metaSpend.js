// WHAT META CHARGES US, INTO THE OFFICE EXPENSES (founder 2026-11-30: WhatsApp messages, calls and Facebook ads are paid
// by credit card - "automatic ga ravali"). Reads, never spends:
//   WhatsApp messages  GET /{waba}?fields=pricing_analytics...   (cost per day)
//   WhatsApp calls     GET /{waba}?fields=call_analytics...      (cost per day)
//   Facebook ads       GET /act_{id}/insights?fields=spend,account_currency&time_increment=1
// ONE EXPENSE A MONTH (founder 2026-11-30: "okate sari WhatsApp ani ravali"): messages and calls together are "WhatsApp",
// ads are "Facebook ads", keyed META-WA-2026-11 / META-ADS-2026-11. A month is always read from its 1st day, so reading
// again only corrects that one entry; the day-by-day entries an earlier version wrote are folded into it. Meta calls these figures approximate and
// they carry no tax; the card statement can differ. Only rupee accounts are booked. Nothing is booked until a Super Admin
// presses "Add" or switches the daily pull on.
const prisma = require('../db');
const { httpJson } = require('./messagingCore');
const { logAudit } = require('./audit');

const KEY = 'meta.spend';
const IST = 330 * 60000;
const SOURCES = {
  MSG: { name: 'WhatsApp messages', category: 'WhatsApp' },
  CALL: { name: 'WhatsApp calls', category: 'WhatsApp' },
  ADS: { name: 'Facebook ads', category: 'Facebook Ads' },
};
// Meta is asked for at most 90 days at once; a longer range is read piece by piece (founder 2026-11-30), up to a year.
const WINDOW_DAYS = 90;
const MAX_DAYS = 370;
const BOOKS = {
  WA: { parts: ['MSG', 'CALL'], name: 'WhatsApp', category: 'WhatsApp' },
  ADS: { parts: ['ADS'], name: 'Facebook ads', category: 'Facebook Ads' },
};
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m) => `${MON[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const monthEnd = (d) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).toISOString().slice(0, 10);
const windows = (from, to) => {
  const out = [];
  for (let a = from; a <= to; a = addDays(a, WINDOW_DAYS)) { const b = addDays(a, WINDOW_DAYS - 1); out.push([a, b > to ? to : b]); }
  return out;
};

let fetcher = (url) => httpJson(url, { timeoutMs: 20000 });
const setFetcher = (f) => { fetcher = f || ((url) => httpJson(url, { timeoutMs: 20000 })); };

const todayIst = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
// the day a daily bucket belongs to: its middle, read in India, so a bucket cut in another time zone still lands on one day
const dayOfBucket = (start) => new Date(Number(start) * 1000 + 12 * 3600000 + IST).toISOString().slice(0, 10);
const money = (n) => Math.round(Number(n || 0) * 100) / 100;

function why(r) {
  const e = r && r.json && r.json.error;
  if (!e) return r && r.status ? `Meta answered with an error (${r.status}).` : 'Meta could not be reached.';
  if (e.code === 190) return 'Meta says the access token is not valid or has expired.';
  if ([10, 200, 299].includes(e.code)) return 'The token is missing the permission needed to read this.';
  return `Meta said: ${String(e.message || 'unknown error').slice(0, 200)}`;
}

// ---- the keys already saved in TeamLink ------------------------------------------------------------------------------
async function whatsappAccounts() {
  const out = new Map();
  const WC = require('./whatsappCloud'); // eslint-disable-line global-require
  const take = (c) => { if (c && c.wabaId && c.token && !out.has(String(c.wabaId))) out.set(String(c.wabaId), { id: String(c.wabaId), token: c.token, base: c.base || WC.GRAPH }); };
  try {
    const WN = require('./waNumbers'); // eslint-disable-line global-require
    for (const row of await WN.listRows()) take(await WN.configOf(row.id)); // eslint-disable-line no-await-in-loop
  } catch (e) { /* no list of numbers: the single connection below */ }
  try { take(await WC.legacyConfig()); } catch (e) { /* not set up */ }
  return [...out.values()];
}
async function adAccount() {
  try {
    const { values, missingKey, row } = await require('../outreach/external').secretValues('meta-ads'); // eslint-disable-line global-require
    if (!row || missingKey || !values.adAccountId || !values.accessToken) return null;
    return { id: values.adAccountId, token: values.accessToken };
  } catch (e) { return null; }
}
let accounts = async () => ({ whatsapp: await whatsappAccounts(), ads: await adAccount() });
const setAccounts = (f) => { accounts = f; };

// ---- reading Meta ----------------------------------------------------------------------------------------------------
const graph = (base, path, token) => `${base}/${require('./whatsappCloud').VERSION}/${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`; // eslint-disable-line global-require

async function readWaba(acc, from, to) {
  const start = Math.floor((Date.parse(`${from}T00:00:00Z`) - IST) / 1000);
  const end = Math.floor((Date.parse(`${addDays(to, 1)}T00:00:00Z`) - IST) / 1000);
  const ask = (fields) => fetcher(graph(acc.base, `${encodeURIComponent(acc.id)}?fields=${encodeURIComponent(fields)}`, acc.token));
  const head = await ask('name,currency');
  if (!head.ok || !head.json || head.json.error) return { MSG: { error: why(head) }, CALL: { error: why(head) } };
  const currency = String(head.json.currency || '');
  const read = async (field, points) => {
    const r = await ask(`${field}.start(${start}).end(${end}).granularity(DAILY).metric_types(COST)`);
    if (!r.ok || !r.json || r.json.error) return { error: why(r) };
    return { rows: points(r.json).map((p) => ({ date: dayOfBucket(p.start), amount: Number(p.cost || 0), currency })) };
  };
  return {
    MSG: await read('pricing_analytics', (j) => ((j.pricing_analytics && j.pricing_analytics.data) || []).flatMap((x) => x.data_points || [])),
    CALL: await read('call_analytics', (j) => (j.call_analytics && j.call_analytics.data_points) || []),
  };
}
async function readAds(acc, from, to) {
  const range = encodeURIComponent(JSON.stringify({ since: from, until: to }));
  let url = graph(require('./whatsappCloud').GRAPH, `${encodeURIComponent(acc.id)}/insights?fields=spend,account_currency&time_increment=1&limit=100&time_range=${range}`, acc.token); // eslint-disable-line global-require
  const rows = [];
  for (let page = 0; url && page < 5; page += 1) {
    const r = await fetcher(url); // eslint-disable-line no-await-in-loop
    if (!r.ok || !r.json || r.json.error) return { error: why(r) };
    (r.json.data || []).forEach((x) => rows.push({ date: x.date_start, amount: Number(x.spend || 0), currency: String(x.account_currency || '') }));
    url = r.json.paging && r.json.paging.next;
  }
  return { rows };
}

// ---- preview and booking ---------------------------------------------------------------------------------------------
async function pull({ from, to, apply = false, user = null }) {
  const yesterday = addDays(todayIst(), -1);
  if (!isDay(from) || !isDay(to)) return { error: 'Choose the From and To dates.' };
  if (from > (to > yesterday ? yesterday : to)) return { error: 'Only completed days can be read: choose dates up to yesterday.' };
  // whole months, so a month's one entry always holds the whole month so far
  from = `${from.slice(0, 7)}-01`; // eslint-disable-line no-param-reassign
  const end = monthEnd(to) > yesterday ? yesterday : monthEnd(to);
  if (addDays(from, MAX_DAYS) <= end) return { error: `Read at most ${MAX_DAYS} days at a time.` };
  const acc = await accounts();
  if (!acc.whatsapp.length && !acc.ads) return { error: 'No Meta connection is saved. Add the WhatsApp Business details (with the Business Account ID) and the Meta ad account first.' };

  const problems = [];
  const parts = {}; // source -> [rows], only when every account of that source answered (a part total would be wrong)
  const failed = new Set();
  const add = (src, res) => { if (res.error) { failed.add(src); problems.push(`${SOURCES[src].name}: ${res.error}`); } else (parts[src] = parts[src] || []).push(...res.rows); };
  for (const [a, b] of windows(from, end)) {
    // a day belongs to the one piece it falls in, so a bucket Meta repeats at an edge is never counted twice
    const own = (res) => (res.error ? res : { rows: res.rows.filter((x) => x.date >= a && x.date <= b) });
    for (const w of acc.whatsapp) { const r = await readWaba(w, a, b); add('MSG', own(r.MSG)); add('CALL', own(r.CALL)); } // eslint-disable-line no-await-in-loop
    if (acc.ads) add('ADS', own(await readAds(acc.ads, a, b))); // eslint-disable-line no-await-in-loop
  }
  if (!acc.whatsapp.length) problems.push('WhatsApp: no Business Account ID and token are saved.');
  if (!acc.ads) problems.push('Facebook ads: the Meta ad account is not connected.');
  const said = [...new Set(problems)]; problems.length = 0; problems.push(...said);

  const months = new Map();
  Object.entries(BOOKS).forEach(([book, B]) => {
    if (B.parts.some((src) => failed.has(src))) return; // a part total would be wrong
    B.parts.forEach((src) => (parts[src] || []).forEach((x) => {
      if (!isDay(x.date) || x.date < from || x.date > end) return;
      const m = x.date.slice(0, 7);
      const k = `META-${book}-${m}`;
      const row = months.get(k) || { key: k, book, month: m, from: `${m}-01`, date: monthEnd(`${m}-01`) > end ? end : monthEnd(`${m}-01`), source: B.name, category: B.category, amount: 0, currencies: new Set() };
      row.amount += x.amount; if (x.amount > 0) row.currencies.add(x.currency);
      months.set(k, row);
    }));
  });
  const rows = [...months.values()].map((d) => ({ ...d, amount: money(d.amount), currencies: [...d.currencies] })).filter((d) => d.amount >= 0.01)
    .sort((a, b) => a.month.localeCompare(b.month) || a.source.localeCompare(b.source));
  // our own entries already on file: the month's one, and any day-by-day ones of that month
  const mine = await prisma.officeExpense.findMany({ where: { billNumber: { startsWith: 'META-' } } });
  const have = new Map(mine.map((e) => [e.billNumber, e]));
  const daysOf = (r) => mine.filter((e) => BOOKS[r.book].parts.some((src) => new RegExp(`^META-${src}-${r.month}-\\d{2}$`).test(e.billNumber)));
  rows.forEach((r) => {
    const e = have.get(r.key);
    r.currency = r.currencies.join(', ') || 'unknown'; delete r.currencies;
    r.replaces = daysOf(r).length;
    if (r.currency !== 'INR') r.action = 'not added: not in rupees';
    else if (!e) r.action = 'add';
    else r.action = r.replaces || Math.abs(Number(e.monthlyAmount) - r.amount) >= 0.01 ? 'update' : 'already added';
    r.expenseCode = e ? e.expenseCode : null;
  });

  // expenses somebody typed by hand for the same thing, so the same money is not counted twice unnoticed
  const typed = (await prisma.officeExpense.findMany({ where: { expenseDate: { gte: from, lte: end } } }))
    .filter((e) => !String(e.billNumber || '').startsWith('META-') && /whats\s?app|facebook|\bmeta\b/i.test(`${e.category || ''} ${e.vendor || ''} ${e.description || ''}`))
    .map((e) => ({ expenseCode: e.expenseCode, date: e.expenseDate, category: e.category, amount: Number(e.monthlyAmount || 0) }));

  let added = 0; let updated = 0; let folded = 0;
  if (apply) {
    const { createWithCode } = require('../routes/office'); // eslint-disable-line global-require
    for (const r of rows) {
      if (r.currency !== 'INR') continue;
      const description = `${r.source} charges for ${monthName(r.month)} (1 to ${Number(r.date.slice(8))}), as reported by Meta (before tax)`;
      const old = daysOf(r);
      if (r.action === 'add') {
        if (!(await prisma.expenseCategory.findFirst({ where: { name: r.category } }))) await prisma.expenseCategory.create({ data: { name: r.category } }).catch(() => {}); // eslint-disable-line no-await-in-loop
        const made = await createWithCode({ // eslint-disable-line no-await-in-loop
          expenseDate: r.date, category: r.category, vendor: 'Meta (Facebook)', billNumber: r.key, description,
          monthlyAmount: r.amount, gstAmount: 0, paymentMode: 'Credit Card', paidStatus: 'Paid', approvalStatus: 'PAID', entryKind: 'expense', frequency: 'One-Time', recurring: false,
        });
        r.expenseCode = made.expenseCode; r.action = 'added'; added += 1;
      } else if (r.action === 'update') {
        await prisma.officeExpense.update({ where: { id: have.get(r.key).id }, data: { monthlyAmount: r.amount, expenseDate: r.date, description } }); // eslint-disable-line no-await-in-loop
        r.action = 'updated'; updated += 1;
      }
      // the month's one entry is on file now: its day-by-day entries go (never one a bank line is linked to)
      for (const e of old) {
        if (e.bankTxnId) { problems.push(`${e.expenseCode} is linked to a bank line, so it was kept: it is also inside the ${monthName(r.month)} total.`); continue; }
        await prisma.officeExpense.delete({ where: { id: e.id } }); folded += 1; // eslint-disable-line no-await-in-loop
      }
    }
    if (added || updated || folded) {
      await logAudit({
        userId: user ? user.id : null, action: 'Meta charges booked as expenses', entity: 'OfficeExpense', toValue: `${from} to ${end}: ${added} added, ${updated} corrected${folded ? `, ${folded} day-by-day entries folded into the monthly one` : ''}`,
      });
    }
  }
  const total = money(rows.filter((r) => r.currency === 'INR').reduce((s, r) => s + r.amount, 0));
  return {
    from, to: end, rows, total, added, updated, folded, problems, typed,
  };
}

// ---- settings and the daily pull -------------------------------------------------------------------------------------
async function settings() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  let v = {}; try { v = row ? JSON.parse(row.value) : {}; } catch (e) { v = {}; }
  return { auto: v.auto === true, since: v.since || null, lastRun: v.lastRun || null, lastResult: v.lastResult || null };
}
async function save(patch, user) {
  const value = JSON.stringify({ ...(await settings()), ...patch });
  const meta = user ? { updatedById: user.id, updatedByName: user.name || null } : {};
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value, ...meta }, update: { value, ...meta } });
  return settings();
}
async function status() {
  const acc = await accounts();
  return { ...(await settings()), whatsapp: acc.whatsapp.length, ads: !!acc.ads };
}
// Once a day: the last 7 completed days (never before the start date), so a figure Meta corrects later is corrected too.
async function runDaily() {
  const s = await settings();
  const today = todayIst();
  if (!s.auto || !s.since || s.lastRun === today) return null;
  const week = addDays(today, -7);
  const out = await pull({ from: s.since > week ? s.since : week, to: addDays(today, -1), apply: true });
  const lastResult = out.error || `${out.added} added, ${out.updated} corrected${out.problems.length ? `. ${out.problems.join(' ')}` : ''}`;
  await save({ lastRun: today, lastResult });
  return out;
}
function start() {
  const tick = () => {
    try { if (require('./sandbox').isSandbox()) return; } catch (e) { return; } // eslint-disable-line global-require
    runDaily().catch((e) => console.error('[meta-spend]', e.message)); // eslint-disable-line no-console
  };
  setTimeout(tick, 90 * 1000).unref();
  setInterval(tick, 3 * 3600000).unref();
}

module.exports = { pull, status, settings, save, runDaily, start, setFetcher, setAccounts };
