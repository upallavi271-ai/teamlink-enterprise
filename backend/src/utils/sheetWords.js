// ---------------------------------------------------------------------------
// WHAT THE OLD SHEET SAID (user 2026-12-30: "from old sheets ani bracket lo petti malli reason kuda fill cheyu import cheysina data nuchi ...
// aa sheets lo date em unte adhi undali"). The sheet imports kept each row's words on the application's follow-up note; this reads the reason
// and the sheet's own date back from it for the "What happened" column. Read only: nothing is written.
// ---------------------------------------------------------------------------
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const two = (n) => String(n).padStart(2, '0');

// '2026-07-30', '29-Aug-26', '29 August 2026' -> '2026-07-30'; anything else -> null (never guessed)
function isoDay(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[-\s]+([A-Za-z]{3})[A-Za-z]*[-\s]+(\d{4}|\d{2})\b/);
  const month = m && MONTHS[m[2].toLowerCase()];
  return month ? `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${two(month)}-${two(m[1])}` : null;
}

// "Label: value", one per cell
function fields(text) {
  const f = {};
  text.split('\n').forEach((l) => {
    const m = l.match(/^([A-Za-z][A-Za-z .'&/-]{1,30}):\s*(.+)$/);
    if (m && m[2].trim()) f[m[1].toLowerCase()] = m[2].trim();
  });
  return f;
}
// a date left in a words cell ("Fri Oct 30 2026 00:00:00 GMT+0530 ...") or a blank mark is not a reason
const isWords = (v) => !!v && !/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) [A-Z][a-z]{2} \d{2} \d{4}/.test(v) && !/^(nil|na|n\/a|-+)$/i.test(v);
const short = (t) => (t.length > 220 ? `${t.slice(0, 217).trimEnd()}...` : t);
const out = (day, status, lines) => {
  const st = isWords(status) ? short(status) : '';
  // a remark that only repeats the status ("Not Attended" / "Not Attended") is said once
  const said = [...new Set(lines.filter(isWords).map(short))].filter((t) => t.toLowerCase() !== st.toLowerCase());
  return day || st || said.length ? { day: day || null, status: st, lines: said } : null;
};

// one follow-up note -> { day, status, lines }, or null when the note is not from a sheet
function read(notes) {
  const n = String(notes || '').replace(/\r/g, '');
  // the Education interview tracker: dated entries, each with what was written that day; the latest entry is shown
  if (/^Imported from the Education interview tracker/.test(n)) {
    const entries = [];
    let cur = null;
    n.split('\n').forEach((l) => {
      const head = l.match(/^(\d{4}-\d{2}-\d{2}) .+ - (.+)$/);
      if (head) { cur = { day: head[1], status: head[2].trim(), lines: [] }; entries.push(cur); return; }
      if (!l.trim()) { cur = null; return; }
      if (cur) cur.lines.push(l.trim());
    });
    const last = entries.sort((a, b) => a.day.localeCompare(b.day))[entries.length - 1];
    const f = fields(n);
    return out((last && last.day) || isoDay(f.interview), f['status in the sheet'] || (last && last.status), last ? [...new Set(last.lines)].slice(-3) : []);
  }
  // the interview / team / selected-candidates sheets
  if (/^College:/.test(n) && /^From: /m.test(n)) {
    const f = fields(n);
    return out(isoDay(f['interview date'] || f.date), f.result || f.status || f['team sheet'] || f["college's word"], [f.remarks, f['follow-up'], f.note]);
  }
  // the joinings sheets ("every cell of the row")
  if (/----- every cell of the row -----/.test(n)) {
    const f = fields(n.split('----- how it was read -----')[0]);
    return out(isoDay(f['interview date'] || f['joined date']), f.status, [f.remarks, f.reason]);
  }
  return null;
}

const OLD = 'From the old sheets';
// a row whose own source says it never was in a sheet, though its day is a day many rows were made together
const NOT_SHEET = /job portal|own search|ats match/i;

// adds row.sheet = { day, status, lines } to the rows that have sheet words, and puts the right words on rows that are not from a sheet
async function apply(rows) {
  const list = (rows || []).filter((r) => r && r.id && Array.isArray(r.track));
  if (!list.length) return rows;
  const prisma = require('../db'); // eslint-disable-line global-require
  const ids = [...new Set(list.map((r) => r.id))];
  const notes = new Map();
  const source = new Map();
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const [fus, apps] = await Promise.all([ // eslint-disable-line no-await-in-loop
      prisma.applicationFollowUp.findMany({ where: { applicationId: { in: part }, notes: { not: null } }, select: { applicationId: true, notes: true }, orderBy: { createdAt: 'asc' } }),
      prisma.application.findMany({ where: { id: { in: part } }, select: { id: true, source: true } }),
    ]);
    fus.forEach((f) => { if (!notes.has(f.applicationId)) { const s = read(f.notes); if (s) notes.set(f.applicationId, s); } });
    apps.forEach((a) => source.set(a.id, a.source || ''));
  }
  list.forEach((r) => {
    const said = notes.get(r.id);
    if (said) {
      r.sheet = said;
      r.track = r.track.filter(([k]) => k !== OLD); // said once, in brackets under the sheet's words
    } else if (NOT_SHEET.test(source.get(r.id) || '')) {
      r.track = r.track.map((t) => (t[0] === OLD ? [`Came from: ${source.get(r.id)}`, ''] : t));
    }
  });
  return rows;
}

module.exports = { apply, read, isoDay };
