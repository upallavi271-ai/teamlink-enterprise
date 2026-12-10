// ---------------------------------------------------------------------------
// WILL JOIN (founder 2026-12-10): after a candidate is Selected they say "I will join on this day", or "I will join" with no day yet. The
// recruiter or the team lead types it on the dashboard's Will join list (atsHome.js), kept on the application:
//   joiningStatus 'Will Join' + joiningDate 'YYYY-MM-DD'   the day they said
//   joiningStatus 'Will Join' + joiningDate null           will join, date not fixed
// It is only what the candidate said. No message or reminder goes to the candidate (clientTrack.js and scheduledReminders.js leave 'Will Join'
// out), and the BDE TL still fixes the joining ("Joining Scheduled") and marks Joined.
// ---------------------------------------------------------------------------
const WILL_JOIN = 'Will Join';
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

// Recruiters and team leads (and the logins above them) who may change candidates or joinings. Never the BDE team.
async function mayEnter(user) {
  if (!user) return false;
  const S = require('./scope'); // eslint-disable-line global-require
  const role = S.atsScopeOf(user).atsRole;
  if (role === 'BDE' || (role === 'TL' && S.isBdeTl(user))) return false;
  const P = require('./permissions'); // eslint-disable-line global-require
  return (await P.can(user, 'ats', 'candidates', 'Applications', 'edit')) || (await P.can(user, 'ats', 'interviews', 'Joining', 'edit'));
}

const words = (status, date) => (status === WILL_JOIN ? (date ? `Will join on ${date}` : 'Will join, date not fixed') : date ? `${status || 'Joining date'} ${date}` : '');

// body: { date: 'YYYY-MM-DD' } | { notFixed: true } | { clear: true }
async function save(app, body, user) {
  if (!STAGES.includes(app.stage)) return { status: 409, error: 'Will join is entered once the candidate is Selected, until they join.' };
  if (!canBe(app)) return { status: 409, error: 'This candidate is marked as not joining.' };
  const today = istToday();
  const had = dayOf(app.joiningDate);
  if (app.joiningStatus === 'Joining Scheduled' && had && had >= today) return { status: 409, error: `The joining is already fixed for ${had}. It is changed in the Joining screen.` };
  let data;
  if (body.clear) {
    if (app.joiningStatus !== WILL_JOIN) return { status: 409, error: 'Will join is not entered for this candidate.' };
    data = { joiningStatus: 'Not Scheduled', joiningDate: null };
  } else if (body.notFixed) {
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
    userId: user.id, action: body.clear ? 'Will join removed' : 'Will join', entity: 'Application', entityId: app.id,
    fromValue: words(app.joiningStatus, app.joiningDate), toValue: body.clear ? '' : words(data.joiningStatus, data.joiningDate),
  });
  return { joiningStatus: data.joiningStatus, joiningDate: data.joiningDate };
}

module.exports = { WILL_JOIN, STAGES, dayOf, canBe, isWillJoin, mayEnter, save };
