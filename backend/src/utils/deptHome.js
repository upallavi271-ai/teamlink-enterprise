// ---------------------------------------------------------------------------
// THE DASHBOARD BY DEPARTMENT (founder 2026-12-11: "cards badulu departments pettu ... oka department click chesthe aa department lo ey month,
// entha mandhi clients, reqs, candidates, selected, joined, dropped, rejected, will join, repeated, unique, TL, recruiters, locations, agreements
// mottham akkade kanipinchali; in detail ga kavalante maathrame migatha modules").
//   cards(...)  one card per department (Education also as Team A and Team B): clients, open requirements, candidates, joined
//   parts(...)  what is under the picked department: month by month, team leads and recruiters, clients with their agreement and place,
//               requirements, places, unique / repeated
// Picking a department is the dashboard's own Department filter, so a card and the page it opens are the same numbers; every number under it
// counts the rows of the number on top (its own list), so they add up. Read only.
//   A list id made here:  dp~<group>~<key>~<number>   (group: mon = month, rec / tl / bde = person, cl = client, rq = requirement, pl = place)
// ---------------------------------------------------------------------------
const prisma = require('../db');
const V = require('./atsVocab');
const NA = require('./nextAction');

const EDU = /^education$/i;
const HR = /^hr$/i;
// what the cards are called, in the founder's order; any other department after them, HR last
const ORDER = ['education', 'medical', 'nonitmedical', 'manufacturing', 'it', 'nonit', 'bde'];
const keyOf = (d) => String(d || '').toLowerCase().replace(/[^a-z]/g, '');
const rankOf = (d) => { if (HR.test(d)) return 99; if (d === '__none__') return 98; const i = ORDER.indexOf(keyOf(d)); return i < 0 ? 50 : i; };

const people = (list) => new Set(list.map((x) => x.a.candidateId || x.a.id)).size;
const isClientRow = (x) => !x.internal && x.a.requirement && x.a.requirement.clientId;
// the clients of a department: everyone with a requirement or a candidate in it
function clientIdsOf(sel, reqs, isTest) {
  const out = new Set();
  sel.forEach((x) => { if (!x.pre && isClientRow(x) && !isTest(x.a.requirement.client && x.a.requirement.client.name)) out.add(x.a.requirement.clientId); });
  reqs.forEach((r) => { if (!r.internal && r.clientId && r.status !== 'DRAFT' && !isTest(r.client && r.client.name)) out.add(r.clientId); });
  return out;
}

// ... and every client on the books of that department, work or no work (founder 2026-12-12: "total clients 249 kadha?" - the card said 208,
// the clients with a requirement or a candidate). Only while nothing but the department is picked (a client, place, recruiter ... filter
// counts the clients with that work), never for one Education team (a client is the department's, not a team's), never TeamLink's own.
const PLAIN = new Set(['department', 'hiring']);
function bookClients(k, f, depts, isTest) {
  if (!k.clientBook || f.eduTeam || (f.hiring && f.hiring !== 'client') || Object.keys(f).some((n) => !PLAIN.has(n) && f[n] !== '' && f[n] != null)) return [];
  const want = new Set((f.department ? String(f.department).split(',') : depts).map(keyOf).filter(Boolean));
  return k.clientBook.filter((x) => x.ownerDepartment && want.has(keyOf(x.ownerDepartment)) && !isTest(x.name) && !/^teamlink consultants/i.test(x.name || '')).map((x) => x.id);
}
// ONE COUNT ON EVERY SCREEN (founder 2026-12-12: Clients page Medical 96, dashboard 97 - Brainware University is an Education client with a
// Medical requirement): a department's clients are the clients OF that department, as the Clients page groups them. The clients with work
// only count when the department has no clients of its own on the books (Non IT Medical, HR), for one Education team, or under other filters.
function clientsFor(k, f, depts, sel, reqs, isTest) {
  // ALL DEPARTMENTS = THE DEPARTMENT CARDS TOGETHER (founder 2026-12-12, Bhavana: All 31 clients while Manufacturing has 31 and Non IT Medical
  // 15 others): each department counted its own way - its clients on the books, or (none on the books) the clients with its work - and put together
  if (!f.department && depts.length > 1 && k.clientBook) {
    const out = new Set();
    depts.forEach((d) => {
      const one = Object.defineProperties({}, Object.getOwnPropertyDescriptors(f));
      one.department = d;
      const book = bookClients(k, one, depts, isTest);
      if (book.length) book.forEach((id) => out.add(id));
      else clientIdsOf(sel.filter((x) => keyOf(x.wdept !== undefined && x.wdept !== null ? x.wdept : (x.a.requirement && x.a.requirement.department)) === keyOf(d)), reqs.filter((r) => keyOf(r.department) === keyOf(d)), isTest).forEach((id) => out.add(id));
    });
    return out.size ? out : clientIdsOf(sel, reqs, isTest);
  }
  const book = bookClients(k, f, depts, isTest);
  return book.length ? new Set(book) : clientIdsOf(sel, reqs, isTest);
}
const deptsOf = (choices) => (choices || []).map((d) => d.value).filter((v) => v && v !== '__none__');

// ---- the cards -----------------------------------------------------------------------------------------------------------------------------
function cards(H, c, b, k, choices, mine) {
  if (c.layout === 'recruiter') return [];
  const list = (choices || []).filter((d) => d.count > 0 || d.jobs > 0 || d.every > 0);
  const hasTeams = k.all.some((x) => x.isEdu && x.eduTeam);
  const items = [];
  [...list].sort((x, y) => rankOf(x.value) - rankOf(y.value) || y.count - x.count).forEach((d) => {
    items.push({ value: d.value, label: d.label, department: d.value, eduTeam: '' });
    if (hasTeams && EDU.test(d.value)) ['A', 'B'].forEach((t) => items.push({ value: `${d.value}:${t}`, label: `${d.label} Team ${t}`, department: d.value, eduTeam: t }));
  });
  if (items.length < 2) return [];
  if (list.length > 1) items.unshift({ value: '', label: 'All departments', department: '', eduTeam: '' });
  // this page's filters with another department: the same rows its own page shows
  const numbersOf = (it) => {
    const f = {};
    const own = Object.getOwnPropertyDescriptors(c.f);
    Object.keys(own).filter((n) => !['__noInt', 'department', 'eduTeam'].includes(n)).forEach((n) => Object.defineProperty(f, n, own[n]));
    if (it.department) f.department = it.department;
    if (it.eduTeam) f.eduTeam = it.eduTeam;
    if (H.hidesInternal(c.user, c.filterLayout || c.layout, f)) Object.defineProperty(f, '__noInt', { value: true, enumerable: false });
    const sel = k.all.filter((x) => H.rowMatches(x, f));
    const reqs = k.w.reqs.filter((r) => H.reqMatches(k.w, r, f));
    const added = H.rangedOf(c) ? sel.filter((x) => H.addedIn(x, c.period, k.sheet)) : sel.filter((x) => !x.pre);
    // the ids behind each number too, so Education can say how Team A and Team B make up its own
    const sets = [
      ['Clients', clientsFor(k, f, deptsOf(list), sel, reqs, H.isTest)],
      ['Open requirements', new Set(reqs.filter(H.isLiveReq).map((r) => r.id))],
      [H.rangedOf(c) ? 'Candidates added' : 'Candidates', new Set(added.map((x) => x.a.candidateId || x.a.id)), added],
      ...(mine ? [] : [['Joined', new Set(sel.filter((x) => H.joinedSince(x, c.period.from, c.period.to, c.period.key === 'all')).map((x) => x.a.id))]]),
    ];
    // with dates picked, the Open requirements number stays as of today and the card adds how many requirements were added and how many were
    // closed in those dates (owner 2026-12-21); a requirement that is open again now is not counted as closed
    const mv = k.reqMoves;
    sets.moves = mv ? { added: reqs.filter((r) => mv.added.has(r.id)).length, closed: reqs.filter((r) => mv.closed.has(r.id) && !H.isLiveReq(r)).length, word: mv.word } : null;
    return sets;
  };
  const picked = c.f.department || '';
  const teams = c.f.eduTeam || '';
  const got = items.map((it) => ({ it, sets: numbersOf(it) }));
  // A + B = EDUCATION (founder 2026-12-12: "count tally avvatledhu", "clients tally avvatledhu"): a client / requirement / person both teams
  // work on is in both team cards, and one no team works on yet is in neither, so the department card says how its number is made up
  const splitOf = (g) => {
    const tA = got.find((o) => o.it.department === g.it.department && o.it.eduTeam === 'A');
    const tB = got.find((o) => o.it.department === g.it.department && o.it.eduTeam === 'B');
    if (g.it.eduTeam || !tA || !tB) return null;
    return g.sets.map(([l, all], i) => {
      const A = tA.sets[i][1]; const B = tB.sets[i][1];
      const parts = { a: [], b: [], both: [], none: [] };
      all.forEach((id) => { const x = A.has(id); const y = B.has(id); parts[x && y ? 'both' : x ? 'a' : y ? 'b' : 'none'].push(id); });
      // each part opens its own list (founder 2026-12-12: "sir 12 clients enti, 37 enti chupinchu nataru, dhaniki kuda answer cheyyali")
      const WORD = { a: 'only Team A', b: 'only Team B', both: 'both teams', none: 'no team yet' };
      const ids = {};
      Object.entries(parts).forEach(([p, list]) => {
        if (!list.length) return;
        const id = `dcs~${g.it.value}~${i}~${p}`;
        const title = `${g.it.label} · ${l}: ${WORD[p]} (${list.length})`;
        if (i === 0) {
          const nm = new Map((k.clientBook || []).map((x) => [x.id, x.name]));
          const open = new Map();
          k.w.reqs.forEach((r) => { if (r.clientId && list.includes(r.clientId) && H.isLiveReq(r) && String(r.department || '').toLowerCase() === String(g.it.department).toLowerCase()) open.set(r.clientId, (open.get(r.clientId) || 0) + 1); });
          H.addSet(b, id, { kind: 'client', title, rows: list.map((cid) => ({ id: cid, name: nm.get(cid) || '—', openJobs: open.get(cid) || 0 })).sort((x, y) => y.openJobs - x.openJobs || String(x.name).localeCompare(String(y.name))) });
        } else if (i === 1) {
          H.addSet(b, id, { kind: 'req', title, ids: list });
        } else if (i === 2) {
          const want = new Set(list);
          // one row a person, as the Candidates number counts people (the latest step of each, like the line's own list)
          const mine = (g.sets[i][2] || []).filter((x) => want.has(x.a.candidateId || x.a.id));
          H.addSet(b, id, { kind: 'app', title, ids: H.onePer(mine, (x, o) => H.msOf(x.a.updatedAt) > H.msOf(o.a.updatedAt)).map((x) => x.a.id) });
        } else {
          H.addSet(b, id, { kind: 'app', title, ids: list });
        }
        ids[p] = id;
      });
      return [l, { a: parts.a.length, b: parts.b.length, both: parts.both.length, none: parts.none.length, ids }];
    });
  };
  return got.map((g) => ({ value: g.it.value, label: g.it.label, on: g.it.department === picked && g.it.eduTeam === teams, n: g.sets.map(([l, s]) => (l === 'Open requirements' && g.sets.moves ? [l, s.size, g.sets.moves] : [l, s.size])), ...(splitOf(g) ? { split: splitOf(g) } : {}) }));
}

// ---- the lists behind the line of numbers that the dashboard did not have yet ------------------------------------------------------------
// AGREEMENT RENEWAL, COMMISSION, GST %, TDS % (founder 2026-12-12, "agrmeent renewlas kuda kanipincheylaaga pettu... & gst, tds, comission avi
// kuda paina filters laaga pettu"): the Clients page's own words for each (pages/Clients.jsx agreementDates / feeTerm / gstPct / tdsPct), so
// the dashboard's Clients table and the Clients page say the same thing and count the same clients.
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const istYmd = (v) => { if (!v) return null; const t = new Date(v).getTime(); return Number.isFinite(t) ? new Date(t + 330 * 60000).toISOString().slice(0, 10) : null; };
const plusMonths = (day, n) => { const d = new Date(`${day}T00:00:00Z`); const dd = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(dd, last)); return d.toISOString().slice(0, 10); };
function termsOf(c) {
  const today = istYmd(new Date());
  let renews = null;
  if (c.agreementSignedAt || ['SIGNED', 'ACTIVE', 'EXPIRED'].includes(String(c.agreementStatus || '').toUpperCase())) {
    const base = YMD_RE.test(String(c.agreementStart || '')) ? c.agreementStart : istYmd(c.agreementSignedAt || c.agreementActivatedAt);
    renews = YMD_RE.test(String(c.agreementEnd || '')) ? c.agreementEnd : null;
    if (!renews && base) { let k = 1; renews = plusMonths(base, 12); while (renews < today && k < 200) { k += 1; renews = plusMonths(base, 12 * k); } }
  }
  const fee = c.feeType === 'FIXED' || c.feeType === 'PER_CANDIDATE' ? `₹${Math.round(Number(c.feeAmount) || 0).toLocaleString('en-IN')} ${c.feeType === 'FIXED' ? 'fixed' : 'per person'}`
    : c.feeType === 'SLAB' ? 'Fee slabs' : c.agreementFeePercent == null ? 'Not set' : `${Number(c.agreementFeePercent)}% of annual CTC`;
  return {
    renews, fee, gst: c.gstPercent == null ? 'Not set' : String(Number(c.gstPercent)), tds: c.tdsPercent == null ? 'Not set' : String(Number(c.tdsPercent)),
    // the Clients page's Replacement / Payment due words (only when they were read)
    ...(c.guaranteePeriod !== undefined ? { repl: String(c.guaranteePeriod || '').trim() || 'Not set' } : {}),
    ...(c.paymentDue !== undefined ? { pay: String(c.paymentDue || '').trim() || 'Not set' } : {}),
  };
}
async function sets(H, c, b, k) {
  const recs = await H.droppedRecords();
  const recById = new Map(recs.map((r) => [r.applicationId, r]));
  k.recById = recById;
  k.dropDay = (x) => H.dropDayOf(x, recById);
  const dropped = k.sel.filter((x) => !x.pre && (recById.has(x.a.id) || (x.a.joiningStatus === 'Dropped' && !H.JOINED.includes(x.a.stage))))
    .filter((x) => !H.rangedOf(c) || H.dayIn(k.dropDay(x), c.period));
  const dropExtra = (x) => (recById.has(x.a.id) ? H.dropExtra(recById.get(x.a.id)) : H.nojoinExtra(k.dropDay(x)));
  H.addSet(b, 'dp-drop', { kind: 'app', title: `Dropped ${c.word}`, ids: dropped.map((x) => x.a.id), extra: new Map(dropped.map((x) => [x.a.id, dropExtra(x)])) });
  const everyone = k.sel.filter((x) => !x.pre);
  H.addSet(b, 'dp-cand', { kind: 'app', title: 'Candidates', ids: everyone.map((x) => x.a.id) });
  k.clientBook = c.layout === 'recruiter' ? null : await prisma.client.findMany({ select: { id: true, name: true, ownerDepartment: true } }).catch(() => null);
  const ids = [...clientsFor(k, c.f, deptsOf(b.deptChoices), k.sel, k.reqs, H.isTest)];
  const open = new Map();
  k.openJobs.forEach((r) => { if (r.clientId) open.set(r.clientId, (open.get(r.clientId) || 0) + 1); });
  const rows = ids.length ? await H.chunked(ids, (part) => prisma.client.findMany({ where: { id: { in: part } }, select: { id: true, name: true, agreementStatus: true, agreementEnd: true, bdeOwner: true, status: true, agreementStart: true, agreementSignedAt: true, agreementActivatedAt: true, agreementFeePercent: true, feeType: true, feeAmount: true, gstPercent: true, tdsPercent: true } })) : [];
  k.deptClients = rows.filter((x) => !H.isTest(x.name)).map((x) => ({
    id: x.id, name: x.name, status: x.agreementStatus, life: x.status || null, agreement: V.agreementStatusLabel(x.agreementStatus), end: x.agreementEnd || null, owner: x.bdeOwner || null, openJobs: open.get(x.id) || 0,
    ...termsOf(x),
  })).sort((x, y) => y.openJobs - x.openJobs || String(x.name).localeCompare(String(y.name)));
  H.addSet(b, 'dp-clients', { kind: 'client', title: 'Clients', rows: k.deptClients.map(({ status, end, life, ...r }) => ({ ...r, owner: H.seesBde(c) ? r.owner : null })) }); // eslint-disable-line no-unused-vars
  return { cand: people(everyone), drop: dropped.length, clients: k.deptClients.length };
}

// ---- what is under the numbers --------------------------------------------------------------------------------------------------------------
const KINDS = ['cand', 'proc', 'sent', 'iv', 'sel', 'will', 'join', 'drop', 'rej'];
const placeKey = (s) => String(s || '').replace(/~/g, ' ');
async function parts(H, b) {
  const { c, k } = b.kx;
  const noPeople = b.layout === 'bde'; // the BDE team sees no recruiter / team lead names
  const seesBde = H.seesBde(c);
  const blind = require('./agreementPrivacy').blindTo(c.user); // eslint-disable-line global-require
  // the lists of the numbers on top: what every table below counts
  const flow = (b.flow || []).filter((x) => KINDS.includes(x.key) || x.key === 'add').map((x) => ({ key: x.key === 'add' ? 'cand' : x.key, label: x.label, set: b.sets.get(x.drill) }))
    .filter((x) => x.set && x.set.kind === 'app');
  const rowsOf = new Map(flow.map((x) => [x.key, x.set.ids.map((id) => k.w.byId.get(id)).filter(Boolean)]));
  const places = await require('./clientPlaces').all(); // eslint-disable-line global-require
  const placeOfReq = new Map();
  const placeOf = (r) => { if (!r) return H.NO_PLACE; if (!placeOfReq.has(r.id)) placeOfReq.set(r.id, H.reqPlaceText(r, places)); return placeOfReq.get(r.id); };
  const reqOf = (x) => k.w.reqById.get(x.a.requirementId) || x.a.requirement || null;
  // EDUCATION: a team lead's row counts their TEAM's profiles (founder 2026-12-12, "ikkada interviews count proper ga ledhu": Usha's row read 45
  // and Sirisha's 28 while Team A is 36 and Team B 37) - the TL a follow-up named can be the other team's; the team is the profile's seat,
  // as the Team A / B numbers and the recruiter rows under each lead count it. Each team's lead = the TL most of its profiles name.
  const teamTl = new Map();
  {
    const tally = new Map();
    k.sel.forEach((x) => {
      if (x.pre || !x.eduTeam || !x.who || !x.who.tl || !x.who.tl.key) return;
      if (!tally.has(x.eduTeam)) tally.set(x.eduTeam, new Map());
      const m = tally.get(x.eduTeam);
      m.set(x.who.tl.key, (m.get(x.who.tl.key) || 0) + 1);
    });
    tally.forEach((m, t) => teamTl.set(t, [...m].sort((p, q) => q[1] - p[1])[0][0]));
  }
  // ...and a recruiter who worked profiles of both teams (an HR seat, a recruiter who changed seats) has a row under each team's lead, each
  // counting that team's profiles only - so a lead's row is the sum of the rows under it, for every number
  const recKey = (x) => (x.who && x.who.recruiter && x.who.recruiter.key ? `${x.who.recruiter.key}${x.eduTeam && teamTl.has(x.eduTeam) ? `@${x.eduTeam}` : ''}` : null);
  const tlKey = (x) => (x.eduTeam && teamTl.get(x.eduTeam)) || (x.who && x.who.tl && x.who.tl.key) || null;
  const baseKey = (key) => String(key || '').replace(/@[A-Z]$/, '');
  const groupers = {
    rec: (x) => recKey(x), tl: (x) => tlKey(x), bde: (x) => !x.internal && x.who && x.who.bde && x.who.bde.key,
    cl: (x) => isClientRow(x) && x.a.requirement.clientId, rq: (x) => x.a.requirementId, pl: (x) => placeKey(placeOf(reqOf(x))),
  };
  const by = {};
  Object.entries(groupers).forEach(([g, key]) => {
    by[g] = new Map();
    rowsOf.forEach((list, kind) => list.forEach((x) => {
      const v = key(x);
      if (!v) return;
      if (!by[g].has(v)) by[g].set(v, {});
      const o = by[g].get(v);
      (o[kind] = o[kind] || []).push(x);
    }));
  });
  const count = (o) => Object.fromEntries(Object.entries(o || {}).map(([kind, list]) => [kind, kind === 'cand' ? people(list) : list.length]));
  const nameOf = { mon: {}, rec: {}, tl: {}, bde: {}, cl: {}, rq: {}, pl: {} };

  // MONTH BY MONTH, whatever dates are picked: the month's own day of each thing, as the number on top counts it when that month is picked
  const SO = require('./selectedOn').peek(); // eslint-disable-line global-require
  const ownJoins = c.layout === 'recruiter' && flow.some((x) => x.key === 'join' && x.set === b.sets.get('my-joins')) ? await H.myJoinings(c, k).catch(() => null) : null;
  const months = new Map();
  const put = (day, kind, x) => {
    const m = String(day || '').slice(0, 7);
    if (!/^20\d{2}-\d{2}$/.test(m)) return;
    if (!months.has(m)) months.set(m, {});
    const o = months.get(m);
    (o[kind] = o[kind] || []).push(x);
  };
  k.sel.forEach((x) => {
    if (x.pre) return;
    if (H.reallyAdded(x, k.sheet)) put(H.istDayOf(x.a.createdAt), 'cand', x);
    new Set(H.sentDays(x).map((d) => d.slice(0, 7))).forEach((m) => put(`${m}-01`, 'sent', x));
    if (x.a.interviewAt && H.liveInterview(x.a)) put(H.istDayOf(x.a.interviewAt), 'iv', x);
    const so = SO.get(x.a.id);
    if (so != null) put(H.istDayOf(so), 'sel', x);
    if (!ownJoins && H.isJoined(x)) put(H.joinDay(x), 'join', x);
    put(k.dropDay(x), 'drop', x);
    put(H.rejectDay(x), 'rej', x);
  });
  // a recruiter's Joined is the joinings credited to them (also by name, or on a job outside their seat), as the number on top
  if (ownJoins) ownJoins.forEach((a) => put(a.joiningDate, 'join', k.w.byId.get(a.id) || { a, stub: true }));
  const monKinds = ['cand', 'sent', 'iv', 'sel', 'join', 'drop', 'rej'].filter((kind) => kind === 'cand' || rowsOf.has(kind));
  const LABEL = { cand: 'Candidates added', sent: 'Sent to client', iv: 'Interviews', sel: 'Selected', join: 'Joined', drop: 'Dropped', rej: 'Rejected' };
  const monthRows = [...months.entries()].sort((x, y) => (x[0] < y[0] ? 1 : -1)).slice(0, 36).map(([m, o]) => {
    const label = `${H.MONTH_NAMES[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
    nameOf.mon[m] = label;
    const last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
    return { key: m, label, from: `${m}-01`, to: last, n: count(o) };
  });

  // unique / same client again / several clients: the people of the Candidates number, as its list says it (markRepeats)
  const cand = rowsOf.get('cand') || [];
  const ids = [...new Set(cand.map((x) => x.a.candidateId).filter(Boolean))];
  const went = await H.clientsOfPeople(ids);
  const rep = { unique: 0, same: 0, repeat: 0 };
  ids.forEach((id) => {
    const m = went.get(id);
    const n = new Set((m || new Map()).values()).size;
    const again = H.againOf(m).length > 0;
    if (n < 2 && !again) rep.unique += 1;
    if (again) rep.same += 1;
    if (n > 1) rep.repeat += 1;
  });

  // TEAM LEADS AND THEIR RECRUITERS
  const users = NA.snapshot().activeUsers || new Map();
  const named = new Map(); // recruiter -> open requirements naming them
  k.openJobs.forEach((r) => new Set([r.recruiterId, ...String(r.recruiterIds || '').split(',')].map((s) => String(s || '').trim()).filter(Boolean)).forEach((id) => { const key = `u:${id}`; if (!named.has(key)) named.set(key, []); named.get(key).push(r.id); }));
  const who = { rec: new Map(), tl: new Map(), bde: new Map() };
  const leadOf = new Map(); // recruiter -> { tl key -> how many }
  // ... and the team lead of the open requirements naming them, for a recruiter with no profile yet (founder 2026-12-12, Medical: Khusuma is
  // in Keerthana's team, Mounika / Priyanka / Navya in Bhavana's - they showed under "No team lead")
  const jobLead = new Map(); // recruiter -> { tl key -> how many }
  k.openJobs.forEach((r) => {
    if (!r.tlId) return;
    new Set([r.recruiterId, ...String(r.recruiterIds || '').split(',')].map((s) => String(s || '').trim()).filter(Boolean)).forEach((id) => {
      const key = `u:${id}`;
      if (!jobLead.has(key)) jobLead.set(key, new Map());
      const m = jobLead.get(key);
      m.set(`u:${r.tlId}`, (m.get(`u:${r.tlId}`) || 0) + 1);
    });
  });
  k.sel.forEach((x) => {
    if (x.pre || !x.who) return;
    const rk = recKey(x);
    [['rec', x.who.recruiter && rk ? { ...x.who.recruiter, key: rk } : null], ['tl', x.who.tl], ['bde', x.internal ? null : x.who.bde]].forEach(([g, p]) => { if (p && p.key && !who[g].has(p.key)) who[g].set(p.key, p); });
    const tk = tlKey(x);
    if (rk && tk) {
      if (!leadOf.has(rk)) leadOf.set(rk, new Map());
      const m = leadOf.get(rk);
      m.set(tk, (m.get(tk) || 0) + (x.live ? 1000 : 1)); // who leads them now, before who led them once
    }
  });
  const reqRow = new Map(); // recruiter -> the one row of theirs that shows their open requirements
  [...who.rec.keys()].forEach((key) => {
    const base = baseKey(key);
    const seatNo = Number((String((who.rec.get(key) || {}).seat || '').match(/^EDU-(\d+)$/i) || [])[1]) || 0; // EDU-1..5 Team A, EDU-6..10 Team B
    const mine = !!seatNo && String(key).slice(-2) === `@${seatNo <= 5 ? 'A' : 'B'}`;
    const size = ((by.rec.get(key) || {}).proc || []).length;
    const was = reqRow.get(base);
    if (!was || (mine && !was.mine) || (mine === was.mine && size > was.size)) reqRow.set(base, { key, mine, size });
  });
  const person = (g, p) => {
    nameOf[g][p.key] = p.label;
    const o = count(by[g].get(p.key));
    const base = baseKey(p.key);
    const req = g === 'rec' && (!reqRow.has(base) || reqRow.get(base).key === p.key) ? (named.get(base) || []).length : 0;
    return { key: p.key, id: p.userId || null, name: p.label, seat: p.seat || null, req, n: o };
  };
  // working now: their login is open, and they hold open work
  const busy = (p) => !!p.id && users.has(p.id) && (p.req > 0 || Object.values(p.n).some((v) => v > 0));
  const some = (p) => p.req > 0 || Object.values(p.n).some((v) => v > 0);
  const recs = noPeople ? [] : [...who.rec.values()].filter((p) => !H.isTest(p.label)).map((p) => person('rec', p)).filter(some);
  named.forEach((list, key) => { // named on a requirement, nobody added yet
    const id = key.slice(2);
    if (noPeople || who.rec.has(key) || reqRow.has(key) || !users.get(id) || H.isTest(users.get(id))) return;
    nameOf.rec[key] = users.get(id);
    recs.push({ key, id, name: users.get(id), seat: null, req: list.length, n: {} });
  });
  const leads = noPeople ? [] : [...who.tl.values()].filter((p) => !H.isTest(p.label)).map((p) => person('tl', p)).filter(some);
  const leadRows = leads.map((t) => ({ ...t, recs: [] }));
  const loose = [];
  recs.forEach((r) => {
    const m = leadOf.get(r.key) || jobLead.get(r.key);
    const t = m && [...m].sort((x, y) => y[1] - x[1])[0];
    if (t && !leadRows.find((l) => l.key === t[0]) && !leadRows.find((l) => l.key === r.key) && users.get(t[0].slice(2)) && !H.isTest(users.get(t[0].slice(2)))) {
      nameOf.tl[t[0]] = users.get(t[0].slice(2));
      leadRows.push({ key: t[0], id: t[0].slice(2), name: users.get(t[0].slice(2)), seat: null, req: 0, n: {}, recs: [] }); // their lead, with no profiles here yet
    }
    const home = leadRows.find((l) => l.key === r.key) || (t && leadRows.find((l) => l.key === t[0])); // a team lead's own profiles are under their own name
    (home ? home.recs : loose).push(r);
  });
  const bySeat = (x, y) => Number(busy(y)) - Number(busy(x)) || String(x.seat || 'zz').localeCompare(String(y.seat || 'zz'), 'en', { numeric: true }) || String(x.name).localeCompare(String(y.name));
  leadRows.forEach((l) => l.recs.sort(bySeat));
  leadRows.sort((x, y) => (y.n.proc || 0) - (x.n.proc || 0));
  if (loose.length) leadRows.push({ key: '', id: null, name: 'No team lead', n: {}, recs: loose.sort(bySeat) });
  leadRows.forEach((l) => { l.now = busy(l) || l.recs.some(busy); l.recs.forEach((r) => { r.now = busy(r); }); });
  const bdes = seesBde ? [...who.bde.values()].filter((p) => !H.isTest(p.label)).map((p) => person('bde', p)).filter(some).sort((x, y) => (y.n.proc || 0) - (x.n.proc || 0)) : [];

  // CLIENTS AND THEIR AGREEMENTS
  const mayClient = !!b.clientDesk;
  // Running / On hold / Stopped / No requirement: the Clients page's own word for each client (founder 2026-12-12, "no req, stopped, hold,
  // running etc... ivi chudali antey yelaga?") - the same utils/clientFollowLog.js workStatuses the dashboard's Clients cards read
  const work = await require('./clientFollowLog').workStatuses((k.deptClients || []).map((x) => ({ id: x.id, status: x.life }))).catch(() => new Map()); // eslint-disable-line global-require
  const clients = (k.deptClients || []).map((x) => {
    nameOf.cl[x.id] = x.name;
    return {
      id: x.id, name: x.name, place: H.placeText(places.get(x.id)), req: x.openJobs, n: count(by.cl.get(x.id)), work: work.get(x.id) || 'Status not set', ...(seesBde ? { owner: x.owner } : {}),
      ...(blind ? {} : { agreement: x.agreement, agreementEnd: x.end, renews: x.renews, fee: x.fee, gst: x.gst, tds: x.tds }),
    };
  });

  // REQUIREMENTS: the open ones first
  const rq = k.reqs.filter((r) => r.status !== 'DRAFT' && !H.isTest(r.title)).map((r) => {
    nameOf.rq[r.id] = r.title;
    const open = H.isLiveReq(r);
    const recNames = noPeople ? [] : [...new Set([r.recruiterId, ...String(r.recruiterIds || '').split(',')].map((s) => String(s || '').trim()).filter(Boolean))].map((id) => users.get(id)).filter(Boolean);
    return {
      id: r.id, title: r.title, code: r.reqCode || null, client: r.internal ? 'TeamLink' : (r.client ? r.client.name : null), clientId: r.internal ? null : r.clientId || null, place: placeOf(r),
      status: V.requirementStatusUser(r.status) || r.status, open, openings: r.openings || 0, recs: recNames, n: count(by.rq.get(r.id)), at: r.createdAt,
    };
  }).sort((x, y) => Number(y.open) - Number(x.open) || (y.n.proc || 0) - (x.n.proc || 0) || new Date(y.at) - new Date(x.at));

  // PLACES
  const pl = new Map();
  const at = (p) => { if (!pl.has(p)) pl.set(p, { key: placeKey(p), name: p, clients: new Set(), req: 0 }); return pl.get(p); };
  const placeClients = new Map(); // place -> client id -> name: the list behind a place's Clients number (founder 2026-12-12: "click chesthey work avvatledhu")
  rq.forEach((r) => {
    const o = at(r.place); if (r.open) o.req += 1;
    if (r.clientId) { o.clients.add(r.clientId); if (!placeClients.has(o.key)) placeClients.set(o.key, new Map()); placeClients.get(o.key).set(r.clientId, r.client); }
  });
  const placeRows = [...pl.values()].map((o) => { nameOf.pl[o.key] = o.name; return { key: o.key, name: o.name, clients: o.clients.size, req: o.req, n: count(by.pl.get(o.key)) }; })
    .sort((x, y) => y.req - x.req || (y.n.proc || 0) - (x.n.proc || 0));

  b._dept = { by: { ...by, mon: months }, nameOf, named, places, placeClients, label: new Map([...flow.map((x) => [x.key, x.label])]), monLabel: LABEL, parent: new Map(flow.map((x) => [x.key, x.set])), H };
  return {
    rep, months: { kinds: monKinds.map((kind) => [kind, LABEL[kind]]), rows: monthRows }, people: { leads: leadRows, bdes }, noPeople,
    clients, agreements: !blind, mayClient, reqs: rq.map(({ at: _at, ...r }) => r), places: placeRows, kinds: flow.map((x) => x.key), // eslint-disable-line no-unused-vars
  };
}

// the list behind one number of the tables: made when it is asked for
function listOf(b, setId) {
  const d = b._dept;
  const [, g, key, kind] = String(setId).split('~');
  if (!d || !d.by[g]) return false;
  const name = (d.nameOf[g] || {})[key] || key;
  if (kind === 'cli' && g === 'pl') { // the clients of a place
    const m = (d.placeClients && d.placeClients.get(key)) || new Map();
    const known = new Map((b.kx.k.deptClients || []).map((x) => [x.id, x]));
    const blindBde = !d.H.seesBde(b.kx.c);
    const rows = [...m].map(([id, nm]) => { const x = known.get(id); return x ? { id, name: x.name, agreement: x.agreement, owner: blindBde ? null : x.owner, openJobs: x.openJobs } : { id, name: nm }; })
      .sort((x, y) => (y.openJobs || 0) - (x.openJobs || 0) || String(x.name).localeCompare(String(y.name)));
    d.H.addSet(b, setId, { kind: 'client', title: `${name}: clients`, rows });
    return true;
  }
  if (kind === 'req') { // a recruiter's open requirements
    const idsR = g === 'rec' ? d.named.get(String(key).replace(/@[A-Z]$/, '')) || [] : g === 'cl' || g === 'pl' ? b.kx.k.openJobs.filter((r) => (g === 'cl' ? r.clientId === key : placeKey(d.H.reqPlaceText(r, d.places || new Map())) === key)).map((r) => r.id) : null;
    if (!idsR) return false;
    d.H.addSet(b, setId, { kind: 'req', title: `${name}: open requirements`, ids: idsR });
    return true;
  }
  const list = ((d.by[g].get(key) || {})[kind]) || [];
  const up = g === 'mon' ? null : d.parent.get(kind);
  const word = g === 'mon' ? d.monLabel[kind] : d.label.get(kind) || 'Candidates';
  const { c, k } = b.kx;
  let extra = up && up.extra ? up.extra : null;
  if (g === 'mon' && kind === 'join') extra = d.H.joinExtraOf(list.filter((x) => !x.stub));
  if (g === 'mon' && kind === 'drop') extra = new Map(list.map((x) => [x.a.id, k.recById.has(x.a.id) ? d.H.dropExtra(k.recById.get(x.a.id)) : d.H.nojoinExtra(k.dropDay(x))]));
  const once = kind === 'cand' && (g === 'mon' || d.H.rangedOf(c)) ? d.H.onePer(list, (x, o) => d.H.msOf(x.a.updatedAt) > d.H.msOf(o.a.updatedAt)) : list;
  d.H.addSet(b, setId, { kind: 'app', title: g === 'mon' ? `${word}, ${name}` : `${name}: ${word}`, ids: once.map((x) => x.a.id), ...(extra ? { extra } : {}) });
  return true;
}

module.exports = { cards, sets, parts, listOf, termsOf };
