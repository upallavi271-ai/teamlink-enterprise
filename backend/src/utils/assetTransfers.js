// ---------------------------------------------------------------------------
// ASSETS PASSED FROM ONE PERSON TO ANOTHER (founder 2026-12-30: "Transfer to" in the asset status filters).
//
// There is no transfer status in the data. A transfer is Assign on an asset somebody already had, an import's "Transferred to", or the
// automatic hand-over to the new person in a leaver's seat (utils/assetsOnExit.js). Each of them is a line in the asset's history, so
// transfers are READ from there; nothing new is stored and nothing is changed.
//
// transferOf() answers only for an asset somebody holds now: did the present holder get it from another person? -> { from, fromCode, on, by }.
// An asset that reached its holder from stock, never held by anybody before, is not a transfer. A return in between does not hide it: the
// leaver's asset goes back to stock and then to the replacement, and the replacement still got it from the leaver.
// ---------------------------------------------------------------------------
const GIVEN_FROM = /^Given automatically to (.+?), who now sits in seat .+?: (.+?) left \(/;
const GIVEN_KEPT = /^Given automatically to (.+?), the new person in seat /;
const ASSIGNED = /^(?:Assigned|Transferred) to (.+)$/;
const RETURNED_BY = /^Returned by (.+)$/;
const RETURNED_AUTO = /^(?:Returned automatically|Holder cleared automatically): (.+?) left \(/;

// "Name (TL424) — matched from ..." / "Name (data import)" -> { name, code }
function person(raw) {
  let name = String(raw || '').split(' — ')[0].replace(/\s*\((?:data )?import\)\s*$/i, '').trim();
  let code = '';
  const m = name.match(/\s*\(([A-Za-z]{1,6}-?\d{1,6})\)$/);
  if (m) { [, code] = m; name = name.slice(0, m.index).trim(); }
  return { name, code };
}
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const same = (a, b) => !!(a && b) && ((a.code && b.code) ? a.code === b.code : norm(a.name) === norm(b.name));

// history: the asset's entries as stored (newest first). holder: { name, employeeCode } of whoever has it now.
function transferOf(history, holder) {
  if (!holder || !Array.isArray(history)) return null;
  // oldest first; a script that added its line at the end of the list is put back in its place by its time
  const events = history.slice().reverse()
    .map((h, i) => ({ h: h || {}, i }))
    .sort((a, b) => String(a.h.at || '').localeCompare(String(b.h.at || '')) || a.i - b.i);
  let had = null; // the last person who had it
  let latest = null; // the last time it reached somebody: { to, from, on, by }
  const reached = (to, h, saidFrom) => {
    if (latest && same(latest.to, to) && same(had, to)) return; // given again to the same person: the first time stands
    const from = saidFrom || (had && !same(had, to) ? had : null);
    latest = { to, from, on: String(h.at || '').slice(0, 10), by: h.by || '' };
    had = to;
  };
  for (const { h } of events) {
    if (h.kind === 'repair') continue; // eslint-disable-line no-continue
    const text = String(h.text || '');
    let m = text.match(GIVEN_FROM);
    if (m) { reached(person(m[1]), h, person(m[2])); continue; } // eslint-disable-line no-continue
    m = text.match(GIVEN_KEPT) || text.match(ASSIGNED);
    if (m) { reached(person(m[1]), h); continue; } // eslint-disable-line no-continue
    m = text.match(RETURNED_BY) || text.match(RETURNED_AUTO);
    if (m && m[1] !== 'employee') had = person(m[1]);
  }
  if (!latest || !latest.from) return null;
  // the last hand-over in the history must be to the person who has it now; otherwise the change was not written down and nothing is claimed
  if (!same(latest.to, { name: holder.name, code: holder.employeeCode || '' }) && norm(latest.to.name) !== norm(holder.name)) return null;
  return { from: latest.from.name, fromCode: latest.from.code || null, on: latest.on || null, by: latest.by || null };
}

module.exports = { transferOf, person };
