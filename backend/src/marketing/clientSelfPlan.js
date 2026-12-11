// ---------------------------------------------------------------------------
// AI MARKETING > THE CLIENT CHOOSES AND PAYS FOR ITS OWN PLAN (2026-12-08). The "Social posts" client login (the phone app, marketing/clientPhone.js) gets "My plan":
//   PLANS        the three plans and offers of the services document, exactly as Client plans has them (clientServices.js PLANS / quote()); GST 18% is added on top, as the document says.
//   FREE WEEK    one 7-day free trial per company, started by the client from its login. NO card, NO payment details, NO auto-debit: India's dark-pattern guidelines (CCPA, 30 Nov 2023)
//                name asking payment details for a free trial, and turning a trial into a paid plan without telling the person, as a "subscription trap". The client is told on day 5, on
//                day 7 and once when the week is over (a bell + phone alert to the company's client logins, sweep() below); nothing is ever charged by itself.
//   PAY          ONE payment for the months chosen (the document: "the full subscription amount upfront"), through a Razorpay payment link made with TeamLink's own Razorpay keys
//                (Administration > Integrations > Payment Gateway, the keys the CRM payment links use: crm/payLink.js razorpay()). No mandate, no auto-debit (an RBI e-mandate needs an OTP for
//                each debit above Rs 15,000 anyway). After paying, Razorpay sends the person back to /client-plan?check=1 and the server ASKS Razorpay whether the link is paid (no trust in the
//                address the browser comes back with). A paid link becomes a row of Client plans (OmniMkClientPlan, "Client app (paid online)"), so the team sees it, the delivery counters and
//                the renewal bells (planReminders.js) work as for any plan, and the Admins get a bell.
// WHO: a client login of the company with the "Approve our creative work" tick (routes/portalPlan.js); only its own company's rows; no staff names, no other company.
// SANDBOX / TESTS: no call leaves the server (a stub link is made) unless a test sets hooks.fetch.
// audit log: "Omni-Channel AI Marketing: client app ...".
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const S = require('../outreach/store');
const CS = require('./clientServices');
const { logAudit } = require('../utils/audit');

const T = 'OmniMkClientSub';
const DDL = [
  `CREATE TABLE IF NOT EXISTS "${T}" ("id" TEXT NOT NULL PRIMARY KEY, "clientId" TEXT NOT NULL, "clientName" TEXT NOT NULL DEFAULT '', "kind" TEXT NOT NULL, "plan" TEXT NOT NULL, "months" INTEGER NOT NULL DEFAULT 0, "amount" INTEGER NOT NULL DEFAULT 0, "gst" INTEGER NOT NULL DEFAULT 0, "total" INTEGER NOT NULL DEFAULT 0, "status" TEXT NOT NULL, "startDate" TEXT, "endDate" TEXT, "gstin" TEXT, "linkId" TEXT, "linkUrl" TEXT, "paymentId" TEXT, "method" TEXT, "planRowId" TEXT, "reminded" TEXT, "byUserId" TEXT, "byName" TEXT, "createdAt" DATETIME NOT NULL DEFAULT 0, "updatedAt" DATETIME NOT NULL DEFAULT 0, "paidAt" DATETIME)`,
  `CREATE INDEX IF NOT EXISTS "${T}_client" ON "${T}"("clientId", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "${T}_status" ON "${T}"("kind", "status")`,
];
let okAt = 0;
async function ensure() {
  if (okAt && Date.now() - okAt < 600000) return true;
  try { for (const sql of DDL) await S.run(sql); okAt = Date.now(); return CS.ensure(); } // eslint-disable-line no-await-in-loop
  catch (e) { console.error('[omni-mk] client app plan schema:', e.message); return false; } // eslint-disable-line no-console
}

const TRIAL_DAYS = 7;
const GST_RATE = 18;
const MONTHS = [1, 3, 6, 9, 12]; // the document's offers (1 month = no offer)
const LINK_HOURS = 48; // a payment link stays open two days
const MAX_LINKS_A_DAY = 10;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const hooks = { fetch: null, now: null }; // tests only
const nowMs = () => (hooks.now ? hooks.now() : Date.now());
const sandbox = () => require('../utils/sandbox').isSandbox() || !!process.env.TEST_MODE; // eslint-disable-line global-require
const lower = (s) => String(s || '').trim().toLowerCase();
const addDays = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
const dayWords = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const rupees = (n) => `Rs ${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// the price of a plan for some months, with GST on top: { plan, label, months, monthly, gross, offPercent, freeMonths, total (before GST), saved, gst, grand }
function priceOf(planKey, months) {
  const m = Math.round(Number(months));
  if (!MONTHS.includes(m)) return { error: 'Pick 1, 3, 6, 9 or 12 months.', status: 400 };
  const q = CS.quote(String(planKey || '').toLowerCase(), m); if (q.error) return q;
  const gst = Math.round((q.total * GST_RATE) / 100);
  return { ...q, gst, grand: q.total + gst };
}

async function companyOf(u) { return require('./clientPhone').companyOf(u); } // eslint-disable-line global-require
async function rowsOf(c) { return S.q(`SELECT * FROM "${T}" WHERE (clientId = ? OR LOWER(TRIM(clientName)) = ?) ORDER BY createdAt DESC LIMIT 60`, c.id, lower(c.name)); }

// the free week of a trial row, seen on `today` (India time): last day = start + 6; daysLeft 7 on the first day, 1 on the last, 0 after
function trialView(r, today) {
  if (!r) return null;
  const left = Math.max(0, dayDiff(r.endDate, today) + 1);
  return { plan: r.plan, label: (CS.PLANS[r.plan] || {}).label || r.plan, startDate: r.startDate, endDate: r.endDate, daysLeft: left, active: left > 0 && r.status === 'trial' };
}
// the plan running now (any plan of the company in Client plans, added by the team or paid here), or null
async function runningPlan(c, today) {
  let p = null; try { p = await CS.forClient(c.name); } catch { p = null; }
  if (!p || p.state === 'ended' || p.endDate < today) return null;
  return { key: p.key, label: p.label, months: p.months, startDate: p.startDate, endDate: p.endDate, daysLeft: Math.max(0, dayDiff(p.endDate, today)), upcoming: p.startDate > today };
}
const payOut = (r) => ({ id: r.id, plan: r.plan, label: (CS.PLANS[r.plan] || {}).label || r.plan, months: S.num(r.months), amount: S.num(r.amount), gst: S.num(r.gst), total: S.num(r.total), status: r.status,
  startDate: r.startDate || '', endDate: r.endDate || '', paidAt: r.paidAt ? S.iso(r.paidAt) : '', createdAt: S.iso(r.createdAt), url: r.status === 'created' ? (r.linkUrl || '') : '', gstin: r.gstin || '' });
async function payOn() {
  if (sandbox()) return true;
  try { return (await require('../crm/payLink').razorpay()).configured; } catch { return false; } // eslint-disable-line global-require
}

// ---- what the client's "My plan" screen shows ---------------------------------------------------------------------------------------------------------------------------
async function status(u) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  if (!(await ensure())) return { error: 'Your plan could not be opened just now. Please try again.', status: 500 };
  const now = nowMs(); const today = CS.istDay(now); const rows = await rowsOf(c);
  const trialRow = rows.find((r) => r.kind === 'trial');
  const current = await runningPlan(c, today);
  const pending = rows.find((r) => r.kind === 'payment' && r.status === 'created' && S.num(r.createdAt) > now - LINK_HOURS * 3600e3);
  const prices = {};
  Object.keys(CS.PLANS).forEach((k) => { prices[k] = {}; MONTHS.forEach((m) => { const p = priceOf(k, m); prices[k][m] = { total: p.total, gst: p.gst, grand: p.grand, gross: p.gross, saved: p.saved, offPercent: p.offPercent, freeMonths: p.freeMonths }; }); });
  return {
    company: c.name, today, trialDays: TRIAL_DAYS, gstRate: GST_RATE,
    plans: Object.values(CS.PLANS).map((p) => ({ key: p.key, label: p.label, price: p.price, suited: p.suited, quotas: p.quotas, includes: p.includes, receives: p.receives })),
    comparison: CS.COMPARISON, notIncluded: CS.NOT_INCLUDED, planNote: CS.PLAN_NOTE,
    items: CS.ITEMS.map((i) => ({ key: i.key, label: i.label })),
    offers: CS.TERMS.filter((t) => MONTHS.includes(t.months)).map((t) => ({ months: t.months, label: t.label, offPercent: t.off, freeMonths: t.months - t.pay })),
    prices, trial: trialView(trialRow, today), current,
    canStartTrial: !trialRow && !current,
    payOn: await payOn(),
    pending: pending ? payOut(pending) : null,
    payments: rows.filter((r) => r.kind === 'payment' && r.status === 'paid').map(payOut),
    terms: ['No card is needed for the free week. Nothing is charged by itself.', 'You pay once for the months you choose. There is no auto-debit.', 'Prices are before GST; GST at 18% is added.', 'Advertising budgets, LinkedIn licences and premium software are separate.'],
  };
}

// ---- the free week -------------------------------------------------------------------------------------------------------------------------------------------------------
async function startTrial(u, body = {}) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  if (!(await ensure())) return { error: 'Your free week could not be started just now. Please try again.', status: 500 };
  const plan = lower(body.plan); if (!CS.PLANS[plan]) return { error: 'Pick Basic, Growth or Premium.', status: 400 };
  const now = nowMs(); const today = CS.istDay(now); const rows = await rowsOf(c);
  const used = rows.find((r) => r.kind === 'trial');
  if (used) return { error: `Your free week was already used (${dayWords(used.startDate)} to ${dayWords(used.endDate)}). Choose a plan to go on.`, status: 409 };
  if (await runningPlan(c, today)) return { error: 'You already have a plan running, so the free week is not needed.', status: 409 };
  const id = S.newId('csub'); const end = addDays(today, TRIAL_DAYS - 1);
  await S.run(`INSERT INTO "${T}" (id, clientId, clientName, kind, plan, months, amount, gst, total, status, startDate, endDate, reminded, byUserId, byName, createdAt, updatedAt) VALUES (?,?,?,'trial',?,0,0,0,0,'trial',?,?,'[]',?,?,?,?)`,
    id, c.id, c.name, plan, today, end, u.id, S.clip(u.name, 80), now, now);
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: client app free week started', entity: T, entityId: id, toValue: `${c.name}: ${CS.PLANS[plan].label}, ${today} to ${end}` }).catch(() => null);
  await tellTeam(`Free week started: ${c.name}`, `${c.name} started a 7-day free week of the ${CS.PLANS[plan].label} plan in the client app (${dayWords(today)} to ${dayWords(end)}). Please start their work.`);
  return status(u);
}

// ---- paying ------------------------------------------------------------------------------------------------------------------------------------------------------------
async function razorpayCall(path, opts = {}) {
  const rz = await require('../crm/payLink').razorpay(); // eslint-disable-line global-require
  const f = hooks.fetch || fetch;
  const r = await f(`https://api.razorpay.com/v1/${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${rz.keyId}:${rz.secret}`).toString('base64')}` }, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.description) || `Razorpay answered ${r.status}`);
  return j;
}
async function pay(u, body = {}, req = null) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  if (!(await ensure())) return { error: 'The payment could not be started just now. Please try again.', status: 500 };
  const p = priceOf(body.plan, body.months); if (p.error) return p;
  const gstin = String(body.gstin || '').trim().toUpperCase();
  if (gstin && !GSTIN.test(gstin)) return { error: 'The GSTIN does not look right: 15 letters and numbers, for example 36ABCDE1234F1Z5. Leave it empty if you have none.', status: 400 };
  if (!(await payOn())) return { error: 'Paying in the app is not switched on yet. Your TeamLink contact will tell you how to pay.', status: 400 };
  const now = nowMs(); const rows = await rowsOf(c);
  const open = rows.find((r) => r.kind === 'payment' && r.status === 'created' && r.plan === p.plan && S.num(r.months) === p.months && S.num(r.total) === p.grand && (r.gstin || '') === gstin && S.num(r.createdAt) > now - 20 * 3600e3 && r.linkUrl);
  if (open) return { ok: true, url: open.linkUrl, id: open.id, again: true };
  if (rows.filter((r) => r.kind === 'payment' && S.num(r.createdAt) > now - 86400e3).length >= MAX_LINKS_A_DAY) return { error: 'Too many payments were started today. Please try again tomorrow, or ask your TeamLink contact.', status: 429 };
  const id = S.newId('csub');
  const base = require('../utils/offerLink').publicBase(req); // eslint-disable-line global-require
  let link;
  if (sandbox() && !hooks.fetch) link = { id: `plink_test_${crypto.randomBytes(5).toString('hex')}`, short_url: `https://rzp.io/i/test${crypto.randomBytes(4).toString('hex')}` };
  else {
    try {
      link = await razorpayCall('payment_links', { method: 'POST', body: JSON.stringify({
        amount: p.grand * 100, currency: 'INR', accept_partial: false, reference_id: id.slice(0, 40),
        description: `TeamLink AI Marketing: ${p.label} plan, ${plural(p.months, 'month')} (incl. GST ${GST_RATE}%)`.slice(0, 2048),
        customer: { name: S.clip(c.name, 100) || 'Client', ...(u.email ? { email: String(u.email) } : {}) },
        notify: { sms: false, email: false }, reminder_enable: false,
        notes: { omniMkSub: id, clientId: c.id, plan: p.plan, months: String(p.months), ...(gstin ? { gstin } : {}) },
        callback_url: `${base}/client-plan?check=1`, callback_method: 'get', expire_by: Math.floor(now / 1000) + LINK_HOURS * 3600,
      }) });
    } catch (e) { return { error: `Razorpay did not open the payment just now: ${S.clip(e.message, 160)}. Please try again.`, status: 502 }; }
    if (!link || !link.id || !link.short_url) return { error: 'Razorpay did not open the payment just now. Please try again.', status: 502 };
  }
  await S.run(`INSERT INTO "${T}" (id, clientId, clientName, kind, plan, months, amount, gst, total, status, gstin, linkId, linkUrl, byUserId, byName, createdAt, updatedAt) VALUES (?,?,?,'payment',?,?,?,?,?,'created',?,?,?,?,?,?,?)`,
    id, c.id, c.name, p.plan, p.months, p.total, p.gst, p.grand, gstin || null, link.id, link.short_url, u.id, S.clip(u.name, 80), now, now);
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: client app payment started', entity: T, entityId: id, toValue: `${c.name}: ${p.label}, ${p.months} month(s), ${rupees(p.grand)} incl. GST, ${link.id}` }).catch(() => null);
  return { ok: true, url: link.short_url, id };
}

// the day a paid plan starts: today, or the day after the free week, or the day the running plan ends (a renewal)
async function startDayFor(c, today) {
  let start = today;
  const rows = await rowsOf(c); const tr = trialView(rows.find((r) => r.kind === 'trial'), today);
  if (tr && tr.active) start = addDays(tr.endDate, 1);
  const cur = await runningPlan(c, today); if (cur && cur.endDate > start) start = cur.endDate;
  return start;
}
// a link Razorpay says is paid: once, becomes a Client plans row
async function markPaid(row, payment) {
  if (!row || row.status === 'paid') return { ok: true, already: true };
  const c = { id: row.clientId, name: row.clientName };
  const now = nowMs(); const today = CS.istDay(now);
  const start = await startDayFor(c, today);
  const end = (() => { const d = new Date(`${start}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + S.num(row.months)); return d.toISOString().slice(0, 10); })();
  const claimed = await S.run(`UPDATE "${T}" SET status = 'paid', paymentId = ?, method = ?, paidAt = ?, startDate = ?, endDate = ?, updatedAt = ? WHERE id = ? AND status = 'created'`,
    S.clip(payment && payment.id, 60) || null, S.clip(payment && payment.method, 20) || null, now, start, end, now, row.id);
  if (!Number(claimed)) return { ok: true, already: true }; // another check got there first
  const label = (CS.PLANS[row.plan] || {}).label || row.plan;
  const planId = S.newId('cpl');
  const notes = `Paid online in the client app: ${rupees(row.total)} incl. GST (${rupees(row.amount)} + GST ${rupees(row.gst)}), Razorpay ${S.clip(payment && payment.id, 60) || row.linkId}${row.gstin ? `, GSTIN ${row.gstin}` : ''}.`;
  await S.run(`INSERT INTO "OmniMkClientPlan" (id, clientName, contactName, contactPhone, industry, plan, months, startDate, pricePaid, notes, status, department, createdById, createdByName, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,'active',NULL,NULL,?,?,?)`,
    planId, row.clientName, S.clip(row.byName, 100) || null, null, null, row.plan, S.num(row.months), start, S.num(row.amount), notes, 'Client app (paid online)', now, now);
  await S.run(`UPDATE "${T}" SET planRowId = ? WHERE id = ?`, planId, row.id);
  await logAudit({ userId: row.byUserId || null, actorName: row.byName || 'Client', action: 'Omni-Channel AI Marketing: client app plan paid', entity: T, entityId: row.id, toValue: `${row.clientName}: ${label}, ${row.months} month(s) from ${start}, ${rupees(row.total)}` }).catch(() => null);
  await tellTeam(`Plan paid online: ${row.clientName}`, `${row.clientName} paid ${rupees(row.total)} (incl. GST) for the ${label} plan, ${plural(S.num(row.months), 'month')}, from ${dayWords(start)}. It is in AI Marketing > Client plans.${row.gstin ? ` GST invoice to GSTIN ${row.gstin}.` : ''}`);
  return { ok: true, planId, start, end };
}
// the client came back from Razorpay (or pressed "I have paid"): ask Razorpay about the company's open links
async function check(u) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  if (!(await ensure())) return { error: 'The payment could not be checked just now. Please try again.', status: 500 };
  const now = nowMs(); const open = (await rowsOf(c)).filter((r) => r.kind === 'payment' && r.status === 'created');
  let paid = 0; let asked = 0;
  for (const r of open) { // eslint-disable-line no-restricted-syntax
    if (sandbox() && !hooks.fetch) break;
    let j;
    try { j = await razorpayCall(`payment_links/${encodeURIComponent(r.linkId)}`); asked += 1; } catch (e) { return { error: `Razorpay could not be asked just now: ${S.clip(e.message, 160)}. Please try again in a minute.`, status: 502 }; } // eslint-disable-line no-await-in-loop
    if (j.status === 'paid') {
      const ps = Array.isArray(j.payments) ? j.payments : []; const last = ps[ps.length - 1] || {};
      const got = await markPaid(r, { id: last.payment_id || last.id || '', method: last.method || '' }); // eslint-disable-line no-await-in-loop
      if (got.ok && !got.already) paid += 1;
    } else if (['expired', 'cancelled'].includes(j.status) || S.num(r.createdAt) < now - (LINK_HOURS + 24) * 3600e3) {
      await S.run(`UPDATE "${T}" SET status = ?, updatedAt = ? WHERE id = ? AND status = 'created'`, ['expired', 'cancelled'].includes(j.status) ? j.status : 'expired', now, r.id); // eslint-disable-line no-await-in-loop
    }
  }
  const out = await status(u); if (out.error) return out;
  return { ...out, checked: { asked, paid } };
}

// ---- telling people ------------------------------------------------------------------------------------------------------------------------------------------------------
async function tellTeam(title, message) { // a bell to the active Admins (the same people planReminders.js falls back to)
  try {
    const to = await require('./planReminders').recipients({}); // eslint-disable-line global-require
    if (to.length) await require('../utils/notify').notifyUsers(to, { title, message, open: '/omni-channel-native/aimarketing/mkservices' }); // eslint-disable-line global-require
  } catch (e) { console.error('[omni-mk] client app team bell:', e.message); } // eslint-disable-line no-console
}
// the free-week reminders to the client: 3 days left (day 5), last day (day 7), and once when it is over without a plan; each once (column "reminded")
function trialReminderOf(r, today) {
  const v = trialView(r, today); if (!v) return null;
  if (v.daysLeft === 2 || v.daysLeft === 3) return { key: '5', title: `Your free week ends in ${plural(v.daysLeft, 'day')}`, message: `Your free week of the ${v.label} plan ends on ${dayWords(v.endDate)}. Choose a plan in My plan to keep your posts going. Nothing is charged by itself.` };
  if (v.daysLeft === 1) return { key: '7', title: 'Your free week ends today', message: `Today is the last day of your free week of the ${v.label} plan. Choose a plan in My plan to keep your posts going. Nothing is charged by itself.` };
  const after = dayDiff(today, v.endDate);
  if (v.daysLeft === 0 && after >= 1 && after <= 3) return { key: 'end', title: 'Your free week is over', message: `Your free week of the ${v.label} plan ended on ${dayWords(v.endDate)}. Choose a plan in My plan whenever you are ready. Nothing was charged.` };
  return null;
}
// opts: { now, announce (a test answers it), force (run in the sandbox) }
async function sweep(opts = {}) {
  const out = { trials: 0, sent: 0, skipped: 0 };
  if (!opts.force && sandbox()) return { ...out, sandbox: true };
  if (!(await ensure())) return out;
  const now = opts.now || nowMs(); const today = CS.istDay(now);
  const announce = opts.announce || require('./clientPhone').announce; // eslint-disable-line global-require
  const rows = await S.q(`SELECT * FROM "${T}" WHERE kind = 'trial' AND status = 'trial' AND endDate >= ? ORDER BY createdAt LIMIT 2000`, addDays(today, -3));
  for (const r of rows) { // eslint-disable-line no-restricted-syntax
    out.trials += 1;
    const ev = trialReminderOf(r, today); if (!ev) continue; // eslint-disable-line no-continue
    const done = S.parse(r.reminded, []) || [];
    if (done.includes(ev.key)) { out.skipped += 1; continue; } // eslint-disable-line no-continue
    if (await runningPlan({ id: r.clientId, name: r.clientName }, today)) { out.skipped += 1; continue; } // eslint-disable-line no-await-in-loop, no-continue -- already on a plan: no reminder
    await announce(r.clientId, r.clientName, ev.title, ev.message, '/client-plan'); // eslint-disable-line no-await-in-loop
    await S.run(`UPDATE "${T}" SET reminded = ?, updatedAt = ? WHERE id = ?`, JSON.stringify([...done, ev.key]), now, r.id); // eslint-disable-line no-await-in-loop
    if (ev.key === 'end') await S.run(`UPDATE "${T}" SET status = 'ended' WHERE id = ?`, r.id); // eslint-disable-line no-await-in-loop
    out.sent += 1;
  }
  return out;
}
let timer = null;
function start() {
  if (timer || sandbox()) return;
  setTimeout(() => sweep().catch(() => {}), 120 * 1000).unref();
  timer = setInterval(() => { sweep().catch(() => {}); }, 6 * 3600 * 1000); if (timer.unref) timer.unref();
}

// ---- the count box on AI Marketing > Client plans (staff, 2026-12-08) --------------------------------------------------------------------------------------------------------
// Companies on the free week now, past the free week without a plan, and the online payments of this month (onPlan: companies with a Client plans row not ended, so a
// company that paid is never counted on the free week too). Plans and logins are counted by the Client logins box (routes/portalLogins.js).
async function summary(u) {
  if (!(await ensure())) return { error: 'The counts could not be read just now.', status: 500 };
  const today = CS.istDay(nowMs()); const month = today.slice(0, 7);
  const plans = (await CS.activePlans()).filter((p) => CS.mayDept(u, p.raw.department) && p.view.endDate >= today);
  const onPlan = new Set(plans.map((p) => lower(p.view.clientName)));
  const subs = await S.q(`SELECT * FROM "${T}" ORDER BY createdAt DESC LIMIT 2000`);
  const freeNow = []; const freeOver = [];
  subs.filter((r) => r.kind === 'trial' && !onPlan.has(lower(r.clientName))).forEach((r) => {
    const v = trialView(r, today);
    if (v.active) freeNow.push({ name: r.clientName, daysLeft: v.daysLeft }); else freeOver.push({ name: r.clientName, endDate: r.endDate });
  });
  const paid = subs.filter((r) => r.kind === 'payment' && r.status === 'paid' && r.paidAt && CS.istMonth(Date.parse(S.iso(r.paidAt))) === month);
  return {
    month, onPlan: onPlan.size,
    freeWeek: { count: freeNow.length, items: freeNow.sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 20) },
    freeOver: { count: freeOver.length, items: freeOver.sort((a, b) => String(b.endDate).localeCompare(String(a.endDate))).slice(0, 20) },
    paidOnline: { count: paid.length, total: paid.reduce((n, r) => n + S.num(r.total), 0) },
  };
}

module.exports = { ensure, status, startTrial, pay, check, markPaid, sweep, start, summary, priceOf, trialView, trialReminderOf, hooks, TRIAL_DAYS, GST_RATE, MONTHS };
