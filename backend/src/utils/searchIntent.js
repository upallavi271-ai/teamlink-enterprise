// ---------------------------------------------------------------------------
// THE SEARCH UNDERSTANDS PLAIN WORDS (founder 2026-11-30: "search bar lo any kind of info kosam type chesina raavali - ex: vcare 2026 joined
// profiles, ledha dropped profiles, vcare handling recruiters ... month wise adigina, year wise adigina, 360 deg lo ey kind of lo adigina sarey,
// dhaani related info raavali").
//
// The ONE search (utils/atsSearch.js) matched every typed word against names and codes, so "vcare 2026 joined profiles" found nothing: "2026",
// "joined" and "profiles" are not in any name. This reads such words as what they mean and turns them into the search's own filters:
//
//   joined / joinings / dropped / left / selected / rejected / in process      -> the step (status) + the joinings / offers lists
//   interviews (upcoming / today) / offers                                         -> those lists
//   profiles, candidates / recruiters, team, handled / requirements, jobs / clients / invoices   -> which group of results
//   education / medical / manufacturing (non it)                                  -> department
//   2026 / november / nov 2026 / this month / last month / this year / today      -> the dates (a joining by its joining date)
//   a client's name ("vcare") or a recruiter's / TL's name, next to such words      -> client / owner filter (the record must be one this login sees)
//
// What is left is searched as before. Explicit filters from the results page always win over what is read here. `said` says, in plain words,
// how the question was read; the results page shows it.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const STOP = new Set(('profiles profile candidates candidate people persons person list show me all of in on at for the a an and with who which what how many '
  + 'much total count number get give details data info information report wise month months year years by from to is are was were please '
  + 'lo ki ni vi valla vallu enti entha mandi chupinchu kavali kaavali ivvu cheppu ayina ayyaru ayinavi ayyina unna vunna em ela yela team teams').split(' '));
const STATUS = [
  [/^(joined|joining|joinings|join|joins|joinees?)$/, 'joined', 'Joined'],
  [/^(dropped|drop|drops|dropouts?|left|absconded)$/, 'dropped', 'Dropped'],
  [/^(selected|selection|selections|select)$/, 'selected', 'Selected'],
  [/^(rejected|rejection|rejections|reject)$/, 'rejected', 'Rejected'],
  [/^(active|pending|inprocess|ongoing|working)$/, 'active', 'In process'],
];
const TYPES = [
  [/^(recruiters?|tls?|team|teams|handling|handled|handles|bdes?|managers?|leads?)$/, 'people', 'who handles it'],
  [/^(requirements?|reqs?|jobs?|openings?|positions?|vacanc(y|ies))$/, 'requirements', 'requirements'],
  [/^(clients?|colleges?|hospitals?|companies|company)$/, 'clients', 'clients'],
  [/^(invoices?|bills?|payments?|agreements?)$/, 'money', 'invoices & agreements'],
  [/^(interviews?)$/, 'events', 'interviews'],
  [/^(offers?)$/, 'events', 'offers'],
];
const DEPTS = [[/^(education|edu|colleges?)$/, 'Education'], [/^(medical|med|hospital|hospitals)$/, 'Medical'], [/^(manufacturing|mfg|nonit|non-it)$/, 'Manufacturing']];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_WORD = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

function periodOf(words) {
  const today = istToday();
  const [ty, tm] = today.split('-').map(Number);
  const used = new Set();
  const joined = words.join(' ');
  const rel = [
    [/\bthis month\b/, () => [ty, tm, 'this month']], [/\blast month\b|\bprevious month\b/, () => (tm === 1 ? [ty - 1, 12, 'last month'] : [ty, tm - 1, 'last month'])],
  ];
  for (const [re, f] of rel) {
    if (re.test(joined)) { const [y, m, w] = f(); return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${lastDay(y, m)}`, said: w, drop: ['this', 'last', 'previous', 'month'] }; }
  }
  if (/\bthis year\b/.test(joined)) return { from: `${ty}-01-01`, to: `${ty}-12-31`, said: `${ty}`, drop: ['this', 'year'] };
  if (/\blast year\b/.test(joined)) return { from: `${ty - 1}-01-01`, to: `${ty - 1}-12-31`, said: `${ty - 1}`, drop: ['last', 'year'] };
  if (/\btoday\b/.test(joined)) return { from: today, to: today, said: 'today', drop: ['today'] };
  let year = null; let month = null;
  words.forEach((w) => {
    if (/^20\d{2}$/.test(w)) { year = Number(w); used.add(w); }
    const m = MONTHS.indexOf(w.slice(0, 3));
    if (m >= 0 && /^[a-z]{3,9}$/.test(w) && (w.length === 3 || MONTH_WORD[m].toLowerCase().startsWith(w))) { month = m + 1; used.add(w); }
  });
  if (!year && !month) return null;
  if (month) {
    const y = year || (month > tm ? ty - 1 : ty);
    return { from: `${y}-${pad(month)}-01`, to: `${y}-${pad(month)}-${lastDay(y, month)}`, said: `${MONTH_WORD[month - 1]} ${y}`, drop: [...used] };
  }
  return { from: `${year}-01-01`, to: `${year}-12-31`, said: `${year}`, drop: [...used] };
}

// SPELLING SLIPS (founder 2026-11-30: "sai kumar nov month joiings" found nothing): a word of 5+ letters that is one letter off (two for 8+
// letters) from a word this search knows reads as that word. Known words and short words are left as typed, so names are not changed.
const VOCAB = ['joined', 'joining', 'joinings', 'joinees', 'dropped', 'dropouts', 'absconded', 'selected', 'selection', 'selections', 'rejected', 'rejection',
  'rejections', 'pending', 'inprocess', 'ongoing', 'recruiters', 'recruiter', 'handling', 'managers', 'requirements', 'requirement', 'openings', 'positions',
  'vacancies', 'clients', 'colleges', 'hospitals', 'companies', 'invoices', 'payments', 'agreements', 'interviews', 'offers',
  'manufacturing', 'january', 'february', 'march', 'april', 'august', 'september', 'october', 'november', 'december', 'profiles', 'candidates', 'month', 'months'];
const VOCAB_SET = new Set(VOCAB);
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function fixSlip(w) {
  if (w.length < 5 || !/^[a-z]+$/.test(w) || VOCAB_SET.has(w) || STOP.has(w)) return w;
  const max = w.length >= 8 ? 2 : 1;
  let best = null; let bestD = max + 1;
  VOCAB.forEach((v) => { const d = editDistance(w, v, max); if (d < bestD) { best = v; bestD = d; } });
  return best || w;
}

// q: the typed text; returns { rest, params, said } - params use the search's own filter names (utils/atsSearch.js filtersOf)
async function read(user, q) {
  const words = String(q || '').toLowerCase().replace(/[?!.,]/g, ' ').split(/\s+/).filter(Boolean).map(fixSlip);
  const out = { rest: q, params: {}, said: [] };
  if (words.length < 2) return out; // one word: an ordinary search
  const drop = new Set();
  const statuses = []; const types = new Set(); let dept = null; const ev = new Set();
  words.forEach((w) => {
    STATUS.forEach(([re, key, word]) => { if (re.test(w) && !statuses.some((s) => s[0] === key)) { statuses.push([key, word]); drop.add(w); } });
    TYPES.forEach(([re, key]) => { if (re.test(w)) { types.add(key); drop.add(w); } });
    DEPTS.forEach(([re, d]) => { if (re.test(w)) { dept = d; drop.add(w); } });
    if (/^(interviews?)$/.test(w)) ev.add(words.some((x) => /^(upcoming|today|tomorrow|next|coming)$/.test(x)) ? 'interview:upcoming' : 'interview:done');
    if (/^offers?$/.test(w)) ev.add('offer:released');
    if (/^(upcoming|coming|next|tomorrow)$/.test(w)) drop.add(w);
  });
  const period = periodOf(words);
  if (period) period.drop.forEach((w) => drop.add(w));
  const meaningful = statuses.length || types.size || dept || period || ev.size;
  if (!meaningful) return out;
  let rest = words.filter((w) => !drop.has(w) && !STOP.has(w));
  // A PERSON'S OR A CLIENT'S NAME among the rest (only next to such words). People first, two words before one (a first name written as two words matches the one-word login),
  // compared on letters only; a client only for a word of 4+ letters (or two words) that is not part of a person's name - "sai" alone
  // named half the colleges ("Sri Sai ...") and emptied the answer (2026-11-30).
  const letters = (v) => String(v || '').toLowerCase().replace(/[^a-z]/g, '');
  const used = new Set();
  const people = []; let client = null;
  const staff = await prisma.user.findMany({ where: { status: 'Active', OR: [{ atsRole: { in: ['RECRUITER', 'TL', 'STL', 'BDE'] } }, { role: { in: ['RECRUITER', 'TL', 'BDE'] } }] }, select: { id: true, name: true, atsRole: true } });
  const staffL = staff.map((u) => ({ ...u, l: letters(u.name), words: String(u.name || '').toLowerCase().split(/[^a-z]+/).filter(Boolean) }));
  const findPeople = (term) => {
    const t = letters(term);
    if (t.length < 3) return [];
    return staffL.filter((u) => u.words.includes(term) || (t.length >= 5 && u.l.includes(t)));
  };
  for (let i2 = 0; i2 < rest.length - 1; i2 += 1) { // two words first
    if (used.has(i2) || used.has(i2 + 1)) continue;
    const hit = findPeople(rest[i2] + rest[i2 + 1]);
    if (hit.length && hit.length <= 5) { people.push(...hit); used.add(i2); used.add(i2 + 1); }
  }
  rest.forEach((w, i2) => {
    if (used.has(i2) || w.length < 4) return;
    const hit = findPeople(w);
    if (hit.length && hit.length <= 5) { people.push(...hit); used.add(i2); }
  });
  if (people.length) out.said.push(`${[...new Set(people.map((u) => u.name))].join(' / ')}'s work`);
  const left = rest.filter((w, i2) => !used.has(i2));
  for (const term of [...left.slice(0, -1).map((w, i2) => `${w} ${left[i2 + 1]}`), ...left.filter((w) => w.length >= 4)]) {
    if (client) break;
    // eslint-disable-next-line no-await-in-loop
    const c = await prisma.client.findFirst({ where: { name: { contains: term } }, select: { name: true } });
    if (c) { client = term; out.said.push(`client “${term}”`); }
  }
  rest = left.filter((w) => !(client && client.split(' ').includes(w)));
  if (statuses.length) { out.params.status = statuses.map((s) => s[0]).join(','); out.said.unshift(statuses.map((s) => s[1]).join(' + ')); }
  if (ev.size) out.params.ev = [...ev].join(',');
  if (statuses.some((s) => ['joined', 'dropped'].includes(s[0])) && !ev.size) out.params.ev = statuses.map((s) => (s[0] === 'joined' ? 'joining:joined' : 'joining:dropped')).filter((x, i, a) => a.indexOf(x) === i).join(',');
  if (client) out.params.client = client;
  // A TEAM LEAD'S NAME MEANS THEIR TEAM'S WORK (founder 2026-12-01: "keerthana team joinings" found nothing - only jobs naming her as
  // TL and profiles in her own name counted): the one TL of a department reads as that department; a TL who shares a department
  // (Education's two) reads as their team's recruiters (utils/identity.js atsTeamUserIds) and the jobs they lead.
  let ownerIds = [...new Set(people.map((u) => u.id))];
  for (const u of people.filter((x) => ['TL', 'STL'].includes(String(x.atsRole || '').toUpperCase()))) {
    // Education has two teams (Team A / Team B by seat): there a TL's name is their own team, never the whole department
    // the departments of the jobs this TL leads, as stored ("Medical" for the Medical TL, "Non IT Medical" + "Manufacturing" for the
    // MFG TL - the founder keeps the MFG team's medical jobs as Non IT Medical); Education is never one of them (two teams)
    // eslint-disable-next-line no-await-in-loop
    const depts = (await prisma.requirement.groupBy({ by: ['department'], where: { tlId: u.id, department: { not: null } } }).catch(() => []))
      .map((g) => g.department).filter((d) => d && !/^edu/i.test(String(d)));
    if (depts.length && !dept) {
      dept = depts.join(',');
      ownerIds = ownerIds.filter((id) => id !== u.id);
      out.said = out.said.map((w) => w.replace(`${u.name}'s work`, `${u.name}'s team`));
    } else {
      // eslint-disable-next-line no-await-in-loop, global-require
      const team = await require('./identity').resolveIdentity(u.id).then((i) => i.atsTeamUserIds || []).catch(() => []);
      ownerIds = [...new Set([...ownerIds, ...team])];
      out.said = out.said.map((w) => w.replace(`${u.name}'s work`, `${u.name}'s team`));
    }
  }
  if (ownerIds.length) out.params.owner = ownerIds.join(',');
  out.named = [...new Set(people.map((u) => u.id))]; // the people named themselves (their own row in the results, atsSearch.js peopleGroup)
  if (dept) { out.params.dept = dept; out.said.push(dept.split(',').join(' + ')); }
  if (period) {
    out.params.from = period.from; out.params.to = period.to; out.said.push(period.said);
    if (statuses.some((s) => ['joined', 'dropped'].includes(s[0]))) out.params.dateOn = 'joining';
  }
  // which groups: what was asked; "vcare recruiters" = the client (with who handles it) and the people
  // "keerthana TEAM joinings": with a team lead named, "team" is their team, not a request to list people
  if (people.some((x) => ['TL', 'STL'].includes(String(x.atsRole || '').toUpperCase())) && words.some((w) => /^teams?$/.test(w)) && !words.some((w) => /^(recruiters?|tls?|handling|handled|handles|bdes?|managers?|leads?)$/.test(w))) types.delete('people');
  // "all recruiters november month joinings", "education team november joinings" (founder 2026-12-02: 0 results): with a result asked
  // for (joined / selected / interviews / offers ...), "recruiters / team / TL / BDE" say whose work it is - the joinings are the answer,
  // not a list of people
  if (statuses.length || ev.size) { types.delete('people'); if (types.size) { types.add('candidates'); types.add('events'); } }
  let type = [...types];
  if (!type.length && (statuses.length || ev.size)) type = ['candidates', 'events'];
  if (type.includes('people') && client) type = ['clients', 'people'];
  if (type.length) out.params.type = [...new Set(type)].join(',');
  // agreements and invoices are one group; the word says which one
  if (words.some((w) => /^agreements?$/.test(w)) && !words.some((w) => /^(invoices?|bills?|payments?)$/.test(w))) out.params.moneyKind = 'agreement';
  else if (words.some((w) => /^(invoices?|bills?|payments?)$/.test(w)) && !words.some((w) => /^agreements?$/.test(w))) out.params.moneyKind = 'invoice';
  out.rest = rest.join(' ');
  return out;
}

module.exports = { read, periodOf, fixSlip };
