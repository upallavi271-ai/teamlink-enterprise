// ---------------------------------------------------------------------------
// COMPANY CELEBRATIONS (founder 2026-12-23: "for any company celebration HR has to apply and the Super Admin has to approve").
//
//   HR raises a request (what, date, time, place, estimated budget, short notes).
//   The Super Admin may raise one too (founder 2026-12-23: "Yes, add it").
//   ONLY the real Super Admin approves or rejects, with a remark.
//   While it is still Pending, HR may change or cancel any request; a Super Admin only the ones they raised.
//
// Shown inside Employee Services > Announcements. Everybody else gets nothing: GET /access answers canSee: false and every
// other call here answers 403. Rows are never deleted.
// The one exception is GET /welcome: the festival greeting card every member of staff gets when the app opens (see FESTIVAL GREETINGS below).
// ---------------------------------------------------------------------------
const express = require('express');
const prisma = require('../db');
const { requireAuth } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { pushNotification } = require('../utils/notify');

const router = express.Router();
router.use(requireAuth);

const OPEN = '/employee-services?tab=announcements&section=celebrations';
const HR_DEPT = /^\s*(hr|human resources?)\s*$/i;

// The Internal HR logins act like a Super Admin on many screens, but for this they are HR (same reading as attendance).
const isSuperAdmin = (u) => !!u && (u.role === 'SUPER_ADMIN' || u.hrmsRole === 'SUPER_ADMIN') && !u.hrSuper;

// Who is HR: an HR role, the Internal HR logins, the HR desk, or anybody whose department is HR.
async function isHr(u) {
  if (!u || isSuperAdmin(u)) return false;
  if (u.hrSuper || u.internalHr || u.hrDesk) return true;
  if ([u.role, u.hrmsRole, u.atsRole].includes('HR')) return true;
  const own = await prisma.employee.findFirst({ where: { userId: u.id }, select: { department: true } });
  return !!own && HR_DEPT.test(own.department || '');
}

// canRaise = gets the "New" button; canChangeAll = HR, who may edit or cancel anybody's waiting request.
async function accessOf(user) {
  const canDecide = isSuperAdmin(user);
  const canChangeAll = await isHr(user);
  const canRaise = canDecide || canChangeAll;
  return { canDecide, canRaise, canChangeAll, canSee: canRaise };
}
const mayChange = async (user, row) => (await isHr(user)) || (isSuperAdmin(user) && row.requestedById === user.id);

const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); // India date
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const text = (v) => String(v === undefined || v === null ? '' : v).trim();

function readForm(body) {
  const data = { name: text(body.name), date: text(body.date), time: text(body.time) || null, place: text(body.place), notes: text(body.notes) || null };
  const budget = text(body.budget).replace(/,/g, '');
  if (!data.name) return { error: 'Enter what is being celebrated.' };
  if (data.name.length > 120) return { error: 'Keep the name within 120 letters.' };
  if (!isDay(data.date)) return { error: 'Pick the date.' };
  if (data.date < today()) return { error: 'The date cannot be in the past.' };
  if (data.time && !TIME.test(data.time)) return { error: 'Pick a proper time.' };
  if (!data.place) return { error: 'Enter the place.' };
  if (data.place.length > 200) return { error: 'Keep the place within 200 letters.' };
  if (!budget) return { error: 'Enter the estimated budget in rupees (0 if there is no cost).' };
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(budget)) return { error: 'Enter the budget as a number of rupees.' };
  if (data.notes && data.notes.length > 1000) return { error: 'Keep the notes within 1000 letters.' };
  return { data: { ...data, budget: Number(budget) } };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function when(row) {
  const [y, m, d] = row.date.split('-').map(Number);
  let at = `${d} ${MONTHS[m - 1]} ${y}`;
  if (row.time) {
    const [h, min] = row.time.split(':').map(Number);
    at += `, ${h % 12 || 12}:${String(min).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
  }
  return at;
}
const rupees = (n) => `Rs ${Number(n || 0).toLocaleString('en-IN')}`;
const line = (row) => `${row.name}: ${when(row)}, at ${row.place}. Estimated budget ${rupees(row.budget)}.`;

// In-app bell (and the phone alert that goes with it). Nobody is told about their own action. A failed note never fails the request.
async function tell(userIds, title, message, actorId) {
  await Promise.all([...new Set(userIds.filter((id) => id && id !== actorId))].map((userId) => pushNotification({ userId, title, message, open: OPEN })
    .catch((e) => console.error('[celebrations] notification failed:', e.message))));
}
async function superAdminIds() {
  const users = await prisma.user.findMany({ where: { status: 'Active', OR: [{ role: 'SUPER_ADMIN' }, { hrmsRole: 'SUPER_ADMIN' }] }, select: { id: true } });
  return users.map((u) => u.id);
}

// May this person see the section at all, and what may they do in it.
router.get('/access', async (req, res) => {
  const me = await accessOf(req.user);
  const pending = me.canSee ? await prisma.celebrationRequest.count({ where: { status: 'Pending' } }) : 0;
  res.json({ ...me, pending });
});

// ---------------------------------------------------------------------------
// FESTIVAL GREETINGS (founder 2026-12-31: the New Year greeting "for all festivals, with one common theme"; utils/festivals.js).
// The card staff see after they sign in, and the switches for it inside Employee Services > Announcements > Festival greetings.
// These routes come BEFORE the '/:id' ones below on purpose: PUT /festivals must not be read as a request id.
// ---------------------------------------------------------------------------
const festivals = require('../utils/festivals');

// What staff get when the app opens: today's greeting or nothing. Anybody signed in may ask; clients, candidates and vendors always get nothing.
// A failure here must never get in the way of opening the app, so it answers "nothing".
router.get('/welcome', async (req, res) => {
  try {
    const u = req.user || {};
    if (['CLIENT', 'CANDIDATE', 'VENDOR'].includes(u.role) || u.clientId) return res.json({ celebration: null });
    return res.json({ celebration: await festivals.welcome() });
  } catch (e) {
    console.error('[celebrations] festival greeting failed:', e.message);
    return res.json({ celebration: null });
  }
});

// The settings list of a year: every festival, its days, the switch and the wish line (HR and the Super Admin).
router.get('/festivals', async (req, res) => {
  try {
    if (!(await accessOf(req.user)).canSee) return res.status(403).json({ error: 'Festival greetings are for HR and the Super Admin.' });
    return res.json(await festivals.overview(/^\d{4}$/.test(String(req.query.year || '')) ? Number(req.query.year) : undefined));
  } catch (e) {
    console.error('[celebrations] festival list failed:', e.message);
    return res.status(500).json({ error: 'Could not load the festival greetings.' });
  }
});

// Advance on or off: also greet on the last working day before a festival.
router.put('/festivals', async (req, res) => {
  try {
    if (!(await accessOf(req.user)).canSee) return res.status(403).json({ error: 'Only HR or the Super Admin can change the festival greetings.' });
    const advance = req.body && req.body.advance;
    if (typeof advance !== 'boolean') return res.status(400).json({ error: 'Choose on or off.' });
    const settings = await festivals.loadSettings();
    if (settings.advance !== advance) {
      settings.advance = advance;
      await festivals.saveSettings(settings, req.user);
      await logAudit({ userId: req.user.id, action: `Festival greetings: "Advance" day switched ${advance ? 'ON' : 'OFF'}`, entity: 'FestivalGreeting', entityId: 'advance', fromValue: advance ? 'off' : 'on', toValue: advance ? 'on' : 'off' });
    }
    return res.json(await festivals.overview(Number(req.body.year) || undefined));
  } catch (e) {
    console.error('[celebrations] festival advance failed:', e.message);
    return res.status(500).json({ error: 'Could not save.' });
  }
});

// A festival the list knows (the built-in ones, or a holiday of the list that got its own greeting).
async function knownFestival(id) {
  if (festivals.BY_ID.has(id)) return true;
  if (!/^h-[a-z0-9-]{1,60}$/.test(id)) return false;
  const y = Number(festivals.istDay().slice(0, 4));
  for (const year of [y, y + 1, y - 1]) {
    // eslint-disable-next-line no-await-in-loop
    if ((await festivals.overview(year)).festivals.some((f) => f.id === id)) return true;
  }
  return false;
}

// One festival: { on?: true|false, wish?: 'text' (empty = the usual wish) }. Nothing is sent to anybody; the card changes for staff at their next sign-in.
router.put('/festivals/:id', async (req, res) => {
  try {
    if (!(await accessOf(req.user)).canSee) return res.status(403).json({ error: 'Only HR or the Super Admin can change the festival greetings.' });
    const id = text(req.params.id);
    if (!(await knownFestival(id))) return res.status(404).json({ error: 'Festival not found.' });
    const body = req.body || {};
    const hasOn = body.on !== undefined;
    const hasWish = body.wish !== undefined;
    if (!hasOn && !hasWish) return res.status(400).json({ error: 'Nothing to change.' });
    if (hasOn && typeof body.on !== 'boolean') return res.status(400).json({ error: 'Choose on or off.' });
    if (hasWish && body.wish !== null && typeof body.wish !== 'string') return res.status(400).json({ error: 'Write the wish as text.' });
    const wish = hasWish ? festivals.cleanWish(body.wish) : null;
    if (hasWish && body.wish && String(body.wish).replace(/\s+/g, ' ').trim().length > festivals.MAX_WISH) return res.status(400).json({ error: `Keep the wish within ${festivals.MAX_WISH} letters.` });
    const year = Number(body.year) || undefined;
    const before = (await festivals.overview(year)).festivals.find((f) => f.id === id) || (await festivals.overview()).festivals.find((f) => f.id === id);
    const settings = await festivals.loadSettings();
    const label = before ? before.name : id;
    if (hasOn) {
      const usual = festivals.BY_ID.has(id) ? festivals.BY_ID.get(id).on : true;
      if (body.on === usual) delete settings.switch[id]; else settings.switch[id] = body.on;
      if ((before ? before.on : usual) !== body.on) {
        await logAudit({ userId: req.user.id, action: `Festival greeting switched ${body.on ? 'ON' : 'OFF'}: ${label}`, entity: 'FestivalGreeting', entityId: id, fromValue: before && before.on ? 'on' : 'off', toValue: body.on ? 'on' : 'off' });
      }
    }
    if (hasWish) {
      const oldWish = before ? before.wish : '';
      if (wish) settings.wishes[id] = wish; else delete settings.wishes[id];
      const now = wish || (before ? before.defaultWish : '');
      if (now !== oldWish) await logAudit({ userId: req.user.id, action: `Festival greeting wish ${wish ? 'changed' : 'put back to the usual'}: ${label}`, entity: 'FestivalGreeting', entityId: id, fromValue: oldWish, toValue: now });
    }
    await festivals.saveSettings(settings, req.user);
    return res.json(await festivals.overview(year));
  } catch (e) {
    console.error('[celebrations] festival save failed:', e.message);
    return res.status(500).json({ error: 'Could not save.' });
  }
});

router.get('/', async (req, res) => {
  const me = await accessOf(req.user);
  if (!me.canSee) return res.status(403).json({ error: 'Celebration requests are for HR and the Super Admin.' });
  const rows = await prisma.celebrationRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 300 });
  // what waits for a decision comes first, the nearest date on top
  rows.sort((a, b) => (a.status === 'Pending' ? 0 : 1) - (b.status === 'Pending' ? 0 : 1) || (a.status === 'Pending' ? a.date.localeCompare(b.date) : 0));
  return res.json({ rows, me });
});

router.post('/', async (req, res) => {
  if (!(await accessOf(req.user)).canRaise) return res.status(403).json({ error: 'Only HR or the Super Admin can apply for a celebration.' });
  const form = readForm(req.body || {});
  if (form.error) return res.status(400).json({ error: form.error });
  // a double click must not raise the same request twice
  const same = await prisma.celebrationRequest.findFirst({ where: { status: 'Pending', name: form.data.name, date: form.data.date } });
  if (same) return res.status(409).json({ error: 'This celebration is already waiting for the Super Admin.' });
  const row = await prisma.celebrationRequest.create({ data: { ...form.data, requestedById: req.user.id, requestedBy: req.user.name } });
  await logAudit({ userId: req.user.id, action: 'Celebration request raised', entity: 'CelebrationRequest', entityId: row.id, toValue: line(row) });
  await tell(await superAdminIds(), `Celebration approval needed: ${row.name}`, `${req.user.name} is asking for your approval. ${line(row)}`, req.user.id);
  return res.status(201).json(row);
});

const DECIDED = 'This request is no longer waiting. Refresh to see where it stands.';

// Change a request that is still waiting. The Super Admin is told, so an approval is never given on old details.
router.put('/:id', async (req, res) => {
  if (!(await accessOf(req.user)).canSee) return res.status(403).json({ error: 'Only HR can change a celebration request.' });
  const before = await prisma.celebrationRequest.findUnique({ where: { id: req.params.id } });
  if (!before) return res.status(404).json({ error: 'Request not found.' });
  if (!(await mayChange(req.user, before))) return res.status(403).json({ error: 'Only HR can change a celebration request.' });
  const form = readForm(req.body || {});
  if (form.error) return res.status(400).json({ error: form.error });
  if (before.status === 'Pending' && Object.keys(form.data).every((k) => form.data[k] === before[k])) return res.json(before);
  const done = await prisma.celebrationRequest.updateMany({ where: { id: before.id, status: 'Pending' }, data: form.data });
  if (!done.count) return res.status(409).json({ error: DECIDED });
  const row = await prisma.celebrationRequest.findUnique({ where: { id: before.id } });
  await logAudit({ userId: req.user.id, action: 'Celebration request changed', entity: 'CelebrationRequest', entityId: row.id, fromValue: line(before), toValue: line(row) });
  await tell(await superAdminIds(), `Celebration request changed: ${row.name}`, `${req.user.name} changed it. It now reads: ${line(row)}`, req.user.id);
  return res.json(row);
});

router.post('/:id/cancel', async (req, res) => {
  const no = { error: 'Only HR can cancel a celebration request.' };
  if (!(await accessOf(req.user)).canSee) return res.status(403).json(no);
  const before = await prisma.celebrationRequest.findUnique({ where: { id: req.params.id } });
  if (!before) return res.status(404).json({ error: 'Request not found.' });
  if (!(await mayChange(req.user, before))) return res.status(403).json(no);
  const done = await prisma.celebrationRequest.updateMany({ where: { id: before.id, status: 'Pending' }, data: { status: 'Cancelled' } });
  if (!done.count) return res.status(409).json({ error: DECIDED });
  const row = await prisma.celebrationRequest.findUnique({ where: { id: before.id } });
  await logAudit({ userId: req.user.id, action: 'Celebration request cancelled', entity: 'CelebrationRequest', entityId: row.id, toValue: line(row) });
  await tell(await superAdminIds(), `Celebration request cancelled: ${row.name}`, `${req.user.name} cancelled it. No decision is needed.`, req.user.id);
  return res.json(row);
});

// Approve or Reject: the Super Admin only. seenAt = the request's updatedAt as it was on screen.
router.post('/:id/decide', async (req, res) => {
  if (!isSuperAdmin(req.user)) return res.status(403).json({ error: 'Only the Super Admin can approve or reject a celebration.' });
  const decision = text(req.body && req.body.decision);
  const remark = text(req.body && req.body.remark);
  if (!['Approved', 'Rejected'].includes(decision)) return res.status(400).json({ error: 'Choose Approve or Reject.' });
  if (decision === 'Rejected' && !remark) return res.status(400).json({ error: 'Write why it is rejected, so HR knows.' });
  if (remark.length > 500) return res.status(400).json({ error: 'Keep the remark within 500 letters.' });
  const before = await prisma.celebrationRequest.findUnique({ where: { id: req.params.id } });
  if (!before) return res.status(404).json({ error: 'Request not found.' });
  const seenAt = text(req.body.seenAt);
  if (before.status === 'Pending' && seenAt && seenAt !== before.updatedAt.toISOString()) {
    return res.status(409).json({ error: 'HR changed this request after you opened it. Please read it again, then decide.' });
  }
  const done = await prisma.celebrationRequest.updateMany({
    where: { id: before.id, status: 'Pending', updatedAt: before.updatedAt },
    data: { status: decision, remark: remark || null, decidedById: req.user.id, decidedBy: req.user.name, decidedAt: new Date() },
  });
  if (!done.count) return res.status(409).json({ error: DECIDED });
  const row = await prisma.celebrationRequest.findUnique({ where: { id: before.id } });
  await logAudit({ userId: req.user.id, action: `Celebration request ${decision.toLowerCase()}`, entity: 'CelebrationRequest', entityId: row.id, fromValue: 'Pending', toValue: decision, reason: remark || undefined });
  await tell([row.requestedById], `Celebration ${decision.toLowerCase()}: ${row.name}`, `${req.user.name} ${decision.toLowerCase()} it. ${line(row)}${remark ? `\nRemark: ${remark}` : ''}`, req.user.id);
  return res.json(row);
});

module.exports = router;
