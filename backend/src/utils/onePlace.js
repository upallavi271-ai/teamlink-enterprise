// ---------------------------------------------------------------------------
// ONE PLACE (founder 2026-12-11, Sir's words: "ee month lo enni interviews ... andhulo enni unique, enni repeated, ey client ki evaru select, location,
// feedback kosam wait chesthunna vallu, join ayina vallu, reject ayithe endhuku ... multiple cards kakunda okate daggara mottham teliyali"; "next step
// enti? akkadey display avvali"). For every application on a dashboard list, in plain words:
//   g      where the person is now (one of GROUPS): the counts on top of the list and the client / location / recruiter table add these up
//   now    the same, said with its date            next   what has to happen next, and who does it
//   track  the days it went through: added, sent, interview, selected, joined / rejected
// Read only, worked out from what the app already records; nothing is stored.
// ---------------------------------------------------------------------------
const NA = require('./nextAction');
const WJ = require('./willJoin');
const JOINING = require('./joining');
const V = require('./atsVocab');

const GROUPS = [
  ['team', 'With our team'], ['client', 'With the client'], ['ivsoon', 'Interview to come'], ['noshow', 'Did not attend'], ['feedback', 'Waiting for feedback'],
  ['selected', 'Selected'], ['will', 'Will join'], ['notint', 'Not joining'], ['joined', 'Joined'], ['left', 'Left after joining'], ['rejected', 'Rejected'], ['hold', 'On hold'],
];
const LABEL = new Map(GROUPS);
const ORDER = new Map(GROUPS.map(([k], i) => [k, i]));
const labelOf = (g) => LABEL.get(g) || g;
const orderOf = (g) => (ORDER.has(g) ? ORDER.get(g) : 99);

const SENT = ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];

// where the person is, and what is next. who = whose work the next step is (a role; the name is put by nextOf)
function stand(x, today) {
  const { a } = x;
  const int = !!x.internal;
  const iv = a.interviewAt ? NA.istDay(a.interviewAt) : null;
  const st = String(a.interviewStatus || '').toUpperCase();
  const bde = int ? 'HR' : 'BDE';
  const rec = int ? 'HR' : 'Recruiter';
  if (['JOINED', 'HIRED'].includes(a.stage)) {
    return V.leftAfterJoining(a) ? { g: 'left', now: 'Left after joining', next: 'See if a replacement is due', who: rec } : { g: 'joined', now: 'Joined', next: '' };
  }
  if (a.stage === 'REJECTED') return { g: 'rejected', now: 'Rejected', next: '' };
  if (JOINING.didNotJoin(a) || a.rollStatus === 'Dropped') return { g: 'notint', now: 'Did not join', next: '' };
  if (a.stage === 'HOLD') return { g: 'hold', now: 'On hold', next: 'Start again, or close it', who: rec };
  if (WJ.STAGES.includes(a.stage)) {
    if (WJ.saidNo(a)) return { g: 'notint', now: 'Selected, not interested to join', next: 'Close it and send another candidate', who: rec };
    if (WJ.isWillJoin(a, today)) {
      const d = WJ.dayOf(a.joiningDate);
      if (!d) return { g: 'will', now: 'Will join, date not fixed', next: 'Fix the joining date', who: rec };
      if (d < today) return { g: 'will', now: 'Joining date passed', day: d, next: 'Did they join? Mark joined or dropped', who: rec, late: true };
      return { g: 'will', now: 'Will join', day: d, next: d === today ? 'Joins today: confirm it' : 'Confirm the joining on that day', who: rec };
    }
    return { g: 'selected', now: a.stage === 'SELECTED' ? 'Selected' : 'Selected, offer given', next: 'Ask when they will join', who: rec };
  }
  const ivDone = a.stage === 'INTERVIEW_COMPLETED' || (a.stage === 'INTERVIEW_SCHEDULED' && (['COMPLETED', 'PENDING_FEEDBACK', 'FEEDBACK_SUBMITTED', 'STARTED'].includes(st) || (iv && iv < today)));
  // "Interview not done" is also recorded while the step is still with the client (user 2026-12-24): the row says so, or the press looks lost
  if ((['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(a.stage) && ['NO_SHOW', 'CANCELLED'].includes(st))
    || (st === 'NO_SHOW' && ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED'].includes(a.stage))) {
    return { g: 'noshow', now: st === 'NO_SHOW' ? 'Did not attend the interview' : 'Interview cancelled', next: 'Fix a new interview day, or close it', who: rec };
  }
  if (ivDone) {
    const r = String(a.interviewResult || '');
    if (/next round/i.test(r)) return { g: 'ivsoon', now: 'Next round', next: 'Fix the next round', who: bde };
    if (/hold/i.test(r)) return { g: 'hold', now: 'Client kept on hold', next: 'Ask the client again', who: bde };
    if (/reject/i.test(r)) return { g: 'feedback', now: 'Feedback: rejected', next: 'Mark it rejected, with the reason', who: bde };
    if (/select|recommend/i.test(r)) return { g: 'feedback', now: `Feedback: ${r.toLowerCase()}`, next: 'Mark it selected', who: bde };
    return { g: 'feedback', now: 'Interview done', next: int ? 'Enter the interview result' : 'Get the feedback from the client', who: bde, wait: int ? '' : 'the client\'s feedback' };
  }
  if (a.stage === 'INTERVIEW_SCHEDULED') {
    return iv ? { g: 'ivsoon', now: iv === today ? 'Interview today' : 'Interview fixed', day: iv, next: 'Attend the interview', who: 'Candidate' } : { g: 'ivsoon', now: 'Interview, day not entered', next: 'Enter the interview day', who: bde };
  }
  if (a.stage === 'CLIENT_SHORTLISTED') return { g: 'client', now: 'Client shortlisted', next: 'Fix the interview day with the client', who: bde, wait: 'the client' };
  if (['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(a.stage)) return { g: 'client', now: 'Sent to the client', next: 'Get the client\'s answer', who: bde, wait: 'the client\'s answer' };
  if (['WITH_BDE', 'BDE_APPROVED'].includes(a.stage)) return { g: 'team', now: 'With the BDE', next: 'Send it to the client', who: bde };
  if (a.stage === 'TL_REVIEW') return { g: 'team', now: int ? 'With HR' : 'With the team lead', next: int ? 'Book the interview' : 'Approve or reject it', who: int ? 'HR' : 'Team lead' };
  return { g: 'team', now: int ? 'With HR' : 'With the recruiter', next: int ? 'Check the profile' : 'Check it and send to the team lead', who: rec };
}

// the days it went through (a sheet import's own day is not the day the work was done, so it is left out)
function trackOf(x, joinDay) {
  const { a } = x;
  const evs = x.evs || [];
  const out = [];
  const put = (k, day) => { if (day) out.push([k, day]); };
  if (a.createdAt && !(NA.snapshot().importDays || new Set()).has(NA.istDay(a.createdAt))) put('Added', NA.istDay(a.createdAt));
  else out.push(['From the old sheets', '']); // the day of the import is not the day the profile came
  const sent = evs.find((e) => SENT.includes(e.to) && !SENT.includes(e.from || '') && !e.imp);
  if (sent) put('Sent to client', NA.istDay(sent.at));
  if (a.interviewAt) put('Interview', NA.istDay(a.interviewAt));
  const so = require('./selectedOn').peek().get(a.id); // eslint-disable-line global-require
  if (so != null) put('Selected', NA.istDay(so));
  if (['JOINED', 'HIRED'].includes(a.stage)) put('Joined', joinDay);
  const rej = a.stage === 'REJECTED' && [...evs].reverse().find((e) => e.to === 'REJECTED' && !e.imp);
  if (rej) put('Rejected', NA.istDay(require('./rejections').actualRejectDay(rej.at, a.interviewAt))); // eslint-disable-line global-require
  return out.sort((p, q) => String(p[1]).localeCompare(String(q[1])));
}

const nameFor = (who, x) => {
  const w = x.who || {};
  if (who === 'Recruiter') return (w.recruiter && w.recruiter.label) || null;
  if (who === 'Team lead') return (w.tl && w.tl.label) || null;
  if (who === 'BDE') return (w.bde && w.bde.label) || null;
  return null;
};
function placeOf(x, today, joinDay) {
  const s = stand(x, today);
  // a follow-up a person typed on it, beside the step's own next work
  const fu = x.na && x.na.live && x.na.dueSource === 'follow-up' && x.na.action ? String(x.na.action).replace(/\s*\(was:[\s\S]*\)\s*$/, '').trim() : '';
  return {
    nowG: s.g, now: s.now, nowDay: s.day || null,
    next: s.next ? { text: s.next, who: s.who || null, name: nameFor(s.who, x), wait: s.wait || null, late: !!s.late, also: fu && fu.toLowerCase() !== s.next.toLowerCase() ? fu : null } : null,
    track: trackOf(x, joinDay),
  };
}

// CLIENT BY CLIENT (or place, requirement, recruiter, department, reason): how many are where, over the rows of a list
function crossOf(rows, def, limit = 400) {
  const by = new Map();
  const seen = new Set();
  rows.forEach((r) => {
    const v = def.val(r);
    if (v === null || v === undefined || v === '') return;
    const k = String(v);
    if (!by.has(k)) by.set(k, { value: k, label: def.lab(r), n: 0, g: {} });
    const o = by.get(k);
    o.n += 1;
    const g = r.nowG || 'team';
    o.g[g] = (o.g[g] || 0) + 1;
    seen.add(g);
  });
  const list = [...by.values()].sort((p, q) => q.n - p.n || String(p.label).localeCompare(String(q.label)));
  return { cols: GROUPS.filter(([k]) => seen.has(k)), total: list.length, rows: list.slice(0, limit) };
}

module.exports = { GROUPS, labelOf, orderOf, placeOf, crossOf, stand, trackOf };
