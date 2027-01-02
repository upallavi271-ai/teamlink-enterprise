// ---------------------------------------------------------------------------
// FILTER OPTIONS WITH COUNTS — "Orbit Software (12)", cascading, never a zero
// option (spec 2026-10-03 §B, Filters).
//
//   GET /api/ats-io/facets/:module?<the screen's own filter params>
//   -> { facets: { <param>: [{ value, label, count }] }, total }
//
// Standard faceted counting: each filter's options are counted over the
// caller's SCOPED list with every OTHER active filter applied (its own left
// out), so choosing Medical narrows the Client / TL / Recruiter / BDE
// options to Medical ones, and an option that would show nothing is not
// offered (count 0 is dropped — except the value currently chosen, so the
// screen can still show and remove it).
//
// The lists are the screens' own:
//   requirements  routes/requirements.js listWhere()  (the paged list's where)
//   candidates    routes/candidates.js pipeline rows   (the paged pipeline's rows
//                 and its own row matcher)
// Lists the browser already holds whole (Clients, Recruiter & BDE, the
// Interview Calendar) count their options in the browser instead.
//
// A recruiter sees only the client NAME (user decision 2026-10-03) — that is
// all a client option carries here.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { requirementStatusLabel } = require('./atsVocab');
const { hasPersonQuery, attributedApplications, creditedPeople } = require('./workers');
const { labelBdeOptions } = require('./bdeSeats');

const without = (q, keys) => {
  const out = { ...q };
  keys.forEach((k) => { delete out[k]; });
  return out;
};
const { parseMulti } = require('./multiParam');
const finish = (map, labelOf, chosenRaw) => {
  // several ticked values at once (a comma list); an old single value that holds a comma still counts as one
  const want = parseMulti(chosenRaw);
  const isChosen = (v) => want.includes(String(v)) || String(chosenRaw || '') === String(v);
  const chosen = '';
  const list = [...map.entries()]
    .filter(([v, n]) => v !== null && v !== undefined && v !== '' && (n > 0 || isChosen(v)))
    .map(([v, n]) => ({ value: String(v), label: labelOf ? labelOf(v) : String(v), count: n }));
  list.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  // Every chosen value stays visible even when the other filters leave it empty.
  [...want].reverse().forEach((w) => { if (!list.some((o) => o.value === String(w))) list.unshift({ value: String(w), label: labelOf ? labelOf(w) : String(w), count: 0 }); });
  void chosen;
  return list;
};

// ?dash= the ATS Dashboard's other filters, as JSON (founder 2026-12-10: every dropdown follows what is picked on the page); null = none
function readDash(raw) {
  if (!raw) return null;
  try {
    const o = JSON.parse(String(raw).slice(0, 8000));
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const out = {};
    Object.entries(o).slice(0, 80).forEach(([k, v]) => { if (['string', 'number'].includes(typeof v) && String(v) !== '') out[k] = String(v); });
    return out; // {} = the dashboard with nothing picked
  } catch { return null; }
}
const narrowOf = async (user, raw, opts) => {
  const dash = readDash(raw);
  return dash ? require('./atsHome').narrowTo(user, dash, opts) : null; // eslint-disable-line global-require
};

// ---- requirements -------------------------------------------------------------
async function requirementFacets(user, q0) {
  const q = without(q0, ['dash']);
  // eslint-disable-next-line global-require
  const { listWhere } = require('../routes/requirements');
  if (typeof listWhere !== 'function') return { facets: {}, total: null };
  // on the ATS Dashboard: the page's own requirements (its rows are already inside the login's scope), not the Requirements page's
  const nar = await narrowOf(user, q0.dash, { force: true });
  let only = null;
  if (nar) {
    const ids = nar.reqIds();
    if (ids.size <= 800) only = { id: { in: [...ids] } };
    else only = { id: { notIn: (await prisma.requirement.findMany({ select: { id: true } })).map((r) => r.id).filter((id) => !ids.has(id)).slice(0, 800) } };
  }
  const listed = async (query) => { const w = await listWhere({ user, query }); return only ? { AND: [only, ...w.AND.slice(1)] } : w; };
  const where = (omit) => listed(without(q, [...omit, 'page', 'pageSize', 'sort', 'dir']));
  const group = async (field, omit) => {
    const rows = await prisma.requirement.groupBy({ by: [field], where: await where(omit), _count: { _all: true } });
    return new Map(rows.map((r) => [r[field], r._count._all]));
  };
  const [dept, client, tl, rec, bde, status, prio, loc, internal, total] = await Promise.all([
    group('department', ['department']),
    group('clientId', ['clientId']),
    group('tlId', ['tlId', 'tlName']),
    group('recruiterId', ['recruiterId', 'workedByName']),
    group('bdeId', ['bdeId', 'bdeName']),
    group('status', ['status']),
    group('priority', ['priority']),
    group('location', ['location']),
    group('internal', ['type']),
    prisma.requirement.count({ where: await where([]) }),
  ]);
  // THE RECRUITER COUNTS FOLLOW THE LIST'S RULE (founder 2026-12-04, routes/requirements.js recruiterId): a requirement counts for every recruiter
  // named on it (the main one and the co-recruiters) and for every recruiter whose candidates are on it - once per recruiter.
  try {
    const rq = await prisma.requirement.findMany({ where: await where(['recruiterId', 'workedByName']), select: { id: true, recruiterId: true, recruiterIds: true } });
    const own = rq.length ? await prisma.application.groupBy({ by: ['requirementId', 'ownerRecruiterId'], where: { requirementId: { in: rq.map((r) => r.id) }, ownerRecruiterId: { not: null } } }) : [];
    const ownBy = new Map();
    own.forEach((g) => { if (!ownBy.has(g.requirementId)) ownBy.set(g.requirementId, []); ownBy.get(g.requirementId).push(g.ownerRecruiterId); });
    rec.clear();
    rq.forEach((r) => {
      const who = new Set([r.recruiterId, ...String(r.recruiterIds || '').split(',').map((x) => x.trim()), ...(ownBy.get(r.id) || [])].filter(Boolean));
      if (!who.size) rec.set(null, (rec.get(null) || 0) + 1);
      who.forEach((u) => rec.set(u, (rec.get(u) || 0) + 1));
    });
  } catch { /* the main-recruiter counts stand */ }
  // the Manufacturing / Non IT desk counts the shared Medical clients' jobs under "Non IT Medical" (founder 2026-12-04, scope.js medicalShownAs)
  if (require('./scope').medicalShownAs(user) && dept.has('Medical')) { dept.set('Non IT Medical', (dept.get('Non IT Medical') || 0) + dept.get('Medical')); dept.delete('Medical'); } // eslint-disable-line global-require
  // A job in SEVERAL departments counts once under each of them (utils/reqDepartments.js).
  try {
    const RD = require('./reqDepartments'); // eslint-disable-line global-require
    const extraIds = RD.allIds();
    if (extraIds.length) {
      const hit = await prisma.requirement.findMany({ where: { AND: [await where(['department']), { id: { in: extraIds } }] }, select: { id: true } });
      hit.forEach((h) => RD.extrasOf(h.id).forEach((d) => dept.set(d, (dept.get(d) || 0) + 1)));
    }
  } catch { /* the primary counts stand */ }
  // A job with SEVERAL team leads counts once under each of them (utils/reqTeamLeads.js).
  try {
    const RT = require('./reqTeamLeads'); // eslint-disable-line global-require
    const tlJobIds = RT.allIds();
    if (tlJobIds.length) {
      const hit = await prisma.requirement.findMany({ where: { AND: [await where(['tlId', 'tlName']), { id: { in: tlJobIds } }] }, select: { id: true } });
      hit.forEach((h) => RT.extrasOf(h.id).forEach((u) => tl.set(u, (tl.get(u) || 0) + 1)));
    }
  } catch { /* the primary counts stand */ }
  // spec D: Qualification / Specialization (master ids), cascading like the
  // rest; a requirement not mapped yet counts under 'none' ("Not mapped yet").
  // the client's State / District / Work status (utils/clientPlaces.js): requirements counted by their client's value
  const places = await require('./clientPlaces').all().catch(() => new Map()); // eslint-disable-line global-require
  const byClientField = async (param, field) => {
    const per = await group('clientId', [param]);
    const out = new Map();
    per.forEach((n, cid) => { const v = (places.get(cid) || {})[field] || 'Not given'; out.set(v, (out.get(v) || 0) + n); });
    return out;
  };
  const [stateF, districtF, deskF] = await Promise.all([byClientField('clientState', 'state'), byClientField('clientDistrict', 'district'), byClientField('workStatus', 'desk')]);
  const group2 = async (field, textField, omit, canon) => {
    const rows = await prisma.requirement.groupBy({ by: [field, textField], where: await where(omit), _count: { _all: true } });
    const m = new Map();
    rows.forEach((r) => {
      const txt = r[textField] ? (canon ? canon(r[textField]) : String(r[textField]).trim()) : '';
      const k = r[field] != null ? r[field] : (txt ? `t:${txt}` : null);
      m.set(k, (m.get(k) || 0) + r._count._all);
    });
    return m;
  };
  const SPCN = require('./specCanon'); // eslint-disable-line global-require
  const [qualF, specF, titleF] = await Promise.all([
    group2('qualificationId', 'education', ['qualificationId'], null), // the typed qualification when no master link (2026-12-03)
    group2('specialisationId', 'specialisation', ['specialisationId'], (v) => SPCN.canon(v) || String(v).trim()),
    group('title', ['title']), // Designation = the requirement's role title (2026-11-17)
  ]);
  const specLabels = await require('./specialisations').labelsFor(); // eslint-disable-line global-require
  const SPF = require('./specFilter'); // eslint-disable-line global-require
  // THE DASHBOARD'S QUALIFICATION LIST, NEAT (founder 2026-12-10: "ekkada kuda clumsy ga undakudadhu"): 125 typed lines ("BSC", "B.Sc", "Bsc or
  // Msc", "M.Tech" three times ...) read as M.Tech, B.Sc, MBBS ... - a requirement asking for two is under both (utils/reqQuals.js)
  let qualList = null;
  const qualWord = (v) => (v === 'none' ? 'Not given' : /^[tq]:/.test(v) ? String(v).slice(2) : specLabels.qual(v) || 'Unknown');
  { // the Requirements page too (2027-01-02): the typed and the listed "Any Degree" were two lines
    const rows = await prisma.requirement.findMany({ where: await where(['qualificationId']), select: { education: true, qualificationId: true } });
    qualList = require('./reqQuals').options(rows, specLabels.qual); // eslint-disable-line global-require
  }
  const noneKey = (m) => new Map([...m.entries()].map(([k, n]) => [k == null ? 'none' : k, n]));
  // Deadline buckets (routes/requirements.js listWhere ?deadline=).
  const DEADLINES = [['overdue', 'Overdue'], ['week', 'Due in the next 7 days'], ['month', 'Due in the next 30 days'], ['none', 'No deadline']];
  const deadlineCounts = await Promise.all(DEADLINES.map(async ([k]) => prisma.requirement.count({
    where: await listed({ ...without(q, ['deadline', 'page', 'pageSize', 'sort', 'dir']), deadline: k }),
  })));
  const deadline = DEADLINES.map(([k, l], i) => ({ value: k, label: l, count: deadlineCounts[i] }))
    .filter((o) => o.count > 0 || o.value === q.deadline);
  const ids = [...new Set([...tl.keys(), ...rec.keys(), ...bde.keys()].filter(Boolean))];
  const [users, clients] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
    prisma.client.findMany({ where: { id: { in: [...client.keys()].filter(Boolean) } }, select: { id: true, name: true } }),
  ]);
  const uname = new Map(users.map((u) => [u.id, u.name]));
  const cname = new Map(clients.map((c) => [c.id, c.name]));
  const type = new Map([['client', internal.get(false) || 0], ['internal', internal.get(true) || 0]]);
  // BDE options read "Name · BDE MED" (the position), like the Add Client form.
  const bdeList = await labelBdeOptions(finish(bde, (v) => uname.get(v) || 'Unknown', q.bdeId));
  // ONLY TWO STATES ARE OFFERED (user, 2026-10-13): Open (every stored status except CLOSED) and Closed.
  const closedN = status.get('CLOSED') || 0;
  const openN = [...status.entries()].reduce((n, [k, v]) => n + (k === 'CLOSED' ? 0 : v), 0);
  const statusList = [];
  if (openN || q.status === 'OPEN') statusList.push({ value: 'OPEN', label: 'Open', count: openN });
  if (closedN || q.status === 'CLOSED') statusList.push({ value: 'CLOSED', label: 'Closed', count: closedN });
  return {
    total,
    facets: {
      department: finish(dept, null, q.department),
      clientId: finish(client, (v) => cname.get(v) || 'Unknown client', q.clientId),
      tlId: finish(tl, (v) => uname.get(v) || 'Unknown', q.tlId),
      recruiterId: finish(rec, (v) => uname.get(v) || 'Unknown', q.recruiterId),
      bdeId: bdeList,
      status: statusList,
      priority: finish(prio, null, q.priority),
      location: require('./sameName').merge(finish(loc, null, q.location), q.location), // eslint-disable-line global-require
      clientState: finish(stateF, null, q.clientState),
      clientDistrict: finish(districtF, null, q.clientDistrict),
      workStatus: finish(deskF, null, q.workStatus),
      type: finish(type, (v) => (v === 'internal' ? 'Internal' : 'Client'), q.type),
      deadline,
      qualificationId: qualList ? finish(qualList, qualWord, q.qualificationId) : finish(noneKey(qualF), (v) => (v === 'none' ? 'Not given' : String(v).startsWith('t:') ? String(v).slice(2) : specLabels.qual(v) || 'Unknown'), q.qualificationId),
      // one line per name, typed and Master List together (utils/specFilter.js)
      specialisationId: finish(SPF.merge(specF, specLabels.spec, q.specialisationId), (v) => SPF.label(v, specLabels.spec), q.specialisationId),
      // a follow-up note imported into the title column ("2-9-25 Client said no requirements ...") is not a designation
      title: require('./sameName').merge(finish(new Map([...titleF.entries()].filter(([k]) => k === q.title || !require('./candidateFields').isNoteTitle(k))), null, q.title), q.title), // eslint-disable-line global-require
    },
  };
}

// ---- candidates (the pipeline: one row per application) -------------------------
const CAND_FACETS = [
  { key: 'department', get: (r) => r.requirementDepartment },
  { key: 'clientId', get: (r) => r.clientId, label: (r) => r.clientName },
  { key: 'requirementId', get: (r) => r.requirementId, label: (r) => [r.reqCode, r.requirementTitle].filter(Boolean).join(' · ') },
  { key: 'recruiter', get: (r) => (r.recruiterName ? `name:${r.recruiterName}` : null), label: (r) => r.recruiterName, person: true },
  { key: 'tl', get: (r) => (r.tlName ? `name:${r.tlName}` : null), label: (r) => r.tlName, person: true },
  { key: 'bde', get: (r) => (r.bdeName ? `name:${r.bdeName}` : null), label: (r) => r.bdeName, person: true },
  { key: 'stage', get: (r) => (r.stageKey ? `st:${r.stageKey}` : null), label: (r) => r.currentStageLabel || r.stageKey },
  // Source: the clean list (utils/candidateSource.js), counted per application; several can be picked (?source=a,b).
  { key: 'source', get: (r) => r.sourceKey },
  { key: 'location', get: (r) => r.location, same: true },
  { key: 'notice', get: (r) => r.noticePeriod || null, same: true },
  // ATS layout v3: Status (Active / Hold / Rejected / Joined), cascading.
  { key: 'status', get: (r) => r.pipelineStatus || null },
  { key: 'hiring', get: (r) => (r.internal ? 'internal' : 'client'), label: (r) => (r.internal ? 'Internal' : 'Client') },
  // spec D: the CANDIDATE's own master qualification / specialisation.
  { key: 'qualificationId', get: (r) => r.qualificationId || 'none', label: (r) => (r.qualificationId ? r.qualificationName || 'Unknown' : 'Not mapped yet') },
  { key: 'specialisationId', get: (r) => r.specialisationId || 'none', label: (r) => (r.specialisationId ? r.specialisationName || 'Unknown' : 'Not mapped yet') },
  // Specialization / Experience (founder 2026-11-17): counted per person, the master name or the profile's own words; experience in bands.
  { key: 'spec', perPerson: true, get: (r) => r.spec || 'none', label: (r) => r.spec || 'Not given' },
  { key: 'qual', perPerson: true, get: (r) => r.qual || 'none', label: (r) => r.qual || 'Not given' },
  { key: 'desig', perPerson: true, get: (r) => r.desig || 'none', label: (r) => r.desig || 'Not given' },
  { key: 'expBand', perPerson: true, get: (r) => r.expBand || 'none', label: null, labelOf: (v) => (v === 'none' ? 'Not given' : `${v} years`) },
  // cand7_ (Candidates §7): Owner = whose move it is now; Rejected before; Last
  // contact (a row can sit in several contact buckets, so get() returns a list).
  { key: 'owner', get: (r) => (['Active', 'Hold'].includes(r.pipelineStatus) ? (r.ownerUserId || 'none') : null), label: (r) => (r.ownerUserId ? (r.owner && r.owner !== '—' ? r.owner : 'Name not on file') : 'Nobody named yet') },
  { key: 'rejectedBefore', get: (r) => (r.rejectedCount > 0 ? 'yes' : 'no'), label: (r) => (r.rejectedCount > 0 ? 'Yes, rejected before' : 'Never rejected') },
  { key: 'contact', get: contactBuckets, label: null, labelOf: (v) => CONTACT_LABELS[v] || v },
  // Salary fit (utils/salaryFit.js): Within budget / Slightly above / Above budget / Salary missing / Client budget not set (a row can sit in two).
  { key: 'salaryFit', get: (r) => (r.salaryFit ? r.salaryFit.keys : null), label: null, labelOf: (v) => require('./salaryFit').FILTER_LABELS[v] || v }, // eslint-disable-line global-require
  // Rejections (spec 2026-10-03 §A1): on rejected rows only — whose decision, and the reason.
  { key: 'rejSide', get: (r) => r.rejSide || null, label: null, labelOf: (v) => REJ_SIDE_LABELS[v] || v },
  { key: 'rejReason', get: (r) => r.rejReason || null },
];
const REJ_SIDE_LABELS = {
  Client: 'Client', Internal: 'Our team', Candidate: 'Candidate said no', none: 'Not recorded',
};
const CONTACT_LABELS = {
  never: 'Never contacted', stale3: 'Not contacted in 3 days', not_followed: 'Not followed up', due_today: 'Follow-up due today', followed: 'Followed up',
};
function contactBuckets(r) {
  const out = [];
  if (!r.lastContactAt) out.push('never');
  if (!r.lastContactAt || r.lastContactDays >= 3) out.push('stale3');
  if (r.contactBadge && CONTACT_LABELS[r.contactBadge.key]) out.push(r.contactBadge.key);
  return out;
}

async function candidateFacets(user, q0) {
  // eslint-disable-next-line global-require
  const cand = require('../routes/candidates');
  // the recruiter filters: only the parameters this login may use, and only the options it may see (utils/candidateFilters.js)
  const FX = require('./candidateFilters'); // eslint-disable-line global-require
  const q = FX.guard(user, without(q0, ['dash']));
  if (typeof cand.pipelineRowsFor !== 'function') return { facets: {}, total: null };
  if (q && q.tag) await require('./candidateProfileDepth').ready().catch(() => {}); // eslint-disable-line global-require
  const built = await cand.pipelineRowsFor(user);
  let rows = built.rows || [];
  // The sub-tab the screen is on (Active / Hold / Selected …) narrows the
  // counted rows too, so an option count matches what the tab can show.
  if (typeof cand.inPipelineSub === 'function' && typeof cand.normaliseViewSub === 'function' && q.view !== 'master') {
    const { sub } = cand.normaliseViewSub(q.view, q.sub);
    rows = rows.filter((r) => cand.inPipelineSub(sub, r));
  }
  const nar = await narrowOf(user, q0.dash);
  if (nar) { const keep = new Set(nar.rows().map((a) => a.id)); rows = rows.filter((r) => keep.has(r.id)); }
  // the search box, boolean or plain, read once (routes/candidates.js searchCtxOf)
  const base = typeof cand.searchCtxOf === 'function' ? await cand.searchCtxOf(user, q.search, null) : { search: String(q.search || '').trim().toLowerCase() };
  // Person filters resolve through attribution (utils/workers.js) — once per
  // distinct combination.
  const attCache = new Map();
  const personIds = async (qq) => {
    if (!hasPersonQuery(qq)) return null;
    const key = JSON.stringify([qq.recruiter, qq.tl, qq.bde, qq.positionCode]);
    if (!attCache.has(key)) attCache.set(key, attributedApplications(user, qq).then((a) => (a ? a.ids : null)));
    return attCache.get(key);
  };
  const match = (r, qq, ctx) => cand.pipelineRowMatches(r, qq, ctx);
  // SPEED (2026-12-31): an option count leaves its own filter out. A filter that is not in use changes nothing by being left out, so those
  // ~20 counts all go over the SAME rows: they are matched once. A filter that IS in use is still matched on its own, as before.
  let allHits = null;
  const hitsWithout = async (keys) => {
    const own = keys.some((k) => q[k] !== undefined);
    if (!own && allHits) return allHits;
    const qq = own ? without(q, keys) : q;
    const ctx = { ...base, personIds: await personIds(qq) };
    const hit = rows.filter((r) => match(r, qq, ctx));
    if (!own) allHits = hit;
    return hit;
  };
  const facets = {};
  const fxDefs = FX.facetDefs(user);
  // (if that ever fails the panel still opens, with the names the rows show)
  const credited = FX.rightsOf(user).internal ? await creditedPeople().catch((e) => { console.error('[facets] credited people:', e.message); return null; }) : null;
  for (const f of CAND_FACETS) {
    // eslint-disable-next-line no-await-in-loop
    const hit = await hitsWithout(f.key === 'recruiter' ? ['recruiter', 'positionCode'] : [f.key]);
    const counts = new Map();
    const labels = new Map();
    // Recruiter / TL / BDE: counted by the rule that lists them (who the work is credited to), not by the name the row shows today
    const byCredit = f.person && credited;
    const seen = f.perPerson || (byCredit && q.view === 'master') ? new Set() : null;
    hit.forEach((r) => {
      const who = byCredit ? (credited.get(r.id) || {})[f.key] : null;
      const got = byCredit ? (who ? `name:${who}` : null) : f.get(r);
      (Array.isArray(got) ? got : [got]).forEach((v) => {
        if (v === null || v === undefined || v === '') return;
        if (seen) { const k = `${v}|${r.candidateId}`; if (seen.has(k)) return; seen.add(k); }
        counts.set(v, (counts.get(v) || 0) + 1);
        if (f.label && !labels.has(v)) labels.set(v, byCredit ? who : f.label(r) || String(v));
      });
    });
    // Source takes several values (?source=a,b): each chosen one stays listed, so it can be seen and unticked.
    if (f.key === 'source') {
      facets.source = finish(counts, null, '');
      String(q.source || '').split(',').map((x) => x.trim()).filter(Boolean).forEach((w) => {
        const k = require('./candidateSource').canonicalSource(w); // eslint-disable-line global-require
        if (!facets.source.some((o) => o.value === k)) facets.source.push({ value: k, label: k, count: 0 });
      });
      continue; // eslint-disable-line no-continue
    }
    facets[f.key] = finish(counts, (v) => labels.get(v) || (f.labelOf ? f.labelOf(v) : String(v)), q[f.key]);
    // one line per name whatever the capitals, spaces and dots (utils/sameName.js)
    if (f.same || f.person) facets[f.key] = require('./sameName').merge(facets[f.key], q[f.key], f.person ? (v) => String(v).replace(/^name:/, '') : undefined); // eslint-disable-line global-require
  }
  // The recruiter filters' options, ALL in one pass: the rows that pass every other filter are found once, and each row's failMask says which
  // of the new filters it fails; an option counts the rows that fail nothing but its own filter (utils/candidateFilters.js).
  if (fxDefs.length) {
    const qBase = without(q, FX.NEW_KEYS);
    const ctxB = { ...base, personIds: await personIds(qBase) };
    const maps = new Map(fxDefs.map((f) => [f.key, new Map()]));
    const seenBy = new Map(fxDefs.map((f) => [f.key, new Set()]));
    (await hitsWithout(FX.NEW_KEYS)).forEach((r) => {
      const m = FX.failMask(r, q, ctxB);
      fxDefs.forEach((f) => {
        if ((m & ~FX.BIT_OF_FACET[f.key]) !== 0) return; // eslint-disable-line no-bitwise
        const got = f.get(r);
        (Array.isArray(got) ? got : [got]).forEach((v) => {
          if (v === null || v === undefined || v === '') return;
          const k = `${v}|${r.candidateId}`;
          const seen = seenBy.get(f.key);
          if (seen.has(k)) return;
          seen.add(k);
          FX.count(maps.get(f.key), v);
        });
      });
    });
    fxDefs.forEach((f) => {
      // every ticked value stays listed, even at 0, so it can be seen and unticked
      let list = finish(maps.get(f.key), (v) => (f.labelOf ? f.labelOf(v) : String(v)), '');
      if (['locCur', 'locPref', 'locNative', 'skillSet', 'jobTitle'].includes(f.key)) list = require('./sameName').merge(list, q[f.key]); // eslint-disable-line global-require
      list = FX.capOptions(list, f.cap);
      FX.csvOf(q[f.key]).forEach((w) => { if (!list.some((o) => o.value.toLowerCase() === w.toLowerCase())) list.push({ value: w, label: f.labelOf ? f.labelOf(w) : w, count: 0 }); });
      facets[f.key] = list;
    });
  }
  // Tags: counted over the people in THIS login's scope (they were over the whole database), every other filter on.
  if (FX.rightsOf(user).internal) {
    const people = new Set();
    (await hitsWithout(['tag'])).forEach((r) => { people.add(r.candidateId); });
    const tags = FX.scopedTags(people);
    FX.csvOf(q.tag).forEach((w) => { if (!tags.some((o) => o.value.toLowerCase() === w.toLowerCase())) tags.push({ value: w, label: w, count: 0 }); });
    facets.tag = tags;
  }
  // The People list counts PEOPLE, not applications.
  if (q.view === 'master' && typeof cand.masterSourceFacet === 'function') {
    const m = await cand.masterSourceFacet(user, q);
    facets.source = finish(m.counts, null, '');
    String(q.source || '').split(',').map((x) => x.trim()).filter(Boolean).forEach((w) => {
      const k = require('./candidateSource').canonicalSource(w); // eslint-disable-line global-require
      if (!facets.source.some((o) => o.value === k)) facets.source.push({ value: k, label: k, count: 0 });
    });
    return { facets, total: m.total };
  }
  await labelBdeOptions(facets.bde); // "Name · BDE MED" (value stays name:<name>)
  const hits = await hitsWithout([]);
  // the ATS Dashboard says "N candidates": people, not applications
  let total = q0.countPeople ? new Set(hits.map((r) => r.candidateId)).size : hits.length;
  // filters picked elsewhere on the dashboard and none here: everyone they leave, the same people as its Candidate list (job portal responses too)
  if (nar && q0.countPeople && !Object.keys(q).some((k) => !['view', 'sub', 'countPeople', 'department', 'clientId', 'candidateId'].includes(k))) total = new Set(nar.rows().map((a) => a.candidateId)).size;
  return { facets, total };
}

// The same login asking again for the same filters while nothing changed (a reload, the panel opening) gets the same answer for 30 seconds.
const FACET_CACHE = new Map();
async function cachedCandidateFacets(user, q) {
  let stamp = '';
  try { stamp = (await require('../routes/candidates').pipelineRowsFor(user)).key || ''; } catch { stamp = ''; } // eslint-disable-line global-require
  const key = JSON.stringify([user.id, stamp, q]);
  const hit = FACET_CACHE.get(key);
  if (stamp && hit && Date.now() - hit.at < 30000) return hit.out;
  const out = await candidateFacets(user, q);
  if (stamp) {
    FACET_CACHE.set(key, { at: Date.now(), out });
    while (FACET_CACHE.size > 30) FACET_CACHE.delete(FACET_CACHE.keys().next().value);
  }
  return out;
}
async function facetsRaw(module, user, q) {
  if (module === 'requirements') return requirementFacets(user, q);
  if (module === 'candidates') return cachedCandidateFacets(user, q);
  // Reports (section 17): counted over the report's own rows — routes/atsReports.js.
  if (module === 'reports') return require('../routes/atsReports').reportFacets(user, q); // eslint-disable-line global-require
  return null;
}
// One company, many locations (2026-10-22): a client option whose name another client also has reads "Name - Location".
async function facetsFor(module, user, q) {
  const out = await facetsRaw(module, user, q);
  try {
    if (out && out.facets && Array.isArray(out.facets.clientId)) out.facets.clientId = await require('./clientLocations').labelClientOptions(out.facets.clientId); // eslint-disable-line global-require
  } catch { /* the plain names then show */ }
  return out;
}

module.exports = { facetsFor, readDash };
