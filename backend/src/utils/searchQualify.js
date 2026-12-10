// ---------------------------------------------------------------------------
// THE SEARCH UNDERSTANDS QUALIFICATION AND EXPERIENCE (founder 2026-12-10, note 10: "ey filter, ey keyword pattukoni search chesina mottham info
// raavali - freshers, M.Tech qualification ani search chesthey, dhaani related clients, requirements, candidates, antha kanipinchali").
//
// "freshers", "experienced", "5+ years", "immediate joiners", "M.Tech" / "Mtech" / "M Tech" (one qualification, every spelling) are not names, so the
// ordinary word match found the wrong people or nobody. read(text) takes those words out and says what they mean; utils/atsSearch.js then lists
//   candidates     the people whose profile says so (all of the words together)
//   requirements   the ones asking for it, then the ones those people are on
//   clients        the clients of those requirements
// always inside the login's own scope.
//
//   read(text)                 { rest, quals: [{ key, label, kind }], any }   rest = the words left, searched as before
//   peopleIds(quals)           ids of every candidate that fits (one list for every login; the search scopes it)
//   asks(requirement, quals)   true when the requirement itself asks for it
// ---------------------------------------------------------------------------
const prisma = require('../db');

// [label, what a person types / what a profile says]. Longer names first: "B.Sc Nursing" is not "B.Sc". loose = the bare letters are also a name or a
// word ("Md Irfan", "ms"): those read as a qualification only when written with dots, alone, or next to a word like "qualification" / "doctors".
const S = '[.\\s-]{0,2}';
const q = (label, src, opts = {}) => ({ label, re: new RegExp(`(?<![a-z0-9])(?:${src})(?![a-z0-9])`, 'i'), ...opts });
const QUALS = [
  q('M.Sc Nursing', `m${S}sc${S}\\(?nursing\\)?`), q('B.Sc Nursing', `b${S}sc${S}\\(?nursing\\)?|bsc${S}n`),
  q('M.Tech', `m${S}tech|master of technology`), q('B.Tech', `b${S}tech|bachelor of technology`),
  q('MBBS', `m${S}b${S}b${S}s`), q('BHMS', 'bhms'), q('BAMS', 'bams'), q('BDS', 'bds'), q('MDS', 'mds'), q('DrNB', 'dr\\.?\\s?nb'), q('DNB', 'dnb|d\\.n\\.b'),
  q('M.Ch', 'm\\.?\\s?ch'), q('MD', 'md|m\\.d', { loose: /m\.d/i }), q('MS', 'ms|m\\.s', { loose: /m\.s/i }), q('DM', 'dm|d\\.m', { loose: /d\.m/i }),
  q('Pharm.D', `pharm${S}d|doctor of pharmacy`), q('M.Pharm', `m${S}pharm(?:acy)?`), q('B.Pharm', `b${S}pharm(?:acy)?`), q('D.Pharm', `d${S}pharm(?:acy)?`),
  q('GNM', 'd?gnm|g\\.n\\.m'), q('ANM', 'anm|a\\.n\\.m'), q('DMLT', 'dmlt'), q('BMLT', 'bmlt'), q('BPT', 'bpt'), q('MPT', 'mpt'),
  q('Ph.D', `ph${S}d|doctorate`), q('M.Phil', `m${S}phil`), q('MBA', 'mba|m\\.b\\.a|master of business administration'), q('PGDM', 'pgdm'),
  q('MCA', 'mca|m\\.c\\.a'), q('BCA', 'bca|b\\.c\\.a'), q('BBA', 'bba|b\\.b\\.a'), q('M.Com', 'm\\.?\\s?com'), q('B.Com', 'b\\.?\\s?com'),
  q('M.Sc', `m${S}sc`), q('B.Sc', `b${S}sc`), q('M.Ed', 'm\\.\\s?ed'), q('B.Ed', 'b\\.\\s?ed|bed'), q('D.Ed', 'd\\.\\s?ed'),
  q('M.E', 'm\\.\\s?e\\.?|master of engineering'), q('B.E', 'b\\.\\s?e\\.?|bachelor of engineering'), q('LLB', 'llb|l\\.l\\.b'), q('LLM', 'llm|l\\.l\\.m'),
  q('ITI', 'iti|i\\.t\\.i'), q('Polytechnic', 'polytechnic'), q('Diploma', 'diploma'), q('Intermediate', 'intermediate|12th'), q('SSC / 10th', 'ssc|10th'),
];
// words that only say "I mean a qualification", and plain filler
const HELPER = /\b(qualifications?|qualified|degrees?|holders?|doctors?)\b/i;
const FILLER = /\b(qualifications?|qualified|degrees?|holders?|related|having|with|and|or|the|of|in|for|all|list|show|me|whose|who|are|is|candidates?|profiles?|people|persons?)\b/gi;

function read(textIn) {
  let t = ` ${String(textIn || '').replace(/\s+/g, ' ').trim()} `;
  const quals = [];
  const whole = t.trim().toLowerCase();
  const helped = HELPER.test(t);
  const take = (re, make) => {
    const m = t.match(re); if (!m) return;
    const it = make(m); if (!it) return;
    quals.push(it); t = t.replace(m[0], ' ');
  };
  take(/\bfreshers?\b/i, () => ({ kind: 'fresher', key: 'fresher', label: 'Freshers' }));
  take(/\bimmediate(?:ly)?(?:\s+join(?:ers?|ing|ings))?\b/i, () => ({ kind: 'immediate', key: 'immediate', label: 'Immediate joiners' }));
  // "5+ years", "3 to 5 yrs", "2 years experience" (never "2026 year": at most 2 digits)
  take(/(?<!\d)(\d{1,2})\s*(?:(\+)|(?:-|to)\s*(\d{1,2}))?\s*(?:years?|yrs?)(?:\s+(?:of\s+)?(?:experienced?|exp))?\b/i, (m) => {
    const min = Number(m[1]); const max = m[3] ? Number(m[3]) : (m[2] ? null : min + 0.99);
    return { kind: 'years', key: 'years', min, max, label: `${min}${m[3] ? ` to ${m[3]}` : (m[2] ? '+' : '')} years' experience` };
  });
  take(/\bexperienced\b/i, () => (quals.some((x) => x.kind === 'fresher') ? null : { kind: 'experienced', key: 'experienced', label: 'Experienced' }));
  QUALS.forEach((one) => {
    const m = t.match(one.re);
    if (m && (!one.loose || one.loose.test(m[0]) || helped || quals.some((x) => x.kind === 'qual') || /^(?:md|ms|dm)(?:[\s,/]+(?:md|ms|dm))*$/.test(whole) || whole === m[0].trim().toLowerCase())) {
      quals.push({ kind: 'qual', key: one.label, label: one.label, re: one.re });
      t = t.replace(m[0], ' ');
    }
  });
  if (!quals.length) return { rest: String(textIn || '').trim(), quals: [], any: false };
  const any = /\bor\b|\//i.test(String(textIn));
  const rest = t.replace(FILLER, ' ').replace(/[,;/|()+&]+/g, ' ').replace(/(^|\s)[.'-]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
  return { rest, quals, any };
}

// every profile's qualification and experience, kept a minute
let cache = null; let at = 0; let loading = null;
async function profiles() {
  if (cache && Date.now() - at < 60000) return cache;
  if (!loading) {
    loading = prisma.candidate.findMany({ select: { id: true, education: true, specialization: true, superSpecialization: true, experienceYears: true, currentDesignation: true, noticePeriod: true } })
      .then((rows) => { cache = rows; at = Date.now(); return rows; }).finally(() => { loading = null; });
  }
  return loading;
}
function fits(c, x) {
  if (x.kind === 'qual') return x.re.test(`${c.education || ''} | ${c.specialization || ''} | ${c.superSpecialization || ''}`);
  const yrs = c.experienceYears;
  if (x.kind === 'fresher') return yrs === 0 || (yrs === null && /fresher/i.test(c.currentDesignation || ''));
  if (x.kind === 'experienced') return yrs > 0;
  if (x.kind === 'years') return yrs !== null && yrs >= x.min && (x.max === null || yrs <= x.max);
  if (x.kind === 'immediate') return /^\s*immedia/i.test(c.noticePeriod || '') || /^\s*0\s*(days?)?\s*$/i.test(c.noticePeriod || '');
  return false;
}
// several qualifications typed with "or" / "/" = any of them; everything else = all together
const together = (quals, any, test) => {
  const ql = quals.filter((x) => x.kind === 'qual'); const rest = quals.filter((x) => x.kind !== 'qual');
  return rest.every(test) && (!ql.length || (any ? ql.some(test) : ql.every(test)));
};
async function peopleIds(quals, any = false) {
  const rows = await profiles();
  return rows.filter((c) => together(quals, any, (x) => fits(c, x))).map((c) => c.id);
}

// does the REQUIREMENT ask for it? its Qualification field, its title and the Qualification line of its details ("Any Degree" is the form's default,
// not an ask). Immediate joiners is about a person only, so it never decides a requirement.
function asks(r, quals, any = false) {
  const said = quals.filter((x) => x.kind !== 'immediate');
  if (!said.length) return false;
  const desc = String(r.description || '');
  const lines = (desc.match(/qualifications?\s*[:-][^\n]*/gi) || []).join(' ');
  const edu = /^any degree$/i.test(String(r.education || '').trim()) ? '' : String(r.education || '');
  return together(said, any, (x) => {
    if (x.kind === 'qual') return x.re.test(`${edu} | ${r.title || ''} | ${lines}`);
    const exp = String(r.experience || '');
    if (x.kind === 'fresher') return /fresher/i.test(`${exp} ${desc.replace(/freshers eligible: no|no freshers/gi, '')} ${r.title || ''}`) || /^\s*0\b/.test(exp);
    const line = (desc.match(/\b(?:experience|exp)\b[^\n]{0,60}/gi) || []).join(' ');
    const m = exp.match(/(\d{1,2})(?:\s*(?:-|to)\s*(\d{1,2}))?/) || line.match(/(\d{1,2})(?:\s*(?:-|to)\s*(\d{1,2}))?\s*\+?\s*(?:years?|yrs?)/i);
    if (!m) return false;
    const lo = Number(m[1]); const hi = m[2] ? Number(m[2]) : 99;
    if (x.kind === 'experienced') return lo > 0;
    return lo <= (x.max === null ? 99 : x.max) && hi >= x.min;
  });
}

module.exports = { read, peopleIds, asks, QUALS };
