// ---------------------------------------------------------------------------
// OMNI-CHANNEL > CONTACTS > CUSTOMERS ("All Customers") FOR A TEAM LEAD: THE CUSTOMERS OF THEIR OWN DEPARTMENT
// (founder 2026-12-02: "omnichannel lo TLs ki matrame All Customers module e department ki kanipinchali"; answers the same day: Team Lead, Senior TL and
// BDE TL all count as "TL"; a customer belongs to a department when it carries that department, one of the department's kinds, or was added by
// somebody who works in that department).
//
//   conds(user)  the SQL a TL / STL / BDE TL is held to (alias c = "OutreachContact"), same shape as contacts.scopeConds: { conds, params }.
//                contacts.scopeConds calls it, so EVERYTHING that reads customers through that one door follows: the All Customers list and its counts,
//                the detail box, edit / opt-out (a lead may change their department's customers), the dashboard counts, the audience preview sample.
//   A customer is "of department D" when ANY of these holds:
//     1. its own department box is D (imports, ATS copies, web forms and ad leads fill it);
//     2. it carries a kind (industry) that belongs to D (Admin's kind list: Medical -> Medical ...);
//     3. it was added / is owned by a person who works in D (a customer typed in by hand has no department box and no kind).
//   The TL's departments: utils/waNumbers.departmentsOfUser (the same reading Campaigns > My team uses: department, team, ATS scope), cut down to
//   names that really are departments (a team called "Team-A" is not one), so two departments that both have a "Team-A" never share customers.
//   A TL with no department keeps what they brought in themselves (the old rule): never "everybody", never "nobody".
//   Admin / Super Admin and the others are not decided here (contacts.scopeConds: Admin and Manager see all, a BDE only their own).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const S = require('./store');

const canon = (d) => {
  try { return String(require('../utils/bdeDesk').canonicalDepartment(d) || d || '').trim().toLowerCase(); } catch { return String(d || '').trim().toLowerCase(); } // eslint-disable-line global-require
};
const ph = (n) => new Array(n).fill('?').join(',');
const MAX_PEOPLE = 900; // one department is never this big; the cap only keeps the SQL sane

let cache = null; // { at, byCanon: Map(canonical dept -> Set of lower-case spellings), staff: [{ id, depts: Set }] }
const FRESH_MS = Number(process.env.OMNI_DEPT_CACHE_MS) >= 0 && process.env.OMNI_DEPT_CACHE_MS !== undefined && process.env.OMNI_DEPT_CACHE_MS !== '' ? Number(process.env.OMNI_DEPT_CACHE_MS) : 60 * 1000; // OMNI_DEPT_CACHE_MS=0: tests re-read at once
/** The departments that exist, the spellings they have, and who works in which (read again after a minute). */
async function load() {
  if (cache && Date.now() - cache.at < FRESH_MS) return cache;
  const WN = require('../utils/waNumbers'); // eslint-disable-line global-require
  const [users, emps, inds] = await Promise.all([
    prisma.user.findMany({ select: { id: true, atsDepartment: true, team: true, atsScopeDepartments: true, atsScopeTeams: true } }).catch(() => []),
    prisma.employee.findMany({ where: { userId: { not: null } }, select: { userId: true, department: true, team: true } }).catch(() => []),
    S.industries().catch(() => []),
  ]);
  const byCanon = new Map();
  const know = (raw) => {
    const t = String(raw || '').trim().toLowerCase();
    const c = canon(raw);
    if (!t || !c) return;
    if (!byCanon.has(c)) byCanon.set(c, new Set([c]));
    byCanon.get(c).add(t);
  };
  inds.forEach((i) => know(i.department || i.name));
  users.forEach((u) => know(u.atsDepartment));
  emps.forEach((e) => know(e.department));
  const empOf = new Map(emps.map((e) => [e.userId, e]));
  const staff = users.map((u) => {
    const e = empOf.get(u.id) || {};
    const all = WN.departmentsOfUser({ department: e.department || null, team: u.team || e.team || null, atsDepartment: u.atsDepartment, atsScopeDepartments: u.atsScopeDepartments, atsScopeTeams: u.atsScopeTeams });
    return { id: u.id, depts: new Set([...all].filter((d) => byCanon.has(d))) };
  });
  cache = { at: Date.now(), byCanon, staff };
  return cache;
}
/** Forget what was read (a test changes people and wants the answer now). */
function bust() { cache = null; }

/** The departments of this login, as lower-case canonical names that really are departments. */
async function departmentsOf(user) {
  const c = await load();
  const WN = require('../utils/waNumbers'); // eslint-disable-line global-require
  return [...WN.departmentsOfUser(user)].filter((d) => c.byCanon.has(d)).sort();
}

/** The SQL for a Team Lead / Senior TL / BDE TL (see the top of the file). */
async function conds(user) {
  const c = await load();
  const mine = await departmentsOf(user);
  if (!mine.length) return { conds: ["c.contactType = 'candidate_lead'", '(c.ownerUserId = ? OR c.createdById = ?)'], params: [user.id, user.id] };
  const raws = [...new Set(mine.flatMap((d) => [...c.byCanon.get(d)]))];
  const kinds = (await S.industries()).filter((i) => mine.includes(canon(i.department || i.name))).map((i) => i.name);
  const people = c.staff.filter((s) => mine.some((d) => s.depts.has(d))).map((s) => s.id).slice(0, MAX_PEOPLE);
  if (!people.includes(user.id)) people.push(user.id);
  const ors = [`LOWER(TRIM(COALESCE(c.department, ''))) IN (${ph(raws.length)})`]; const params = [...raws];
  if (kinds.length) { ors.push(`EXISTS (SELECT 1 FROM "OutreachContactTag" t WHERE t.contactId = c.id AND t.industry IN (${ph(kinds.length)}))`); params.push(...kinds); }
  ors.push(`c.ownerUserId IN (${ph(people.length)})`, `c.createdById IN (${ph(people.length)})`); params.push(...people, ...people);
  return { conds: ["c.contactType = 'candidate_lead'", `(${ors.join(' OR ')})`], params };
}

module.exports = { conds, departmentsOf, bust, canon };
