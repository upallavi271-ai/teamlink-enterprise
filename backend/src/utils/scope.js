// ---------------------------------------------------------------------------
// Data scope — step 6/7 of the permission engine.
  //
// Visibility is never role alone. It is
//   user + product + PRODUCT ROLE + department + team + client + ownership
//   + permission.
  //
// And the role is the one for the product being asked about: requirements,
// clients, candidates and the pipeline are scoped by the ATS role, employees
// by the HRMS role, invoices by the Accounts role. An HRMS Employee who is an
// ATS Recruiter is scoped as a Recruiter in ATS and as an employee in HRMS.
  //
// Everything here runs ON THE SERVER and produces Prisma `where` fragments that
// list endpoints must spread in. A hidden button is not access control; the
// frontend hides UI from the same model, but these functions are what actually
// refuses a request.
  //
// This replaces the old DEPT_SCOPED_ROLES / isDeptScopedRole helper and the
// ad-hoc `user.role === 'CLIENT'` filters that were scattered across routes.
// ---------------------------------------------------------------------------

const { isBdeDepartment } = require('./bdeDesk');
const RD = require('./reqDepartments'); // extra departments of a job (2026-10-13)
const RT = require('./reqTeamLeads'); // extra team leads of a job (2026-10-14)
const RR = require('./responseRecipients'); // the recruiters who receive a job's responses (2026-11-20)
const AP = require('./atsProfile');
const NC = require('./nonItClients'); // Medical clients both Medical teams work (founder 2026-12-04)
const SEAT = require('./applicationSeat'); // the seat a profile belongs to: its latest recruiter follow-up (founder 2026-11-28) // NISH (IT staffing): one recruitment department, one shared candidate pool (2026-11-26)

// THE SHARED POOL (founder 2026-11-26, NISH only: "evaru ey profiles add chesina, recruiters ki tls ki andhariki kanipinchali ... valladhi okate
// recruitment dept"). On a copy started with ATS_PROFILE=it-staffing every ATS WORKING login - Recruiter, TL, STL, Manager, Assistant Manager -
// sees every requirement, every candidate (also the ones bulk-uploaded or imported from Excel that are on no requirement yet) and every
// application. What each one may DO stays their role's (permissions.js); the recruiter of each application stays that application's own
// (Application.ownerRecruiterId). BDE, Accounts, HR, Client and Candidate logins keep their own rules. TeamLink (no ATS_PROFILE): always false.
const POOL_ROLES = ['RECRUITER', 'TL', 'STL', 'MANAGER', 'ASSISTANT_MANAGER'];
function sharedCandidatePool(user) {
  if (!AP.itStaffing() || !user) return false;
  const s = atsScopeOf(user); // eslint-disable-line no-use-before-define
  return !s.global && POOL_ROLES.includes(s.atsRole);
}

// Roles that see everything, always.
const GLOBAL_SCOPE_ROLES = ['SUPER_ADMIN', 'ADMIN'];
// HRMS roles that are COMPANY-WIDE BY FUNCTION, in HRMS and only in HRMS.
// "All employees are visible to HR" (§6): the HR desk keeps the whole
// company's records, so department isolation is not the rule for it the way
// it is for a Manager, an STL or a TL. This is the HRMS twin of
// accountsGlobal() below, and it is deliberately NOT part of scopeOf().global
// — see hrmsGlobal().
const HRMS_GLOBAL_ROLES = ['HR'];
// Manager and Assistant Manager are cross-department by DEFAULT, but their
// scope is CONFIGURED: give one an explicit department list on
// Administration -> Users and they are held to it, like any other role.
const CONFIGURABLE_GLOBAL_ROLES = ['MANAGER', 'ASSISTANT_MANAGER'];

function csv(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// The resolved scope for a user. `identity.js` puts these fields on req.user.
// 'NONE' is a product the login does not work in — never a role name to
// match against.
const named = (v) => (v && v !== 'NONE' ? v : null);

// NON IT (founder 2026-10-29): the Manufacturing desk ("Non IT MFG") also works the Medical jobs filed "Non IT Medical";
// the Medical (MED) desk never sees those, and the Manufacturing desk no longer sees MED's.
const DEPT_FAMILY = { manufacturing: ['Non IT Medical'] };
const withFamily = (list) => [...new Set(list.flatMap((d) => [d, ...(DEPT_FAMILY[String(d).toLowerCase()] || [])]))];
// WHO IS IN WHICH DEPARTMENT, for "a profile held by another department's team" (founder 2026-12-02: "ee profile bhavana dhi, kaani
// keerthana login lo endhuku kanipisthundhi? ilaantivi em ayina vuntey check chesi modify cheyyu"): userId -> their ATS department.
// Read in the background and kept a few minutes (the scope functions are synchronous); empty until the first read, which then simply
// leaves nothing out.
let DEPT_PEOPLE = { at: 0, map: new Map(), loading: false };
function deptPeople() {
  if (!DEPT_PEOPLE.loading && Date.now() - DEPT_PEOPLE.at > 5 * 60000) {
    DEPT_PEOPLE.loading = true;
    require('../db').user.findMany({ where: { atsDepartment: { not: null } }, select: { id: true, atsDepartment: true } }) // eslint-disable-line global-require
      .then((rows) => { DEPT_PEOPLE = { at: Date.now(), map: new Map(rows.filter((r) => String(r.atsDepartment || '').trim()).map((r) => [r.id, r.atsDepartment])), loading: false }; })
      .catch(() => { DEPT_PEOPLE.loading = false; });
  }
  return DEPT_PEOPLE.map;
}
// The people of OTHER departments than this TL's (department families together: Manufacturing + Non IT Medical are one desk; the BDE
// desk is not a recruiting team): their profiles stay with their own TL even on a job of this TL's department.
function otherDeptHolders(tlDepts) {
  const mine = new Set(withFamily(tlDepts || []).map((d) => String(d).toLowerCase()));
  if (!mine.size) return [];
  const out = [];
  deptPeople().forEach((dept, id) => {
    const fam = withFamily([dept]).map((d) => String(d).toLowerCase());
    if (/^bde$/i.test(dept)) return;
    if (!fam.some((d) => mine.has(d))) out.push(id);
  });
  return out;
}
// ...and the people of THIS TL's department family (the shared Medical clients, 2026-12-04: on those jobs a TL sees only their own team's
// candidates)
function sameDeptHolders(tlDepts) {
  const mine = new Set(withFamily(tlDepts || []).map((d) => String(d).toLowerCase()));
  if (!mine.size) return [];
  const out = [];
  deptPeople().forEach((dept, id) => {
    const fam = withFamily([dept]).map((d) => String(d).toLowerCase());
    if (!/^bde$/i.test(dept) && fam.some((d) => mine.has(d))) out.push(id);
  });
  return out;
}

function scopeOf(user) {
  const u = user || {};
  const departments = withFamily(csv(u.atsScopeDepartments).length
    ? csv(u.atsScopeDepartments)
    : (u.department ? [u.department] : []));
  const teams = csv(u.atsScopeTeams).length ? csv(u.atsScopeTeams) : (u.team ? [u.team] : []);
  // The three product roles, each falling back to the account-level role for
  // a login that predates them — the same value this file read before.
  // A CUSTOM role (utils/roleRegistry.js) is scoped as the system role it
  // borrows: identity.js puts that alias on u.scopeRoles. For a system role
  // the alias is the role itself, so nothing changes for them.
  const sr = u.scopeRoles || {};
  // P10: the plain Accounts desk (Accountant, no ATS access) reads clients with
  // the Accountant's billing scope.
  const accountsDesk = !named(sr.ats) && !named(u.atsRole) && !!u.products && !u.products.ats && !!u.products.accounts
    && (named(sr.accounts) || named(u.accountsRole)) === 'ACCOUNTANT';
  const atsRole = named(sr.ats) || named(u.atsRole) || (accountsDesk ? 'ACCOUNTANT' : u.role);
  const hrmsRole = named(sr.hrms) || named(u.hrmsRole) || u.role;
  const accountsRole = named(sr.accounts) || named(u.accountsRole) || u.role;
  // A login is globally scoped if it is Super Admin / Admin ANYWHERE — in its
  // account-level role or in any one of its product roles.
  const held = [
    u.role,
    named(sr.hrms) || named(u.hrmsRole),
    named(sr.ats) || named(u.atsRole),
    named(sr.accounts) || named(u.accountsRole),
  ].filter(Boolean);
  // Manager and Assistant Manager see EVERY department (view-only — see
  // can() in permissions.js). A department list on their login no longer
  // narrows what they see.
  const configuredGlobal = held.some((r) => CONFIGURABLE_GLOBAL_ROLES.includes(r));
  // PER-ROLE SPEC (2026-10-03): in ATS a Manager is scoped to THEIR
  // DEPARTMENTS and an Assistant Manager to their ASSIGNED TEAMS, with
  // actions. `global` keeps its HRMS meaning (Manager / Assistant Manager
  // read the whole company there, view-only); `adminGlobal` is the ATS /
  // money reading — Super Admin / Admin only. atsScopeOf() below hands every
  // ATS helper a scope whose `global` IS adminGlobal.
  const adminGlobal = held.some((r) => GLOBAL_SCOPE_ROLES.includes(r));
  return {
    global: adminGlobal || configuredGlobal,
    adminGlobal,
    role: u.role,
    hrmsRole,
    accountsRole,
    atsRole,
    userId: u.id,
    departments,
    teams,
    clientId: u.clientId || null,
    // A BDE's clients: the ones assigned to them on Users (atsScopeClients)
    // plus the ones whose Owner BDE they are (Client.bdeOwner, resolved by
    // utils/identity.js into atsOwnedClientIds — role spec 2026-09-29).
    clientIds: [...new Set([...csv(u.atsScopeClients), ...(Array.isArray(u.atsOwnedClientIds) ? u.atsOwnedClientIds : [])])],
    // A desk BDE's Client.ownerDepartment values (utils/identity.js, from
    // utils/bdeDesk.js): a Manufacturing BDE sees Manufacturing's clients.
    bdeDeskDepartments: Array.isArray(u.atsBdeDeskDepartments) ? u.atsBdeDeskDepartments : [],
    bdeDeskRequirementDepartments: Array.isArray(u.atsBdeDeskRequirementDepartments) ? u.atsBdeDeskRequirementDepartments : [],
    // Q3 (user, 2026-10-09): a BDE's OWN clients = assigned / Owner BDE / second
    // BDE (clientIds) + the clients of their desk that have no BDE yet.
    bdeOwnClientIds: [...new Set([
      ...csv(u.atsScopeClients), ...(Array.isArray(u.atsOwnedClientIds) ? u.atsOwnedClientIds : []),
      ...(Array.isArray(u.atsBdeUnownedClientIds) ? u.atsBdeUnownedClientIds : []),
    ])],
    // A TL's / STL's own department as Client.ownerDepartment spellings
    // (identity.js): they see every client of it (user, 2026-10-09).
    deptClientDepartments: Array.isArray(u.atsDeptClientDepartments) ? u.atsDeptClientDepartments : [],
    // ACCOUNTS (role spec 2026-09-29): the requirements that have a joined
    // candidate — resolved once per request by utils/identity.js.
    joinedRequirementIds: Array.isArray(u.atsJoinedRequirementIds) ? u.atsJoinedRequirementIds : null,
    candidateId: u.candidateId || null,
    employeeId: u.employeeId || null,
    // A TL's team members (user ids), resolved by utils/identity.js when the
    // TL has a team configured; null means "no team — department fallback".
    teamUserIds: Array.isArray(u.atsTeamUserIds) && u.atsTeamUserIds.length ? u.atsTeamUserIds : null,
    // HRMS: an STL's departments / teams (identity.js, spec item 24).
    hrmsTeamScope: Array.isArray(u.hrmsTeamScope) && u.hrmsTeamScope.length ? u.hrmsTeamScope : null,
    // THE SEAT STRUCTURE (utils/positionScope.js, resolved by identity.js):
    // set only for a TL / STL / Recruiter who holds a seat of that kind.
    // When set it is the ATS scope; null -> the team / department logic.
    // Education Team A / B (utils/eduTeams.js): the other team's people and seats, or null
    eduTeam: u.atsEduTeam && Array.isArray(u.atsEduTeam.otherUserIds) ? u.atsEduTeam : null,
    positions: u.atsPositionScope && Array.isArray(u.atsPositionScope.positionCodes)
      && u.atsPositionScope.role === atsRole ? u.atsPositionScope : null,
  };
}

// The ATS reading of scopeOf(): identical, except that `global` is Super
// Admin / Admin only — a Manager / Assistant Manager is held to their
// departments / teams in ATS (per-role spec 2026-10-03). Every ATS helper in
// this file and every ATS route reads this one.
function atsScopeOf(user) {
  const s = scopeOf(user);
  return s.global === s.adminGlobal ? s : { ...s, global: s.adminGlobal };
}

// ATS departments: like departmentsOf() but a Manager / Assistant Manager is
// not unrestricted here.
function atsDepartmentsOf(user) {
  const s = atsScopeOf(user);
  if (s.global) return undefined;
  return s.departments.length ? s.departments : ['__no_department_assigned__'];
}

// --- Seat (position) scope ---------------------------------------------------
// Department -> Team -> TL seat -> recruiter seats -> current holder. Three
// pieces, used by requirementWhere() and applicationWhere() alike so the two
// can never disagree:
//   seatAssignedArms  requirements ASSIGNED to the seats' current holders
//                     (or filed under the seats' codes, for a lead)
//   work ids          what was DONE from the seats (history for a lead,
//                     the holder's own tenure for a recruiter)
//   seatPoolArm       an STL's department(s) still-unassigned openings —
//                     minus any application another team's seat worked on.
//                     NOT for a TL: "only my team's work" (user decision
//                     2026-09-25). An unassigned, unworked requirement is for
//                     the STL / Managers / HR / Admin to see and assign; a TL
//                     sees a requirement once it is assigned to their TL seat
//                     or its holder (tlId / positionCode — the assigned arms)
//                     or once one of their seats works it.
function seatAssignedArms(s) {
  const p = s.positions;
  if (p.role === 'RECRUITER') {
    // a recruiter who receives a job's responses (not assigned to it) sees that job and the responses given to them
    const rr = RR.recipientArm(s.userId);
    return [{ recruiterId: s.userId }, { recruiterIds: { contains: s.userId } }, ...(rr ? [rr] : [])];
  }
  const arms = [p.role === 'STL' ? { stlId: s.userId } : RT.tlArm([s.userId])];
  if (p.role === 'STL') arms.push(RT.tlArm(p.holderUserIds));
  arms.push({ recruiterId: { in: p.holderUserIds } });
  p.holderUserIds.forEach((id) => arms.push({ recruiterIds: { contains: id } }));
  if (p.positionCodes.length) arms.push({ positionCode: { in: p.positionCodes } });
  return arms;
}
function seatPoolArm(s) {
  const p = s.positions;
  if (p.role !== 'STL') return null;
  const departments = [...new Set([...(s.departments || []), ...(p.departments || [])])];
  return departments.length ? { AND: [RD.deptArm(departments), { tlId: null, recruiterId: null }] } : null;
}
// UNASSIGNED = no TL, no primary recruiter, no co-recruiter. The same rule
// the Unassigned chip / badge / alert and POST /requirements/:id/assign's
// "unclaimed" test use.
const UNASSIGNED_WHERE = { tlId: null, recruiterId: null, OR: [{ recruiterIds: null }, { recruiterIds: '' }] };
const isUnassigned = (r) => !!r && !r.tlId && !r.recruiterId && !r.recruiterIds;

// JOBS / REQUIREMENTS ROLE SPEC (2026-09-29) §1 — "TL = assigned to my team
// + UNASSIGNED requirements in my department". This supersedes the
// 2026-09-25 "only my team's work" rule FOR THE REQUIREMENT LIST ONLY: a TL
// sees the department's unassigned openings so they can pick them up and
// assign them. Candidates / applications keep the team-only rule
// (applicationWhere never takes this arm), and so does the TL's Clients
// view ("only clients that have my team's requirements").
function tlPoolArm(s) {
  const departments = [...new Set([...(s.departments || []), ...((s.positions && s.positions.departments) || [])])];
  // Not CLOSED: the pool is work to pick up, not the department's history.
  // (`notIn`, not `not`, so matches() checks a single record exactly.)
  return departments.length
    ? { AND: [RD.deptArm(departments), { status: { notIn: ['CLOSED'] } }, UNASSIGNED_WHERE] }
    : null;
}
function seatRequirementWhere(s, { pool: withPool = true } = {}) {
  const p = s.positions;
  const pool = withPool ? (p.role === 'TL' ? tlPoolArm(s) : seatPoolArm(s)) : null;
  return {
    OR: [
      ...seatAssignedArms(s),
      ...(p.workRequirementIds.length ? [{ id: { in: p.workRequirementIds } }] : []),
      ...(pool ? [pool] : []),
    ],
  };
}
function seatApplicationWhere(s) {
  const p = s.positions;
  const pool = seatPoolArm(s);
  const arms = [{ requirement: { OR: seatAssignedArms(s) } }];
  if (p.workApplicationIds.length) arms.push({ id: { in: p.workApplicationIds } });
  if (pool) {
    arms.push(p.foreignApplicationIds.length
      ? { requirement: pool, id: { notIn: p.foreignApplicationIds } }
      : { requirement: pool });
  }
  return { OR: arms };
}

// --- Requirements ----------------------------------------------------------
// THE ASSIGNMENT CHAIN IS THE SCOPE.
  //
//   Requirement -> Assigned TL -> Assigned Recruiter(s) -> BDE -> Client
  //
// Recruiter: the requirements they are assigned — primary `recruiterId` or a
//   member of the comma-separated `recruiterIds` co-recruiter list.
// TL: the requirements they lead (`tlId`) plus their department's, which is
//   what "their team's" means for a TL who leads a desk rather than one req.
// STL: the same, one level up (`stlId` + assigned departments).
// BDE: their clients and the requirements they own (`bdeId`).
// Client: their own company, and never TeamLink's internal openings.
// Candidate: none — they reach requirements through their own applications.
  //
// `recruiterIds` is matched with `contains` on a delimited string. The ids are
// cuids, so a substring collision is not a practical concern, but the value is
// stored comma-delimited WITH surrounding commas trimmed and `matches()` below
// implements `contains` identically, so a list query and a single-record check
// can never disagree.
// `opts.pool === false` leaves out a TL's department-unassigned arm — the
// "my team's requirements" reading (teamRequirementWhere below).
// A DEPARTMENT TL SEES THEIR DEPARTMENT'S JOBS ONLY (founder 2026-10-29: "education tl ki edu req ey kanipinchali ... same
// medical, mfg"). A job of another department reaches a TL only where their department also works that one (Manufacturing's
// team also works Medical - "bhavna vaallu medical meedha kuda work chesthunnaru") AND it is on their team's chain; never
// the rest (an Education job a Manufacturing TL was once named on). The BDE TL, STLs and everyone else: unchanged.
// Manufacturing's Medical work is filed "Non IT Medical" (2026-10-29), which scopeOf() already adds to their departments.
// NAMED ON IT = MAY OPEN IT (founder 2026-12-03: "kle reqs ippudu nenu bhavana ki assign chesanu, kaani kanipinchatledhu" - Medical jobs given to
// the Manufacturing TL as a second team lead were refused as "outside your access scope"): a TL or recruiter named on a requirement (main
// or extra team lead, main or co-recruiter) always reaches it and its candidates, whatever its department. Both walls below keep
// everything else apart.
function namedOnArm(s) {
  if (!s || !s.userId) return null;
  if (s.atsRole === 'TL') return RT.tlArm([s.userId]);
  if (s.atsRole === 'RECRUITER') return { OR: [{ recruiterId: s.userId }, { recruiterIds: { contains: s.userId } }] };
  return null;
}
const orNamed = (rule, s) => { const named = rule ? namedOnArm(s) : null; return named ? { OR: [rule, named] } : rule; };
// MEDICAL CLIENTS BOTH MEDICAL TEAMS WORK (founder 2026-12-04, utils/nonItClients.js: "ee clients list ki, keerthana team work chestharu, bhavana
// team work chestharu. but both teams were different"): the requirements of the listed clients reach both Medical desks (Medical, and the
// Manufacturing / Non IT Medical desk) past the two walls below; the candidates stay with their own team (applicationWhere: otherDeptHolders,
// and a recruiter's own-candidates rule).
const MED_DESKS = ['medical', 'non it medical', 'manufacturing'];
function sharedClientIds(depts) {
  if (!(depts || []).some((d) => MED_DESKS.includes(String(d).toLowerCase()))) return [];
  return [...NC.idsSync()];
}
// the requirements of the shared clients this desk reaches: all of them for the Manufacturing / Non IT desk (the Medical ones are shown to it
// as Non IT Medical), the Medical ones for the Medical desk (a job filed Non IT Medical is the other desk's own)
function sharedMedArm(depts) {
  const ids = sharedClientIds(depts);
  if (!ids.length) return null;
  // BOTH DESKS, EVERY REQUIREMENT OF THESE CLIENTS (founder 2026-12-07: "nenu ichina 13 clients & andhuloni reqs iddharu handle chestharu")
  return { clientId: { in: ids } };
}
// The same arm for a team lead's OWN views (Clients page, My Team): her team's work plus every requirement of the shared clients. null = none.
function sharedReqArm(user) {
  const s = atsScopeOf(user);
  if (s.global || s.atsRole !== 'TL' || isBdeTl(user)) return null;
  return sharedMedArm(s.departments);
}
// THE MEDICAL DESK A LOGIN SEES (founder 2026-12-04: "medical - keerthana, non it medical - bhavana, mfg - bhavana"): for the Manufacturing /
// Non IT desk, a Medical requirement it reaches (one of the shared Medical clients above) is shown and filtered as "Non IT Medical"; the
// Medical desk keeps seeing it as Medical. null = no change for this login.
function medicalShownAs(user) {
  const s = atsScopeOf(user);
  if (s.global || isBdeTl(user)) return null;
  const d = new Set((s.departments || []).map((x) => String(x).toLowerCase()));
  return (d.has('non it medical') || d.has('manufacturing')) && !d.has('medical') ? 'Non IT Medical' : null;
}
// A MEDICAL-DESK TEAM LEAD ON A SHARED MEDICAL CLIENT'S JOB (founder 2026-12-04: "nenu ichina clients list bhavana ki access vundali" - Bhavana
// opened Keerthana's job and was told "it is not assigned to you"): any job of the listed clients that this TL reaches may be given to THEIR OWN
// team's recruiters (routes/requirements.js, crossDesk) - added beside the people already on it; nobody else is taken off, the team lead stays.
function sharedDeskTl(user, record) {
  const s = atsScopeOf(user);
  if (!record || !record.clientId || s.global || s.atsRole !== 'TL' || isBdeTl(user)) return false;
  if (!sharedClientIds(s.departments).includes(record.clientId)) return false;
  return matches(record, requirementWhere(user));
}
const orShared = (rule, depts) => { const arm = rule ? sharedMedArm(depts) : null; return arm ? { OR: [rule, arm] } : rule; };
function deptTlLimit(user, { shared = true } = {}) {
  const s = atsScopeOf(user);
  if (s.global || s.atsRole !== 'TL' || isBdeTl(user)) return null;
  const own = withFamily([...(s.departments || []), ...((s.positions && s.positions.departments) || [])].filter(Boolean));
  if (!own.length) return null;
  const rule = orNamed(RD.deptArm(own), s);
  return shared ? orShared(rule, own) : rule;
}
// MEDICAL vs NON IT MEDICAL, both ways (founder 2026-10-29: "non it medical related yevi - medical ki kanipinchakudadhu
// (req, profiles); medical related yevi - non it ki kanipinchakudadhu"): a TL or recruiter of the MED desk never reaches a
// "Non IT Medical" job, nor its candidates - even when named on one - and the Manufacturing (Non IT) desk never reaches a
// "Medical" one. A job with no department is not touched.
function nonItSplit(user) {
  const s = atsScopeOf(user);
  if (s.global || isBdeTl(user) || !['TL', 'RECRUITER'].includes(s.atsRole)) return null;
  const d = new Set((s.departments || []).map((x) => String(x).toLowerCase()));
  const hide = d.has('medical') && !d.has('non it medical') ? 'Non IT Medical'
    : (d.has('non it medical') && !d.has('medical') ? 'Medical' : null);
  return hide ? orShared(orNamed({ OR: [{ department: null }, { department: { notIn: [hide] } }] }, s), s.departments) : null;
}
// EDUCATION TEAM A vs TEAM B, both ways (founder 2026-11-11: "team a profiles team b ki kanipinchakudadhu, team b profiles team a
// ki kanipinchakudadhu"): a TL / STL / Recruiter of one Education team never reaches an application of the other team - one whose
// owner recruiter sits (or last sat) in the other team's seats or, with no owner, whose job is the other team's seat or recruiter.
// The jobs themselves stay shared (both teams work the same colleges). Super Admin / Admin / Manager / the BDE desk: unchanged.
function eduSplit(user) {
  const s = atsScopeOf(user);
  // A department TL is not split any more (founder 2026-11-28: "both TLs can see, but it needs to be clearly visible that it belongs
  // to Team A or Team B" - the list shows the team of each profile, utils/applicationSeat.js eduTeamOfSeat).
  if (s.global || !s.eduTeam || isBdeTl(user) || !['STL', 'RECRUITER'].includes(s.atsRole)) return null;
  return s.eduTeam;
}
function eduSplitWhere(et) {
  const users = et.otherUserIds.length ? et.otherUserIds : ['__none__'];
  const seats = et.otherSeats.length ? et.otherSeats : ['__none__'];
  return {
    OR: [
      { AND: [{ NOT: { ownerRecruiterId: null } }, { ownerRecruiterId: { notIn: users } }] },
      {
        ownerRecruiterId: null,
        requirement: { AND: [{ OR: [{ positionCode: null }, { positionCode: { notIn: seats } }] }, { OR: [{ recruiterId: null }, { recruiterId: { notIn: users } }] }] },
      },
    ],
  };
}
function eduSplitOk(et, a) {
  if (a.ownerRecruiterId) return !et.otherUserIds.includes(a.ownerRecruiterId);
  const r = a.requirement || {};
  return !(r.positionCode && et.otherSeats.includes(r.positionCode)) && !(r.recruiterId && et.otherUserIds.includes(r.recruiterId));
}
// opts.sharedPool === false: the login's OWN work even on NISH (the ATS dashboard's "My Work" / "My Team")
function requirementWhere(user, opts = {}) {
  if (!(opts && opts.sharedPool === false) && sharedCandidatePool(user)) return {}; // NISH: one department - every requirement
  const base = requirementWhereBase(user, opts);
  const arms = [base, deptTlLimit(user), nonItSplit(user)].filter(Boolean);
  const where = arms.length === 1 ? base : { AND: arms };
  // THE SHARED MEDICAL CLIENTS (2026-12-04): a team lead of either Medical desk sees every requirement of those clients
  const s = atsScopeOf(user);
  const shared = !s.global && s.atsRole === 'TL' && !isBdeTl(user) && !(opts && opts.pool === false) ? sharedMedArm(s.departments) : null;
  return shared ? { OR: [where, shared] } : where;
}
function requirementWhereBase(user, opts = {}) {
  const withPool = !(opts && opts.pool === false);
  const s = atsScopeOf(user);
  if (s.global) return {};
  // HR IN ATS IS INTERNAL HIRING ONLY (access matrix 2026-09-25 §3). HR sees
  // TeamLink's own openings — requirements filed `internal` under the
  // "TeamLink Consultants — Internal Hiring" client — and none of the client
  // recruitment pipeline. The same person made an ATS Recruiter / TL on
  // Administration -> Users carries that atsRole instead and never reaches
  // this branch. applicationWhere() and candidateWhere() inherit this.
  if (s.atsRole === 'HR') return { internal: true };
  // THE BDE TL (user, 2026-10-09): every client's jobs: the whole BDE book.
  // Never TeamLink's own internal openings.
  if (isBdeTl(user)) return { internal: false };
  // Both Education BDE seats filled: each seat its own requirements (utils/bdeSplit.js). Until then the rules below stand.
  if (user && user.atsBdeSplit) return { internal: false, OR: [{ bdeId: user.id }, { bdeId: null, clientId: { in: user.atsBdeSplit.clientIds } }] };
  // A TL / STL / Recruiter who holds a seat is scoped by the seat structure.
  if (s.positions) return seatRequirementWhere(s, { pool: withPool });
  switch (s.atsRole) {
    case 'ACCOUNTANT':
      // Accounts (role spec 2026-09-29 §1): ONLY requirements that have a
      // joined candidate — the ones that bill. An id list (not a relation
      // filter) so matches() can check a single record exactly.
      return s.joinedRequirementIds && s.joinedRequirementIds.length
        ? { id: { in: s.joinedRequirementIds } } : { id: '__none__' };
    case 'CLIENT':
      // Own company only — and never TeamLink's own internal openings, which
      // are stored against a client but are not that client's work.
      return { clientId: s.clientId || '__none__', internal: false };
    case 'CANDIDATE':
      return { id: '__none__' };
    case 'RECRUITER': {
      const rr = RR.recipientArm(s.userId); // receives the job's responses (utils/responseRecipients.js)
      return { OR: [{ recruiterId: s.userId }, { recruiterIds: { contains: s.userId } }, ...(rr ? [rr] : [])] };
    }
    case 'BDE': {
      // Q3 (user, 2026-10-09): THEIR OWN CLIENTS' jobs: the jobs they are named
      // on, the clients assigned to them / where they are the Owner or second
      // BDE, and the desk's clients that have no BDE yet. Not the whole
      // department's jobs any more (the Clients LIST still shows the desk).
      const or = [{ bdeId: s.userId }];
      if (s.bdeOwnClientIds.length) or.push({ clientId: { in: s.bdeOwnClientIds } });
      return { OR: or };
    }
    case 'TL': {
      // TL = THEIR OWN TEAM'S WORK: what they lead and what their team's
      // recruiters are assigned — never another team's. PLUS (role spec
      // 2026-09-29 §1) the UNASSIGNED requirements of their department, so
      // they can be picked up and assigned (tlPoolArm; left out by
      // teamRequirementWhere). No team configured -> only what they lead.
      const arms = s.teamUserIds
        ? [
          RT.tlArm([s.userId]),
          { recruiterId: { in: s.teamUserIds } },
          ...s.teamUserIds.map((id) => ({ recruiterIds: { contains: id } })),
        ]
        : [RT.tlArm([s.userId])];
      const pool = withPool ? tlPoolArm(s) : null;
      if (pool) arms.push(pool);
      // THE BDE TL also sees the NEW JOB REQUESTS nobody has picked up yet
      // (user, 2026-10-09): a draft client job with no TL and no recruiter on it
      // — what a client sends from the portal or a BDE asks for. They are not
      // theirs to activate (that stays with the BDE / Manager / Admin); they
      // are theirs to follow.
      if (withPool && isBdeTl(user)) arms.push({ status: 'DRAFT', internal: false, tlId: null, recruiterId: null });
      return arms.length === 1 ? arms[0] : { OR: arms };
    }
    case 'STL': {
      const or = [{ stlId: s.userId }];
      if (s.departments.length) or.push(RD.deptArm(s.departments));
      return { OR: or };
    }
    case 'ASSISTANT_MANAGER':
      // PER-ROLE SPEC (2026-10-03): the ASSIGNED TEAMS — what their teams'
      // TLs and recruiters lead / are assigned (utils/identity.js resolves
      // the members into teamUserIds) plus the department's unassigned
      // openings, so new work can be picked up and assigned. No team
      // assigned on Users -> their department(s), as for a Manager.
      if (s.teamUserIds) {
        const arms = [
          RT.tlArm(s.teamUserIds),
          { stlId: s.userId },
          { recruiterId: { in: s.teamUserIds } },
          ...s.teamUserIds.map((id) => ({ recruiterIds: { contains: id } })),
        ];
        const pool = withPool ? tlPoolArm(s) : null;
        if (pool) arms.push(pool);
        return { OR: arms };
      }
      return s.departments.length ? RD.deptArm(s.departments) : { id: '__none__' };
    case 'MANAGER':
      // Q2 (user, 2026-10-09): the Manager READS every department: jobs,
      // candidates, interviews, reports and the dashboard. Reading is not editing:
      // their actions are view + approve only (permissions.js LEAD_ATS_WRITES).
      return {};
    default:
      // Employees / accountants with no ATS working role see no requirements.
      return { id: '__none__' };
  }
}

// "My team's requirements" — requirementWhere() without a TL's department
// pool of unassigned openings. Identical to requirementWhere() for every
// other role. Drives a TL's Clients view, their candidates / applications
// and the "My Team" chip.
function teamRequirementWhere(user) {
  // sharedPool: false - "my team's" stays the team's own work on NISH too (the shared pool is applied by the callers that want it)
  return requirementWhere(user, { pool: false, sharedPool: false });
}

// Is this user personally named on this requirement's assignment chain? Used
// for the EDIT / ASSIGN split: a TL can SEE a requirement in their department
// without being the person who may re-assign or edit it.
function isAssignedTo(user, requirement) {
  const s = atsScopeOf(user);
  if (!requirement) return false;
  // A Manager / Assistant Manager runs EVERY requirement inside their own
  // department / teams (per-role spec 2026-10-03) — not only the ones that
  // name them.
  if (['MANAGER', 'ASSISTANT_MANAGER'].includes(s.atsRole) && matches(requirement, requirementWhere(user))) return true;
  const co = csv(requirement.recruiterIds);
  return requirement.recruiterId === s.userId
    || co.includes(s.userId)
    // a recruiter who receives this job's responses works them (utils/responseRecipients.js, 2026-11-20)
    || (s.atsRole === 'RECRUITER' && !!requirement.id && RR.isRecipient(requirement.id, s.userId))
    || requirement.tlId === s.userId
    || RT.extrasOf(requirement.id).includes(s.userId)
    || requirement.stlId === s.userId
    || requirement.bdeId === s.userId
    // A BDE owns the requirements of THEIR clients (role spec 2026-09-29:
    // "full access to own clients"), not only the ones naming them as BDE.
    || (s.atsRole === 'BDE' && !user.atsBdeSplit && !!requirement.clientId && s.bdeOwnClientIds.includes(requirement.clientId))
    // both Education BDE seats filled: the jobs of this seat (utils/bdeSplit.js)
    || (!!user.atsBdeSplit && matches(requirement, requirementWhereBase(user)))
    // THE BDE TL (user, 2026-10-09) works EVERY client's job request: open it,
    // complete it, post it — never TeamLink's own internal hiring.
    || (!requirement.internal && isBdeTl(user));
}

// --- Job Portal ------------------------------------------------------------
// The portal adds NO new scope rule. A user's portal rows are their
// requirement rows — requirementWhere() above, unchanged — optionally
// narrowed to the ones actually published. That is deliberate: if portal
// visibility had its own rule it could drift away from requirement
// visibility, and a Medical recruiter would end up seeing IT postings in one
// screen and not the other.
  //
// A CLIENT's client-portal view is requirementWhere()'s client branch (own
// company, never TeamLink's internal openings) with the publish flag REPORTED
// per row rather than used as a filter: the client wants to know which of
// their requirements are out, which is not the same as hiding the ones that
// are not. `publishedOnly` exists for the one caller that does need it —
// scoped Sync, which can only push out what has actually been published.
function portalRequirementWhere(user, { publishedOnly = false } = {}) {
  const base = requirementWhere(user);
  return publishedOnly ? { ...base, portalPublished: true } : base;
}

// --- Clients ---------------------------------------------------------------
// THE BDE TL (user, 2026-10-08): a TL of the BDE department sees EVERY client
// and its agreement — the whole book the BDE desks between them work.
function isBdeTl(user) {
  const s = atsScopeOf(user);
  return !s.global && s.atsRole === 'TL' && isBdeDepartment(s.departments);
}

// A department that lives in JOBS, not clients ("Non IT Medical": the Manufacturing desk's jobs at Medical clients, 2026-10-29):
// the clients holding such a job are theirs too - names only for a TL, like the rest of the list.
function withJobDepartments(s, own) {
  const jobOnly = (s.departments || []).filter((d) => !(s.deptClientDepartments || []).includes(d) && /^non it medical$/i.test(d));
  const withJobs = jobOnly.length ? { OR: [own, { requirements: { some: { department: { in: jobOnly } } } }] } : own;
  // the Medical clients both Medical teams work (2026-12-04) are in both desks' client lists
  const sharedIds = sharedClientIds(s.departments);
  return sharedIds.length ? { OR: [withJobs, { id: { in: sharedIds } }] } : withJobs;
}

function clientWhere(user) {
  const s = atsScopeOf(user);
  if (s.global) return {};
  if (isBdeTl(user)) return {};
  // MANAGER (user's visibility matrix, 2026-10-09): "Manager = all departments".
  // Seeing every client is NOT the right to edit / delete / approve — those stay
  // separate permissions (permissions.js; the Manager is view + approve).
  // An Assistant Manager stays with their assigned departments (below).
  if (s.atsRole === 'MANAGER') return {};
  // HR — Internal Hiring only: the one internal client record, nothing else.
  if (s.atsRole === 'HR') return { clientType: 'Internal' };
  // AN ATS LOGIN WITH NO ATS WORKING ROLE SEES NO ATS RECORDS.
  //
  // The ATS modules are visible to an Employee (product table), and every
  // other helper already sent a roleless login to nothing — but this one fell
  // through to the department branch, so a plain employee's Clients screen
  // showed their department's client while Requirements and Candidates showed
  // zero. One rule: the modules open, and they fill the moment that person is
  // made a Recruiter or a BDE on Administration -> Users.
  if (s.atsRole === 'EMPLOYEE') return { id: '__none__' };
  // ACCOUNTS (clients role spec 2026-09-29 §1): "clients with billing" —
  // a requirement with a joined candidate, or an invoice raised against them.
  if (s.atsRole === 'ACCOUNTANT') {
    const ids = s.joinedRequirementIds || [];
    return { OR: [...(ids.length ? [{ requirements: { some: { id: { in: ids } } } }] : []), { invoices: { some: {} } }] };
  }
  // TL (clients role spec §1): "only clients that have my team's
  // requirements" — not the department's directory, not the unassigned pool.
  // USER RULE 2026-10-09 ("EDU clients andaru EDU TL login lo kanipinchali; same
  // for MED, MFG, IT"): a TL / STL sees ALL clients of THEIR OWN DEPARTMENT in
  // the Clients list / detail / pickers — view only (the field level stays
  // 'names only' for a TL, 'basics' for an STL: clientRedact.js). Jobs and
  // candidates of a TL stay their team's / chain's. A TL / STL whose department
  // is unknown keeps the old arm (the clients their work is for).
  if (s.atsRole === 'TL') {
    return s.deptClientDepartments.length
      ? withJobDepartments(s, { ownerDepartment: { in: s.deptClientDepartments } })
      : { requirements: { some: teamRequirementWhere(user) } };
  }
  if (s.atsRole === 'STL') {
    return s.deptClientDepartments.length
      ? withJobDepartments(s, { ownerDepartment: { in: s.deptClientDepartments } })
      : { requirements: { some: requirementWhere(user) } };
  }
  if (s.atsRole === 'CLIENT') return { id: s.clientId || '__none__' };
  if (s.atsRole === 'CANDIDATE') return { id: '__none__' };
  // A BDE sees their own clients — assigned on Users or Owner BDE, and any
  // they hold a requirement for — plus, for a desk BDE (Manufacturing,
  // Medical, Education …), every client of that desk (utils/bdeDesk.js).
  if (s.atsRole === 'BDE') {
    return {
      OR: [
        ...(s.clientIds.length ? [{ id: { in: s.clientIds } }] : []),
        ...(s.bdeDeskDepartments.length ? [{ ownerDepartment: { in: s.bdeDeskDepartments } }] : []),
        // A client the BDE is named on a job for. NOT the desk's jobs (a Medical
        // job for an Education client does not make that client Medical's):
        // "each department's BDE sees THAT department's clients" (2026-10-09).
        { requirements: { some: { bdeId: s.userId } } },
      ],
    };
  }
  // A recruiter is scoped by their ASSIGNMENT, here as everywhere else: the
  // clients they actually hold a requirement for. They cannot raise a
  // requirement (see permissions.js SET.RAISE), so they have no reason to
  // browse the directory of clients they do not work on.
  if (s.atsRole === 'RECRUITER') {
    return { requirements: { some: requirementWhere(user) } };
  }
  // TL / STL / Manager / Assistant Manager reach the client directory — they
  // CAN raise a requirement and this is the backing list for doing so — but
  // DEPARTMENT ISOLATION applies here too: a Medical TL is offered Medical's
  // clients, not the Educational desk's. `ownerDepartment` is the client's own
  // desk; the second arm keeps any client they already hold a requirement for,
  // so a cross-desk assignment never blanks a row they legitimately work on.
  // departmentsOf(), NOT scopeDepartments(): HR's company-wide HRMS reach is
  // an HRMS fact and must never widen the ATS client directory.
  // atsDepartmentsOf(): a Manager / Assistant Manager is department-held here.
  const departments = atsDepartmentsOf(user);
  if (departments === undefined) return {};
  // ASSISTANT MANAGER (visibility matrix 2026-10-09): "assigned departments
  // only" — a client of another department stays hidden even when one of its
  // jobs is filed under their department.
  if (s.atsRole === 'ASSISTANT_MANAGER') return { ownerDepartment: { in: departments } };
  return {
    OR: [
      { ownerDepartment: { in: departments } },
      { requirements: { some: requirementWhere(user) } },
    ],
  };
}

// --- Applications / pipeline / interviews ----------------------------------
// One shared rule: an application is visible when its requirement is, or when
// it belongs to the signed-in candidate.
// A RECRUITER SEES ONLY THEIR OWN CANDIDATES (founder 2026-10-26): on top of the requirement rule, an application must be theirs
// (ownerRecruiterId). Wherever it came from - portal, job board, careers page, import - it is given to the requirement's own
// recruiter the moment it is made (utils/applicationOwner.js), so a co-recruiter on the same job never sees it. An application
// with NO owner is one whose requirement has no recruiter (old imported work): it stays with whoever the requirement rule gives it
// to - the seat holder / TL - as before. TLs, BDEs and above are not narrowed by this.
function ownOnlyArm(s) {
  return s && s.atsRole === 'RECRUITER' && s.userId ? { OR: [{ ownerRecruiterId: s.userId }, { ownerRecruiterId: null }] } : null;
}
function applicationWhere(user, opts = {}) {
  if (!(opts && opts.sharedPool === false) && sharedCandidatePool(user)) return {}; // NISH: the shared pool - every application, whoever's recruiter it is
  const base = applicationWhereBase(user);
  const own = ownOnlyArm(atsScopeOf(user));
  const limit = deptTlLimit(user); // a department TL's candidates: their department's jobs only (2026-10-29)
  const split = nonItSplit(user); // Medical vs Non IT Medical, both ways (2026-10-29)
  const edu = eduSplit(user); // Education Team A vs Team B, both ways (2026-11-11)
  const arms = [base, ...(own ? [own] : []), ...(limit ? [{ requirement: limit }] : []), ...(split ? [{ requirement: split }] : []), ...(edu ? [eduSplitWhere(edu)] : [])];
  let where = arms.length === 1 ? base : { AND: arms };
  const s0 = atsScopeOf(user);
  // A RECRUITER IN A SEAT SEES THAT SEAT'S PROFILES (founder 2026-11-28: "ahh positions lo ey recruiters vacharo, ahh recruiters logins
  // lo ee profiles display avvali, evari profiles vallakey display avvali"; worked from two seats: "Latest seat only"): every profile
  // whose latest recruiter follow-up is on their seat - the previous holder's work too - and no profile whose latest seat is another
  // one. A profile with no seat on any recruiter follow-up keeps the rule above (assigned jobs, own work).
  // A RECRUITER ALWAYS SEES WHO THEY ADDED (founder 2026-12-07: N Saikumar searched "k. Mercy Priyanka" - 0 results - while Add candidate said
  // "already with N Saikumar"; he had added her on a job of another seat): an application they own, that no seat has worked since (no recruiter
  // follow-up on any seat), is in their view; one worked on another seat stays with that seat.
  // (added by hand: not a Job Portal response or a walk-in routed to them, and never TeamLink's own internal hiring)
  const mineUnseated = !s0.global && s0.atsRole === 'RECRUITER' && s0.userId ? { AND: [{ ownerRecruiterId: s0.userId }, { OR: [{ source: null }, { source: { notIn: ['TeamLink Job Portal', 'Walk-in QR'] } }] }, { requirement: { internal: false } }] } : null;
  if (!s0.global && s0.atsRole === 'RECRUITER' && s0.positions && Array.isArray(s0.positions.seatApplicationIds)) {
    where = { OR: [s0.positions.seatWhere || { id: '__none__' }, { AND: [mineUnseated ? { OR: [where, mineUnseated] } : where, SEAT.UNSEATED_WHERE] }] };
  } else if (mineUnseated) where = { OR: [where, { AND: [mineUnseated, SEAT.UNSEATED_WHERE] }] };
  // A TEAM LEAD'S OWN CANDIDATES ARE ALWAYS IN THEIR VIEW (founder 2026-11-28: TLs bring joinings too - a TL owns the people they add,
  // utils/applicationOwner.js): a TL / STL sees the applications they own even on a requirement with no TL yet, another team's seat or
  // the other side of the Medical / Non IT split. Nothing else widens.
  const s = atsScopeOf(user);
  if (!s.global && ['TL', 'STL'].includes(s.atsRole) && s.userId && !isBdeTl(user)) {
    // THE OLD WORK OF THE TL'S DEPARTMENT (founder 2026-11-28: "old data vundhi kadha, adhi kuda TLs ki kanipinchali, vallaki only new
    // data matramey kanipisthundhi"): work from before the team seats (before October 2026) carries no seat, so the seat rule hid it.
    // A TL also sees their own department's applications from before then - Medical / Non IT apart (the department list), and in
    // Education whatever belongs to the other team's people or seats stays with that team (eduSplitWhere).
    const depts = (s.departments || []).filter((d) => d && !/^bde$/i.test(d));
    const old = depts.length
      ? { AND: [{ createdAt: { lt: OLD_WORK_BEFORE } }, { requirement: { department: { in: depts } } }, ...(edu ? [eduSplitWhere(edu)] : [])] }
      : null;
    // A DEPARTMENT TL SEES EVERY PROFILE OF THEIR DEPARTMENT (founder 2026-11-28: "ee dept profiles anni present vunna TLs ki visible
    // avvali ... TL ki andhari profiles display avvali"): every application on a job of their department - Medical and Non IT
    // still apart (deptTlLimit) - whichever seat or recruiter it is with, old or new. In Education both TLs see both teams.
    const dept = s.atsRole === 'TL' ? deptTlLimit(user, { shared: false }) : null;
    // the shared Medical clients (2026-12-04): on their jobs only this TL's own team's candidates - never the other desk's, never the old
    // unassigned profiles (those stay with the department they were filed under)
    const sharedReq = s.atsRole === 'TL' ? sharedMedArm(depts) : null;
    const mates = sharedReq ? sameDeptHolders(depts) : [];
    const sharedOwn = sharedReq && mates.length ? { AND: [{ requirement: sharedReq }, { ownerRecruiterId: { in: mates } }] } : null;
    // ...except a profile HELD BY ANOTHER DEPARTMENT'S TEAM (founder 2026-12-02): it stays with that team's TL, even on this TL's job
    const others = otherDeptHolders(depts);
    const seen = { OR: [...(dept ? [{ requirement: dept }] : []), ...(old ? [old] : []), ...(sharedOwn ? [sharedOwn] : []), where] };
    const out = { OR: [{ ownerRecruiterId: s.userId }, others.length ? { AND: [seen, { OR: [{ ownerRecruiterId: null }, { ownerRecruiterId: { notIn: others } }] }] } : seen] };
    // THE SHARED MEDICAL CLIENTS, the Non IT desk (2026-12-04): on their Medical jobs only its own team's candidates - the old unassigned
    // profiles there are the Medical desk's history and stay with it
    const sharedIds = medicalShownAs(user) ? sharedClientIds(depts) : [];
    if (sharedIds.length) {
      return { AND: [out, { OR: [{ requirement: { OR: [{ clientId: { notIn: sharedIds } }, { department: null }, { department: { notIn: ['Medical'] } }] } }, { ownerRecruiterId: { in: [s.userId, ...mates.length ? mates : sameDeptHolders(depts)] } }] }] };
    }
    return out;
  }
  return where;
}
const OLD_WORK_BEFORE = new Date('2026-10-01T00:00:00+05:30');
function applicationWhereBase(user) {
  const s = atsScopeOf(user);
  if (s.global) return {};
  // HR falls through to the requirement rule below: internal openings only.
  if (s.atsRole === 'CANDIDATE') {
    return { candidateId: s.candidateId || '__none__' };
  }
  // SEAT SCOPE IS PER APPLICATION, not per requirement: one Education opening
  // can be worked by Team A and Team B, and each TL sees their own team's
  // candidates on it, not the other's.
  // Q2: the Manager reads every department (view + approve only).
  if (s.atsRole === 'MANAGER') return {};
  if (s.positions && !isBdeTl(user)) return seatApplicationWhere(s);
  // THE BDE TEAM (BDE and BDE TL, user 2026-10-09): only the candidates that are
  // relevant to a client (BDE_CANDIDATE_STAGES: with the BDE or later), on their
  // own clients' jobs. Recruiter review, TL review and the AI interview steps are
  // the recruiters' business.
  if (s.atsRole === 'BDE' || isBdeTl(user)) {
    const desk = bdeDeskShareWhere(user, s);
    return { AND: [desk ? { OR: [{ requirement: teamRequirementWhere(user) }, desk] } : { requirement: teamRequirementWhere(user) }, bdeStageWhere()] };
  }
  // teamRequirementWhere: a TL's department pool of UNASSIGNED requirements
  // widens their requirement list only — never their candidates.
  return { requirement: teamRequirementWhere(user) };
}

// The steps at which a candidate concerns a BDE's client: with the BDE, shared
// with the client, and everything after. A held candidate counts when they had
// already been put in front of the client.
const BDE_CANDIDATE_STAGES = [
  'WITH_BDE', 'BDE_APPROVED', 'SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED',
  'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED', 'REJECTED',
];
// TL-SHARED PROFILES (founder 2026-10-29): whatever a TL of any department passes to the
// BDE check reaches EVERY BDE of that department's desk (BDE-EDU <- Education, BDE-MFG <-
// Non IT MFG + Non IT Medical, BDE-MED <- Medical), not only the BDE named on the client.
// The stage rule (bdeStageWhere) still applies: with the BDE or later, never before.
// Two BDE seats on one desk (utils/bdeSplit.js): the jobs stay split, but a profile WAITING for the BDE check (WITH_BDE) shows to
// both seats, so either can check it and send it on (founder 2026-11-30: a TL's profile on one seat's job reached only that seat),
// and every joining of the desk shows to both too (founder 2026-11-30: every Team A and Team B joining for each Education BDE).
// ...and every profile at the client steps (founder 2026-12-02: "ee profiles kuda bde ki chupinchali, interview book cheyyadaniki" -
// "Yes, both see them"): shared with the client, client review / shortlist, interview, selected, offer - so either Education BDE can
// book the interview. The requirements themselves stay split.
const SPLIT_SHARED_STAGES = ['WITH_BDE', 'BDE_APPROVED', 'SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];
function bdeDeskShareWhere(user, s) {
  if (s.atsRole !== 'BDE' || isBdeTl(user)) return null;
  // THE TWO SEATS WORK TOGETHER (owner 2026-12-21 evening: "harshitha and sailaja eddarini kalupu separate separate pettaku.. vallu kalisi work cheystharu"):
  // the same-day 15:00 change that gave each Education BDE seat only its own jobs' candidates (860fea4) is taken back. With both seats filled, each
  // one sees the other's profiles at the BDE steps again (waiting for the BDE check, the client steps, interview, selected, offer, joined), so either can
  // check, book and send feedback. The jobs themselves (Requirements) and the job's named BDE stay split as before.
  const depts = s.bdeDeskRequirementDepartments || [];
  if (!depts.length) return null;
  // ...and one REJECTED after an interview (founder 2026-12-09, "This record is outside your access scope" on Send feedback): the seat that
  // saved the client's Rejected feedback must still send it, see it in the calendar and in its history
  return user.atsBdeSplit
    ? { requirement: { department: { in: depts } }, OR: [{ stage: { in: SPLIT_SHARED_STAGES } }, { stage: 'REJECTED', interviewAt: { not: null } }] }
    : { requirement: { department: { in: depts } } };
}
function bdeStageWhere() {
  return {
    OR: [
      { stage: { in: BDE_CANDIDATE_STAGES } },
      { stage: 'HOLD', stageEvents: { some: { toStage: { in: ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED'] } } } },
    ],
  };
}

// CLIENT NAMES FOR A PICKER (GET /requirements/client-options — the Add
// Requirement form and the Client filter). Names only, never the record. A
// TL may raise a requirement for any client of their department, so the
// picker keeps the department directory the TL's Clients view no longer has.
function clientPickerWhere(user) {
  const s = atsScopeOf(user);
  if (isBdeTl(user)) return {};
  // TL / STL / Assistant Manager may RAISE a requirement for any client of
  // their department, so the picker keeps the department directory their
  // (narrower) Clients view does not have.
  if (['TL', 'STL', 'ASSISTANT_MANAGER'].includes(s.atsRole) && !s.global) {
    const departments = atsDepartmentsOf(user);
    if (departments === undefined) return {};
    return {
      OR: [
        { ownerDepartment: { in: [...new Set([...departments, ...(s.deptClientDepartments || [])])] } },
        { requirements: { some: requirementWhere(user) } },
      ],
    };
  }
  return clientWhere(user);
}

// THE ROLE A SCREEN IS DRAWN FOR (Jobs / Requirements and Clients role
// specs, 2026-09-29). One answer, from the ATS scope role, shared by the
// routes that shape responses per role (routes/requirements.js,
// routes/clients.js) so the column / section / tab rules cannot drift:
//   admin      Super Admin / Admin (global)
//   mgmt       Manager / Assistant Manager (global, view-only)
//   bde · tl · stl · recruiter · accounts · hr · client · candidate · none
function atsViewRole(user) {
  const s = atsScopeOf(user);
  const held = [s.role, s.atsRole];
  if (held.some((r) => GLOBAL_SCOPE_ROLES.includes(r))) return 'admin';
  if (held.some((r) => CONFIGURABLE_GLOBAL_ROLES.includes(r))) return 'mgmt';
  if (s.global) return 'admin';
  return {
    BDE: 'bde', TL: 'tl', STL: 'stl', RECRUITER: 'recruiter', ACCOUNTANT: 'accounts',
    HR: 'hr', CLIENT: 'client', CANDIDATE: 'candidate',
  }[s.atsRole] || 'none';
}

// The role the CLIENTS screens are drawn for: atsViewRole(), except that a
// BDE TL reads clients and agreements as a BDE does (all of them — see
// clientWhere()). Requirements and candidates keep the TL view.
function clientViewRole(user) {
  return isBdeTl(user) ? 'bde' : atsViewRole(user);
}

// Record-level twin of applicationWhere() for an application already loaded
// WITH its requirement (candidate detail, etc.). Same rule, evaluated in
// memory — matches() cannot follow the `requirement` relation by itself.
// PERF (Batch 1, 2026-10-09): this runs once per application on a 20k-row list
// (18-24k calls per login). The scope, the BDE-TL test and the team `where`
// depend only on the login, so they are worked out ONCE per login object and
// reused (6-9 s of the 12-17 s a BDE / TL waited for the Candidates list was
// rebuilding them for every application). The memo is dropped the moment any
// field of the login that the scope reads is a different value.
const APP_SCOPE_FIELDS = [
  'atsScopeDepartments', 'department', 'atsScopeTeams', 'team', 'scopeRoles', 'atsRole', 'hrmsRole', 'accountsRole', 'role',
  'products', 'id', 'clientId', 'atsScopeClients', 'atsOwnedClientIds', 'atsBdeDeskDepartments', 'atsBdeDeskRequirementDepartments',
  'atsBdeUnownedClientIds', 'atsDeptClientDepartments', 'atsJoinedRequirementIds', 'candidateId', 'employeeId', 'atsTeamUserIds',
  'hrmsTeamScope', 'atsPositionScope', 'atsBdeSplit', 'atsEduTeam',
];
const APP_SCOPE_MEMO = new WeakMap();
function appScopeCtx(user) {
  if (!user || typeof user !== 'object') return null;
  let e = APP_SCOPE_MEMO.get(user);
  if (e) {
    let same = true;
    for (let i = 0; i < APP_SCOPE_FIELDS.length; i += 1) if (user[APP_SCOPE_FIELDS[i]] !== e.sig[i]) { same = false; break; }
    if (same) return e;
  }
  const s = atsScopeOf(user);
  e = { sig: APP_SCOPE_FIELDS.map((f) => user[f]), s, bdeTl: isBdeTl(user), teamWhere: null, arms: null, pool: undefined, shared: sharedCandidatePool(user) };
  APP_SCOPE_MEMO.set(user, e);
  return e;
}
// The login's ATS scope, worked out once per login (see appScopeCtx). READ ONLY: the same object is handed out every time.
function atsScopeCached(user) {
  const ctx = appScopeCtx(user);
  return ctx ? ctx.s : atsScopeOf(user);
}
// The same for "does this login work the shared pool" (sharedCandidatePool above).
function sharedPoolCached(user) {
  const ctx = appScopeCtx(user);
  return ctx ? ctx.shared : sharedCandidatePool(user);
}
// The login's department rules, worked out once and not once per application (a team lead's Candidates list asked for them 20k times after every
// change, 2026-12-31). They also read four things that can change while a login is being served - who sits in which department, the shared Medical
// clients, a job's extra departments and extra team leads - so they are worked out again the moment any of those is a different copy.
function appRules(ctx, user) {
  const { s } = ctx;
  const tl = s.atsRole === 'TL' && !ctx.bdeTl;
  const people = tl ? deptPeople() : null;
  const clients = NC.idsSync();
  const deptRev = RD.revision();
  const leadRev = RT.revision();
  const was = ctx.rules;
  if (was && was.people === people && was.clients === clients && was.deptRev === deptRev && was.leadRev === leadRev) return was;
  const own = tl ? (s.departments || []).filter((d) => d && !/^bde$/i.test(d)) : [];
  ctx.rules = {
    people, clients, deptRev, leadRev,
    others: new Set(tl ? otherDeptHolders(own) : []),
    team: new Set(tl ? sameDeptHolders(own) : []),
    shownAs: tl ? medicalShownAs(user) : null,
    sharedClients: new Set(tl ? sharedClientIds(s.departments) : []),
    dept: tl ? deptTlLimit(user, { shared: false }) : null,
    walls: [deptTlLimit(user), nonItSplit(user)].filter(Boolean),
    edu: eduSplit(user),
    desk: bdeDeskShareWhere(user, s),
  };
  return ctx.rules;
}
function applicationInScope(user, application) {
  const ctx = appScopeCtx(user);
  const s = ctx.s;
  if (s.global) return true;
  if (!application) return false;
  if (ctx.shared) return true; // NISH: the shared pool
  // a recruiter in a seat: the seat's profiles, by the latest recruiter follow-up (founder 2026-11-28, see applicationWhere)
  if (s.atsRole === 'RECRUITER' && s.positions && Array.isArray(s.positions.seatApplicationIds)) {
    const v = SEAT.seatVerdict(application.id, s.positions.ownPositionCodes);
    if (v === 'mine') return true;
    if (v === 'other') return false;
  }
  // ...and who they added themselves, on any seat's job, while no seat has worked it (applicationWhere mineUnseated, founder 2026-12-07): the
  // lists show it, so its page shows it too (2026-12-10)
  if (s.atsRole === 'RECRUITER' && s.userId && application.ownerRecruiterId === s.userId && SEAT.seatVerdict(application.id, []) === 'none'
    && !['TeamLink Job Portal', 'Walk-in QR'].includes(application.source) && application.requirement && !application.requirement.internal) return true;
  const rules = appRules(ctx, user);
  // a department TL: every profile of their department, and the ones they own (founder 2026-11-28, see applicationWhere)
  if (s.atsRole === 'TL' && !ctx.bdeTl) {
    if (s.userId && application.ownerRecruiterId === s.userId) return true;
    // held by another department's team: that team's TL's, not this one's (founder 2026-12-02)
    if (application.ownerRecruiterId && rules.others.has(application.ownerRecruiterId)) return false;
    // the shared Medical clients, the Non IT desk (2026-12-04): on their Medical jobs only its own team's candidates
    const rq = application.requirement || {};
    if (rules.shownAs && rq.clientId && /^medical$/i.test(rq.department || '') && rules.sharedClients.has(rq.clientId)
      && !rules.team.has(application.ownerRecruiterId)) return false;
    const { dept } = rules;
    if (dept && application.requirement && matches(application.requirement, dept)) return true;
  }
  // another recruiter's candidate (founder 2026-10-26)
  if (s.atsRole === 'RECRUITER' && application.ownerRecruiterId && application.ownerRecruiterId !== s.userId) return false;
  if (s.atsRole === 'CANDIDATE') return application.candidateId === s.candidateId;
  const r = application.requirement;
  // one application on a profile page: the same department rules as the lists (2026-10-29)
  for (const rule of rules.walls) if (!(r && matches(r, rule))) return false;
  const { edu } = rules; // Education Team A vs Team B (2026-11-11)
  if (edu && !eduSplitOk(edu, application)) return false;
  if (s.atsRole === 'BDE' || ctx.bdeTl) {
    // a held profile counts when it had already been with the client (applicationSeat.js keeps that list), exactly as bdeStageWhere reads it
    const atClient = BDE_CANDIDATE_STAGES.includes(application.stage) || (application.stage === 'HOLD' && SEAT.heldAfterClient(application.id));
    if (!atClient) return false;
    const fits = (a) => (a.stage && a.stage.in ? a.stage.in.includes(application.stage) : (a.stage ? a.stage === application.stage : true)) && (!a.interviewAt || !!application.interviewAt);
    if (!ctx.teamWhere) ctx.teamWhere = teamRequirementWhere(user);
    const { desk } = rules;
    return !!r && (matches(r, ctx.teamWhere) || (!!desk && matches(r, desk.requirement) && (!desk.OR || desk.OR.some(fits))));
  }
  if (s.atsRole === 'MANAGER') return true;
  if (!s.positions) {
    if (!ctx.teamWhere) ctx.teamWhere = teamRequirementWhere(user);
    return !!r && matches(r, ctx.teamWhere);
  }
  const p = s.positions;
  if (idSet(p, 'workApplicationIds').has(application.id)) return true;
  if (!r) return false;
  if (!ctx.arms) { ctx.arms = { OR: seatAssignedArms(s) }; ctx.pool = seatPoolArm(s); }
  if (matches(r, ctx.arms)) return true;
  const pool = ctx.pool;
  return !!pool && matches(r, pool) && !idSet(p, 'foreignApplicationIds').has(application.id);
}
// Set views of the seat scope's id lists, built once per request object —
// applicationInScope() runs once per application on a 20k-row list.
const ID_SETS = new WeakMap();
function idSet(p, key) {
  if (!ID_SETS.has(p)) ID_SETS.set(p, {});
  const cache = ID_SETS.get(p);
  if (!cache[key]) cache[key] = new Set(p[key] || []);
  return cache[key];
}

// --- Candidates ------------------------------------------------------------
// "A Client only sees candidates SHARED with that client."
  //
// Reaching the client's requirement is not enough: a candidate sitting at
// Recruiter Review on a client's role has not been put in front of that client
// yet, and the client must not see them. These are the stages from the moment
// a profile is shared onward. routes/candidates.js applies this on top of
// applicationWhere(), and also treats an application that EVER reached one of
// these stages as shared — so a candidate the client themselves rejected does
// not vanish from their view, while one rejected internally beforehand never
// appears at all.
const CLIENT_SHARED_STAGES = [
  'SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED',
  'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED',
  'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED',
];

// A candidate record is reachable when the user can reach one of its
// applications. Candidates themselves see only their own record.
// PEOPLE ON NO REQUIREMENT YET (founder 2026-12-07: the bulk-imported people sat with Super Admin only): a TL, STL or recruiter sees them too,
// so they can be put on a job - a person from the Medical Team Interviews sheet only on the Medical desk, one from the BDE PROFILES
// (Manufacturing) sheet only on the Manufacturing / Non IT desk, everyone else on every desk. BDE, HR, Accounts: unchanged.
const MED_SHEET = 'medical team interviews';
const MFG_SHEET = 'bde profiles sheet (manufacturing';
function unattachedDesk(user) {
  const s = atsScopeOf(user);
  if (s.global || !['TL', 'STL', 'RECRUITER'].includes(s.atsRole) || isBdeTl(user)) return null;
  const d = new Set((s.departments || []).map((x) => String(x).toLowerCase()));
  return { med: d.has('medical') && !d.has('non it medical'), mfg: d.has('manufacturing') || d.has('non it medical') || d.has('non it mfg') };
}
function unattachedPersonOk(user, source) {
  const desk = unattachedDesk(user);
  if (!desk) return false;
  const src = String(source || '').toLowerCase();
  if (src.includes(MED_SHEET)) return desk.med;
  if (src.includes(MFG_SHEET)) return desk.mfg;
  return true;
}
function unattachedWhere(user) {
  const desk = unattachedDesk(user);
  if (!desk) return null;
  const notSrc = (x) => ({ OR: [{ source: null }, { source: { not: { contains: x } } }] });
  return { AND: [{ applications: { none: {} } }, ...(desk.med ? [] : [notSrc('Medical Team Interviews')]), ...(desk.mfg ? [] : [notSrc('BDE PROFILES sheet (Manufacturing')])] };
}
function candidateWhere(user) {
  const s = atsScopeOf(user);
  if (s.global) return {};
  // HR falls through to applicationWhere(): internal-hiring candidates only.
  if (s.atsRole === 'CANDIDATE') return { id: s.candidateId || '__none__' };
  if (s.atsRole === 'MANAGER') return {};
  if (sharedCandidatePool(user)) return {}; // NISH: every profile, also the ones on no requirement yet
  const loose = unattachedWhere(user);
  return loose ? { OR: [{ applications: { some: applicationWhere(user) } }, loose] } : { applications: { some: applicationWhere(user) } };
}

// --- Invoices --------------------------------------------------------------
// An invoice is an ACCOUNTS record, so the ACCOUNTS role scopes it. A login
// whose accountsRole is None never reaches this function — can() has already
// refused the module.
function invoiceWhere(user) {
  const s = scopeOf(user);
  // Money is company-wide for Super Admin / Admin only (per-role spec
  // 2026-10-03: a Manager's "company money" is hidden). An Accountant keeps
  // the whole ledger below.
  if (s.adminGlobal) return {};
  if (s.accountsRole === 'CLIENT' || s.role === 'CLIENT') return { clientId: s.clientId || '__none__' };
  // An invoice's department is the department of the CLIENT it is raised
  // against, or of the REQUIREMENT it bills for. Both arms are needed: an
  // ad-hoc invoice has no requirement, and a requirement can be raised for a
  // client owned by another desk.
  // departmentsOf(), NOT scopeDepartments() — see clientWhere() above.
  const departments = departmentsOf(user);
  const byDepartment = departments === undefined ? {} : {
    OR: [
      { client: { ownerDepartment: { in: departments } } },
      { requirement: { department: { in: departments } } },
    ],
  };
  // An ACCOUNTANT with no configured department list keeps the whole ledger.
  // Configure one and they see only the invoices raised against their
  // departments' clients and requirements.
  if (s.accountsRole === 'ACCOUNTANT') return {};
  // Any other role reaching this function has the Accounts module but no
  // accounts working role (a Manager, today). Unchanged: no invoices.
  return { id: '__none__' };
}

// --- Employees -------------------------------------------------------------
// HR roles see their scope's employees; everyone else sees only themselves.
// An employee record is an HRMS record, so the HRMS role scopes it: an HRMS
// Employee sees only themselves even when their ATS role is a TL.
// SCOPE LOOKS SIDEWAYS AND DOWN, NEVER UP.
  //
// A department filter alone handed a Medical TL their own STL and both
// Medical Managers — "medical TL ga login ithey, STL, Manager, vellu andharu
// endhuku kanipisthunnaru". A lead is responsible for their team, not for the
// people they report to, so an employee is in scope when their LEVEL is at or
// below the viewer's on the same ladder the leave chain climbs:
  //
//   Employee -> TL -> STL -> Manager -> Asst Manager -> Admin -> Super Admin
  //
// Recruiters, BDEs and Accountants sit at employee level: they are individual
// contributors, whatever product they work in.
const SENIORITY = {
  EMPLOYEE: 1, RECRUITER: 1, BDE: 1, ACCOUNTANT: 1, CANDIDATE: 1, CLIENT: 1,
  TL: 2, STL: 3, MANAGER: 4, ASSISTANT_MANAGER: 5, ADMIN: 6, SUPER_ADMIN: 7,
  // HR is not a rung on this ladder — it is company-wide in HRMS and is
  // handled by hrmsGlobal() before any of this is reached.
  HR: 6,
};
function rankOf(role) {
  return SENIORITY[role] || 1;
}

// The roles this viewer may NOT see, i.e. everyone above them.
function rolesAbove(role) {
  const mine = rankOf(role);
  return Object.keys(SENIORITY).filter((r) => SENIORITY[r] > mine);
}

// --- Employees -------------------------------------------------------------
// HR roles see their scope's employees; everyone else sees only themselves.
// An employee record is an HRMS record, so the HRMS role scopes it: an HRMS
// Employee sees only themselves even when their ATS role is a TL.
// The seniority half, applied to whatever set a role's scope selects. Kept
// separate so a TL's team filter and an STL's department filter cannot drift
// apart in how they treat the people above the viewer.
function withSeniority(s, base) {
  const above = rolesAbove(s.hrmsRole);
  return {
    ...base,
    // Their own record always survives — nobody outranks themselves — and an
    // employee with NO login stays visible, because there is no senior role on
    // a record that has no account.
    OR: [
      { id: s.employeeId || '__none__' },
      { userId: null },
      {
        user: {
          is: {
            NOT: { OR: [{ hrmsRole: { in: above } }, { role: { in: above } }] },
          },
        },
      },
    ],
  };
}

// A LEAD ALWAYS REACHES THEIR OWN RECORD AND THE PEOPLE WHO REPORT TO THEM.
// The team/department rule above decides the rest, but a direct report filed
// under another team — or the lead's own record, if their team is set
// differently — must not fall out of their leave, attendance and employee
// screens: "TL should see their own leave and their reportees' leave".
function withReports(s, where) {
  if (!s.employeeId) return where || { id: '__none__' };
  const mine = [{ id: s.employeeId }, { reportingManagerId: s.employeeId }];
  return { OR: where ? [...mine, where] : mine };
}

function employeeWhere(user) {
  const s = scopeOf(user);
  if (s.global) return {};
  // HR (§6) — every employee, not a department's worth.
  if (hrmsGlobal(user)) return {};
  // A TL IS SCOPED TO THEIR TEAM, NOT THEIR DEPARTMENT.
  //
  // "TL ki valla data & valla team data" — a team lead leads ONE team. The
  // department belongs to the STL above them, so a department filter handed a
  // TL a PEER TL's people as well as their own. It is invisible in the demo
  // data (one team per department today) and would surface the moment a
  // second team existed, which is exactly the kind of leak that appears in
  // production and not in testing.
  //
  // A TL with no team configured falls back to their department rather than to
  // nothing: an unassigned lead who can see nobody cannot do their job, and
  // the seniority filter below still keeps them from seeing upward.
  if (s.hrmsRole === 'TL') {
    const teams = s.teams && s.teams.length ? s.teams : null;
    const where = teams
      ? { team: { in: teams } }
      : (s.departments.length ? { department: { in: s.departments } } : null);
    if (where) return withReports(s, withSeniority(s, where));
  }

  // AN STL WITH PICKED TEAMS (spec item 24): each department either whole or
  // cut to the picked teams — "Education Team A + Team B" sees exactly those.
  if (s.hrmsRole === 'STL' && s.hrmsTeamScope) {
    const arms = s.hrmsTeamScope.map((d) => (d.teams && d.teams.length
      ? { department: d.department, team: { in: d.teams } }
      : { department: d.department }));
    return withReports(s, withSeniority(s, { AND: [{ OR: arms }] }));
  }
  if (['STL', 'MANAGER', 'ASSISTANT_MANAGER'].includes(s.hrmsRole) && s.departments.length) {
    return withReports(s, withSeniority(s, { department: { in: s.departments } }));
  }
  if (['TL', 'STL', 'MANAGER', 'ASSISTANT_MANAGER'].includes(s.hrmsRole)) return withReports(s, null);
  return { id: s.employeeId || '__none__' };
}

// --- DEPARTMENT ISOLATION (all three products) ------------------------------
// "hrms ayina, ats ayina, accounts ayina, ey department vallaki ahh department
// dhey visible avvali" — whichever product, a person sees their own
// department's data and nobody else's.
  //
// Four helpers, and every department-aware list in the app spreads one of
// them. This is NOT a second scoping mechanism: each one is expressed in terms
// of scopeOf() / employeeWhere() above, so widening a role's scope in one
// place widens it everywhere.

// EVERY department this user may reach, or `undefined` when they are
// unrestricted (Super Admin / Admin, or a Manager / Assistant Manager with no
// configured department list). A scoped login with no department at all gets a
// sentinel rather than [], so a `{ in: [] }` can never silently match nothing
// in one place and everything in another.
function departmentsOf(user) {
  const s = scopeOf(user);
  if (s.global) return undefined;
  return s.departments.length ? s.departments : ['__no_department_assigned__'];
}

// Is this login company-wide IN HRMS? Super Admin / Admin are, everywhere; HR
// is, here only.
  //
// It is a function of the HRMS ROLE alone, and it is kept out of
// scopeOf().global on purpose: a person who is HR in HRMS and a Recruiter in
// ATS must still be a Recruiter's scope in ATS. requirementWhere(),
// clientWhere(), applicationWhere(), candidateWhere() and invoiceWhere() never
// consult it, and the two that need a department list — clientWhere() and
// invoiceWhere() — call departmentsOf() rather than scopeDepartments().
function hrmsGlobal(user) {
  const s = scopeOf(user);
  // Internal HR (floor HR, utils/internalHr.js): every employee on attendance / leave / directory requests.
  if (user && user.internalHr && user.internalHr.scopeAll) return true;
  return s.global || HRMS_GLOBAL_ROLES.includes(s.hrmsRole);
}

function scopeDepartments(user) {
  if (hrmsGlobal(user)) return undefined;
  return departmentsOf(user);
}

// The Prisma `where` fragment for a model that carries its own `department`
// column (Employee, Requirement, PayrollRun, Announcement, ...).
function departmentWhere(user, field = 'department') {
  const departments = scopeDepartments(user);
  return departments === undefined ? {} : { [field]: { in: departments } };
}

// The Prisma `where` fragment for a model that hangs off an Employee —
// Attendance, LeaveRequest, Payslip, EmployeeRecord, PerformanceReview,
// HelpdeskTicket and the rest of HRMS. It is employeeWhere() lifted through
// the relation, so the three tiers stay in ONE place:
  //
//   global (Super Admin / Admin / unconfigured Manager) -> every employee
//   HRMS lead with departments (STL/TL/Manager/AsstMgr) -> their departments
//   everyone else                                       -> themselves only
  //
// An HRMS-only Employee therefore keeps exactly the self-service rows they had
// before, and a Medical TL stops seeing an IT employee's attendance.
function employeeRecordWhere(user, relation = 'employee') {
  const where = employeeWhere(user);
  return Object.keys(where).length ? { [relation]: where } : {};
}

// Record-level twin of employeeRecordWhere(), for the detail and decision
// endpoints. `employee` is an Employee row (anything carrying id + department).
function employeeInScope(user, employee) {
  if (!employee) return false;
  return matches(employee, employeeWhere(user));
}

// Some work is COMPANY-WIDE BY FUNCTION rather than departmental: running
// payroll and keeping the ledger are the Accounts desk's job across every
// department. "Accounts" on an accountant's record is where they SIT, not a
// recruiting desk they were scoped to, so narrowing them to it would mean an
// accountant could only invoice the Accounts department and only pay three
// people — which is not department isolation, it is a broken ledger.
  //
// So an Accountant stays company-wide for Accounts and Payroll. Department
// isolation still reaches these products: it is invoiceWhere() below that
// decides, by the CLIENT's owning department and the REQUIREMENT's department,
// and a non-accountant who is granted the Accounts module is held to it.
function accountsGlobal(user) {
  const s = scopeOf(user);
  return s.global || s.accountsRole === 'ACCOUNTANT';
}

// What a screen prints when it says "you are seeing X".
// THE LINE AT THE TOP OF EVERY SCREEN (§43). It used to read the bare
// department list — "Medical", or "All departments" — which says WHERE the
// data is from but not WHY this person can see it. The blueprint asks for the
// answer in the reader's own terms: My Candidates / My Team / Medical
// Department / All Company, so there is no confusion about why a list is the
// length it is.
//
// REVIEW #3 §27 — THE PATH, NOT JUST THE NAME: "Education → Team A → My Team",
// "Education → Team A → My Work", "All Company". Department and section come
// from the seat structure where the person holds a seat (utils/positionScope.js
// label "Education Team A"), else from their department / team fields.
//
// `product` = 'ats' asks for the ATS reading of the same login: HR is
// company-wide in HRMS ("All Employees") but Internal Hiring only in ATS, so
// the ATS header must not print the HRMS answer. No product = the old
// behaviour, which the HRMS screens rely on.
function sectionPath(s) {
  const p = s.positions;
  const pairs = [];
  if (p && p.label) {
    const depts = p.departments || [];
    p.label.split(', ').forEach((part) => {
      const d = depts.find((x) => part === x || part.startsWith(`${x} `));
      pairs.push(d ? [d, part.slice(d.length).trim()] : [part, '']);
    });
  } else if (s.departments.length) {
    const teams = s.teams || [];
    pairs.push([s.departments.join(', '), teams.join(', ')]);
  }
  const seen = new Set();
  return pairs
    .map(([d, t]) => [d, t].filter(Boolean).join(' → '))
    .filter((x) => x && !seen.has(x) && seen.add(x))
    .join(', ');
}

function scopeLabel(user, product) {
  const ats = product === 'ats';
  const s = ats ? atsScopeOf(user) : scopeOf(user);
  if (s.global) return 'All Company';
  if (ats && s.atsRole === 'HR') return 'Internal Hiring';
  if (ats && s.atsRole === 'ACCOUNTANT') return 'Billing — joined candidates';
  if (ats && s.atsRole === 'MANAGER') return 'All Company';
  if (ats && sharedCandidatePool(user)) return 'All Company'; // NISH: one department, the shared pool - every requirement and person
  if (!ats && hrmsGlobal(user)) return 'All Employees';
  const departments = ats ? atsDepartmentsOf(user) : scopeDepartments(user);
  if (departments === undefined) return 'All Company';
  const path = sectionPath(s);
  const under = (tail) => (path ? `${path} → ${tail}` : tail);

  switch (s.atsRole || s.hrmsRole) {
    case 'CLIENT': return 'My Company';
    case 'CANDIDATE': return 'My Profile';
    case 'BDE': {
      // The desk comes from the seat (BDE-EDU-1 -> Education), not from the BDE
      // department every BDE sits in.
      const desk = (s.bdeDeskDepartments || [])[0];
      return desk ? `${desk} clients` : 'My Clients';
    }
    case 'RECRUITER': return under('My Work');
    case 'TL': return under('My Team');
    case 'ASSISTANT_MANAGER':
      if (ats && s.teamUserIds && s.teams.length) return `${s.departments.join(', ') || 'Teams'} → ${s.teams.join(', ')}`;
      // falls through — no team assigned: their department(s)
    case 'STL':
    case 'MANAGER':
      return departments.length === 1
        ? `${departments[0]} Department`
        : `${departments.length} Departments — ${departments.join(', ')}`;
    default:
      return departments.length ? departments.join(', ') : 'My Own Records';
  }
}

// --- Record-level check, used by can(..., record) and by detail endpoints ---
const ATS_SCOPE_MODULES = ['requirements', 'clients', 'candidates', 'interviews', 'recruiterbde'];
function recordInScope(user, moduleId, record) {
  const s = ATS_SCOPE_MODULES.includes(moduleId) ? atsScopeOf(user) : scopeOf(user);
  if (s.global) return true;
  if (!record) return false;

  switch (moduleId) {
    case 'requirements':
      return matches(record, requirementWhere(user));
    case 'clients':
      if (s.atsRole === 'CLIENT') return record.id === s.clientId;
      return true;
    case 'candidates':
      if (s.atsRole === 'CANDIDATE') return record.id === s.candidateId;
      return true;
    case 'accounts':
      if (s.accountsRole === 'CLIENT' || s.role === 'CLIENT') return record.clientId === s.clientId;
      return true;
    default:
      return true;
  }
}

// Tiny evaluator for the simple `where` shapes this file produces, so the same
// rule serves both a list query and a single-record check.
function matches(record, where) {
  if (!where || Object.keys(where).length === 0) return true;
  return Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some((w) => matches(record, w));
    if (key === 'AND') return value.every((w) => matches(record, w));
    if (value && typeof value === 'object' && Array.isArray(value.in)) {
      return value.in.includes(record[key]);
    }
    if (value && typeof value === 'object' && Array.isArray(value.notIn)) {
      return !value.notIn.includes(record[key]);
    }
    // `{ contains }` — the co-recruiter list. Same semantics as the Prisma
    // filter above it, so a record the list query returns is a record the
    // single-record check accepts, and vice versa.
    if (value && typeof value === 'object' && typeof value.contains === 'string') {
      return String(record[key] || '').includes(value.contains);
    }
    if (value && typeof value === 'object') return true; // nested relation — checked by the query
    return record[key] === value;
  });
}

// One place to phrase a scope refusal, so every endpoint answers the same way.
const OUT_OF_SCOPE = { error: 'This record is outside your access scope' };

module.exports = {
  sharedCandidatePool,
  sharedPoolCached,
  GLOBAL_SCOPE_ROLES,
  CONFIGURABLE_GLOBAL_ROLES,
  HRMS_GLOBAL_ROLES,
  hrmsGlobal,
  departmentsOf,
  atsDepartmentsOf,
  scopeOf,
  atsScopeOf,
  medicalShownAs,
  sharedDeskTl,
  sharedReqArm,
  unattachedPersonOk,
  requirementWhere,
  teamRequirementWhere,
  UNASSIGNED_WHERE,
  isUnassigned,
  atsViewRole,
  clientPickerWhere,
  portalRequirementWhere,
  isAssignedTo,
  clientWhere,
  clientViewRole,
  isBdeTl,
  applicationWhere,
  applicationInScope,
  atsScopeCached,
  candidateWhere,
  CLIENT_SHARED_STAGES,
  BDE_CANDIDATE_STAGES,
  invoiceWhere,
  employeeWhere,
  scopeDepartments,
  departmentWhere,
  accountsGlobal,
  employeeRecordWhere,
  employeeInScope,
  scopeLabel,
  recordInScope,
  matches,
  OUT_OF_SCOPE,
};
