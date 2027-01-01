// ---------------------------------------------------------------------------
// FESTIVAL GREETINGS: the celebration card staff see after they sign in (utils of the New Year welcome, now for every festival).
//
// Founder 2026-12-31: "anni festivals ki elaney celebrations ki ravali, any festival like mother day and father day and republic day and
// sankranthiki kuda, lene okka theam tho anni festivals tho ravali". ONE look for all of them (frontend components/FestiveWelcome.jsx:
// the blasts, sparkles, confetti and card of the New Year greeting); only the name, the wish line and one emoji change.
//
// WHICH DAY:
//  * A festival that moves with the moon (Ugadi, Holi, Ramzan, Dasara, Diwali, Vinayaka Chavithi ...) has NO date in code: its days are the
//    company HOLIDAY LIST (Leave & Holidays), matched by the holiday's name. Not on the list = no greeting (the screen says so).
//  * A fixed day (Republic Day 26 Jan, Independence Day 15 Aug, Christmas 25 Dec, New Year 1 Jan ...) uses the holiday list when the list
//    has it, else its own date, so it comes every year without anybody adding it.
//  * Mother's Day (2nd Sunday of May) and Father's Day (3rd Sunday of June) are worked out from the calendar.
//  * Any other holiday on the list typed Festival / National Holiday gets a plain "Happy <its name>" of its own.
//  * The greeting shows on the festival day. With "Advance" on (default, as New Year was), it also shows on the LAST WORKING DAY BEFORE it
//    as "Advance Happy ...", because staff are off on a holiday and would never see it.
//  * Indian date (UTC+5:30). Off by itself the day after.
//
// SWITCHES (Employee Services > Announcements > Festival greetings, HR and the Super Admin): each festival on / off and its wish line;
// kept in AppSetting 'festive.greetings' (no new table). Defaults: festivals the founder expects are ON, the awareness days are OFF.
//
// NEW YEAR ONLY has the golden envelope (founder 2026-12-31 / 2027-01-01: "New Year only"): on 1 Jan the card carries look 'envelope' plus the founder's
// letter, and the screen opens the envelope -> card -> fireworks (frontend components/EnvelopeGreeting.jsx, live since 1 Jan 2027). The advance day (31 Dec)
// and every other festival carry no look: the common classic card. Nothing in this file is sent to anybody.
//
// Pure functions first (tested without a server: scripts/festivals-test.js), database reading last. Nothing here sends anything to anybody.
// ---------------------------------------------------------------------------
const DAY_MS = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (d, n) => iso(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS);
const validDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && iso(Date.parse(`${s}T00:00:00Z`)) === s;
// the Indian date of a moment
const istDay = (now = Date.now()) => iso(now + 330 * 60000);

// the n-th weekday (0 = Sunday) of a month (1-12): "2nd Sunday of May"
function nthWeekday(year, month, weekday, n) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const day = 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Emoji: only old, common ones (Windows 10 shows no flag emoji and no new ones, so no flags).
// match = a pattern for the holiday's NAME on the holiday list; fixed = 'MM-DD'; rule = [month, weekday, n]; badge 'year' = the year goes in the badge.
// ORDER MATTERS: a holiday belongs to the first entry that matches its name (Bakrid before Ramzan, and so on).
const E = (id, name, emoji, greeting, wish, more = {}) => Object.freeze({ id, name, emoji, greeting, wish, on: true, match: null, fixed: null, rule: null, look: null, letter: null, ...more });

// The founder's New Year letter, word for word ({year} is filled here; {org} = the company and {family} = what we call the staff, filled on the screen:
// "TeamLink Consultants" / "TeamLink Family" in TeamLink's own copy, the company's own name in a separate company's copy). If HR edits New Year's wish
// the card uses the common letter below with their wish instead.
const NEWYEAR_LETTER = Object.freeze({
  dear: 'Dear {family},',
  body: Object.freeze([
    'As we welcome {year}, {org} wishes all our employees a year filled with happiness, good health, new opportunities and remarkable achievements.',
    'Thank you for your dedication, teamwork and valuable contributions throughout the year.',
    'May this New Year bring greater success, growth and countless reasons to celebrate!',
  ]),
  tagline: 'Together We Grow, Together We Succeed!',
  signoff: 'With Best Wishes,',
  signer: '{org} ❤️',
});
const CATALOGUE = Object.freeze([
  E('newyear', 'New Year', '🎆', 'Happy New Year', 'Wishing you and your family a happy, healthy and successful {year}', { match: /new\s*year/i, fixed: '01-01', badge: 'year', look: 'envelope', letter: NEWYEAR_LETTER }),
  E('sankranti', 'Sankranti', '🌾', 'Happy Sankranti', 'Wishing you and your family a joyful and prosperous Sankranti', { match: /sankrant|bhogi|kanuma|pongal/i }),
  E('republic', 'Republic Day', '🎖️', 'Happy Republic Day', 'Wishing you a very proud and happy Republic Day', { match: /republic/i, fixed: '01-26' }),
  E('independence', 'Independence Day', '🎇', 'Happy Independence Day', 'Wishing you a very proud and happy Independence Day', { match: /independence/i, fixed: '08-15' }),
  E('gandhi', 'Gandhi Jayanti', '🕊️', 'Happy Gandhi Jayanti', 'Wishing you a peaceful and thoughtful Gandhi Jayanti', { match: /gandhi/i, fixed: '10-02' }),
  E('christmas', 'Christmas', '🎄', 'Merry Christmas', 'Wishing you and your family a joyful and peaceful Christmas', { match: /christmas|x-?mas/i, fixed: '12-25' }),
  E('mayday', 'May Day', '🛠️', 'Happy May Day', 'Wishing you a happy May Day and thanking you for all your hard work', { match: /\bmay\s*day\b|labou?r\s*day/i, fixed: '05-01' }),
  E('telangana', 'Telangana Formation Day', '🎉', 'Happy Telangana Formation Day', 'Wishing you a proud and happy Telangana Formation Day', { match: /telangana.*(formation|foundation|avatar|day)/i, fixed: '06-02' }),
  E('holi', 'Holi', '🎨', 'Happy Holi', 'Wishing you and your family a colourful and joyful Holi', { match: /\bholi\b|dol\s*(yatra|purnima)|dolotsav/i }),
  E('ugadi', 'Ugadi', '🥭', 'Happy Ugadi', 'Wishing you and your family a happy and prosperous Ugadi', { match: /ugadi|yugadi|gudi\s*padwa/i }),
  E('bakrid', 'Bakrid', '🌙', 'Bakrid Mubarak', 'Wishing you and your family a blessed and happy Bakrid', { match: /bakr|eid[\s-]*(ul|al|e)[\s-]*(adha|azha|zuha)|(^|\W)id[\s-]*(ul|al)[\s-]*(adha|azha)/i }),
  E('ramzan', 'Ramzan (Eid)', '🌙', 'Eid Mubarak', 'Wishing you and your family a blessed and joyful Eid', { match: /ramzan|ramadan|ramazan|(eid|id)[\s-]*(ul|al)[\s-]*fitr/i }),
  E('vinayaka', 'Vinayaka Chavithi', '🐘', 'Happy Vinayaka Chavithi', 'Wishing you and your family a happy and blessed Vinayaka Chavithi', { match: /vinayak|ganesh|ganapati|chaturthi|chavithi/i }),
  E('dasara', 'Dasara', '🏹', 'Happy Dasara', 'Wishing you and your family a victorious and joyful Dasara', { match: /dasara|dussehra|dusshera|dasera|vijaya\s*dashami|vijayadashami/i }),
  E('diwali', 'Diwali', '🕯️', 'Happy Diwali', 'Wishing you and your family a bright, happy and prosperous Diwali', { match: /diwali|deepavali|dipavali|deepawali/i }),
  E('mothers', "Mother's Day", '🌷', "Happy Mother's Day", 'Wishing every mother, and everyone who loves one, a day full of love and thanks', { rule: [5, 0, 2] }),
  E('fathers', "Father's Day", '👔', "Happy Father's Day", 'Wishing every father, and everyone who has one, a day full of respect and happiness', { rule: [6, 0, 3] }),
  // quiet days and awareness days: OFF until HR or the Super Admin switches them on
  E('goodfriday', 'Good Friday', '🕊️', 'Good Friday', 'Wishing you a peaceful and blessed Good Friday', { on: false, match: /good\s*friday/i }),
  E('muharram', 'Muharram', '🌙', 'Muharram', 'Wishing you peace and reflection on Muharram', { on: false, match: /muharram|moharram/i }),
  E('womens', "Women's Day", '🌸', "Happy Women's Day", 'Thank you to every woman who makes this team stronger', { on: false, match: /women'?s?\s*day/i, fixed: '03-08' }),
  E('teachers', "Teachers' Day", '📚', "Happy Teachers' Day", 'Thank you to everyone who teaches and guides us', { on: false, match: /teachers?'?s?\s*day/i, fixed: '09-05' }),
  E('children', "Children's Day", '🎈', "Happy Children's Day", 'Wishing every child, and the child in all of us, a happy day', { on: false, match: /child(ren)?'?s?\s*day/i, fixed: '11-14' }),
]);
const BY_ID = new Map(CATALOGUE.map((f) => [f.id, f]));

// A holiday that is not any entry above is greeted with its own name when it is a festival or a national day (never Company / Optional / Restricted).
const GENERIC_TYPES = ['Festival', 'National Holiday'];
const GENERIC_EMOJI = '🎉';
const cleanName = (n) => String(n || '').replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
const slug = (n) => cleanName(n).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const MAX_WISH = 200;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ORDINAL = ['', '1st', '2nd', '3rd', '4th'];
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// The wish for the card. {year} is the year of the festival day. "in advance" is added for the advance day.
function wishText(text, year, advance) {
  let t = String(text || '').replace(/\{year\}/g, year).trim();
  if (advance) t = `${t.replace(/[\s.!,;:]+$/, '')} in advance`;
  return t;
}
const cleanWish = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_WISH);

function readSettings(raw) {
  let v = raw;
  if (typeof raw === 'string') { try { v = JSON.parse(raw); } catch { v = null; } }
  v = v && typeof v === 'object' ? v : {};
  return {
    advance: v.advance !== false, // on unless switched off
    switch: v.switch && typeof v.switch === 'object' ? v.switch : {},
    wishes: v.wishes && typeof v.wishes === 'object' ? v.wishes : {},
  };
}

// The festivals of ONE year, with their days. rows = the holiday list ({ name, date, type }); settings = readSettings().
function festivalsOf(year, rows, settings = readSettings(null)) {
  const inYear = (rows || []).map((h) => ({ name: String(h.name || ''), type: h.type || '', date: String(h.date || '').slice(0, 10) }))
    .filter((h) => validDay(h.date) && h.date.startsWith(`${year}-`));
  const taken = new Set();
  const out = [];
  const effective = (f, firstDay) => {
    const custom = settings.wishes[f.id];
    const text = custom ? cleanWish(custom) : '';
    return { wish: text || f.wish, edited: !!text, year: firstDay ? firstDay.slice(0, 4) : String(year) };
  };
  CATALOGUE.forEach((f, order) => {
    const listed = f.match ? inYear.filter((h) => f.match.test(h.name) && (CATALOGUE.find((g) => g.match && g.match.test(h.name)) || f).id === f.id) : [];
    listed.forEach((h) => taken.add(h));
    let days = [...new Set(listed.map((h) => h.date))].sort();
    let source = 'list';
    if (!days.length && f.fixed) { days = [`${year}-${f.fixed}`]; source = 'fixed'; }
    if (!days.length && f.rule) { days = [nthWeekday(year, f.rule[0], f.rule[1], f.rule[2])]; source = 'rule'; }
    if (!days.length) source = 'none';
    const sw = settings.switch[f.id];
    const w = effective(f, days[0]);
    out.push({
      id: f.id, name: f.name, emoji: f.emoji, kind: 'festival', look: f.look, letter: f.letter, order, source, days,
      note: source === 'fixed' ? `Every year on ${Number(f.fixed.slice(3))} ${MONTHS[Number(f.fixed.slice(0, 2)) - 1]}` : source === 'rule' ? `${ORDINAL[f.rule[2]]} ${WEEKDAY[f.rule[1]]} of ${MONTHS[f.rule[0] - 1]}` : null,
      defaultOn: f.on, on: typeof sw === 'boolean' ? sw : f.on,
      greeting: f.greeting, defaultWish: f.wish, wish: w.wish, shown: wishText(w.wish, w.year, false), edited: w.edited, year: w.year, yearBadge: f.badge === 'year', badge: f.badge === 'year' ? w.year : f.emoji,
    });
  });
  // the rest of the holiday list: festivals and national days get a greeting of their own
  const rest = new Map();
  inYear.filter((h) => !taken.has(h) && !CATALOGUE.some((f) => f.match && f.match.test(h.name)) && GENERIC_TYPES.includes(h.type)).forEach((h) => {
    const id = `h-${slug(h.name)}`;
    if (id === 'h-') return;
    if (!rest.has(id)) rest.set(id, { name: cleanName(h.name), days: [] });
    rest.get(id).days.push(h.date);
  });
  [...rest.entries()].forEach(([id, r], i) => {
    const days = [...new Set(r.days)].sort();
    const sw = settings.switch[id];
    const defaultWish = `Wishing you and your family a happy ${r.name}`;
    const custom = settings.wishes[id] ? cleanWish(settings.wishes[id]) : '';
    out.push({
      id, name: r.name, emoji: GENERIC_EMOJI, kind: 'holiday', order: 1000 + i, source: 'list', days, note: null,
      defaultOn: true, on: typeof sw === 'boolean' ? sw : true,
      greeting: /^(happy|merry)\b/i.test(r.name) ? r.name : `Happy ${r.name}`, defaultWish, wish: custom || defaultWish, shown: wishText(custom || defaultWish, days[0].slice(0, 4), false), edited: !!custom, year: days[0].slice(0, 4), yearBadge: false, badge: GENERIC_EMOJI,
    });
  });
  // by date; the ones with no date yet at the end
  return out.sort((a, b) => (a.days[0] || '9999').localeCompare(b.days[0] || '9999') || a.order - b.order);
}

// Runs of consecutive days (a two-day Sankranti is one run): the first day of each
function runStarts(days) {
  return [...days].sort().filter((d, i, all) => i === 0 || addDays(all[i - 1], 1) !== d);
}

// The letter on New Year's opened card: the founder's own, or (when HR edited the wish) the common letter with their wish.
const THANKS = 'Thank you for your dedication, teamwork and valuable contributions throughout the year.';
function letterOf(f, year, wish) {
  const title = `🎊 HAPPY NEW YEAR ${year}! 🎊`;
  if (f.letter && !f.edited) {
    return { title, dear: f.letter.dear, body: f.letter.body.map((t) => t.replace(/\{year\}/g, year)), tagline: f.letter.tagline, signoff: f.letter.signoff, signer: f.letter.signer };
  }
  return { title, dear: NEWYEAR_LETTER.dear, body: [`${String(wish || '').replace(/[\s.!,;:]+$/, '')}.`, THANKS], tagline: NEWYEAR_LETTER.tagline, signoff: NEWYEAR_LETTER.signoff, signer: NEWYEAR_LETTER.signer };
}

// What is the card of this festival on this day? Only New Year on 1 Jan itself is an envelope card (look 'envelope' + its letter); every other card is the
// common classic card and has no look.
function cardOf(f, { advance = false, date = f.days[0] } = {}) {
  const year = (date || f.days[0] || '').slice(0, 4) || f.year;
  const greeting = advance ? `Advance ${f.greeting}` : f.greeting;
  const wish = wishText(f.wish, year, advance);
  const card = {
    id: f.id, name: f.name, emoji: f.emoji, advance, date,
    greeting,
    wish,
    badge: f.yearBadge ? year : f.badge, year,
  };
  if (f.look === 'envelope' && !advance) {
    card.look = 'envelope';
    card.theme = 'gold';
    card.envelope = { line1: `${greeting} ${year}`, line2: '{org}' };
    card.message = letterOf(f, year, wish);
  }
  return card;
}

// The one greeting for an Indian day, or null. isWorking(day) says whether staff are in on that day (not a weekly off, not a holiday).
// Festival day first; else (Advance on) the day before a festival's first day that staff are in.
function pick(day, rows, settings, isWorking) {
  if (!validDay(day)) return null;
  const y = Number(day.slice(0, 4));
  const list = [...festivalsOf(y, rows, settings), ...festivalsOf(y + 1, rows, settings)].filter((f) => f.on);
  const today = list.find((f) => f.days.includes(day));
  if (today) return cardOf(today, { advance: false, date: day });
  if (settings.advance === false) return null;
  const lastWorkingBefore = (start) => { for (let d = addDays(start, -1), i = 0; i < 10; d = addDays(d, -1), i += 1) if (isWorking(d)) return d; return null; };
  for (const f of list) {
    for (const start of runStarts(f.days)) {
      if (start > day && start <= addDays(day, 10) && lastWorkingBefore(start) === day) return cardOf(f, { advance: true, date: start });
    }
  }
  return null;
}

// the next festival day from `day` on (for the settings screen: "Next greeting: Sankranti, 14 Jan")
function nextAfter(day, rows, settings) {
  const y = Number(day.slice(0, 4));
  const all = [y, y + 1].flatMap((yy) => festivalsOf(yy, rows, settings)).filter((f) => f.on);
  let best = null;
  all.forEach((f) => f.days.forEach((d) => { if (d >= day && (!best || d < best.date)) best = { id: f.id, name: f.name, emoji: f.emoji, date: d }; }));
  return best;
}

// ----------------------------------------------------------------------------------------------------------------------------------
// DATABASE SIDE
const KEY = 'festive.greetings';
let memo = null; // today's answer for a few seconds, so a morning rush of sign-ins is one reading
const db = () => require('../db'); // eslint-disable-line global-require

async function loadSettings() {
  const row = await db().appSetting.findUnique({ where: { key: KEY } }).catch(() => null);
  return readSettings(row ? row.value : null);
}
async function saveSettings(settings, user) {
  const value = JSON.stringify({ advance: settings.advance !== false, switch: settings.switch, wishes: settings.wishes });
  const who = { updatedById: user ? user.id : null, updatedByName: user ? user.name : null };
  await db().appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value, ...who }, update: { value, ...who } });
  memo = null;
}
// the holiday list from one year to the next after another (so 31 Dec can see 1 Jan)
async function loadRows(fromYear, toYear = fromYear + 1) {
  return db().holiday.findMany({ where: { date: { gte: `${fromYear}-01-01`, lte: `${toYear}-12-31` } }, select: { name: true, date: true, type: true } });
}
// working day = not a weekly off (HrConfig, Sunday unless HR changed it) and not a holiday of the list (Optional ones do not close the office)
async function workingCheck(rows) {
  const { weeklyOffs } = require('./attendanceDays'); // eslint-disable-line global-require
  const offs = weeklyOffs(await db().hrConfig.findFirst().catch(() => null));
  const closed = new Set(rows.filter((h) => h.type !== 'Optional').map((h) => String(h.date).slice(0, 10)));
  return (d) => !offs.has(new Date(`${d}T00:00:00Z`).getUTCDay()) && !closed.has(d);
}

async function welcome(now = Date.now()) {
  const day = istDay(now);
  if (memo && memo.day === day && Date.now() - memo.at < 30000) return memo.value;
  const [settings, rows] = await Promise.all([loadSettings(), loadRows(Number(day.slice(0, 4)))]);
  const value = pick(day, rows, settings, await workingCheck(rows));
  memo = { day, at: Date.now(), value };
  return value;
}

// The settings screen: every festival of a year with its days, switch and wish.
async function overview(year, now = Date.now()) {
  const day = istDay(now);
  const y = Number(year) || Number(day.slice(0, 4));
  const t = Number(day.slice(0, 4));
  const [settings, rows] = await Promise.all([loadSettings(), loadRows(Math.min(y, t), Math.max(y, t) + 1)]);
  const festivals = festivalsOf(y, rows, settings).map((f) => ({ ...f, preview: cardOf(f, { advance: false, date: f.days[0] || `${y}-01-01` }) }));
  return { year: y, advance: settings.advance, festivals, next: nextAfter(day, rows, settings), today: day };
}

module.exports = {
  CATALOGUE, BY_ID, MAX_WISH, KEY, istDay, addDays, validDay, nthWeekday, cleanWish, readSettings, festivalsOf, cardOf, pick, nextAfter, wishText,
  loadSettings, saveSettings, loadRows, workingCheck, welcome, overview,
};
