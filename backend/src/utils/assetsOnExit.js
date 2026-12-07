// ---------------------------------------------------------------------------
// A PERSON WHO LEAVES: THEIR ASSETS FOLLOW THEIR SEAT (founder 2026-12-07).
//   First ask: "assets module lo leela usha exist so thana assets availabale ga undali kadha" -> Straight to Available.
//   Then: "andharu assets available lo unnatu kadhu ... kumari naveena ... thana position loki vere vallu vacharu kadha evere vallaki ahh assets
//   assign avali" -> when somebody else now sits in the leaver's seat, the assets go to that person.
//
// THE SEAT is the leaver's own seat in the organisation structure (PositionAssignment / Position: the one they held last). The seat label on the
// asset itself (Asset.location) is not used to decide: it is spelled differently in places ("EDU TL-A" for the seat EDU TL).
//
// For each asset the leaver still holds (Assigned or In Repair; Retired / Sold / Written off are never touched):
//   1. somebody (working, not the leaver) now sits in that seat and has NO asset of that kind yet (Laptop, Mouse, SIM Card ...)
//        -> given to them: Assigned to them (an asset in repair stays In Repair, now theirs). "Given automatically to ..."
//   2. nobody sits in that seat -> Available, KEPT FOR THE SEAT: the history entry names the seat, the Assets screen says "Kept for seat X", and the
//        next person put in that seat gets it (giveKept below, same "no asset of that kind yet" rule).
//   3. otherwise (no seat on record, or the person in the seat already has one of that kind) -> Available.
// The kinds are compared as they were BEFORE this hand-over, so a leaver's 5 phones all go to a seat holder who had no phone.
// Each asset's history says what happened and why; the audit log has one row per asset.
//
// A KEPT asset stops being kept the moment anybody does anything to it (assign, return, retire, edit ...): only its latest history entry counts,
// a repair entry (sent / back) aside. When the person now in the seat already has that kind, it is let go to plain Available, with a history line.
//
// It compares, it does not wait for an event (like the webmail turn-off): every door that marks a person as left (exit approval, Relieve now, the
// Edit form, an import, the notice period ending) and every way a seat is given is covered. db.js asks for a run a few seconds after a status or a
// seat write; a timer runs it every 5 minutes (index.js, never in the sandbox). A script or a test calls reconcile() itself.
//
// LEFT ALONE: people who had already left and still held assets when this first ran (`before`, AppSetting 'assets.onExit', no schema change).
// A `before` person drops off the list once they hold nothing any more or work here again.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { LEFT } = require('./leftLogin');
const { canonicalCategory } = require('./assetCategory');

const KEY = 'assets.onExit';
const EVERY_MS = 5 * 60000;
const ACTOR = 'TeamLink (automatic)';
const HELD = ['Assigned', 'In Repair'];
const KEPT = 'kept-for-seat';

async function load() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  if (!row) return null;
  try { const v = JSON.parse(row.value); return v && Array.isArray(v.before) ? v : null; } catch { return null; }
}
async function save(store) {
  const value = JSON.stringify(store);
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

// one run at a time: the timer and a status or seat write may ask together
let queue = Promise.resolve();
const oneAtATime = (fn) => { const next = queue.then(fn, fn); queue = next.catch(() => {}); return next; };

// The same stamp the Assets screen writes in an asset's history.
const stamp = (now) => new Date(now).toISOString().slice(0, 16).replace('T', ' ');
function parseHistory(raw) {
  try { const h = JSON.parse(raw || '[]'); return Array.isArray(h) ? h : []; } catch { return []; }
}
const kindOf = (category) => canonicalCategory(category || 'Other') || 'Other';
const label = (e) => `${e.name}${e.employeeCode ? ` (${e.employeeCode})` : ''}`;

// The seat an asset is kept for, from its history: the latest entry that is not a repair step decides. null when it is not kept.
function keptSeatOf(history) {
  const list = Array.isArray(history) ? history : parseHistory(history);
  const last = list.find((h) => h && h.kind !== 'repair');
  return last && last.kind === KEPT && last.positionId ? { positionId: last.positionId, seat: last.seat || null } : null;
}

// ---- seats ----------------------------------------------------------------------------------------------------------------------------------------
// The seat somebody held last: an open tenure first, else the one that ended latest.
async function seatOf(employeeId) {
  const rows = await prisma.positionAssignment.findMany({ where: { employeeId }, select: { positionId: true, fromDate: true, toDate: true, position: { select: { code: true } } } });
  if (!rows.length) return null;
  rows.sort((a, b) => String(b.toDate || '9999').localeCompare(String(a.toDate || '9999')) || String(b.fromDate || '').localeCompare(String(a.fromDate || '')));
  return { positionId: rows[0].positionId, seat: rows[0].position ? rows[0].position.code : null };
}
// The working person who sits in a seat now (never the leaver themself). The latest to take it when there are two.
async function sitterOf(positionId, exceptId = null) {
  const rows = await prisma.positionAssignment.findMany({
    where: { positionId, toDate: null, ...(exceptId ? { employeeId: { not: exceptId } } : {}) },
    select: { fromDate: true, employee: { select: { id: true, name: true, employeeCode: true, employmentStatus: true } } },
  });
  const working = rows.filter((r) => r.employee && !LEFT.includes(r.employee.employmentStatus));
  working.sort((a, b) => String(b.fromDate || '').localeCompare(String(a.fromDate || '')));
  return working.length ? working[0].employee : null;
}
// The kinds of asset somebody holds now.
async function kindsHeld(employeeId) {
  const rows = await prisma.asset.findMany({ where: { assignedToId: employeeId, status: { in: HELD } }, select: { category: true } });
  return new Set(rows.map((r) => kindOf(r.category)));
}

// ---- deciding and writing -------------------------------------------------------------------------------------------------------------------------
// What happens to each asset of one person who left. Nothing is written here (the one-time script's dry run uses it as it is).
//   leaver  { id, name, employeeCode, employmentStatus }
//   assets  [{ id, assetCode, name, category, status, assignedToId, history }] as they are now (the write checks they did not change)
async function decide(leaver, assets) {
  const seat = await seatOf(leaver.id);
  const sitter = seat ? await sitterOf(seat.positionId, leaver.id) : null;
  const had = sitter ? await kindsHeld(sitter.id) : new Set();
  return assets.map((a) => {
    const kind = kindOf(a.category);
    if (sitter && !had.has(kind)) return { asset: a, action: 'give', to: sitter, seat };
    if (seat && !sitter) return { asset: a, action: 'keep', seat };
    return { asset: a, action: 'free', seat, sitter: sitter || null };
  });
}

function entryFor(d, leaver, now, by) {
  const why = `${label(leaver)} left (${leaver.employmentStatus})`;
  const seatName = (d.seat && d.seat.seat) || 'their seat';
  const repair = d.asset.status === 'In Repair';
  if (d.action === 'give') {
    return { at: stamp(now), by, kind: 'seat-handover', seat: d.seat.seat, positionId: d.seat.positionId, text: `Given automatically to ${label(d.to)}, who now sits in seat ${seatName}: ${why}` };
  }
  if (d.action === 'keep') {
    return { at: stamp(now), by, kind: KEPT, seat: d.seat.seat, positionId: d.seat.positionId, text: `Returned automatically: ${why}. Kept for seat ${seatName}: the next person put in that seat gets it${repair ? ' (it is away for repair now)' : ''}.` };
  }
  const note = d.sitter ? ` ${label(d.sitter)}, who now sits in seat ${seatName}, already has one.` : '';
  return { at: stamp(now), by, text: repair ? `Holder cleared automatically: ${why}. It comes back from repair as Available.${note}` : `Returned automatically: ${why}.${note}` };
}

// Write the decisions for one leaver. Each write checks the asset is still as it was read (holder and status), so an HR action in the same second
// wins. Returns one row per asset changed.
async function apply(leaver, decisions, { now = Date.now(), actorName = ACTOR, userId = null } = {}) {
  const done = [];
  for (const d of decisions) {
    const a = d.asset;
    const history = parseHistory(a.history);
    history.unshift(entryFor(d, leaver, now, actorName));
    const data = { history: JSON.stringify(history) };
    if (d.action === 'give') {
      Object.assign(data, { assignedToId: d.to.id, assignedAt: new Date(now), assignedById: null, assignedByName: actorName });
      if (a.status !== 'In Repair') data.status = 'Assigned';
      if (a.assignedToId) data.returnedAt = new Date(now); // it came back from the leaver on this day
    } else {
      Object.assign(data, { assignedToId: null });
      if (a.assignedToId) data.returnedAt = new Date(now);
      if (a.status === 'Assigned') data.status = 'Available';
    }
    // eslint-disable-next-line no-await-in-loop
    const w = await prisma.asset.updateMany({ where: { id: a.id, assignedToId: a.assignedToId || null, status: a.status }, data });
    if (!w.count) continue; // eslint-disable-line no-continue
    const after = d.action === 'give' ? `${data.status || a.status}, with ${d.to.name}` : (data.status || a.status) + (d.action === 'keep' ? `, kept for seat ${d.seat.seat}` : '');
    // eslint-disable-next-line no-await-in-loop
    await logAudit({
      userId, actorName, action: d.action === 'give' ? 'Asset given to the new seat holder (holder left)' : 'Asset returned (holder left)',
      entity: 'Asset', entityId: a.id, fromValue: a.assignedToId ? `${a.status}, with ${leaver.name}` : a.status, toValue: after, reason: `${label(leaver)} left (${leaver.employmentStatus})`,
    });
    done.push({ assetId: a.id, assetCode: a.assetCode, name: a.name, category: a.category, action: d.action, to: d.to ? label(d.to) : null, seat: d.seat ? d.seat.seat : null, from: label(leaver), status: leaver.employmentStatus });
  }
  return done;
}

// ---- who left with assets ---------------------------------------------------------------------------------------------------------------------------
const ASSET_SELECT = { id: true, assetCode: true, name: true, category: true, status: true, history: true, assignedToId: true };
// Everybody who has left and still holds an asset, with those assets. A Super Admin login is never judged as left (leftLogin).
async function holdersWhoLeft() {
  const assets = await prisma.asset.findMany({
    where: { status: { in: HELD }, assignedTo: { employmentStatus: { in: LEFT } } },
    select: { ...ASSET_SELECT, assignedTo: { select: { id: true, name: true, employeeCode: true, employmentStatus: true, userId: true } } },
    orderBy: { assetCode: 'asc' },
  });
  const userIds = [...new Set(assets.map((a) => a.assignedTo.userId).filter(Boolean))];
  const supers = new Set(userIds.length ? (await prisma.user.findMany({ where: { id: { in: userIds }, role: 'SUPER_ADMIN' }, select: { id: true } })).map((u) => u.id) : []);
  const people = new Map();
  for (const a of assets) {
    const p = a.assignedTo;
    if (p.userId && supers.has(p.userId)) continue; // eslint-disable-line no-continue
    if (!people.has(p.id)) people.set(p.id, { ...p, assets: [] });
    const { assignedTo, ...asset } = a; // eslint-disable-line no-unused-vars
    people.get(p.id).assets.push(asset);
  }
  return [...people.values()];
}

// Hand back every asset of these people (decide + write, one person at a time, so a second leaver of the same seat sees what the first gave).
async function handBack(people, opts = {}) {
  const done = [];
  for (const p of people) {
    // eslint-disable-next-line no-await-in-loop
    done.push(...await apply(p, await decide(p, p.assets), opts));
  }
  return done;
}

// ---- kept for a seat -> the next person in it -------------------------------------------------------------------------------------------------------
async function giveKept({ now = Date.now(), actorName = ACTOR, userId = null } = {}) {
  const rows = await prisma.asset.findMany({
    where: { assignedToId: null, status: { in: ['Available', 'In Repair'] }, history: { contains: KEPT } },
    select: ASSET_SELECT, orderBy: { assetCode: 'asc' },
  });
  const bySeat = new Map();
  for (const a of rows) {
    const k = keptSeatOf(a.history);
    if (!k) continue; // eslint-disable-line no-continue
    if (!bySeat.has(k.positionId)) bySeat.set(k.positionId, { seat: k.seat, assets: [] });
    bySeat.get(k.positionId).assets.push(a);
  }
  const done = [];
  for (const [positionId, g] of bySeat) {
    // eslint-disable-next-line no-await-in-loop
    const sitter = await sitterOf(positionId);
    if (!sitter) continue; // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    const had = await kindsHeld(sitter.id);
    for (const a of g.assets) {
      const give = !had.has(kindOf(a.category));
      const history = parseHistory(a.history);
      history.unshift(give
        ? { at: stamp(now), by: actorName, kind: 'seat-handover', seat: g.seat, positionId, text: `Given automatically to ${label(sitter)}, the new person in seat ${g.seat}: it was kept for this seat` }
        : { at: stamp(now), by: actorName, text: `No longer kept for seat ${g.seat}: ${label(sitter)}, who sits there now, already has one` });
      const data = give
        ? { assignedToId: sitter.id, assignedAt: new Date(now), assignedById: null, assignedByName: actorName, history: JSON.stringify(history), ...(a.status === 'Available' ? { status: 'Assigned' } : {}) }
        : { history: JSON.stringify(history) };
      // eslint-disable-next-line no-await-in-loop
      const w = await prisma.asset.updateMany({ where: { id: a.id, assignedToId: null, status: a.status, history: a.history }, data });
      if (!w.count) continue; // eslint-disable-line no-continue
      // eslint-disable-next-line no-await-in-loop
      await logAudit({
        userId, actorName, action: give ? 'Asset given to the new seat holder (kept for the seat)' : 'Asset no longer kept for a seat',
        entity: 'Asset', entityId: a.id, fromValue: `${a.status}, kept for seat ${g.seat}`, toValue: give ? `${data.status || a.status}, with ${sitter.name}` : a.status, reason: `seat ${g.seat}: ${label(sitter)}`,
      });
      done.push({ assetId: a.id, assetCode: a.assetCode, name: a.name, category: a.category, action: give ? 'give' : 'free', to: give ? label(sitter) : null, seat: g.seat });
    }
  }
  return done;
}

// Look at everybody once: whoever left since this started hands their assets on; kept assets go to whoever now sits in their seat.
async function run({ now = Date.now() } = {}) {
  const holders = await holdersWhoLeft();
  let store = await load();
  if (!store) {
    store = { since: new Date(now).toISOString(), before: holders.map((p) => p.id) };
    await save(store);
    return { ran: true, first: true, returned: [], kept: [], waiting: store.before.length };
  }
  const holding = new Set(holders.map((p) => p.id));
  const before = store.before.filter((id) => holding.has(id)); // nothing left with them, or working here again: off the list
  if (before.length !== store.before.length) await save({ ...store, before });
  const keep = new Set(before);
  const returned = await handBack(holders.filter((p) => !keep.has(p.id)), { now });
  const kept = await giveKept({ now });
  return { ran: true, first: false, returned, kept, waiting: before.length };
}
const reconcile = (opts) => oneAtATime(() => run(opts));

// a person's status or a seat was written: look again in a few seconds (db.js). Only once start() has run, so scripts and the sandbox do nothing.
let started = false;
let timer = null;
const quietly = () => reconcile().then((r) => {
  const n = r.returned.length + (r.kept ? r.kept.length : 0);
  if (n) console.log(`[assets] from people who left: ${r.returned.length}, kept for a seat and now given: ${r.kept.filter((x) => x.action === 'give').length}`); // eslint-disable-line no-console
}).catch((e) => console.error('[assets]', e.message)); // eslint-disable-line no-console

function touchesStatus(params) {
  if (params && params.model === 'PositionAssignment') return true; // a seat given, ended or moved
  const a = (params && params.args) || {};
  return [a.data, a.create, a.update].flat().some((d) => d && d.employmentStatus !== undefined);
}
function afterWrite(params, waitMs = 5000) {
  if (!started || !touchesStatus(params)) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; quietly(); }, waitMs);
  if (timer.unref) timer.unref();
}

function start() {
  if (started) return;
  started = true;
  // at once, so the list of people who had already left with assets is taken before anybody else leaves
  quietly();
  const every = setInterval(quietly, EVERY_MS);
  if (every.unref) every.unref();
}

module.exports = {
  KEY, ACTOR, HELD, KEPT, keptSeatOf, seatOf, sitterOf, kindsHeld, decide, apply, holdersWhoLeft, handBack, giveKept, reconcile, afterWrite, touchesStatus, start,
};
