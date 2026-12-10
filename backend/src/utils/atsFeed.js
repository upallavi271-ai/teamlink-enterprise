// ---------------------------------------------------------------------------
// COMPLETE HISTORY ON THE ATS DASHBOARD (founder 2026-12-10: "clear ga, normal ga dashboard lo complete history kanipinchali").
//
// One list, newest first: what happened, whose profile, which client and requirement, who did it, and when. Read only, from what the app
// already records (the steps of each application, the day a profile was put on a requirement, a requirement's open / close / reopen).
// The dashboard's own rows, filters and dates (utils/atsHome.js historyRows), so nobody sees more here than on their dashboard.
// ---------------------------------------------------------------------------

const KINDS = [
  ['added', 'Profile added'], ['sent', 'Sent to client'], ['interview', 'Interview'], ['selected', 'Marked selected'], ['joined', 'Marked joined'],
  ['rejected', 'Marked rejected'], ['hold', 'On hold'], ['moved', 'Other steps'], ['req', 'Requirement opened / closed'], ['client', 'Client active / inactive'],
];
const KIND_OF = {
  SHARED_WITH_CLIENT: 'sent', CLIENT_REVIEW: 'sent', INTERVIEW_SCHEDULED: 'interview', INTERVIEW_COMPLETED: 'interview',
  SELECTED: 'selected', OFFER: 'selected', OFFER_ACCEPTED: 'selected', JOINED: 'joined', HIRED: 'joined', REJECTED: 'rejected', HOLD: 'hold',
};
const PAGE = 20;
const low = (s) => String(s || '').toLowerCase();

// who did it, in this login's words: the BDE team sees no recruiter / team lead names, everybody else but the BDE team no BDE name
// (the rule of every list on the dashboard, utils/atsHome.js homeList)
function whoOf(e, { bdeTeam, company, me, bdes = new Set() }) {
  if (e.imp || /^import/i.test(String(e.actorName || ''))) return 'From the old sheets';
  const name = e.actorName || '';
  if (!name || /^system$/i.test(name)) return '';
  if (company || (e.actor && e.actor === me)) return name;
  const role = low(e.role).replace(/[\s_]/g, '');
  const bde = role.startsWith('bde') || bdes.has(e.actor) || bdes.has(low(name));
  if (bdeTeam) return bde ? name : 'Recruitment team';
  return bde ? 'Client manager (BDE)' : name;
}

// src = { rows, reqs, inDates(ms), isTest, stepWord, bulk(ms) , viewer } ; q = { kind, search, page }
async function feed(src, q = {}) {
  const { rows, reqs, clients = [], inDates, isTest, stepWord, bulk, added, viewer } = src;
  const out = [];
  const reasons = await require('./rejections').index().then((ix) => ix.byApplication).catch(() => new Map()); // eslint-disable-line global-require
  let sheetRows = 0;
  viewer.bdes = new Set(); // the client managers on these rows, by login and by name (a row may name no role)
  rows.forEach((x) => { const m = x.who && x.who.bde; if (m) { if (m.userId) viewer.bdes.add(m.userId); if (m.label) viewer.bdes.add(low(m.label)); } });
  rows.forEach((x) => {
    if (isTest(x.cand)) return;
    const r = x.a.requirement || {};
    const base = {
      appId: x.a.id, candidateId: x.a.candidateId, candidate: x.cand, requirementId: x.a.requirementId, requirement: r.title || '', reqCode: r.reqCode || '',
      client: x.internal ? 'TeamLink Internal' : ((r.client && r.client.name) || ''),
    };
    const evs = x.evs || [];
    const at0 = new Date(x.a.createdAt).getTime();
    if (inDates(at0)) {
      // rows brought in together from a sheet: their day is the day of the import, not the day the work was done
      if (!added(x)) sheetRows += 1;
      else {
        const first = evs.find((e) => !e.from && Math.abs(e.at - at0) < 120000);
        const rec = x.who && x.who.recruiter;
        const by = first && (first.actorName || first.imp) ? whoOf(first, viewer) : (rec && rec.label ? whoOf({ actorName: rec.label, actor: rec.userId, role: 'Recruiter' }, viewer) : '');
        out.push({ ...base, id: `a:${x.a.id}`, kind: 'added', at: at0, text: 'Profile added to the requirement', by });
      }
    }
    evs.forEach((e, i) => {
      if (!e.to || !e.from || e.from === e.to || !inDates(e.at)) return;
      if (e.imp && bulk(e.at)) { sheetRows += 1; return; }
      const kind = KIND_OF[e.to] || 'moved';
      const row = { ...base, id: `s:${x.a.id}:${i}`, kind, at: e.at, text: `${stepWord(e.from)} → ${stepWord(e.to)}`, by: whoOf(e, viewer) };
      // the day it was entered is not always the day the person joined: say the joining day too
      if (kind === 'joined' && /^\d{4}-\d{2}-\d{2}/.test(String(x.a.joiningDate || ''))) row.joiningDay = String(x.a.joiningDate).slice(0, 10);
      if (kind === 'rejected') {
        const rec = reasons.get(x.a.id);
        const last = [...evs].reverse().find((v) => v.to === 'REJECTED') === e && x.a.stage === 'REJECTED';
        if (last && rec) {
          row.side = rec.sideLabel || rec.side || '';
          row.why = [rec.reason, rec.detail].filter((v) => v && !/not recorded/i.test(v)).join(' · ').slice(0, 220);
        }
      }
      out.push(row);
    });
  });
  const reqBase = reqs.filter((r) => !isTest(r.title));
  const hist = await require('./reqOpenClose').historyOf(reqBase).catch(() => new Map()); // eslint-disable-line global-require
  const WORD = { opened: 'Requirement opened', closed: 'Requirement closed', reopened: 'Requirement reopened' };
  reqBase.forEach((r) => {
    const h = hist.get(r.id);
    ((h && h.events) || []).forEach((e, i) => {
      const at = new Date(e.at).getTime();
      if (e.dayUnknown || e.estimated || !WORD[e.kind] || !inDates(at) || (e.kind === 'opened' && bulk(at))) return;
      out.push({
        id: `r:${r.id}:${i}`, kind: 'req', at, text: WORD[e.kind], why: e.why || '', candidateId: null, candidate: '', requirementId: r.id, requirement: r.title, reqCode: r.reqCode || '',
        client: r.internal ? 'TeamLink Internal' : ((r.client && r.client.name) || ''), by: e.by ? whoOf({ actorName: e.by }, viewer) : '',
      });
    });
  });
  // CLIENTS MADE ACTIVE / INACTIVE (founder 2026-12-10: "opening, closed history, clients active, inactive"): paused, reactivated, archived,
  // and the work status set by hand (Running / On hold / Stopped / No requirement)
  const cName = new Map(clients.filter((x) => !isTest(x.name)).map((x) => [x.id, x.name]));
  if (cName.size) {
    const CW = { 'Client paused': 'Client paused', 'Client reactivated': 'Client made active again', 'Client resumed': 'Client made active again', 'Client deactivated': 'Client made inactive', 'Client archived': 'Client archived', 'Client un-archived': 'Client taken out of the archive' };
    const logs = await require('../db').auditLog.findMany({ // eslint-disable-line global-require
      where: { entity: 'Client', action: { in: [...Object.keys(CW), 'Client status changed'] } },
      select: { id: true, action: true, entityId: true, fromValue: true, toValue: true, reason: true, actorName: true, userId: true, createdAt: true },
    }).catch(() => []);
    const ids = [...new Set(logs.filter((l) => !l.actorName && l.userId).map((l) => l.userId))];
    const names = new Map(ids.length ? (await require('../db').user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]) : []); // eslint-disable-line global-require
    logs.forEach((l) => {
      const at = new Date(l.createdAt).getTime();
      if (!cName.has(l.entityId) || !inDates(at)) return;
      const text = CW[l.action] || `Client status: ${l.fromValue ? `${l.fromValue} → ` : ''}${l.toValue || 'Not set'}`;
      out.push({ id: `c:${l.id}`, kind: 'client', at, text, why: l.reason || '', candidateId: null, candidate: '', requirementId: null, requirement: '', reqCode: '', client: cName.get(l.entityId), by: whoOf({ actorName: l.actorName || names.get(l.userId) || '', actor: l.userId }, viewer) });
    });
  }
  out.sort((p, s) => s.at - p.at || (p.id < s.id ? -1 : 1));
  const term = low(q.search).trim();
  const words = term.split(/\s+/).filter(Boolean);
  const found = words.length ? out.filter((e) => { const t = low(`${e.candidate} ${e.client} ${e.requirement} ${e.reqCode} ${e.by} ${e.why || ''}`); return words.every((w) => t.includes(w)); }) : out;
  const n = {};
  found.forEach((e) => { n[e.kind] = (n[e.kind] || 0) + 1; });
  const kind = KINDS.some(([k]) => k === q.kind) ? q.kind : '';
  const list = kind ? found.filter((e) => e.kind === kind) : found;
  const show = Math.min(1000, Math.max(PAGE, Number(q.show) || PAGE));
  return {
    total: list.length, all: found.length, kinds: KINDS.filter(([k]) => n[k]).map(([key, label]) => ({ key, label, count: n[key] })), kind, sheetRows,
    rows: list.slice(0, show).map((e) => ({ ...e, at: new Date(e.at).toISOString() })),
  };
}

module.exports = { feed, KINDS };
