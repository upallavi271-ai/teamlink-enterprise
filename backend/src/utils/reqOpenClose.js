// ---------------------------------------------------------------------------
// A REQUIREMENT'S OPEN / CLOSE HISTORY (founder 2026-12-09: "oka req open chesina, close chesina mottham history raavali, yeppudu open
// chesaru, enni days open lo vundi, eppudu close chesaru, incase reopen chesthey, yeppudu open chesaru ilaaga").
//
// Read only, from what the app already records (AuditLog, entity Requirement):
//   opened    the day the requirement was created
//   closed    "Requirement closed" (with its reason: Filled / Client cancelled / On hold / Other), the older "Job closed",
//             "Requirement paused" / "Job paused" (a pause is a close with reason On hold), and any status change to CLOSED
//             (the status screen, the Education register import, the sheet clean-ups)
//   reopened  "Requirement reopened", "Requirement resumed", and any status change out of CLOSED
// A closed requirement with no recorded close (older imports) gets its last-change day, marked as approximate.
// People see only Open or Closed (atsVocab requirementStatusUser): days open = the days it was not Closed, every open spell added up.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const DAY_MS = 86400000;
const IST_MS = 330 * 60000;
const istDay = (d) => new Date(new Date(d).getTime() + IST_MS).toISOString().slice(0, 10);
const dayNo = (day) => Math.floor(new Date(`${day}T00:00:00Z`).getTime() / DAY_MS);
const CODE_RE = /^[A-Z_]+$/;
const REASON_WORD = { Cancelled: 'Client cancelled' };

const chunk = (list, n = 800) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

// one audit row -> one event, or null when it is not an open / close
function eventOf(a) {
  const act = String(a.action || '');
  const to = a.toValue == null ? '' : String(a.toValue);
  const from = a.fromValue == null ? '' : String(a.fromValue);
  if (/candidates put on hold/i.test(act)) return null; // about the candidates of a closed job, not the close itself
  if (/^(Requirement|Job) closed/.test(act)) {
    const why = [to && !CODE_RE.test(to) ? (REASON_WORD[to] || to) : '', a.reason || ''].filter(Boolean).join(' · ');
    return { kind: 'closed', why };
  }
  if (/^(Requirement|Job) paused/.test(act)) return { kind: 'closed', why: ['On hold', a.reason || ''].filter(Boolean).join(' · ') };
  if (/^Requirement (reopened|resumed)/.test(act)) return { kind: 'reopened', why: a.reason || '' };
  if (/^Requirement (status|activated)/.test(act)) {
    if (to === 'CLOSED' && from !== 'CLOSED') return { kind: 'closed', why: a.reason || '' };
    if (from === 'CLOSED' && to && to !== 'CLOSED') return { kind: 'reopened', why: [to === 'ON_HOLD' ? 'On hold' : '', a.reason || ''].filter(Boolean).join(' · ') };
  }
  return null;
}

// reqs: [{ id, createdAt, updatedAt, status }]  ->  Map(id -> history)
async function historyOf(reqs) {
  const out = new Map();
  const list = (reqs || []).filter((r) => r && r.id);
  if (!list.length) return out;
  const rows = [];
  for (const part of chunk(list.map((r) => r.id))) { // eslint-disable-line no-restricted-syntax
    // eslint-disable-next-line no-await-in-loop
    rows.push(...await prisma.auditLog.findMany({
      where: {
        entity: 'Requirement',
        entityId: { in: part },
        OR: [
          { action: { startsWith: 'Requirement closed' } }, { action: { startsWith: 'Job closed' } },
          { action: { startsWith: 'Requirement paused' } }, { action: { startsWith: 'Job paused' } },
          { action: { startsWith: 'Requirement reopened' } }, { action: { startsWith: 'Requirement resumed' } },
          { action: { startsWith: 'Requirement status' } }, { action: 'Requirement activated' },
        ],
      },
      select: { entityId: true, action: true, fromValue: true, toValue: true, reason: true, actorName: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    }));
  }
  const byReq = new Map();
  rows.forEach((a) => { if (!byReq.has(a.entityId)) byReq.set(a.entityId, []); byReq.get(a.entityId).push(a); });
  const today = istDay(new Date());
  list.forEach((r) => {
    const opened = istDay(r.createdAt);
    const events = [{ kind: 'opened', day: opened, at: new Date(r.createdAt).toISOString(), by: null, why: '' }];
    let open = true;
    (byReq.get(r.id) || []).forEach((a) => {
      const e = eventOf(a);
      if (!e) return;
      // the same move written twice (a close and its status row) counts once; a close while closed is skipped
      if (e.kind === 'closed' && !open) return;
      if (e.kind === 'reopened' && open) {
        const last = events[events.length - 1];
        if (last.kind === 'reopened' && Math.abs(new Date(a.createdAt) - new Date(last.at)) < 120000) return; // the same reopen, written twice
        // reopened FROM Closed, but no close on record (an imported closed requirement): the close happened, its day was not recorded
        if (String(a.fromValue || '') !== 'CLOSED' && !/^Requirement (reopened|resumed)/.test(String(a.action || ''))) return;
        events.push({ kind: 'closed', day: last.day, at: last.at, by: null, why: '', estimated: true, dayUnknown: true });
      }
      open = e.kind !== 'closed';
      events.push({ kind: e.kind, day: istDay(a.createdAt), at: new Date(a.createdAt).toISOString(), by: a.actorName || null, why: e.why || '' });
    });
    const closedNow = r.status === 'CLOSED';
    if (closedNow && open) { // closed, but no recorded close: the day it last changed, marked approximate
      events.push({ kind: 'closed', day: istDay(r.updatedAt || r.createdAt), at: new Date(r.updatedAt || r.createdAt).toISOString(), by: null, why: '', estimated: true, dayUnknown: true });
      open = false;
    } else if (!closedNow && !open) { // open again, but no recorded reopen
      events.push({ kind: 'reopened', day: istDay(r.updatedAt || new Date()), at: new Date(r.updatedAt || Date.now()).toISOString(), by: null, why: '', estimated: true });
      open = true;
    }
    // days open: every open spell added up (opened / reopened -> closed, the last one to today). A spell whose close day was not
    // recorded is not guessed: it is left out and the total is marked partial ("34+ days"), or unknown when no spell is known.
    let days = 0;
    let known = 0;
    let partial = false;
    let from = null;
    events.forEach((e) => {
      if (e.kind === 'opened' || e.kind === 'reopened') { if (from === null) from = e.day; }
      else if (e.kind === 'closed' && from !== null) {
        if (e.dayUnknown) partial = true;
        else { days += Math.max(0, dayNo(e.day) - dayNo(from)); known += 1; }
        from = null;
      }
    });
    if (from !== null) { days += Math.max(0, dayNo(today) - dayNo(from)); known += 1; }
    const closes = events.filter((e) => e.kind === 'closed');
    const reopens = events.filter((e) => e.kind === 'reopened');
    const lastClose = closes[closes.length - 1] || null;
    out.set(r.id, {
      state: closedNow ? 'Closed' : 'Open',
      opened,
      daysOpen: known ? days : null, // null = not recorded
      daysOpenPartial: partial && known > 0, // true = an earlier open spell's length is not recorded: at least this many days
      closed: closedNow && lastClose ? lastClose.day : null,
      closedWhy: closedNow && lastClose ? lastClose.why : '',
      closedBy: closedNow && lastClose ? lastClose.by : null,
      closedEstimated: closedNow && !!(lastClose && lastClose.dayUnknown), // closed, but the day it closed was not recorded
      closeCount: closes.length,
      reopenCount: reopens.length,
      lastReopened: reopens.length ? reopens[reopens.length - 1].day : null,
      events,
    });
  });
  return out;
}

// THE DAYS A JOB WAS OPEN (owner 2026-12-30: a profile that reached us while a job was open can still be recorded on it after it closed).
// openSpells(history) -> [{ from, to }] days 'YYYY-MM-DD', oldest first; to = null while it is open now. A close whose day was not recorded ends the spell on
// the next reopen when there is one, else on the day the job last changed (a closed job cannot have been open after that).
function openSpells(history) {
  const ev = (history && history.events) || [];
  const spells = [];
  let from = null;
  ev.forEach((e, i) => {
    if (e.kind === 'opened' || e.kind === 'reopened') { if (from === null) from = e.day; return; }
    if (e.kind !== 'closed' || from === null) return;
    let to = e.day;
    if (e.dayUnknown) { const next = ev.slice(i + 1).find((x) => x.kind === 'reopened'); if (next) to = next.day; }
    spells.push({ from, to });
    from = null;
  });
  if (from !== null) spells.push({ from, to: null });
  return spells;
}
const wasOpenOn = (history, day) => !!day && openSpells(history).some((s) => day >= s.from && (s.to === null || day <= s.to));
const showDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const describeSpells = (history) => openSpells(history).map((s) => `${showDay(s.from)} to ${s.to ? showDay(s.to) : 'now'}`).join(', ');

module.exports = {
  historyOf, eventOf, openSpells, wasOpenOn, describeSpells, showDay,
};
