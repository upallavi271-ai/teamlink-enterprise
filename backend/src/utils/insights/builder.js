// ---------------------------------------------------------------------------
// CUSTOM REPORT BUILDER + "ASK FOR A CHART" (12.02 / 01.12 / 01.15, 2026-11-21).
//
// ONE SMALL QUERY LANGUAGE, BUILT IN CODE. A report is a plain JSON spec:
//   { entity, columns: [field], filters: [{ field, op, value }], range, groupBy, measure: { op, field }, chart, sort, limit }
// Every name in it must be on the whitelist below (ENTITIES); anything else is dropped by clean(). The rows come from the
// SAME scoped report context every ATS report uses (core.ctxFor), so a saved report shared with the team runs in each
// viewer's OWN scope - nobody sees a row they could not see in Reports.
//
// The AI never writes a query. For "ask for a chart" the model is given the question (phone numbers / e-mails masked)
// and the field list, and may only answer with a spec; the spec goes through the same clean() as a hand-built one. When
// no AI answers, a plain keyword reader (parseQuestion) builds the spec in code.
//
// No candidate phone, e-mail, salary or ID is a column here at all (the BDE rule), and no money column exists.
// ---------------------------------------------------------------------------
const C = require('./core');
const M = require('./metrics');

const STAGE_TEXT = (x) => (x.pipe && x.pipe.label) || x.a.stage;
// THE TEAM (founder 2026-12-02: "mfg team recruiter wise november joinings" found nothing - the MFG team fills Non IT Medical jobs): the ATS
// department of the person's team lead, not of the job. Read before each run, kept 10 minutes.
let TEAM_DEPT = { at: 0, map: new Map() };
async function loadTeamDept() {
  if (Date.now() - TEAM_DEPT.at < 10 * 60000) return;
  const prisma = require('../../db'); // eslint-disable-line global-require
  const rows = await prisma.user.findMany({ where: { atsDepartment: { not: null } }, select: { id: true, atsDepartment: true } }).catch(() => []);
  TEAM_DEPT = { at: Date.now(), map: new Map(rows.map((u) => [u.id, u.atsDepartment])) };
}
const teamOf = (x) => (x.tl && x.tl.userId && TEAM_DEPT.map.get(x.tl.userId)) || '—';
const TEAM_FIELD = { label: 'Team (team lead\'s department)', type: 'text', get: teamOf };
// EDUCATION'S TWO TEAMS go by the seat (EDU-1..5 Team A, EDU-6..10 Team B; utils/workers.js eduTeamOfSeat), founder 2026-12-03
const eduTeamOf = (x) => {
  if (!x.req || !/^education$/i.test(String(x.req.department || ''))) return '—';
  const t = require('../workers').eduTeamOfSeat(x.seat || x.req.positionCode); // eslint-disable-line global-require
  return t ? t.team : 'Education (no seat)';
};
const EDU_TEAM_FIELD = { label: 'Education team (A / B)', type: 'text', get: eduTeamOf };
const month = (d) => (d ? String(d).slice(0, 7) : null);
const ENTITIES = {
  applications: {
    label: 'Candidates on requirements',
    fields: {
      candidate: { label: 'Candidate', type: 'text', get: (x, n) => n.get(x.a.candidateId) || '—' },
      requirement: { label: 'Requirement', type: 'text', get: (x) => M.reqLabel(x.req) },
      client: { label: 'Client', type: 'text', get: (x) => x.req.clientName },
      department: { label: 'Department', type: 'text', get: (x) => x.req.department || '—' },
      stage: { label: 'Step', type: 'text', get: STAGE_TEXT },
      source: { label: 'Source', type: 'text', get: (x) => x.source || '—' },
      recruiter: { label: 'Recruiter', type: 'text', get: (x) => (x.recruiter && x.recruiter.label) || '—' },
      tl: { label: 'Team lead', type: 'text', get: (x) => (x.tl && x.tl.label) || '—' },
      team: TEAM_FIELD,
      eduTeam: EDU_TEAM_FIELD,
      bde: { label: 'Client manager (BDE)', type: 'text', get: (x) => (x.bde && x.bde.label) || '—' },
      addedOn: { label: 'Added on', type: 'date', get: (x) => C.istDay(x.a.createdAt) },
      addedMonth: { label: 'Month added', type: 'month', get: (x) => month(C.istDay(x.a.createdAt)) },
      interviewOn: { label: 'Interview date', type: 'date', get: (x) => C.istDay(x.a.interviewAt) },
      offerStatus: { label: 'Offer', type: 'text', get: (x) => x.a.offerStatus || '—' },
      joiningStatus: { label: 'Joining', type: 'text', get: (x) => x.a.joiningStatus || '—' },
      joined: { label: 'Joined', type: 'text', get: (x) => (x.joined ? 'Yes' : 'No') },
      daysInStage: { label: 'Days in this step', type: 'num', get: (x) => x.daysInStage || 0 },
      sentToClient: { label: 'Sent to client', type: 'text', get: (x) => (x.reached('shared') ? 'Yes' : 'No') },
      sentOn: { label: 'Sent to client on', type: 'date', get: (x) => C.istDay(x.crossedAt && x.crossedAt.shared) },
      active: { label: 'In active pipeline', type: 'text', get: (x) => (x.inPipeline ? 'Yes' : 'No') },
    },
    dateField: 'addedOn',
    rows: (ctx) => ctx.apps,
  },
  requirements: {
    label: 'Requirements',
    fields: {
      requirement: { label: 'Requirement', type: 'text', get: (r) => M.reqLabel(r) },
      client: { label: 'Client', type: 'text', get: (r) => r.clientName },
      department: { label: 'Department', type: 'text', get: (r) => r.department || '—' },
      status: { label: 'Status', type: 'text', get: (r) => (M.LIVE.includes(r.status) ? 'Open' : r.status === 'CLOSED' ? 'Closed' : r.status === 'ON_HOLD' ? 'On hold' : 'Not live yet') },
      location: { label: 'Location', type: 'text', get: (r) => r.location || '—' },
      recruiter: { label: 'Recruiter', type: 'text', get: (r) => (r.recruiter && r.recruiter.label) || '—' },
      tl: { label: 'Team lead', type: 'text', get: (r) => (r.tl && r.tl.label) || '—' },
      bde: { label: 'Client manager (BDE)', type: 'text', get: (r) => (r.bde && r.bde.label) || '—' },
      openings: { label: 'Openings', type: 'num', get: (r) => Number(r.openings) || 1 },
      candidates: { label: 'Candidates', type: 'num', get: (r, n, s) => (s.per.get(r.id) || {}).all || 0 },
      sentToClient: { label: 'Sent to client', type: 'num', get: (r, n, s) => (s.per.get(r.id) || {}).shared || 0 },
      filled: { label: 'Joined', type: 'num', get: (r, n, s) => (s.per.get(r.id) || {}).joined || 0 },
      ageDays: { label: 'Days open', type: 'num', get: (r) => r.ageDays },
      addedOn: { label: 'Added on', type: 'date', get: (r) => C.istDay(r.createdAt) },
      addedMonth: { label: 'Month added', type: 'month', get: (r) => month(C.istDay(r.createdAt)) },
      closedOn: { label: 'Closed on', type: 'date', get: (r, n, s) => (r.status === 'CLOSED' ? s.closed.get(r.id) || null : null) },
      closedMonth: { label: 'Month closed', type: 'month', get: (r, n, s) => (r.status === 'CLOSED' ? month(s.closed.get(r.id)) : null) },
    },
    dateField: 'addedOn',
    rows: (ctx) => ctx.reqs,
    prep: async (ctx) => {
      const closed = await closeDays();
      const per = new Map();
      ctx.apps.forEach((x) => {
        const p = per.get(x.req.id) || { all: 0, shared: 0, joined: 0 };
        p.all += 1; if (x.reached('shared')) p.shared += 1; if (x.joined) p.joined += 1;
        per.set(x.req.id, p);
      });
      return { per, closed };
    },
  },
  joinings: {
    label: 'Joinings',
    fields: {
      candidate: { label: 'Candidate', type: 'text', get: (x, n) => n.get(x.a.candidateId) || '—' },
      requirement: { label: 'Requirement', type: 'text', get: (x) => M.reqLabel(x.req) },
      client: { label: 'Client', type: 'text', get: (x) => x.req.clientName },
      department: { label: 'Department', type: 'text', get: (x) => x.req.department || '—' },
      recruiter: { label: 'Recruiter', type: 'text', get: (x) => (x.recruiter && x.recruiter.label) || '—' },
      tl: { label: 'Team lead', type: 'text', get: (x) => (x.tl && x.tl.label) || '—' },
      team: TEAM_FIELD,
      eduTeam: EDU_TEAM_FIELD,
      bde: { label: 'Client manager (BDE)', type: 'text', get: (x) => (x.bde && x.bde.label) || '—' },
      source: { label: 'Source', type: 'text', get: (x) => x.source || '—' },
      joinedOn: { label: 'Joined on', type: 'date', get: (x) => C.joinDayOf(x) },
      joinedMonth: { label: 'Month joined', type: 'month', get: (x) => month(C.joinDayOf(x)) },
      daysToFill: { label: 'Days to fill', type: 'num', get: (x) => { const d = C.joinDayOf(x); return d ? Math.max(0, C.dayDiff(C.istDay(x.req.createdAt), d)) : null; } },
      daysToHire: { label: 'Days to hire', type: 'num', get: (x) => { const d = C.joinDayOf(x); return d ? Math.max(0, C.dayDiff(C.istDay(x.a.createdAt), d)) : null; } },
    },
    dateField: 'joinedOn',
    rows: (ctx) => ctx.apps.filter((x) => x.joined),
  },
  interviews: {
    label: 'Interviews',
    fields: {
      candidate: { label: 'Candidate', type: 'text', get: (x, n) => n.get(x.a.candidateId) || '—' },
      requirement: { label: 'Requirement', type: 'text', get: (x) => M.reqLabel(x.req) },
      client: { label: 'Client', type: 'text', get: (x) => x.req.clientName },
      department: { label: 'Department', type: 'text', get: (x) => x.req.department || '—' },
      recruiter: { label: 'Recruiter', type: 'text', get: (x) => (x.recruiter && x.recruiter.label) || '—' },
      tl: { label: 'Team lead', type: 'text', get: (x) => (x.tl && x.tl.label) || '—' },
      team: TEAM_FIELD,
      eduTeam: EDU_TEAM_FIELD,
      completed: { label: 'Interview completed', type: 'text', get: (x) => (['INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'].includes(x.a.stage) || String(x.a.interviewStatus || '').toUpperCase() === 'COMPLETED' || (x.evs || []).some((e) => e.toStage === 'INTERVIEW_COMPLETED') ? 'Yes' : 'No') },
      status: { label: 'Interview status', type: 'text', get: (x) => x.a.interviewStatus || '—' },
      result: { label: 'Result', type: 'text', get: (x) => x.a.interviewResult || '—' },
      mode: { label: 'Mode', type: 'text', get: (x) => x.a.interviewMode || '—' },
      interviewOn: { label: 'Interview date', type: 'date', get: (x) => C.istDay(x.a.interviewAt) },
      interviewMonth: { label: 'Interview month', type: 'month', get: (x) => month(C.istDay(x.a.interviewAt)) },
    },
    dateField: 'interviewOn',
    rows: (ctx) => ctx.apps.filter((x) => x.a.interviewAt),
  },
  // CLIENTS (founder 2026-12-02: "ey kind of questions adigina answers cheseylaaga vundali"): "which clients have no open requirement",
  // "how many Medical clients" - the clients this login may see (scope clientWhere), with their requirements and joinings counted from
  // the same scoped report rows as everything else here.
  clients: {
    label: 'Clients',
    fields: {
      client: { label: 'Client', type: 'text', get: (c) => c.name },
      department: { label: 'Department', type: 'text', get: (c) => c.ownerDepartment || '—' },
      bde: { label: 'Client manager (BDE)', type: 'text', get: (c) => c.bdeOwner || '—' },
      status: { label: 'Client status', type: 'text', get: (c) => c.status || 'Active' },
      location: { label: 'Location', type: 'text', get: (c) => c.location || '—' },
      hasOpenReq: { label: 'Has an open requirement', type: 'text', get: (c) => (c.openReqs > 0 ? 'Yes' : 'No') },
      openReqs: { label: 'Open requirements', type: 'num', get: (c) => c.openReqs },
      allReqs: { label: 'All requirements', type: 'num', get: (c) => c.allReqs },
      candidates: { label: 'Candidates', type: 'num', get: (c) => c.cands },
      joinings: { label: 'Joinings', type: 'num', get: (c) => c.joins },
      addedOn: { label: 'Added on', type: 'date', get: (c) => C.istDay(c.createdAt) },
      addedMonth: { label: 'Month added', type: 'month', get: (c) => month(C.istDay(c.createdAt)) },
    },
    dateField: 'addedOn',
    load: async (user, ctx) => {
      const prisma = require('../../db'); // eslint-disable-line global-require
      const { clientWhere } = require('../scope'); // eslint-disable-line global-require
      const rows = await prisma.client.findMany({ where: clientWhere(user), select: { id: true, name: true, ownerDepartment: true, bdeOwner: true, status: true, location: true, createdAt: true } });
      const per = new Map(rows.map((c) => [c.id, { ...c, openReqs: 0, allReqs: 0, cands: 0, joins: 0 }]));
      (ctx.reqs || []).forEach((r) => { const c = per.get(r.clientId); if (c) { c.allReqs += 1; if (M.LIVE.includes(r.status)) c.openReqs += 1; } });
      (ctx.apps || []).forEach((x) => { const c = per.get(x.req.clientId); if (c) { c.cands += 1; if (x.joined) c.joins += 1; } });
      return [...per.values()];
    },
  },
};
// the day each requirement was closed (IST), from the audit log; kept 5 minutes
let CLOSE_DAYS = { at: 0, map: new Map() };
async function closeDays() {
  if (Date.now() - CLOSE_DAYS.at < 5 * 60000) return CLOSE_DAYS.map;
  const prisma = require('../../db'); // eslint-disable-line global-require
  const rows = await prisma.$queryRawUnsafe(`SELECT "entityId" AS id, MAX("createdAt") AS at FROM "AuditLog" WHERE "entity" = 'Requirement' AND ("action" LIKE 'Requirement closed%' OR ("fieldLabel" IN ('Status', 'status') AND "toValue" = 'CLOSED')) GROUP BY "entityId"`).catch(() => []);
  const map = new Map(rows.map((r) => [r.id, C.istDay(typeof r.at === 'number' || /^\d+$/.test(String(r.at)) ? Number(r.at) : r.at)]));
  CLOSE_DAYS = { at: Date.now(), map };
  return map;
}
const OPS = {
  text: ['is', 'isnot', 'contains', 'in'],
  num: ['gte', 'lte', 'is'],
  date: ['gte', 'lte'],
  month: ['is', 'gte', 'lte'],
};
const RANGES = ['all', 'today', 'yesterday', 'tomorrow', 'thisWeek', 'lastWeek', 'nextWeek', '7d', '30d', '90d', '180d', '365d', 'thisMonth', 'lastMonth', 'thisYear', 'lastYear', 'custom'];
const CHARTS = ['bar', 'line', 'donut', 'table'];
const MAX_ROWS = 2000;
const MAX_GROUPS = 50;

// The whitelist as the screen needs it.
// THE BDE SIDE NEVER GROUPS BY RECRUITER OR TEAM LEAD (audit 2026-12-07; the same rule as routes/atsReports.js BDE_PEOPLE_FILTERS): a BDE / BDE TL
// login gets client-wise fields only - no Recruiter / Team lead column, filter or grouping, whatever a saved or typed report asks
const BDE_HIDDEN = ['recruiter', 'tl', 'stl'];
const bdeSide = (user) => { try { const fl = require('../clientRedact').privacyFlagsFor(user); return !!(fl && fl.bde); } catch { return false; } }; // eslint-disable-line global-require
function forUser(user, spec) {
  if (!user || !bdeSide(user) || !spec) return spec;
  const columns = (spec.columns || []).filter((k) => !BDE_HIDDEN.includes(k));
  return { ...spec, columns: columns.length ? columns : ['client'], filters: (spec.filters || []).filter((f) => !BDE_HIDDEN.includes(f.field)), groupBy: BDE_HIDDEN.includes(spec.groupBy) ? null : spec.groupBy };
}
function schemaFor(user) {
  const sc = schema();
  if (!user || !bdeSide(user)) return sc;
  return { ...sc, entities: (sc.entities || []).map((e) => ({ ...e, fields: (e.fields || []).filter((f) => !BDE_HIDDEN.includes(f.id)) })) };
}
function schema() {
  return {
    entities: Object.entries(ENTITIES).map(([id, e]) => ({
      id, label: e.label, dateField: e.dateField,
      fields: Object.entries(e.fields).map(([k, f]) => ({ id: k, label: f.label, type: f.type, ops: OPS[f.type] })),
    })),
    ranges: RANGES, charts: CHARTS, measures: ['count', 'sum', 'avg'],
  };
}

const str = (v, n = 120) => String(v === null || v === undefined ? '' : v).slice(0, n);
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
// Anything not on the whitelist is dropped; returns { spec, dropped: [what was dropped] }.
function clean(raw) {
  const dropped = [];
  const r = raw && typeof raw === 'object' ? raw : {};
  const entity = Object.prototype.hasOwnProperty.call(ENTITIES, r.entity) ? r.entity : 'applications';
  if (r.entity && r.entity !== entity) dropped.push(`entity ${str(r.entity, 30)}`);
  const E = ENTITIES[entity];
  const has = (k) => Object.prototype.hasOwnProperty.call(E.fields, k);
  const columns = (Array.isArray(r.columns) ? r.columns : []).map((c) => str(c, 40)).filter((c) => { if (has(c)) return true; dropped.push(`column ${c}`); return false; });
  const filters = (Array.isArray(r.filters) ? r.filters : []).slice(0, 12).map((f) => ({ field: str(f && f.field, 40), op: str(f && f.op, 10), value: f && f.value })).filter((f) => {
    if (!has(f.field) || !OPS[E.fields[f.field].type].includes(f.op)) { dropped.push(`filter ${f.field} ${f.op}`); return false; }
    const t = E.fields[f.field].type;
    if (f.op === 'in') f.value = (Array.isArray(f.value) ? f.value : String(f.value || '').split(',')).map((v) => str(v).trim()).filter(Boolean).slice(0, 30);
    else if (t === 'num') { f.value = Number(f.value); if (!Number.isFinite(f.value)) { dropped.push(`filter ${f.field}`); return false; } } else if (t === 'date') { if (!isDay(f.value)) { dropped.push(`filter ${f.field}`); return false; } } else f.value = str(f.value).trim();
    return true;
  });
  let range = RANGES.includes(r.range) ? r.range : 'all';
  const from = isDay(r.from) ? r.from : null; const to = isDay(r.to) ? r.to : null;
  if (range === 'custom' && !from && !to) range = 'all';
  const groupBy = r.groupBy && has(r.groupBy) && E.fields[r.groupBy].type !== 'num' ? r.groupBy : null;
  if (r.groupBy && !groupBy) dropped.push(`group by ${str(r.groupBy, 30)}`);
  let measure = { op: 'count', field: null };
  if (r.measure && ['sum', 'avg'].includes(r.measure.op) && has(r.measure.field) && E.fields[r.measure.field].type === 'num') measure = { op: r.measure.op, field: r.measure.field };
  // a LINE only for a month-by-month trend; names (recruiters, clients ...) are bars (founder 2026-12-02: a recruiter-wise line, names on top
  // of each other); a donut only for a few groups
  let chart = CHARTS.includes(r.chart) ? r.chart : (groupBy ? (E.fields[groupBy].type === 'month' ? 'line' : 'bar') : 'table');
  if (chart === 'line' && !(groupBy && E.fields[groupBy].type === 'month')) chart = groupBy ? 'bar' : 'table';
  if (chart === 'donut' && !groupBy) chart = 'table';
  const sort = ['value_desc', 'value_asc', 'label_asc', 'label_desc'].includes(r.sort) ? r.sort : (groupBy && E.fields[groupBy].type === 'month' ? 'label_asc' : 'value_desc');
  const limit = Math.max(1, Math.min(groupBy ? MAX_GROUPS : MAX_ROWS, Math.round(Number(r.limit) || (groupBy ? 20 : 500))));
  const title = str(r.title || '', 120).trim();
  // the range is read on this date ("sent to client this week" = the day it was sent, not the day it was added)
  const dateBy = r.dateBy && has(r.dateBy) && E.fields[r.dateBy].type === 'date' && r.dateBy !== E.dateField ? r.dateBy : null;
  const flow = entity === 'requirements' && r.flow === true;
  return {
    spec: {
      entity, columns: columns.length ? columns : Object.keys(E.fields).slice(0, 6), filters, range, ...(range === 'custom' ? { from, to } : {}), ...(dateBy ? { dateBy } : {}), ...(flow ? { flow } : {}), groupBy, measure, chart, sort, limit, ...(title ? { title } : {}),
    },
    dropped,
  };
}

function rangeWindow(spec) {
  const t = C.today();
  const days = { '7d': 7, '30d': 30, '90d': 90, '180d': 180, '365d': 365 }[spec.range];
  if (days) return { from: C.addDays(t, -(days - 1)), to: t };
  if (spec.range === 'today') return { from: t, to: t };
  if (spec.range === 'yesterday') { const y = C.addDays(t, -1); return { from: y, to: y }; }
  if (spec.range === 'tomorrow') { const y = C.addDays(t, 1); return { from: y, to: y }; }
  // a week is Monday to Sunday
  const mon = C.addDays(t, -((new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7));
  if (spec.range === 'thisWeek') return { from: mon, to: C.addDays(mon, 6) };
  if (spec.range === 'lastWeek') return { from: C.addDays(mon, -7), to: C.addDays(mon, -1) };
  if (spec.range === 'nextWeek') return { from: C.addDays(mon, 7), to: C.addDays(mon, 13) };
  if (spec.range === 'lastYear') { const y = Number(t.slice(0, 4)) - 1; return { from: `${y}-01-01`, to: `${y}-12-31` }; }
  if (spec.range === 'thisMonth') return { from: `${t.slice(0, 7)}-01`, to: t };
  if (spec.range === 'lastMonth') {
    const d = new Date(`${t.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1);
    const f = d.toISOString().slice(0, 10); const e = C.addDays(`${t.slice(0, 7)}-01`, -1);
    return { from: f, to: e };
  }
  if (spec.range === 'thisYear') return { from: `${t.slice(0, 4)}-01-01`, to: t };
  if (spec.range === 'custom') return { from: spec.from || '2015-01-01', to: spec.to || t };
  return null;
}
const matchOne = (v, f) => {
  const s = String(v === null || v === undefined ? '' : v);
  const w = f.value;
  switch (f.op) {
    case 'is': return typeof w === 'number' ? Number(v) === w : s.toLowerCase() === String(w).toLowerCase();
    case 'isnot': return s.toLowerCase() !== String(w).toLowerCase();
    case 'contains': return s.toLowerCase().includes(String(w).toLowerCase());
    case 'in': return w.some((x) => s.toLowerCase() === x.toLowerCase());
    case 'gte': return v !== null && v !== undefined && v !== '' && (typeof w === 'number' ? Number(v) >= w : s >= String(w));
    case 'lte': return v !== null && v !== undefined && v !== '' && (typeof w === 'number' ? Number(v) <= w : s <= String(w));
    default: return true;
  }
};

// Run a CLEAN spec over this login's scoped rows.
async function run(user, spec0) {
  const spec = forUser(user, spec0);
  const E = ENTITIES[spec.entity];
  await loadTeamDept();
  const ctx = await C.ctxFor(user, {});
  const prepared = E.prep ? await E.prep(ctx) : {};
  let rows = E.load ? await E.load(user, ctx, prepared) : E.rows(ctx);
  const needNames = Object.prototype.hasOwnProperty.call(E.fields, 'candidate') && (spec.columns.includes('candidate') || spec.groupBy === 'candidate' || spec.filters.some((f) => f.field === 'candidate'));
  const names = needNames ? await C.namesOf(rows.map((x) => x.a && x.a.candidateId)) : new Map();
  const val = (row, k) => E.fields[k].get(row, names, prepared);
  const win = rangeWindow(spec);
  const dateField = spec.dateBy || E.dateField;
  spec.filters.forEach((f) => { rows = rows.filter((x) => matchOne(val(x, f.field), f)); });
  // OPENED AND CLOSED: opened = added in the window, closed = closed in the window (all time: every one, and the closed ones)
  let flowOf = null;
  if (spec.flow) {
    const inW = (d) => !!d && (!win || (d >= win.from && d <= win.to));
    const opened = new Set(rows.filter((x) => (win ? inW(val(x, 'addedOn')) : true)));
    const closedRows = new Set(rows.filter((x) => (win ? inW(val(x, 'closedOn')) : x.status === 'CLOSED')));
    rows = rows.filter((x) => opened.has(x) || closedRows.has(x));
    flowOf = { opened, closed: closedRows };
  } else if (win) rows = rows.filter((x) => { const d = val(x, dateField); return d && d >= win.from && d <= win.to; });
  const columns = spec.columns.map((k) => ({ key: k, label: E.fields[k].label, type: E.fields[k].type }));
  const out = {
    entity: spec.entity, entityLabel: E.label, columns, total: rows.length, window: win, chart: spec.chart,
    title: spec.title || describe(spec),
  };
  if (spec.groupBy) {
    const g = new Map();
    rows.forEach((x) => {
      const k = val(x, spec.groupBy) || '—';
      const e = g.get(k) || { label: k, n: 0, sum: 0, vals: 0 };
      e.n += 1;
      if (spec.measure.field) { const v = Number(val(x, spec.measure.field)); if (Number.isFinite(v)) { e.sum += v; e.vals += 1; } }
      g.set(k, e);
    });
    if (flowOf) {
      g.forEach((e) => { e.opened = 0; e.closed = 0; });
      rows.forEach((x) => { const e = g.get(val(x, spec.groupBy) || '—'); if (flowOf.opened.has(x)) e.opened += 1; if (flowOf.closed.has(x)) e.closed += 1; });
    }
    let groups = [...g.values()].map((e) => ({
      key: e.label,
      label: E.fields[spec.groupBy].type === 'month' && e.label !== '—' ? C.monthLabel(e.label) : e.label,
      value: spec.measure.op === 'sum' ? Math.round(e.sum * 10) / 10 : spec.measure.op === 'avg' ? (e.vals ? Math.round((e.sum / e.vals) * 10) / 10 : 0) : e.n,
      count: e.n,
      ...(flowOf ? { value: e.opened, opened: e.opened, closed: e.closed } : {}),
    }));
    const cmp = {
      value_desc: (a, b) => b.value - a.value, value_asc: (a, b) => a.value - b.value,
      label_asc: (a, b) => String(a.key).localeCompare(String(b.key)), label_desc: (a, b) => String(b.key).localeCompare(String(a.key)),
    }[spec.sort];
    groups.sort(cmp);
    out.groupCount = groups.length;
    groups = groups.slice(0, spec.limit);
    out.groupBy = { key: spec.groupBy, label: E.fields[spec.groupBy].label };
    out.measure = { ...spec.measure, label: spec.measure.op === 'count' ? 'Count' : `${spec.measure.op === 'sum' ? 'Total' : 'Average'} ${E.fields[spec.measure.field].label.toLowerCase()}` };
    out.groups = groups;
  }
  const lim = spec.groupBy ? MAX_ROWS : spec.limit;
  out.rows = rows.slice(0, lim).map((x) => columns.map((c) => {
    const v = val(x, c.key);
    return c.type === 'month' && v ? C.monthLabel(v) : (v === undefined ? null : v);
  }));
  out.cut = rows.length > out.rows.length;
  if (flowOf) out.flow = { opened: flowOf.opened.size, closed: flowOf.closed.size };
  if (!spec.groupBy && spec.measure.field) {
    const vals = rows.map((x) => Number(val(x, spec.measure.field))).filter(Number.isFinite);
    out.value = spec.measure.op === 'sum' ? Math.round(vals.reduce((n, v) => n + v, 0) * 10) / 10 : (vals.length ? Math.round((vals.reduce((n, v) => n + v, 0) / vals.length) * 10) / 10 : null);
  }
  out.answer = answerOf(spec, out);
  return out;
}

// THE ANSWER IN ONE LINE, made in code from the rows (never by the AI): "134 requirements (status Open, department Medical)."
const WHEN = {
  all: '', today: 'today', yesterday: 'yesterday', tomorrow: 'tomorrow', thisWeek: 'this week', lastWeek: 'last week', nextWeek: 'next week', '7d': 'in the last 7 days',
  '30d': 'in the last 30 days', '90d': 'in the last 90 days', '180d': 'in the last 6 months', '365d': 'in the last 12 months', thisMonth: 'this month', lastMonth: 'last month',
  thisYear: 'this year', lastYear: 'last year',
};
const fmtDay = (d) => (d ? `${Number(d.slice(8, 10))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : '');
function whenText(spec, win) {
  if (spec.range === 'custom') return `from ${fmtDay(win && win.from)} to ${fmtDay(win && win.to)}`;
  const w = WHEN[spec.range] || '';
  return w && win && !['today', 'yesterday', 'tomorrow'].includes(spec.range) && win.from !== win.to ? `${w} (${fmtDay(win.from)} - ${fmtDay(win.to)})` : (w && win ? `${w} (${fmtDay(win.from)})` : w);
}
function answerOf(spec, out) {
  const E = ENTITIES[spec.entity];
  const opWord = { is: '', isnot: 'not ', contains: 'name has ', in: 'one of ', gte: 'at least ', lte: 'at most ' };
  const fl = spec.filters.map((f) => `${E.fields[f.field].label.toLowerCase()}: ${opWord[f.op] || ''}${Array.isArray(f.value) ? f.value.join(' / ') : f.value}`);
  const when = whenText(spec, out.window);
  const dateWord = spec.dateBy ? ` (by ${E.fields[spec.dateBy].label.toLowerCase()})` : '';
  const tail = `${fl.length ? ` - ${fl.join(', ')}` : ''}${when ? `, ${when}${dateWord}` : ''}`;
  if (out.flow) {
    const head = `Requirements opened: ${out.flow.opened}, closed: ${out.flow.closed}${tail || ' (all time)'}.`;
    if (!spec.groupBy || !out.groups || !out.groups.length) return head;
    return `${head} By ${E.fields[spec.groupBy].label.toLowerCase()}: ${out.groups.slice(0, 8).map((x) => `${x.label} - opened ${x.opened}, closed ${x.closed}`).join('; ')}${out.groupCount > 8 ? ' …' : ''}.`;
  }
  if (spec.groupBy && out.groups) {
    const g = out.groups;
    if (!g.length) return `None found${tail}.`;
    const what = spec.measure.op === 'count' ? E.label.toLowerCase() : out.measure.label.toLowerCase();
    const top = g.slice(0, 5).map((x) => `${x.label}: ${x.value}`).join('; ');
    return `${E.label} by ${E.fields[spec.groupBy].label.toLowerCase()}${tail}. ${out.total} ${E.label.toLowerCase()} in all across ${out.groupCount} ${E.fields[spec.groupBy].label.toLowerCase()} group(s). Highest: ${top}${out.groupCount > 5 ? ' …' : ''} (${what}).`;
  }
  if (spec.measure.field) return `${out.measure ? out.measure.label : `${spec.measure.op === 'sum' ? 'Total' : 'Average'} ${E.fields[spec.measure.field].label.toLowerCase()}`}: ${out.value === null || out.value === undefined ? 'no data' : out.value} (${out.total} ${E.label.toLowerCase()}${tail}).`;
  return `${out.total} ${E.label.toLowerCase()}${tail}.`;
}

function describe(spec) {
  const E = ENTITIES[spec.entity];
  const what = spec.measure.op === 'count' ? E.label : `${spec.measure.op === 'sum' ? 'Total' : 'Average'} ${E.fields[spec.measure.field].label.toLowerCase()}`;
  const by = spec.groupBy ? ` by ${E.fields[spec.groupBy].label.toLowerCase()}` : '';
  const when = { today: ', today', yesterday: ', yesterday', tomorrow: ', tomorrow', thisWeek: ', this week', lastWeek: ', last week', nextWeek: ', next week', lastYear: ', last year', all: '', '7d': ', last 7 days', '30d': ', last 30 days', '90d': ', last 90 days', '180d': ', last 6 months', '365d': ', last 12 months', thisMonth: ', this month', lastMonth: ', last month', thisYear: ', this year', custom: `, ${spec.from || '…'} to ${spec.to || 'today'}` }[spec.range];
  return `${what}${by}${when}`;
}

// --- "Ask for a chart" ------------------------------------------------------------------------------
// The keyword reader: always there, and the answer when no AI responds.
function parseQuestion(q, forceEntity = null) {
  const t = ` ${String(q || '').toLowerCase().replace(/[?!.,;:()]/g, ' ').replace(/\s+/g, ' ')} `;
  let entity = 'applications';
  let strong = false;
  const JOIN = /\bjoin(ed|ing|ings|ers|ee|ees)?\b|\bhires?\b|\bhired\b|placements?|(days|time) to (fill|hire)/;
  const IV = /\binterviews?\b/;
  // a question ABOUT clients ("which clients have no open requirement", "how many medical clients")
  const CLIENTQ = /\b(how many|which|list|show|count|number of|total|all)\s+(of\s+)?(the\s+|our\s+)?(\w+\s+){0,2}clients?\b|\bclients?\s+(with|without|having|that|who|which|where|have|has)\b/;
  const REQW = /\b(requirements?|reqs?|jobs?|openings?|vacanc(y|ies)|positions?)\b/;
  const CANDW = /\b(candidates?|profiles?|cvs?|resumes?|applications?|submi(t|ts|tted|ssions?)|sent to (the )?clients?|pipeline)\b/;
  const onlyClients = /\bclients?\b/.test(t) && !/\b(by|per|each|every)\s+clients?\b|client[- ]?wise/.test(t) && !REQW.test(t) && !CANDW.test(t);
  if (forceEntity && ENTITIES[forceEntity]) entity = forceEntity;
  else if (JOIN.test(t)) { entity = 'joinings'; strong = true; } else if (IV.test(t)) { entity = 'interviews'; strong = true; } else if (onlyClients) { entity = 'clients'; strong = true; } else if (IV.test(t)) { entity = 'interviews'; strong = true; } else if (CLIENTQ.test(t) && !/\b(candidates?|profiles?|cvs?|resumes?)\b/.test(t)) { entity = 'clients'; strong = true; } else if (/\b(requirements?|reqs?|jobs?|openings?|vacanc(y|ies)|positions?)\b/.test(t)) { entity = 'requirements'; strong = true; } else if (/\b(candidates?|profiles?|cvs?|resumes?|applications?|submi(t|ts|tted|ssions?)|sent to (the )?clients?|shared|pipeline)\b/.test(t)) strong = true;
  const E = ENTITIES[entity];
  const by = [
    [/\b(by|per|each|wise|every)\s+(month|monthly)|month[- ]?wise|month by month|trend|over time/, E.fields.joinedMonth ? 'joinedMonth' : E.fields.interviewMonth ? 'interviewMonth' : 'addedMonth'],
    [/\b(by|per|each)\s+client|client[- ]?wise/, 'client'],
    [/\b(by|per|each)\s+recruiter|recruiter[- ]?wise/, 'recruiter'],
    [/\b(by|per|each)\s+(team lead|tl|team)\b|tl[- ]?wise|team[- ]?wise|team lead[- ]?wise/, 'tl'],
    [/\b(by|per|each)\s+(bde|client manager)|bde[- ]?wise/, 'bde'],
    [/\b(by|per|each)\s+source|source[- ]?wise|where .* come from/, 'source'],
    [/\b(by|per|each)\s+department|department[- ]?wise|dept[- ]?wise/, 'department'],
    [/\b(by|per|each)\s+(stage|step)|stage[- ]?wise|(by|per) status|status[- ]?wise/, E.fields.stage ? 'stage' : 'status'],
    [/\b(by|per|each)\s+location|location[- ]?wise/, 'location'],
    [/\b(by|per|each)\s+(result|outcome)/, 'result'],
    [/\b(by|per|each)\s+(mode)/, 'mode'],
  ].find(([re, k]) => re.test(t) && E.fields[k])
    // "which recruiter has the most joinings", "top client", "best source", "least ... team lead"
    || [[/recruiter/, 'recruiter'], [/\b(team lead|tl|team)\b/, 'tl'], [/\b(bde|client manager)\b/, 'bde'], [/\bclient\b/, 'client'], [/\bsource\b/, 'source'], [/\bdepartment\b/, 'department'], [/\blocation\b/, 'location']]
      .find(([re, k]) => /\b(which|most|highest|top|best|least|lowest|maximum|minimum|rank|ranking|leaderboard)\b/.test(t) && re.test(t) && E.fields[k] && !(entity === 'clients' && k === 'client'))
    // "top 10 sources by joinings", "which clients ...": the plural noun names the grouping
    || [[/ sources /, 'source'], [/ clients /, 'client'], [/ recruiters /, 'recruiter'], [/ departments /, 'department'], [/ locations /, 'location']].find(([re, k]) => re.test(t) && E.fields[k] && entity !== 'clients');
  const range = /\btoday\b|\btoday'?s\b/.test(t) ? 'today' : /\byesterday\b/.test(t) ? 'yesterday' : /\btomorrow\b/.test(t) ? 'tomorrow'
    : /\bthis week\b|\bcurrent week\b/.test(t) ? 'thisWeek' : /\blast week\b|\bprevious week\b/.test(t) ? 'lastWeek' : /\bnext week\b/.test(t) ? 'nextWeek'
      : /last 7 days|past week|past 7 days/.test(t) ? '7d' : /last 30 days|past month|last one month|past 30 days/.test(t) ? '30d' : /last 90 days|last 3 months|last quarter|past 3 months/.test(t) ? '90d'
        : /last 6 months|past 6 months/.test(t) ? '180d' : /last 12 months|past year|past 12 months/.test(t) ? '365d' : /\blast year\b|\bprevious year\b/.test(t) ? 'lastYear' : /this month|current month/.test(t) ? 'thisMonth' : /last month|previous month/.test(t) ? 'lastMonth' : /this year|current year/.test(t) ? 'thisYear' : 'all';
  let from = null; let to = null;
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const m0 = /\b(january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\b(?:\s*[-']?\s*(\d{4}|\d{2})\b)?|\b(?:in|of|for|during)\s+(may)\b(?:\s*[-']?\s*(\d{4}|\d{2})\b)?/.exec(t);
  const mm = m0 ? [m0[0], m0[1] || m0[3], m0[2] || m0[4]] : null;
  let range2 = range;
  if (range === 'all' && mm) {
    const mi = MON.indexOf(mm[1].slice(0, 3));
    const now = C.today(); const cy = Number(now.slice(0, 4)); const cm = Number(now.slice(5, 7));
    let y = mm[2] ? Number(mm[2].length === 2 ? `20${mm[2]}` : mm[2]) : (mi + 1 <= cm ? cy : cy - 1);
    if (!(y >= 2015 && y <= 2100)) y = cy;
    from = `${y}-${String(mi + 1).padStart(2, '0')}-01`;
    to = C.addDays(mi === 11 ? `${y + 1}-01-01` : `${y}-${String(mi + 2).padStart(2, '0')}-01`, -1);
    range2 = 'custom';
  } else if (range === 'all') {
    // A YEAR typed alone ("2025 joinings", founder 2026-12-02: it was read as this year): that calendar year; a financial year
    // ("FY 2025-26", "2025-26", "financial year 2025") = 1 April to 31 March
    const fy = /\b(?:fy|financial year|f\.y\.?)\s*'?(20\d{2})(?:\s*[-/]\s*(\d{2}|20\d{2}))?\b|\b(20\d{2})\s*[-/]\s*(\d{2})\b/.exec(t);
    const yr = /\b(20\d{2})\b/.exec(t);
    if (fy) {
      const y = Number(fy[1] || fy[3]);
      from = `${y}-04-01`; to = `${y + 1}-03-31`; range2 = 'custom';
    } else if (yr && Number(yr[1]) >= 2015 && Number(yr[1]) <= 2100) {
      from = `${yr[1]}-01-01`; to = `${yr[1]}-12-31`; range2 = 'custom';
    }
  }
  const filters = [];
  let dateBy = null;
  let eduBy = false;
  const OPENED = /\b(opened|raised|received|created|added|new|came|posted)\b/.test(t);
  const CLOSEW = /\bclos(e|ed|es|ing|ure|ures)\b/.test(t);
  const flow = entity === 'requirements' && (OPENED || (/\bopen\b/.test(t) && CLOSEW));
  if (entity === 'requirements' && !flow && /\b(open|live|active|running)\b/.test(t)) filters.push({ field: 'status', op: 'is', value: 'Open' });
  if (entity === 'requirements' && !flow && CLOSEW) { filters.push({ field: 'status', op: 'is', value: 'Closed' }); if (range2 !== 'all') dateBy = 'closedOn'; }
  if (entity === 'requirements' && /\bon ?hold\b/.test(t)) filters.push({ field: 'status', op: 'is', value: 'On hold' });
  if (entity === 'clients') {
    if (/\b(no|without|zero|not any|nil)\s+(\w+\s+)?(open\s+|live\s+|active\s+)?(requirements?|reqs?|jobs?|openings?)\b|\bno req\b/.test(t)) filters.push({ field: 'hasOpenReq', op: 'is', value: 'No' });
    else if (/\b(with|having|has|have)\s+(an?\s+)?(open|live|active)\s+(requirements?|reqs?|jobs?)\b/.test(t)) filters.push({ field: 'hasOpenReq', op: 'is', value: 'Yes' });
    if (/\binactive\b/.test(t)) filters.push({ field: 'status', op: 'is', value: 'Inactive' });
    else if (/\bactive clients?\b/.test(t)) filters.push({ field: 'status', op: 'is', value: 'Active' });
  }
  if (entity === 'applications' && /\bsubmi(t|ts|tted|ssions?)\b|\bsen[dt]\b.*\bclients?\b|shared (with|to) (the )?clients?|\bcvs? sent\b|profiles? sent/.test(t)) {
    filters.push({ field: 'sentToClient', op: 'is', value: 'Yes' });
    if (range2 !== 'all') dateBy = 'sentOn';
  }
  if (entity === 'applications' && /\b(active|live|in) pipeline\b|\bactive (candidates|profiles)\b/.test(t)) filters.push({ field: 'active', op: 'is', value: 'Yes' });
  // the department named in the question
  const D = deptOf(q);
  // "completed / done / attended interviews": only the ones that happened (the dashboard's Interviews completed rule)
  if (entity === 'interviews' && /\b(completed|complete|done|attended|happened|finished)\b/.test(t)) filters.push({ field: 'completed', op: 'is', value: 'Yes' });
  if (E.fields.eduTeam) {
    const ta = /\bteam[\s-]*a\b/.test(t); const tb = /\bteam[\s-]*b\b/.test(t);
    if (ta && tb) { eduBy = true; if (E.fields.department) filters.push({ field: 'department', op: 'is', value: 'Education' }); }
    else if (ta) filters.push({ field: 'eduTeam', op: 'is', value: 'Edu Team A' });
    else if (tb) filters.push({ field: 'eduTeam', op: 'is', value: 'Edu Team B' });
  }
  const teamWord = D && E.fields.team && /\b(mfg|manufacturing|medical|med|education|edu|non[- ]?it(\s+medical)?|it)\s+teams?\b/.test(t);
  // the Non IT Medical jobs are the MFG team's desk: "non it team" = the Manufacturing team
  if (D && teamWord) filters.push({ field: 'team', op: 'is', value: D === 'Non IT Medical' ? 'Manufacturing' : D });
  else if (D && E.fields.department && !(by && by[1] === 'department')) filters.push({ field: 'department', op: 'is', value: D });
  let measure = { op: 'count' };
  if (entity === 'joinings' && /(average|avg|usual|mean).*(days|time)|time to (fill|hire)/.test(t)) measure = { op: 'avg', field: /hire/.test(t) ? 'daysToHire' : 'daysToFill' };
  if (entity === 'requirements' && /openings/.test(t) && /(total|sum|how many)/.test(t)) measure = { op: 'sum', field: 'openings' };
  const chart = /\b(pie|donut|share)\b/.test(t) ? 'donut' : /\bline\b|trend/.test(t) ? 'line' : /\btable|list\b/.test(t) && !by ? 'table' : undefined;
  const top = /\btop\s+(\d{1,2})\b/.exec(t);
  const columns = entity === 'clients' ? ['client', 'department', 'bde', 'status', 'openReqs', 'allReqs', 'joinings'] : undefined;
  return { entity, strong, ...(flow ? { flow: true } : {}), groupBy: eduBy ? 'eduTeam' : (by ? by[1] : null), range: range2, ...(range2 === 'custom' ? { from, to } : {}), filters, measure, chart, ...(dateBy ? { dateBy } : {}), ...(columns ? { columns } : {}), ...(top ? { limit: Number(top[1]) } : {}) };
}
// Medical / Education / Manufacturing / IT / Non IT Medical, as the question names it
function deptOf(q) {
  const raw = String(q || '');
  const t = ` ${raw.toLowerCase()} `;
  if (/non[- ]?it[- ]?medical|non[- ]it med/.test(t)) return 'Non IT Medical';
  if (/\bmedical\b|\bmed\b|\bhealthcare\b|\bhospital(s)?\b/.test(t)) return 'Medical';
  if (/\beducation\b|\bedu\b|\bcolleges?\b/.test(t)) return 'Education';
  if (/\bmanufacturing\b|\bmfg\b|\bnon[- ]?it\b/.test(t)) return 'Manufacturing';
  if (/\bIT\b/.test(raw) || /\bit (department|dept|team|jobs?|requirements?|reqs?|clients?|recruit\w*)\b/.test(t)) return 'IT';
  return null;
}

// A PERSON NAMED IN THE QUESTION ("Bhavana team", "joinings of Sowmya") -> a filter on the team lead / recruiter / BDE whose name has it.
const NOT_NAMES = new Set('open closed team lead client clients joined joining joinings interview interviews today week month year total count number which most highest lowest least list show medical education manufacturing department recruiter recruiters profile profiles candidate candidates requirement requirements active inactive hold status submitted sent with without have has from this last next their they them what when where give tell many much about'.split(' '));
let PEOPLE = { at: 0, list: [] };
async function peopleNamed(question) {
  if (Date.now() - PEOPLE.at > 10 * 60000) {
    const prisma = require('../../db'); // eslint-disable-line global-require
    const rows = await prisma.user.findMany({ where: { atsRole: { not: null } }, select: { name: true, atsRole: true } }).catch(() => []);
    PEOPLE = { at: Date.now(), list: rows.filter((u) => u.name) };
  }
  const words = String(question || '').toLowerCase().replace(/[^a-z\s.]/g, ' ').split(/[\s.]+/).filter((w) => w.length >= 4 && !NOT_NAMES.has(w));
  const hits = [];
  words.forEach((w) => {
    const who = PEOPLE.list.filter((u) => String(u.name).toLowerCase().split(/[\s.]+/).includes(w));
    if (who.length) hits.push({ word: w, roles: [...new Set(who.map((u) => u.atsRole))] });
  });
  return hits;
}

// THE QUESTION'S OWN WORDS WIN (founder 2026-12-02): the department, the time ("today", "this week"), the grouping ("which recruiter ...")
// and a person it names are read in code and override / complete whatever the AI made of it - the AI only fills what the words leave open.
const bareId = (v) => (typeof v === 'string' ? v.split(':')[0].trim() : v); // the AI sometimes answers "client:text"
async function enforce(raw, question) {
  const first = parseQuestion(maskPii(question));
  let spec = raw && typeof raw === 'object' ? { ...raw } : {};
  spec.entity = bareId(spec.entity);
  spec.groupBy = bareId(spec.groupBy) || null;
  if (Array.isArray(spec.filters)) spec.filters = spec.filters.map((f) => (f && typeof f === 'object' ? { ...f, field: bareId(f.field) } : f));
  if (first.strong && first.entity !== spec.entity) spec = { ...first, title: '' };
  if (!ENTITIES[spec.entity]) spec = { ...first };
  // the words read again for the entity it ended up as
  const local = spec.entity === first.entity ? first : parseQuestion(maskPii(question), spec.entity);
  const E = ENTITIES[spec.entity] || ENTITIES.applications;
  const q0 = ` ${String(question || '').toLowerCase()} `;
  // no time word in the question = all time (the AI must not invent "last week")
  const TIMEW = /\b(today|yesterday|tomorrow|day|days|week|weeks|month|months|year|years|quarter|since|between|from|till|until|before|after|ytd|mtd|january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec|\d{4})\b|\b(in|of|for|during) may\b/;
  if (local.range === 'all' && !TIMEW.test(q0)) { spec.range = 'all'; delete spec.from; delete spec.to; }
  // "how many ..." with no "by / per / wise" = one number, not a grouping
  if (!local.groupBy && /\b(how many|how much|count|number of|total)\b/.test(q0) && !/\b(by|per|each|wise|breakdown|split|which|top|most|least|highest|lowest)\b/.test(q0)) spec.groupBy = null;
  // an AI filter stays only when its value is words of the question itself (it invented "client is Medical", "month joined = November"):
  // a month field takes only "2026-11"; the department named in the question is the department, never a client or a person
  const dep = deptOf(question);
  const filters = (Array.isArray(spec.filters) ? spec.filters : []).filter((f) => {
    if (!f || !E.fields[f.field]) return false;
    const ty = E.fields[f.field].type;
    const vals = (Array.isArray(f.value) ? f.value : [f.value]).map((v) => String(v == null ? '' : v).toLowerCase().trim()).filter(Boolean);
    if (!vals.length) return false;
    if (ty === 'month') return vals.every((v) => /^\d{4}-\d{2}$/.test(v));
    if (ty === 'num' || ty === 'date') return true;
    if (dep && f.field !== 'department' && vals.some((v) => v === dep.toLowerCase())) return false;
    // department words are never a client / person ("non it" as a client name), and a team is only ever a department
    const DEPT_WORDS = /^(non[- ]?it( medical)?|medical|med|education|edu|manufacturing|mfg|it|hospitals?|colleges?|healthcare)$/;
    if (['client', 'recruiter', 'tl', 'bde', 'source', 'location'].includes(f.field) && vals.some((v) => DEPT_WORDS.test(v))) return false;
    if (f.field === 'team' && !vals.every((v) => ['medical', 'education', 'manufacturing', 'it', 'non it medical', 'r&d', 'bde', 'hr'].includes(v))) return false;
    return vals.every((v) => q0.includes(v));
  });
  if (spec.groupBy && ((spec.entity === 'clients' && spec.groupBy === 'client') || !E.fields[spec.groupBy])) spec.groupBy = null;
  // "opened and closed" (founder 2026-12-02: "ey client, ey month lo enni reqs open chesaru, enni close chesaru"): both numbers
  // the time comes from the question's words (the window): the AI's own month / date filters go (it wrote "2023-11" for "november")
  if (local.range !== 'all') for (let i = filters.length - 1; i >= 0; i -= 1) if (['month', 'date'].includes(E.fields[filters[i].field].type)) filters.splice(i, 1);
  // a person's name is matched by part ("Sowmya" = "Thipparthi Sowmya")
  filters.forEach((f) => { if (['recruiter', 'tl', 'bde', 'client'].includes(f.field) && f.op === 'is') f.op = 'contains'; });
  if (spec.entity === 'requirements' && local.flow) { spec.flow = true; for (let i = filters.length - 1; i >= 0; i -= 1) if (filters[i].field === 'status') filters.splice(i, 1); }
  const put =(f) => { const i = filters.findIndex((x) => x.field === f.field); if (i >= 0) filters[i] = f; else filters.push(f); };
  local.filters.forEach(put);
  const teamF = local.filters.find((f) => f.field === 'team');
  if (teamF) for (let i = filters.length - 1; i >= 0; i -= 1) if (filters[i].field === 'department' && String(filters[i].value).toLowerCase() === String(teamF.value).toLowerCase()) filters.splice(i, 1);
  if (local.range !== 'all') { spec.range = local.range; delete spec.from; delete spec.to; if (local.range === 'custom') { spec.from = local.from; spec.to = local.to; } }
  if (local.dateBy) spec.dateBy = local.dateBy;
  if (local.groupBy && E.fields[local.groupBy]) spec.groupBy = local.groupBy;
  if (spec.groupBy && filters.some((f) => f.field === spec.groupBy && f.op === 'is')) spec.groupBy = null;
  if (local.limit) spec.limit = local.limit;
  if (local.columns && !spec.columns) spec.columns = local.columns;
  // a named person
  const t = ` ${String(question || '').toLowerCase()} `;
  const hits = await peopleNamed(question).catch(() => []);
  hits.forEach((h) => {
    let field = 'recruiter';
    if (/\b(team|tl|team lead|lead)\b/.test(t) || (h.roles.every((r) => ['TL', 'STL'].includes(r)) && !/recruiter/.test(t))) field = 'tl';
    if (h.roles.every((r) => r === 'BDE') || /\b(bde|client manager)\b/.test(t)) field = 'bde';
    if (!E.fields[field]) field = E.fields.recruiter ? 'recruiter' : null;
    if (!field) return;
    ['recruiter', 'tl', 'bde', 'client'].forEach((k) => { const i = filters.findIndex((x) => x.field === k && String(x.value || '').toLowerCase().includes(h.word)); if (i >= 0) filters.splice(i, 1); }); // "usha team" is a person, never a client
    put({ field, op: 'contains', value: h.word });
  });
  // A CLIENT NAMED IN THE QUESTION ("Nova requirements opened and closed"): a word of 4+ letters that is in a client's name (and not a
  // person's, a department's, a month's or an ordinary question word) filters on that client
  if (E.fields.client && spec.entity !== 'clients' && !filters.some((f) => f.field === 'client') && !hits.length) {
    const cw = await clientWord(question).catch(() => null);
    if (cw) put({ field: 'client', op: 'contains', value: cw });
  }
  spec.filters = filters;
  if (spec.title && (local.strong || local.range !== 'all')) delete spec.title;
  return spec;
}

let CLIENT_WORDS = { at: 0, list: [] };
const NOT_CLIENT = new Set('requirements requirement opened closed close open wise client clients joinings joining joined interviews interview month year week today november october september december january february march april june july august team recruiter recruiters which many show list total count number hospital hospitals college colleges institute medical education manufacturing sciences engineering technology school group with from this last next have were what came added raised received created posted give'.split(' '));
async function clientWord(question) {
  if (Date.now() - CLIENT_WORDS.at > 10 * 60000) {
    const prisma = require('../../db'); // eslint-disable-line global-require
    const rows = await prisma.client.findMany({ select: { name: true } }).catch(() => []);
    CLIENT_WORDS = { at: Date.now(), list: rows.map((r) => String(r.name || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) };
  }
  const words = String(question || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !NOT_CLIENT.has(w) && !NOT_NAMES.has(w));
  for (const w of words) {
    const n = CLIENT_WORDS.list.filter((ws) => ws.includes(w)).length;
    if (n >= 1 && n <= 15) return w;
  }
  return null;
}

// "Is this a question for the numbers?" - an ATS word and a counting / ranking word (the AI Assistant hands these to the builder)
function looksLikeAtsNumbers(q) {
  const t = ` ${String(q || '').toLowerCase()} `;
  if (/\b(leave|attendance|salary|payroll|payslip|invoice|payment|expense|employee|holiday|shift|biometric|gst|tds|agreement|password)\b/.test(t)) return false;
  const noun = /\b(requirements?|reqs?|jobs?|openings?|vacanc(y|ies)|positions?|candidates?|profiles?|cvs?|resumes?|applications?|interviews?|joinings?|joined|joinees?|hires?|hired|placements?|clients?|submissions?|submitted|sent to client|pipeline|offers?|selected|rejected|shortlisted)\b/;
  const ask = /\b(how many|how much|count|number of|total|which|top|most|least|highest|lowest|best|list|show|give|by|wise|per|breakdown|split|compare|trend)\b/;
  return noun.test(t) && ask.test(t);
}

const maskPii = (s) => String(s || '').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/\+?\d[\d\s-]{7,}\d/g, '[number]').slice(0, 400);
async function specFromQuestion(question) {
  const r0 = await specFromQuestionRaw(question);
  return { ...r0, raw: await enforce(r0.raw, question) };
}
async function specFromQuestionRaw(question) {
  const q = maskPii(question);
  const local = parseQuestion(q);
  let viaAi = false; let note = '';
  try {
    const fastAi = require('../fastAi'); // eslint-disable-line global-require
    const sc = schema();
    const system = [
      'You turn a recruitment manager\'s question into a JSON chart spec. Reply with JSON only, no words.',
      'Shape: {"entity": one of the entity ids, "groupBy": a field id or null, "range": one of the ranges, "filters": [{"field","op","value"}], "measure": {"op":"count"|"sum"|"avg","field": a num field or null}, "chart": "bar"|"line"|"donut"|"table", "limit": number, "title": short title}.',
      'Use ONLY these ids:', JSON.stringify(sc.entities.map((e) => ({ id: e.id, label: e.label, fields: e.fields.map((f) => `${f.id}:${f.type}`) }))),
      `Ranges: ${sc.ranges.join(', ')}. Text filters use op is|isnot|contains|in. A month field groups by month (use chart line for a trend).`,
    ].join('\n');
    const r = await fastAi.chat(system, [{ role: 'user', content: q }], { json: true, temperature: 0, maxTokens: 300, fallbackToApp: false, deadlineMs: 15000, timeoutMs: 12000 });
    const m = /\{[\s\S]*\}/.exec(String(r.text || ''));
    if (m) { const parsed = JSON.parse(m[0]); viaAi = true; note = `Built by ${r.provider}`; return { raw: parsed, viaAi, note }; }
  } catch (e) { note = 'Built from the words of the question (the AI did not answer)'; }
  return { raw: local, viaAi, note: note || 'Built from the words of the question' };
}

module.exports = { ENTITIES, schema, schemaFor, forUser, clean, run, describe, parseQuestion, specFromQuestion, maskPii, rangeWindow, enforce, deptOf, looksLikeAtsNumbers, answerOf };
