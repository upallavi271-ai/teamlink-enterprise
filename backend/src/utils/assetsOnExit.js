// ---------------------------------------------------------------------------
// A PERSON WHO LEAVES HANDS THEIR ASSETS BACK (founder 2026-12-07: "assets module lo leela usha exist so thana assets availabale ga undali kadha";
// given the choice between "To collect" and "Straight to Available", the founder picked Straight to Available).
//
//   has left (Exited / Relieved / Terminated, the leftLogin list) and still holds an asset in Employee Services > Assets:
//     Assigned    -> Available, nobody holds it, returnedAt = now
//     In Repair   -> stays In Repair with nobody holding it, so it comes back from repair as Available (the repair "back" step)
//     Retired / Sold / Written off -> never touched
//   Each asset's own history says "Returned automatically: <name> left (<status>)", and the audit log has one row per asset.
//
// It compares, it does not wait for an event (the same way as the webmail turn-off): every door that marks a person as left (exit approval,
// Relieve now, the Edit form, an import, the notice period ending) is covered. db.js asks for a run a few seconds after a status write; a timer
// runs it every 5 minutes (index.js, never in the sandbox). A script or a test calls reconcile() itself.
//
// LEFT ALONE: people who had already left and still held assets when this started (`before`, kept in AppSetting 'assets.onExit', no schema
// change). Their assets wait for HR or for the one-time fix the founder says yes to. A `before` person drops off the list once they hold nothing
// any more or work here again, so their next exit (or an asset given to them by mistake after they left) is handled like anybody else's.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { LEFT } = require('./leftLogin');

const KEY = 'assets.onExit';
const EVERY_MS = 5 * 60000;
const ACTOR = 'TeamLink (automatic)';
const HELD = ['Assigned', 'In Repair'];

async function load() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  if (!row) return null;
  try { const v = JSON.parse(row.value); return v && Array.isArray(v.before) ? v : null; } catch { return null; }
}
async function save(store) {
  const value = JSON.stringify(store);
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

// one run at a time: the timer and a status write may ask together
let queue = Promise.resolve();
const oneAtATime = (fn) => { const next = queue.then(fn, fn); queue = next.catch(() => {}); return next; };

// The same stamp the Assets screen writes in an asset's history.
const stamp = (now) => new Date(now).toISOString().slice(0, 16).replace('T', ' ');
function parseHistory(raw) {
  try { const h = JSON.parse(raw || '[]'); return Array.isArray(h) ? h : []; } catch { return []; }
}

// Everybody who has left and still holds an asset, with those assets. A Super Admin login is never judged as left (leftLogin).
async function holdersWhoLeft() {
  const assets = await prisma.asset.findMany({
    where: { status: { in: HELD }, assignedTo: { employmentStatus: { in: LEFT } } },
    select: {
      id: true, assetCode: true, name: true, status: true, history: true, assignedToId: true,
      assignedTo: { select: { id: true, name: true, employeeCode: true, employmentStatus: true, userId: true } },
    },
    orderBy: { assetCode: 'asc' },
  });
  const userIds = [...new Set(assets.map((a) => a.assignedTo.userId).filter(Boolean))];
  const supers = new Set(userIds.length ? (await prisma.user.findMany({ where: { id: { in: userIds }, role: 'SUPER_ADMIN' }, select: { id: true } })).map((u) => u.id) : []);
  const people = new Map();
  for (const a of assets) {
    const p = a.assignedTo;
    if (p.userId && supers.has(p.userId)) continue; // eslint-disable-line no-continue
    if (!people.has(p.id)) people.set(p.id, { ...p, assets: [] });
    people.get(p.id).assets.push(a);
  }
  return [...people.values()];
}

// What would happen to one asset of a person who left: the new values, and the words for the history and the audit log.
function plan(person, asset, now) {
  const why = `${person.name}${person.employeeCode ? ` (${person.employeeCode})` : ''} left (${person.employmentStatus})`;
  const text = asset.status === 'In Repair'
    ? `Holder cleared automatically: ${why}. It comes back from repair as Available.`
    : `Returned automatically: ${why}`;
  const history = parseHistory(asset.history);
  history.unshift({ at: stamp(now), by: ACTOR, text });
  return {
    data: { assignedToId: null, returnedAt: new Date(now), history: JSON.stringify(history), ...(asset.status === 'Assigned' ? { status: 'Available' } : {}) },
    toValue: asset.status === 'Assigned' ? 'Available' : 'In Repair, nobody holds it',
    why,
  };
}

// Hand back every asset of these people. Each write checks the asset is still with that person in the same status, so an HR action in the
// same second wins. Returns what changed, one row per asset.
async function handBack(people, { now = Date.now(), actorName = ACTOR, userId = null } = {}) {
  const done = [];
  for (const p of people) {
    for (const a of p.assets) {
      const step = plan(p, a, now);
      // eslint-disable-next-line no-await-in-loop
      const w = await prisma.asset.updateMany({ where: { id: a.id, assignedToId: p.id, status: a.status }, data: step.data });
      if (!w.count) continue; // eslint-disable-line no-continue
      // eslint-disable-next-line no-await-in-loop
      await logAudit({ userId, actorName, action: 'Asset returned (holder left)', entity: 'Asset', entityId: a.id, fromValue: `${a.status}, with ${p.name}`, toValue: step.toValue, reason: step.why });
      done.push({ assetId: a.id, assetCode: a.assetCode, name: a.name, from: a.status, to: step.toValue, employeeId: p.id, employee: p.name, employeeCode: p.employeeCode || null, status: p.employmentStatus });
    }
  }
  return done;
}

// Look at everybody once: whoever left since this started gets their assets handed back.
async function run({ now = Date.now() } = {}) {
  const holders = await holdersWhoLeft();
  let store = await load();
  if (!store) {
    store = { since: new Date(now).toISOString(), before: holders.map((p) => p.id) };
    await save(store);
    return { ran: true, first: true, returned: [], waiting: store.before.length };
  }
  const holding = new Set(holders.map((p) => p.id));
  const before = store.before.filter((id) => holding.has(id)); // nothing left with them, or working here again: off the list
  if (before.length !== store.before.length) await save({ ...store, before });
  const keep = new Set(before);
  const returned = await handBack(holders.filter((p) => !keep.has(p.id)), { now });
  return { ran: true, first: false, returned, waiting: before.length };
}
const reconcile = (opts) => oneAtATime(() => run(opts));

// a person's status was written: look again in a few seconds (db.js). Only once start() has run, so scripts and the sandbox do nothing.
let started = false;
let timer = null;
const quietly = () => reconcile().then((r) => {
  if (r.returned.length) console.log(`[assets] handed back from people who left: ${r.returned.length}`); // eslint-disable-line no-console
}).catch((e) => console.error('[assets]', e.message)); // eslint-disable-line no-console

function touchesStatus(params) {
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

module.exports = { KEY, ACTOR, HELD, holdersWhoLeft, plan, handBack, reconcile, afterWrite, touchesStatus, start };
