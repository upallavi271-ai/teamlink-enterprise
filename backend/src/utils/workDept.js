// ---------------------------------------------------------------------------
// WHOSE MEDICAL WORK (founder 2026-12-03: "bhavana medical chestharu, mfg chestharu. keerthana kuda medical chestharu, so rendu medical antey
// confusion vasthadhi ani non it medical ani pettanu, bhavana dhi"; and "navya vallu mfg team & non it medical kadha, but only medical
// pedithey, valladhi kanipisthundhi"): both teams work medical clients, and one requirement can carry both team leads (KLE). So for a
// CANDIDATE the department follows the team doing the work:
//   a Medical / Non IT Medical requirement, worked from an MFG seat (Bhavana's team)  -> Non IT Medical
//                                          worked from a MED seat (Keerthana's team)   -> Medical
//   no seat on the work: the recruiter's own department (Manufacturing -> Non IT Medical, Medical -> Medical); else the requirement's.
// Every other department is the requirement's, unchanged. A requirement itself keeps its own department.
//   of(appId, reqDept, ownerUserId, shownSeat)  sync, after warm(); shownSeat = the seat the screen shows beside the recruiter (it decides first)
// ---------------------------------------------------------------------------
const prisma = require('../db');
const SEAT = require('./applicationSeat');

const MEDICAL = ['Medical', 'Non IT Medical'];
const TTL_MS = 5 * 60 * 1000;
let users = new Map(); // userId -> atsDepartment
let at = 0;
let loading = null;

async function warm() {
  const jobs = [SEAT.seatMap ? SEAT.seatMap().catch(() => null) : null];
  if (Date.now() - at > TTL_MS && !loading) {
    loading = prisma.user.findMany({ where: { atsDepartment: { not: null } }, select: { id: true, atsDepartment: true } })
      .then((rows) => { users = new Map(rows.map((u) => [u.id, u.atsDepartment])); at = Date.now(); })
      .catch(() => {})
      .finally(() => { loading = null; });
  }
  if (loading) jobs.push(loading);
  await Promise.all(jobs.filter(Boolean));
}

function fromSeat(seat) {
  const s = String(seat || '').toUpperCase();
  if (/^MFG/.test(s)) return 'Non IT Medical';
  if (/^MED/.test(s)) return 'Medical';
  return null;
}
function fromPerson(userId) {
  const d = String(users.get(userId) || '');
  if (/manufactur|non it/i.test(d)) return 'Non IT Medical';
  if (/^medical$/i.test(d)) return 'Medical';
  return null;
}
function of(appId, reqDept, ownerUserId, shownSeat = null) {
  if (!MEDICAL.includes(reqDept)) return reqDept || null;
  return fromSeat(shownSeat) || fromSeat(appId ? SEAT.seatOfApp(appId) : null) || (ownerUserId ? fromPerson(ownerUserId) : null) || reqDept;
}

module.exports = { warm, of, MEDICAL };
