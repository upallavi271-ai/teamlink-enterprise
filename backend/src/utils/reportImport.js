// ---------------------------------------------------------------------------
// IMPORTED DAILY REPORTS (founder 2026-12-17): a team keeps its daily report as a text message. Instead of typing it into the report's boxes
// again, the message is pasted (or its .txt file picked) on Reports & Team > Daily reports: the text is kept word for word, the numbers that
// can be read from it go into that day's report, and it can be searched by date / month / team / recruiter and downloaded.
// One appSetting row each: dayimp.<day>.<team key>.<id>
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');
const { logAudit } = require('./audit');
const DR = require('./dayReports');

const okDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
const bad = (m, status = 400) => Object.assign(new Error(m), { status, dayReport: true });
const parse = (s) => { try { const v = JSON.parse(s); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const given = (v) => v !== undefined && v !== null && v !== '';
const MAX = 40000;

// ---- reading the text -------------------------------------------------------------------------------------------------------------------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y, m, d) => { const v = `${y < 100 ? 2000 + y : y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return okDay(v) ? v : null; };
// the date written near the top of the message (day first, as it is written here)
function findDay(text, today) {
  const head = String(text).split('\n').slice(0, 6).join('\n');
  let m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/.exec(head);
  if (m) return iso(+m[3], +m[2], +m[1]);
  const month = `(${MONTHS.join('|')})[a-z]*`;
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+${month}(?:[\\s,'-]+(\\d{4}|\\d{2}))?\\b`, 'i').exec(head);
  if (m) return iso(m[3] ? +m[3] : +today.slice(0, 4), MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  m = new RegExp(`\\b${month}[\\s-]+(\\d{1,2})(?:st|nd|rd|th)?(?:[\\s,'-]+(\\d{4}|\\d{2}))?\\b`, 'i').exec(head);
  if (m) return iso(m[3] ? +m[3] : +today.slice(0, 4), MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  return null;
}
const plain = (l) => String(l).replace(/[*_~`]/g, '').replace(/^\s*[-•.>]+\s*/, '').replace(/\s+/g, ' ').trim();
// "Label - 4" / "Label : 4" / "Label = 4"
const labelled = (l) => { const m = /^(.*?[a-z)\]'’])\s*[-–:=]+\s*(\d{1,5})\s*\.?$/i.exec(plain(l)); return m ? [m[1].trim().toLowerCase(), +m[2]] : null; };
// [key in the day report, its words]: the first line that says it wins
const TEAM_WORDS = [
  ['ivTom', /^(tomorrow|tmrw)\b.*interview|interview.*\btomorrow\b/],
  ['white', /white.*interest/],
  ['interested', /^(today('s)? )?(total )?(team )?(total )?interested( candidates| profiles)?$/],
  ['shared', /profiles? shared|shared profiles?/],
  ['ivDone', /^(today('s)? )?(total )?(team )?interviews?( done| completed| attended)?$/],
  ['selected', /^(today('s)? )?(total )?(team )?(selected|selections?)$/],
  ['onRoll', /^(today('s)? )?(total )?on ?(roll|role)s?$/],
  ['visiting', /^(today('s)? )?(total )?visiting$/],
  ['joined', /^(today('s)? )?(total )?(team )?(joining|joined|join)('?s)?$/],
  ['wjDate', /^will ?joins?.*confirm/],
  ['wjNoDate', /not confirm/],
  ['salary', /salary discussion/],
  ['nf', /non[- ]?local.*fresh/], ['ne', /non[- ]?local.*exp/], ['lf', /^local.*fresh/], ['le', /^local.*exp/],
];
const CALL_WORDS = [
  ['calls', /^(total )?(no\.? of )?calls( done| made)?$/], ['noconn', /not ?connected/], ['conn', /^(calls )?connected$/],
  ['cNot', /^not interested$/], ['cInt', /^interested$/], ['resp', /^responses?$/], ['back', /^call ?backs?$/],
];
const BDE_WORDS = [
  ['agr', /^(today|total)( new)? agreements?$/], ['req', /^(today|total)( new)? requirements?$/], ['iv', /^(total|today) interviews?$/],
  ['wait', /waiting for feedback/], ['sel', /^selected$/], ['rej', /^rejected$/], ['join', /^(today|total) joinings?$/],
];
function numbersOf(lines, words) {
  const out = {};
  lines.forEach((l) => {
    const x = labelled(l);
    if (!x) return;
    const hit = words.find(([k, re]) => !(k in out) && re.test(x[0]));
    if (hit) out[hit[0]] = x[1];
  });
  return out;
}
// a table row "Name 12 8 4 2 1": total, connected, not connected, interested, not interested
const tableRow = (l) => { const m = /^([a-z][a-z .]*?)[\s|]+(\d{1,4})[\s|]+(\d{1,4})[\s|]+(\d{1,4})[\s|]+(\d{1,4})[\s|]+(\d{1,4})$/i.exec(String(l).replace(/[*_~`]/g, '').trim()); return m ? { name: m[1].trim(), n: m.slice(2).map(Number) } : null; };
const TABLE = ['calls', 'conn', 'noconn', 'cInt', 'cNot'];
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const firstName = (n) => String(n || '').split(/[ .]+/).sort((a, b) => b.length - a.length)[0];
// whose line is it: a heading that is a recruiter's seat ("Edu 3") or name, alone or "Edu 3 (Name)"
function headingOf(line, people) {
  const s = plain(line).replace(/[:\-–]+$/, '').trim();
  if (!s || s.length > 60) return null;
  const said = [s.replace(/\(.*\)/, ''), (/\(([^)]*)\)/.exec(s) || [])[1], s].map(squash).filter(Boolean);
  return people.find((p) => [p.name, p.label, p.seat, firstName(p.name)].map(squash).filter(Boolean).some((n) => said.includes(n))) || null;
}
// the team's own lines, and each recruiter's block of the same message
function split(text, people) {
  const team = [];
  const parts = new Map();
  const rows = [];
  let cur = null;
  String(text).split('\n').forEach((l) => {
    const t = tableRow(l);
    if (t) { const p = headingOf(t.name, people); if (p) { rows.push({ p, n: t.n }); return; } }
    const h = headingOf(l, people);
    if (h) { cur = h.id; if (!parts.has(cur)) parts.set(cur, { rid: h.id, name: h.name, lines: [] }); parts.get(cur).lines.push(l); return; }
    // a rule, or a heading of the whole team again ("Till now ...", "Team ..."), ends a recruiter's block
    if (cur && /^\s*(-{3,}|_{3,}|─{3,})|^\s*\*?\s*(till now|overall|team|today total)\b/i.test(l)) cur = null;
    if (cur) parts.get(cur).lines.push(l); else team.push(l);
  });
  return { team, parts: [...parts.values()], rows };
}
// own: the recruiter the whole report is of
function read(text, team, people, today, own = null) {
  const out = { day: findDay(text, today), ready: {}, work: {}, bde: null, parts: [] };
  const lines = String(text).split('\n');
  if (team.kind === 'bde') {
    const head = lines.slice(0, 4).join(' ').toLowerCase();
    const dept = ['Education', 'Medical', 'Manufacturing'].find((d) => head.includes(d.toLowerCase()));
    if (dept) out.bde = { dept, nums: numbersOf(lines, BDE_WORDS) };
    return out;
  }
  if (own) { out.work[own.id] = numbersOf(lines, CALL_WORDS); return out; }
  const s = split(text, people);
  out.ready = numbersOf(s.team, TEAM_WORDS);
  s.parts.forEach((p) => {
    out.work[p.rid] = numbersOf(p.lines.slice(1), CALL_WORDS);
    out.parts.push({ rid: p.rid, name: p.name, text: p.lines.join('\n').trim() });
  });
  s.rows.forEach(({ p, n }) => {
    out.work[p.id] = { ...(out.work[p.id] || {}), ...Object.fromEntries(TABLE.map((k, i) => [k, n[i]])) };
    if (!out.parts.some((x) => x.rid === p.id)) out.parts.push({ rid: p.id, name: p.name, text: '' });
  });
  return out;
}

// ---- who may see and import which team ---------------------------------------------------------------------------------------------------
// Super Admin and Developer logins: every team. A team lead / the BDE team lead: their own. A recruiter: their own reports only.
async function teamsOf(user) {
  const list = await DR.reportTeams();
  const devs = require('./apiErrors').developerEmails(); // eslint-disable-line global-require
  const all = (user.role === 'SUPER_ADMIN' && !user.hrSuper) || devs.includes(String(user.email || '').toLowerCase());
  const bdeTl = require('./scope').isBdeTl(user); // eslint-disable-line global-require
  const out = [];
  for (const t of list) { // eslint-disable-line no-restricted-syntax
    let people = [];
    // eslint-disable-next-line no-await-in-loop
    if (t.userId && t.kind === 'team') people = await DR.teamMembers({ id: t.userId }, await DR.teamOf({ id: t.userId }, t.team));
    const mine = all || (t.kind === 'bde' ? bdeTl : String(t.userId) === String(user.id));
    if (mine) out.push({ ...t, people, self: null });
    else if (DR.isRecruiter(user) && people.some((p) => p.id === user.id)) out.push({ ...t, people: people.filter((p) => p.id === user.id), self: user.id });
  }
  return out;
}
const slim = (teams) => teams.map((t) => ({ key: t.key, label: t.label, self: !!t.self, people: t.people.map((p) => ({ id: p.id, name: p.name })) }));

// ---- the day report's own boxes ----------------------------------------------------------------------------------------------------------
// writes the numbers read into that day's report, and remembers what each box had, so removing the import puts it back
const at = (obj, path) => path.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
function set(obj, path, value) {
  const o = path.slice(0, -1).reduce((x, k) => { if (!x[k] || typeof x[k] !== 'object') x[k] = {}; return x[k]; }, obj);
  if (value === null || value === undefined) delete o[path[path.length - 1]]; else o[path[path.length - 1]] = value;
}
const stamp = (user) => ({ updatedById: user.id, updatedByName: user.name || null });
async function putNumbers(user, team, day, found) {
  const want = [];
  if (team.kind === 'bde') Object.entries((found.bde || {}).nums || {}).forEach(([k, n]) => want.push([[found.bde.dept, k], n]));
  else {
    Object.entries(found.ready).forEach(([k, n]) => want.push([['ready', k], n]));
    Object.entries(found.work).forEach(([rid, nums]) => Object.entries(nums).forEach(([k, n]) => want.push([['work', rid, k], n])));
  }
  if (!want.length || (team.kind !== 'bde' && !team.userId)) return { key: null, applied: [] };
  const key = team.kind === 'bde' ? `bdenum.${day}` : DR.dayKey({ id: team.userId }, day, await DR.teamOf({ id: team.userId }, team.team));
  const row = await prisma.appSetting.findUnique({ where: { key } });
  const v = (row && parse(row.value)) || {};
  const applied = want.map(([path, after]) => { const before = at(v, path); set(v, path, after); return { path, before: given(before) ? before : null, after }; });
  if (team.kind !== 'bde') Object.assign(v, { by: user.name || null, at: new Date().toISOString() });
  const value = JSON.stringify(v);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value, ...stamp(user) }, update: { value, ...stamp(user) } });
  return { key, applied };
}
async function takeBack(user, rec) {
  if (!rec.boxKey || !(rec.applied || []).length) return;
  const row = await prisma.appSetting.findUnique({ where: { key: rec.boxKey } });
  const v = row && parse(row.value);
  if (!v) return;
  rec.applied.forEach((a) => { if (at(v, a.path) === a.after) set(v, a.path, a.before); }); // a number typed since then stays
  await prisma.appSetting.update({ where: { key: rec.boxKey }, data: { value: JSON.stringify(v), ...stamp(user) } });
}

// ---- import, look up, remove -------------------------------------------------------------------------------------------------------------
const todayIst = () => require('./nextAction').todayIst(); // eslint-disable-line global-require
const rows = async (from, to) => (await prisma.appSetting.findMany({ where: { key: { gte: `dayimp.${from}.`, lte: `dayimp.${to}.~` } } }))
  .map((r) => ({ key: r.key, v: parse(r.value) })).filter((r) => r.v);

async function save(user, body = {}) {
  const teams = await teamsOf(user);
  const team = teams.find((t) => t.key === String(body.team || ''));
  if (!team) throw bad('Pick a team you keep the report of.', 403);
  const text = String(body.text || '').replace(/\r/g, '').trim();
  if (!text) throw bad('Paste the report first.');
  if (text.length > MAX) throw bad(`That is too long for one report (at most ${MAX} letters). Import it in parts.`);
  const rid = team.self || (body.rid ? String(body.rid) : null);
  const person = rid ? team.people.find((p) => p.id === rid) : null;
  if (rid && !person) throw bad('That recruiter is not in this team.', 403);
  const today = todayIst();
  const found = read(text, team, team.people, today, person);
  const day = body.day ? String(body.day) : found.day;
  if (!day || !okDay(day)) throw bad('No date was found in the report: pick the date.');
  if (day > today) throw bad('The date is in the future.');
  const same = (await rows(day, day)).find((r) => r.v.team === team.key && (r.v.rid || null) === rid && r.v.text === text);
  const numbers = team.kind === 'bde' ? (found.bde ? found.bde.nums : {}) : found.ready;
  const names = new Map(team.people.map((p) => [p.id, p.name]));
  const seats = Object.entries(found.work).filter(([, n]) => Object.keys(n).length).map(([id, n]) => ({ rid: id, name: names.get(id), numbers: n }));
  if (body.preview) return { day, numbers, seats, already: !!same };
  if (same) throw bad('This report is already imported for that day.', 409);
  const id = crypto.randomBytes(6).toString('hex');
  const box = await putNumbers(user, team, day, found);
  const rec = {
    id, day, team: team.key, teamLabel: team.label, rid, recruiter: person ? person.name : null, text, numbers, seats, parts: found.parts,
    boxKey: box.key, applied: box.applied, by: user.name || null, byId: user.id, at: new Date().toISOString(),
  };
  await prisma.appSetting.create({ data: { key: `dayimp.${day}.${team.key}.${id}`, value: JSON.stringify(rec), ...stamp(user) } });
  await logAudit({ userId: user.id, action: `Daily report imported: ${team.label}${person ? ` / ${person.name}` : ''} ${day}`, entity: 'DailyReportImport', entityId: id });
  return { ok: true, id, day, filled: box.applied.length };
}

// ?from=&to=&team=&rid=  one recruiter: the reports imported under their name, and their own block of the team's reports
async function list(user, q = {}) {
  const teams = await teamsOf(user);
  if (!teams.length) throw bad('Daily reports are for the recruitment and BDE teams.', 403);
  const today = todayIst();
  let from = okDay(q.from) ? String(q.from) : `${today.slice(0, 7)}-01`;
  let to = okDay(q.to) ? String(q.to) : today;
  if (to < from) [from, to] = [to, from];
  const mine = new Map(teams.map((x) => [x.key, x]));
  const rid = q.rid ? String(q.rid) : '';
  const items = [];
  (await rows(from, to)).forEach(({ v }) => {
    const team = mine.get(v.team);
    if (!team || (q.team && v.team !== q.team)) return;
    const who = team.self || rid;
    let { text, numbers, recruiter } = v;
    if (who && v.rid !== who) {
      if (v.rid) return;
      const part = (v.parts || []).find((p) => p.rid === who);
      const seat = (v.seats || []).find((p) => p.rid === who);
      if (!part && !seat) return;
      numbers = seat ? seat.numbers : {};
      text = (part && part.text) || Object.entries(numbers).map(([k, n]) => `${k} - ${n}`).join('\n');
      recruiter = (part || seat).name;
    }
    items.push({ id: v.id, day: v.day, team: v.team, teamLabel: v.teamLabel, recruiter, text, numbers, by: v.by, at: v.at, mayRemove: !team.self || v.byId === user.id });
  });
  items.sort((a, b) => b.day.localeCompare(a.day) || String(b.at).localeCompare(String(a.at)));
  return { from, to, items, teams: slim(teams) };
}

async function remove(user, id) {
  if (!/^[a-f0-9]{12}$/.test(String(id || ''))) throw bad('That report was not found.', 404);
  const teams = await teamsOf(user);
  const row = (await prisma.appSetting.findMany({ where: { AND: [{ key: { startsWith: 'dayimp.' } }, { key: { endsWith: `.${id}` } }] } }))[0];
  const v = row && parse(row.value);
  const team = v && teams.find((x) => x.key === v.team);
  if (!team || (team.self && v.byId !== user.id)) throw bad('That report was not found.', 404);
  await takeBack(user, v);
  await prisma.appSetting.delete({ where: { key: row.key } });
  await logAudit({ userId: user.id, action: `Imported daily report removed: ${v.teamLabel} ${v.day}`, entity: 'DailyReportImport', entityId: id, fromValue: v.text.slice(0, 2000) });
  return { ok: true };
}

module.exports = { save, list, remove, findDay, read };
