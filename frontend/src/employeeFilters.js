// ---------------------------------------------------------------------------
// EMPLOYEES DIRECTORY (Employee Management): WHO THE FILTERS LET THROUGH, AND THE NUMBERS BESIDE EACH CHOICE
//
// ONE rule decides which people the table shows (employeeMatches). The numbers written beside the choices of the Departments,
// Designations, Positions and Roles dropdowns use that same rule, so a number is what the table would show if you chose that
// choice right now:
//
//   - every OTHER filter that is on counts: Status (Active, ...), login state, search, the shared bar (location, joined, type ...)
//     and the other dropdowns;
//   - the dropdown's OWN choice is left out of its own numbers, so every department / designation / role stays visible with
//     its number and you can still switch to it.
//
// Who is "Active" is NOT decided here: it is inStatus (the five HRMS statuses, hrStatus.js) exactly as before - people serving
// notice stay out of Active until "Notice Period" is picked. Pure functions, tested without a browser
// (backend/scripts/employee-filter-counts-test.js).
// ---------------------------------------------------------------------------
import { hrStatusOf } from './hrStatus.js';
import { dropDefaultStatus } from './components/ats/rowFilters.js';

// The status filter: the five HRMS statuses plus On Probation and Rejoined (founder, 2026-10-15).
export function inStatus(e, st) {
  if (st === 'On Probation') return e.employmentStatus === 'On Probation';
  if (st === 'Rejoined') return !!e.rejoined;
  return hrStatusOf(e.employmentStatus, e.loginStatus) === st;
}

const seatCodes = (e) => [...new Set((e.seats || []).map((t) => t.code).filter(Boolean))];
// the roles a person holds: the account role and every product role (the Roles filter looks at all of them)
const rolesOf = (e) => [...new Set([e.role, ...Object.values(e.productRoles || {})].filter((r) => r && r !== 'NONE'))];

/**
 * Does this person show in the table under filters `f` = { q, dept, designation, role, position, status, login }?
 *   barOn         the shared bar (location, joining date ...) has something on
 *   ignoreStatus  the TL-wise view counts every status (its columns ARE the status split)
 * (This is the table's rule as it was, moved here unchanged so the dropdown numbers can use it too.)
 */
export function employeeMatches(e, f, { barOn = false, ignoreStatus = false } = {}) {
  if (f.position && !(e.seats || []).some((t) => t.code === f.position)) return false;
  const q = (f.q || '').trim().toLowerCase();
  if (q && !`${e.name} ${e.employeeCode} ${e.email || ''} ${e.phone || ''} ${e.designation || ''} ${e.department || ''}`.toLowerCase().includes(q)) return false;
  if (f.dept && e.department !== f.dept) return false;
  if (f.designation && e.designation !== f.designation) return false;
  if (f.role && (e.role || '') !== f.role
    && !Object.values(e.productRoles || {}).includes(f.role)) return false;
  // WHOLE HISTORY (founder 2026-11-20): a search or any filter looks at everybody, people who have left included, unless a status was picked on purpose
  const widened = dropDefaultStatus(f.status, 'Active', !!q || barOn);
  // choosing a position lists everybody who ever held it, whatever the status says
  if (!ignoreStatus && !f.position && f.status && !widened && !inStatus(e, f.status)) return false;
  if (f.login && e.loginStatus !== f.login) return false;
  return true;
}

// { all, by } over `list`: `by[value]` = how many people carry that value, `all` = how many carry any (the "All ..." line)
function tally(list, valuesOf, hasAny) {
  const by = {};
  let all = 0;
  list.forEach((e) => {
    if (hasAny(e)) all += 1;
    valuesOf(e).forEach((v) => { by[v] = (by[v] || 0) + 1; });
  });
  return { all, by };
}

/**
 * The numbers beside the choices, from `rows` (the people the shared bar lets through) under filters `f`.
 *   department / designation / role   { all, by: { <name or code>: n } }
 *   position                          { by: { <seat>: n }, byAll: { <seat>: n } }
 *     by     = people in that seat who also pass the Status filter
 *     byAll  = everybody who ever sat in it, status aside - what the table lists once the seat is chosen
 */
export function filterCounts(rows, f, opts = {}) {
  const others = (key, extra) => rows.filter((e) => employeeMatches(e, { ...f, [key]: '' }, { ...opts, ...extra }));
  const one = (field) => tally(others(field === 'department' ? 'dept' : field), (e) => (e[field] ? [e[field]] : []), (e) => !!e[field]);
  const role = tally(others('role'), rolesOf, (e) => !!e.role);
  const seatBase = others('position');
  const position = {
    by: tally(seatBase, seatCodes, () => false).by,
    byAll: tally(others('position', { ignoreStatus: true }), seatCodes, () => false).by,
  };
  return { department: one('department'), designation: one('designation'), role, position };
}

/** "MED-1 · 4 people", or "MED-1 · 1 of 4 people" when the Status filter leaves some of them out (choosing it still lists all 4) */
export function positionLabel(code, shown, everSat) {
  return `${code} · ${shown === everSat ? everSat : `${shown} of ${everSat}`} ${everSat === 1 ? 'person' : 'people'}`;
}
