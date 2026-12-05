// ---------------------------------------------------------------------------
// THE WEBMAIL SIGN-IN FOLLOWS THE JOB (founder 2026-12-05: "exit ina employee ki web mail login avvakudadhu, disabled avali; rejoin inapudu enable avali").
//
//   has left (Exited / Relieved / Terminated, utils/leftLogin.js)   -> cPanel Email::suspend_login   on their company mailbox
//   working again (Rejoin, a rejoin or exit undone, status fixed)   -> cPanel Email::unsuspend_login on it
//
// ONLY THE SIGN-IN: mail still arrives, nothing is deleted, the password stays as it was.
//
// It compares, it does not wait for an event: reconcile() looks at every person's status and at what TeamLink did last, so every door (exit flow, Relieve now,
// the offboarding checklist, import, edit, Rejoin) is covered, and a cPanel that did not answer is tried again. db.js asks for a run right after a status
// change; a timer runs it every 5 minutes (index.js, never in the sandbox). Nothing happens on a server without the cPanel settings.
//
// LEFT ALONE:
//   * people who had already left when this started (`before`): HR turns each one off from the employee page;
//   * a mailbox somebody still working uses, the mailbox TeamLink sends its own mail from, a shared-name mailbox (hr@, accounts@ ...) and a mailbox connected
//     for Naukri / Shine imports (closing it would stop them). The employee page says why, and the Super Admin gets one bell.
//
// Kept in AppSetting 'webmail.access' (no schema change):
//   { since, before: [employeeId], people: { employeeId: { boxes: { email: { state: off|skipped|none|failed|opening, why, at, tries, nextTry } } } } }
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const CP = require('./cpanelMail');
const { LEFT } = require('./leftLogin');

const KEY = 'webmail.access';
const EVERY_MS = 5 * 60000;
const ACTOR = 'TeamLink (automatic)';
const SHARED = new Set(['admin', 'administrator', 'info', 'hr', 'hrindia', 'hrd', 'hrms', 'accounts', 'account', 'finance', 'payroll', 'careers', 'career', 'jobs', 'job',
  'recruitment', 'recruiter', 'recruiters', 'support', 'help', 'helpdesk', 'contact', 'office', 'sales', 'marketing', 'team', 'mail', 'enquiry', 'enquiries',
  'noreply', 'no-reply', 'donotreply', 'developer', 'it', 'management', 'director', 'bd', 'bde', 'teamlink']);

const low = (v) => String(v || '').trim().toLowerCase();
const istText = (t) => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

async function load() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  if (!row) return null;
  try { const v = JSON.parse(row.value); return v && Array.isArray(v.before) && v.people ? v : null; } catch { return null; }
}
async function save(store) {
  const value = JSON.stringify(store);
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

// one run at a time: reconcile and the button on the employee page both change the same record
let queue = Promise.resolve();
const oneAtATime = (fn) => { const next = queue.then(fn, fn); queue = next.catch(() => {}); return next; };

// the company mailboxes of one person: the addresses on the cPanel domain among their company email and their work email
async function addressesOf(employeeIds) {
  const out = new Map();
  const domain = CP.domain();
  if (!domain || !employeeIds.length) return out;
  const marks = employeeIds.map(() => '?').join(',');
  const rows = await prisma.$queryRawUnsafe(`SELECT "id", "email", "companyEmail" FROM "Employee" WHERE "id" IN (${marks})`, ...employeeIds);
  rows.forEach((r) => out.set(r.id, [...new Set([low(r.companyEmail), low(r.email)].filter((e) => e.endsWith(`@${domain}`) && e.split('@')[0]))]));
  return out;
}

const PERSON = { id: true, name: true, employeeCode: true, employmentStatus: true, userId: true };

// everybody who has left; a Super Admin login is never judged (utils/leftLogin.js)
async function leftPeople() {
  const rows = await prisma.employee.findMany({ where: { employmentStatus: { in: LEFT } }, select: PERSON });
  const userIds = rows.map((r) => r.userId).filter(Boolean);
  const supers = new Set(userIds.length ? (await prisma.user.findMany({ where: { id: { in: userIds }, role: 'SUPER_ADMIN' }, select: { id: true } })).map((u) => u.id) : []);
  return rows.filter((r) => !supers.has(r.userId));
}

// address -> the person still working who uses it
async function workingAddresses() {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT "id", "name", "email", "companyEmail" FROM "Employee" WHERE COALESCE("employmentStatus", '') NOT IN (${LEFT.map(() => '?').join(',')})`, ...LEFT,
  );
  const map = new Map();
  rows.forEach((r) => [low(r.email), low(r.companyEmail)].filter(Boolean).forEach((e) => { if (!map.has(e)) map.set(e, { id: r.id, name: r.name }); }));
  return map;
}

// the addresses TeamLink itself sends from
async function senderAddresses() {
  const cfg = await require('./mailer').emailConfig().catch(() => null); // eslint-disable-line global-require
  return new Set([cfg && cfg.user, cfg && cfg.fromAddress].map(low).filter(Boolean));
}

// the addresses connected for Naukri / Shine imports. null = could not ask
async function importAddresses() {
  try {
    const { portalFetch } = require('./jobPortalBridge'); // eslint-disable-line global-require
    const r = await portalFetch('/integrations/teamlink/mailboxes/intake/source-connections', { timeoutMs: 20000 });
    const set = new Set();
    (r.connections || []).forEach((c) => [c.address, c.email, c.username, c.mailbox].map(low).filter((v) => v.includes('@')).forEach((v) => set.add(v)));
    return set;
  } catch (e) { return e && e.notConfigured ? new Set() : null; }
}

// why this mailbox stays open although the person has left (null = it is closed)
async function keepOpenReason(person, email, ctx) {
  if (SHARED.has(email.split('@')[0].replace(/[._-]?\d+$/, ''))) return 'it looks like a shared mailbox, not one person\'s';
  if (ctx.sender.has(email)) return 'TeamLink sends its own mail from this mailbox';
  const other = ctx.working.get(email);
  if (other && other.id !== person.id) return `${other.name} still uses this address`;
  // somebody else's live login on this address (not their own, and not another leaver's)
  const logins = await prisma.$queryRawUnsafe(
    'SELECT u."id" FROM "User" u WHERE lower(trim(u."email")) = ? AND u."status" = \'Active\' AND u."role" NOT IN (\'CANDIDATE\')'
    + ' AND u."id" NOT IN (SELECT COALESCE("userId", \'\') FROM "Employee" WHERE "id" = ?)'
    + ' AND u."id" NOT IN (SELECT COALESCE("userId", \'\') FROM "Employee" WHERE "employmentStatus" IN (\'Exited\', \'Relieved\', \'Terminated\'))',
    email, person.id,
  );
  // their own extra logins (the table is made the first time one is added, utils/loginAccounts.js)
  const own = new Set((await prisma.$queryRawUnsafe('SELECT "userId" FROM "EmployeeLogin" WHERE "employeeId" = ?', person.id).catch(() => [])).map((r) => r.userId));
  if (logins.some((l) => !own.has(l.id))) return 'another TeamLink login uses this address';
  if (ctx.imports && ctx.imports.has(email)) return 'it is connected for Naukri / Shine imports, and closing it would stop them';
  return null;
}

async function bell(person, email, state, why) {
  const admins = await prisma.user.findMany({ where: { status: 'Active', OR: [{ role: 'SUPER_ADMIN' }, { hrmsRole: 'SUPER_ADMIN' }] }, select: { id: true } });
  const recipient = `webmail|${person.id}|${email}|${state}`;
  for (const a of admins) {
    // eslint-disable-next-line no-await-in-loop
    if (await prisma.notification.findFirst({ where: { userId: a.id, recipient }, select: { id: true } })) continue;
    // eslint-disable-next-line no-await-in-loop
    await prisma.notification.create({
      data: {
        userId: a.id, channel: 'In-App', recipient, status: 'Delivered', title: `Webmail still on: ${person.name}`,
        message: `${person.name} (${person.employeeCode}) has left, but ${email} was not turned off: ${why}. Check it in cPanel.`,
      },
    });
  }
}

const audit = (person, action, email, reason, actor) => logAudit({
  userId: actor ? actor.id : null, actorName: actor ? actor.name || actor.email : ACTOR, action, entity: 'Employee', entityId: person.id, toValue: email, reason,
});

// a cPanel call that did not go: wait longer each time (5, 10, 20, 40, then 60 minutes)
function failed(box, state, why, now) {
  const tries = ((box && box.state === state && box.tries) || 0) + 1;
  return { state, why: String(why || '').slice(0, 200), tries, at: (box && box.state === state && box.at) || now, nextTry: now + Math.min(60, 5 * 2 ** (tries - 1)) * 60000 };
}

async function open(person, email, box, now, deps) {
  const r = await CP.unsuspendLogin({ email }, deps);
  if (!r.ok) return failed(box, 'opening', r.error, now);
  if (person) await audit(person, 'Webmail sign-in turned on', email, 'Working here again', null);
  return null;
}

async function run({ onlyId = null, actor = null, now = Date.now(), deps = {} } = {}) {
  if (!CP.configured()) return { ran: false, reason: 'cpanel-not-connected' };
  const left = await leftPeople();
  const leftIds = new Set(left.map((p) => p.id));
  let store = await load();
  if (!store) {
    store = { since: new Date(now).toISOString(), before: left.map((p) => p.id), people: {} };
    await save(store);
  }
  const wasStored = JSON.stringify(store);
  const before = new Set(store.before);
  const done = { ran: true, off: [], on: [], skipped: [], failed: [] };

  // ---- close: whoever has left since
  const todo = left.filter((p) => !before.has(p.id) && (!onlyId || p.id === onlyId));
  const addresses = await addressesOf(todo.map((p) => p.id));
  const pending = todo.filter((p) => (addresses.get(p.id) || []).some((e) => {
    const b = store.people[p.id] && store.people[p.id].boxes[e];
    return !b || b.state === 'skipped' || b.state === 'opening' || (b.state === 'failed' && (!!actor || b.nextTry <= now));
  }));
  if (pending.length) {
    // deps: the tests stand in for the two lookups that need a mail server and the Job Portal
    const ctx = { sender: await (deps.senderAddresses || senderAddresses)(), working: await workingAddresses(), imports: await (deps.importAddresses || importAddresses)() };
    let list = null; // asked only when there is a mailbox to turn off
    for (const p of pending) {
      const rec = store.people[p.id] || { boxes: {} };
      store.people[p.id] = rec;
      for (const email of addresses.get(p.id)) {
        const box = rec.boxes[email];
        if (box && (box.state === 'off' || box.state === 'none')) continue;
        if (box && box.state === 'failed' && !actor && box.nextTry > now) continue;
        // eslint-disable-next-line no-await-in-loop
        const why = await keepOpenReason(p, email, ctx);
        if (why) {
          rec.boxes[email] = { state: 'skipped', why, at: (box && box.state === 'skipped' && box.at) || now };
          done.skipped.push(email);
          await bell(p, email, 'skipped', why); // eslint-disable-line no-await-in-loop
          continue;
        }
        // the import list could not be read: wait a few rounds, then close anyway (a leaver's sign-in matters more, and it is easy to open again)
        if (!ctx.imports && !(box && box.state === 'failed' && box.tries >= 3)) { rec.boxes[email] = failed(box, 'failed', 'could not check whether Naukri / Shine imports use it', now); done.failed.push(email); continue; }
        if (!list) list = await CP.listMailboxes(deps); // eslint-disable-line no-await-in-loop
        if (list.ok && !list.emails.has(email)) { rec.boxes[email] = { state: 'none', at: now }; continue; }
        const r = await CP.suspendLogin({ email }, deps); // eslint-disable-line no-await-in-loop
        if (r.ok) {
          rec.boxes[email] = { state: 'off', at: now };
          done.off.push(email);
          await audit(p, 'Webmail sign-in turned off', email, `${p.employmentStatus}. Mail still arrives; nothing is deleted`, actor); // eslint-disable-line no-await-in-loop
        } else {
          rec.boxes[email] = failed(box, 'failed', r.error, now);
          done.failed.push(email);
          if (rec.boxes[email].tries === 3) await bell(p, email, 'failed', r.error); // eslint-disable-line no-await-in-loop
        }
        await save(store); // eslint-disable-line no-await-in-loop
      }
      if (!Object.keys(rec.boxes).length) delete store.people[p.id];
    }
  }

  // ---- open: working again, or the address now belongs to somebody who works here
  const working = Object.keys(store.people).length ? await workingAddresses() : new Map();
  for (const [id, rec] of Object.entries(store.people)) {
    if (onlyId && id !== onlyId) continue;
    // eslint-disable-next-line no-await-in-loop
    const person = await prisma.employee.findUnique({ where: { id }, select: PERSON });
    // the record is gone: what is closed stays closed, and stays on file in case the address is given to somebody else
    for (const [email, box] of Object.entries(rec.boxes)) {
      if (!person && box.state !== 'off' && box.state !== 'opening') { delete rec.boxes[email]; continue; }
      const back = !!person && !leftIds.has(id);
      const handedOn = !back && (box.state === 'off' || (!person && box.state === 'opening')) && working.has(email);
      if (!back && !handedOn) continue;
      // never closed by TeamLink: nothing to open
      if (box.state !== 'off' && box.state !== 'opening') { delete rec.boxes[email]; continue; }
      if (box.state === 'opening' && !actor && box.nextTry > now) continue;
      const next = await open(person, email, box, now, deps); // eslint-disable-line no-await-in-loop
      if (next) { rec.boxes[email] = next; done.failed.push(email); continue; }
      done.on.push(email);
      if (handedOn) rec.boxes[email] = { state: 'skipped', why: `${working.get(email).name} now uses this address`, at: now }; else delete rec.boxes[email];
    }
    if (!Object.keys(rec.boxes).length) delete store.people[id];
  }

  // ---- somebody who had left before this started is back: open their mailbox (it may have been closed by hand in cPanel)
  const returned = store.before.filter((id) => !leftIds.has(id) && (!onlyId || id === onlyId));
  if (returned.length) {
    const theirs = await addressesOf(returned);
    const list = [...theirs.values()].some((a) => a.length) ? await CP.listMailboxes(deps) : { ok: false };
    for (const id of returned) {
      const person = await prisma.employee.findUnique({ where: { id }, select: PERSON }); // eslint-disable-line no-await-in-loop
      for (const email of (person && theirs.get(id)) || []) {
        if (list.ok && !list.emails.has(email)) continue;
        const next = await open(person, email, null, now, deps); // eslint-disable-line no-await-in-loop
        if (next) { store.people[id] = store.people[id] || { boxes: {} }; store.people[id].boxes[email] = next; done.failed.push(email); } else done.on.push(email);
      }
    }
    const gone = new Set(returned);
    store.before = store.before.filter((id) => !gone.has(id));
  }

  if (JSON.stringify(store) !== wasStored) await save(store);
  return done;
}

const reconcile = (opts) => oneAtATime(() => run(opts));

// the button on the employee page: close this leaver's mailbox now (also one who left before this started) -> { status, body }
async function closeNow(actor, employee) {
  if (!CP.configured()) return { status: 409, body: { error: 'TeamLink is not connected to cPanel on this server.' } };
  if (!LEFT.includes(employee.employmentStatus)) return { status: 409, body: { error: 'This person is still working here, so their webmail stays on.' } };
  await oneAtATime(async () => {
    const store = (await load()) || { since: new Date().toISOString(), before: (await leftPeople()).map((p) => p.id), people: {} };
    store.before = store.before.filter((id) => id !== employee.id);
    await save(store);
    await run({ onlyId: employee.id, actor });
  });
  return { status: 200, body: { ok: true, webmail: await statusOf(employee) } };
}

// what the employee page says (null = nothing to say)  -> { tone, text, canClose }
async function statusOf(employee) {
  const addresses = (await addressesOf([employee.id])).get(employee.id) || [];
  const hasLeft = LEFT.includes(employee.employmentStatus);
  if (!CP.configured()) {
    if (!hasLeft) return null;
    const [row] = await prisma.$queryRawUnsafe('SELECT "companyEmail" FROM "Employee" WHERE "id" = ?', employee.id);
    return row && row.companyEmail ? { tone: 'amber', text: `This person has left. TeamLink is not connected to cPanel, so turn ${row.companyEmail} off in cPanel.`, canClose: false } : null;
  }
  const store = await load();
  const boxes = Object.entries((store && store.people[employee.id] && store.people[employee.id].boxes) || {});
  if (!hasLeft) {
    const stuck = boxes.find(([, b]) => b.state === 'opening');
    return stuck ? { tone: 'amber', text: `${stuck[0]} is still off (${stuck[1].why}). TeamLink tries again by itself.`, canClose: false } : null;
  }
  if (!addresses.length && !boxes.length) return null;
  if (!boxes.length) {
    return !store || store.before.includes(employee.id)
      ? { tone: 'amber', text: `Not turned off by TeamLink: this person left before it started doing this (${addresses.join(', ')}).`, canClose: true }
      : { tone: 'amber', text: 'Being turned off. Open this page again in a minute.', canClose: true };
  }
  const lines = boxes.map(([email, b]) => {
    if (b.state === 'off') return `${email}: sign-in is off since ${istText(b.at)}. Mail still arrives.`;
    if (b.state === 'none') return `${email}: there is no such mailbox in cPanel.`;
    if (b.state === 'skipped') return `${email}: still on, because ${b.why}.`;
    return `${email}: not turned off yet (${b.why}). TeamLink tries again by itself.`;
  });
  const allOff = boxes.every(([, b]) => b.state === 'off' || b.state === 'none');
  return { tone: allOff ? 'green' : 'amber', text: lines.join(' '), canClose: boxes.some(([, b]) => b.state === 'failed') };
}

// a person's status was written: look again in a few seconds (db.js). Only once start() has run, so scripts and the sandbox do nothing.
let started = false;
let timer = null;
const quietly = () => reconcile().then((r) => {
  if (r.ran && (r.off.length || r.on.length)) console.log(`[webmail] sign-in turned off: ${r.off.length}, on: ${r.on.length}`);
}).catch((e) => console.error('[webmail]', e.message));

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
  // at once, so the list of people who had already left is taken before anybody else leaves
  quietly();
  const every = setInterval(quietly, EVERY_MS);
  if (every.unref) every.unref();
}

module.exports = { KEY, reconcile, closeNow, statusOf, afterWrite, touchesStatus, start };
