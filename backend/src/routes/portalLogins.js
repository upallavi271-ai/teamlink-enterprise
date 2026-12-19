// ---------------------------------------------------------------------------
// CLIENT PORTAL LOGINS (spec B1, 2026-10-03) — mounted by routes/portal.js at
// /api/portal/logins. The Client 360 "Portal access" tab and the quarterly
// review list read and write only through here.
//
//   GET  /client/:clientId                         the tab: logins, requests, limit, rights
//   POST /client/:clientId/users                   Add user {name,email,portalPerms:[ticks] (or portalType preset),reason}
//   POST /client/:clientId/users/:userId/perms     change the ticks {portalPerms:[...]} — approver now, BDE as a request
//                                                    BDE -> a request; SA/Admin/Manager -> created
//   POST /requests/:id/approve | /reject           SA / Admin / Manager (their departments)
//   POST /client/:clientId/users/:userId/disable   BDE -> a request; approver -> switched off
//   POST /client/:clientId/users/:userId/enable | /resend | /type | /keep   approver only
//   GET  /review                                   quarterly review list + waiting requests
//   PUT  /settings                                 { maxClientLogins } — Super Admin / Admin
//   POST /candidate-requests/:id/close             Admin queue (delete-my-data etc.)
//   POST /archive-idle                             12-month idle candidate logins -> Archived
//
// WHO (utils/permissions.js 'Client Portal Logins'): view = SA, Admin,
// Manager, BDE · create (request) = SA, Admin, BDE · approve = SA, Admin,
// Manager — a Manager only for clients of their own departments. TL,
// Recruiter, HR: refused (403). Passwords are never shown, sent or logged:
// the client gets a 48-hour single-use link and chooses their own.
// ---------------------------------------------------------------------------
const express = require('express');
const prisma = require('../db');
const { requireAuth, can } = require('../middleware/auth');
const { clientWhere } = require('../utils/scope');
const { logAudit } = require('../utils/audit');
const { notifyUsers } = require('../utils/notify');
const { sendMail } = require('../utils/mailer');
const { issueSetPasswordToken, unguessablePasswordHash, appBaseUrl, SET_PASSWORD_TTL_HOURS } = require('../utils/employeeInvite');
const { departmentOk, pauseApproverIds } = require('../utils/clientLifecycle');
const T = require('../utils/clientPortalTypes');
const { portalSettings, savePortalSettings } = require('../utils/portalSettings');
const L = require('../utils/portalLogins');
const A = require('../outreach/access');
const CS = require('../marketing/clientServices');

const router = express.Router();
const wrap = (fn) => (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };
router.use(requireAuth);

const FEATURE = 'Client Portal Logins';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const norm = (e) => String(e || '').trim().toLowerCase();
const REQUEST_KINDS = ['CLIENT_LOGIN', 'CLIENT_DISABLE', 'CLIENT_PERMS'];
const SHORT_TYPE = { REVIEWER: 'Reviewer', VIEWER: 'Viewer', BILLING: 'Billing', MARKETING: 'Social posts', CUSTOM: 'Custom' };
// The display label of a login / request: Reviewer / Viewer / Billing / Custom (ticks equal a preset or not).
const typeWords = (x) => T.labelFor(x && typeof x === 'object' ? x : { portalType: x });
const PERM_HELP = 'Tick at least one thing this person may do.';
// the "Social posts" login (ticks = ONLY the creative-work tick): the phone app's client login (pages/portal/ClientPosts.jsx); it does not depend on the staffing agreement
const socialOnly = (caps) => Array.isArray(caps) && caps.length === 1 && caps[0] === 'CREATIVE';

// The ticks asked for in a request body: a list of keys (or a comma string),
// or — for an older caller — one of the three preset names. Returns { caps } or { error }.
function capsFromBody(b) {
  const given = b && (b.portalPerms !== undefined ? b.portalPerms : b.perms);
  let caps;
  if (given !== undefined && given !== null && given !== '') caps = T.normalise(given);
  else if (b && T.PRESET_CAPS[String(b.portalType || '').toUpperCase()]) caps = T.normalise(T.PRESET_CAPS[String(b.portalType).toUpperCase()]);
  else caps = [];
  if (!caps.length) return { error: PERM_HELP };
  if (T.typeFor(caps) === 'CUSTOM' && !(L.HAS_PERMS && L.HAS_REQUEST_PERMS)) {
    return { error: 'Custom ticks need a one-time system update first. Until then pick Reviewer, Viewer or Billing.' };
  }
  return { caps };
}
// What goes in the User columns for a tick set (the old portalType stays as the label).
const userTickData = (caps) => ({
  portalType: T.typeFor(caps),
  ...(L.HAS_PERMS ? { portalPerms: T.serialise(caps) } : {}),
  accountsRole: caps.includes('INVOICES') ? 'CLIENT' : 'NONE',
  accountsAccess: caps.includes('INVOICES'),
});
const requestTickData = (caps) => ({ portalType: T.typeFor(caps), ...(L.HAS_REQUEST_PERMS ? { portalPerms: T.serialise(caps) } : {}) });
const capsOfRow = (r) => T.capsOf(r) || [];
const youCan = (caps) => T.chipsOf(caps).join(', ');
const held = (u) => [u.role, u.atsRole, u.hrmsRole, u.accountsRole, ...(Object.values(u.scopeRoles || {}))].filter(Boolean);
const isAdmin = (u) => held(u).some((r) => ['SUPER_ADMIN', 'ADMIN'].includes(r));

async function baseRights(u) {
  const [view, request, approve] = await Promise.all([
    can(u, null, 'clients', FEATURE, 'view'),
    can(u, null, 'clients', FEATURE, 'create'),
    can(u, null, 'clients', FEATURE, 'approve'),
  ]);
  return { view, request, approve };
}

// db.js hides Client.marketingOnly rows from every ordinary list read; a where that names the field (any value) asks to see them
const ANY_CLIENT = { OR: [{ marketingOnly: true }, { marketingOnly: false }] };

// The client, inside this login's scope, with what they may do on it.
async function loadClient(req, res, clientId) {
  const u = req.user;
  const base = await baseRights(u);
  if (!base.view && !base.approve) { res.status(403).json({ error: 'Client logins are handled by the client manager (BDE) and the Admin.' }); return null; }
  const client = await prisma.client.findFirst({
    where: { AND: [{ id: clientId }, clientWhere(u), ANY_CLIENT] }, // ANY_CLIENT: an AI Marketing-only company (Client.marketingOnly) is reachable here too: its login is given and re-sent from AI Marketing > Client plans
    select: {
      id: true, name: true, clientType: true, ownerDepartment: true, bdeOwner: true, status: true,
      agreementStatus: true, agreementEnd: true, contactName: true, contactEmail: true,
    },
  });
  if (!client) { res.status(404).json({ error: 'Client not found, or not in your area.' }); return null; }
  if (client.clientType === 'Internal') { res.status(400).json({ error: 'TeamLink\'s own internal client has no portal.' }); return null; }
  // THE BDE'S OWN CLIENTS (user rule 2026-10-13: everything client-related except delete): the client's BDE and the BDE TL add,
  // invite, reset, disable and set the ticks of a client login DIRECTLY - no approval.
  const CL = require('../utils/clientLifecycle'); // eslint-disable-line global-require
  const bdeDirect = base.request && !base.approve && (require('../utils/scope').isBdeTl(u) || (CL.isDeskBde(u) && CL.ownsClient(u, client))); // eslint-disable-line global-require
  const approve = (base.approve && departmentOk(u, client)) || bdeDirect;
  return { client, rights: { view: base.view || approve, request: base.request && !approve, approve } };
}

const MAIL_WORDS = {
  VIEW: 'see your requirements and the candidates we send you', DECIDE: 'shortlist, hold or reject candidates', INTERVIEW: 'ask for an interview',
  FEEDBACK: 'give feedback after an interview', REQUEST: 'ask for a new requirement', AGREEMENT: 'see your agreement', INVOICES: 'see your invoices',
  CREATIVE: 'check the social media posts we make for you and approve them or ask for changes, and see your social media accounts',
};
function inviteMail({ name, company, link, expiresAt, caps, signInUrl }) {
  const when = expiresAt.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const parts = (caps || []).map((k) => MAIL_WORDS[k]).filter(Boolean);
  const what = parts.length
    ? (parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`)
    : 'see your requirements, the candidates we send you, interviews and feedback';
  // 2026-11-25: the "Social posts" login (only the creative tick) is for the phone app, so its first-time note is about posts, not candidates
  const first = socialOnly(caps)
    ? 'First time? After you sign in, the posts waiting for you are on the first page. Open one, then tap Approve — or Reject and tell us why. On your phone you can add this page to your home screen from the browser menu, so it opens like an app.'
    : ((caps || []).includes('VIEW') || !(caps || []).length
      ? 'First time? After you sign in you will see "Your requirements" and "Candidates for review" — open a candidate to see the resume and give your decision.'
      : 'First time? After you sign in, the buttons you can use are shown on the first page.');
  return [
    `Hello ${name || 'there'},`,
    '',
    `${company} has opened a client portal login for you. There you can ${what}.`,
    '',
    `Choose your own password with this link. It works once and expires on ${when} (India time):`,
    '',
    link,
    '',
    first,
    ...(signInUrl ? ['', `Next time, sign in at ${signInUrl}`] : []),
    '',
    'We never send passwords by email, WhatsApp or chat. If you did not expect this, ignore this message.',
    '',
    `— ${company}`,
  ].join('\n');
}

async function companyName() {
  const c = await prisma.company.findFirst({ select: { name: true } }).catch(() => null);
  return (c && c.name) || 'TeamLink';
}

// Issues (or re-issues) the single-use link and mails it to the login's own
// address. The link comes back to the approver ONLY if the mail did not go.
async function sendInvite(user, req) {
  const { token, expiresAt } = await issueSetPasswordToken(user.id);
  const link = `${appBaseUrl(req)}/set-password/${token}`;
  const company = await companyName();
  const r = await sendMail({
    to: user.email,
    subject: `${company} — your client portal login`,
    text: inviteMail({ name: user.name, company, link, expiresAt, caps: T.capsOf(user), signInUrl: `${appBaseUrl(req)}/login` }),
    useEmployeeFrom: false,
    fromName: '',
  }).catch((e) => ({ ok: false, error: e.message }));
  const sent = !!(r && r.ok);
  return {
    sent,
    expiresAt,
    message: sent ? `Invite sent to ${user.email}. The link works for ${SET_PASSWORD_TTL_HOURS} hours.` : `The email could not be sent (${(r && r.error) || 'mail is not set up'}). Give the client this link yourself — by email only, never WhatsApp or chat.`,
    link: sent ? null : link,
  };
}

// Every rule a NEW client login must pass. Returns an error string or null.
async function whyNot({ client, email, caps, permError, forRequest }) {
  const gate = L.agreementGate(client);
  // 2026-11-25: a "Social posts" login (the phone app's client login: ONLY the creative-work tick) is not about the staffing agreement, so it can be added whatever that agreement says; every other login still needs an Active agreement
  if (!gate.active && !socialOnly(caps)) return `Client logins open only when the agreement is Active (only a "Social posts" login can be added without it). This client's agreement: ${gate.words}.`;
  if (!caps || !caps.length) return permError || PERM_HELP;
  if (!EMAIL_RE.test(email)) return 'Enter a valid email address.';
  const [taken] = await prisma.$queryRaw`SELECT id FROM User WHERE lower(trim(email)) = ${email} LIMIT 1`;
  if (taken) return 'This email already has a TeamLink login. Each person needs their own email.';
  const dupe = await prisma.portalRequest.findFirst({ where: { kind: 'CLIENT_LOGIN', status: 'Pending', email } });
  if (dupe && forRequest) return 'A request for this email is already waiting for approval.';
  const { maxClientLogins } = await portalSettings();
  const seats = await L.seatsUsed(client.id);
  const used = seats.logins + (forRequest ? seats.pending : 0);
  if (used >= maxClientLogins) return `This company already has ${used} login${used === 1 ? '' : 's'}${forRequest && seats.pending ? ' (incl. waiting requests)' : ''} — the most allowed is ${maxClientLogins}. Switch one off first.`;
  return null;
}

async function createLogin({ client, name, email, caps, req }) {
  const user = await prisma.user.create({
    data: {
      name: String(name || email).trim().slice(0, 120),
      email,
      username: email,
      passwordHash: await unguessablePasswordHash(),
      role: 'CLIENT',
      atsRole: 'CLIENT',
      hrmsRole: 'NONE',
      // The "See invoices" tick reads invoices (accounts / Invoices / view is
      // the CLIENT role's); without it a login never reaches Accounts.
      atsAccess: true,
      hrmsAccess: false,
      clientId: client.id,
      ...userTickData(caps),
      portalReviewedAt: new Date(),
      status: 'Active',
    },
  });
  const invite = await sendInvite(user, req);
  return { user, invite };
}

// The approver's direct add: the login, the "Approved" request row that keeps the history, the audit line. Used by Add user and by "Give phone login" (AI Marketing > Client plans).
async function addDirect({ client, u, name, email, caps, reason, req }) {
  const out = await createLogin({ client, name, email, caps, req });
  await prisma.portalRequest.create({
    data: {
      kind: 'CLIENT_LOGIN', status: 'Approved', clientId: client.id, userId: out.user.id, name, email, ...requestTickData(caps), reason,
      requestedById: u.id, requestedByName: u.name, decidedById: u.id, decidedByName: u.name, decidedAt: new Date(), decisionNote: 'Added directly',
    },
  });
  await logAudit({ userId: u.id, actorName: u.name, action: `Client portal login created (${SHORT_TYPE[T.typeFor(caps)]})`, entity: 'Client', entityId: client.id, fromValue: null, toValue: `${email} · can: ${youCan(caps)} · ${out.invite.sent ? 'invite mailed' : 'invite not mailed'}` });
  return out;
}

function shapeLogin(u, gate) {
  const st = L.loginState(u);
  const flags = [];
  if (!L.isOff(u) && !gate.active && !socialOnly(T.capsOf(u))) flags.push({ key: 'agreement', label: `Agreement ${gate.words.toLowerCase()} — switch off?`, tone: 'red' });
  if (L.reviewDue(u)) flags.push({ key: 'review', label: 'Quarterly check due', tone: 'orange' });
  return {
    id: u.id, name: u.name, email: u.email, type: u.portalType || null, typeWords: typeWords(u),
    // the ticks (null = an older full-access login) and the same in short words, for the chips
    perms: T.capsOf(u), chips: T.capsOf(u) ? T.chipsOf(T.capsOf(u)) : [],
    state: st, off: L.isOff(u), lastLoginAt: u.lastLoginAt, createdAt: u.createdAt, reviewedAt: u.portalReviewedAt, flags,
  };
}
const shapeRequest = (r) => ({
  id: r.id, kind: r.kind, status: r.status, name: r.name, email: r.email, type: r.portalType, typeWords: r.portalType || r.portalPerms ? typeWords(r) : null,
  perms: T.capsOf(r), chips: T.capsOf(r) ? T.chipsOf(T.capsOf(r)) : [],
  userId: r.userId, reason: r.reason, requestedBy: r.requestedByName, createdAt: r.createdAt,
  decidedBy: r.decidedByName, decidedAt: r.decidedAt, decisionNote: r.decisionNote,
});

// ---- the tab ---------------------------------------------------------------
router.get('/client/:clientId', wrap(async (req, res) => {
  const got = await loadClient(req, res, req.params.clientId);
  if (!got) return undefined;
  const { client, rights } = got;
  const gate = L.agreementGate(client);
  const [logins, requests, settings] = await Promise.all([
    L.clientLogins(client.id),
    prisma.portalRequest.findMany({ where: { clientId: client.id, kind: { in: REQUEST_KINDS } }, orderBy: { createdAt: 'desc' }, take: 30 }),
    portalSettings(),
  ]);
  const pending = requests.filter((r) => r.status === 'Pending');
  const used = logins.filter((u) => !L.isOff(u)).length;
  const waitingAdd = pending.filter((r) => r.kind === 'CLIENT_LOGIN').length;
  return res.json({
    client: { id: client.id, name: client.name, suggestedName: client.contactName || '', suggestedEmail: client.contactEmail || '' },
    agreement: gate,
    max: settings.maxClientLogins,
    used,
    waiting: waitingAdd,
    seatsLeft: Math.max(0, settings.maxClientLogins - used - waitingAdd),
    logins: logins.map((u) => ({
      ...shapeLogin(u, gate),
      pendingDisable: pending.some((r) => r.kind === 'CLIENT_DISABLE' && r.userId === u.id),
      pendingPerms: pending.some((r) => r.kind === 'CLIENT_PERMS' && r.userId === u.id),
    })),
    requests: pending.map(shapeRequest),
    history: requests.filter((r) => r.status !== 'Pending').slice(0, 10).map(shapeRequest),
    types: T.PORTAL_TYPES.map((t) => ({ value: t, label: SHORT_TYPE[t], hint: T.PORTAL_TYPE_LABELS[t].split('— ')[1] || '', perms: T.normalise(T.PRESET_CAPS[t]) })),
    // the tick list the Add / Edit popup draws (plain words; VIEW is the base the "Do" ticks need)
    permList: T.CAPS,
    needsView: ['DECIDE', 'INTERVIEW', 'FEEDBACK'],
    canCustom: L.HAS_PERMS && L.HAS_REQUEST_PERMS,
    rights,
  });
}));

// ---- Add user: request (BDE) or create (approver) --------------------------
router.post('/client/:clientId/users', wrap(async (req, res) => {
  const got = await loadClient(req, res, req.params.clientId);
  if (!got) return undefined;
  const { client, rights } = got;
  if (!rights.request && !rights.approve) return res.status(403).json({ error: 'Only the client manager (BDE) or the Admin can add a client login.' });
  const b = req.body || {};
  const email = norm(b.email);
  const name = String(b.name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const parsed = capsFromBody(b);
  const caps = parsed.caps || [];
  const reason = String(b.reason || '').trim().slice(0, 500) || null;
  if (!name) return res.status(400).json({ error: 'Enter the person\'s name.' });
  const no = await whyNot({ client, email, caps, permError: parsed.error, forRequest: true });
  if (no) return res.status(409).json({ error: no });
  const u = req.user;

  if (rights.approve) {
    const out = await addDirect({ client, u, name, email, caps, reason, req });
    return res.status(201).json({ created: true, message: `Login added for ${name}. ${out.invite.message}`, link: out.invite.link, expiresAt: out.invite.expiresAt });
  }

  const r = await prisma.portalRequest.create({
    data: { kind: 'CLIENT_LOGIN', status: 'Pending', clientId: client.id, name, email, ...requestTickData(caps), reason, requestedById: u.id, requestedByName: u.name },
  });
  await logAudit({ userId: u.id, actorName: u.name, action: `Client portal login requested (${SHORT_TYPE[T.typeFor(caps)]})`, entity: 'Client', entityId: client.id, toValue: `${email} · can: ${youCan(caps)}` });
  const approvers = (await pauseApproverIds(client)).filter((id) => id !== u.id);
  await notifyUsers(approvers, { title: 'Client login waiting for your approval', message: `${u.name} asks for a login for ${name} (${client.name}) that can: ${youCan(caps)}.` });
  // everyone concerned with the client sees it too (pop-up + mail, utils/atsUpdates.js); never blocks the answer
  require('../utils/atsUpdates').publish({ type: 'client_login', clientId: client.id, title: `Portal login asked for ${name} (${client.name})`, summary: `Can: ${youCan(caps)}${reason ? ` · ${reason}` : ''}`, open: '/clients/portal-logins', actor: { id: u.id, name: u.name } }).catch(() => {}); // eslint-disable-line global-require
  return res.status(201).json({ requested: true, id: r.id, message: `Request sent. The Admin will approve it, then ${name} gets an invite email.` });
}));

// ---- AI Marketing > Client plans > "Client login" (2026-11-25) ---------------------------------------------------------------------------------------------------------
//   GET  /marketing-plan/:planId          the company's AI Marketing record (if any), its logins and the seats left
//   POST /marketing-plan/:planId/login    {name,email}: finds the company's AI Marketing-only record by its name (or makes one), then adds the "Social posts" login with the same rules and
//                                         the same one-time set-password link as Add user.
// Why: a client that buys ONLY digital marketing is kept in AI Marketing > Client plans (a name and a plan), but a login needs a company record (User.clientId). FOUNDER 2026-11-25: such a
// client must show ONLY in AI Marketing, never as an ATS client. So the record is flagged Client.marketingOnly (db.js leaves it out of every ATS list, count, picker and reminder), takes no
// ATS client ID, and an ATS client that happens to carry the same name is never touched (no login is put on it, no seat of it is used). Admin-level only: the people who may add a login
// directly (an Admin / approver); everyone else is told to ask.
async function planForLogin(req, res) {
  const u = req.user;
  await A.warm();
  if (!A.has('mayAiMarketing')(u)) { res.status(403).json({ error: 'Your login can look at AI Marketing but not use it to write.' }); return null; }
  const base = await baseRights(u);
  if (!base.approve) { res.status(403).json({ error: 'Only the Admin can give a client a login. Ask the Admin to press this.' }); return null; }
  await CS.ensure();
  const plan = await CS.planRow(u, req.params.planId);
  if (!plan) { res.status(404).json({ error: 'That client plan was not found.' }); return null; }
  return plan;
}
// The AI Marketing-only record that carries the plan's company name (the oldest one), inside this login's area. hidden = it exists but not in this login's area.
async function clientOfPlan(u, plan) {
  const want = String(plan.clientName || '').trim().toLowerCase();
  const rows = await prisma.$queryRaw`SELECT id FROM Client WHERE lower(trim(name)) = ${want} AND marketingOnly = 1 ORDER BY createdAt ASC`;
  if (!rows.length) return { client: null, hidden: false };
  const seen = await prisma.client.findMany({
    where: { AND: [{ id: { in: rows.map((r) => r.id) } }, clientWhere(u), { marketingOnly: true }] },
    select: { id: true, name: true, clientCode: true, ownerDepartment: true, agreementStatus: true, agreementEnd: true, contactName: true, contactEmail: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  const usable = seen.filter((c) => departmentOk(u, c))[0] || null;
  return { client: usable, hidden: !usable };
}
const HIDDEN_CLIENT = 'This client already has an AI Marketing record in another area. Ask the Admin to give the login.';

router.get('/marketing-plan/:planId', wrap(async (req, res) => {
  const plan = await planForLogin(req, res);
  if (!plan) return undefined;
  const { client, hidden } = await clientOfPlan(req.user, plan);
  if (hidden) return res.status(403).json({ error: HIDDEN_CLIENT });
  const settings = await portalSettings();
  const logins = client ? await L.clientLogins(client.id) : [];
  const waiting = client ? await prisma.portalRequest.count({ where: { clientId: client.id, kind: 'CLIENT_LOGIN', status: 'Pending' } }) : 0;
  const used = logins.filter((x) => !L.isOff(x)).length;
  const gate = L.agreementGate(client || { agreementStatus: 'DRAFT' });
  return res.json({
    company: plan.clientName,
    client: client ? { id: client.id, name: client.name } : null,
    suggestedName: plan.contactName || (client && client.contactName) || '',
    suggestedEmail: (client && client.contactEmail) || '',
    max: settings.maxClientLogins,
    used,
    seatsLeft: Math.max(0, settings.maxClientLogins - used - waiting),
    logins: logins.map((x) => shapeLogin(x, gate)),
  });
}));

router.post('/marketing-plan/:planId/login', wrap(async (req, res) => {
  const plan = await planForLogin(req, res);
  if (!plan) return undefined;
  const u = req.user;
  const b = req.body || {};
  const email = norm(b.email);
  const name = String(b.name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const caps = T.normalise(T.PRESET_CAPS.MARKETING);
  if (!name) return res.status(400).json({ error: 'Enter the person\'s name.' });
  const found = await clientOfPlan(u, plan);
  if (found.hidden) return res.status(403).json({ error: HIDDEN_CLIENT });
  // every rule of Add user (email, one login per email, seats) BEFORE a company record is made, so a refused login never leaves an empty record behind
  const no = await whyNot({ client: found.client || { id: '', agreementStatus: 'DRAFT' }, email, caps, forRequest: true });
  if (no) return res.status(409).json({ error: no });
  let client = found.client;
  let clientCreated = false;
  if (!client) {
    if (!departmentOk(u, { ownerDepartment: plan.department || null })) return res.status(403).json({ error: 'A client can be made only in your own department.' });
    // an AI Marketing-only record: hidden from ATS (marketingOnly), no ATS client ID (so the ATS numbering is not used up), no agreement
    client = await prisma.client.create({
      data: {
        name: String(plan.clientName).trim(), marketingOnly: true, ownerDepartment: plan.department || null,
        contactName: plan.contactName || name, contactPhone: plan.contactPhone || null, contactEmail: email, agreementStatus: 'DRAFT',
      },
    });
    clientCreated = true;
    // the first words of this line are what the migration 20261125160000 looks for to flag records made before the column existed: keep them
    await logAudit({ userId: u.id, actorName: u.name, action: 'Client created', entity: 'Client', entityId: client.id, toValue: 'Made from AI Marketing > Client plans for a client login (digital marketing only: not an ATS client)' });
  }
  const out = await addDirect({ client, u, name, email, caps, reason: `From AI Marketing > Client plans (${plan.clientName})`, req });
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: client login given (web and phone)', entity: 'OmniMkClientPlan', entityId: plan.id, toValue: `${plan.clientName}: ${email}${clientCreated ? ' (AI Marketing company record made)' : ''}` });
  return res.status(201).json({
    created: true, clientCreated, client: { id: client.id, name: client.name },
    message: `Client login added for ${name} (one login for the web and the phone app). ${out.invite.message}${clientCreated ? ` A company record for AI Marketing only was made for ${client.name}: it does not show in ATS Clients.` : ''}`,
    link: out.invite.link, expiresAt: out.invite.expiresAt,
  });
}));

// ---- AI Marketing > Client plans > "New sign-ups" (2026-12-19) --------------------------------------------------------------------------------------------------
//   GET  /phone-signups                   the people who signed up with their mobile number (routes/clientPhoneAuth.js) and wait: { pending, recent }
//   POST /phone-signups/:id/approve       makes the AI Marketing-only company record and the "Social posts" login (email invite as for Give login); the number or the email then signs in with a code
//   POST /phone-signups/:id/decline       { note? }  nothing is made; the number is told TeamLink could not open a login
// Admin only (the same right as the Client logins box). Nothing exists for a sign-up until an Admin approves it.
const PS = require('../utils/clientPhoneLogin');
router.get('/phone-signups', wrap(async (req, res) => {
  const base = await baseRights(req.user);
  if (!base.approve) return res.status(403).json({ error: 'Only the Admin can see the new sign-ups.' });
  return res.json(await PS.listSignups());
}));
router.post('/phone-signups/:id/approve', wrap(async (req, res) => {
  const u = req.user;
  const base = await baseRights(u);
  if (!base.approve) return res.status(403).json({ error: 'Only the Admin can approve a sign-up.' });
  const row = await PS.getSignup(req.params.id);
  if (!row) return res.status(404).json({ error: 'Sign-up not found.' });
  if (row.status !== 'Pending') return res.status(409).json({ error: `This sign-up is already ${String(row.status).toLowerCase()}.` });
  const email = norm(row.email);
  const caps = T.normalise(T.PRESET_CAPS.MARKETING);
  // every rule of Give login (a valid email nobody else has) BEFORE a company record is made, so a refusal never leaves an empty record behind
  const no = await whyNot({ client: { id: '', agreementStatus: 'DRAFT' }, email, caps, forRequest: false });
  if (no) return res.status(409).json({ error: no });
  const clash = row.mobile ? await PS.numberTaken(row.mobile) : null; // the mobile number is optional when the sign-up was verified by email
  if (clash) return res.status(409).json({ error: `This mobile number is already the contact number of ${clash.name}.` });
  // an AI Marketing-only record: hidden from ATS (marketingOnly), no ATS client ID, no agreement; the mobile number is its contact number, which is what the code sign-in looks for
  const client = await prisma.client.create({
    data: { name: String(row.business).trim(), marketingOnly: true, contactName: row.name, contactPhone: row.mobile || null, contactEmail: email, agreementStatus: 'DRAFT' },
  });
  // the first words of this line are what the migration 20261125160000 looks for to flag records made before the column existed: keep them
  await logAudit({ userId: u.id, actorName: u.name, action: 'Client created', entity: 'Client', entityId: client.id, toValue: 'Made from AI Marketing > Client plans > New sign-ups for a client login (digital marketing only: not an ATS client)' });
  const out = await addDirect({ client, u, name: row.name, email, caps, reason: `From a sign-up with a code (${row.business})`, req });
  await PS.decide(row.id, 'Approved', u, { clientId: client.id, userId: out.user.id });
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: code sign-up approved', entity: 'MkClientSignup', entityId: row.id, toValue: `${row.business}: ${email}` });
  return res.status(201).json({
    approved: true, client: { id: client.id, name: client.name },
    message: `Login opened for ${row.name} (${row.business}). They can sign in with ${row.mobile ? `the mobile number ${row.mobile} or ` : ''}the email ${email} and a code. ${out.invite.message}`,
    link: out.invite.link,
  });
}));
router.post('/phone-signups/:id/decline', wrap(async (req, res) => {
  const u = req.user;
  const base = await baseRights(u);
  if (!base.approve) return res.status(403).json({ error: 'Only the Admin can decline a sign-up.' });
  const row = await PS.getSignup(req.params.id);
  if (!row) return res.status(404).json({ error: 'Sign-up not found.' });
  if (row.status !== 'Pending') return res.status(409).json({ error: `This sign-up is already ${String(row.status).toLowerCase()}.` });
  const note = String((req.body || {}).note || '').trim().slice(0, 300);
  await PS.decide(row.id, 'Declined', u, { note });
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: code sign-up declined', entity: 'MkClientSignup', entityId: row.id, toValue: row.business, reason: note || undefined });
  return res.json({ declined: true });
}));

// ---- AI Marketing > Client plans > "Client logins" box (2026-12-08) ------------------------------------------------------------------------------------------------------
//   GET  /marketing-plans/logins          every client on a plan in this login's area: its plan state, the logins of its AI Marketing-only company record (state, last sign-in) and the counts
// Why: the logins could be seen only one client at a time (the Client login button); with many clients the team needs "how many are using it" in one place. Read only: nothing is sent
// or changed. The same people as the Client login button. A renewal is a new plan of the same name and shares the one company record, so a client and its logins are counted once.
const PLAN_RANK = { running: 0, soon: 1, overdue: 2, ended: 3 };
router.get('/marketing-plans/logins', wrap(async (req, res) => {
  const u = req.user;
  await A.warm();
  if (!A.has('mayAiMarketing')(u)) return res.status(403).json({ error: 'Your login can look at AI Marketing but not use it to write.' });
  const base = await baseRights(u);
  if (!base.approve) return res.status(403).json({ error: 'Only the Admin can see the client logins.' });
  const list = await CS.listPlans(u);
  if (list.error) return res.status(list.status || 500).json({ error: list.error });
  const byName = new Map(); // one row a client name (any letter case / spaces round it), in the order of the plans list (newest first)
  for (const p of list.items) {
    const key = String(p.clientName || '').trim().toLowerCase();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(p);
  }
  const rows = [];
  for (const plans of byName.values()) {
    const shown = plans.reduce((a, p) => ((PLAN_RANK[p.renewal] ?? 3) < (PLAN_RANK[a.renewal] ?? 3) ? p : a), plans[0]); // the most current of its plans
    const { client, hidden } = await clientOfPlan(u, shown);
    const gate = L.agreementGate(client || { agreementStatus: 'DRAFT' });
    const logins = client ? (await L.clientLogins(client.id)).map((x) => shapeLogin(x, gate)).map((x) => ({ id: x.id, name: x.name, email: x.email, state: x.state, off: x.off, lastLoginAt: x.lastLoginAt })) : [];
    const last = logins.reduce((a, x) => (x.lastLoginAt && (!a || new Date(x.lastLoginAt) > new Date(a)) ? x.lastLoginAt : a), null);
    rows.push({ planId: shown.id, clientName: shown.clientName, planLabel: shown.planLabel, renewal: shown.renewal, hidden, logins, lastLoginAt: last });
  }
  const all = rows.flatMap((r) => r.logins);
  const on = all.filter((x) => !x.off);
  return res.json({
    counts: {
      clients: rows.length,
      running: rows.filter((r) => r.renewal === 'running' || r.renewal === 'soon').length,
      withLogin: rows.filter((r) => r.logins.some((x) => !x.off)).length,
      signedIn: on.filter((x) => x.lastLoginAt).length,
      waiting: on.filter((x) => !x.lastLoginAt && x.state.key !== 'expired').length,
      expired: on.filter((x) => x.state.key === 'expired').length,
      off: all.length - on.length,
    },
    rows,
  });
}));

async function loadRequest(req, res) {
  const r = await prisma.portalRequest.findUnique({ where: { id: req.params.id } });
  if (!r || !REQUEST_KINDS.includes(r.kind)) { res.status(404).json({ error: 'Request not found.' }); return null; }
  const got = await loadClient(req, res, r.clientId);
  if (!got) return null;
  if (!got.rights.approve) { res.status(403).json({ error: 'Only the Admin (or the department Manager) can decide this.' }); return null; }
  if (r.status !== 'Pending') { res.status(409).json({ error: `This request is already ${r.status.toLowerCase()}.` }); return null; }
  return { r, ...got };
}

router.post('/requests/:id/approve', wrap(async (req, res) => {
  const got = await loadRequest(req, res);
  if (!got) return undefined;
  const { r, client } = got;
  const u = req.user;
  const decided = { decidedById: u.id, decidedByName: u.name, decidedAt: new Date() };
  if (r.kind === 'CLIENT_DISABLE') {
    const target = await prisma.user.findFirst({ where: { id: r.userId, clientId: client.id } });
    if (target) await prisma.user.update({ where: { id: target.id }, data: { status: 'Inactive', setPasswordTokenHash: null, setPasswordExpiresAt: null } });
    await prisma.portalRequest.update({ where: { id: r.id }, data: { status: 'Approved', ...decided } });
    await logAudit({ userId: u.id, actorName: u.name, action: 'Client portal login switched off (request approved)', entity: 'Client', entityId: client.id, toValue: target ? target.email : r.userId });
    await notifyUsers([r.requestedById], { title: 'Client login switched off', message: `${target ? target.name : 'The login'} (${client.name}) is switched off, as you asked.`, exceptUserId: u.id });
    return res.json({ ok: true, message: `${target ? target.name : 'The login'} is switched off.` });
  }
  if (r.kind === 'CLIENT_PERMS') {
    const target = await prisma.user.findFirst({ where: { id: r.userId, clientId: client.id, OR: [{ role: 'CLIENT' }, { atsRole: 'CLIENT' }] } });
    const asked = T.capsOf(r) || [];
    if (!target || !asked.length) return res.status(409).json({ error: 'That login or the ticks asked for are no longer there.' });
    await applyPerms({ target, caps: asked, actor: u, client, via: 'request approved' });
    await prisma.portalRequest.update({ where: { id: r.id }, data: { status: 'Approved', ...decided } });
    await notifyUsers([r.requestedById], { title: 'Client login ticks changed', message: `${target.name} (${client.name}) can now: ${youCan(asked)}.`, exceptUserId: u.id });
    return res.json({ ok: true, message: `Saved. ${target.name} can now: ${youCan(asked)}.` });
  }
  const caps = capsOfRow(r);
  const no = await whyNot({ client, email: norm(r.email), caps, forRequest: false });
  if (no) return res.status(409).json({ error: no });
  const out = await createLogin({ client, name: r.name, email: norm(r.email), caps, req });
  await prisma.portalRequest.update({ where: { id: r.id }, data: { status: 'Approved', userId: out.user.id, ...decided } });
  await logAudit({ userId: u.id, actorName: u.name, action: `Client portal login approved + created (${typeWords(r)})`, entity: 'Client', entityId: client.id, toValue: `${r.email} · can: ${youCan(caps)} · requested by ${r.requestedByName}` });
  await notifyUsers([r.requestedById], { title: 'Client login approved', message: `${r.name} (${client.name}) now has a login that can: ${youCan(caps)}. An invite email has gone to them.`, exceptUserId: u.id });
  return res.json({ ok: true, message: `Approved. ${out.invite.message}`, link: out.invite.link });
}));

router.post('/requests/:id/reject', wrap(async (req, res) => {
  const got = await loadRequest(req, res);
  if (!got) return undefined;
  const { r, client } = got;
  const u = req.user;
  const note = String((req.body && req.body.note) || '').trim().slice(0, 500);
  if (!note) return res.status(400).json({ error: 'Say why, so the BDE knows.' });
  await prisma.portalRequest.update({ where: { id: r.id }, data: { status: 'Rejected', decidedById: u.id, decidedByName: u.name, decidedAt: new Date(), decisionNote: note } });
  await logAudit({ userId: u.id, actorName: u.name, action: `Client portal request declined (${{ CLIENT_DISABLE: 'switch off', CLIENT_PERMS: 'change of ticks' }[r.kind] || 'new login'})`, entity: 'Client', entityId: client.id, toValue: note });
  await notifyUsers([r.requestedById], { title: 'Client login request declined', message: `${client.name}: ${note}`, exceptUserId: u.id });
  return res.json({ ok: true, message: 'Declined. The BDE has been told why.' });
}));

// ---- one login -------------------------------------------------------------
async function loadLogin(req, res) {
  const got = await loadClient(req, res, req.params.clientId);
  if (!got) return null;
  const target = await prisma.user.findFirst({ where: { id: req.params.userId, clientId: got.client.id, OR: [{ role: 'CLIENT' }, { atsRole: 'CLIENT' }] } });
  if (!target) { res.status(404).json({ error: 'Login not found for this client.' }); return null; }
  return { ...got, target };
}
const approverOnly = (got, res) => {
  if (got.rights.approve) return true;
  res.status(403).json({ error: 'Only the Admin (or the department Manager) can do this.' });
  return false;
};

router.post('/client/:clientId/users/:userId/disable', wrap(async (req, res) => {
  const got = await loadLogin(req, res);
  if (!got) return undefined;
  const { client, rights, target } = got;
  const u = req.user;
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
  if (L.isOff(target)) return res.status(409).json({ error: 'This login is already switched off.' });
  if (rights.approve) {
    await prisma.user.update({ where: { id: target.id }, data: { status: 'Inactive', setPasswordTokenHash: null, setPasswordExpiresAt: null } });
    await prisma.portalRequest.updateMany({ where: { kind: 'CLIENT_DISABLE', status: 'Pending', userId: target.id }, data: { status: 'Approved', decidedById: u.id, decidedByName: u.name, decidedAt: new Date() } });
    await logAudit({ userId: u.id, actorName: u.name, action: 'Client portal login switched off', entity: 'Client', entityId: client.id, toValue: target.email, reason: reason || null });
    return res.json({ ok: true, message: `${target.name} is switched off. They cannot sign in any more.` });
  }
  if (!rights.request) return res.status(403).json({ error: 'Only the client manager (BDE) or the Admin can switch a login off.' });
  if (!reason) return res.status(400).json({ error: 'Say why (for example: left the company).' });
  const dupe = await prisma.portalRequest.findFirst({ where: { kind: 'CLIENT_DISABLE', status: 'Pending', userId: target.id } });
  if (dupe) return res.status(409).json({ error: 'A switch-off request for this login is already waiting.' });
  await prisma.portalRequest.create({ data: { kind: 'CLIENT_DISABLE', status: 'Pending', clientId: client.id, userId: target.id, name: target.name, email: target.email, reason, requestedById: u.id, requestedByName: u.name } });
  await logAudit({ userId: u.id, actorName: u.name, action: 'Client portal login switch-off requested', entity: 'Client', entityId: client.id, toValue: target.email, reason });
  const approvers = (await pauseApproverIds(client)).filter((id) => id !== u.id);
  await notifyUsers(approvers, { title: 'Switch off a client login?', message: `${u.name} asks to switch off ${target.name} (${client.name}): ${reason}` });
  return res.status(201).json({ requested: true, message: 'Request sent. The Admin will switch it off.' });
}));

router.post('/client/:clientId/users/:userId/enable', wrap(async (req, res) => {
  const got = await loadLogin(req, res);
  if (!got || !approverOnly(got, res)) return undefined;
  const { client, target } = got;
  if (!L.isOff(target)) return res.status(409).json({ error: 'This login is already on.' });
  const gate = L.agreementGate(client);
  if (!gate.active && !socialOnly(T.capsOf(target))) return res.status(409).json({ error: `Client logins open only when the agreement is Active. Now: ${gate.words}.` });
  const { maxClientLogins } = await portalSettings();
  const seats = await L.seatsUsed(client.id);
  if (seats.logins >= maxClientLogins) return res.status(409).json({ error: `This company already has ${seats.logins} logins — the most allowed is ${maxClientLogins}.` });
  await prisma.user.update({ where: { id: target.id }, data: { status: 'Active', portalReviewedAt: new Date() } });
  await logAudit({ userId: req.user.id, actorName: req.user.name, action: 'Client portal login switched on again', entity: 'Client', entityId: client.id, toValue: target.email });
  return res.json({ ok: true, message: `${target.name} can sign in again.` });
}));

router.post('/client/:clientId/users/:userId/resend', wrap(async (req, res) => {
  const got = await loadLogin(req, res);
  if (!got || !approverOnly(got, res)) return undefined;
  const { client, target } = got;
  if (L.isOff(target)) return res.status(409).json({ error: 'Switch this login on first.' });
  const gate = L.agreementGate(client);
  if (!gate.active && !socialOnly(T.capsOf(target))) return res.status(409).json({ error: `The agreement is ${gate.words.toLowerCase()} — no new invite links.` });
  const invite = await sendInvite(target, req);
  await logAudit({ userId: req.user.id, actorName: req.user.name, action: 'Client portal invite link re-sent', entity: 'Client', entityId: client.id, toValue: `${target.email} · ${invite.sent ? 'mailed' : 'not mailed'}` });
  return res.json({ ok: true, message: invite.message, link: invite.link });
}));

// Writes a new tick set on a login and logs old -> new (words, not codes).
async function applyPerms({ target, caps, actor, client, via }) {
  const before = T.capsOf(target);
  await prisma.user.update({ where: { id: target.id }, data: userTickData(caps) });
  await logAudit({
    userId: actor.id, actorName: actor.name, action: `Client portal login ticks changed${via ? ` (${via})` : ''}`, entity: 'Client', entityId: client.id,
    fromValue: before ? youCan(before) || '—' : 'Full access (older login)', toValue: `${target.email} → ${youCan(caps)}`,
  });
}

// Change what a login may do. The Admin (or the department Manager) changes it
// at once; the BDE asks and the Admin approves, as for every other login change.
router.post('/client/:clientId/users/:userId/perms', wrap(async (req, res) => {
  const got = await loadLogin(req, res);
  if (!got) return undefined;
  const { client, rights, target } = got;
  const u = req.user;
  const parsed = capsFromBody(req.body || {});
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const caps = parsed.caps;
  const before = T.capsOf(target);
  if (before && before.join(',') === caps.join(',')) return res.status(409).json({ error: 'Nothing changed — these are the same ticks.' });
  if (rights.approve) {
    await applyPerms({ target, caps, actor: u, client });
    await prisma.portalRequest.updateMany({ where: { kind: 'CLIENT_PERMS', status: 'Pending', userId: target.id }, data: { status: 'Rejected', decidedById: u.id, decidedByName: u.name, decidedAt: new Date(), decisionNote: 'Replaced by a direct change' } });
    return res.json({ ok: true, message: `Saved. ${target.name} can now: ${youCan(caps)}.` });
  }
  if (!rights.request) return res.status(403).json({ error: 'Only the client manager (BDE) or the Admin can change what a login may do.' });
  const dupe = await prisma.portalRequest.findFirst({ where: { kind: 'CLIENT_PERMS', status: 'Pending', userId: target.id } });
  if (dupe) return res.status(409).json({ error: 'A change for this login is already waiting for the Admin.' });
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500) || null;
  const r = await prisma.portalRequest.create({
    data: { kind: 'CLIENT_PERMS', status: 'Pending', clientId: client.id, userId: target.id, name: target.name, email: target.email, ...requestTickData(caps), reason, requestedById: u.id, requestedByName: u.name },
  });
  await logAudit({ userId: u.id, actorName: u.name, action: 'Client portal login ticks change requested', entity: 'Client', entityId: client.id, fromValue: before ? youCan(before) : 'Full access (older login)', toValue: `${target.email} → ${youCan(caps)}` });
  const approvers = (await pauseApproverIds(client)).filter((id) => id !== u.id);
  await notifyUsers(approvers, { title: 'Change what a client login can do?', message: `${u.name} asks to change ${target.name} (${client.name}) to: ${youCan(caps)}.` });
  return res.status(201).json({ requested: true, id: r.id, message: 'Request sent. The Admin will approve the change.' });
}));

// Older callers: pick one of the three presets (same effect as ticking its boxes).
router.post('/client/:clientId/users/:userId/type', wrap(async (req, res) => {
  const got = await loadLogin(req, res);
  if (!got || !approverOnly(got, res)) return undefined;
  const { client, target } = got;
  const t = String((req.body && req.body.portalType) || '').toUpperCase();
  if (!T.PORTAL_TYPES.includes(t)) return res.status(400).json({ error: 'Choose Reviewer, Viewer, Billing or Social posts.' });
  await applyPerms({ target, caps: T.normalise(T.PRESET_CAPS[t]), actor: req.user, client, via: 'type' });
  return res.json({ ok: true, message: `${target.name} is now ${SHORT_TYPE[t]}.` });
}));

router.post('/client/:clientId/users/:userId/keep', wrap(async (req, res) => {
  const got = await loadLogin(req, res);
  if (!got || !approverOnly(got, res)) return undefined;
  const { client, target } = got;
  await prisma.user.update({ where: { id: target.id }, data: { portalReviewedAt: new Date() } });
  await logAudit({ userId: req.user.id, actorName: req.user.name, action: 'Client portal login checked — still needed', entity: 'Client', entityId: client.id, toValue: target.email });
  return res.json({ ok: true, message: `Checked. ${target.name} stays on — next check in ${L.REVIEW_EVERY_DAYS} days.` });
}));

// ---- the quarterly review list ---------------------------------------------
router.get('/review', wrap(async (req, res) => {
  const u = req.user;
  const base = await baseRights(u);
  const adminQueue = isAdmin(u) && await can(u, 'ats', 'candidates', 'Candidate Portal Invite', 'approve');
  const bdeTlView = require('../utils/scope').isBdeTl(u); // the BDE TL looks at every client login too (2026-11-03) // eslint-disable-line global-require
  if (!base.approve && !adminQueue && !bdeTlView) return res.status(403).json({ error: 'The client login review is for the Admin and Managers.' });
  const clients = base.approve || bdeTlView ? (await prisma.client.findMany({
    where: { AND: [clientWhere(u), { users: { some: { OR: [{ role: 'CLIENT' }, { atsRole: 'CLIENT' }] } } }] },
    select: { id: true, name: true, clientType: true, ownerDepartment: true, agreementStatus: true, agreementEnd: true },
  })).filter((c) => c.clientType !== 'Internal' && departmentOk(u, c)) : [];
  const byId = new Map(clients.map((c) => [c.id, c]));
  const users = clients.length ? await prisma.user.findMany({
    where: { clientId: { in: [...byId.keys()] }, OR: [{ role: 'CLIENT' }, { atsRole: 'CLIENT' }], status: { notIn: L.OFF_STATUSES } },
    select: {
      id: true, name: true, email: true, status: true, portalType: true, portalReviewedAt: true, lastLoginAt: true,
      createdAt: true, setPasswordTokenHash: true, setPasswordExpiresAt: true, passwordChangedAt: true, clientId: true,
      ...(L.HAS_PERMS ? { portalPerms: true } : {}),
    },
    orderBy: { createdAt: 'asc' },
  }) : [];
  const rows = users.map((x) => {
    const c = byId.get(x.clientId);
    return { ...shapeLogin(x, L.agreementGate(c)), client: { id: c.id, name: c.name } };
  });
  const requests = clients.length ? await prisma.portalRequest.findMany({
    where: { clientId: { in: [...byId.keys()] }, status: 'Pending', kind: { in: REQUEST_KINDS } }, orderBy: { createdAt: 'asc' },
  }) : [];
  // Requests for clients that have no login yet (a first BDE request).
  const firstRequests = base.approve ? (await prisma.portalRequest.findMany({
    where: { status: 'Pending', kind: 'CLIENT_LOGIN', clientId: { notIn: [...byId.keys()] } },
    orderBy: { createdAt: 'asc' },
  })) : [];
  let extra = [];
  if (firstRequests.length) {
    const cs = await prisma.client.findMany({ where: { AND: [{ id: { in: firstRequests.map((r) => r.clientId) } }, clientWhere(u)] }, select: { id: true, name: true, ownerDepartment: true } });
    const okIds = new Map(cs.filter((c) => departmentOk(u, c)).map((c) => [c.id, c]));
    extra = firstRequests.filter((r) => okIds.has(r.clientId)).map((r) => ({ ...shapeRequest(r), client: { id: r.clientId, name: okIds.get(r.clientId).name } }));
  }
  const candidateRequests = adminQueue ? await prisma.portalRequest.findMany({
    where: { kind: { startsWith: 'CANDIDATE_' }, status: 'Pending' }, orderBy: { createdAt: 'asc' }, take: 200,
  }) : [];
  const settings = await portalSettings();
  return res.json({
    logins: rows,
    requests: [...requests.map((r) => ({ ...shapeRequest(r), client: { id: r.clientId, name: byId.get(r.clientId).name } })), ...extra],
    candidateRequests: candidateRequests.map(shapeRequest).map((r, i) => ({ ...r, candidateId: candidateRequests[i].candidateId })),
    settings,
    rights: { approve: base.approve, adminQueue, settings: isAdmin(u) },
    reviewEveryDays: L.REVIEW_EVERY_DAYS,
  });
}));

router.put('/settings', wrap(async (req, res) => {
  const u = req.user;
  if (!isAdmin(u) || !(await can(u, null, 'clients', FEATURE, 'approve'))) return res.status(403).json({ error: 'Only the Super Admin or Admin can change this.' });
  const out = await savePortalSettings({ maxClientLogins: req.body && req.body.maxClientLogins });
  if (out.error) return res.status(400).json({ error: out.error });
  await logAudit({ userId: u.id, actorName: u.name, action: 'Client logins per company changed', entity: 'Integration', entityId: 'portal-logins', fromValue: String(out.before.maxClientLogins), toValue: String(out.settings.maxClientLogins) });
  return res.json({ ok: true, settings: out.settings, message: `Saved. Up to ${out.settings.maxClientLogins} logins per company.` });
}));

// ---- Admin queue: candidate privacy / delete-my-data requests -------------
router.post('/candidate-requests/:id/close', wrap(async (req, res) => {
  const u = req.user;
  if (!isAdmin(u) || !(await can(u, 'ats', 'candidates', 'Candidate Portal Invite', 'approve'))) return res.status(403).json({ error: 'Only the Admin handles these requests.' });
  const r = await prisma.portalRequest.findUnique({ where: { id: req.params.id } });
  if (!r || !String(r.kind).startsWith('CANDIDATE_')) return res.status(404).json({ error: 'Request not found.' });
  if (r.status !== 'Pending') return res.status(409).json({ error: `Already ${r.status.toLowerCase()}.` });
  const outcome = (req.body && req.body.outcome) === 'Declined' ? 'Declined' : 'Done';
  const note = String((req.body && req.body.note) || '').trim().slice(0, 500);
  if (!note) return res.status(400).json({ error: 'Write what was done (or why not).' });
  await prisma.portalRequest.update({ where: { id: r.id }, data: { status: outcome, decidedById: u.id, decidedByName: u.name, decidedAt: new Date(), decisionNote: note } });
  await logAudit({ userId: u.id, actorName: u.name, action: `Candidate privacy request ${outcome === 'Done' ? 'handled' : 'declined'}`, entity: 'Candidate', entityId: r.candidateId, toValue: note });
  return res.json({ ok: true, message: outcome === 'Done' ? 'Marked done.' : 'Declined.' });
}));

router.post('/archive-idle', wrap(async (req, res) => {
  const u = req.user;
  if (!isAdmin(u) || !(await can(u, 'ats', 'candidates', 'Candidate Portal Invite', 'approve'))) return res.status(403).json({ error: 'Only the Admin can do this.' });
  const out = await L.archiveIdleCandidateLogins({ userId: u.id });
  return res.json({ ...out, message: out.archived ? `${out.archived} candidate login${out.archived === 1 ? '' : 's'} archived (no sign-in for 12 months).` : 'No candidate login has been idle for 12 months.' });
}));

module.exports = router;
