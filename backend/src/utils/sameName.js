// ---------------------------------------------------------------------------
// ONE NAME, ONE LINE (2027-01-02): filter lists showed one thing twice - "Aziz Nagar" and "Aziznagar", "Kphb" and "KPHB",
// "30 Days" and "30 days". Two texts are the same name when only capitals, spaces and punctuation differ. The list offers
// one line with the most used spelling, and picking it (or any old link's spelling) gives all of them. No record is changed.
// ---------------------------------------------------------------------------
const MP = require('./multiParam');

// + # & and a leading dot stay: "C", "C++", "C#" and ".Net" are different things. So does a break between two numbers:
// "1.5 Months" is not "15 Months", "1-2 Months" is not "12 Months".
const key = (v) => {
  const t = String(v === undefined || v === null ? '' : v).toLowerCase().trim();
  const k = t.replace(/(\p{N})[^\p{L}\p{M}\p{N}+#&]+(?=\p{N})/gu, '$1\u0001').replace(/[^\p{L}\p{M}\p{N}+#&\u0001]+/gu, '');
  if (!k) return t; // nothing but punctuation: itself
  return t.startsWith('.') ? `.${k}` : k;
};

// is `value` one of the picked names? Nothing picked = everything passes.
function has(raw, value) {
  if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && !raw.length)) return true;
  const v = String(value === undefined || value === null ? '' : value);
  if (!v) return false;
  if (!Array.isArray(raw) && String(raw) === v) return true;
  const k = key(v);
  return MP.parseMulti(raw).some((x) => key(x) === k);
}

// options [{ value, label, count }] -> one per name, biggest first. `nameOf` reads the name out of a value ("name:Asha" -> "Asha").
function merge(options, chosenRaw = '', nameOf = (v) => v) {
  const groups = new Map();
  (options || []).forEach((o) => {
    const k = key(o.label === undefined ? nameOf(o.value) : o.label);
    const g = groups.get(k);
    if (!g) { groups.set(k, { ...o, top: o.count || 0 }); return; }
    g.count = (g.count || 0) + (o.count || 0);
    if ((o.count || 0) > g.top) Object.assign(g, { value: o.value, label: o.label, top: o.count });
  });
  // a picked spelling stays the line's value, so its tick stays
  MP.parseMulti(chosenRaw).forEach((c) => { const g = groups.get(key(nameOf(c))); if (g) g.value = c; });
  return [...groups.values()].map(({ top, ...o }) => o).sort((a, b) => (b.count || 0) - (a.count || 0) || String(a.label).localeCompare(String(b.label)));
}

// every stored spelling of the picked names, for a database "in"
async function spellings(model, field, raw) {
  const want = new Set(MP.parseMulti(raw).map(key));
  const rows = await model.groupBy({ by: [field] });
  return rows.map((r) => r[field]).filter((v) => v && want.has(key(v)));
}

// One person written two ways ("M.Rekha", "M .Rekha") is one line: rows[i].who[role] is replaced by one of them.
// Two different logins with a like name stay two.
// `holder` says where the people are on a row. Returns Map(replaced key -> kept key).
function onePerName(rows, roles, holder = (x) => x.who) {
  const swapped = new Map();
  roles.forEach((role) => {
    const seen = new Map(); const groups = new Map();
    rows.forEach((x) => {
      const p = holder(x) && holder(x)[role];
      if (!p) return;
      seen.set(p.key, (seen.get(p.key) || 0) + 1);
      const k = key(p.label);
      if (!groups.has(k)) groups.set(k, new Map());
      groups.get(k).set(p.key, p);
    });
    const to = new Map();
    groups.forEach((g) => {
      const all = [...g.values()];
      const logins = all.filter((p) => p.userId);
      if (all.length < 2 || logins.length > 1) return;
      const keep = logins[0] || all.sort((a, b) => seen.get(b.key) - seen.get(a.key))[0];
      all.forEach((p) => { to.set(p.key, keep); if (p.key !== keep.key) swapped.set(p.key, keep.key); });
    });
    rows.forEach((x) => { const p = holder(x) && holder(x)[role]; if (p && to.has(p.key)) holder(x)[role] = to.get(p.key); });
  });
  return swapped;
}

// a dropdown of people { id -> name }: one line per name. The login's line stays; two different logins stay two.
function onePerLine(people) {
  const groups = new Map();
  people.forEach((name, id) => { const k = key(name); if (!groups.has(k)) groups.set(k, []); groups.get(k).push([id, name]); });
  return new Map([...groups.values()].flatMap((g) => {
    const logins = g.filter(([id]) => String(id).startsWith('u:'));
    if (logins.length > 1) return g;
    return [logins[0] || g[0]];
  }));
}

module.exports = { key, has, merge, spellings, onePerName, onePerLine };
