// ---------------------------------------------------------------------------
// MEDICAL CLIENTS BOTH MEDICAL TEAMS WORK (founder 2026-12-04: "ee clients indhulo vunna reqs bhavana ki kanipinchali, thanu open reqs vuntey assign
// cheskuntadhi, recruiters ki. but keerthana dhi, bhavana dhi mix cheyyoddhu" -> "ee clients list ki, keerthana team work chestharu, bhavana team
// work chestharu. but both teams were different"):
//   * the REQUIREMENTS of these clients reach both Medical desks - Keerthana's (Medical) and Bhavana's (Manufacturing / Non IT Medical) - so
//     either team lead can open them and give them to their own recruiters (utils/scope.js deptTlLimit / nonItSplit / clientWhere);
//   * the CANDIDATES stay with their own team: a profile held by the other department's people stays with that team (scope.js
//     applicationWhere, otherDeptHolders), and a recruiter still sees only their own candidates.
// Nothing about the requirement itself changes (its department stays as it is).
// The list is AppSetting "nonit-medical-clients" (JSON array of client ids). The scope rules are synchronous, so they read the last copy
// (idsSync); it is read again in the background once a minute.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const KEY = 'nonit-medical-clients';
let CACHE = { at: 0, ids: new Set() };
let loading = null;

async function ids() {
  if (Date.now() - CACHE.at < 60000) return CACHE.ids;
  if (!loading) {
    loading = prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null).then((row) => {
      let list = [];
      try { list = row ? JSON.parse(row.value) : []; } catch { list = []; }
      CACHE = { at: Date.now(), ids: new Set(Array.isArray(list) ? list.filter(Boolean) : []) };
      return CACHE.ids;
    }).finally(() => { loading = null; });
  }
  return loading;
}
// the last copy, for the synchronous scope rules (and a background re-read when it is a minute old)
function idsSync() {
  if (Date.now() - CACHE.at >= 60000) ids().catch(() => {});
  return CACHE.ids;
}
function forget() { CACHE = { at: 0, ids: new Set() }; }
ids().catch(() => {}); // warm at start

module.exports = { KEY, ids, idsSync, forget };
