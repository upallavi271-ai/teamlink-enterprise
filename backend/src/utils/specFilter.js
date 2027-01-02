// ---------------------------------------------------------------------------
// SPECIALIZATION FILTER: ONE NAME, ONE LINE (2027-01-02)
// A subject showed twice: once from the old typed text and once from the Master List pick ("Physiology" twice; "CSE" and
// "Computer Science (CSE)"). The list now offers one line per name, value "s:<name>", and picking it gives every requirement
// of that name, however it was filled. A plain Master List id or a "t:<text>" value (report links, old bookmarks) still means
// exactly what it did. "Not given" is a requirement with nothing in the box - not one that only lacks a list link.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const SPCN = require('./specCanon');
const MP = require('./multiParam');
const SN = require('./sameName');

// the way a typed value is shown (and was always matched)
const shown = (v) => SPCN.canon(v) || String(v == null ? '' : v).trim();

// "Computer Science (CSE)" is CSE: the words and the short form in brackets name the same subject
function keyOf(name) {
  const t = String(name == null ? '' : name).trim();
  const m = t.match(/^(.+?)\s*\(([^()]+)\)$/);
  const v = m && shown(m[1]).toLowerCase() === shown(m[2]).toLowerCase() ? m[2] : t;
  return SN.key(shown(v)); // "Sales &Marketing" is "Sales & Marketing"
}

// counts by (list id | "t:<text>" | null) -> counts by "s:<name>". The name is the most used spelling. A value already picked
// in its old form (a report link) also keeps its own line, with its own count, so the tick and the number stay true.
function merge(counts, nameOfId, chosenRaw) {
  const chosen = new Set(MP.parseMulti(chosenRaw));
  const out = new Map();
  const groups = new Map();
  counts.forEach((n, k) => {
    if (k === null || k === undefined) { out.set('none', (out.get('none') || 0) + n); return; }
    const name = String(k).startsWith('t:') ? String(k).slice(2) : nameOfId(k);
    if (!name || chosen.has(String(k))) out.set(k, n);
    if (!name) return;
    const key = keyOf(name);
    const g = groups.get(key) || { name, top: 0, n: 0 };
    g.n += n;
    if (n > g.top) { g.top = n; g.name = name; }
    groups.set(key, g);
  });
  chosen.forEach((v) => { // a picked name keeps the spelling it was picked with
    if (!v.startsWith('s:')) return;
    const g = groups.get(keyOf(v.slice(2)));
    if (g) g.name = v.slice(2);
  });
  groups.forEach((g) => out.set(`s:${g.name}`, g.n));
  return out;
}

const label = (v, nameOfId) => {
  if (v === 'none') return 'Not given';
  if (/^[st]:/.test(v)) return String(v).slice(2);
  return nameOfId(v) || 'Unknown';
};

// The Prisma condition for ?specialisationId= (a comma list); null when nothing is picked.
async function where(raw) {
  const picked = MP.parseMulti(raw);
  if (!picked.length) return null;
  const ids = new Set();
  const names = new Set();
  const typed = new Set();
  let none = false;
  picked.forEach((v) => {
    if (v === 'none') none = true;
    else if (v.startsWith('s:')) names.add(keyOf(v.slice(2)));
    else if (v.startsWith('t:')) typed.add(v.slice(2));
    else ids.add(v);
  });
  if (names.size) {
    const m = await require('./specialisations').loadMaster(); // eslint-disable-line global-require
    m.specById.forEach((row, id) => { if (names.has(keyOf(row.name))) ids.add(id); });
  }
  const arms = [];
  if (ids.size) arms.push({ specialisationId: { in: [...ids] } });
  if (none || names.size || typed.size) {
    const rows = await prisma.requirement.groupBy({ by: ['specialisation'], where: { specialisationId: null } });
    const hits = [];
    const blank = [''];
    rows.forEach(({ specialisation: s }) => {
      if (s === null) return;
      if (!shown(s)) blank.push(s);
      else if (typed.has(shown(s)) || names.has(keyOf(s))) hits.push(s);
    });
    if (hits.length) arms.push({ AND: [{ specialisationId: null }, { specialisation: { in: hits } }] });
    if (none) arms.push({ AND: [{ specialisationId: null }, { OR: [{ specialisation: null }, { specialisation: { in: blank } }] }] });
  }
  if (!arms.length) return { specialisationId: { in: [] } };
  return arms.length === 1 ? arms[0] : { OR: arms };
}

module.exports = { keyOf, merge, label, where };
