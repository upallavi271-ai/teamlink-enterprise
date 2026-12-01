'use strict';
// ---------------------------------------------------------------------------
// CHECK IN FROM ANY LOCATION, FOR CHOSEN PEOPLE ONLY (founder 2026-12-01: "only PurnaChandra Sekhar can web check-in any location").
//
// The Super Admin ticks a person in Attendance > Check-in Methods > "Any location". For that person the office distance rule
// (utils/geofence.js) does not refuse a web / mobile check-in or check-out. NOTHING ELSE changes for them: they still need a web
// method assigned, the location is still read under the same rule as everybody's (checkinSettings noLocation), the face check and
// the location sanity flags still run, and the punch stores where they really were, how far from the office, and the words
// OUTSIDE_ALLOWED - so HR sees it was outside and allowed. Everybody else is judged exactly as before.
//
// Stored in AppSetting "attendance.anyLocation" (no schema change): [{ employeeId, addedBy, addedAt }]
// ---------------------------------------------------------------------------
const KEY = 'attendance.anyLocation';
const OUTSIDE_ALLOWED = 'Outside geofence (any location allowed)';

function parse(value) {
  let list = null;
  try { list = JSON.parse(value || '[]'); } catch { list = null; }
  return (Array.isArray(list) ? list : []).filter((p) => p && typeof p.employeeId === 'string' && p.employeeId);
}

async function list(db) {
  const row = await db.appSetting.findUnique({ where: { key: KEY } });
  return row ? parse(row.value) : [];
}

// A setting that cannot be read allows nobody: the office rule stays.
async function has(db, employeeId) {
  if (!employeeId) return false;
  try { return (await list(db)).some((p) => p.employeeId === employeeId); } catch { return false; }
}

// Tick / untick one person. Returns true when something changed.
async function set(db, employeeId, on, actor) {
  const now = await list(db);
  const had = now.some((p) => p.employeeId === employeeId);
  if (had === !!on) return false;
  const next = on
    ? [...now, { employeeId, addedBy: (actor && (actor.name || actor.email)) || null, addedAt: new Date().toISOString() }]
    : now.filter((p) => p.employeeId !== employeeId);
  const value = JSON.stringify(next);
  const userId = (actor && actor.id) || null;
  await db.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value, updatedById: userId }, update: { value, updatedById: userId } });
  return true;
}

// The judged location, with the exception applied: only an OUTSIDE reading of an allowed person is turned into "inside", and it says so.
function apply(fenceInfo, allowed) {
  if (!fenceInfo || fenceInfo.inside || !allowed) return fenceInfo;
  return { ...fenceInfo, inside: true, status: OUTSIDE_ALLOWED, anyLocation: true };
}

module.exports = { KEY, OUTSIDE_ALLOWED, parse, list, has, set, apply };
