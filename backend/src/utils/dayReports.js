// ---------------------------------------------------------------------------
// THE DAILY REPORTS ON THE DASHBOARD (founder 2026-12-10: the report every team lead sends sir on WhatsApp each evening, "simple ga open
// cheyagane ventane vallaki kavalsina data, sir vallani adige data akkade kanipinchali ... BDE di separate, remaining department TLs di separate").
//
//   teamDay  a department team lead: one day - interested, profiles shared, interviews done, tomorrow's interviews, selected, joining, on roll,
//            visiting, joinings this month; seat by seat the will-joins and the profiles in process; the work of the day.
//   bdeDay   the BDE team lead: any dates - per department's BDE: interviews, requirements brought, agreements brought and in process,
//            requirements with no profile and why, selected, joined, rejected, dropped; the agreements that are interested / not interested.
//
// The numbers come from the dashboard's own rows (atsHome.js reportBase). What TeamLink cannot know - calls made from a phone, a company that is
// only interested, why there is no profile - is typed on the card and kept in appSetting:
//   dayrep.<tl>.<day>        the team lead's typed lines        bdeday.<bde>.<day>    a BDE's calls / details shared of a day
//   agrlead.<id>             an agreement being talked about    noprofile.<req>       why a requirement has no profile
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');
const { logAudit } = require('./audit');
const NA = require('./nextAction');
const S = require('./scope');
const V = require('./atsVocab');
const WJ = require('./willJoin');

const okDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dayDiff = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const low = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
const text = (v, n) => String(v === null || v === undefined ? '' : v).replace(/\r/g, '').slice(0, n);
const num = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, 99999) : 0; };
const bad = (m, status = 400) => Object.assign(new Error(m), { status, dayReport: true });
const parse = (row) => { try { const v = JSON.parse(row.value); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const readKey = async (key) => { const r = await prisma.appSetting.findUnique({ where: { key } }); return r ? parse(r) : null; };
const readPrefix = async (p) => (await prisma.appSetting.findMany({ where: { key: { startsWith: p } } })).map((r) => ({ key: r.key, v: parse(r) })).filter((r) => r.v);
async function write(user, key, value) {
  const v = JSON.stringify(value);
  const by = { updatedById: user.id, updatedByName: user.name || null };
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: v, ...by }, update: { value: v, ...by } });
}
async function chunk(list, fn, n = 400) {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(...await fn(list.slice(i, i + n))); // eslint-disable-line no-await-in-loop
  return out;
}

const CLIENT_SIDE = ['WITH_BDE', 'BDE_APPROVED', 'SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED',
  'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];
const PROCESS = CLIENT_SIDE.filter((s) => !['JOINED', 'HIRED'].includes(s));

// which report a login has: 'bde' | 'team' | null
function kindFor(user) {
  if (S.isBdeTl(user)) return 'bde';
  return require('./atsHome').layoutOf(user) === 'tl' ? 'team' : null; // eslint-disable-line global-require
}
const isRecruiter = (user) => S.atsScopeOf(user).atsRole === 'RECRUITER';
// how an interview stands now, in plain words
function interviewWord(x, today, H) {
  const { a } = x;
  if (['JOINED', 'HIRED'].includes(a.stage)) return 'Joined';
  if (['SELECTED', 'OFFER', 'OFFER_ACCEPTED'].includes(a.stage)) return 'Selected';
  if (a.interviewStatus === 'NO_SHOW') return 'Did not attend';
  if (a.stage === 'REJECTED') return 'Rejected';
  if (a.stage === 'HOLD') return 'On hold';
  if (H.istDayOf(a.interviewAt) > today || H.msOf(a.interviewAt) > Date.now()) return 'Not yet held';
  return 'Waiting for feedback';
}
const attended = (w) => !['Not yet held', 'Did not attend'].includes(w);

// ---- the team lead's report of one day ------------------------------------------------------------------------------------------------------
// the calls and the answers of a recruiter's day, as the team's sheet has them; and the Education lead's summary of who is ready
const COUNTS = ['firstCount', 'secondCount', 'calls', 'conn', 'noconn', 'cInt', 'cNot', 'resp', 'back', 'rInt', 'rNot', 'cData'];
const READY = ['done', 'wjDate', 'wjNoDate', 'salary', 'lf', 'le', 'nf', 'ne', 'interested', 'ivTom', // the day's totals the lead types over TeamLink's own (2026-12-11)
  // EVERY NUMBER OF THE REPORT (founder 2026-12-11: "ey department vallu, valla TLs edit cheskoni, enter cheskuney laaga vundali")
  'white', 'shared', 'ivDone', 'selected', 'joined', 'onRoll', 'visiting'];
const EVENTS = ['white', 'interested', 'shared', 'ivDone', 'selected', 'joined', 'onRoll', 'visiting']; // these add up over several days
// ... and a recruiter's row of it: kept with the recruiter's typed day
const SEATN = { interested: 'nInterested', shared: 'nShared', ivDone: 'nIvDone', joined: 'nJoined', willJoin: 'nWillJoin', processing: 'nProcessing' };
const given = (v) => v !== undefined && v !== null && v !== '';
// how many a lead's typed lines say: "M.Tech CSE - 3" counts 3, a line with no number 1 (the page counts them the same way)
const linesCount = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean).reduce((n, l) => { const m = /[-–:]\s*(\d{1,3})\s*$/.exec(l); return n + (m ? +m[1] : 1); }, 0);
const TYPED = ['ready', 'white', 'interested', 'shared', 'ivDone', 'ivTom', 'selected', 'joined', 'onRoll', 'visiting'];
// THE TEAM: the seats of the department and team whose lead seat this login holds (Education has two: EDU TL = Team A, EDU-TL = Team B), or held
// last; a lead with no seat: the recruiters the Team page shows under them.
const DESK = { Medical: ['Medical'], Manufacturing: ['Manufacturing', 'Non IT Medical'] };
// ONE LEAD FOR TWO TEAMS: when nobody sits in the other Education team's lead seat now (its lead has left), the lead who is here keeps that team's report
// too - `want` ('A' | 'B') picks which of the two.
async function teamOf(user, want) {
  const held = (await prisma.positionAssignment.findMany({
    where: { employee: { userId: user.id } }, select: { toDate: true, fromDate: true, position: { select: { code: true, department: true, team: true } } },
  })).filter((a) => a.position && /(^|[^a-z])tl$/i.test(a.position.code) && a.position.department && !(a.toDate && a.toDate < a.fromDate));
  held.sort((a, b) => String(b.toDate || '9999').localeCompare(String(a.toDate || '9999')) || String(b.fromDate).localeCompare(String(a.fromDate)));
  const own = held[0] && held[0].position;
  let seat = own;
  let teams = [];
  let leads = [user.id]; // the lead's own candidates are the team's too (the lead seat has no A / B of its own)
  const letterOf = (p) => (/([AB])\s*$/.exec((p && p.team) || '') || [])[1] || null;
  if (own && /^education$/i.test(own.department) && held[0].toDate === null && letterOf(own)) {
    const others = (await prisma.position.findMany({
      where: { department: own.department }, select: { code: true, department: true, team: true, assignments: { select: { toDate: true, employee: { select: { userId: true } } } } },
    })).filter((x) => /(^|[^a-z])tl$/i.test(x.code) && letterOf(x) && letterOf(x) !== letterOf(own) && !x.assignments.some((y) => !y.toDate));
    if (others.length) {
      teams = [letterOf(own), letterOf(others[0])].sort();
      if (want && want === letterOf(others[0])) { [seat] = others; leads = seat.assignments.map((y) => y.employee.userId); }
    }
  }
  return { teams, leads, other: seat !== own, dept: seat ? seat.department : '', team: seat ? seat.team : null, letter: seat && /^education$/i.test(seat.department) ? ((/([AB])\s*$/.exec(seat.team || '') || [])[1] || null) : null };
}
async function teamMembers(user, t) {
  const SEL = { employee: { select: { userId: true, name: true } }, position: { select: { code: true } } };
  let seats = [];
  if (t.dept) {
    seats = await prisma.positionAssignment.findMany({
      where: { toDate: null, position: { department: t.dept, ...(t.team ? { OR: [{ team: t.team }, { team: null }] } : {}) }, employee: { userId: { not: null } } }, select: SEL,
    });
  } else {
    const PW = require('./pendingWork'); // eslint-disable-line global-require
    const mine = (await PW.directory(await PW.pickViewer(null))).resolved.filter((r) => r.tlId === user.id).map((r) => r.p.id);
    seats = await prisma.positionAssignment.findMany({ where: { toDate: null, employee: { userId: { in: mine } } }, select: SEL });
  }
  const list = [...new Map(seats.filter((x) => x.employee.userId !== user.id).map((x) => [x.employee.userId, { id: x.employee.userId, name: String(x.employee.name).trim() }])).values()];
  const seat = new Map(seats.map((x) => [x.employee.userId, x.position.code]));
  // the seat as the team says it in the report: Med 1, Edu 3, Non-IT-04
  const label = (code) => {
    const m = /^([A-Z]+)-?(\d+)$/i.exec(String(code || ''));
    if (!m) return null;
    return /^mfg$/i.test(m[1]) ? `Non-IT-${String(m[2]).padStart(2, '0')}` : `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}`;
  };
  return list.map((p) => ({ ...p, seat: seat.get(p.id) || null, label: label(seat.get(p.id)) || p.name }))
    .sort((a, b) => String(a.seat || 'ZZ').localeCompare(String(b.seat || 'ZZ'), undefined, { numeric: true }) || a.name.localeCompare(b.name));
}
const AUTO_NOTE = /^closed automatically|(interview|selected) sheets?\b|\bworkbook\b|local import|^[^\n]{3,120} · /i;
// the last thing written about each application: a follow-up's note or a "What happened?" line
async function lastNotes(appIds, candIds) {
  const out = new Map();
  const put = (id, at, note) => {
    const t = String(note || '').trim();
    if (AUTO_NOTE.test(t)) return; // what TeamLink or a sheet import wrote is not news
    const cur = out.get(id);
    if (t && (!cur || at > cur.at)) out.set(id, { at, note: t.slice(0, 400) });
  };
  (await chunk(appIds, (ids) => prisma.applicationFollowUp.findMany({
    where: { applicationId: { in: ids } }, select: { applicationId: true, notes: true, completedNote: true, outcome: true, createdAt: true, completedAt: true },
  }))).forEach((f) => put(f.applicationId, (f.completedAt || f.createdAt).getTime(), f.completedNote || f.notes || f.outcome));
  const want = new Set(appIds);
  const cands = new Set(candIds);
  (await readPrefix('candlog.')).forEach(({ v }) => { if (cands.has(v.candidateId) && want.has(v.applicationId)) put(v.applicationId, Date.parse(v.createdAt) || 0, v.note); });
  return out;
}

const dayKey = (user, day, t) => `dayrep.${user.id}.${day}${t.other ? `.${t.letter}` : ''}`;
// me: a recruiter's own report (founder 2026-12-11: "TL la ki, recruiters ki, valla reports dashboard lo kaadu, reports lo undali"): only their candidates
async function teamDay(user, q = {}, me = false) {
  const today = NA.todayIst();
  // one day, or several (the Daily reports page): "day" is the last of them
  let from = okDay(q.from) ? String(q.from) : today;
  let day = okDay(q.to) ? String(q.to) : from;
  if (day < from) [from, day] = [day, from];
  if (dayDiff(from, day) > 100) throw bad('Pick at most 100 days.');
  let next = addDays(day, 1);
  if (new Date(`${next}T00:00:00Z`).getUTCDay() === 0) next = addDays(next, 1); // Sunday: the next working day is Monday
  const { H, rows: every, SO } = await require('./atsHome').reportBase(user, { range: 'custom', from, to: day }); // eslint-disable-line global-require
  const t = me ? { dept: '', team: null, letter: null, teams: [], leads: [] } : await teamOf(user, q.team);
  const people = me ? [{ id: user.id, name: user.name || '', seat: null, label: user.name || '' }] : await teamMembers(user, t);
  if (!me && (!people.length || !/^(education|medical|manufacturing)$/i.test(t.dept))) return { kind: null }; // the recruiting desks only
  const ids = new Set(people.map((p) => p.id));
  const desk = DESK[t.dept] || [];
  // Education: the profile's own team (A / B); the other desks: their department's work, and whatever their recruiters do
  const rows = every.filter((x) => (me ? !!x.who.recruiter && ids.has(x.who.recruiter.userId) : t.letter ? x.isEdu && (x.eduTeam ? x.eduTeam === t.letter : !!x.who.recruiter && t.leads.includes(x.who.recruiter.userId)) : (x.who.recruiter && ids.has(x.who.recruiter.userId)) || desk.includes(x.wdept)));
  const visiting = (x) => /^(part ?time|visiting)$/i.test(x.a.rollStatus || ''); // a Part time joining is what the teams call Visiting
  const pickOf = (d1, d2) => {
    const in1 = (d) => !!d && d >= d1 && d <= d2;
    const on = (ms) => !!ms && in1(H.istDayOf(ms));
    const out = {
      interested: rows.filter((x) => !x.pre && (x.evs || []).some((e) => !e.from && e.actor && !e.imp && on(e.at))),
      shared: rows.filter((x) => (x.evs || []).some((e) => CLIENT_SIDE.includes(e.to) && !(e.from && CLIENT_SIDE.includes(e.from)) && !e.imp && e.actor && on(e.at))),
      ivDone: rows.filter((x) => !x.pre && x.a.interviewAt && H.liveInterview(x.a) && on(x.a.interviewAt) && attended(interviewWord(x, today, H))),
      ivTom: rows.filter((x) => !x.pre && x.a.interviewAt && H.liveInterview(x.a) && H.istDayOf(x.a.interviewAt) === next),
      selected: rows.filter((x) => on(SO.get(x.a.id))),
      joined: rows.filter((x) => H.isJoined(x) && in1(H.joinDay(x))),
    };
    out.onRoll = out.joined.filter((x) => /^on ?roll$/i.test(x.a.rollStatus || ''));
    out.visiting = out.joined.filter(visiting);
    return out;
  };
  const pick = pickOf(from, day);
  const month = rows.filter((x) => { const d = H.joinDay(x); return H.isJoined(x) && d && d.slice(0, 7) === day.slice(0, 7) && d <= day; });
  const proc = rows.filter((x) => x.live && !x.pre && PROCESS.includes(x.a.stage) && !(x.na && x.na.dueStatus === 'stale') && x.who.recruiter && ids.has(x.who.recruiter.userId));

  const all = [...new Set([...Object.values(pick).flat(), ...month, ...proc])];
  const cand = new Map((await chunk([...new Set(all.map((x) => x.a.candidateId))], (part) => prisma.candidate.findMany({
    where: { id: { in: part } },
    select: { id: true, education: true, specialization: true, currentDesignation: true, experienceYears: true, currentSalary: true, expectedSalary: true, location: true, preferredLocation: true, noticePeriod: true },
  }))).map((c) => [c.id, c]));
  const notes = await lastNotes(proc.map((x) => x.a.id), proc.map((x) => x.a.candidateId));
  const card = (x) => {
    const c = cand.get(x.a.candidateId) || {};
    const r = x.a.requirement || {};
    return {
      id: x.a.id, candidateId: x.a.candidateId, name: x.cand, job: r.title || '', client: (r.client && r.client.name) || '', loc: r.location || '',
      dept: x.wdept || r.department || '', qual: c.education || '', spec: c.specialization || '', step: H.stepWord(x.a.stage),
      iv: x.a.interviewAt ? interviewWord(x, today, H) : '', at: x.a.interviewAt || null, visiting: visiting(x), rid: (x.who.recruiter && x.who.recruiter.userId) || null, by: (x.who.recruiter && x.who.recruiter.label) || '',
    };
  };
  const full = (x) => {
    const c = cand.get(x.a.candidateId) || {};
    const n = notes.get(x.a.id);
    return {
      ...card(x), exp: c.experienceYears, desig: c.currentDesignation || '', cur: c.currentSalary || '', want: c.expectedSalary || '', here: c.location || '', pref: c.preferredLocation || '', notice: c.noticePeriod || '',
      note: n ? n.note : '', noteOn: n ? H.istDayOf(n.at) : null, joinOn: WJ.dayOf(x.a.joiningDate),
    };
  };

  // the contacts each person made through TeamLink that day
  const t0 = new Date(`${from}T00:00:00+05:30`);
  const msgs = await prisma.candidateMessage.groupBy({
    by: ['senderUserId', 'channel'], _count: { _all: true },
    where: { trigger: 'Manual', senderUserId: { in: [...ids] }, createdAt: { gte: t0, lt: new Date(Date.parse(`${day}T00:00:00+05:30`) + 86400000) } },
  });
  const sent = (id, ch) => msgs.filter((m) => m.senderUserId === id && m.channel === ch).reduce((n, m) => n + m._count._all, 0);
  const of = (id) => (x) => !!x.who.recruiter && x.who.recruiter.userId === id;
  const ORDER = [...PROCESS].reverse();
  const seats = people.map((p) => {
    const mine = proc.filter(of(p.id)).sort((a, b) => ORDER.indexOf(a.a.stage) - ORDER.indexOf(b.a.stage) || H.msOf(b.a.updatedAt) - H.msOf(a.a.updatedAt));
    const wj = new Set(mine.filter((x) => WJ.isWillJoin(x.a, today)));
    return {
      id: p.id, name: p.name, seat: p.seat, label: p.label,
      willJoin: [...wj].map(full), processing: mine.filter((x) => !wj.has(x) && !WJ.saidNo(x.a)).map(full),
      did: { added: pick.interested.filter(of(p.id)).length, shared: pick.shared.filter(of(p.id)).length, calls: sent(p.id, 'Call'), whatsapp: sent(p.id, 'WhatsApp'), mails: sent(p.id, 'Email') },
    };
  });
  // who is ready, for the Education lead's evening summary: joined this month, will join with and without a date, and those in process who can join
  // at once - near the college (the same place or state) or not, fresher or experienced
  const STATE = /telangana|andhra|hyderabad|secunderabad|vijayawada|visakhapatnam|vizag|guntur|tirupati|kurnool|nellore|warangal|karimnagar|rajahmundry|kakinada|anantapur|kadapa|chittoor|khammam|nizamabad|eluru|ongole|narasaraopet|medak|sangareddy|ranga ?reddy/i;
  const near = (x) => {
    const here = low((cand.get(x.a.candidateId) || {}).location);
    const there = low(x.a.requirement && x.a.requirement.location);
    if (!here || !there) return false;
    return here.split(/[,/]/).some((w) => w.trim().length > 3 && there.includes(w.trim())) || (STATE.test(here) && STATE.test(there));
  };
  const wjs = proc.filter((x) => WJ.isWillJoin(x.a, today));
  const imm = proc.filter((x) => !wjs.includes(x) && /^im+ed|^now$|^0 ?days?$/i.test(String((cand.get(x.a.candidateId) || {}).noticePeriod || '').trim()));
  const fresher = (x) => !Number((cand.get(x.a.candidateId) || {}).experienceYears);
  const ready = {
    done: month.length, wjDate: wjs.filter((x) => WJ.dayOf(x.a.joiningDate)).length, wjNoDate: wjs.filter((x) => !WJ.dayOf(x.a.joiningDate)).length,
    lf: imm.filter((x) => near(x) && fresher(x)).length, le: imm.filter((x) => near(x) && !fresher(x)).length,
    nf: imm.filter((x) => !near(x) && fresher(x)).length, ne: imm.filter((x) => !near(x) && !fresher(x)).length,
  };
  // who is behind each of those numbers (the number opens the names on the Daily reports page, founder 2026-12-11)
  const idsOf = (l) => l.map((x) => x.a.id);
  const readyIds = {
    wjDate: idsOf(wjs.filter((x) => WJ.dayOf(x.a.joiningDate))), wjNoDate: idsOf(wjs.filter((x) => !WJ.dayOf(x.a.joiningDate))),
    lf: idsOf(imm.filter((x) => near(x) && fresher(x))), le: idsOf(imm.filter((x) => near(x) && !fresher(x))), nf: idsOf(imm.filter((x) => !near(x) && fresher(x))), ne: idsOf(imm.filter((x) => !near(x) && !fresher(x))),
  };
  const typed = (await readKey(dayKey(user, day, t))) || {};
  // several days: what the lead typed on each of them, put together (numbers added, lines one under the other)
  if (from < day) {
    const keys = []; for (let d = from; d < day; d = addDays(d, 1)) keys.push(dayKey(user, d, t));
    const older = (await prisma.appSetting.findMany({ where: { key: { in: keys } } })).sort((a, b) => a.key.localeCompare(b.key)).map(parse).filter(Boolean);
    const all1 = [...older, typed];
    const put = (pickOf) => {
      const out = {};
      all1.forEach((v) => Object.entries(pickOf(v) || {}).forEach(([k, x]) => {
        if (x === '' || x === null || x === undefined) return;
        out[k] = COUNTS.includes(k) ? num(out[k]) + num(x) : [out[k], x].filter(Boolean).join('\n');
      }));
      return out;
    };
    typed.lines = put((v) => v.lines);
    const lastWork = typed.work || {};
    typed.work = Object.fromEntries([...new Set(all1.flatMap((v) => Object.keys(v.work || {})))].map((id) => [id, { ...put((v) => (v.work || {})[id]), next: (lastWork[id] || {}).next || '', ...Object.fromEntries(Object.values(SEATN).map((k) => [k, (lastWork[id] || {})[k] ?? ''])) }]));
  }
  // THE NUMBERS THE LEAD TYPED OVER, on other days than the one shown: how far each is from TeamLink's own that day, so a week or a month adds up to what
  // was typed (adj, seatAdj), and the month's joinings too (monthAdj: the days before this one; the day itself is added on the page as it is typed)
  const adj = {};
  const seatAdj = {};
  let monthAdj = 0;
  if (!me) {
    const m1 = `${day.slice(0, 7)}-01`;
    const days1 = []; for (let d = from < m1 ? from : m1; d <= day; d = addDays(d, 1)) days1.push(d);
    const kept = new Map((await prisma.appSetting.findMany({ where: { key: { in: days1.map((d) => dayKey(user, d, t)) } } })).map((r) => [r.key, parse(r)]));
    days1.forEach((d) => {
      const v = kept.get(dayKey(user, d, t));
      if (!v) return;
      const seatTyped = Object.entries(v.work || {}).filter(([id, w]) => ids.has(id) && w && EVENTS.some((k) => SEATN[k] && given(w[SEATN[k]])));
      if (!seatTyped.length && !EVENTS.some((k) => given((v.ready || {})[k]))) return;
      const own = pickOf(d, d);
      const bySeat = {}; // step -> what the recruiters' typed numbers add
      seatTyped.forEach(([id, w]) => EVENTS.filter((k) => SEATN[k] && given(w[SEATN[k]])).forEach((k) => {
        const n = num(w[SEATN[k]]) - own[k].filter(of(id)).length;
        bySeat[k] = (bySeat[k] || 0) + n;
        if (d >= from) { seatAdj[id] = seatAdj[id] || {}; seatAdj[id][k] = (seatAdj[id][k] || 0) + n; }
      }));
      EVENTS.forEach((k) => {
        const full1 = given((v.ready || {})[k]);
        const n = full1 ? num(v.ready[k]) - (own[k] || []).length - linesCount((v.lines || {})[k]) : bySeat[k] || 0;
        if (d >= from) adj[k] = (adj[k] || 0) + n;
        if (k === 'joined' && d >= m1 && (d < day || from < day)) monthAdj += full1 ? num(v.ready[k]) - own[k].length : n;
      });
    });
  }
  return {
    kind: me ? 'me' : 'team', from, day, today, next, team: t.dept, letter: t.letter, teams: t.teams, lead: user.name || '',
    items: Object.fromEntries(Object.entries(pick).map(([k, l]) => [k, l.map(card)])),
    month: month.map(card), seats,
    monthAdj, ready, readyIds, typed: { adj, seatAdj, lines: typed.lines || {}, work: typed.work || {}, ready: typed.ready || {}, by: typed.by || null, at: typed.at || null },
  };
}
async function saveTeamDay(user, body = {}) {
  if (kindFor(user) !== 'team') throw bad('Only a department team lead keeps this report.', 403);
  const today = NA.todayIst();
  if (!okDay(body.day) || body.day > today || dayDiff(body.day, today) > 60) throw bad('Pick a day of the last 60 days.');
  const t = await teamOf(user, body.team);
  const key = dayKey(user, body.day, t);
  const cur = (await readKey(key)) || {};
  const lines = { ...(cur.lines || {}) };
  TYPED.forEach((k) => { if (body.lines && typeof body.lines[k] === 'string') lines[k] = text(body.lines[k], 4000); });
  const work = { ...(cur.work || {}) };
  const ids = new Set((await teamMembers(user, t)).map((p) => p.id));
  Object.entries((body.work && typeof body.work === 'object' && body.work) || {}).forEach(([id, w]) => {
    if (!ids.has(id) || !w || typeof w !== 'object') return;
    work[id] = { ...(work[id] || {}) };
    ['first', 'second', 'next', 'cands', 'respNote', 'cSrc'].forEach((k) => { if (typeof w[k] === 'string') work[id][k] = text(w[k], 6000); });
    [...COUNTS, ...Object.values(SEATN)].forEach((k) => { if (w[k] !== undefined) work[id][k] = w[k] === '' ? '' : num(w[k]); });
  });
  const ready = { ...(cur.ready || {}) };
  READY.forEach((k) => { if (body.ready && body.ready[k] !== undefined) ready[k] = body.ready[k] === '' || body.ready[k] === null ? '' : num(body.ready[k]); });
  await write(user, key, { lines, work, ready, by: user.name || null, at: new Date().toISOString() });
  return { ok: true };
}

// ---- the BDE team lead's report over any dates ----------------------------------------------------------------------------------------------
// An agreement is ON PROCESS from the day a new client says it is interested until it is signed (founder 2026-12-10): it agrees to our terms,
// signs, and only then is it confirmed. So Interested and On process both count as on process; Signed ends it.
const AGR_STATUS = ['Interested', 'On process', 'Not interested', 'Signed'];
const signed = (c) => ['ACTIVE', 'SIGNED'].includes(c.agreementStatus);
const DEPTS = ['Education', 'Medical', 'Manufacturing'];
const deptRank = (d) => (DEPTS.includes(d) ? DEPTS.indexOf(d) : 9);
async function bdeRows() {
  const { parseBdeSeat } = require('./bdeDesk'); // eslint-disable-line global-require
  const t = await require('./bdeTeam').bdeTeamMembers(); // eslint-disable-line global-require
  return t.members.filter((m) => m.userId)
    .map((m) => ({ id: m.userId, name: m.name, seat: m.seat, label: m.seatLabel || '', dept: (m.seat && parseBdeSeat(m.seat).desk) || 'Other' }))
    .sort((a, b) => deptRank(a.dept) - deptRank(b.dept) || String(a.seat || 'ZZ').localeCompare(String(b.seat || 'ZZ')));
}
const ZERO = { out: 0, joined: 0, tl: 0, rec: 0, portal: 0, rej: 0, hold: 0 };
// why a requirement has no profile, from what is on it
function noProfileWhy(n, hasRecruiter) {
  const p = (k, one, many) => (n[k] ? `${n[k]} ${n[k] === 1 ? one : many}` : null);
  const waiting = [p('tl', 'with the team lead to check', 'with the team lead to check'), p('rec', 'with the recruiter', 'with the recruiter'),
    p('portal', 'applicant not checked yet', 'applicants not checked yet')].filter(Boolean);
  if (waiting.length) return `${waiting.join(', ')}${n.rej ? `; ${n.rej} rejected` : ''}`;
  if (n.rej) return `All ${n.rej} rejected`;
  if (n.hold) return `${n.hold} on hold`;
  return hasRecruiter ? 'The team has not added anybody yet' : 'No recruiter is on it yet';
}

const AGR_CLIENT = { id: true, name: true, bdeOwner: true, ownerDepartment: true, agreementStatus: true, agreementSignedAt: true, agreementSentAt: true, createdAt: true, status: true };
// every agreement that is being talked about: the lines the BDEs and their team lead add, and the agreements sent from TeamLink
async function agreementLines({ clients, H, today, nameId, clientDept, liveOf }) {
  const clientById = new Map(clients.map((c) => [c.id, c]));
  const isSigned = (id) => !!id && clientById.has(id) && signed(clientById.get(id));
  const leads = (await readPrefix('agrlead.')).map((r) => r.v);
  const withLead = new Set(leads.filter((l) => l.clientId).map((l) => l.clientId));
  const namedLead = new Set(leads.map((l) => low(l.name)));
  const signedName = new Set(clients.filter(signed).map((c) => low(c.name)));
  const shape = (l, extra) => ({
    id: l.id || null, clientId: l.clientId || null, name: l.name, b: l.bdeId || null, dept: l.dept || 'Other', status: l.status, via: l.via || '', since: l.since, expectedOn: l.expectedOn || '',
    note: l.note || '', gs: l.gs || null, statusOn: l.statusOn || l.since, days: Math.max(0, dayDiff(l.since, ['Signed', 'Not interested'].includes(l.status) ? (l.statusOn || today) : today)),
    left: l.expectedOn ? dayDiff(today, l.expectedOn) : null, ...extra,
  });
  // one typed earlier and since signed in TeamLink is done: it counts as signed, not as a line here
  const agreements = leads.filter((l) => !isSigned(l.clientId) && !(l.status !== 'Signed' && signedName.has(low(l.name)))).map((l) => shape(l, { jobs: liveOf.get(l.clientId) || 0 }));
  // ONLY WHAT THE BDE PUTS ON PROCESS (founder 2026-12-10: "respective bde client name add chesi, on process ani pedithe appudu adhi on process loki
  // vellali"; a college of a signed group was shown as a new agreement only because its record had no signed agreement): a client whose record says
  // nothing is listed apart, never counted. An agreement SENT from TeamLink is on process by itself.
  const oldUnsigned = []; // clients working with us whose signed agreement is not in TeamLink
  clients.filter((c) => !signed(c) && !withLead.has(c.id) && !namedLead.has(low(c.name)) && (c.status || 'Active') === 'Active').forEach((c) => {
    const n = liveOf.get(c.id) || 0;
    if (!['SENT', 'CONFIRMED'].includes(c.agreementStatus)) { oldUnsigned.push({ id: c.id, name: c.name, b: nameId(c.bdeOwner), dept: clientDept(c), jobs: n }); return; }
    agreements.push(shape({ clientId: c.id, name: c.name, bdeId: nameId(c.bdeOwner), dept: clientDept(c), status: 'On process', since: H.istDayOf(c.agreementSentAt || c.createdAt) }, { jobs: n, auto: true }));
  });
  return { agreements, oldUnsigned };
}
// the agreements on process now, for the Green Start responses page: each with b = the BDE's login
async function agreementsOnProcess() {
  const team = await bdeRows();
  const byName = new Map(team.map((m) => [low(m.name), m.id]));
  const byId = new Map(team.map((m) => [m.id, m]));
  const nameId = (n) => byName.get(low(n)) || null;
  const H = { istDayOf: (v) => (v ? new Date(new Date(v).getTime() + 330 * 60000).toISOString().slice(0, 10) : null) };
  const { isTest } = require('./atsHome'); // eslint-disable-line global-require
  const clients = (await prisma.client.findMany({ where: { marketingOnly: false }, select: AGR_CLIENT })).filter((c) => !isTest(c.name) && c.ownerDepartment);
  const { agreements } = await agreementLines({ clients, H, today: NA.todayIst(), nameId, clientDept: (c) => (byId.get(nameId(c.bdeOwner)) || {}).dept || c.ownerDepartment, liveOf: new Map() });
  return agreements.filter((l) => ['Interested', 'On process'].includes(l.status));
}

async function bdeDay(user, q = {}) {
  const today = NA.todayIst();
  let from = okDay(q.from) ? String(q.from) : today;
  let to = okDay(q.to) ? String(q.to) : from;
  if (to < from) [from, to] = [to, from];
  if (dayDiff(from, to) > 400) throw bad('Pick at most 400 days.');
  const p = { from, to, key: 'custom' };
  const inDays = (d) => !!d && d >= from && d <= to;
  const { H, rows, reqs, SO, recs } = await require('./atsHome').reportBase(user, { range: 'custom', from, to }); // eslint-disable-line global-require
  const team = await bdeRows();
  const byId = new Map(team.map((m) => [m.id, m]));
  const byName = new Map(team.map((m) => [low(m.name), m.id]));
  const nameId = (n) => byName.get(low(n)) || null;
  const bdeOf = (r) => (!r ? null : (r.bdeId && byId.has(r.bdeId) ? r.bdeId : nameId(r.client && r.client.bdeOwner)));
  const deptOfReq = (r) => { const b = byId.get(bdeOf(r)); if (b) return b.dept; return /non it medical/i.test(r.department || '') ? 'Medical' : (r.department || 'Other'); };
  const items = [];
  const addApp = (m, d, x, note) => {
    const r = x.a.requirement || {};
    items.push({ m, d, b: bdeOf(r), dept: deptOfReq(r), t: x.cand, s: r.title || '', c: (r.client && r.client.name) || '', n: note || '', to: `/candidates/${x.a.candidateId}` });
  };
  rows.forEach((x) => {
    const { a } = x;
    if (!x.pre && a.interviewAt && a.interviewStatus !== 'CANCELLED') {
      const d = H.istDayOf(a.interviewAt);
      if (inDays(d)) addApp('iv', d, x, interviewWord(x, today, H));
    }
    const so = SO.get(a.id);
    if (so && H.inPeriod(so, p)) addApp('sel', H.istDayOf(so), x);
    if (H.isJoined(x)) { const d = H.joinDay(x); if (inDays(d)) addApp('join', d, x, /^(part ?time|visiting)$/i.test(a.rollStatus || '') ? 'Visiting' : (a.rollStatus || '')); }
    if (H.rejectedIn(x, p)) addApp('rej', H.istDayOf(H.rejectedAt(x)), x);
  });
  const byApp = new Map(rows.map((x) => [x.a.id, x]));
  recs.forEach((r) => {
    const d = r.droppedOn && String(r.droppedOn).slice(0, 10);
    const x = byApp.get(r.applicationId);
    if (x && inDays(d)) addApp('drop', d, x, `Left after joining${r.dropReason ? ` · ${r.dropReason}` : ''}`);
  });
  H.noJoinOf(rows, recs).forEach(({ x, day }) => { if (inDays(day)) addApp('drop', day, x, 'Did not join'); });

  const importDays = NA.snapshot().importDays || new Set();
  const isLive = (r) => V.REQUIREMENT_LIVE_STATUSES.includes(r.status);
  const jobs = reqs.filter((r) => !r.internal);
  jobs.forEach((r) => {
    const d = H.istDayOf(r.createdAt);
    if (inDays(d) && !importDays.has(d)) items.push({ m: 'req', d, b: bdeOf(r), dept: deptOfReq(r), t: r.title, s: '', c: (r.client && r.client.name) || '', n: isLive(r) ? 'Open' : 'Closed', to: `/requirements/${r.id}` });
  });

  // agreements
  const clients = (await prisma.client.findMany({
    where: { AND: [S.clientWhere(user), { marketingOnly: false }] },
    select: AGR_CLIENT,
  })).filter((c) => !H.isTest(c.name) && c.ownerDepartment);
  const clientDept = (c) => { const b = byId.get(nameId(c.bdeOwner)); return b ? b.dept : c.ownerDepartment; };
  clients.forEach((c) => {
    const d = signed(c) && c.agreementSignedAt ? H.istDayOf(c.agreementSignedAt) : null;
    if (inDays(d)) items.push({ m: 'agr', d, b: nameId(c.bdeOwner), dept: clientDept(c), t: c.name, s: '', c: '', n: 'Agreement signed', to: `/clients/${c.id}` });
  });
  const liveOf = new Map();
  jobs.filter(isLive).forEach((r) => liveOf.set(r.clientId, (liveOf.get(r.clientId) || 0) + 1));
  const { agreements, oldUnsigned } = await agreementLines({ clients, H, today, nameId, clientDept, liveOf });
  agreements.filter((l) => l.status === 'Signed' && inDays(l.statusOn))
    .forEach((l) => items.push({ m: 'agr', d: l.statusOn, b: l.b, dept: l.dept, t: l.name, s: '', c: '', n: l.note || 'Agreement signed', to: l.clientId ? `/clients/${l.clientId}` : null }));

  // open requirements with no profile in front of the BDE / client, and why
  const live = jobs.filter(isLive);
  const counts = await chunk(live.map((r) => r.id), (part) => prisma.application.groupBy({ by: ['requirementId', 'stage'], where: { requirementId: { in: part } }, _count: { _all: true } }));
  const kind = (s) => {
    if (['JOINED', 'HIRED'].includes(s)) return 'joined';
    if (PROCESS.includes(s)) return 'out';
    return { TL_REVIEW: 'tl', REJECTED: 'rej', HOLD: 'hold', NEW: 'portal' }[s] || 'rec';
  };
  const onReq = new Map();
  counts.forEach((c) => {
    if (!onReq.has(c.requirementId)) onReq.set(c.requirementId, { ...ZERO });
    onReq.get(c.requirementId)[kind(c.stage)] += c._count._all;
  });
  const why = new Map((await readPrefix('noprofile.')).map((r) => [r.key.slice('noprofile.'.length), r.v]));
  const noProfile = live.filter((r) => { const n = onReq.get(r.id) || ZERO; return !n.out && n.joined < Math.max(1, r.openings || 1); }).map((r) => {
    const typed = why.get(r.id);
    return {
      id: r.id, t: r.title, c: (r.client && r.client.name) || '', b: bdeOf(r), dept: deptOfReq(r), days: Math.max(0, dayDiff(H.istDayOf(r.createdAt), today)),
      why: noProfileWhy(onReq.get(r.id) || ZERO, !!(r.recruiterId || String(r.recruiterIds || '').split(',').some((v) => v.trim()))),
      reason: typed ? typed.reason : '', reasonBy: typed ? typed.by : null, reasonOn: typed ? String(typed.at).slice(0, 10) : null,
    };
  }).sort((a, b) => a.days - b.days);

  // what each BDE did by phone / mail / WhatsApp on each day (typed)
  const typedRows = team.length ? await prisma.appSetting.findMany({ where: { OR: team.map((m) => ({ key: { gte: `bdeday.${m.id}.${from}`, lte: `bdeday.${m.id}.${to}` } })) } }) : [];
  const typed = typedRows.map((r) => { const [, id, day] = r.key.split('.'); const v = parse(r) || {}; return { b: id, d: day, calls: num(v.calls), mail: num(v.mail), wa: num(v.wa), ref: num(v.ref) }; });
  // the numbers the BDE team lead typed over, by day and department
  const nums = Object.fromEntries((await prisma.appSetting.findMany({ where: { key: { gte: `bdenum.${from}`, lte: `bdenum.${to}` } } })).map((r) => [r.key.slice('bdenum.'.length), parse(r) || {}]));
  return {
    nums,
    kind: 'bde', from, to, today, team, items, agreements, oldUnsigned, noProfile, typed, statuses: AGR_STATUS,
    clients: clients.filter((c) => !signed(c)).map((c) => ({ id: c.id, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

const needBdeTl = (user) => { if (kindFor(user) !== 'bde') throw bad('Only the BDE team lead keeps this report.', 403); };
async function saveBdeDay(user, body = {}) {
  needBdeTl(user);
  if (!okDay(body.day) || body.day > NA.todayIst()) throw bad('Pick today or an earlier day.');
  if (!(await bdeRows()).some((m) => m.id === body.bdeId)) throw bad('That BDE is not in the team.');
  const key = `bdeday.${body.bdeId}.${body.day}`;
  const out = { ...((await readKey(key)) || {}) };
  ['calls', 'mail', 'wa', 'ref'].forEach((k) => { if (body[k] !== undefined) out[k] = num(body[k]); });
  await write(user, key, out);
  return { ok: true };
}
const BDENUM = ['agr', 'proc', 'req', 'iv', 'wait', 'sel', 'rej', 'mailYes', 'waYes', 'join'];
async function saveBdeNums(user, body = {}) {
  needBdeTl(user);
  if (!okDay(body.day) || body.day > NA.todayIst()) throw bad('Pick today or an earlier day.');
  if (!DEPTS.includes(body.dept)) throw bad('Pick the department.');
  const key = `bdenum.${body.day}`;
  const cur = (await readKey(key)) || {};
  const mine = { ...(cur[body.dept] || {}) };
  BDENUM.forEach((k) => { if (body.nums && body.nums[k] !== undefined) mine[k] = given(body.nums[k]) ? num(body.nums[k]) : ''; });
  await write(user, key, { ...cur, [body.dept]: mine });
  return { ok: true };
}
async function saveAgreement(user, body = {}) {
  const today = NA.todayIst();
  const team = await bdeRows();
  // the BDE team lead keeps everybody's lines, a BDE their own (founder 2026-12-10)
  const self = kindFor(user) === 'bde' ? null : team.find((m) => m.id === user.id);
  if (kindFor(user) !== 'bde' && !self) throw bad('Only the BDE team keeps the agreements.', 403);
  const id = /^[a-f0-9]{12}$/.test(String(body.id || '')) ? String(body.id) : null;
  const cur = id ? await readKey(`agrlead.${id}`) : null;
  if (id && !cur) throw bad('That line is not there any more.', 404);
  if (self && cur && cur.bdeId !== self.id) throw bad('That agreement is another BDE’s.', 403);
  if (cur && body.remove) {
    await prisma.appSetting.delete({ where: { key: `agrlead.${id}` } });
    await logAudit({ userId: user.id, action: `Agreement line removed: ${cur.name}`, entity: 'AgreementLead', entityId: id });
    return { ok: true };
  }
  if (!AGR_STATUS.includes(body.status)) throw bad('Pick Interested, On process, Not interested or Signed.');
  let name = text(body.name, 160).trim() || (cur && cur.name) || '';
  const known = !cur && !body.clientId && name ? (await prisma.client.findMany({ where: { marketingOnly: false }, select: { id: true, name: true, agreementStatus: true } })).find((c) => low(c.name) === low(name)) : null;
  if (known && signed(known)) throw bad(`${known.name} is already our client: the agreement is signed.`);
  let clientId = cur ? cur.clientId : (body.clientId ? String(body.clientId) : (known && known.id) || null);
  let client = null;
  if (clientId) {
    client = await prisma.client.findFirst({ where: { AND: [{ id: clientId }, S.clientWhere(user)] }, select: { id: true, name: true, bdeOwner: true } });
    if (!client && !known) throw bad('That client was not found.', 404);
    if (client) name = client.name; else clientId = null; // another desk's client: kept by its name only
  }
  if (!name) throw bad('Type the company name.');
  if (body.expectedOn && !okDay(body.expectedOn)) throw bad('The expected date is not right.');
  if (body.since && (!okDay(body.since) || body.since > today)) throw bad('The date is not right.');
  const own = client && team.find((m) => low(m.name) === low(client.bdeOwner));
  const bde = self || team.find((m) => m.id === body.bdeId) || (cur && team.find((m) => m.id === cur.bdeId)) || own;
  if (!bde) throw bad('Pick the BDE.');
  // one line per client: adding the same client again changes its line
  const same = !id && clientId ? (await readPrefix('agrlead.')).map((r) => r.v).find((l) => l.clientId === clientId) : null;
  const old = cur || same || null;
  if (self && old && old.bdeId !== self.id) throw bad(`${name} is already on ${(team.find((m) => m.id === old.bdeId) || {}).name || 'another BDE'}’s list.`);
  const key = (old && old.id) || crypto.randomBytes(6).toString('hex');
  const keep = (k) => (body[k] !== undefined ? body[k] : (old && old[k]) || '');
  const value = {
    id: key, clientId: clientId || null, name, bdeId: bde.id, dept: bde.dept, status: body.status, via: ['Mail', 'WhatsApp', 'Call', 'Meeting'].includes(keep('via')) ? keep('via') : '',
    since: body.since || (old && old.since) || today, expectedOn: okDay(keep('expectedOn')) ? keep('expectedOn') : '', note: text(keep('note'), 600).trim(),
    gs: text(keep('gs'), 160), // the Green Start reply it came from
    statusOn: old && old.status === body.status ? (old.statusOn || today) : today, by: user.name || null, at: new Date().toISOString(),
  };
  await write(user, `agrlead.${key}`, value);
  await logAudit({ userId: user.id, action: `Agreement ${body.status}: ${name}`, entity: 'AgreementLead', entityId: key, fromValue: old ? old.status : null, toValue: body.status });
  return { ok: true, id: key };
}
async function saveNoProfile(user, body = {}) {
  needBdeTl(user);
  const r = await prisma.requirement.findFirst({ where: { AND: [{ id: String(body.requirementId || '') }, S.requirementWhere(user)] }, select: { id: true } });
  if (!r) throw bad('That requirement was not found.', 404);
  const reason = text(body.reason, 400).trim();
  const key = `noprofile.${r.id}`;
  if (!reason) await prisma.appSetting.deleteMany({ where: { key } });
  else await write(user, key, { reason, by: user.name || null, at: new Date().toISOString() });
  await logAudit({ userId: user.id, action: `Why no profile: ${reason || '(cleared)'}`, entity: 'Requirement', entityId: r.id });
  return { ok: true };
}

async function report(user, q) {
  const kind = kindFor(user);
  if (kind === 'bde') return bdeDay(user, q);
  if (kind === 'team') return teamDay(user, q);
  if (isRecruiter(user)) return teamDay(user, q, true);
  return { kind: null };
}
async function save(user, body = {}) {
  if (body.what === 'team') return saveTeamDay(user, body);
  if (body.what === 'bde') return saveBdeDay(user, body);
  if (body.what === 'bdenum') return saveBdeNums(user, body);
  if (body.what === 'agreement') return saveAgreement(user, body);
  if (body.what === 'noprofile') return saveNoProfile(user, body);
  throw bad('Nothing to save.');
}

// ?part=campaigns: the WhatsApp campaigns of those days - a team lead's own people's (by who sent it, or the seat number in its name: edu3_data...),
// the BDE team lead's whole team's
async function campaignsFor(user, q = {}) {
  const kind = kindFor(user);
  if (!kind) return { kind: null, list: [] };
  const today = NA.todayIst();
  const from = okDay(q.from) ? String(q.from) : today;
  const to = okDay(q.to) && q.to >= from ? String(q.to) : from;
  const C = require('./dayCampaigns'); // eslint-disable-line global-require
  if (kind === 'bde') return { kind, ...(await C.campaigns('BDE', from, to)) };
  const t = await teamOf(user, q.team);
  const people = await teamMembers(user, t);
  if (!people.length) return { kind: null, list: [] };
  const out = await C.campaigns(t.dept, from, to);
  const byName = new Map(people.map((p) => [low(p.name), p]));
  const seatNo = new Map(people.filter((p) => p.seat).map((p) => [String(Number((/\d+$/.exec(p.seat) || [])[0])), p]));
  const list = out.list.map((c) => {
    const no = /^(?:edu|med|man|mfg)[\s_-]*0*(\d{1,2})(?!\d)/i.exec(c.name);
    const p = byName.get(low(c.by)) || (no && seatNo.get(no[1])) || null;
    return { ...c, userId: p ? p.id : null, seat: p ? p.label : '' };
  }).filter((c) => c.userId);
  return { kind, ...out, list };
}
// THE DAILY REPORTS PAGE (founder 2026-12-10: every report for the Super Admin and the Developer login): the teams that have one, with whose card it
// is - the person in the team's lead seat now; an Education team with an empty lead seat is kept by the other Education lead (teamOf above).
async function reportTeams() {
  const seats = (await prisma.position.findMany({
    where: { department: { in: ['Education', 'Medical', 'Manufacturing', 'BDE'] } },
    select: { code: true, department: true, team: true, assignments: { where: { toDate: null }, select: { employee: { select: { name: true, userId: true } } } } },
  })).filter((p) => /(^|[^a-z])tl$/i.test(p.code));
  const ids = seats.flatMap((p) => p.assignments.map((a) => a.employee.userId)).filter(Boolean);
  const active = new Set((await prisma.user.findMany({ where: { id: { in: ids }, status: 'Active' }, select: { id: true } })).map((u) => u.id));
  const holder = (p) => (p.assignments.find((a) => active.has(a.employee.userId)) || {}).employee || null;
  const letter = (p) => (/^education$/i.test(p.department) && (/([AB])\s*$/.exec(p.team || '') || [])[1]) || '';
  const RANK = ['Education', 'Medical', 'Manufacturing', 'BDE'];
  return seats.map((p) => {
    const L = letter(p);
    const cover = !holder(p) && L ? seats.find((x) => x !== p && letter(x) && holder(x)) : null;
    const who = holder(p) || (cover && holder(cover));
    return { key: p.code, kind: p.department === 'BDE' ? 'bde' : 'team', label: p.department === 'BDE' ? 'BDE team' : `${p.department}${L ? ` Team ${L}` : ''}`, dept: p.department, team: L, lead: who ? String(who.name).trim() : null, userId: who ? who.userId : null };
  }).sort((a, b) => RANK.indexOf(a.dept) - RANK.indexOf(b.dept) || a.team.localeCompare(b.team));
}
module.exports = { report, save, kindFor, isRecruiter, campaignsFor, reportTeams, agreementsOnProcess, teamOf, teamMembers, dayKey };
