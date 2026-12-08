// ---------------------------------------------------------------------------
// THE DAY A PERSON WAS SELECTED - one date, every screen (founder 2026-12-03: "ikkada 2 ey vunnaru ee month lo selected, mari dashboard lo
// endhuku antha mandhi vunnaru" / "naaku matram data proper ga vundali"). The Interview Calendar counted this month's interviews that are
// now selected, the dashboard counted step moves made this month; the two never agreed.
//
// selectedOn = the day the selection was DECIDED, the earliest of:
//   - a feedback (client or internal) whose recommendation is Selected, saved by a person in TeamLink,
//   - the first move into Selected or a later step (Offer, Waiting to join, Joined) that a person made,
//   - a move or a feedback a sheet import wrote (or a feedback typed in from a sheet: it starts "From the interview sheet") (its history says Imported / the feedback has no TeamLink user - 587 such feedback rows
//     came in on 28 Nov - 1 Dec for interviews held in Aug - Nov): the interview day it carries, since the import's own date is not a
//     selection date; with no interview day it gives no date,
// and never later than the joining day for someone who joined with a typed joining date (a joining entered late, all steps clicked that day).
// ENTERED LATE (founder 2026-12-08: "vaallu yeppudo select ithey ee month lo endhuku chupisthundhi" - Karthik interviewed 30 Jul, Ramesh 12 Mar,
// both marked Selected by hand on 7 Dec and counted as December): a Selected that a person records (a feedback or a step move) more than
// LATE_DAYS after the interview counts on the INTERVIEW day, like a sheet import - the click is catching up, not the decision. Recorded within
// LATE_DAYS of the interview it counts on the day it was recorded (the client's decision usually comes a few days after the interview).
// Only for an application that reached Selected or further (a step move, or its stage now) and is not back BEFORE Selected now: someone
// moved back to an interview step (founder 2026-12-03: "selected for 2nd round", not a final selection) was not selected. Someone selected
// and later rejected, put on hold or dropped still counts on the day they were selected. Read-only; cached for a minute.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { normalizeRecommendation } = require('./atsVocab');

const SELECTED_ON = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];
const JOINED = ['JOINED', 'HIRED'];
// the steps before a selection: an application back at one of these is not counted as selected
const BEFORE_SELECTED = ['NEW', 'SOURCED', 'SCREENING', 'RECRUITER_REVIEW', 'RECRUITER_APPROVED', 'TL_REVIEW', 'WITH_BDE', 'BDE_APPROVED', 'SHARED_WITH_CLIENT',
  'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'AI_INTERVIEW', 'AI_INTERVIEW_COMPLETED'];
const SHEET_COPY = /^\s*from the interview sheet/i; // a feedback copied from an interview sheet starts with these words
const TTL_MS = 60 * 1000;
const LATE_DAYS = 7; // a Selected recorded more than this many days after the interview counts on the interview day
let CACHE = { at: 0, map: new Map(), p: null };

const ms = (v) => { if (!v) return null; const t = new Date(v).getTime(); return Number.isNaN(t) ? null : t; };
const typedJoinDay = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '').trim()); return m && +m[1] >= 2015 && +m[1] <= 2100 ? m[0] : null; };

async function build() {
  const [evs, fbs] = await Promise.all([
    prisma.applicationStageEvent.findMany({ where: { toStage: { in: SELECTED_ON } }, select: { applicationId: true, fromStage: true, action: true, createdAt: true } }),
    prisma.interviewFeedback.findMany({ select: { applicationId: true, recommendation: true, createdAt: true, submittedById: true, overall: true } }).catch(() => []),
  ]);
  const ids = new Set(evs.map((e) => e.applicationId));
  const apps = new Map();
  const nowSel = await prisma.application.findMany({ where: { stage: { in: SELECTED_ON } }, select: { id: true } });
  nowSel.forEach((a) => ids.add(a.id));
  const list = [...ids];
  for (let i = 0; i < list.length; i += 800) {
    // eslint-disable-next-line no-await-in-loop
    const rows = await prisma.application.findMany({ where: { id: { in: list.slice(i, i + 800) } }, select: { id: true, stage: true, interviewAt: true, joiningDate: true } });
    rows.forEach((a) => apps.set(a.id, a));
  }
  const best = new Map();
  const ivDay = (id, at) => { const a = apps.get(id); const iv = a ? ms(a.interviewAt) : null; return iv != null && at != null && iv <= at ? iv : null; };
  // a person's Selected: the day it was recorded, or the interview day when it was recorded more than LATE_DAYS after the interview
  const personDay = (id, at) => { const iv = ivDay(id, at); return iv != null && at - iv > LATE_DAYS * 86400000 ? iv : at; };
  const offer = (id, t) => { if (t == null || !apps.has(id)) return; const cur = best.get(id); if (cur == null || t < cur) best.set(id, t); };
  const joinedSeen = new Set();
  evs.forEach((e) => {
    if (e.fromStage && SELECTED_ON.includes(e.fromStage)) return; // a move between two selected steps is not the selection
    if (/import/i.test(e.action || '')) { offer(e.applicationId, ivDay(e.applicationId, ms(e.createdAt))); return; }
    offer(e.applicationId, personDay(e.applicationId, ms(e.createdAt)));
  });
  evs.forEach((e) => { if (JOINED.includes(e.toStage)) joinedSeen.add(e.applicationId); });
  fbs.forEach((f) => {
    if (normalizeRecommendation(f.recommendation) !== 'Selected') return;
    // copied in from an interview sheet by a person (founder 2026-12-08: Riyaz, interviewed 5 Oct, typed in from Bhavana's sheet on 7 Dec,
    // showed as Selected this month): the interview day it carries, the same as a sheet import
    const fromSheet = SHEET_COPY.test(String(f.overall || ''));
    offer(f.applicationId, f.submittedById && !fromSheet ? personDay(f.applicationId, ms(f.createdAt)) : ivDay(f.applicationId, ms(f.createdAt)));
  });
  // back before Selected now, or REJECTED now (founder 2026-12-03: "selected lo rejected endhuku vacharu?" - a clean-up that marked a rejected
  // person Joined for a few minutes, or a selection that ended in a reject): not selected
  [...best.keys()].forEach((id) => { const a = apps.get(id); if (a && (BEFORE_SELECTED.includes(a.stage) || a.stage === 'REJECTED')) best.delete(id); });
  // the joining-day cap
  best.forEach((t, id) => {
    const a = apps.get(id);
    if (!a || !(JOINED.includes(a.stage) || joinedSeen.has(id))) return;
    const d = typedJoinDay(a.joiningDate);
    if (!d) return;
    const cap = ms(`${d}T23:59:59+05:30`);
    if (cap != null && t > cap) best.set(id, cap);
  });
  return best;
}

// Map applicationId -> ms of the selection day (only applications that have one)
async function map({ fresh = false } = {}) {
  if (!fresh && CACHE.at && Date.now() - CACHE.at < TTL_MS) return CACHE.map;
  if (!CACHE.p) {
    CACHE.p = build().then((m) => { CACHE = { at: Date.now(), map: m, p: null }; return m; })
      .catch((e) => { CACHE.p = null; console.error('[selectedOn]', e && e.message); return CACHE.map; }); // eslint-disable-line no-console
  }
  return CACHE.p;
}
// the last map built (sync), for code that runs after an awaited map()
const peek = () => CACHE.map;
const istDay = (t) => (t == null ? null : new Date(t + 330 * 60000).toISOString().slice(0, 10));

module.exports = { map, peek, istDay, SELECTED_ON, LATE_DAYS };
