// ---------------------------------------------------------------------------
// WORKERS — everyone who worked ATS records, current and former, and WHICH
// records are theirs. Defined once, here, and read by every ATS person filter:
//
//   GET /api/ats/workers            the Recruiter / TL / BDE filter lists
//   GET /api/requirements/workers   the older Requirements-only shape
//   Candidates, Interview Calendar, Recruiter & BDE (Show former), ATS
//   Reports — "filter by this person" means the SAME thing on all of them.
//
// A PERSON is a login (u:<userId>) or, for somebody who never had one or has
// left, a name (n:<lower-cased name>). A name that matches a login IS that
// login, so one person is never two options. The values the screens send:
//   id:<userId>   a person who can sign in today in that role
//   name:<name>   anyone else — a recruiter who has left, whose work came in
//                 with a tracker and is attributed by name
// Both are accepted everywhere (and the ATS Reports' own u:/n: keys too).
//
// ATTRIBUTION — whose record an application is. One rule, used by the list
// filters AND the reports, so a filtered list and a report figure agree:
//   Recruiter  the owner on its follow-up record (imported trackers carry the
//              recruiter, seat and TL there — including people who have left)
//              → otherwise the requirement's recruiter
//              → otherwise the last real person with a Recruiter role who
//                moved it (stage events; the importers' placeholder actors
//                "Imported — …" are not people)
//   Seat       the seat stamped on that same record (follow-up / stage event),
//              otherwise the requirement's own seat
//   TL         the TL on its follow-up record → the requirement's TL → a TL
//              who moved it
//   BDE        the requirement's BDE → the BDE on its follow-up → a BDE who
//              moved it
//
// SEATS come from PositionAssignment (Position.kind TL / RECRUITER; BDE seats
// by their code). A same-day tenure is a data-entry stub and was never held.
//
// SCOPE — the lists are built from records inside the caller's scope
// (utils/scope.js applicationWhere / requirementWhere) plus the seats and
// logins of their own team: a TL sees their team's people (current and
// former holders of their seats), a recruiter sees only themselves, Super
// Admin / Admin / Manager everyone.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const {
  applicationWhere, requirementWhere, clientWhere, atsScopeOf: scopeOf,
} = require('./scope');

const ROLES = ['RECRUITER', 'TL', 'BDE'];
const ROLE_LABEL = { RECRUITER: 'Recruiter', TL: 'TL', BDE: 'BDE' };
const LIST_OF = { RECRUITER: 'recruiters', TL: 'tls', BDE: 'bdes' };
const LEFT_STATUSES = ['Relieved', 'Exited', 'Exit Process'];

const clean = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
// "P. Anitha" and "P.Anitha" are one name (the sheets type both)
const nameKey = (v) => clean(v).toLowerCase().replace(/\.\s+/g, '.');
const csv = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
// The importers wrote "Imported — Medical tracker" etc. as the actor of the
// stage moves they created. That is a process, not a person.
const isPlaceholderName = (n) => {
  const k = nameKey(n);
  return !k || k.startsWith('imported') || k === 'system';
};
// A same-day tenure is a stub (a seat typed in and corrected the same day).
const realTenure = (a) => !(a.toDate && a.toDate <= a.fromDate);

// a follow-up owned by the BDE / TL side (the automatic client-step tasks) is not the recruiter's work
const NOT_RECRUITER_FU = (f) => ['BDE', 'TL'].includes(roleOfLabel(f && f.ownerRole));

// A TEAM LEAD'S OWN CANDIDATE (founder 2026-11-28: "TLs kuda joinings istharu ... vallaki kuda konni joinings vuntai"): when a TL /
// STL added the person themselves (the first history row, New, is theirs) and no recruiter has worked them (no recruiter
// follow-up), the TL is this person's recruiter - their joining counts for them, not for the job's main recruiter.
function sourcedByLead(evs) {
  const e = (evs || []).find((x) => !x.fromStage && x.toStage === 'NEW');
  if (!e || !e.actorUserId) return null;
  const k = String(e.actorRole || '').trim().toUpperCase();
  return ['TL', 'STL', 'TEAM_LEAD'].includes(k) ? e : null;
}

function roleOfLabel(r) {
  const k = String(r || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (k === 'RECRUITER') return 'RECRUITER';
  if (k === 'TL' || k === 'TEAM_LEAD') return 'TL';
  if (k === 'BDE') return 'BDE';
  return null;
}

// Which list a seat's holders belong on. Position.kind decides (TL /
// RECRUITER); BDE seats are recorded as OTHER and are known by their code.
// With no kind recorded, the code pattern (…-TL = TL) stands in.
function seatRole(p) {
  if (!p) return null;
  if (p.kind === 'TL') return 'TL';
  if (p.kind === 'RECRUITER') return 'RECRUITER';
  if (p.kind === 'STL') return null;
  const code = String(p.code || '');
  if (/\bBDE\b/i.test(code) || /^bde$/i.test(clean(p.department))) return 'BDE';
  if (p.kind === undefined || p.kind === null) return /-\s*TL$/i.test(code) ? 'TL' : 'RECRUITER';
  return null;
}

// Stage events that were made by a person (not an importer).
const REAL_EVENT = {
  OR: [
    { actorUserId: { not: null } },
    { AND: [{ actorName: { not: null } }, { NOT: { actorName: { startsWith: 'Imported' } } }, { NOT: { actorName: 'System' } }] },
  ],
};
const realActor = (e) => !!e.actorUserId || !isPlaceholderName(e.actorName);

// A SHORT FORM OF A NAME (founder 2026-11-10: "m sirisha anna, masabattula sirisha anna okarey"): the joining sheets write
// "M.Sai Sirisha" for the login "Masabattula Sai Sirisha", and an exact match made them two people on every count. A typed name
// with at least one initial fits a full name when its words are the full name's words in order and each initial is the first
// letter of one of the remaining words, with no word left over. Used only when the exact name finds nobody, and only when ONE
// person fits.
const nameTokens = (v) => clean(v).toLowerCase().replace(/[^a-z\s.]/g, ' ').split(/[\s.]+/).filter(Boolean);
function shortFormFits(typed, full) {
  const T = nameTokens(typed);
  const U = nameTokens(full);
  const inits = T.filter((t) => t.length === 1);
  const words = T.filter((t) => t.length > 1);
  if (!inits.length || !words.length || !words.some((w) => w.length >= 3) || T.length !== U.length) return false;
  const used = new Array(U.length).fill(false);
  let from = 0;
  for (const w of words) {
    let i = from;
    while (i < U.length && U[i] !== w) i += 1;
    if (i >= U.length) return false;
    used[i] = true; from = i + 1;
  }
  const rest = U.filter((_, i) => !used[i]);
  return rest.length === inits.length && rest.every((u, i) => u.startsWith(inits[i]));
}
// A NAME WITHOUT THE SURNAME (founder 2026-11-10: the history says "Bhanu teja", the login is "Gundala Bhanu Teja"): two or more
// words, each of 3+ letters, that are words of the full name side by side. A single first name ("Sravanthi") is never matched.
function partOfName(typed, full) {
  const T = nameTokens(typed);
  const U = nameTokens(full);
  if (T.length < 2 || T.length >= U.length || T.some((t) => t.length < 3)) return false;
  for (let i = 0; i + T.length <= U.length; i += 1) if (T.every((t, j) => U[i + j] === t)) return true;
  return false;
}
// the ONE name in `names` that `typed` is a short form of, else null (none, or more than one person fits)
function shortFormOf(typed, names) {
  const hasInitial = nameTokens(typed).some((t) => t.length === 1);
  const fitsIt = hasInitial ? shortFormFits : partOfName;
  const fits = [...new Set(names.filter((n) => n && fitsIt(typed, n)).map(nameKey))];
  return fits.length === 1 ? fits[0] : null;
}

// NAMES THE FOUNDER CONFIRMED ARE ONE PERSON (the automatic rules never match a single first name - it could be two people):
// the name as typed in the sheets -> the login's name.
//   2026-11-10 "Bhavana anna, Gandrathi Bhavana anna okarey" (the Team lead list showed both)
//   2026-11-10 "edu1 to edu5 usha team": the Education sheets' TL "D.Usha" is D.Leela Usha Sri
const CONFIRMED_NAMES = new Map([
  ['bhavana', 'gandrathi bhavana'],
  ['d.usha', 'd.leela usha sri'],
  //   2026-11-13 "P.Tejasri" (surname-initial · first name) is the recruiter Teja sri Palavalasa — her joinings
  //   were credited under "P.Tejasri" and so read zero on her own login until this alias linked the two.
  ['p.tejasri', 'teja sri palavalasa'],
  //   2026-11-17 "gundala chandra keerthana, keerthana iddharu same" (the TL list showed both; the only Keerthana login is TL460)
  ['keerthana', 'gundala chandra keerthana'],
  //   2026-12-09 "sneha approximate ga 10 to 20 madhyalo ichindhi joinings but ikkada only 5 ey chupisthunnai": the joining sheets
  //   name her "B.Sneha" (seat EDU-1, Bapanapalli); the short form did not reach her login, so 14 joinings sat under a name of their own.
  //   (G. Sneha of 2025 is another person and stays as she is.)
  ['b.sneha', 'sneha bharghavi bapanapalli'],
  //   2026-12-09 "koushik oka joining icharu, swetha koushika - but ikkada chupinchtlehdu": the joinings sheet wrote "Koushik" (MED-5);
  //   the only Koushik login is B Koushik, and his own application holds Dr. Swetha Koshika (Nova, joined 9 Nov 2026).
  ['koushik', 'b koushik'],
]);

// EDUCATION'S TWO TEAMS GO BY THE SEAT (founder 2026-11-10: "edu1 to edu5 usha team - edu team a, edu6 to edu10 sirisha team -
// edu team b"). The sheets' TL column was often blank, "mamatha" (the manager) or the other team's TL; the seat says the team.
const EDU_SEAT_TEAMS = [
  { from: 1, to: 5, team: 'Edu Team A', tl: 'D.Leela Usha Sri' },
  { from: 6, to: 10, team: 'Edu Team B', tl: 'Masabattula Sai Sirisha' },
];
// the Education manager: written as the TL on some rows ("mamatha"), the team's own TL is meant
const EDU_MANAGERS = ['Mamatha Dara'];
function eduTeamOfSeat(seat) {
  const m = /^edu[\s_-]*0*(\d{1,2})$/i.exec(String(seat || '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  return EDU_SEAT_TEAMS.find((x) => n >= x.from && n <= x.to) || null;
}

// --- People directory ---------------------------------------------------------
// Resolves (userId, name) to ONE person, the way ATS Reports always has.
function makeResolver(users) {
  const byId = new Map(users.map((u) => [u.id, u]));
  const byName = new Map();
  users.forEach((u) => { const k = nameKey(u.name); if (k && !byName.has(k)) byName.set(k, u); });
  const asPerson = (u) => ({ key: `u:${u.id}`, userId: u.id, label: u.name, team: u.team || null, status: u.status || null });
  const shortCache = new Map();
  const byShort = (name) => {
    const k = nameKey(name);
    if (!shortCache.has(k)) {
      // one person among everyone, else one among the active logins
      const all = shortFormOf(name, users.map((u) => u.name));
      const hit = all || shortFormOf(name, users.filter((u) => (u.status || 'Active') === 'Active').map((u) => u.name));
      shortCache.set(k, hit ? byName.get(hit) || null : null);
    }
    return shortCache.get(k);
  };
  const person = (id, name) => {
    if (id && byId.has(id)) return asPerson(byId.get(id));
    const u = byName.get(nameKey(name)) || byName.get(CONFIRMED_NAMES.get(nameKey(name)) || '') || (clean(name) ? byShort(name) : null);
    if (u) return asPerson(u);
    return clean(name) ? { key: `n:${nameKey(name)}`, userId: null, label: clean(name), team: null } : null;
  };
  person.userById = byId;
  person.userByName = byName;
  return person;
}

async function loadDirectory() {
  const [users, employees, eduSeats] = await Promise.all([
    prisma.user.findMany({
      select: {
        id: true, name: true, team: true, status: true, atsRole: true, atsAccess: true,
        atsDepartment: true, atsScopeDepartments: true, atsScopeClients: true,
      },
    }),
    prisma.employee.findMany({
      select: { id: true, name: true, userId: true, department: true, employmentStatus: true, dateOfJoining: true, tl: true },
    }),
    // who sat in which Education seat, from when to when (the team of the work, eduTeamOfSeat)
    prisma.positionAssignment.findMany({
      where: { position: { code: { startsWith: 'EDU' } } },
      select: { employeeId: true, fromDate: true, toDate: true, position: { select: { code: true } } },
    }).catch(() => []),
  ]);
  const person = makeResolver(users);
  const userOfEmp = new Map(employees.filter((e) => e.userId).map((e) => [e.id, e.userId]));
  const seatsByUser = new Map();
  eduSeats.forEach((x) => {
    const u = userOfEmp.get(x.employeeId);
    if (!u || !eduTeamOfSeat(x.position.code)) return;
    if (!seatsByUser.has(u)) seatsByUser.set(u, []);
    seatsByUser.get(u).push({ code: x.position.code, from: x.fromDate || '0000-00-00', to: x.toDate || '9999-99-99' });
  });
  // the Education seat a login sat in on that day, else null
  person.eduSeatAt = (userId, at) => {
    const list = userId && seatsByUser.get(userId);
    if (!list) return null;
    const d = new Date(at || Date.now()).toISOString().slice(0, 10);
    const hit = list.find((x) => x.from <= d && d <= x.to);
    return hit ? hit.code : null;
  };
  // the day each login started here (HR > the employee's Date of joining), for creditAt(): a step done before that day was
  // somebody else's work. No date on file = no limit.
  const startByUser = new Map();
  employees.forEach((e) => { if (e.userId && e.dateOfJoining) startByUser.set(e.userId, new Date(e.dateOfJoining).getTime()); });
  person.startOf = (userId) => (userId && startByUser.get(userId)) || null;
  const empByUser = new Map();
  const empByName = new Map();
  employees.forEach((e) => {
    if (e.userId) empByUser.set(e.userId, e);
    const k = nameKey(e.name);
    if (k && !empByName.has(k)) empByName.set(k, e);
  });
  const empById = new Map(employees.map((e) => [e.id, e]));
  // the one Recruiter in the HR department on that day (joined before it - their own first day is somebody else's work - and not yet left).
  // From December 2026, the month the founder asked: earlier months read as before.
  const HR_NAMED_FROM = '2026-12-01';
  const istDay = (v) => new Date(new Date(v).getTime() + 19800000).toISOString().slice(0, 10);
  const hrRecruiters = users.filter((u) => u.atsRole === 'RECRUITER').map((u) => ({ u, e: empByUser.get(u.id) }))
    .filter(({ e }) => e && e.department === 'HR' && e.dateOfJoining);
  const gone = new Set(hrRecruiters.filter(({ e }) => ['Relieved', 'Exited', 'Terminated'].includes(e.employmentStatus)).map(({ e }) => e.id));
  const lastDays = gone.size ? await require('./exitDate').exitDatesFor([...gone]).catch(() => new Map()) : new Map();
  person.hrRecruiterOn = (day) => {
    if (!day || Number.isNaN(new Date(day).getTime())) return null;
    const d = istDay(day);
    if (d < HR_NAMED_FROM) return null;
    const hits = hrRecruiters.filter(({ e }) => istDay(e.dateOfJoining) < d && (!gone.has(e.id) || !!(lastDays.get(e.id) && d <= lastDays.get(e.id).date)));
    return hits.length === 1 ? person(hits[0].u.id) : null;
  };
  // each login's team lead in HRMS (Employee > TL), for teamLeadOf()
  person.tlOf = (userId) => { const e = userId && empByUser.get(userId); return (e && e.tl && String(e.tl).trim()) || null; };
  return { users, employees, person, empByUser, empByName, empById };
}

// Every spelling on file that is this name (case / spacing), so an exact
// SQL match finds all of them — SQLite compares text case-sensitively.
async function nameVariantsFor(keys) {
  const SN = require('./sameName'); // eslint-disable-line global-require
  const want = new Set(keys.map(SN.key).filter(Boolean)); // "N. Janathri" is "N Janathri"
  if (!want.size) return [];
  const [o, t, b, rt, ev] = await Promise.all([
    prisma.applicationFollowUp.groupBy({ by: ['ownerName'], where: { ownerName: { not: null } }, _count: { _all: true } }),
    prisma.applicationFollowUp.groupBy({ by: ['tlName'], where: { tlName: { not: null } }, _count: { _all: true } }),
    prisma.applicationFollowUp.groupBy({ by: ['bdeName'], where: { bdeName: { not: null } }, _count: { _all: true } }),
    prisma.requirement.groupBy({ by: ['tl'], where: { tl: { not: null } }, _count: { _all: true } }),
    prisma.applicationStageEvent.groupBy({ by: ['actorName'], where: REAL_EVENT, _count: { _all: true } }),
  ]);
  const out = new Set();
  // a short form on file ("M.Sai Sirisha") is a spelling of the person it resolves to
  const person = makeResolver(await prisma.user.findMany({ select: { id: true, name: true, status: true } }));
  const take = (v) => { if (v && (want.has(SN.key(v)) || (() => { const p = person(null, v); return !!(p && p.userId && want.has(SN.key(p.label))); })())) out.add(v); };
  o.forEach((g) => take(g.ownerName));
  t.forEach((g) => take(g.tlName));
  b.forEach((g) => take(g.bdeName));
  rt.forEach((g) => take(g.tl));
  ev.forEach((g) => take(g.actorName));
  return [...out];
}

// "id:…" / "name:…" (and the reports' "u:…" / "n:…", and a bare id or name)
// -> { key, userId, label, names[] }.
async function resolvePersonValue(value, dir) {
  const v = clean(value);
  if (!v) return null;
  const d = dir || await loadDirectory();
  let p = null;
  const rest = v.slice(v.indexOf(':') + 1);
  if (v.startsWith('id:') || v.startsWith('u:')) {
    const u = d.person.userById.get(rest);
    p = u ? d.person(u.id) : { key: `u:${rest}`, userId: rest, label: rest };
  } else if (v.startsWith('name:') || v.startsWith('n:')) {
    p = d.person(null, rest);
  } else {
    p = d.person.userById.has(v) ? d.person(v) : d.person(null, v);
  }
  if (!p) return null;
  p.names = await nameVariantsFor([p.label]);
  if (p.label && !p.names.includes(p.label)) p.names.push(p.label);
  return p;
}

// A joining nobody is credited with: our own hire is HR's, a client's is an earlier recruiter's (founder 2026-12-11: the people on the HRMS rolls
// marked Joined / Dropped in internal hiring). Our own hire goes to the recruiter in HR by name (founder 2026-12-11: "Manojna is the internal HR,
// not separately"); with nobody (or more than one) to name, it stays on the "Internal hiring (HR)" row.
const uncredited = (internal, person, day) => {
  if (!internal) return { key: 'n:earlier recruiter', userId: null, label: 'Earlier recruiter (not recorded)', team: null };
  return (person && person.hrRecruiterOn && person.hrRecruiterOn(day)) || { key: 'n:internal hiring', userId: null, label: 'Internal hiring (HR)', team: null };
};

// --- Attribution ----------------------------------------------------------------
const lastOf = (rows, pred) => {
  for (let i = (rows || []).length - 1; i >= 0; i -= 1) if (pred(rows[i])) return rows[i];
  return null;
};

// fus / evs oldest first. `person` from makeResolver().
function attribute(req, fus, evs, person) {
  const r = req || {};
  const evOf = (role) => lastOf(evs, (e) => roleOfLabel(e.actorRole) === role && realActor(e));
  let recruiter = null;
  let seat = null;
  // the RECRUITER's follow-up: the automatic client-step tasks ("Chase the client for feedback", owner role BDE / TL) name the BDE,
  // who must not become the candidate's recruiter or take the recruiter's joining (lifecycle test 2026-11-17)
  const ownerFu = lastOf(fus, (x) => (x.ownerName || x.ownerUserId) && !NOT_RECRUITER_FU(x));
  if (ownerFu) {
    recruiter = person(ownerFu.ownerUserId, ownerFu.ownerName);
    seat = clean(ownerFu.ownerPositionCode) || r.positionCode || null;
  }
  if (!recruiter) {
    const lead = sourcedByLead(evs);
    if (lead) { recruiter = person(lead.actorUserId, lead.actorName); seat = clean(lead.actorPositionCode) || null; }
  }
  // THE RECRUITER WHO ADDED IT (founder 2026-12-09: "divya - adhi medical maneesha profile. bhavna dhanalo endhuku vachinhi"): with no
  // recruiter follow-up yet (only the BDE's automatic "chase the client" task), the recruiter who put the person on this requirement
  // comes before the requirement's first recruiter - a requirement shared across teams no longer hands that recruiter's profile to
  // the other team. Portal / import rows have no recruiter as their first step and keep the old order. Education is left out: its
  // seats decide whose profile it is (founder 2026-11-28, edu-seats).
  let byAdder = false;
  if (!recruiter && !/^education/i.test(String(r.department || ''))) {
    const first = (evs || [])[0];
    if (first && !first.fromStage && first.actorUserId && realActor(first) && roleOfLabel(first.actorRole) === 'RECRUITER') {
      const p = person(first.actorUserId, first.actorName);
      if (p) { recruiter = p; seat = clean(first.actorPositionCode) || null; byAdder = true; }
    }
  }
  // EDUCATION, NO RECRUITER FOLLOW-UP YET: the profile's owner before the requirement's named recruiter (founder 2026-12-12, Team leads table:
  // N Saikumar's profiles on Ashravya's requirement read under Ashravya and Usha, while the Team B number already counts them) - the same
  // person utils/applicationSeat.js eduTeamOfApp reads; callers that do not pass ownerId keep the old order
  if (!recruiter && r.ownerId && /^education/i.test(String(r.department || ''))) {
    const p = person(r.ownerId);
    if (p) { recruiter = p; seat = (person.eduSeatAt && person.eduSeatAt(p.userId, null)) || null; } // their own seat names the team's TL
  }
  if (!recruiter && r.recruiterId) {
    recruiter = person(r.recruiterId);
    seat = r.positionCode || null;
  }
  if (!recruiter) {
    const e = evOf('RECRUITER');
    if (e) {
      recruiter = person(e.actorUserId, e.actorName);
      seat = clean(e.actorPositionCode) || r.positionCode || null;
    }
  }
  const tlFu = lastOf(fus, (x) => x.tlName || x.tlUserId);
  let tl = tlFu ? person(tlFu.tlUserId, tlFu.tlName) : null;
  if (!tl && (r.tlId || r.tl)) tl = person(r.tlId, r.tl);
  if (!tl) { const e = evOf('TL'); if (e) tl = person(e.actorUserId, e.actorName); }
  // ...and under that recruiter's own team lead, not the requirement's (or the BDE task's copy of it)
  if (byAdder) { const own = teamLeadOf(person, recruiter, null); if (own) tl = own; }
  // An Education seat names its team's TL: the seat on the work, else the seat the recruiter sat in when they last worked it.
  // It replaces a blank TL, the manager, or the two team TLs written the wrong way round; any other TL on the work (a former
  // TL who led the team then) is kept - history stays as it was.
  const when = ownerFu ? ownerFu.createdAt : null;
  const edu = eduTeamOfSeat(seat || r.positionCode) || (recruiter && person.eduSeatAt ? eduTeamOfSeat(person.eduSeatAt(recruiter.userId, when)) : null);
  if (edu) {
    const own = person(null, edu.tl);
    const mine = new Set([...EDU_SEAT_TEAMS.map((x) => x.tl), ...EDU_MANAGERS].map((n) => { const q = person(null, n); return q ? q.key : null; }).filter(Boolean));
    const replace = !tl || mine.has(tl.key) || EDU_MANAGERS.some((n) => nameKey(n).split(' ')[0] === nameKey(tl.label));
    if (own && replace) tl = { ...own, team: edu.team };
  }
  let bde = r.bdeId ? person(r.bdeId) : null;
  if (!bde) { const b = lastOf(fus, (x) => x.bdeName || x.bdeUserId); if (b) bde = person(b.bdeUserId, b.bdeName); }
  if (!bde) { const e = evOf('BDE'); if (e) bde = person(e.actorUserId, e.actorName); }
  return { recruiter, seat, tl, bde };
}

// WHO DID THE WORK AT THAT TIME (founder 2026-11-04: "janathri join ayyi, one month kuda avavledhu. appudey inni joinings yela
// istahdhi, previous ga vunna recruiter work & joinings avi"). attribute() names the recruiter a candidate is with NOW (the latest
// follow-up owner) - right for workload, wrong for results: when a recruiter takes over a seat or a job, the candidates come with
// it, and so did the old recruiter's joinings. creditAt() names who had the candidate WHEN the step happened (`at`): the owner of
// the latest follow-up written by then, else the recruiter who moved it by then, else the job's recruiter - never somebody who had
// not joined yet (HR > Date of joining after `at`). null = nobody here now (a former recruiter's work).
// `handovers` (utils/handover.js handoversFor, oldest first): when the candidate was handed over AFTER `at`, the recruiter they were
// handed over FROM had them at `at` - the open follow-up tasks moved to the new recruiter, so they cannot say who did the old work.
function creditAt(req, fus, evs, person, at, handovers = null) {
  const t = at ? new Date(at).getTime() : NaN;
  if (!Number.isFinite(t)) return attribute(req, fus, evs, person).recruiter;
  const started = (p) => !!p && (!p.userId || !person.startOf || !person.startOf(p.userId) || person.startOf(p.userId) <= t);
  const nextHandover = (handovers || []).find((h) => h.at > t && h.from);
  if (nextHandover) { const p = person(null, nextHandover.from); if (p) return p; }
  const before = (x) => x && x.createdAt && new Date(x.createdAt).getTime() <= t;
  for (let i = (fus || []).length - 1; i >= 0; i -= 1) {
    const f = fus[i];
    if (before(f) && (f.ownerUserId || f.ownerName) && !NOT_RECRUITER_FU(f)) { const p = person(f.ownerUserId, f.ownerName); if (started(p)) return p; }
  }
  for (let i = (evs || []).length - 1; i >= 0; i -= 1) {
    const e = evs[i];
    if (before(e) && roleOfLabel(e.actorRole) === 'RECRUITER' && realActor(e)) { const p = person(e.actorUserId, e.actorName); if (started(p)) return p; }
  }
  // imported history: the trackers' follow-ups were written on the import day, after the step - the FIRST one still names
  // who worked the person (the same name the old rule used, so one person is not split in two)
  const first = (fus || []).find((f) => (f.ownerUserId || f.ownerName) && !NOT_RECRUITER_FU(f));
  if (first) { const p = person(first.ownerUserId, first.ownerName); if (started(p)) return p; }
  const lead = sourcedByLead(evs);
  if (lead && before(lead)) { const p = person(lead.actorUserId, lead.actorName); if (started(p)) return p; }
  const r = req || {};
  if (r.recruiterId) { const p = person(r.recruiterId); if (started(p)) return p; }
  const now = attribute(req, fus, evs, person).recruiter;
  return started(now) ? now : null;
}
// THE JOINING GOES TO WHO GOT THEM SELECTED (founder 2026-11-10: Kiran sources and takes the candidate to Selected, hands over to
// Divya, Divya does the joining formalities -> the joining counts for Kiran). The credit at the first move into Selected or a later
// step (Offer, Waiting to join); with no such move on record (imported straight to Joined), the credit on the joining day.
const SELECTED_ON = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'];
function selectedAt(evs) {
  const e = (evs || []).find((x) => SELECTED_ON.includes(x.toStage) && !(x.fromStage && SELECTED_ON.includes(x.fromStage)));
  return e ? e.createdAt : null;
}
// No joining date typed ("day moved to Joined"): the day they were moved to Joined - never "whoever has them now", which gave
// recruiters who joined later the joinings of the ones before them (founder 2026-11-10: Koushik, Janathri).
// the moment the joining's credit is read at (selected, else the joining day, else the day moved to Joined)
function joinCreditTime(evs, joinAt) {
  const moved = (evs || []).find((e) => ['JOINED', 'HIRED'].includes(e.toStage));
  return selectedAt(evs) || joinAt || (moved && moved.createdAt) || null;
}
function joinCredit(req, fus, evs, person, joinAt, handovers = null) {
  return creditAt(req, fus, evs, person, joinCreditTime(evs, joinAt), handovers);
}
// THE JOINING'S TEAM LEAD (founder 2026-11-25: "evari team recruiter joinings valla team lead kiindha ravaali"): the team lead of the
// recruiter the joining is credited to, at that time - the Education seat they sat in that day (its team's TL), else their TL in HRMS.
// Not the requirement's TL or whoever has the candidate now: N Saikumar (seat EDU-9, Sirisha's team) on an Usha requirement counts for Sirisha.
// null = not known (a recruiter with no seat and no TL on file, or no login): the caller keeps the TL it had.
function teamLeadOf(person, recruiter, at) {
  if (!recruiter || !recruiter.userId) return null;
  // a team lead's own profile (founder 2026-11-30: a joining on the Team B TL's own profile read under the manager): the TL is themself
  const selfTeam = EDU_SEAT_TEAMS.find((x) => nameKey(x.tl) === nameKey(recruiter.label));
  if (selfTeam) return { ...recruiter, team: selfTeam.team };
  const edu = person.eduSeatAt ? eduTeamOfSeat(person.eduSeatAt(recruiter.userId, at)) : null;
  if (edu) { const p = person(null, edu.tl); if (p) return { ...p, team: edu.team }; }
  const name = person.tlOf ? person.tlOf(recruiter.userId) : null;
  if (!name || nameKey(name) === nameKey(recruiter.label)) return null;
  return person(null, name);
}
// WHO SOURCED THEM: who first brought the candidate onto this requirement - the person who added it (its first step), else the
// first recruiter on record (an import's tracker name, the first handover's old recruiter). Never changes with a handover.
function sourcedBy(req, fus, evs, person, handovers = null) {
  const first = (evs || [])[0];
  if (first && !first.fromStage && realActor(first) && (!first.actorRole || ['RECRUITER', 'TL'].includes(roleOfLabel(first.actorRole)))) {
    const p = person(first.actorUserId, first.actorName);
    if (p) return p;
  }
  const h = (handovers || []).find((x) => x.from);
  const fu = (fus || []).find((f) => f.ownerUserId || f.ownerName);
  const t = fu && h && new Date(fu.createdAt).getTime() > h.at ? null : fu;
  if (t) return person(t.ownerUserId, t.ownerName);
  if (h) return person(null, h.from);
  return creditAt(req, fus, evs, person, first ? first.createdAt : null, handovers);
}

// When a step happened: the first move into one of `stages` (fallback: the given time).
function stepAt(evs, stages, fallback = null) {
  const e = (evs || []).find((x) => stages.includes(x.toStage));
  return (e && e.createdAt) || fallback;
}

// A Prisma `where` on Application that is a SUPERSET of "attributed to this
// person in this role" — the exact match is attribute() over what it finds.
function attributionWhere(role, p) {
  if (!p) return { id: '__none__' };
  const names = p.names || [];
  const id = (field) => (p.userId ? [{ [field]: p.userId }] : []);
  const nm = (field) => (names.length ? [{ [field]: { in: names } }] : []);
  const arms = [];
  const fu = (idField, nameField) => {
    const or = [...id(idField), ...nm(nameField)];
    if (or.length) arms.push({ followUps: { some: { OR: or } } });
  };
  if (role === 'RECRUITER') {
    fu('ownerUserId', 'ownerName');
    if (p.userId) arms.push({ requirement: { is: { recruiterId: p.userId } } });
  } else if (role === 'TL') {
    fu('tlUserId', 'tlName');
    const or = [...id('tlId'), ...nm('tl')];
    if (or.length) arms.push({ requirement: { is: { OR: or } } });
  } else if (role === 'BDE') {
    if (p.userId) arms.push({ requirement: { is: { bdeId: p.userId } } });
    fu('bdeUserId', 'bdeName');
  }
  const ev = [...id('actorUserId'), ...nm('actorName')];
  if (ev.length) arms.push({ stageEvents: { some: { OR: ev } } });
  return arms.length ? { OR: arms } : { id: '__none__' };
}

// A seat filter may name several seats, comma-separated ("EDU TL,EDU-1,EDU-2")
// — a Section of the hierarchy filter (routes/atsHierarchy.js). One code
// behaves exactly as before.
const seatCodes = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

// Superset of "attributed to this seat" (or to any of these seats).
function seatWhere(code) {
  const codes = seatCodes(code);
  const eq = codes.length > 1 ? { in: codes } : (codes[0] || code);
  return {
    OR: [
      { followUps: { some: { ownerPositionCode: eq } } },
      { requirement: { is: { positionCode: eq } } },
      { stageEvents: { some: { actorPositionCode: eq } } },
    ],
  };
}

const ATTR_SELECT = {
  id: true,
  candidateId: true,
  requirementId: true,
  stage: true,
  requirement: {
    select: { recruiterId: true, tlId: true, tl: true, bdeId: true, positionCode: true, department: true },
  },
  followUps: {
    select: {
      ownerUserId: true, ownerName: true, ownerRole: true, ownerPositionCode: true, tlUserId: true, tlName: true,
      bdeUserId: true, bdeName: true, createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
  stageEvents: {
    where: REAL_EVENT,
    select: { actorUserId: true, actorName: true, actorRole: true, actorPositionCode: true, createdAt: true, toStage: true },
    orderBy: { createdAt: 'asc' },
  },
};

// The person / seat filters a request carries, in either spelling:
//   recruiter= tl= bde= (id:… / name:…)  positionCode=
//   recruiterId= workedByName= tlId= tlName= bdeId= bdeName= (Requirements')
function personQuery(q = {}) {
  // several people at once (a comma list or a repeated parameter): kept as one comma list here, split by utils/multiParam.js where it is used
  const s = (v) => (typeof v === 'string' ? v.trim() : (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).join(',') : ''));
  const pick = (value, idKey, nameKey2) => s(value) || (s(q[idKey]) ? `id:${s(q[idKey])}` : '') || (s(q[nameKey2]) ? `name:${s(q[nameKey2])}` : '');
  return {
    RECRUITER: pick(q.recruiter, 'recruiterId', 'workedByName'),
    TL: pick(q.tl, 'tlId', 'tlName'),
    BDE: pick(q.bde, 'bdeId', 'bdeName'),
    positionCode: s(q.positionCode) || s(q.seat),
  };
}
const hasPersonQuery = (q) => { const p = personQuery(q); return !!(p.RECRUITER || p.TL || p.BDE || p.positionCode); };

// The applications inside `scope` (default: the caller's applicationWhere)
// attributed to the person(s) / seat the query names. null = no such filter.
// Returns { ids:Set<appId>, apps:[{id,candidateId,requirementId,stage}] }.
async function attributedApplications(user, q, { scope, dir } = {}) {
  const want = personQuery(q);
  const roles = ROLES.filter((r) => want[r]);
  if (!roles.length && !want.positionCode) return null;
  const d = dir || await loadDirectory();
  // MANY PEOPLE PER FILTER (founder 2026-11-20): Recruiter / TL / BDE take several id: / name: values; the attribution rule is applied per value and the
  // values are OR-ed (the roles stay AND-ed). A comma followed by a space stays inside one name; %2C is a comma inside a value.
  const MPW = require('./multiParam'); // eslint-disable-line global-require
  const people = {};
  for (const role of roles) {
    // eslint-disable-next-line no-await-in-loop
    people[role] = (await Promise.all(MPW.parseMulti(want[role]).map((v) => resolvePersonValue(v, d)))).filter(Boolean);
  }
  const and = [scope || applicationWhere(user)];
  // The database narrowing must never drop a row the rule below would give the person. A Team Lead also comes from the seat of the work
  // (Education teams, the adder's own lead), which no stored column says, so a named TL is decided by the rule alone (2027-01-02).
  roles.forEach((role) => { if (role === 'TL' && people[role].length) return; and.push(people[role].length ? { OR: people[role].map((p) => attributionWhere(role, p)) } : attributionWhere(role, null)); });
  if (want.positionCode) and.push(seatWhere(want.positionCode));
  const rows = await prisma.application.findMany({ where: { AND: and }, select: ATTR_SELECT });
  const SN = require('./sameName'); // eslint-disable-line global-require
  const field = { RECRUITER: 'recruiter', TL: 'tl', BDE: 'bde' };
  const apps = rows.filter((a) => {
    const at = attribute(a.requirement, a.followUps, a.stageEvents, d.person);
    // the same name written with another dot or space is the same person (utils/sameName.js)
    if (!roles.every((role) => at[field[role]] && people[role].some((p) => at[field[role]].key === p.key || SN.key(at[field[role]].label) === SN.key(p.label)))) return false;
    if (want.positionCode && !seatCodes(want.positionCode).includes(at.seat)) return false;
    return true;
  }).map((a) => ({ id: a.id, candidateId: a.candidateId, requirementId: a.requirementId, stage: a.stage }));
  return { ids: new Set(apps.map((a) => a.id)), apps, people };
}

// WHO EACH APPLICATION IS CREDITED TO, by the person filters' own rule, for all of them at once: a filter's number is then counted the way
// its list is made (2027-01-02: a name showed 2333 and listed 845). Kept for a minute; an older copy answers while a new one is built.
const CREDITED = { map: null, at: 0, job: null };
async function creditedPeople() {
  const age = Date.now() - CREDITED.at;
  if (CREDITED.map && age < 60 * 1000) return CREDITED.map;
  if (!CREDITED.job) {
    CREDITED.job = (async () => {
      const d = await loadDirectory();
      const rows = await prisma.application.findMany({ select: ATTR_SELECT });
      const map = new Map();
      rows.forEach((a) => {
        const at = attribute(a.requirement, a.followUps, a.stageEvents, d.person);
        map.set(a.id, { recruiter: at.recruiter && at.recruiter.label, tl: at.tl && at.tl.label, bde: at.bde && at.bde.label });
      });
      CREDITED.map = map; CREDITED.at = Date.now();
      return map;
    })().finally(() => { CREDITED.job = null; });
    CREDITED.job.catch(() => {});
  }
  return CREDITED.map && age < 10 * 60 * 1000 ? CREDITED.map : CREDITED.job;
}

// Historical counts per person (Recruiter & BDE "Show former"): the
// applications attributed to each, within the caller's scope.
async function attributedCounts(user, role, persons, { dir } = {}) {
  const d = dir || await loadDirectory();
  const field = { RECRUITER: 'recruiter', TL: 'tl', BDE: 'bde' }[role];
  const resolved = [];
  for (const w of persons) {
    // eslint-disable-next-line no-await-in-loop
    const p = await resolvePersonValue(w.value, d);
    if (p) resolved.push(p);
  }
  const out = new Map();
  if (!resolved.length) return out;
  const rows = await prisma.application.findMany({
    where: { AND: [applicationWhere(user), { OR: resolved.map((p) => attributionWhere(role, p)) }] },
    select: ATTR_SELECT,
  });
  const keys = new Set(resolved.map((p) => p.key));
  rows.forEach((a) => {
    const at = attribute(a.requirement, a.followUps, a.stageEvents, d.person);
    const who = at[field];
    if (!who || !keys.has(who.key)) return;
    if (!out.has(who.key)) out.set(who.key, { applications: 0, requirements: new Set(), joined: 0, candidates: new Set(), tls: new Map() });
    const c = out.get(who.key);
    c.applications += 1;
    c.requirements.add(a.requirementId);
    c.candidates.add(a.candidateId);
    if (['JOINED', 'HIRED'].includes(a.stage)) c.joined += 1;
    if (at.tl && at.tl.label) c.tls.set(at.tl.label, (c.tls.get(at.tl.label) || 0) + 1);
  });
  // The TL they worked under most — what a TL filter matches a former row on.
  out.forEach((c) => { c.tl = [...c.tls.entries()].sort((x, y) => y[1] - x[1]).map(([label]) => label)[0] || null; });
  return out;
}

// --- The lists --------------------------------------------------------------------
async function listWorkers(user, { department = '', role = '' } = {}) {
  const s = scopeOf(user);
  const empty = {
    recruiters: [], tls: [], bdes: [], positions: [],
    viewer: { userId: s.userId, atsRole: s.atsRole, personFilters: false },
  };
  if (!s.global && ['CLIENT', 'CANDIDATE', 'EMPLOYEE', 'ACCOUNTANT'].includes(s.atsRole)) return empty;

  const appScope = applicationWhere(user);
  const reqScope = requirementWhere(user);
  const [d, fus, evs, reqs, positions] = await Promise.all([
    loadDirectory(),
    prisma.applicationFollowUp.findMany({
      where: {
        application: { is: appScope },
        OR: [
          { ownerName: { not: null } }, { ownerUserId: { not: null } },
          { tlName: { not: null } }, { tlUserId: { not: null } },
          { bdeName: { not: null } }, { bdeUserId: { not: null } },
        ],
      },
      select: {
        ownerUserId: true, ownerName: true, ownerRole: true, tlUserId: true, tlName: true,
        bdeUserId: true, bdeName: true,
        application: { select: { requirement: { select: { department: true } } } },
      },
    }),
    prisma.applicationStageEvent.findMany({
      where: { AND: [{ application: { is: appScope } }, REAL_EVENT, { actorRole: { not: null } }] },
      select: {
        actorUserId: true, actorName: true, actorRole: true,
        application: { select: { requirement: { select: { department: true } } } },
      },
    }),
    prisma.requirement.findMany({
      where: {
        AND: [reqScope, {
          OR: [
            { recruiterId: { not: null } }, { recruiterIds: { not: null } }, { tlId: { not: null } },
            { tl: { not: null } }, { bdeId: { not: null } },
          ],
        }],
      },
      select: { recruiterId: true, recruiterIds: true, tlId: true, tl: true, bdeId: true, department: true },
    }),
    prisma.position.findMany({
      include: { assignments: { select: { employeeId: true, fromDate: true, toDate: true }, orderBy: { fromDate: 'asc' } } },
    }),
  ]);

  const reg = new Map();
  const touch = (listRole, p, { dept, variant, n = 1 } = {}) => {
    if (!p || !ROLES.includes(listRole)) return null;
    let rec = reg.get(p.key);
    if (!rec) {
      rec = { key: p.key, userId: p.userId || null, name: p.label, roles: new Map(), departments: new Set(), loginRole: null };
      reg.set(p.key, rec);
    }
    let r = rec.roles.get(listRole);
    if (!r) { r = { count: 0, names: new Map() }; rec.roles.set(listRole, r); }
    r.count += n;
    const v = clean(variant);
    if (v) r.names.set(v, (r.names.get(v) || 0) + Math.max(n, 1));
    if (dept) rec.departments.add(dept);
    return rec;
  };
  const deptOf = (x) => x.application && x.application.requirement && x.application.requirement.department;

  // 1. Work in scope.
  fus.forEach((f) => {
    const dept = deptOf(f);
    if (f.ownerName || f.ownerUserId) {
      const role0 = roleOfLabel(f.ownerRole);
      touch(role0 === 'TL' || role0 === 'BDE' ? role0 : 'RECRUITER', d.person(f.ownerUserId, f.ownerName), { dept, variant: f.ownerName });
    }
    if (f.tlName || f.tlUserId) touch('TL', d.person(f.tlUserId, f.tlName), { dept, variant: f.tlName });
    if (f.bdeName || f.bdeUserId) touch('BDE', d.person(f.bdeUserId, f.bdeName), { dept, variant: f.bdeName });
  });
  evs.forEach((e) => {
    const r = roleOfLabel(e.actorRole);
    if (r && realActor(e)) touch(r, d.person(e.actorUserId, e.actorName), { dept: deptOf(e), variant: e.actorName });
  });
  reqs.forEach((r) => {
    if (r.recruiterId) touch('RECRUITER', d.person(r.recruiterId), { dept: r.department });
    csv(r.recruiterIds).forEach((id) => touch('RECRUITER', d.person(id), { dept: r.department }));
    if (r.tlId || r.tl) touch('TL', d.person(r.tlId, r.tl), { dept: r.department, variant: r.tl });
    if (r.bdeId) touch('BDE', d.person(r.bdeId), { dept: r.department });
  });

  // 2. Seats in scope — their current AND former holders.
  const posScope = s.positions ? new Set(s.positions.positionIds) : null;
  const seatInScope = (p) => {
    if (s.global) return true;
    if (posScope) return posScope.has(p.id);
    if (['RECRUITER', 'BDE', 'HR'].includes(s.atsRole)) return false;
    return s.departments.includes(p.department);
  };
  const empPerson = (e) => (e.userId && d.person.userById.has(e.userId) ? d.person(e.userId) : d.person(null, e.name));
  positions.forEach((p) => {
    const r = seatRole(p);
    if (!r || !seatInScope(p)) return;
    p.assignments.filter(realTenure).forEach((a) => {
      const e = d.empById.get(a.employeeId);
      if (e) touch(r, empPerson(e), { dept: /^bde$/i.test(clean(p.department)) ? null : p.department, n: 0 });
    });
  });

  // 3. Logins in scope (a recruiter with no work yet is still a recruiter).
  let bdeClientIds = null;
  if (!s.global && ['TL', 'STL', 'MANAGER', 'ASSISTANT_MANAGER'].includes(s.atsRole)) {
    const clients = await prisma.client.findMany({ where: clientWhere(user), select: { id: true } });
    bdeClientIds = clients.map((c) => c.id);
  }
  const loginInScope = (u) => {
    if (u.id === s.userId) return true;
    if (s.global) return true;
    if (!['TL', 'STL', 'MANAGER', 'ASSISTANT_MANAGER'].includes(s.atsRole)) return false;
    if (u.atsRole === 'BDE' && bdeClientIds && csv(u.atsScopeClients).some((c) => bdeClientIds.includes(c))) return true;
    if (s.positions) return s.positions.holderUserIds.includes(u.id);
    if (s.atsRole === 'TL' && s.teamUserIds) return s.teamUserIds.includes(u.id);
    return [u.atsDepartment, ...csv(u.atsScopeDepartments)].some((x) => x && s.departments.includes(x));
  };
  d.users.forEach((u) => {
    if (u.status !== 'Active' || !u.atsAccess || !ROLES.includes(u.atsRole) || !loginInScope(u)) return;
    const rec = touch(u.atsRole, d.person(u.id), { dept: u.atsDepartment, n: 0 });
    if (rec) rec.loginRole = u.atsRole;
  });

  // Seats of every employee, for labels and "left".
  const posById = new Map(positions.map((p) => [p.id, p]));
  const tenuresByEmp = new Map();
  positions.forEach((p) => p.assignments.forEach((a) => {
    if (!realTenure(a)) return;
    if (!tenuresByEmp.has(a.employeeId)) tenuresByEmp.set(a.employeeId, []);
    tenuresByEmp.get(a.employeeId).push({ ...a, positionId: p.id });
  }));
  const holdersOf = (positionId) => (posById.get(positionId)?.assignments || []).filter(realTenure);

  // Scope rules for the PEOPLE themselves.
  const structureSeat = (p) => p && ['TL', 'RECRUITER'].includes(p.kind) && (p.kind !== 'RECRUITER' || !!p.reportsToId);
  const isSelf = (rec) => rec.userId && rec.userId === s.userId;

  const out = { recruiters: [], tls: [], bdes: [] };
  reg.forEach((rec) => {
    if (!s.global && s.atsRole === 'RECRUITER' && !isSelf(rec)) return;
    const u = rec.userId ? d.person.userById.get(rec.userId) : null;
    const e = (rec.userId && d.empByUser.get(rec.userId)) || d.empByName.get(nameKey(rec.name)) || null;
    const seats = (e ? tenuresByEmp.get(e.id) || [] : [])
      .map((a) => ({ ...a, position: posById.get(a.positionId) }))
      .sort((a, b) => String(a.fromDate).localeCompare(String(b.fromDate)));
    // A TL / STL scoped by seats sees their team: somebody whose structure
    // seats all sit in another team is not on their lists.
    if (posScope && !isSelf(rec)) {
      const structural = seats.filter((a) => structureSeat(a.position));
      if (structural.length && !structural.some((a) => posScope.has(a.positionId))) return;
    }
    const left = (e ? LEFT_STATUSES.includes(e.employmentStatus) : false) || (u ? u.status !== 'Active' && !e : false);
    const open = seats.filter((a) => !a.toDate);
    const last = open[open.length - 1] || seats[seats.length - 1] || null;
    const departments = new Set(rec.departments);
    if (u && u.atsDepartment) departments.add(u.atsDepartment);
    if (e && e.department) departments.add(e.department);
    seats.forEach((a) => { if (a.position && a.position.department && !/^bde$/i.test(a.position.department)) departments.add(a.position.department); });

    rec.roles.forEach((r, listRole) => {
      const login = rec.loginRole === listRole;
      const current = login || (!!last && !last.toDate && !left);
      // The spelling the work is recorded under, for the name: value.
      const variant = [...r.names.entries()].sort((a, b) => b[1] - a[1])[0];
      let replacedBy = null;
      if (!current && last) {
        const next = holdersOf(last.positionId).find((a) => a.fromDate > last.fromDate && a.employeeId !== last.employeeId);
        if (next) replacedBy = (d.empById.get(next.employeeId) || {}).name || null;
      }
      out[LIST_OF[listRole]].push({
        key: rec.key,
        value: login ? `id:${rec.userId}` : `name:${variant ? variant[0] : rec.name}`,
        name: u ? u.name : (e ? e.name : rec.name),
        userId: rec.userId,
        employeeId: e ? e.id : null,
        role: listRole,
        roleLabel: ROLE_LABEL[listRole],
        login,
        department: (u && u.atsDepartment) || (e && e.department) || (last && last.position && last.position.department) || [...departments][0] || null,
        departments: [...departments].sort(),
        seat: last && last.position ? last.position.code : null,
        currentSeat: current && last && !last.toDate && last.position ? last.position.code : null,
        seats: seats.map((a) => ({
          code: a.position ? a.position.code : null,
          kind: a.position ? a.position.kind : null,
          department: a.position ? a.position.department : null,
          from: a.fromDate,
          to: a.toDate || null,
        })),
        from: last ? last.fromDate : null,
        to: last ? last.toDate || null : null,
        current,
        left: !current,
        leftOn: !current && last ? last.toDate || null : null,
        replacedBy,
        count: r.count,
      });
    });
  });
  const order = (a, b) => (b.current - a.current) || a.name.localeCompare(b.name);
  Object.values(out).forEach((list) => list.sort(order));

  // The seats in scope, for the Position filter: "MED-3 · 4 people".
  const posOut = positions
    .filter((p) => ROLES.includes(seatRole(p)) && seatInScope(p))
    .map((p) => {
      const tenures = p.assignments.filter(realTenure);
      const holder = tenures.filter((a) => !a.toDate).pop();
      const holderEmp = holder ? d.empById.get(holder.employeeId) : null;
      return {
        code: p.code,
        name: p.name,
        kind: p.kind || null,
        role: seatRole(p),
        department: p.department,
        team: p.team || null,
        active: p.active,
        people: new Set(tenures.map((a) => a.employeeId)).size,
        holderName: holderEmp ? holderEmp.name : null,
        holderUserId: holderEmp ? holderEmp.userId : null,
      };
    })
    .filter((p) => p.people > 0 || p.active)
    .filter((p) => s.global || !['RECRUITER', 'BDE'].includes(s.atsRole) || p.holderUserId === s.userId)
    .sort((a, b) => String(a.department || '').localeCompare(String(b.department || ''))
      || a.code.localeCompare(b.code, undefined, { numeric: true }));

  const inDept = (w) => !department || w.department === department || (w.departments || []).includes(department);
  const result = {
    recruiters: out.recruiters.filter(inDept),
    tls: out.tls.filter(inDept),
    bdes: out.bdes.filter(inDept),
    positions: posOut.filter((p) => !department || p.department === department),
    viewer: {
      userId: s.userId,
      atsRole: s.atsRole,
      // A recruiter's own work is all they see; a person filter would offer
      // only themselves.
      personFilters: s.global || !['RECRUITER'].includes(s.atsRole),
    },
  };
  if (role) {
    const k = LIST_OF[String(role).toUpperCase()];
    ['recruiters', 'tls', 'bdes'].forEach((x) => { if (x !== k) delete result[x]; });
  }
  return result;
}

module.exports = {
  uncredited,
  EDU_SEAT_TEAMS, eduTeamOfSeat,
  ROLES, ROLE_LABEL, LEFT_STATUSES, REAL_EVENT, ATTR_SELECT,
  clean, nameKey, seatRole, roleOfLabel, realActor,
  makeResolver, loadDirectory, resolvePersonValue, nameVariantsFor, shortFormFits, shortFormOf, partOfName, creditedPeople,
  attribute, creditAt, joinCredit, joinCreditTime, teamLeadOf, selectedAt, sourcedBy, stepAt, attributionWhere, seatWhere, seatCodes, personQuery, hasPersonQuery,
  attributedApplications, attributedCounts, listWorkers,
};
