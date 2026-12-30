// ---------------------------------------------------------------------------
// EVERY HRMS RECRUITER / TL / STL HAS A JOB PORTAL RECRUITER LOGIN (founder 2026-10-29: "jobportal mail responses import
// cheyadaniki select chesteuntey exist ina employee kanipistunaru kanni ahh positions lo new ga add ina employee kanipinchadamledhu").
//
// The Job Portal finds a recruiter by EMAIL (its mailbox list, its sign-in from TeamLink - utils/jobPortalSso.js) and never makes
// one by itself. ensure() sends the CURRENT holders of TeamLink's Recruiter / TL / STL seats (HRMS positions, see people()) to the
// portal's TeamLink door (job-portal-app/embed/teamlink-integration.mjs POST .../recruiters/ensure); one without a portal login of
// the same email gets one there (the portal's own Recruiters -> Add, a random password nobody types: they come in from TeamLink).
// An existing portal recruiter gets the seat's department and employee id (HRMS decides); nothing else of theirs changes, nobody is
// removed, history (imported candidates, mailboxes) stays. An email that signs in to the portal as something else (a candidate) is
// left alone and reported as a clash.
// Runs: on every Job Portal full sync (startup, hourly, "Sync now" - utils/jobPortalBridge.js), before the mailbox screen lists
// the recruiters (routes/portalMailboxes.js), and by hand: node scripts/sync-job-portal-recruiters.js [--apply].
// ---------------------------------------------------------------------------
const prisma = require('../db');

const ROLES = ['RECRUITER', 'TL', 'STL'];
const LEFT = ['Exited', 'Relieved', 'Terminated'];
const WORD = { RECRUITER: 'Recruiter', TL: 'Team Lead', STL: 'Senior Team Lead' };
const today = () => new Date().toISOString().slice(0, 10);
const realTenure = (a) => !(a.toDate && a.toDate <= a.fromDate); // the same rule as utils/invoiceHierarchy.js
const holdsOn = (a, day) => realTenure(a) && a.fromDate <= day && (!a.toDate || a.toDate >= day);
// The seat code's first word decides the department (EDU-5, MED TL, MFG-2 - the seat-code rule); the position's own department
// field only when the code says nothing (founder 2026-10-29: "shravya is education" - the portal's stored department is not used).
const CODE_DEPT = { MED: 'Medical', EDU: 'Education', MFG: 'Manufacturing' };
const deptOf = (p) => CODE_DEPT[String(p.code || '').trim().split(/[\s-]+/)[0].toUpperCase()] || p.department || undefined;
const emailOf = (e) => String((e && ((e.user && e.user.email) || e.email)) || '').trim().toLowerCase();

// HRMS IS THE SOURCE (founder 2026-10-29: "hrms lo employee bati jobportal kanni ats kanni ominichannel work avuthundhi exist ina
// employee chupichakudadhu valla positions lo new employee automatic ga ravali"): the people are the CURRENT holders of the
// Recruiter / TL / STL seats (Position + PositionAssignment, the same tenure rule as invoiceHierarchy.holderOn), never someone
// who left the company or was moved off the seat. One person on two seats is one entry (first seat's department).
async function seatData() {
  return prisma.position.findMany({
    where: { kind: { in: ROLES } },
    select: {
      id: true, code: true, kind: true, department: true, team: true, active: true, reportsToId: true,
      assignments: { select: { fromDate: true, toDate: true, employee: { select: { id: true, name: true, email: true, employeeCode: true, phone: true, designation: true, team: true, employmentStatus: true, user: { select: { email: true } } } } } },
    },
    orderBy: { code: 'asc' },
  });
}
// recruiter e-mail -> the e-mail of whoever holds the seat theirs reports to (the TL)
async function teamLeads() {
  const seats = await seatData();
  const day = today();
  const holder = (p) => { const now = (p && p.assignments.filter((a) => holdsOn(a, day))) || []; const e = now.length === 1 ? now[0].employee : null; return e && !LEFT.includes(e.employmentStatus) ? emailOf(e) : null; };
  const byId = new Map(seats.map((p) => [p.id, p]));
  const out = new Map();
  for (const p of seats) { const me = holder(p); const tl = p.reportsToId ? holder(byId.get(p.reportsToId)) : null; if (p.active && me && tl) out.set(me, tl); }
  return out;
}
async function people(positions = null) {
  const day = today();
  const byEmail = new Map();
  for (const p of positions || await seatData()) {
    if (!p.active) continue; // eslint-disable-line no-continue
    const now = p.assignments.filter((a) => holdsOn(a, day));
    if (now.length !== 1) continue; // empty seat, or two tenures overlapping: nobody is guessed // eslint-disable-line no-continue
    const e = now[0].employee;
    const email = emailOf(e);
    if (!email || LEFT.includes(e.employmentStatus)) continue; // eslint-disable-line no-continue
    const had = byEmail.get(email);
    if (had) { had.seats.push(p.code); continue; } // eslint-disable-line no-continue
    byEmail.set(email, {
      name: e.name, email, employeeId: e.employeeCode || undefined, mobile: e.phone || undefined,
      department: deptOf(p), designation: e.designation || WORD[p.kind] || 'Recruiter',
      // the team as HRMS has it (founder 2026-10-29: Education's Team A / Team B): the seat's, else the employee's; the screen shows
      // a Team choice only when a department has two or more real teams (the Timesheet rule, TimesheetTasks.jsx teamOf)
      team: p.team || e.team || undefined,
      atsRole: p.kind, seats: [p.code], employeeDbId: e.id,
    });
  }
  return [...byEmail.values()];
}

// A person who no longer holds a seat: the seat they held last, and who holds it now (for "Reassign to <new holder>").
async function successorOf(email, positions = null) {
  const want = String(email || '').trim().toLowerCase();
  if (!want) return null;
  const list = positions || await seatData();
  const day = today();
  let last = null;
  for (const p of list) {
    for (const a of p.assignments) {
      if (emailOf(a.employee) !== want || !realTenure(a)) continue; // eslint-disable-line no-continue
      const end = a.toDate || '9999-12-31';
      if (!last || end > last.end) last = { end, p };
    }
  }
  if (!last) return null;
  const now = last.p.assignments.filter((a) => holdsOn(a, day));
  const e = now.length === 1 ? now[0].employee : null;
  return { seat: last.p.code, department: deptOf(last.p) || null, holder: e && !LEFT.includes(e.employmentStatus) && emailOf(e) ? { name: e.name, email: emailOf(e) } : null };
}

// Every active Recruiter / TL / STL seat with its department (seat code), team and today's holder (null = empty seat).
async function seatList(positions = null) {
  const day = today();
  return (positions || await seatData()).filter((p) => p.active).map((p) => {
    const now = p.assignments.filter((a) => holdsOn(a, day));
    const e = now.length === 1 ? now[0].employee : null;
    const ok = e && !LEFT.includes(e.employmentStatus) && emailOf(e);
    return { code: p.code, kind: p.kind, department: deptOf(p) || null, team: p.team || null, holder: ok ? { name: e.name, email: emailOf(e), employeeId: e.employeeCode || null } : null };
  });
}

// apply=false: only says who would get a login. Returns { dryRun, results: [{ email, name, atsRole, result, reason? }] }.
async function ensure({ apply = false } = {}) {
  const list = await people();
  const leads = await teamLeads().catch(() => new Map());
  const { portalFetch } = require('./jobPortalBridge'); // eslint-disable-line global-require
  const res = await portalFetch('/integrations/teamlink/recruiters/ensure', {
    method: 'POST', timeoutMs: 60000, body: { people: list.map(({ atsRole, seats, employeeDbId, team, ...p }) => ({ ...p, position: (seats || []).join(', ') || undefined, tlEmail: leads.get(p.email) })), dryRun: !apply },
  });
  const by = new Map(list.map((p) => [p.email, p]));
  return {
    dryRun: !!(res && res.dryRun),
    results: ((res && res.results) || []).map((r) => { const p = by.get(String(r.email || '').toLowerCase()) || {}; return { ...r, name: p.name, atsRole: p.atsRole, seats: p.seats, department: p.department }; }),
  };
}

// For the automatic runs: never throws, logs only a count (no emails).
let running = null;
function ensureQuietly() {
  if (running) return running;
  running = ensure({ apply: true })
    .then((out) => {
      const made = out.results.filter((r) => r.result === 'created').length;
      if (made) console.log(`[job-portal] ${made} Recruiter / TL login(s) added to the Job Portal`);
      return out;
    })
    .catch(() => null)
    .finally(() => { running = null; });
  return running;
}

// EVERY TEAMLINK ADMIN / SUPER ADMIN IS A JOB PORTAL ADMIN (founder 2026-10-30: "admin kiii job portal access denied anii ostundhii").
// The portal opens the account with the same email and an admin role (utils/jobPortalSso.js portalRoleOf); it has no screen that adds
// an administrator, so the active Admins / Super Admins (login status Active) are sent to its door
// (job-portal-app/embed/teamlink-integration.mjs POST .../admins/ensure), which makes the missing ones. users = one login only (launch).
const ADMIN_ROLES = ['ADMIN', 'SUPER_ADMIN'];
async function admins() {
  const rows = await prisma.user.findMany({ where: { role: { in: ADMIN_ROLES } }, select: { name: true, email: true, role: true, status: true } });
  return rows.filter((u) => String(u.status || 'Active') === 'Active' && emailOf(u)).map((u) => ({ name: u.name, email: emailOf(u), role: u.role }));
}
async function ensureAdmins({ apply = false, users = null } = {}) {
  const list = users || await admins();
  if (!list.length) return { dryRun: !apply, results: [] };
  const { portalFetch } = require('./jobPortalBridge'); // eslint-disable-line global-require
  const res = await portalFetch('/integrations/teamlink/admins/ensure', {
    method: 'POST', timeoutMs: 30000, body: { people: list.map(({ name, email }) => ({ name, email })), dryRun: !apply },
  });
  const by = new Map(list.map((p) => [p.email, p]));
  return {
    dryRun: !!(res && res.dryRun),
    results: ((res && res.results) || []).map((r) => { const p = by.get(String(r.email || '').toLowerCase()) || {}; return { ...r, name: p.name, role: p.role }; }),
  };
}
// For the automatic runs: never throws, logs only a count (no emails).
function ensureAdminsQuietly(opts = {}) {
  return ensureAdmins({ apply: true, ...opts })
    .then((out) => {
      const made = out.results.filter((r) => r.result === 'created').length;
      if (made) console.log(`[job-portal] ${made} Admin login(s) added to the Job Portal`);
      return out;
    })
    .catch(() => null);
}

// EVERY TEAMLINK BDE HAS A PORTAL LOGIN (2026-12-19). The portal's staff screens are the recruiter's; a BDE gets a recruiter login (department
// BDE, title Business Development Executive). A portal login of the old BDE kind on the same address (the portal never had screens for it)
// is set aside - renamed, not deleted - and replaced (replaceBde). users = one login only (launch).
async function bdes() {
  const rows = await prisma.user.findMany({ where: { OR: [{ role: 'BDE' }, { atsRole: 'BDE' }, { atsDepartment: 'BDE' }, { employee: { department: 'BDE' } }] }, select: { name: true, email: true, status: true, role: true, atsRole: true, employee: { select: { employeeCode: true, employmentStatus: true } } } });
  return rows.filter((u) => String(u.status || 'Active') === 'Active' && !LEFT.includes(u.employee && u.employee.employmentStatus) && emailOf(u)).map((u) => ({ name: u.name, email: emailOf(u), employeeId: (u.employee && u.employee.employeeCode) || undefined, teamLead: u.role === 'TL' || u.atsRole === 'TL' }));
}
// THE BD SEATS TODAY (BDE-EDU-1, BDE-MED, BDE-MFG-2): they are not recruiter / TL seats, so seatList() does not have them. The Job Portal
// reads the department from the seat, so a BD person sees that department's candidates (founder 2026-12-29: "hrms nunchi tisuko").
async function bdSeats() {
  const day = today();
  const rows = await prisma.positionAssignment.findMany({
    where: { position: { code: { startsWith: 'BDE' }, active: true } },
    select: { fromDate: true, toDate: true, position: { select: { code: true } }, employee: { select: { email: true, user: { select: { email: true } } } } },
  });
  const by = new Map();
  for (const a of rows.filter((x) => holdsOn(x, day))) {
    const email = emailOf(a.employee);
    if (email && !(by.get(email) || []).includes(a.position.code)) by.set(email, [...(by.get(email) || []), a.position.code]);
  }
  return by;
}
// The same seats in seatList()'s shape, so a Naukri / Shine mailbox can belong to a BD position and follow whoever holds it
// (2026-12-30: "bde kii kudaa naukri and shine responses ostaiii"). A seat with no one, or two people, has no holder.
async function bdSeatList() {
  const day = today();
  const rows = await prisma.position.findMany({
    where: { code: { startsWith: 'BDE' }, active: true },
    select: { code: true, assignments: { select: { fromDate: true, toDate: true, employee: { select: { name: true, email: true, employeeCode: true, employmentStatus: true, user: { select: { email: true } } } } } } },
  });
  return rows.map((p) => {
    const now = p.assignments.filter((a) => holdsOn(a, day));
    const e = now.length === 1 ? now[0].employee : null;
    const ok = e && !LEFT.includes(e.employmentStatus) && emailOf(e);
    return { code: p.code, kind: 'BDE', department: 'BDE', team: null, holder: ok ? { name: e.name, email: emailOf(e), employeeId: e.employeeCode || null } : null };
  }).sort((x, y) => x.code.localeCompare(y.code));
}
async function ensureBdes({ apply = false, users = null } = {}) {
  const list = users || await bdes();
  if (!list.length) return { dryRun: !apply, results: [] };
  // the seat(s) each one holds today, for the team's import table
  const seatOf = new Map();
  for (const s of await seatList().catch(() => [])) if (s.holder) seatOf.set(s.holder.email, [...(seatOf.get(s.holder.email) || []), s.code]);
  for (const [email, codes] of await bdSeats().catch(() => new Map())) seatOf.set(email, codes); // the BD seat says the department
  const { portalFetch } = require('./jobPortalBridge'); // eslint-disable-line global-require
  const res = await portalFetch('/integrations/teamlink/recruiters/ensure', {
    method: 'POST', timeoutMs: 60000,
    body: { people: list.map((p) => ({ name: p.name, email: p.email, employeeId: p.employeeId, teamLead: p.teamLead, position: (seatOf.get(p.email) || []).join(', ') || undefined, department: 'BDE', designation: 'Business Development Executive', replaceBde: true })), dryRun: !apply },
  });
  return { dryRun: !!(res && res.dryRun), results: (res && res.results) || [] };
}
function ensureBdesQuietly(opts = {}) {
  return ensureBdes({ apply: true, ...opts })
    .then((out) => {
      const made = out.results.filter((r) => r.result === 'created').length;
      if (made) console.log(`[job-portal] ${made} BDE login(s) added to the Job Portal`);
      return out;
    })
    .catch(() => null);
}

// HR IMPORTS CANDIDATES TOO (founder 2026-12-24). The portal login is for the separate HR login (role HR), not for anybody's own employee
// login: it gets a portal recruiter login (department HR) with the same email, so it signs in from TeamLink, imports and sees its own.
// Closed or exited logins are not included. users = one login only (launch).
async function hrs() {
  const rows = await prisma.user.findMany({ where: { OR: [{ role: 'HR' }, { atsRole: 'HR' }] }, select: { name: true, email: true, status: true, role: true, employee: { select: { employeeCode: true, employmentStatus: true } } } });
  return rows.filter((u) => !['SUPER_ADMIN', 'ADMIN', 'CLIENT', 'CANDIDATE'].includes(u.role) && String(u.status || 'Active') === 'Active' && !LEFT.includes(u.employee && u.employee.employmentStatus) && emailOf(u))
    .map((u) => ({ name: u.name, email: emailOf(u), employeeId: (u.employee && u.employee.employeeCode) || undefined }));
}
// Everybody working here today, by login email: not a client or candidate, the login open and the employment not ended.
async function staffEmails() {
  const rows = await prisma.user.findMany({ select: { email: true, role: true, status: true, employee: { select: { employmentStatus: true } } } });
  return new Set(rows.filter((u) => !['CLIENT', 'CANDIDATE'].includes(u.role) && String(u.status || 'Active') === 'Active' && !LEFT.includes(u.employee && u.employee.employmentStatus)).map((u) => emailOf(u)).filter(Boolean));
}
async function ensureHrs({ apply = false, users = null } = {}) {
  const list = users || await hrs();
  if (!list.length) return { dryRun: !apply, results: [] };
  const { portalFetch } = require('./jobPortalBridge'); // eslint-disable-line global-require
  const res = await portalFetch('/integrations/teamlink/recruiters/ensure', {
    method: 'POST', timeoutMs: 60000,
    body: { people: list.map((p) => ({ name: p.name, email: p.email, employeeId: p.employeeId, department: 'HR', designation: 'HR' })), dryRun: !apply },
  });
  return { dryRun: !!(res && res.dryRun), results: (res && res.results) || [] };
}
function ensureHrsQuietly(opts = {}) {
  return ensureHrs({ apply: true, ...opts })
    .then((out) => {
      const made = out.results.filter((r) => r.result === 'created').length;
      if (made) console.log(`[job-portal] ${made} HR login(s) added to the Job Portal`);
      return out;
    })
    .catch(() => null);
}

// PAST EMPLOYEES HAVE NO JOB PORTAL (founder 2026-12-21). Everyone whose TeamLink login is closed (not Active) or whose employment ended
// (Exited / Relieved / Terminated) has their portal recruiter login suspended - never deleted; imports and history stay. Super Admin,
// clients and candidates are never judged here (utils/leftLogin.js). apply=false only lists them.
async function leftEmails() {
  const rows = await prisma.user.findMany({ select: { email: true, role: true, status: true, employee: { select: { employmentStatus: true } } } });
  return [...new Set(rows
    .filter((u) => !['SUPER_ADMIN', 'CLIENT', 'CANDIDATE'].includes(u.role))
    .filter((u) => String(u.status || 'Active') !== 'Active' || LEFT.includes(u.employee && u.employee.employmentStatus))
    .map((u) => emailOf(u)).filter(Boolean))];
}
async function closeLeft({ apply = false } = {}) {
  const emails = await leftEmails();
  if (!emails.length) return { dryRun: !apply, closed: [], already: 0, missing: 0 };
  const { portalFetch } = require('./jobPortalBridge'); // eslint-disable-line global-require
  return portalFetch('/integrations/teamlink/recruiters/close', { method: 'POST', timeoutMs: 60000, body: { emails, dryRun: !apply } });
}
function closeLeftQuietly() {
  return closeLeft({ apply: true })
    .then((out) => { if (out && out.closed && out.closed.length) console.log(`[job-portal] ${out.closed.length} Job Portal login(s) closed (people who left)`); return out; })
    .catch(() => null);
}

module.exports = { bdSeats, bdSeatList, staffEmails, hrs, ensureHrs, ensureHrsQuietly, leftEmails, closeLeft, closeLeftQuietly, bdes, ensureBdes, ensureBdesQuietly, people, seatData, seatList, successorOf, ensure, ensureQuietly, admins, ensureAdmins, ensureAdminsQuietly, ROLES };
