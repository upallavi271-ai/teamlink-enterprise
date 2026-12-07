// ---------------------------------------------------------------------------
// CLIENT CRM ADD-ONS (founder 2026-12-01: "Build all six", after comparing the Client CRM with the staffing CRMs on the market):
//   1. contacts      every client's people with their role (decision maker, second contact, accounts, HR / hiring), what is missing
//   2. terms         fee terms per client + agreement renewal (the end date, or 12 months after the start when no end is written)
//   3. forecast      a month: joined, invoiced, collected, still to join, and the money those joinings bring (each one's own invoice, or the
//                    client's average invoice when none is raised yet); next month from the last 3 months' invoices; BDE targets
//   4. stages        a prospect's stage (Not contacted -> Contacted -> Meeting -> Proposal sent -> Won / Lost) with the lost reason
//   5. reminders     every morning each BDE gets one bell: next steps due, agreements to renew, satisfaction calls due (runDaily)
//   6. csat          30 days after a person joins, the BDE asks the client how it is going and writes a 1-5 rating
// Small per-client facts live in AppSetting like the follow-up log (utils/clientFollowLog.js): clientstage.<clientId>,
// clientcsat.<applicationId>, bdetarget.<YYYY-MM>, crmremind.<userId>.<YYYY-MM-DD>. Only what the login may see (utils/scope.js).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const SC = require('../utils/scope');
const { logAudit } = require('../utils/audit');

const CLOSED = ['CLOSED', 'CANCELLED'];
const istNow = () => new Date(Date.now() + 5.5 * 3600e3);
const istToday = () => istNow().toISOString().slice(0, 10);
const istYmd = (d) => (d ? new Date(new Date(d).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) : null);
const parse = (v) => { try { const o = JSON.parse(v); return o && typeof o === 'object' ? o : null; } catch { return null; } };
const addMonths = (ymd, n) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// The CRM's own list decides who works here (crm/service.js roleOf; founder 2026-11-14: only Super Admin / Admin and the people on the
// CRM team list, never BDEs by role): a Viewer only reads; Admin and Sales managers also set the BDE targets.
const crmRole = (user) => require('./service').roleOf(user); // eslint-disable-line global-require
const mayWorkClients = (user) => ['admin', 'tl', 'bde', 'bdeAll'].includes(crmRole(user)); // stages, satisfaction calls
const mayManage = (user) => ['admin', 'tl'].includes(crmRole(user)); // BDE targets

async function clientsInView(user, select) {
  return prisma.client.findMany({ where: { AND: [SC.clientWhere(user), { OR: [{ status: null }, { status: { not: 'Archived' } }] }, { OR: [{ clientType: null }, { clientType: { not: 'Internal' } }] }] }, select });
}
async function settingsLike(prefix) {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: prefix } }, select: { key: true, value: true } });
  return new Map(rows.map((r) => [r.key.slice(prefix.length), parse(r.value)]).filter(([, v]) => v));
}

// ---- 1. contacts -----------------------------------------------------------------------------------------------------------------------
const SLOTS = [
  ['primary', 'Decision maker', { name: 'contactName', designation: 'contactDesignation', phone: 'contactPhone', email: 'contactEmail', whatsapp: 'contactWhatsApp' }],
  ['secondary', 'Second contact', { name: 'secondaryContactName', designation: 'secondaryContactDesignation', phone: 'secondaryContactPhone', email: 'secondaryContactEmail' }],
  ['recruitment', 'HR / hiring', { name: 'recruitmentContactName', designation: 'recruitmentContactDesignation', phone: 'recruitmentContactPhone', email: 'recruitmentContactEmail' }],
  ['billing', 'Accounts / billing', { name: 'billingContactName', designation: 'billingContactDesignation', phone: 'billingContactPhone', email: 'billingContactEmail' }],
];
async function contacts(user) {
  const select = { id: true, name: true, ownerDepartment: true, bdeOwner: true, landline: true, companyEmail: true };
  SLOTS.forEach(([, , f]) => Object.values(f).forEach((k) => { select[k] = true; }));
  const list = await clientsInView(user, select);
  const more = await settingsLike('clientcontacts.');
  // ONE CONTACT LIST (founder 2026-12-07: "inka evarivi contact details leva?" - 295 people saved on the clients' Contacts were missing here):
  // the client's Contacts (utils/clientDepth.js ClientContact, what the ATS client page and the Client 360 show) is the list. A client whose
  // old four fields were never moved there still shows those fields. Each person lands in the column of their role.
  const cc = await prisma.$queryRawUnsafe('SELECT * FROM "ClientContact" ORDER BY "sortOrder", "at"').catch(() => []);
  const migrated = new Set((await prisma.$queryRawUnsafe('SELECT "clientId" FROM "ClientContactMigrated"').catch(() => [])).map((r) => r.clientId));
  const ccBy = new Map();
  cc.forEach((r) => { if (!ccBy.has(r.clientId)) ccBy.set(r.clientId, []); ccBy.get(r.clientId).push(r); });
  const ROLE_OF = Object.fromEntries(SLOTS.map(([slot, role]) => [slot, role]));
  const FIELDS_OF = Object.fromEntries(SLOTS.map(([slot, , f]) => [slot, f]));
  const fromList = (rowsOfClient) => {
    const taken = {};
    const out = [];
    const put = (slot, r) => { taken[slot] = true; out.push({ slot, role: ROLE_OF[slot], fields: FIELDS_OF[slot], contactId: r.id, contactRole: r.role, name: r.name || null, designation: r.designation || null, phone: r.phone || null, email: r.email || null, whatsapp: r.whatsapp || null }); };
    const rest = [];
    rowsOfClient.forEach((r) => { const m = /^slot:(primary|secondary|recruitment|billing)$/.exec(String(r.source || '')); if (m && !taken[m[1]]) put(m[1], r); else rest.push(r); });
    const left = [];
    rest.forEach((r) => {
      const want = r.role === 'Finance' ? 'billing' : r.role === 'HR' ? 'recruitment' : ['Principal', 'Director', 'Dean'].includes(r.role) ? 'primary' : null;
      if (want && !taken[want]) put(want, r); else left.push(r);
    });
    left.forEach((r) => {
      const slot = ['primary', 'secondary'].find((x) => !taken[x]);
      if (slot) put(slot, r);
      else out.push({ slot: `cc:${r.id}`, role: r.role || 'Contact', contactId: r.id, contactRole: r.role, name: r.name || null, designation: r.designation || null, phone: r.phone || null, email: r.email || null, whatsapp: r.whatsapp || null, extra: true });
    });
    return out;
  };
  const rows = list.map((c) => {
    const own = ccBy.get(c.id) || [];
    const useList = migrated.has(c.id) || own.length > 0;
    const fieldPeople = SLOTS.map(([slot, role, f]) => ({ slot, role, fields: f, name: c[f.name] || null, designation: c[f.designation] || null, phone: c[f.phone] || null, email: c[f.email] || null, whatsapp: f.whatsapp ? c[f.whatsapp] || null : null }))
      .filter((p) => p.name || p.phone || p.email);
    return {
      clientId: c.id, client: c.name, department: c.ownerDepartment, bde: c.bdeOwner, landline: c.landline || null, companyEmail: c.companyEmail || null,
      store: useList ? 'contacts' : 'fields',
      people: [
        ...(useList ? fromList(own) : fieldPeople),
        ...(((more.get(c.id) || {}).list) || []).map((p) => ({ ...p, slot: `more:${p.id}`, role: p.role || 'Contact', extra: true })),
      ],
    };
  });
  return { rows, slots: SLOTS.map(([slot, role, f]) => ({ slot, role, fields: f })), canEdit: mayWorkClients(user) };
}

// MORE CONTACTS PER CLIENT (the 360 research, 2026-12-02: "allow multiple contacts within one company"): beside the client's four fixed
// places (decision maker, second, HR / hiring, accounts), any number more - name, designation, department, mobile, email, primary,
// decision-maker, preferred way to reach. The same person twice at one client (same mobile or email) is refused.
const PHONE = (v) => String(v || '').replace(/\D/g, '').slice(-10);
async function saveContacts(user, clientId, list) {
  if (!mayWorkClients(user)) return { status: 403, body: { error: 'A Viewer on the CRM team list cannot change contacts.' } };
  const c = await prisma.client.findFirst({ where: { AND: [SC.clientWhere(user), { id: String(clientId || '') }] }, select: { id: true, name: true, contactPhone: true, contactEmail: true, secondaryContactPhone: true, secondaryContactEmail: true, recruitmentContactPhone: true, recruitmentContactEmail: true, billingContactPhone: true, billingContactEmail: true } });
  if (!c) return { status: 404, body: { error: 'This client is outside your area.' } };
  const clean = []; const seen = new Set([c.contactPhone, c.secondaryContactPhone, c.recruitmentContactPhone, c.billingContactPhone].map(PHONE).filter((x) => x.length === 10));
  const seenMail = new Set([c.contactEmail, c.secondaryContactEmail, c.recruitmentContactEmail, c.billingContactEmail].map((x) => String(x || '').trim().toLowerCase()).filter(Boolean));
  for (const p of (Array.isArray(list) ? list : []).slice(0, 50)) { // eslint-disable-line no-restricted-syntax
    const name = String(p.name || '').trim().slice(0, 120);
    const phone = String(p.phone || '').trim().slice(0, 30); const email = String(p.email || '').trim().toLowerCase().slice(0, 160);
    if (!name && !phone && !email) continue; // eslint-disable-line no-continue
    if (!name) return { status: 400, body: { error: 'Each contact needs a name.' } };
    if (phone && PHONE(phone).length !== 10) return { status: 400, body: { error: `${name}: the mobile number needs 10 digits.` } };
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { status: 400, body: { error: `${name}: the email does not look right.` } };
    if (phone && seen.has(PHONE(phone))) return { status: 400, body: { error: `${name}: this mobile number is already a contact of ${c.name}.` } };
    if (email && seenMail.has(email)) return { status: 400, body: { error: `${name}: this email is already a contact of ${c.name}.` } };
    if (phone) seen.add(PHONE(phone)); if (email) seenMail.add(email); // eslint-disable-line max-statements-per-line
    clean.push({ id: String(p.id || '').slice(0, 20) || require('crypto').randomBytes(5).toString('hex'), name, designation: String(p.designation || '').trim().slice(0, 120) || null, department: String(p.department || '').trim().slice(0, 80) || null, role: String(p.role || '').trim().slice(0, 60) || null, phone: phone || null, email: email || null, primary: !!p.primary, decisionMaker: !!p.decisionMaker, prefers: ['Call', 'WhatsApp', 'Email'].includes(p.prefers) ? p.prefers : null }); // eslint-disable-line global-require
  }
  const key = `clientcontacts.${c.id}`;
  const v = JSON.stringify({ list: clean, at: new Date().toISOString(), byName: user.name || null });
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: v, updatedById: user.id, updatedByName: user.name || null }, update: { value: v, updatedById: user.id, updatedByName: user.name || null } });
  await logAudit({ userId: user.id, actorName: user.name || null, action: 'Client contacts changed', entity: 'Client', entityId: c.id, toValue: `${clean.length} more contact(s)`, reason: clean.map((x) => x.name).join(', ').slice(0, 500) || null }).catch(() => {});
  return { status: 200, body: { ok: true, message: `${c.name}: ${clean.length} more contact(s) saved.`, list: clean } };
}

// ---- 2. fee terms + renewals --------------------------------------------------------------------------------------------------------
// The agreement (utils/agreement.js clause 2.1) runs 12 months from its start and RENEWS BY ITSELF for 12 months more unless a party
// gives notice 30 days before the term ends. So with no end date written, the term ends on the next yearly anniversary of the start;
// "Renews in 30 days" is the notice window - the last chance to revise the fee or terms before it rolls on. A written end date that has
// passed is Expired.
function renewalOf(c, today = istToday()) {
  const signed = ['SIGNED', 'ACTIVE', 'CONFIRMED'].includes(String(c.agreementStatus || '').toUpperCase());
  const ymdOk = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
  const start = ymdOk(String(c.agreementStart || '').slice(0, 10)) ? String(c.agreementStart).slice(0, 10) : istYmd(c.agreementActivatedAt || c.agreementSignedAt);
  let end = ymdOk(String(c.agreementEnd || '').slice(0, 10)) ? String(c.agreementEnd).slice(0, 10) : null;
  let assumed = false;
  if (!end && ymdOk(start)) {
    let e = addMonths(start, 12);
    while (e < today) e = addMonths(e, 12);
    end = e; assumed = true;
  }
  if (!signed) return { state: 'Not signed', start: start || null, end: end || null, assumed, days: null };
  if (!end) return { state: 'No dates', start: start || null, end: null, assumed, days: null };
  const days = daysBetween(today, end);
  const state = days < 0 ? 'Expired' : days <= 30 ? 'Renews in 30 days' : days <= 60 ? 'Renews in 60 days' : 'Running';
  return { state, start, end, assumed, days };
}
async function terms(user) {
  const list = await clientsInView(user, {
    id: true, name: true, ownerDepartment: true, bdeOwner: true, status: true, agreementStatus: true, agreementStart: true, agreementEnd: true, agreementActivatedAt: true, agreementSignedAt: true,
    agreementFeePercent: true, feeType: true, feeAmount: true, paymentTerms: true, paymentDue: true, guaranteePeriod: true, replacementTerms: true, invoiceTrigger: true, gstPercent: true, tdsPercent: true,
    agreementId: true, agreementSentAt: true, agreementViewedAt: true, agreementSignedBy: true, agreementSignedByTitle: true, agreementTemplate: true, clientCode: true,
  });
  const today = istToday();
  return {
    today,
    rows: list.map((c) => {
      const r = renewalOf(c, today);
      const fee = c.feeType === 'FIXED' || c.feeType === 'PER_CANDIDATE' ? `₹${Math.round(Number(c.feeAmount) || 0).toLocaleString('en-IN')} ${c.feeType === 'FIXED' ? 'fixed' : 'per person'}`
        : c.feeType === 'SLAB' ? 'Slabs' : `${Number(c.agreementFeePercent ?? 8.33)}% of yearly CTC`;
      return {
        clientId: c.id, client: c.name, department: c.ownerDepartment, bde: c.bdeOwner, inactive: c.status === 'Inactive',
        agreementRef: c.agreementId || null, sentAt: istYmd(c.agreementSentAt), viewedAt: istYmd(c.agreementViewedAt), signedAt: istYmd(c.agreementSignedAt), signedBy: c.agreementSignedBy ? [c.agreementSignedBy, c.agreementSignedByTitle].filter(Boolean).join(', ') : null, template: c.agreementTemplate || null,
        fee, feeSet: !!c.feeType, paymentDue: c.paymentDue || null, paymentTerms: c.paymentTerms || null, guarantee: c.guaranteePeriod || null,
        replacement: c.replacementTerms || null, gst: c.gstPercent, tds: c.tdsPercent, agreementStatus: c.agreementStatus, renewal: r,
      };
    }),
  };
}

// ---- 3. forecast + BDE targets ----------------------------------------------------------------------------------------------------
const monthOk = (m) => /^\d{4}-\d{2}$/.test(String(m || ''));
const joinedDay = (a) => String(a.joiningDate || '').slice(0, 10) || istYmd(a.joinedAt);
async function forecast(user, month, { clientIds, bdeNames } = {}) {
  const m = monthOk(month) ? month : istToday().slice(0, 7);
  const today = istToday();
  const { can } = require('../middleware/auth'); // eslint-disable-line global-require
  const money = await can(user, 'accounts', 'accounts', 'Invoices', 'view');
  // the page sends the clients in view (its filters) and the BDE name each one shows under; only clients this login may see count
  const only = Array.isArray(clientIds) ? new Set(clientIds.map(String)) : null;
  const shown = bdeNames && typeof bdeNames === 'object' ? bdeNames : {};
  const clients = (await clientsInView(user, { id: true, bdeOwner: true })).filter((c) => !only || only.has(c.id));
  const bdeOf = new Map(clients.map((c) => [c.id, String(shown[c.id] || c.bdeOwner || 'No BDE yet').slice(0, 120)]));
  const ids = clients.map((c) => c.id);
  const leftOut = await require('../utils/joinedRule').excludedIds(); // eslint-disable-line global-require
  const apps = await prisma.application.findMany({
    where: { AND: [SC.applicationWhere(user), { stage: { in: ['JOINED', 'HIRED', 'OFFER_ACCEPTED', 'SELECTED'] } }, { requirement: { clientId: { in: ids } } }] },
    select: { id: true, stage: true, joiningDate: true, joinedAt: true, offeredCtc: true, candidateId: true, candidate: { select: { name: true } }, requirement: { select: { clientId: true, title: true, client: { select: { name: true } } } } },
  });
  // what one joining brings, per client: the average of its invoices (amount before GST), else the average of all invoices
  const inv = money ? await prisma.invoice.findMany({ where: { AND: [SC.invoiceWhere(user), { clientId: { in: ids } }, { status: { not: 'Cancelled' } }] }, select: { id: true, invoiceNumber: true, clientId: true, candidateId: true, amount: true, offeredCtc: true, invoiceDate: true, receivedAmount: true, paidDate: true, client: { select: { name: true } }, candidate: { select: { name: true } } } }) : [];
  const per = new Map(); let allSum = 0;
  inv.forEach((i) => { const o = per.get(i.clientId) || { n: 0, sum: 0 }; o.n += 1; o.sum += Number(i.amount) || 0; per.set(i.clientId, o); allSum += Number(i.amount) || 0; });
  const avgAll = inv.length ? allSum / inv.length : 0;
  const estOf = (clientId) => { const o = per.get(clientId); return o && o.n ? o.sum / o.n : avgAll; };
  const billOf = new Map(); inv.forEach((i) => { if (i.candidateId && i.clientId) { const k = `${i.clientId}|${i.candidateId}`; billOf.set(k, (billOf.get(k) || 0) + (Number(i.amount) || 0)); } });

  const by = new Map();
  const row = (k) => { if (!by.has(k)) by.set(k, { bde: k, joined: 0, toJoin: 0, invoiced: 0, collected: 0, expected: 0 }); return by.get(k); };
  const joinedList = []; const toJoinList = [];
  apps.forEach((a) => {
    const d = joinedDay(a); const bde = bdeOf.get(a.requirement.clientId) || 'No BDE yet';
    if (['JOINED', 'HIRED'].includes(a.stage)) {
      if (leftOut.has(a.id) || !d || d.slice(0, 7) !== m) return;
      row(bde).joined += 1;
      const bill = billOf.get(`${a.requirement.clientId}|${a.candidateId}`);
      const est = bill != null ? bill : estOf(a.requirement.clientId);
      row(bde).expected += est;
      joinedList.push({ id: a.id, candidateId: a.candidateId, candidate: a.candidate.name, client: a.requirement.client.name, clientId: a.requirement.clientId, on: d, bde, invoiced: bill != null, estimate: Math.round(est) });
    } else if (d && d.slice(0, 7) === m && d >= today) {
      row(bde).toJoin += 1; const est = estOf(a.requirement.clientId); row(bde).expected += est;
      toJoinList.push({ id: a.id, candidateId: a.candidateId, candidate: a.candidate.name, client: a.requirement.client.name, clientId: a.requirement.clientId, on: d, bde, stage: a.stage, estimate: Math.round(est) });
    }
  });
  // the invoices of the month and the payments of the month, so each number opens its own rows
  const invoicedList = []; const paidList = [];
  inv.forEach((i) => {
    const bde = bdeOf.get(i.clientId) || 'No BDE yet';
    const base = { id: i.id, number: i.invoiceNumber, client: i.client ? i.client.name : '', clientId: i.clientId, candidate: i.candidate ? i.candidate.name : null, candidateId: i.candidateId, bde };
    if (String(i.invoiceDate || '').slice(0, 7) === m) { row(bde).invoiced += Number(i.amount) || 0; invoicedList.push({ ...base, on: String(i.invoiceDate).slice(0, 10), amount: Math.round(Number(i.amount) || 0) }); }
    if (String(i.paidDate || '').slice(0, 7) === m) { row(bde).collected += Number(i.receivedAmount) || 0; paidList.push({ ...base, on: String(i.paidDate).slice(0, 10), amount: Math.round(Number(i.receivedAmount) || 0) }); }
  });
  // next month: the average invoiced over the last three full months
  const last3 = [1, 2, 3].map((k) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 7); });
  const runRate = inv.filter((i) => last3.includes(String(i.invoiceDate || '').slice(0, 7))).reduce((s, i) => s + (Number(i.amount) || 0), 0) / 3;
  const targets = (await prisma.appSetting.findUnique({ where: { key: `bdetarget.${m}` } }).then((r) => (r ? parse(r.value) : null)).catch(() => null)) || {};
  Object.keys(targets).forEach((k) => row(k));
  const rows = [...by.values()].map((r) => ({ ...r, invoiced: Math.round(r.invoiced), collected: Math.round(r.collected), expected: Math.round(r.expected), target: targets[r.bde] || null }))
    .sort((a, b) => b.expected - a.expected || b.joined - a.joined);
  const sum = (k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const tsum = (k) => rows.reduce((s, r) => s + (Number(r.target && r.target[k]) || 0), 0);
  return {
    month: m, money, canSetTargets: mayManage(user), estimatePerJoining: Math.round(avgAll),
    totals: { joined: sum('joined'), toJoin: sum('toJoin'), invoiced: sum('invoiced'), collected: sum('collected'), expected: sum('expected'), targetJoinings: tsum('joinings'), targetRevenue: tsum('revenue'), nextMonth: Math.round(runRate), last3 },
    rows: money ? rows : rows.map((r) => ({ ...r, invoiced: null, collected: null, expected: null })),
    joinedList: joinedList.sort((a, b) => b.on.localeCompare(a.on)), toJoinList: toJoinList.sort((a, b) => a.on.localeCompare(b.on)),
    invoicedList: money ? invoicedList.sort((a, b) => b.on.localeCompare(a.on)) : [], paidList: money ? paidList.sort((a, b) => b.on.localeCompare(a.on)) : [],
  };
}
async function setTargets(user, { month, targets } = {}) {
  if (!mayManage(user)) return { status: 403, body: { error: 'BDE targets are set by an Admin or a Sales manager of the CRM.' } };
  if (!monthOk(month)) return { status: 400, body: { error: 'Pick the month.' } };
  const clean = {};
  Object.entries(targets || {}).forEach(([bde, t]) => {
    const j = Math.max(0, Math.round(Number(t && t.joinings) || 0)); const r = Math.max(0, Math.round(Number(t && t.revenue) || 0));
    if (String(bde).trim() && (j || r)) clean[String(bde).trim().slice(0, 120)] = { joinings: j, revenue: r };
  });
  const key = `bdetarget.${month}`;
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: JSON.stringify(clean), updatedById: user.id, updatedByName: user.name || null }, update: { value: JSON.stringify(clean), updatedById: user.id, updatedByName: user.name || null } });
  await logAudit({ userId: user.id, actorName: user.name || null, action: 'BDE targets set', entity: 'AppSetting', entityId: key, toValue: JSON.stringify(clean).slice(0, 900) }).catch(() => {});
  return { status: 200, body: { ok: true, message: `Targets saved for ${month}.` } };
}

// ---- 4. prospect stages -----------------------------------------------------------------------------------------------------------
const STAGES = ['Not contacted', 'Contacted', 'Meeting', 'Proposal sent', 'Won', 'Lost'];
const LOST_REASONS = ['No requirement now', 'Went with another agency', 'Fee too high', 'No response', 'Hiring on their own', 'Not a fit for us', 'Other'];
async function stages(user) {
  const list = await clientsInView(user, { id: true });
  const ids = new Set(list.map((c) => c.id));
  const all = await settingsLike('clientstage.');
  const rows = {};
  all.forEach((v, id) => { if (ids.has(id)) rows[id] = v; });
  return { stages: STAGES, lostReasons: LOST_REASONS, rows, canEdit: mayWorkClients(user) };
}
async function setStage(user, { clientId, stage, lostReason, note } = {}) {
  if (!mayWorkClients(user)) return { status: 403, body: { error: 'A Viewer on the CRM team list cannot move prospects.' } };
  if (!STAGES.includes(stage)) return { status: 400, body: { error: 'Pick a stage.' } };
  const c = await prisma.client.findFirst({ where: { AND: [SC.clientWhere(user), { id: String(clientId || '') }] }, select: { id: true, name: true } });
  if (!c) return { status: 404, body: { error: 'This client is outside your area.' } };
  if (stage === 'Lost' && !LOST_REASONS.includes(lostReason)) return { status: 400, body: { error: 'Say why it was lost.' } };
  const key = `clientstage.${c.id}`;
  const before = await prisma.appSetting.findUnique({ where: { key } }).then((r) => (r ? parse(r.value) : null)).catch(() => null);
  const v = { stage, lostReason: stage === 'Lost' ? lostReason : null, note: String(note || '').trim().slice(0, 500) || null, at: new Date().toISOString(), byName: user.name || null, history: [...((before && before.history) || []), ...(before ? [{ stage: before.stage, at: before.at, byName: before.byName }] : [])].slice(-20) };
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: JSON.stringify(v), updatedById: user.id, updatedByName: user.name || null }, update: { value: JSON.stringify(v), updatedById: user.id, updatedByName: user.name || null } });
  await logAudit({ userId: user.id, actorName: user.name || null, action: 'Prospect stage changed', entity: 'Client', entityId: c.id, fromValue: before ? before.stage : 'Not contacted', toValue: stage, reason: [v.lostReason, v.note].filter(Boolean).join(' - ') || null }).catch(() => {});
  return { status: 200, body: { ok: true, message: `${c.name}: ${stage}${v.lostReason ? ` (${v.lostReason})` : ''}.`, row: v } };
}

// ---- 6. satisfaction 30 days after joining -----------------------------------------------------------------------------------------
async function csat(user) {
  const today = istToday();
  const from = addMonths(today, -4);
  const clients = await clientsInView(user, { id: true, name: true, bdeOwner: true, contactName: true, contactPhone: true, contactWhatsApp: true, recruitmentContactName: true, recruitmentContactPhone: true });
  const cmap = new Map(clients.map((c) => [c.id, c]));
  const leftOut = await require('../utils/joinedRule').excludedIds(); // eslint-disable-line global-require
  const apps = await prisma.application.findMany({
    where: { AND: [SC.applicationWhere(user), { stage: { in: ['JOINED', 'HIRED'] } }, { requirement: { clientId: { in: [...cmap.keys()] } } }] },
    select: { id: true, joiningDate: true, joinedAt: true, candidateId: true, candidate: { select: { name: true } }, requirement: { select: { clientId: true, title: true } } },
  });
  const done = await settingsLike('clientcsat.');
  const due = []; const answered = [];
  apps.forEach((a) => {
    if (leftOut.has(a.id)) return;
    const d = joinedDay(a); const c = cmap.get(a.requirement.clientId);
    const base = { applicationId: a.id, candidateId: a.candidateId, candidate: a.candidate.name, job: a.requirement.title, clientId: c.id, client: c.name, bde: c.bdeOwner || null, joinedOn: d };
    const v = done.get(a.id);
    if (v) { answered.push({ ...base, ...v }); return; }
    if (!d || d > addMonths(today, 0) || daysBetween(d, today) < 30 || d < from) return;
    const person = c.recruitmentContactName ? { name: c.recruitmentContactName, phone: c.recruitmentContactPhone } : { name: c.contactName, phone: c.contactWhatsApp || c.contactPhone };
    due.push({ ...base, daysSince: daysBetween(d, today), contact: person.name || null, phone: person.phone || null });
  });
  const byClient = new Map();
  answered.forEach((x) => { const o = byClient.get(x.clientId) || { clientId: x.clientId, client: x.client, n: 0, sum: 0, low: 0 }; o.n += 1; o.sum += x.rating; if (x.rating <= 2) o.low += 1; byClient.set(x.clientId, o); });
  return {
    canEdit: mayWorkClients(user),
    due: due.sort((a, b) => b.daysSince - a.daysSince),
    answered: answered.sort((a, b) => String(b.at).localeCompare(String(a.at))),
    clients: [...byClient.values()].map((o) => ({ ...o, avg: Math.round((o.sum / o.n) * 10) / 10 })).sort((a, b) => a.avg - b.avg),
    average: answered.length ? Math.round((answered.reduce((s, x) => s + x.rating, 0) / answered.length) * 10) / 10 : null,
  };
}
async function recordCsat(user, { applicationId, rating, stillWorking, comment } = {}) {
  if (!mayWorkClients(user)) return { status: 403, body: { error: 'A Viewer on the CRM team list cannot record the client\'s answer.' } };
  const r = Math.round(Number(rating));
  if (!(r >= 1 && r <= 5)) return { status: 400, body: { error: 'Pick a rating from 1 to 5.' } };
  const a = await prisma.application.findFirst({ where: { AND: [SC.applicationWhere(user), { id: String(applicationId || '') }] }, select: { id: true, candidate: { select: { name: true } }, requirement: { select: { clientId: true, client: { select: { name: true } } } } } });
  if (!a) return { status: 404, body: { error: 'This joining is outside your area.' } };
  const v = { rating: r, stillWorking: stillWorking === false || stillWorking === 'No' ? 'No' : 'Yes', comment: String(comment || '').trim().slice(0, 1000) || null, at: new Date().toISOString(), byName: user.name || null };
  const key = `clientcsat.${a.id}`;
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: JSON.stringify(v), updatedById: user.id, updatedByName: user.name || null }, update: { value: JSON.stringify(v), updatedById: user.id, updatedByName: user.name || null } });
  await logAudit({ userId: user.id, actorName: user.name || null, action: 'Client satisfaction recorded', entity: 'Application', entityId: a.id, toValue: `${r}/5`, reason: v.comment }).catch(() => {});
  // the client's follow-up log gets the line too, so the client's history shows the call (utils/clientFollowLog.js)
  const line = `Satisfaction call about ${a.candidate.name}: ${r}/5${v.stillWorking === 'No' ? ', no longer working there' : ''}${v.comment ? ` - ${v.comment}` : ''}`;
  await require('../utils/clientFollowLog').add(user, { clientId: a.requirement.clientId, note: line }).catch(() => null); // eslint-disable-line global-require
  return { status: 200, body: { ok: true, message: `${a.requirement.client.name}: ${r}/5 saved for ${a.candidate.name}.` } };
}

// ---- 5. the morning reminder ---------------------------------------------------------------------------------------------------------
// Once a day after 9:30 IST: one bell for each login that may open the CRM (Admins and the CRM team list - never a BDE by role, the
// founder's rule 2026-11-14) with what is due in the clients that login sees:
// agreements to renew within 30 days or expired, satisfaction calls due, new clients nobody has contacted yet (no prospect stage). Never twice the same day (crmremind.<userId>.<day>).
async function runDaily({ force = false } = {}) {
  const now = istNow(); const today = istToday();
  if (!force && (now.getUTCHours() < 9 || (now.getUTCHours() === 9 && now.getUTCMinutes() < 30))) return 0;
  const { pushNotification } = require('../utils/notify'); // eslint-disable-line global-require
  const users = await prisma.user.findMany({ where: { status: 'Active' }, select: { id: true, name: true, role: true, atsRole: true, atsDepartment: true, atsScopeDepartments: true } }).catch(() => []);
  await require('./settings').load().catch(() => null); // eslint-disable-line global-require
  const bdeUsers = users.filter((u) => crmRole(u));
  let sent = 0;
  for (const u of bdeUsers) { // eslint-disable-line no-restricted-syntax
    const key = `crmremind.${u.id}.${today}`;
    if (await prisma.appSetting.findUnique({ where: { key } }).catch(() => null)) continue; // eslint-disable-line no-await-in-loop
    let user = u;
    try { user = await require('../utils/identity').resolveIdentity(u.id); } catch { /* fall back to the row */ } // eslint-disable-line global-require, no-await-in-loop
    if (!user) continue;
    const parts = [];
    try {
      const t = await terms(user); // eslint-disable-line no-await-in-loop
      const renew = t.rows.filter((r) => !r.inactive && ['Expired', 'Renews in 30 days'].includes(r.renewal.state));
      if (renew.length) parts.push(`${renew.length} agreement(s) renewing within 30 days or expired (${renew.slice(0, 3).map((r) => r.client).join(', ')}${renew.length > 3 ? '…' : ''})`);
      const s = await csat(user); // eslint-disable-line no-await-in-loop
      if (s.due.length) parts.push(`${s.due.length} satisfaction call(s) due`);
      const st = await stages(user); // eslint-disable-line no-await-in-loop
      const fresh = await prisma.client.count({ where: { AND: [SC.clientWhere(user), { OR: [{ status: null }, { status: 'Active' }] }, { requirements: { none: {} } }, { agreementStatus: { not: 'ACTIVE' } }, { id: { notIn: Object.keys(st.rows) } }] } }); // eslint-disable-line no-await-in-loop
      if (fresh) parts.push(`${fresh} new client(s) not contacted yet`);
    } catch { /* one login's numbers failing must not stop the others */ }
    await prisma.appSetting.create({ data: { key, value: JSON.stringify({ at: new Date().toISOString(), parts }) } }).catch(() => {}); // eslint-disable-line no-await-in-loop
    if (!parts.length) continue;
    await pushNotification({ userId: u.id, title: 'Client CRM: today\'s client work', message: parts.join(' · '), open: '/crm/staffing/followups' }).catch(() => {}); // eslint-disable-line no-await-in-loop
    sent += 1;
  }
  return sent;
}

module.exports = { contacts, saveContacts, terms, renewalOf, forecast, setTargets, stages, setStage, csat, recordCsat, runDaily, STAGES, LOST_REASONS };
