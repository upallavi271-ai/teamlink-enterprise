// A COLLEGE / PROFILE SCREENING SHEET on Interview Calendar > Import: a college
// name, a candidate name and an interview date, with no e-mail, phone or
// requirement code. Whatever such a row needs and is not on file (the college as
// a client, its screening requirement, the candidate, the pipeline row) is made
// here, then the ordinary interview import writes the interview. The preview
// writes nothing; it only says what Confirm will add.
//
// A candidate with no contact is known by name + college (externalRef), so the
// same file twice does not add the same people twice. A name alone is never
// used: two people called Priya are not one person.
const prisma = require('../db');

const SCREENING_TITLE = 'Interview Screening';

function isScreeningRow(d) {
  return !d._candidate && !d._requirement && !!d._candidateName && !!d._client;
}

// "4 Years" -> 4, "6 Months" -> 0.5, "Fresher" -> 0, anything else -> null.
function yearsOf(text) {
  const s = String(text || '').trim().toLowerCase();
  if (!s) return null;
  if (s.startsWith('fresher')) return 0;
  const m = /(\d+(?:\.\d+)?)\s*\+?\s*(month)?/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] ? Math.round((n / 12) * 100) / 100 : n;
}

// THE DEPARTMENT OF A NEW CLIENT (founder 2026-11-28: Education clients are the Education BDE's, Medical the
// Medical BDE's, MFG the MFG BDE's, every client the BDE TL's). Never a default: a hospital imported by the BDE TL
// was filed under Education and showed in the Education logins. In this order:
//   the row's Department column -> the importer's one BDE desk -> the importer's own department ->
//   the name ("... Hospital", "Dental", "Medical" -> Medical; "College", "School", "University" -> Education).
// Nothing found: the row is refused with the reason, so nobody's client lands in another team.
const MEDICAL_NAME = /hospital|medical|dental|clinic|health ?care|nursing home|diagnostic/i;
const EDUCATION_NAME = /college|school|university|polytechnic|academy|vidyalaya|engineering|pharmacy/i;
function departmentForNew(ctx, data, college) {
  const { canonicalDepartment } = require('./bdeDesk'); // eslint-disable-line global-require
  const real = (v) => { const d = canonicalDepartment(v); return d && d !== 'BDE' ? d : null; };
  const named = real(data._department);
  if (named) return { dept: named, from: 'the Department column' };
  const desks = ((ctx.s && ctx.s.bdeDeskDepartments) || []).map(real).filter(Boolean);
  if ([...new Set(desks)].length === 1) return { dept: desks[0], from: 'your BDE desk' };
  const own = real(ctx.s && ctx.s.atsDepartment);
  if (own) return { dept: own, from: 'your department' };
  if (MEDICAL_NAME.test(college)) return { dept: 'Medical', from: 'the name (hospital / medical / dental / clinic)' };
  if (EDUCATION_NAME.test(college)) return { dept: 'Education', from: 'the name (college / school / university)' };
  return null;
}

// FIND WHAT IS ALREADY ON FILE BEFORE ADDING ANYTHING (founder 2026-12-01: a BDE's interview sheet made two colleges again as new clients, four "Interview Screening" requirements and six people who were already in the ATS under a slightly
// different spelling). Words, not spelling: dots, case and "of / and / the" do not count.
const STOP_WORDS = new Set(['of', 'and', 'the', 'for', '&']);
const wordsOf = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !STOP_WORDS.has(w));
// every word of the sheet's name is in the other name, in order (a short college name -> the full one on file; a name -> the same
// name with an initial or a middle name added). One letter matches an initial.
function wordsIn(short, long) {
  const a = wordsOf(short); const b = wordsOf(long);
  if (!a.length || !b.length) return false;
  let j = 0;
  for (const w of a) { // eslint-disable-line no-restricted-syntax
    while (j < b.length && !(b[j] === w || (w.length === 1 && b[j][0] === w) || (b[j].length === 1 && w[0] === b[j]))) j += 1;
    if (j >= b.length) return false;
    j += 1;
  }
  return true;
}
// A SHEET IS TYPED BY HAND (founder 2026-12-22: an interview sheet's results went onto new duplicate people: "Avanthi College" became a
// second client, a name with one letter different became a second person, and the real records stayed "waiting for feedback"). So the
// sheet's words are compared by SOUND, the college by its own words ("college / institute / engineering" say nothing), and the person first
// among the interviews of THAT DAY at that college. When it could be somebody on file but is not sure, the row is refused with the name it
// looks like - never a silent second copy.
const soundKey = (w) => String(w || '').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/([bcdgjkpstz])h/g, '$1').replace(/y/g, 'i').replace(/(.)\1+/g, '$1');
const GENERIC = new Set(['college', 'colleges', 'institute', 'institutes', 'institution', 'institutions', 'engineering', 'engg', 'technology', 'tech', 'university', 'school', 'group', 'autonomous', 'science', 'sciences', 'management']);
const collegeKeys = (s) => wordsOf(s).filter((w) => w.length > 1 && !GENERIC.has(w)).map(soundKey);
// every client on file the sheet's college name can mean
async function clientsLike(college) {
  const rows = await prisma.client.findMany({ where: { status: { not: 'Archived' } }, select: { id: true, name: true } });
  const want = collegeKeys(college);
  return rows.filter((c) => {
    if (wordsIn(college, c.name) || wordsIn(c.name, college)) return true;
    const have = collegeKeys(c.name);
    return want.length > 0 && want.every((w) => have.includes(w));
  });
}

// a person's name: titles and initials do not count; very common names alone do not identify anybody
const TITLES = new Set(['dr', 'mr', 'mrs', 'ms', 'prof']);
const COMMON = new Set(['kumar', 'reddy', 'rao', 'sai', 'sri', 'devi', 'raj', 'babu', 'prasad', 'lakshmi', 'sharma', 'singh', 'venkata', 'naga'].map(soundKey));
const nameKeys = (s) => String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').split(' ').filter((w) => w.length > 1 && !TITLES.has(w)).map(soundKey);
function samePerson(sheet, onFile) {
  const a = nameKeys(sheet); const b = nameKeys(onFile);
  if (!a.length || !b.length || a.every((w) => COMMON.has(w))) return false;
  // one side writes as one word what the other writes as two ("Yuv Raj" = "K. Yuvraj", "Vijaykumar" = "Vijay Kumar Janga")
  const spans = (whole, words) => whole.length >= 5 && words.some((_, i) => words.some((__, j) => j >= i && words.slice(i, j + 1).join('') === whole));
  if (spans(a.join(''), b) || spans(b.join(''), a)) return true;
  return a.every((w) => b.includes(w));
}
// Initials alone never make two names one (2026-12-23: "C.Neelakanta" went to "chandana", "Kolla Kowshik" to "K K Ezhilarasan"):
// at least one whole word, not a title, must be in both.
function sharesWord(x, y) {
  const other = wordsOf(y);
  return wordsOf(x).some((w) => w.length > 1 && !TITLES.has(w) && other.includes(w));
}
function mayBeSamePerson(sheet, onFile) {
  const y = nameKeys(onFile).join('');
  return nameKeys(sheet).some((w) => w.length >= 4 && !COMMON.has(w) && y.includes(w));
}

// A SLIP OF THE PEN (owner 2026-12-23: "correct the small mistakes"): in ONE word of the name a vowel or "h" added, dropped or changed, or two
// letters swapped. A changed consonant is not a slip (Ramesh, Rajesh and Suresh are different people), nor is the last letter (Naveen / Naveena).
const SOFT = new Set(['a', 'e', 'i', 'o', 'u', 'h']);
function oneSlip(a, b) {
  if (a === b || a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1 || a[a.length - 1] !== b[b.length - 1]) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) {
    if (SOFT.has(a[i]) && SOFT.has(b[i]) && a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  return SOFT.has(long[i]) && long.slice(i + 1) === short.slice(i);
}
function slipPerson(sheet, onFile) {
  const a = nameKeys(sheet); const b = nameKeys(onFile);
  if (!a.length || !b.length || a.every((w) => COMMON.has(w))) return false;
  const off = a.filter((w) => !b.includes(w));
  return off.length === 1 && b.some((x) => oneSlip(off[0], x));
}

const APP_PICK = { id: true, candidateId: true, requirementId: true, updatedAt: true, interviewAt: true, interviewRound: true, interviewResult: true, ownerRecruiterId: true, candidate: { select: { name: true, externalRef: true } }, requirement: { select: { reqCode: true, title: true, recruiterId: true, bdeId: true } } };
const madeBySheet = (a) => String(a.candidate.externalRef || '').startsWith('SCR:'); // a copy an earlier sheet made
const onePerEach = (apps) => [...new Map(apps.map((a) => [a.candidateId, a])).values()];
const namesOf = (apps) => [...new Set(apps.map((a) => a.candidate.name))];

// the person already in the ATS that this row means: { app } | { ask: message, near: [applications] } | null (nobody like them)
async function personOnFile(clientIds, name, date, result = null) {
  if (!clientIds.length) return null;
  const at = { requirement: { clientId: { in: clientIds } } };
  const start = date ? new Date(`${date}T00:00:00+05:30`) : null;
  const day = start ? await prisma.application.findMany({
    where: { ...at, interviewAt: { gte: start, lt: new Date(start.getTime() + 86400000) } }, select: APP_PICK, orderBy: { updatedAt: 'desc' },
  }) : [];
  const dmy = String(date || '').split('-').reverse().join('/');
  const same = day.filter((a) => samePerson(name, a.candidate.name));
  const real = same.filter((a) => !madeBySheet(a));
  const people = [...new Set(real.map((a) => a.candidateId))];
  if (people.length === 1) return { app: real[0] };
  if (people.length > 1) return { ask: `"${name}" fits ${people.length} people interviewed on ${dmy} (${namesOf(real).join(', ')})`, near: onePerEach(real) };
  // one slip of the pen, the same college, the same day, and only one such person: that is them. Only where there is no result yet,
  // or the very result this row carries (the same sheet imported again) - never over a different result.
  const open = day.filter((a) => !madeBySheet(a) && (!a.interviewResult || a.interviewResult === result));
  const slips = onePerEach(open.filter((a) => slipPerson(name, a.candidate.name)));
  if (slips.length === 1) return { app: slips[0] };
  // not sure: somebody on that day looks like them and still has no result
  const near = slips.length ? slips : onePerEach(open.filter((a) => mayBeSamePerson(name, a.candidate.name)));
  if (near.length) return { ask: `"${name}" looks like "${namesOf(near).join('" or "')}" (interview on ${dmy})`, near };
  if (same.length) return { app: same[0] };
  // another day: the whole name must be there (spelling by sound), and only one person may fit
  if (!wordsOf(name).length) return null;
  const all = await prisma.application.findMany({ where: at, select: APP_PICK, orderBy: { updatedAt: 'desc' } });
  let hits = all.filter((a) => samePerson(name, a.candidate.name)
    || (sharesWord(name, a.candidate.name) && (wordsIn(name, a.candidate.name) || wordsIn(a.candidate.name, name))));
  if (hits.some((a) => !madeBySheet(a))) hits = hits.filter((a) => !madeBySheet(a));
  if (new Set(hits.map((a) => a.candidateId)).size > 1) return { ask: `"${name}" fits more than one person at this college (${namesOf(hits).join(', ')})`, near: onePerEach(hits) };
  if (!hits.length) {
    const like = onePerEach(all.filter((a) => !madeBySheet(a) && (slipPerson(name, a.candidate.name) || mayBeSamePerson(name, a.candidate.name))));
    return like.length ? { ask: `"${name}" looks like "${namesOf(like).slice(0, 4).join('" or "')}" at this college`, near: like } : null;
  }
  // an interview of another day that already has its result is finished: a sheet never writes over it
  const one = hits[0];
  if (start && one.interviewResult && one.interviewAt) {
    const was = new Date(new Date(one.interviewAt).getTime() + 330 * 60000).toISOString().slice(0, 10);
    if (was !== date) return { ask: `"${name}" already has a result for the interview of ${was.split('-').reverse().join('/')} (${one.candidate.name})`, near: [one] };
  }
  return { app: one };
}

// A row about an interview that already took place (a result, or "done"): its person must be on file already. A list of people still to be seen is not this.
const DONE_STATUS = new Set(['COMPLETED', 'PENDING_FEEDBACK', 'FEEDBACK_SUBMITTED', 'NO_SHOW']);
const isFollowUp = (d) => !!d.interviewResult || DONE_STATUS.has(d.interviewStatus);

// A ROW THAT IS NOT IMPORTED BUT HELD FOR A PERSON TO CORRECT (owner 2026-12-23). The import keeps it (utils/heldRows.js).
function held(reason, near = []) {
  const e = new Error(`${reason} - not imported, listed for correction (Interviews > Feedback)`);
  e.hold = {
    reason,
    near: near.slice(0, 6).map((a) => ({
      applicationId: a.id, name: a.candidate.name, reqCode: (a.requirement && a.requirement.reqCode) || null, title: (a.requirement && a.requirement.title) || null,
      interviewAt: a.interviewAt || null, ownerIds: [a.ownerRecruiterId || (a.requirement && a.requirement.recruiterId), a.requirement && a.requirement.bdeId].filter(Boolean),
    })),
  };
  return e;
}

// Whoever may import interview schedules (the route checks that) may have this
// sheet add what it needs: no separate "add client / job / candidate" right.
async function ensureScreeningRefs({ ctx, data, note, HANDLERS, isDry }) {
  const { ix, user, dry } = ctx;
  if (!data._date) throw new Error('no Interview Date on this row');
  const college = String(data._client).trim();
  const name = String(data._candidateName).trim();
  const title = String(data._requirementTitle || '').trim() || SCREENING_TITLE;
  // 1. the college, as a client
  let clientId = ix.client.get(ix.ckey(college)) || ix.clientByAlias(college);
  const like = await clientsLike(college);

  // 1b. the person already in the ATS at this college: the interview goes on THAT application - no new requirement, no new profile
  // A correction (utils/heldRows.js) says who it is (_pickApp) or that the person is really new (_addNew); no sheet column can set either.
  let found = null;
  if (data._pickApp) {
    const app = await prisma.application.findUnique({ where: { id: data._pickApp }, select: APP_PICK });
    if (!app) throw new Error('that record is not on file any more');
    found = { app };
  } else if (!data._addNew) {
    found = await personOnFile([...new Set([clientId, ...like.map((c) => c.id)].filter((id) => id && !isDry(id)))], name, data._date, data.interviewResult);
    if (found && found.ask) throw held(found.ask, found.near);
    if (!found && isFollowUp(data)) throw held(`"${name}" (${college}) is not in the ATS`);
  }
  if (found && found.app.requirement && found.app.requirement.reqCode) {
    const known = found.app;
    const ref = `ref:EXISTING:${known.candidateId}`;
    ix.candidate.set(ix.norm(ref), known.candidateId);
    ix.requirement.set(ix.norm(known.requirement.reqCode), known.requirementId);
    data._candidate = ref;
    data._requirement = known.requirement.reqCode;
    // the sheet has no round column: it speaks of the interview that is on the application (round 2 or 3 stays round 2 or 3)
    if (data.interviewRound === null || data.interviewRound === undefined) data.interviewRound = known.interviewRound || 1;
    if (known.candidate.name !== name) note(`"${name}" read as "${known.candidate.name}", already in the ATS (${known.requirement.reqCode})`);
    return { planned: false };
  }

  if (!clientId && like.length === 1) { clientId = like[0].id; ix.client.set(ix.ckey(college), clientId); note(`"${college}" read as the client "${like[0].name}"`); }
  if (!clientId && like.length > 1) throw new Error(`"${college}" fits ${like.length} clients (${like.map((c) => c.name).slice(0, 4).join(' / ')}) - write the college name as in the ATS`);
  if (!clientId) {
    const dep = departmentForNew(ctx, data, college);
    if (!dep) throw new Error(`"${college}" is not a client yet and its department is not known: add a Department column (Education, Medical or Manufacturing)`);
    await HANDLERS.client({ data: { name: college, ownerDepartment: dep.dept }, ix, dry });
    clientId = ix.client.get(ix.ckey(college));
    note(`new client "${college}" (${dep.dept}, from ${dep.from})`);
  }

  // 2. its requirement (made once, then reused)
  const reqKey = `${ix.ckey(college)}|${ix.ckey(title)}`;
  if (!ctx.screeningReqs) ctx.screeningReqs = new Map();
  let code = ctx.screeningReqs.get(reqKey);
  if (!code) {
    const onFile = isDry(clientId) ? [] : await prisma.requirement.findMany({ where: { clientId }, select: { id: true, title: true, reqCode: true } });
    const hit = onFile.find((r) => r.reqCode && ix.ckey(r.title) === ix.ckey(title));
    if (hit) code = hit.reqCode;
    else {
      if (dry) {
        code = `NEW:${reqKey}`;
        ix.requirement.set(ix.norm(code), `dry:${reqKey}`);
      } else {
        const client = await prisma.client.findUnique({ where: { id: clientId }, select: { agreementStatus: true, ownerDepartment: true } });
        const bde = ctx.s && /BDE/.test(ctx.s.atsRole || '') ? user.name : null;
        const active = String((client && client.agreementStatus) || '').toUpperCase() === 'ACTIVE';
        await HANDLERS.requirement({
          data: {
            _client: college, title, openings: 1, status: active ? 'OPEN' : 'AGREEMENT_CHECK', _bde: bde,
            department: (client && client.ownerDepartment) || (departmentForNew(ctx, data, college) || {}).dept || null,
          },
          ix, dry: false,
        });
        const id = ix.requirement.get(`t|${ix.ckey(college)}|${ix.norm(title)}`);
        const made = await prisma.requirement.findUnique({ where: { id }, select: { reqCode: true } });
        code = made.reqCode;
        ix.requirement.set(ix.norm(code), id);
      }
      note(`new requirement "${title}" for ${college}`);
    }
    ctx.screeningReqs.set(reqKey, code);
  }

  // 3. the candidate
  const externalRef = `SCR:${ix.ckey(college)}:${ix.ckey(name)}`;
  const ref = `ref:${externalRef}`;
  let candidateId = ix.candidate.get(ix.norm(ref));
  if (!candidateId) {
    if (dry) candidateId = `dry:${ref}`;
    else {
      const row = await prisma.candidate.create({
        data: {
          name, externalRef, source: null, institute: college,
          education: data._qualification || null, specialization: data._branch || null,
          experienceYears: yearsOf(data._candidateExperience),
          location: data._presentLocation || null, currentSalary: data._presentSalary || null,
          expectedSalary: data._expectedSalary || null, noticePeriod: data._noticePeriod || null,
        },
      });
      await require('./candidateDates').mark(row.id, 'unknown', { byName: user.name || null, via: 'interview import' }); // eslint-disable-line global-require
      candidateId = row.id;
    }
    ix.candidate.set(ix.norm(ref), candidateId);
    note(`new candidate "${name}"`);
  }

  // 4. on that requirement's pipeline
  const requirementId = ix.requirement.get(ix.norm(code));
  const onIt = isDry(candidateId) || isDry(requirementId) ? 0
    : await prisma.application.count({ where: { candidateId, requirementId } });
  if (!onIt && !ix.appKeys.has(`${candidateId}|${requirementId}`)) {
    await HANDLERS.application({
      data: { _candidate: ref, _requirement: code, stage: 'INTERVIEW_SCHEDULED' },
      ix, dry, note, actor: user,
    });
    ix.appKeys.add(`${candidateId}|${requirementId}`);
  }

  data._candidate = ref;
  data._requirement = code;
  // planned = the application exists only in the preview: there is nothing to compare with yet
  return { planned: dry && !onIt };
}

module.exports = { isScreeningRow, ensureScreeningRefs, yearsOf, departmentForNew };
