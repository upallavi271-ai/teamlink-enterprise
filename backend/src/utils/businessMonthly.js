// ---------------------------------------------------------------------------
// BUSINESS BY MONTH (founder 2026-11-30: "naaku jan 2025 nunchi report kaavali, ey dept lo ey month lo enni agreements ayinai, enni reqs
// closed lo vunnai, enni reqs open lo vunnai, entha mandhi candidates join ayyaru, entha mandhi drop ayyaru, entha mandhi select ayyaru ...
// ey filter pettina, recruiter filter, TL filter, dates filter ... recruiter data & positions & valla candidates mis match avvakudadhu").
//
// One line per department and month (January 2025 on), the department totals, and the recruiters behind the numbers.
//
//   Agreements signed   clients of the department whose signed agreement is dated in the month (the date on the paper)
//   Requirements        raised in the month; how many of them are open now / closed now. The month a requirement came is its first
//                       date on record: the day it was added or its first candidate, whichever is earlier (656 requirements were
//                       loaded on one import day, 27 Oct 2026; their candidates carry the real dates)
//   Selected            people who first reached Selected (or Offer) in the month
//   Joined              people whose joining date is in the month (a person who later dropped still joined that month)
//   Dropped             people whose drop is dated in the month (else their joining month)
//
// WHO GETS THE CANDIDATE NUMBERS - the same rule as the dashboard and the joining cards (utils/workers.js): the recruiter who had the
// person WHEN it happened (a joining: when they were selected), never whoever has them now; their team lead is the TL of the seat they
// sat in that day (Education: EDU-1..5 Team A, EDU-6..10 Team B), else their TL on HR. So a recruiter's candidates never land on another
// person's seat. Recruiter / TL filters narrow the candidate numbers and the requirements (a requirement assigned to that recruiter / led by
// that TL); agreements belong to the client, so with a recruiter or TL picked they are not shown.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const W = require('./workers');

const SELECTED_ON = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'];
const istDay = (v) => { if (!v) return null; const t = new Date(v).getTime(); return Number.isNaN(t) ? null : new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10); };
const monthOf = (day) => (day && /^\d{4}-\d{2}/.test(day) ? day.slice(0, 7) : null);
const deptOf = (d) => { const s = String(d || '').trim(); if (!s) return 'No department'; return /^non it medical$/i.test(s) ? 'Manufacturing' : s; };
const isMonth = (v) => /^\d{4}-\d{2}$/.test(String(v || ''));
const listOf = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

function monthsBetween(from, to) {
  const out = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; y += 1; } }
  return out;
}

async function build(q = {}) {
  const nowMonth = istDay(new Date()).slice(0, 7);
  // the months come as fromMonth / toMonth (YYYY-MM): the app checks every "from" / "to" as a full date (2026-11-30)
  const qFrom = q.fromMonth || q.from; const qTo = q.toMonth || q.to;
  const from = isMonth(qFrom) && qFrom >= '2025-01' ? qFrom : '2025-01';
  const to = isMonth(qTo) && qTo >= from ? (qTo > nowMonth ? nowMonth : qTo) : nowMonth;
  const months = monthsBetween(from, to);
  const inRange = (mo) => !!mo && mo >= from && mo <= to;
  const wantDept = listOf(q.department);
  const wantRec = listOf(q.recruiter);
  const wantTl = listOf(q.tl);
  const byPerson = wantRec.length || wantTl.length;
  const deptOk = (d) => !wantDept.length || wantDept.includes(d);

  const dir = await W.loadDirectory();
  const person = dir.person;
  const userIdOf = (key) => (String(key).startsWith('u:') ? key.slice(2) : null);

  const items = []; // every thing behind a number (the list a click opens): { kind, month, department, recKey, ...what to show }
  const cells = new Map(); // `${month}|${dept}` -> counts
  const cell = (mo, d) => {
    const k = `${mo}|${d}`;
    if (!cells.has(k)) cells.set(k, { month: mo, department: d, agreements: 0, reqsRaised: 0, reqsOpen: 0, reqsClosed: 0, selected: 0, joined: 0, dropped: 0 });
    return cells.get(k);
  };

  // ---- agreements (the client's; not narrowed by recruiter / TL) ----
  if (!byPerson) {
    const clients = await prisma.client.findMany({ where: { agreementStatus: { in: ['SIGNED', 'ACTIVE', 'EXPIRED'] }, agreementSignedAt: { not: null }, NOT: { clientType: 'Internal' } }, select: { id: true, name: true, ownerDepartment: true, agreementSignedAt: true, agreementStatus: true, bdeOwner: true } });
    clients.forEach((c) => {
      const mo = monthOf(istDay(c.agreementSignedAt)); const d = deptOf(c.ownerDepartment);
      if (!inRange(mo) || !deptOk(d)) return;
      cell(mo, d).agreements += 1;
      items.push({ kind: 'agreements', month: mo, department: d, id: c.id, client: c.name, clientId: c.id, date: istDay(c.agreementSignedAt), status: c.agreementStatus, bde: c.bdeOwner || '' });
    });
  }

  // ---- requirements ----
  const reqs = await prisma.requirement.findMany({ select: { id: true, reqCode: true, title: true, department: true, createdAt: true, status: true, recruiterId: true, recruiterIds: true, tlId: true, internal: true, client: { select: { name: true } } } });
  const firstApp = await requirementFirstDays();
  reqs.forEach((r) => {
    if (r.internal) return;
    const mo = monthOf(firstDayOf(r, firstApp)); const d = deptOf(r.department);
    if (!inRange(mo) || !deptOk(d)) return;
    if (wantRec.length && !wantRec.some((k) => { const id = userIdOf(k); return id && (r.recruiterId === id || String(r.recruiterIds || '').split(',').includes(id)); })) return;
    if (wantTl.length && !wantTl.some((k) => { const id = userIdOf(k); return id && r.tlId === id; })) return;
    const c = cell(mo, d);
    c.reqsRaised += 1;
    if (r.status === 'CLOSED') c.reqsClosed += 1; else c.reqsOpen += 1;
    const base = { month: mo, department: d, id: r.id, requirementId: r.id, reqCode: r.reqCode || '', job: r.title || '', client: r.client ? r.client.name : '', date: firstDayOf(r, firstApp), status: r.status === 'CLOSED' ? 'Closed' : 'Open' };
    items.push({ kind: 'reqsRaised', ...base });
    items.push({ kind: r.status === 'CLOSED' ? 'reqsClosed' : 'reqsOpen', ...base });
  });

  // ---- the candidate facts: selected, joined, dropped ----
  const fromDay = `${from}-01`;
  const joinRows = await prisma.$queryRawUnsafe(
    `SELECT "applicationId", "status", "joinedOn", "droppedOn" FROM "JoiningRecord" WHERE "status" IN ('Joined', 'Dropped') AND (("joinedOn" >= ?) OR ("droppedOn" >= ?))`, fromDay, fromDay,
  );
  const selEvents = await prisma.applicationStageEvent.findMany({
    where: { toStage: { in: SELECTED_ON }, createdAt: { gte: new Date(`${fromDay}T00:00:00+05:30`) } },
    select: { applicationId: true },
  });
  const ids = [...new Set([...joinRows.map((j) => j.applicationId), ...selEvents.map((e) => e.applicationId)].filter(Boolean))];
  const apps = new Map();
  for (let i = 0; i < ids.length; i += 500) {
    // eslint-disable-next-line no-await-in-loop
    const part = await prisma.application.findMany({
      where: { id: { in: ids.slice(i, i + 500) } },
      select: {
        id: true, stage: true, candidateId: true, requirementId: true, requirement: { select: { recruiterId: true, tlId: true, tl: true, bdeId: true, positionCode: true, department: true, internal: true, reqCode: true, title: true, client: { select: { name: true } } } },
        candidate: { select: { name: true } },
        followUps: { select: { ownerUserId: true, ownerName: true, ownerRole: true, ownerPositionCode: true, tlUserId: true, tlName: true, bdeUserId: true, bdeName: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
        stageEvents: { where: W.REAL_EVENT, select: { actorUserId: true, actorName: true, actorRole: true, actorPositionCode: true, createdAt: true, toStage: true, fromStage: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    part.forEach((a) => apps.set(a.id, a));
  }
  const HO = await require('./handover').handoversFor([...apps.keys()]).catch(() => new Map()); // eslint-disable-line global-require

  const people = new Map(); // recruiter key -> row
  const tlSeen = new Map();
  const recSeen = new Map();
  const seatNow = await seatsNow();
  const facts = [];
  // A recruiter with no team lead on record (one who has left, a name with no login, no recruiter at all): the TL of the job's department
  // seat (MED-TL, MFG-TL) - Education has two teams, so it stays unknown there.
  const deptTl = new Map();
  (await prisma.positionAssignment.findMany({ where: { toDate: null, position: { code: { in: ['MED-TL', 'MFG-TL'] } } }, select: { position: { select: { code: true } }, employee: { select: { userId: true } } } }))
    .forEach((x) => { const p = x.employee && x.employee.userId ? person(x.employee.userId) : null; if (p) deptTl.set(x.position.code === 'MED-TL' ? 'Medical' : 'Manufacturing', p); });
  const credit = (a, at, join) => {
    const req = a.requirement || {};
    const r = { recruiterId: req.recruiterId, tlId: req.tlId, tl: req.tl, bdeId: req.bdeId, positionCode: req.positionCode };
    const rec = join ? W.joinCredit(r, a.followUps, a.stageEvents, person, at, HO.get(a.id)) : W.creditAt(r, a.followUps, a.stageEvents, person, at, HO.get(a.id));
    const tl = (rec ? W.teamLeadOf(person, rec, at) : null) || deptTl.get(deptOf(req.department)) || null;
    return { rec, tl };
  };
  // selected: the first move into Selected / Offer
  apps.forEach((a) => {
    if (a.requirement && a.requirement.internal) return;
    const first = (a.stageEvents || []).find((e) => SELECTED_ON.includes(e.toStage) && !(e.fromStage && SELECTED_ON.includes(e.fromStage)));
    if (!first) return;
    const mo = monthOf(istDay(first.createdAt));
    if (!inRange(mo)) return;
    facts.push({ kind: 'selected', mo, day: istDay(first.createdAt), a, ...credit(a, first.createdAt, false) });
  });
  joinRows.forEach((j) => {
    const a = apps.get(j.applicationId);
    if (!a || (a.requirement && a.requirement.internal)) return;
    const jd = /^\d{4}-\d{2}-\d{2}/.test(String(j.joinedOn || '')) ? String(j.joinedOn).slice(0, 10) : null;
    const who = credit(a, jd ? `${jd}T23:59:59+05:30` : null, true);
    if (jd && inRange(monthOf(jd))) facts.push({ kind: 'joined', mo: monthOf(jd), day: jd, a, ...who });
    if (j.status === 'Dropped') {
      const dd = /^\d{4}-\d{2}-\d{2}/.test(String(j.droppedOn || '')) ? String(j.droppedOn).slice(0, 10) : jd;
      if (dd && inRange(monthOf(dd))) facts.push({ kind: 'dropped', mo: monthOf(dd), day: dd, a, ...who });
    }
  });
  facts.forEach((f) => {
    const d = deptOf(f.a.requirement && f.a.requirement.department);
    if (f.rec) recSeen.set(f.rec.key, f.rec.label);
    if (f.tl) tlSeen.set(f.tl.key, f.tl.label);
    if (!deptOk(d)) return;
    if (wantRec.length && !(f.rec && wantRec.includes(f.rec.key))) return;
    if (wantTl.length && !(f.tl && wantTl.includes(f.tl.key))) return;
    cell(f.mo, d)[f.kind] += 1;
    const rq = f.a.requirement || {};
    items.push({
      kind: f.kind, month: f.mo, department: d, recKey: f.rec ? f.rec.key : 'none', id: f.a.id, applicationId: f.a.id, candidateId: f.a.candidateId,
      candidate: (f.a.candidate && f.a.candidate.name) || '', reqCode: rq.reqCode || '', job: rq.title || '', client: rq.client ? rq.client.name : '',
      recruiter: f.rec ? f.rec.label : 'Earlier recruiter (not recorded)', tl: f.tl ? f.tl.label : '', date: f.day || null,
    });
    const pk = f.rec ? f.rec.key : 'none';
    if (!people.has(pk)) {
      const uid = f.rec && f.rec.userId;
      people.set(pk, { key: pk, name: f.rec ? f.rec.label : 'Earlier recruiter (not recorded)', seat: (uid && seatNow.get(uid)) || '', tl: f.tl ? f.tl.label : '', department: d, selected: 0, joined: 0, dropped: 0, former: !!(uid && person.userById.get(uid) && (person.userById.get(uid).status || 'Active') !== 'Active') });
    }
    const p = people.get(pk);
    p[f.kind] += 1;
    if (!p.tl && f.tl) p.tl = f.tl.label;
  });

  // ---- shape ----
  const depts = [...new Set([...cells.values()].map((c) => c.department))].sort((x, y) => (x === 'No department') - (y === 'No department') || x.localeCompare(y));
  const KEYS = ['agreements', 'reqsRaised', 'reqsOpen', 'reqsClosed', 'selected', 'joined', 'dropped'];
  const zero = () => Object.fromEntries(KEYS.map((k) => [k, 0]));
  const rows = [];
  months.slice().reverse().forEach((mo) => depts.forEach((d) => { const c = cells.get(`${mo}|${d}`); if (c) rows.push(c); }));
  const byDept = depts.map((d) => { const t = { department: d, ...zero() }; [...cells.values()].filter((c) => c.department === d).forEach((c) => KEYS.forEach((k) => { t[k] += c[k]; })); return t; });
  const byMonth = months.slice().reverse().map((mo) => { const t = { month: mo, ...zero() }; [...cells.values()].filter((c) => c.month === mo).forEach((c) => KEYS.forEach((k) => { t[k] += c[k]; })); return t; });
  const total = zero(); byDept.forEach((t) => KEYS.forEach((k) => { total[k] += t[k]; }));
  const recruiters = [...people.values()].sort((x, y) => y.joined - x.joined || y.selected - x.selected || x.name.localeCompare(y.name));
  const opt = (m) => [...m.entries()].map(([key, label]) => ({ key, label })).sort((x, y) => x.label.localeCompare(y.label));
  return {
    from, to, months, departments: depts, rows, byDept, byMonth, total, recruiters, agreementsShown: !byPerson,
    choices: { departments: ['Education', 'Medical', 'Manufacturing'], recruiters: opt(recSeen), tls: opt(tlSeen) },
    ...(q.withItems ? { items } : {}),
  };
}

// The day a requirement came: its own creation day or its first candidate's, whichever is earlier (shared with the Requirements page).
async function requirementFirstDays() {
  const rows = await prisma.application.groupBy({ by: ['requirementId'], _min: { createdAt: true } });
  return new Map(rows.map((r) => [r.requirementId, r._min.createdAt]));
}
function firstDayOf(r, firstApp) {
  const a = firstApp.get(r.id);
  const t = Math.min(new Date(r.createdAt).getTime(), a ? new Date(a).getTime() : Infinity);
  return istDay(new Date(t));
}

// each login's seat today (for the recruiter table)
async function seatsNow() {
  const today = istDay(new Date());
  const rows = await prisma.positionAssignment.findMany({ where: { toDate: null, fromDate: { lte: today } }, select: { position: { select: { code: true } }, employee: { select: { userId: true } } } });
  const m = new Map();
  rows.forEach((r) => { const uid = r.employee && r.employee.userId; if (uid) m.set(uid, m.get(uid) ? `${m.get(uid)}, ${r.position.code}` : r.position.code); });
  return m;
}

// THE LIST BEHIND A NUMBER (founder 2026-11-30: "vaati meedha click chesthey, avi open avvali"): the same build and the same filters,
// narrowed to one kind (agreements / reqsRaised / reqsOpen / reqsClosed / selected / joined / dropped), and to a month, a department
// and a recruiter when the number was one of theirs.
const KINDS = ['agreements', 'reqsRaised', 'reqsOpen', 'reqsClosed', 'selected', 'joined', 'dropped'];
async function list(q = {}) {
  const kind = KINDS.includes(q.kind) ? q.kind : null;
  if (!kind) return { error: 'Pick a number to open.' };
  const out = await build({ ...q, withItems: true });
  const rows = out.items.filter((x) => x.kind === kind && (!q.month || x.month === q.month) && (!q.row || x.department === q.row) && (!q.person || x.recKey === q.person))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return { kind, total: rows.length, rows: rows.slice(0, 3000) };
}

module.exports = { build, list, requirementFirstDays, firstDayOf };
