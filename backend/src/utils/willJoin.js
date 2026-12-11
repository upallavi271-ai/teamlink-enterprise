// ---------------------------------------------------------------------------
// WILL JOIN (founder 2026-12-10): after a candidate is Selected they say "I will join on this day", or "I will join" with no day yet. The
// recruiter or the team lead types it on the dashboard's Will join list (atsHome.js), kept on the application:
//   joiningStatus 'Will Join' + joiningDate 'YYYY-MM-DD'   the day they said
//   joiningStatus 'Will Join' + joiningDate null           will join, date not fixed
// It is only what the candidate said. No message or reminder goes to the candidate (clientTrack.js and scheduledReminders.js leave 'Will Join'
// out), and the BDE TL still fixes the joining ("Joining Scheduled") and marks Joined.
// ---------------------------------------------------------------------------
// THE STATUS (founder 2026-12-11: "status ani oka column ... date fixed, date not fixed, not interested to join; date fix ayithe date, not
// interested ayithe reason"): the third answer is
//   joiningStatus 'Not Interested', no date           does not want to join; the reason in AppSetting 'willjoin.no.<applicationId>'
// The step stays Selected: past the client a drop is the BDE TL's, who is told at once. Picking another status takes it back.
const WILL_JOIN = 'Will Join';
const NOT_INTERESTED = 'Not Interested';
const NO_KEY = (id) => `willjoin.no.${id}`;
// why the date is not fixed yet (founder 2026-12-11: "date not fixed lo reason box kuda ivvu"); may be left empty
const OPEN_KEY = (id) => `willjoin.open.${id}`;
const STAGES = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'];
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const dayOf = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '').trim()); return m && +m[1] >= 2015 && +m[1] <= 2100 ? m[0] : null; };

// Selected, not joined, and not said no.
function canBe(a) {
  if (!a || !STAGES.includes(a.stage) || a.rollStatus === 'Dropped') return false;
  return !require('./joining').didNotJoin(a); // eslint-disable-line global-require
}
// Entered as Will join (a past day stays, shown as "date passed"), or a joining already fixed for today or later.
function isWillJoin(a, today = istToday()) {
  if (!canBe(a)) return false;
  if (a.joiningStatus === WILL_JOIN) return true;
  const d = dayOf(a.joiningDate);
  return !!d && d >= today;
}

const saidNo = (a) => canBe(a) && a.joiningStatus === NOT_INTERESTED;
// applicationId -> { reason, by, at } of the people who said no
async function reasonsOf(prisma, ids, keyOf = NO_KEY) {
  const out = new Map();
  if (!ids.length) return out;
  const rows = await prisma.appSetting.findMany({ where: { key: { in: ids.map(keyOf) } }, select: { key: true, value: true } }).catch(() => []);
  rows.forEach((r) => { try { out.set(r.key.slice(keyOf('').length), JSON.parse(r.value)); } catch { /* bad row */ } });
  return out;
}

// Recruiters and team leads (and the logins above them) who may change candidates or joinings. Never the BDE team.
async function mayEnter(user) {
  if (!user) return false;
  const S = require('./scope'); // eslint-disable-line global-require
  const role = S.atsScopeOf(user).atsRole;
  if (role === 'BDE' || (role === 'TL' && S.isBdeTl(user))) return false;
  const P = require('./permissions'); // eslint-disable-line global-require
  return (await P.can(user, 'ats', 'candidates', 'Applications', 'edit')) || (await P.can(user, 'ats', 'interviews', 'Joining', 'edit'));
}

const words = (status, date) => (status === NOT_INTERESTED ? 'Not interested to join' : status === WILL_JOIN ? (date ? `Will join on ${date}` : 'Will join, date not fixed') : date ? `${status || 'Joining date'} ${date}` : '');

// the team lead, the recruiter, the client's BDE and the BDE TL know at once (inside TeamLink only)
async function tellNo(app, reason, user) {
  const r = app.requirement || {};
  const CB = require('./clientBdes'); // eslint-disable-line global-require
  const ids = [...(await CB.withClientBdes([r.tlId, r.bdeId, r.recruiterId, app.ownerRecruiterId], r)), ...(r.internal ? [] : await CB.bdeTlIds())];
  await require('./notify').notifyUsers([...new Set(ids)], { // eslint-disable-line global-require
    title: `🔴 Not interested to join: ${app.candidate ? app.candidate.name : 'a selected candidate'}`,
    message: `${r.title || ''}${r.internal ? ' — TeamLink' : r.client ? ` — ${r.client.name}` : ''}. ${reason}`,
    exceptUserId: user.id,
  });
}

// body: { date: 'YYYY-MM-DD' } | { notFixed: true, reason? } | { notInterested: true, reason } | { clear: true }
async function save(app, body, user) {
  if (!STAGES.includes(app.stage)) return { status: 409, error: 'Will join is entered once the candidate is Selected, until they join.' };
  if (!canBe(app)) return { status: 409, error: 'This candidate is marked as not joining.' };
  const today = istToday();
  const had = dayOf(app.joiningDate);
  if (app.joiningStatus === 'Joining Scheduled' && had && had >= today) return { status: 409, error: `The joining is already fixed for ${had}. It is changed in the Joining screen.` };
  let data;
  let reason = '';
  if (body.notInterested) {
    reason = String(body.reason || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (reason.length < 3) return { status: 400, error: 'Write the reason: why do they not want to join?' };
    data = { joiningStatus: NOT_INTERESTED, joiningDate: null };
  } else if (body.clear) {
    if (![WILL_JOIN, NOT_INTERESTED].includes(app.joiningStatus)) return { status: 409, error: 'Will join is not entered for this candidate.' };
    data = { joiningStatus: 'Not Scheduled', joiningDate: null };
  } else if (body.notFixed) {
    reason = String(body.reason || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    data = { joiningStatus: WILL_JOIN, joiningDate: null };
  } else {
    const date = String(body.date || '').trim();
    const t = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
    if (!t || Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== date) return { status: 400, error: 'Pick the joining date.' };
    if (date < today) return { status: 400, error: 'That day has passed. Pick today or a coming day, or "Date not fixed".' };
    const bad = require('./joining').dateYearProblem(date, 'joining date'); // eslint-disable-line global-require
    if (bad) return { status: 400, error: bad };
    data = { joiningStatus: WILL_JOIN, joiningDate: date };
  }
  const prisma = require('../db'); // eslint-disable-line global-require
  await prisma.application.update({ where: { id: app.id }, data });
  await require('./audit').logAudit({ // eslint-disable-line global-require
    userId: user.id, action: body.notInterested ? 'Not interested to join' : body.clear ? 'Will join removed' : 'Will join', entity: 'Application', entityId: app.id,
    fromValue: words(app.joiningStatus, app.joiningDate), toValue: body.clear ? '' : words(data.joiningStatus, data.joiningDate), ...(reason ? { reason } : {}),
  });
  const key = NO_KEY(app.id);
  const openKey = OPEN_KEY(app.id);
  if (body.notFixed && reason) {
    const value = JSON.stringify({ reason, by: user.name || null, byId: user.id, at: new Date().toISOString() });
    await prisma.appSetting.upsert({ where: { key: openKey }, create: { key: openKey, value }, update: { value } });
  } else await prisma.appSetting.deleteMany({ where: { key: openKey } });
  if (reason && body.notInterested) {
    const value = JSON.stringify({ reason, by: user.name || null, byId: user.id, at: new Date().toISOString() });
    await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    if (app.joiningStatus !== NOT_INTERESTED) await tellNo(app, reason, user).catch((e) => console.error('[will join] notice:', e.message)); // eslint-disable-line no-console
  } else if (app.joiningStatus === NOT_INTERESTED) await prisma.appSetting.deleteMany({ where: { key } });
  return { joiningStatus: data.joiningStatus, joiningDate: data.joiningDate, ...(reason ? { reason } : {}) };
}

module.exports = { WILL_JOIN, NOT_INTERESTED, OPEN_KEY, saidNo, reasonsOf, STAGES, dayOf, canBe, isWillJoin, mayEnter, save };
