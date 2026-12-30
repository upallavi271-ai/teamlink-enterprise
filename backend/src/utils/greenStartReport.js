// ---------------------------------------------------------------------------
// GREEN START RESPONSES (founder 2026-12-10: "green start responses ani oka tab undali reports lo ... e department vallaki aa department responses
// ravali ... recruiter select chesthe intha promotion, intha responses, intha replies, intha interested; BDE ki kuda, agreements on process tho").
//
//   promotions      the WhatsApp campaigns the person sent in those days            Green Start (utils/dayCampaigns.js)
//   responses       the people who wrote back to them in those days                 Green Start (each member's replies + that chat's messages)
//   replies given   of those people, how many were answered; waiting = not yet
//   interested      what they last said clearly: yes / no (Green Start's own rule, campaigns/campaign-responses.ts)
//   on process      a BDE's agreements on process now (utils/dayReports.js)
//
// A reply belongs to whoever sent the last promotion to that chat before it (Green Start's rule). Reading a chat is one call each, so it is done in
// the background every 10 minutes of the working day, a few calls a second, and kept in the table GsReply (a copy to count from: the chats themselves
// stay in Green Start). Nothing is written to Green Start.
//
// WHO SEES WHAT: a Super Admin every department; a team lead (and the Education manager) their department; a recruiter / BDE themselves.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const GI = require('./greenStartIntegrations');
const C = require('./dayCampaigns');
const NA = require('./nextAction');
const S = require('./scope');
const DB = require('../outreach/store');

const DEPTS = ['Education', 'Medical', 'Manufacturing', 'BDE'];
const EVERY_MS = 10 * 60000;
const GAP_MS = 350; // at most 3 chats a second: Green Start allows 300 calls a minute
const FIRST_DAYS = 40; // the first time: this far back
const DAYS = 12; // after that
const low = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
const okDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const startOf = (day) => Date.parse(`${day}T00:00:00+05:30`);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const bad = (m, status = 400) => Object.assign(new Error(m), { status, dayReport: true });

// what a reply says: the words Green Start counts as yes and no
const NO = /\bnot\s+(now\s+)?(int[a-z]*sted|looking|required)|\bno\s+(int[a-z]*|thanks?|thank you)\b|\bun\s?subscribe\b|^\W*(no|nope|stop)\b(?!\s+(problem|issues?))|\b(vaddu|vadhu|voddu)\b|interest\s+(ledu|ledhu)|వద్దు|లేదు/i;
const YES = /\b(yes+|yeah|yep|ya+|s|ok(ay)?|sure|int[a-z]*sted|avunu|avnu|kavali|ha+nji)\b|👍|అవును|కావాలి/i;
function sayOf(text) {
  const t = String(text || '').trim();
  if (NO.test(t)) return 'no';
  return YES.test(t.length > 2 ? t.replace(/\bs\b/gi, ' ') : t) ? 'yes' : 'other';
}

// ---- the copy to count from -----------------------------------------------------------------------------------------------------------------
let made = null;
function ensure() {
  if (!made) {
    made = (async () => {
      await DB.run(`CREATE TABLE IF NOT EXISTS "GsReply" ("id" TEXT NOT NULL PRIMARY KEY, "dept" TEXT NOT NULL, "conv" TEXT NOT NULL, "person" TEXT NOT NULL, "contact" TEXT, "phone" TEXT,
        "firstAt" BIGINT NOT NULL, "lastAt" BIGINT NOT NULL, "said" TEXT NOT NULL, "words" TEXT, "log" TEXT NOT NULL, "answered" INTEGER NOT NULL DEFAULT 0, "checkedAt" BIGINT NOT NULL)`);
      await DB.run('CREATE INDEX IF NOT EXISTS "GsReply_last" ON "GsReply"("lastAt")');
      // when the promotion went (the candidate's history shows it, utils/omniHistory.js)
      if (!(await DB.q('PRAGMA table_info("GsReply")')).some((c) => c.name === 'sentAt')) await DB.run('ALTER TABLE "GsReply" ADD COLUMN "sentAt" BIGINT');
    })().catch((e) => { made = null; throw e; });
  }
  return made;
}

// one chat: when they wrote, when somebody here answered, and what they said
async function readChat(get, x) {
  const path = (n) => `/conversations/${x.conv}/messages?page=${n}&pageSize=200`;
  const first = await get(path(1), x.ws);
  let list = (first && first.items) || [];
  const pages = Math.ceil(((first && first.total) || 0) / 200);
  if (pages > 1) list = list.concat(((await get(path(pages), x.ws)) || {}).items || []);
  const log = [];
  const words = [];
  let said = 'other';
  list.forEach((m) => {
    const t = Date.parse(m.createdAt);
    if (!t || t < x.firstAt) return;
    if (m.direction === 'inbound') {
      if (t > x.lastAt) return; // later ones answer somebody else's promotion
      log.push([t, 'i']);
      const text = String(m.text || '').trim();
      if (text) words.push(text);
      const k = sayOf(text);
      if (k !== 'other') said = k;
    } else if (m.sentBy || (m.type === 'text' && !m.templateName)) log.push([t, 'o']); // a person's answer (or the assistant's), not a promotion
  });
  const firstIn = log.find((l) => l[1] === 'i');
  return { said, words: (words.join(' | ') || x.reply || '').slice(-400).toWellFormed(), // an emoji cut in half is not saved
    log: log.slice(-80), answered: !!firstIn && log.some((l) => l[1] === 'o' && l[0] > firstIn[0]) };
}

let running = null;
let lastAt = 0;
let lastError = '';
let left = 0; // chats not read even once yet
let sentFilled = false; // rows kept before "sentAt" existed get it from one long look back, once after a start
async function sweepNow() {
  await ensure();
  const kept = new Map((await DB.q('SELECT "id", "lastAt", "answered", "checkedAt", "sentAt" FROM "GsReply"')).map((r) => [r.id, r]));
  const full = !kept.size || (!sentFilled && [...kept.values()].some((k) => k.sentAt == null));
  const now = Date.now();
  const from = new Date(startOf(NA.todayIst()) - (full ? FIRST_DAYS : DAYS) * 86400000).toISOString();
  const days = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(new Date(now + 60000).toISOString())}`;
  let token = await C.tokenNow();
  // the sign-in lasts a short while: once it is refused, sign in again and ask once more
  const get = async (path, ws) => {
    try { return await GI.call('GET', path, { token, ws }); } catch (e) {
      if (e.status !== 401) throw e;
      token = await C.tokenNow(true);
      return GI.call('GET', path, { token, ws });
    }
  };
  /* eslint-disable no-await-in-loop */
  const todo = [];
  for (const dept of DEPTS) {
    for (const w of await C.workspacesFor(token, dept)) {
      const team = await get(`/dashboard/team?${days}`, w.id);
      for (const m of ((team && team.members) || []).filter((x) => x.replied > 0)) {
        const r = await get(`/dashboard/team/${m.userId}/replies?${days}`, w.id);
        ((r && r.people) || []).forEach((p) => todo.push({
          id: `${p.conversationId}|${low(m.name)}`, dept, ws: w.id, conv: p.conversationId, person: m.name, contact: p.name || '', phone: p.phone || '',
          sentAt: Date.parse(p.firstSentAt) || null, firstAt: Date.parse(p.firstReplyAt), lastAt: Date.parse(p.lastReplyAt), reply: p.lastReply || '',
        }));
        await wait(60);
      }
    }
  }
  for (const x of todo) {
    const k = kept.get(x.id);
    if (k && k.sentAt == null && x.sentAt) await DB.run('UPDATE "GsReply" SET "sentAt" = ? WHERE "id" = ?', x.sentAt, x.id);
  }
  sentFilled = true;
  // read: a new reply, or one nobody had answered yet (of the last 4 days)
  const need = todo.filter((x) => {
    const k = kept.get(x.id);
    return !k || Number(k.lastAt) < x.lastAt || (!Number(k.answered) && x.lastAt > now - 4 * 86400000);
  }).sort((a, b) => Number(kept.has(a.id)) - Number(kept.has(b.id)) || b.lastAt - a.lastAt);
  left = need.filter((x) => !kept.has(x.id)).length;
  let failed = 0;
  for (const x of need) {
    try {
      const r = await readChat(get, x);
      // the first reply is kept as it was: a later sweep looks back fewer days
      await DB.run(`INSERT INTO "GsReply" ("id", "dept", "conv", "person", "contact", "phone", "firstAt", "lastAt", "said", "words", "log", "answered", "checkedAt", "sentAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT("id") DO UPDATE SET "dept" = excluded."dept", "person" = excluded."person", "contact" = excluded."contact", "phone" = excluded."phone", "firstAt" = MIN("firstAt", excluded."firstAt"), "lastAt" = excluded."lastAt",
        "said" = CASE WHEN excluded."said" = 'other' THEN "said" ELSE excluded."said" END, "words" = excluded."words", "log" = excluded."log", "answered" = MAX("answered", excluded."answered"), "checkedAt" = excluded."checkedAt",
        "sentAt" = COALESCE(MIN("sentAt", excluded."sentAt"), excluded."sentAt", "sentAt")`,
      x.id, x.dept, x.conv, x.person, x.contact, x.phone, x.firstAt, x.lastAt, r.said, r.words, JSON.stringify(r.log), r.answered ? 1 : 0, Date.now(), x.sentAt);
      failed = 0;
    } catch (e) {
      failed += 1;
      if (failed > 5) throw e;
    }
    if (!kept.has(x.id)) left -= 1;
    await wait(GAP_MS);
  }
  /* eslint-enable no-await-in-loop */
}
// one at a time; a page that is opened never waits for it
function sweep() {
  if (!running) {
    running = sweepNow().then(() => { lastAt = Date.now(); lastError = ''; }, (e) => {
      lastError = (e && e.message) || 'not read';
      console.error('[green start responses]', lastError); // eslint-disable-line no-console
    }).finally(() => { running = null; left = 0; });
  }
  return running;
}
function start() {
  if (String(process.env.GREENSTART_ENABLED || 'true').toLowerCase() === 'false') return;
  const go = () => { const h = new Date(Date.now() + 330 * 60000).getUTCHours(); if (h >= 8 && h < 21) sweep(); };
  setTimeout(go, 2 * 60000).unref();
  setInterval(go, EVERY_MS).unref();
}

// ---- who sees what ----------------------------------------------------------------------------------------------------------------------------
const isTlSeat = (code) => /(^|[^a-z])tl$/i.test(String(code || ''));
async function scopeOf(user) {
  if (!user || user.clientId || user.candidateId) return null;
  if (user.role === 'SUPER_ADMIN' && !user.hrSuper) return { depts: DEPTS, own: null };
  if (S.isBdeTl(user)) return { depts: ['BDE'], own: null };
  const role = user.atsRole || user.role;
  if (!['TL', 'ASSISTANT_MANAGER', 'RECRUITER', 'BDE'].includes(role)) return null;
  const seat = (await prisma.positionAssignment.findMany({
    where: { toDate: null, employee: { userId: user.id }, position: { department: { in: DEPTS } } }, select: { position: { select: { code: true, department: true } } },
  }))[0];
  if (['RECRUITER', 'BDE'].includes(role) && !(seat && isTlSeat(seat.position.code))) {
    const dept = seat ? seat.position.department : (role === 'BDE' ? 'BDE' : DEPTS.find((d) => d === user.atsDepartment));
    return dept ? { depts: [dept], own: user.id } : null;
  }
  const dept = seat ? seat.position.department : DEPTS.find((d) => d === user.atsDepartment);
  return dept ? { depts: [dept], own: null } : null;
}
// the people of a department: who sits in its seats now (the team lead last)
async function peopleOf(depts) {
  const rows = await prisma.positionAssignment.findMany({
    where: { toDate: null, position: { department: { in: depts } }, employee: { userId: { not: null } } },
    select: { employee: { select: { name: true, userId: true } }, position: { select: { code: true, department: true } } },
  });
  // the login's name is the one Green Start has; HR may spell it another way ("A Shravya" / "Ashravya")
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.employee.userId) } }, select: { id: true, name: true } })).map((u) => [u.id, String(u.name || '').trim()]));
  return [...new Map(rows.map((r) => [r.employee.userId, {
    id: r.employee.userId, name: names.get(r.employee.userId) || String(r.employee.name).trim(), hrName: String(r.employee.name).trim(), seat: r.position.code, dept: r.position.department, tl: isTlSeat(r.position.code),
  }])).values()]
    .sort((a, b) => DEPTS.indexOf(a.dept) - DEPTS.indexOf(b.dept) || Number(a.tl) - Number(b.tl) || a.seat.localeCompare(b.seat, undefined, { numeric: true }));
}

const ZERO = { promos: 0, data: 0, sent: 0, delivered: 0, read: 0, failed: 0, responses: 0, answered: 0, waiting: 0, yes: 0, no: 0, process: 0 };
// GET /dashboard/ats/home/green-start?from=&to=[&dept=&person=<id> : whose lists]
async function report(user, q = {}) {
  const scope = await scopeOf(user);
  if (!scope) return { kind: null };
  const today = NA.todayIst();
  let from = okDay(q.from) ? String(q.from) : today;
  let to = okDay(q.to) ? String(q.to) : from;
  if (to < from) [from, to] = [to, from];
  if (startOf(to) - startOf(from) > 100 * 86400000) throw bad('Pick at most 100 days.');
  await ensure();
  const [t0, t1] = [startOf(from), startOf(to) + 86400000];
  const [people, rows, byDept, process, oldest] = await Promise.all([
    peopleOf(scope.depts),
    DB.q(`SELECT * FROM "GsReply" WHERE "lastAt" >= ? AND "firstAt" < ? AND "dept" IN (${scope.depts.map(() => '?').join(',')})`, t0, t1, ...scope.depts),
    Promise.all(scope.depts.map(async (d) => [d, await C.campaigns(d, from, to)])),
    scope.depts.includes('BDE') ? require('./dayReports').agreementsOnProcess() : [], // eslint-disable-line global-require
    DB.q('SELECT MIN("firstAt") AS t FROM "GsReply"'),
  ]);
  const byName = new Map([...people.map((p) => [low(p.hrName), p]), ...people.map((p) => [low(p.name), p])]);
  const seatNo = new Map(people.filter((p) => !p.tl).map((p) => [`${p.dept}|${Number((/\d+$/.exec(p.seat) || [])[0])}`, p]));
  // who a campaign or a reply belongs to: the person in a seat now, else the name Green Start has (somebody who left)
  const gone = new Map();
  const ownerOf = (name, dept) => {
    const p = byName.get(low(name));
    if (p) return p;
    const key = `${dept}|${low(name)}`;
    if (!gone.has(key)) gone.set(key, { id: `n:${key}`, name: String(name || '').trim() || 'No name', seat: '', dept, tl: false, left: true });
    return gone.get(key);
  };
  const sums = new Map();
  const sumOf = (p) => { if (!sums.has(p.id)) sums.set(p.id, { ...ZERO }); return sums.get(p.id); };
  const want = scope.own || (q.person ? String(q.person) : null);
  const mayAgree = S.isBdeTl(user) || (!!scope.own && scope.depts[0] === 'BDE'); // a BDE adds their own agreements, the BDE team lead anybody's
  const inList = (p) => (want ? p.id === want : !q.dept || p.dept === q.dept);
  const lists = { promos: [], people: [], process: [] };
  const errors = [];
  byDept.forEach(([dept, got]) => {
    if (got.error) errors.push(got.error);
    got.list.forEach((c) => {
      const no = /^(?:edu|med|man|mfg)[\s_-]*0*(\d{1,2})(?!\d)/i.exec(c.name); // sent from a shared login: the seat number in its name
      const p = byName.get(low(c.by)) || (no && seatNo.get(`${dept}|${Number(no[1])}`)) || null;
      if (!p) return; // a test by the developers
      const s = sumOf(p);
      s.promos += 1;
      ['data', 'sent', 'delivered', 'read', 'failed'].forEach((k) => { s[k] += c[k]; });
      if (inList(p)) lists.promos.push({ id: c.id, by: p.name, d: c.d, name: c.name, data: c.data, sent: c.sent, delivered: c.delivered, read: c.read, failed: c.failed, why: c.why || '' });
    });
  });
  rows.forEach((r) => {
    let log = []; try { log = JSON.parse(r.log); } catch { /* no times */ }
    const first = log.find((l) => l[1] === 'i' && l[0] >= t0 && l[0] < t1);
    if (!first) return;
    const p = ownerOf(r.person, r.dept);
    const s = sumOf(p);
    const ans = log.find((l) => l[1] === 'o' && l[0] > first[0]);
    s.responses += 1;
    if (ans) s.answered += 1; else s.waiting += 1;
    if (r.said === 'yes') s.yes += 1;
    if (r.said === 'no') s.no += 1;
    if (inList(p)) lists.people.push({ id: r.id, b: p.id, by: p.name, dept: p.dept, name: r.contact || '', phone: r.phone || '', said: r.said, words: r.words || '', at: first[0], answeredAt: ans ? ans[0] : null });
  });
  process.forEach((a) => {
    const p = people.find((x) => x.id === a.b);
    if (!p) return;
    sumOf(p).process += 1;
    if (inList(p)) lists.process.push({ id: a.id, b: p.id, by: p.name, clientId: a.clientId, name: a.name, status: a.status, since: a.since, days: a.days, expectedOn: a.expectedOn || '', via: a.via || '', note: a.note || '', gs: a.gs || '' });
  });
  let all = [...people, ...[...gone.values()]].map((p) => ({ ...p, ...(sums.get(p.id) || ZERO) }));
  if (scope.own) all = all.filter((p) => p.id === scope.own);
  lists.people.sort((a, b) => b.at - a.at);
  lists.promos.sort((a, b) => b.d.localeCompare(a.d));
  if (Date.now() - lastAt > 3 * 60000) sweep(); // fresh for the next look
  return {
    kind: 'ok', from, to, today, me: user.id, mayAgree, depts: scope.depts, own: !!scope.own, people: all, lists,
    error: errors[0] || null, reading: running ? left : 0, asOf: lastAt || null, since: oldest[0] && oldest[0].t ? new Date(Number(oldest[0].t) + 330 * 60000).toISOString().slice(0, 10) : null, stale: lastError || null,
  };
}

module.exports = { report, sweep, start, sayOf, ensure };
