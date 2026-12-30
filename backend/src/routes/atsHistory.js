// ---------------------------------------------------------------------------
// ATS HISTORY (founder 2026-11-18) - /api/ats/history
//
//   GET /search?q=                       one search: clients (name or an OLD name) and requirements (title, code, client) with headline numbers
//   GET /requirement/:id                 the requirement's history: header, funnel, candidate-by-candidate rows, timeline, drop summary
//   GET /requirement/:id/export          the same, as Excel (?format=xlsx|csv), with the filters of the screen
//   GET /client/:id                      the client's history: totals, joinings, drop reasons, agreements, one row per requirement, billing
//   GET /client/:id/export               Excel
//   filters: ?from=&to= | ?period=month|quarter|year, ?recruiter=<user id>, (table only) ?status=joined|dropped|inprocess|selected|left, ?step=<funnel key>, ?sort=&dir=
//
// READ ONLY. Every answer stays inside the login's own scope (requirementWhere / clientWhere / applicationWhere); a recruiter sees only their own
// requirements and candidates, a BDE only the clients of their desk. The Clients part needs the client desk (Client List view). Billing is cut
// for everybody except the roles that already see invoice amounts (Super Admin, Admin, Accounts). A download needs the ATS Reports export right
// and is written to the audit log like every report download. The numbers and the rules are in utils/atsHistory.js.
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth, requireProduct, can } = require('../middleware/auth');
const H = require('../utils/atsHistory');
const P = require('../utils/atsHistoryPeople');
const S = require('../utils/atsSearch');
const OWN = require('../utils/ownOnly');
const { sendBook, formatOf } = require('../utils/exportKit');
const { scopeLabel } = require('../utils/scope');

// the narrow search table is built shortly after start (in slices), so the first search a person types is not the one that pays for it
setTimeout(() => { require('../utils/candidateSearchIndex').ensure().catch(() => {}); }, 8000).unref(); // eslint-disable-line global-require

const router = express.Router();
router.use(requireAuth);
router.use(requireProduct('ats'));
const wrap = (fn) => (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };
router.use((req, res, next) => (H.external(req.user) ? res.status(403).json({ error: 'This is for TeamLink staff.' }) : next()));

const clientDeskOf = (user) => can(user, 'ats', 'clients', 'Client List', 'view');
// a download: the ATS Reports export right; a recruiter downloads their own numbers from My results
async function exportRefusal(user) {
  if (OWN.isOwnOnly(user)) return 'Download your own numbers from My results (Download Excel or PDF).';
  if (!(await can(user, null, 'reports', 'ATS Reports', 'export'))) return "This action isn't included in your role's permissions";
  return null;
}

// "ATS data changed" (utils/atsVersion.js): an open history window or the search page asks this and loads its numbers again when it moved
router.get('/version', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ v: require('../utils/atsVersion').current() }); }); // eslint-disable-line global-require
router.get('/search', wrap(async (req, res) => {
  // the ONE search (utils/atsSearch.js). ?mode=type is the typeahead (5 rows a group, no counts); without it the full results page, with counts, the facets
  // for the filter bar and (?group=candidates&offset=12) a further page of one group. The filters are the page's own parameter names.
  const out = await S.search(req.user, req.query.q, req.query);
  out.canExport = !(await exportRefusal(req.user));
  res.json(out);
}));

// the filtered results as Excel / CSV: what the page lists, every group, with the ATS Reports export right; written to the audit log like every report download
router.get('/search/export', wrap(async (req, res) => {
  const refusal = await exportRefusal(req.user);
  if (refusal) return res.status(403).json({ error: refusal });
  const format = formatOf({ format: req.query.format === 'pdf' ? 'xlsx' : req.query.format });
  if (!format) return res.status(400).json({ error: 'Choose Excel or CSV.' });
  const out = await S.search(req.user, req.query.q, { ...req.query, mode: 'full', exportAll: true, group: undefined, offset: 0 });
  const sheets = out.groups.map((g) => ({
    name: g.title,
    headers: ['Name', 'Code', 'Details', 'Found because', 'Open (address)'],
    rows: g.rows.map((r) => [r.title || r.name, r.code || '', r.sub || '', (r.via || []).join('; '), r.to || '']),
  }));
  if (!sheets.length) sheets.push({ name: 'Results', headers: ['Name', 'Code', 'Details', 'Found because', 'Open (address)'], rows: [] });
  return sendBook(req, res, {
    format, name: `search-${String(req.query.q || 'filtered').slice(0, 30)}`, entity: 'AtsReport', what: `Search results - ${String(req.query.q || 'filtered').slice(0, 60)}`, scope: scopeLabel(req.user, 'ats'), period: null, sheets,
  });
}));

// every candidate of one client / one requirement, in groups that add up (utils/reqPeople.js; founder 2026-12-10)
router.get('/people', wrap(async (req, res) => {
  const out = await require('../utils/reqPeople').people(req.user, req.query || {}); // eslint-disable-line global-require
  if (!out) return res.status(400).json({ error: 'Pick a client or a requirement.' });
  return res.json(out);
}));

// what happened, where it is now and what is next, of one candidate / requirement / client (utils/atsHome.js story; founder 2026-12-11)
router.get('/story/:kind/:id', wrap(async (req, res) => {
  const out = await require('../utils/atsHome').story(req.user, String(req.params.kind), String(req.params.id), { g: String(req.query.g || ''), all: req.query.all === '1' }); // eslint-disable-line global-require
  if (!out) return res.status(404).json({ error: 'Not found.' });
  res.set('Cache-Control', 'no-store');
  return res.json(out);
}));

router.get('/requirement/:id', wrap(async (req, res) => {
  const out = await H.requirementHistory(req.user, req.params.id, req.query || {});
  if (!out) return res.status(404).json({ error: 'That requirement was not found, or it is outside your access.' });
  out.canExport = !(await exportRefusal(req.user));
  return res.json(out);
}));

router.get('/requirement/:id/export', wrap(async (req, res) => {
  const refusal = await exportRefusal(req.user);
  if (refusal) return res.status(403).json({ error: refusal });
  const format = formatOf({ format: req.query.format === 'pdf' ? 'xlsx' : req.query.format });
  if (!format) return res.status(400).json({ error: 'Choose Excel or CSV.' });
  const out = await H.requirementHistory(req.user, req.params.id, { ...(req.query || {}), _export: true });
  if (!out) return res.status(404).json({ error: 'That requirement was not found, or it is outside your access.' });
  return sendFile(req, res, format, out);
}));

// the Replacement table: dropped candidate -> replacement candidate, dates, days to replace
function replacementSheet(rp) {
  if (!rp) return null;
  return {
    name: 'Replacements',
    headers: ['Dropped candidate', 'Replaced by', 'Client', 'Requirement', 'Dropped on', 'Replacement joined on', 'Days to replace', 'Where it stands'],
    rows: (rp.table || []).map((t) => [t.droppedCandidate, t.replacementCandidate || '', t.clientName || '', t.jobTitle || '', t.droppedOn || '', t.replacementJoinedOn || '', t.daysToReplace == null ? '' : t.daysToReplace, t.words || '']),
  };
}

async function sendFile(req, res, format, out) {
  const shown = out.exportRows; // the rows of the screen: the same status / step filter and sort
  const r = out.requirement;
  const p = out.period;
  return sendBook(req, res, {
    format,
    name: `history-${r.reqCode || r.title}`,
    entity: 'AtsReport',
    what: `Requirement history - ${r.reqCode || r.title}`,
    scope: scopeLabel(req.user, 'ats'),
    period: p.from || p.to ? { from: p.from || 'start', to: p.to || 'today' } : null,
    sheets: [
      {
        name: 'Summary',
        headers: ['Item', 'Value'],
        rows: [['Requirement', `${r.reqCode ? `${r.reqCode} · ` : ''}${r.title}`], ['Client', r.client.name], ['Status', r.statusLabel], ['Openings', r.openings], ['Created', r.createdDay || ''], ['Closed', r.closedDay || ''], ['Days open', r.daysOpen === null ? '' : r.daysOpen],
          ['Dropped means', out.definitions.dropped], ['Rows', shown.length]],
      },
      H.funnelSheet(out.funnel),
      { name: 'Candidates', headers: H.ROW_HEADERS, rows: shown.map((x) => H.exportRow(x)) },
      replacementSheet(out.replacements),
    ].filter(Boolean),
  });
}

router.get('/client/:id', wrap(async (req, res) => {
  if (!(await clientDeskOf(req.user))) return res.status(403).json({ error: 'The client history is for the client desk.' });
  const out = await H.clientHistory(req.user, req.params.id, req.query || {});
  if (!out) return res.status(404).json({ error: 'That client was not found, or it is outside your access.' });
  out.canExport = !(await exportRefusal(req.user));
  return res.json(out);
}));

router.get('/client/:id/export', wrap(async (req, res) => {
  if (!(await clientDeskOf(req.user))) return res.status(403).json({ error: 'The client history is for the client desk.' });
  const refusal = await exportRefusal(req.user);
  if (refusal) return res.status(403).json({ error: refusal });
  const format = formatOf({ format: req.query.format === 'pdf' ? 'xlsx' : req.query.format });
  if (!format) return res.status(400).json({ error: 'Choose Excel or CSV.' });
  const out = await H.clientHistory(req.user, req.params.id, req.query || {});
  if (!out) return res.status(404).json({ error: 'That client was not found, or it is outside your access.' });
  const p = out.period;
  const sheets = [
    {
      name: 'Summary',
      headers: ['Item', 'Value'],
      rows: [['Client', out.client.name], ['Requirements opened', out.requirements.opened], ['Requirements closed', out.requirements.closed], ['Average days to fill', out.averages.daysToFill === null ? '' : out.averages.daysToFill],
        ['Average days from share to joining', out.averages.daysShareToJoin === null ? '' : out.averages.daysShareToJoin], ['Dropped means', out.definitions.dropped]],
    },
    H.funnelSheet(out.funnel),
    {
      name: 'Requirements',
      headers: ['Requirement', 'Status', 'Openings', 'Created', 'Closed', 'Days open', 'Sourced', 'Sent to client', 'Shortlisted', 'Interviews', 'Selected', 'Offers', 'Joined', 'Dropped', 'In process'],
      rows: out.requirementRows.map((x) => [`${x.reqCode ? `${x.reqCode} · ` : ''}${x.title}`, x.statusLabel, x.openings, x.createdDay || '', x.closedDay || '', x.daysOpen === null ? '' : x.daysOpen, x.sourced, x.shared, x.shortlisted, x.interviews, x.selected, x.offers, x.joined, x.dropped, x.inProcess]),
    },
    {
      name: 'Joinings',
      headers: ['Candidate', 'Requirement', 'Recruiter', 'Joining date', 'Guarantee ends', 'Guarantee', 'Left on', 'Left because'],
      rows: out.joinings.map((x) => [x.candidate, x.requirement, x.recruiterName || '', x.joinDay || '', x.guaranteeEnd || '', x.guarantee, x.left ? x.left.day || '' : '', x.left ? x.left.reason || '' : '']),
    },
    { name: 'Drop reasons', headers: ['Reason', 'Candidates'], rows: out.dropSummary.byReason.map((x) => [x.reason, x.count]) },
    replacementSheet(out.replacements),
  ].filter(Boolean);
  if (out.billing) {
    sheets.push({ name: 'Billing', headers: ['Candidate', 'Invoice', 'Invoice date', 'Amount', 'Status', 'Paid on'], rows: out.billing.perJoining.map((x) => [x.candidate, x.invoiceNumber || '', x.invoiceDay || '', x.amount === null ? '' : x.amount, x.status, x.paidDay || '']) });
  }
  return sendBook(req, res, {
    format, name: `history-${out.client.name}`, entity: 'AtsReport', what: `Client history - ${out.client.name}`, scope: scopeLabel(req.user, 'ats'), period: p.from || p.to ? { from: p.from || 'start', to: p.to || 'today' } : null, sheets,
  });
}));

// what this login may open (the screens link a name only when it may open it)
router.get('/access', wrap(async (req, res) => res.json(await P.accessInfo(req.user))));

// ---- people and candidates (utils/atsHistoryPeople.js). A name outside the login's scope is answered as "not found", never with a reason.
const NOT_FOUND = (what) => ({ error: `That ${what} was not found, or it is outside your access.` });
const sendPeopleFile = async (req, res, name, what, d, sheets) => {
  const refusal = await exportRefusal(req.user);
  if (refusal) return res.status(403).json({ error: refusal });
  const format = formatOf({ format: req.query.format === 'pdf' ? 'xlsx' : req.query.format });
  if (!format) return res.status(400).json({ error: 'Choose Excel or CSV.' });
  const p = d && d.period ? d.period : {};
  return sendBook(req, res, { format, name, entity: 'AtsReport', what, scope: scopeLabel(req.user, 'ats'), period: p.from || p.to ? { from: p.from || 'start', to: p.to || 'today' } : null, sheets: sheets(d) });
};
router.get('/recruiter/:id', wrap(async (req, res) => {
  const out = await P.recruiterHistory(req.user, req.params.id, req.query || {});
  if (!out) return res.status(404).json(NOT_FOUND('recruiter'));
  out.canExport = !(await exportRefusal(req.user));
  return res.json(out);
}));
router.get('/recruiter/:id/export', wrap(async (req, res) => {
  const refusal = await exportRefusal(req.user);
  if (refusal) return res.status(403).json({ error: refusal });
  const d = await P.recruiterHistory(req.user, req.params.id, req.query || {});
  if (!d) return res.status(404).json(NOT_FOUND('recruiter'));
  return sendPeopleFile(req, res, `history-${d.person.name}`, `Recruiter history - ${d.person.name}`, d, P.recruiterSheets);
}));
router.get('/tl/:id', wrap(async (req, res) => {
  const out = await P.tlHistory(req.user, req.params.id, req.query || {});
  if (!out) return res.status(404).json(NOT_FOUND('team lead'));
  out.canExport = !(await exportRefusal(req.user));
  return res.json(out);
}));
router.get('/tl/:id/export', wrap(async (req, res) => {
  const refusal = await exportRefusal(req.user);
  if (refusal) return res.status(403).json({ error: refusal });
  const d = await P.tlHistory(req.user, req.params.id, req.query || {});
  if (!d) return res.status(404).json(NOT_FOUND('team lead'));
  return sendPeopleFile(req, res, `history-team-${d.person.name}`, `Team history - ${d.person.name}`, d, P.tlSheets);
}));
router.get('/bde/:id', wrap(async (req, res) => {
  const out = await P.bdeHistory(req.user, req.params.id, req.query || {});
  if (!out) return res.status(404).json(NOT_FOUND('BDE'));
  out.canExport = !(await exportRefusal(req.user));
  return res.json(out);
}));
router.get('/bde/:id/export', wrap(async (req, res) => {
  const refusal = await exportRefusal(req.user);
  if (refusal) return res.status(403).json({ error: refusal });
  const d = await P.bdeHistory(req.user, req.params.id, req.query || {});
  if (!d) return res.status(404).json(NOT_FOUND('BDE'));
  return sendPeopleFile(req, res, `history-bde-${d.person.name}`, `BDE history - ${d.person.name}`, d, P.bdeSheets);
}));
router.get('/candidate/:id', wrap(async (req, res) => {
  const out = await P.candidateHistory(req.user, req.params.id);
  if (!out) return res.status(404).json(NOT_FOUND('candidate'));
  out.canExport = !(await exportRefusal(req.user));
  return res.json(out);
}));
router.get('/candidate/:id/export', wrap(async (req, res) => {
  const refusal = await exportRefusal(req.user);
  if (refusal) return res.status(403).json({ error: refusal });
  const d = await P.candidateHistory(req.user, req.params.id);
  if (!d) return res.status(404).json(NOT_FOUND('candidate'));
  return sendPeopleFile(req, res, `history-${d.candidate.name}`, `Candidate history - ${d.candidate.name}`, d, P.candidateSheets);
}));

module.exports = router;
