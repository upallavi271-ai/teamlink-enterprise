// ---------------------------------------------------------------------------
// AN OLD IMPORT, OPENED AGAIN (user, 2027-01-02: "already import cheysina files kanipinchela cheyu").
//
// Before 2 Jan 2027 the server kept a file's name, not the file. What it did keep is what the import WROTE, so the sheet is made again from that:
//   b-...    an ATS import: utils/importBatch.js lists every record it added or updated
//   fib...   a follow-up sheet: its rows are still in FollowUpImportBatch, as they were written
//   df-...   a sheet of came-on dates: CandidateDateFix has the old and the new date
//   cl_...   a call sheet: the list itself
//   fl-...   a college's / one person's follow-up lines: the lines carry the file's name
//
// It is not the original file: rows that were duplicates or errors were never written, and a record shows what it says today. The screen says so.
// THE SAME RULES AS EVERY SCREEN: only the person who imported (or an Admin) may open it, a record outside their area today is left out and counted
// (utils/scope.js), and contact / pay are cut for a login that may not see them (utils/clientRedact.js).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const store = require('./atsIoStore');
const scope = require('./scope');
const { privacyFlagsFor, sanitizeAts, redactClientFor } = require('./clientRedact');
const { stageLabel, requirementStatusUser, agreementStatusLabel } = require('./atsVocab');
const AP = require('./agreementPrivacy');

const isAdminLike = (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].some((r) => [u.role, u.atsRole].includes(r));
const json = (v) => { try { return JSON.parse(v || '{}') || {}; } catch { return {}; } };
const uniq = (a) => [...new Set(a.filter(Boolean))];
const ist = (v, time) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  const s = new Date(d.getTime() + 5.5 * 3600000).toISOString();
  return `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}${time ? ` ${s.slice(11, 16)}` : ''}`;
};
// SQLite takes a limited number of values in one question
async function inParts(ids, ask) {
  const out = [];
  for (let i = 0; i < ids.length; i += 400) out.push(...await ask(ids.slice(i, i + 400))); // eslint-disable-line no-await-in-loop
  return out;
}
// columns nobody filled are left out
function table(name, cols, rows) {
  const filled = rows.map((r) => cols.map((c) => { const v = c[1](r); return v === null || v === undefined ? '' : v; }));
  const keep = cols.map((c, i) => filled.some((r) => r[i] !== ''));
  return { name, head: cols.filter((c, i) => keep[i]).map((c) => c[0]), rows: filled.map((r) => r.filter((v, i) => keep[i])) };
}

// ---- an ATS import, from the list of its records ------------------------------------
const CANDIDATE = {
  id: true, name: true, email: true, phone: true, location: true, experienceYears: true, currentDesignation: true, currentCompany: true, currentSalary: true, expectedSalary: true,
  noticePeriod: true, education: true, specialization: true, skills: true, source: true, createdAt: true, doNotContact: true, consentStatus: true,
};
const PEOPLE = [
  ['Candidate', (r) => r.candidate.name], ['Phone', (r) => r.candidate.phone], ['Email', (r) => r.candidate.email], ['Location', (r) => r.candidate.location],
  ['Designation', (r) => r.candidate.currentDesignation], ['Company', (r) => r.candidate.currentCompany], ['Experience (years)', (r) => r.candidate.experienceYears],
  ['Current Salary', (r) => r.candidate.currentSalary], ['Expected Salary', (r) => r.candidate.expectedSalary], ['Notice Period', (r) => r.candidate.noticePeriod],
  ['Education', (r) => r.candidate.education], ['Specialisation', (r) => r.candidate.specialization], ['Skills', (r) => r.candidate.skills], ['Source', (r) => r.candidate.source],
  ['Req Code', (r) => r.requirement && r.requirement.reqCode], ['Requirement', (r) => r.requirement && r.requirement.title], ['Client', (r) => r.requirement && r.requirement.client && r.requirement.client.name],
  ['Stage', (r) => r.stage && stageLabel(r.stage)],
];
const EXTRA = {
  interview: [
    ['Interview', (r) => ist(r.interviewAt, true)], ['Round', (r) => (r.interviewAt ? r.interviewRound : '')], ['Mode', (r) => r.interviewMode], ['Interviewer', (r) => r.interviewer],
    ['Status', (r) => r.interviewStatus], ['Result', (r) => r.interviewResult], ['Feedback', (r) => r.feedbackText],
  ],
  offer: [['Offer Status', (r) => r.offerStatus], ['Offer Date', (r) => r.offerDate], ['Offered CTC', (r) => r.offeredCtc], ['Joining Date', (r) => r.joiningDate], ['Joining Status', (r) => r.joiningStatus]],
  followups: [['Due Date', (r) => r.fu && r.fu.dueDate], ['Next Action', (r) => r.fu && r.fu.nextAction], ['Notes', (r) => r.fu && r.fu.notes], ['Outcome', (r) => r.fu && r.fu.outcome], ['Owner', (r) => r.fu && r.fu.ownerName]],
};
const EXTRA_OF = {
  interviews: ['interview'], 'interview-feedback': ['interview'], offers: ['offer'], joining: ['offer'], 'internal-hiring': ['interview', 'offer'], followups: ['followups'],
};
const CLIENTS = [
  ['Client Name', (c) => c.name], ['Client Code', (c) => c.clientCode], ['Industry', (c) => c.industry], ['Client Type', (c) => c.clientType], ['Status', (c) => c.status],
  ['Owning Department', (c) => c.ownerDepartment], ['Address', (c) => [c.houseNumber, c.street, c.landmark, c.area].filter(Boolean).join(', ')], ['City', (c) => c.location],
  ['State', (c) => c.state], ['Pincode', (c) => c.pincode], ['Contact', (c) => c.contactName], ['Contact Designation', (c) => c.contactDesignation], ['Contact Phone', (c) => c.contactPhone],
  ['Contact Email', (c) => c.contactEmail], ['GST Number', (c) => c.gst], ['BDE Owner', (c) => c.bdeOwner], ['Agreement Status', (c) => c.agreementStatus && agreementStatusLabel(c.agreementStatus)],
  ['Added', (c) => ist(c.createdAt)],
];
const REQUIREMENTS = [
  ['Req Code', (r) => r.reqCode], ['Requirement Title', (r) => r.title], ['Client', (r) => r.client && r.client.name], ['Department', (r) => r.department], ['Specialisation', (r) => r.specialisation],
  ['Openings', (r) => r.openings], ['Experience', (r) => r.experience], ['Location', (r) => r.location], ['Status', (r) => requirementStatusUser(r.status) || r.status], ['Worked By', (r) => r.recruiter && r.recruiter.name],
  ['TL', (r) => r.tl], ['Created', (r) => ist(r.createdAt)],
];
const MAIN = { clients: 'Client', agreements: 'Client', requirements: 'Requirement', 'requirement-assignments': 'Requirement' };

async function batchTable(user, kind, entries) {
  const ids = (...models) => uniq(entries.filter((e) => models.includes(e.model)).map((e) => e.id));
  const did = new Map(); // what the import did to a record: added beats updated
  entries.forEach((e) => { const k = `${e.model}:${e.id}`; if (did.get(k) !== 'create') did.set(k, e.op); });
  const word = (...keys) => (keys.some((k) => did.get(k) === 'create') ? 'Added' : 'Updated');
  const and = (part, where) => ({ AND: [{ id: { in: part } }, where] });

  const people = ids('Candidate', 'Application', 'InterviewEvent', 'InterviewFeedback', 'ApplicationFollowUp', 'ApplicationStageEvent', 'CandidateDocument', 'CandidateNote').length > 0;
  let main = MAIN[kind] || (people ? 'People' : null);
  if (!main || (main !== 'People' && !ids(main).length)) main = people ? 'People' : ['Client', 'Requirement'].find((m) => ids(m).length);
  if (!main) return null;

  if (main === 'Client') {
    const all = ids('Client');
    const found = await inParts(all, (p) => prisma.client.findMany({ where: and(p, scope.clientWhere(user)) }));
    const there = await inParts(all, (p) => prisma.client.findMany({ where: { id: { in: p } }, select: { id: true } }));
    const rows = found.map((c) => ({ ...redactClientFor(user, c), id: c.id }));
    return { ...table('Clients', [...CLIENTS, ['Import', (c) => word(`Client:${c.id}`)]], rows), hidden: there.length - found.length, gone: all.length - there.length };
  }
  if (main === 'Requirement') {
    const all = ids('Requirement');
    const select = {
      id: true, reqCode: true, title: true, department: true, specialisation: true, openings: true, experience: true, location: true, status: true, tl: true, createdAt: true,
      client: { select: { name: true } }, recruiter: { select: { name: true } },
    };
    const found = await inParts(all, (p) => prisma.requirement.findMany({ where: and(p, scope.requirementWhere(user)), select }));
    const there = await inParts(all, (p) => prisma.requirement.findMany({ where: { id: { in: p } }, select: { id: true } }));
    return { ...table('Requirements', [...REQUIREMENTS, ['Import', (r) => word(`Requirement:${r.id}`)]], found), hidden: there.length - found.length, gone: all.length - there.length };
  }

  // PEOPLE: one line per person and job the import touched; a person added to no job has a line of their own
  const appOf = { select: { id: true, applicationId: true } };
  const appIds = new Set(ids('Application'));
  for (const [model, d] of [['InterviewEvent', prisma.interviewEvent], ['InterviewFeedback', prisma.interviewFeedback], ['ApplicationFollowUp', prisma.applicationFollowUp], ['ApplicationStageEvent', prisma.applicationStageEvent]]) {
    (await inParts(ids(model), (p) => d.findMany({ where: { id: { in: p } }, ...appOf }))).forEach((r) => { if (r.applicationId) appIds.add(r.applicationId); }); // eslint-disable-line no-await-in-loop
  }
  const personIds = ids('Candidate');
  const appSelect = {
    id: true, candidateId: true, stage: true, interviewAt: true, interviewRound: true, interviewMode: true, interviewer: true, interviewStatus: true, interviewResult: true, offerStatus: true, offerDate: true,
    offeredCtc: true, joiningDate: true, joiningStatus: true, candidate: { select: CANDIDATE }, requirement: { select: { reqCode: true, title: true, client: { select: { name: true } } } },
  };
  const apps = await inParts([...appIds], (p) => prisma.application.findMany({ where: and(p, scope.applicationWhere(user)), select: appSelect }));
  const shown = new Set(apps.map((a) => a.candidateId));
  const alone = await inParts(personIds.filter((id) => !shown.has(id)), (p) => prisma.candidate.findMany({ where: and(p, scope.candidateWhere(user)), select: CANDIDATE }));
  alone.forEach((c) => shown.add(c.id));
  const real = new Set((await inParts(personIds, (p) => prisma.candidate.findMany({ where: { id: { in: p } }, select: { id: true } }))).map((c) => c.id));
  const gone = personIds.length - real.size;
  (await inParts([...appIds], (p) => prisma.application.findMany({ where: { id: { in: p } }, select: { candidateId: true } }))).forEach((a) => real.add(a.candidateId));

  const flags = privacyFlagsFor(user);
  const extra = (EXTRA_OF[kind] || []);
  if (extra.includes('interview')) {
    const fb = await inParts(apps.map((a) => a.id), (p) => prisma.interviewFeedback.findMany({ where: { applicationId: { in: p } }, orderBy: { createdAt: 'asc' }, select: { applicationId: true, kind: true, recommendation: true, overall: true } }));
    const by = new Map(fb.filter((f) => !(flags && flags.bde && /internal/i.test(f.kind))).map((f) => [f.applicationId, [f.recommendation, f.overall].filter(Boolean).join(': ')]));
    apps.forEach((a) => { a.feedbackText = by.get(a.id) || ''; });
  }
  if (extra.includes('followups')) {
    const fu = await inParts(ids('ApplicationFollowUp'), (p) => prisma.applicationFollowUp.findMany({ where: { id: { in: p } }, select: { applicationId: true, dueDate: true, nextAction: true, notes: true, outcome: true, ownerName: true } }));
    const by = new Map(fu.map((f) => [f.applicationId, f]));
    apps.forEach((a) => { a.fu = by.get(a.id) || null; });
  }
  const DNC = require('./candidateRecord').isDoNotContact; // eslint-disable-line global-require
  const rows = [...apps, ...alone.map((c) => ({ id: null, candidateId: c.id, candidate: c }))].map((r) => {
    const import_ = word(`Candidate:${r.candidateId}`, `Application:${r.id}`);
    const c = DNC(r.candidate) ? { ...r.candidate, phone: '', email: '' } : r.candidate; // the person asked not to be contacted
    const cut = flags ? sanitizeAts({ ...r, candidate: c }, flags) : { ...r, candidate: c };
    return { ...cut, candidate: cut.candidate || { name: r.candidate.name }, import_ };
  });
  rows.sort((a, b) => String(a.candidate.name || '').localeCompare(String(b.candidate.name || '')));
  const cols = [...PEOPLE, ...extra.flatMap((x) => EXTRA[x]), ['Import', (r) => r.import_]];
  return { ...table('Candidates', cols, rows), hidden: Math.max(0, real.size - shown.size), gone };
}

// ---- the follow-up lines of a college or one person, from before 2 Jan 2027 ------------
// They left one audit row per client. Nothing is added to this list any more (the file is kept now), so it is read once an hour for everybody.
const LINES = ['Client follow-ups imported', 'Candidate follow-ups imported'];
const preOf = (g) => (g.entity === 'Client' ? 'clientlog' : 'candlog');
// is this line one this import wrote? (the loads done by hand noted no user id on the line)
const wrote = (e, g) => e.source === 'sheet' && e.sheet === g.file && (!e.byId || e.byId === g.userId || e.byName === g.by)
  && new Date(e.createdAt) >= new Date(g.from - 10 * 60000) && new Date(e.createdAt) <= new Date(+g.to + 60000);
let linesCache = null;
function lineImports() {
  if (linesCache && Date.now() - linesCache.at < 3600000) return linesCache.list;
  const list = (async () => {
    const rows = await prisma.auditLog.findMany({
      where: { entity: { in: ['Client', 'Candidate'] }, action: { in: LINES } }, orderBy: { createdAt: 'asc' },
      select: { id: true, entity: true, entityId: true, userId: true, actorName: true, toValue: true, reason: true, createdAt: true },
    });
    const groups = [];
    const last = new Map();
    rows.forEach((r) => {
      // "From a.xlsx (College)", "follow-up lines from a.xlsx (College)", "November 2026 lines from a.xlsx": the file is what follows "from"
      const file = ((/^(?:.*?\bfrom )?(.+?\.(?:xlsx|xlsm|xls|csv|ods))/i.exec(r.reason || '') || [])[1] || String(r.reason || '').replace(/^From /, '')).trim();
      const k = `${r.userId}|${r.entity}|${file}`;
      let g = last.get(k);
      if (!g || r.createdAt - g.to > 5 * 60000) { g = { id: `fl-${r.id}`, userId: r.userId, by: r.actorName, file, entity: r.entity, from: r.createdAt, ids: [], lines: 0 }; groups.push(g); last.set(k, g); }
      g.to = r.createdAt; g.ids.push(r.entityId); g.lines += parseInt(r.toValue, 10) || 0;
    });
    // how many of its lines are still there: a later sheet may have replaced them
    const there = new Map();
    (await prisma.appSetting.findMany({ where: { OR: [{ key: { startsWith: 'clientlog.' } }, { key: { startsWith: 'candlog.' } }], value: { contains: '"source":"sheet"' } }, select: { key: true, value: true } }))
      .forEach((s) => { const k = s.key.slice(0, s.key.lastIndexOf('.')); if (!there.has(k)) there.set(k, []); there.get(k).push(json(s.value)); });
    groups.forEach((g) => { g.left = uniq(g.ids).reduce((n, id) => n + (there.get(`${preOf(g)}.${id}`) || []).filter((e) => wrote(e, g)).length, 0); });
    return groups;
  })();
  linesCache = { at: Date.now(), list };
  list.catch(() => { linesCache = null; });
  return list;
}
async function linesTable(user, g) {
  const client = g.entity === 'Client';
  const all = uniq(g.ids);
  const names = new Map((await inParts(all, (p) => (client ? prisma.client : prisma.candidate).findMany({
    where: { AND: [{ id: { in: p } }, client ? scope.clientWhere(user) : scope.candidateWhere(user)] }, select: { id: true, name: true },
  }))).map((x) => [x.id, x.name]));
  const rows = [];
  for (const id of names.keys()) {
    const pre = `${preOf(g)}.${id}.`;
    const set = await prisma.appSetting.findMany({ where: { key: { startsWith: pre } }, select: { value: true } }); // eslint-disable-line no-await-in-loop
    set.map((s) => json(s.value)).filter((e) => wrote(e, g))
      .forEach((e) => rows.push({ ...e, name: names.get(id) }));
  }
  rows.sort((a, b) => a.name.localeCompare(b.name) || String(a.onDate).localeCompare(String(b.onDate)));
  return {
    ...table('Follow-ups', [[client ? 'Client' : 'Candidate', (r) => r.name], ['Date', (r) => (r.onDate ? ist(`${r.onDate}T00:00:00+05:30`) : '')], ['Follow-up', (r) => r.note], ['With', (r) => r.topic], ['About', (r) => r.candidate], ['Recruiter', (r) => r.recruiter]], rows),
    hidden: all.length - names.size, gone: 0,
  };
}

// ---- one old import -------------------------------------------------------------------
const first = async (sql, ...p) => (await prisma.$queryRawUnsafe(sql, ...p).catch(() => []))[0] || null;
async function open(user, id) {
  const key = String(id || '');
  const mine = (owner) => owner === user.id || isAdminLike(user);
  // nothing left to show (every record deleted, or outside this login's area today) is said as such
  const out = (t, name, at, ownerId, label) => (t && t.head.length && t.rows.length ? { id: key, name, at, ownerId, label, table: t } : { id: key, empty: true });

  if (/^b-/.test(key)) {
    const rows = await prisma.auditLog.findMany({ where: { entity: 'ImportBatch', entityId: key }, orderBy: { createdAt: 'asc' } });
    const row = rows.find((r) => json(r.toValue).kind);
    if (!row || !mine(row.userId)) return null;
    const m = store.readJson('batches', key);
    if (!m || !Array.isArray(m.entries)) return null;
    const t = await batchTable(user, json(row.toValue).kind, m.entries);
    if (t && AP.blindTo(user)) t.rows = t.rows.map((r) => r.map((v) => AP.cleanCell(v))); // agreement words, as on every export
    return out(t, row.fromValue, row.createdAt, row.userId, json(row.toValue).label);
  }
  if (/^fib/.test(key)) {
    const b = await first('SELECT * FROM "FollowUpImportBatch" WHERE id = ?', key);
    if (!b || !['APPLIED', 'UNDONE'].includes(b.status) || !mine(b.byUserId)) return null;
    const day = (d) => (d && d.day ? ist(`${d.day}T00:00:00+05:30`) : '');
    const t = table('Follow-ups', [
      ['Date', (r) => day(r.date)], ['Recruiter', (r) => r.recruiter], ['Candidate', (r) => r.candidate], ['Phone', (r) => r.phone], ['Email', (r) => r.email], ['Requirement', (r) => r.requirement],
      ['What happened', (r) => r.what], ['Call back on', (r) => day(r.callBack)], ['Answer', (r) => r.answerRaw], ['Done', (r) => r.doneRaw],
    ], json(b.payload).parsed || []);
    return out(t, b.fileName, b.appliedAt, b.byUserId, 'Follow-ups');
  }
  if (/^df-/.test(key)) {
    const rows = await prisma.$queryRawUnsafe('SELECT "candidateId", "oldCreatedAt", "newCreatedAt", "byUserId", "at" FROM "CandidateDateFix" WHERE "batchId" = ?', key).catch(() => []);
    if (!rows.length || !mine(rows[0].byUserId)) return null;
    const all = uniq(rows.map((r) => r.candidateId));
    const names = new Map((await inParts(all, (p) => prisma.candidate.findMany({ where: { AND: [{ id: { in: p } }, scope.candidateWhere(user)] }, select: { id: true, name: true } }))).map((c) => [c.id, c.name]));
    const t = table('Came-on dates', [['Candidate', (r) => names.get(r.candidateId)], ['Date before', (r) => ist(r.oldCreatedAt)], ['Came on', (r) => ist(r.newCreatedAt)]], rows.filter((r) => names.has(r.candidateId)));
    const audit = await prisma.auditLog.findFirst({ where: { entity: 'CandidateDateFix', entityId: key }, orderBy: { createdAt: 'asc' } });
    return out({ ...t, hidden: all.length - names.size }, (audit && json(audit.toValue).file) || 'Came-on dates', rows[0].at, rows[0].byUserId, 'Came-on dates');
  }
  if (/^cl_/.test(key)) {
    const l = await first('SELECT * FROM "CallList" WHERE id = ?', key);
    if (!l || !mine(l.createdById)) return null;
    const rows = (await prisma.$queryRawUnsafe('SELECT "name", "phone", "phone2", "location", "interest", "extraJson" FROM "CallListRow" WHERE "listId" = ? ORDER BY "seq"', key)).map((r) => ({ ...r, extra: json(r.extraJson) }));
    const more = uniq(rows.flatMap((r) => Object.keys(r.extra)));
    const t = table('Calls', [['Name', (r) => r.name], ['Mobile', (r) => r.phone], ['Phone 2', (r) => r.phone2], ['Location', (r) => r.location], ['Interest', (r) => r.interest], ...more.map((k) => [k, (r) => r.extra[k]])], rows);
    return out(t, l.fileName || l.name, l.createdAt, l.createdById, 'Call list');
  }
  if (/^fl-/.test(key)) {
    const g = (await lineImports()).find((x) => x.id === key);
    if (!g || !mine(g.userId)) return null;
    return out(await linesTable(user, g), g.file, g.from, g.userId, 'Follow-ups');
  }
  return null;
}

// ---- for the history: which old imports can be opened, and the ones only this file knows about ----
const kept = (batchId) => /^(fib|df-)/.test(batchId) || (/^b-/.test(batchId) && store.has('batches', batchId));
async function others(user, all) {
  const out = (await lineImports()).filter((g) => all || g.userId === user.id)
    .map((g) => ({ id: g.id, userId: g.userId, by: g.by, file: g.file, label: 'Follow-ups', at: g.from, created: g.lines, removed: !g.left }));
  const lists = await prisma.$queryRawUnsafe(`SELECT "id", "name", "fileName", "total", "createdAt", "createdById", "createdByName" FROM "CallList"${all ? '' : ' WHERE "createdById" = ?'} ORDER BY "createdAt" DESC LIMIT 500`, ...(all ? [] : [user.id])).catch(() => []);
  lists.forEach((l) => out.push({ id: l.id, userId: l.createdById, by: l.createdByName, file: l.fileName || l.name, label: 'Call list', at: new Date(l.createdAt), created: Number(l.total) }));
  return out;
}

module.exports = { open, kept, others };
