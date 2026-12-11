// ---------------------------------------------------------------------------
// DOCUMENTS AND POLICIES: THE REMAINING PIECES (HR gap area 6, founder 2026-12-04). Everything shows inside Employee Services >
// Documents, in the sections that were already there. No new module, tab or menu entry.
//
//   policy file     the text or the file (PDF / Word) of each policy version, kept even if the policy is later deleted (Q48, Q53)
//   accept by       "must be accepted within N days", who is late, a reminder HR sends by hand, and the new joiners' mandatory
//                   policies (Q46, Q378, Q379)
//   agreements      an NDA or agreement sent to people to read and accept inside TeamLink; each acceptance becomes an item in the
//                   expiry tracker (Q36). An acceptance record, NOT an Aadhaar or other legal e-signature.
//   pending docs    HR chooses which documents everybody must give; the list of who still owes what (Q34, Q42), and uploaded
//                   documents that normally expire but have no date on record (Q35, Q220)
//
// Nothing is sent by itself. Automatic reminders need BOTH the existing reminders switch and the new "also remind people who have not
// accepted" tick, which starts OFF.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { NOT_SYSTEM_EMPLOYEE } = require('./systemAccounts');
const { EXITED, parseAudience, resolveAudience, reachesEmployee } = require('./audience');
const { DOC_TYPES, PHOTO_DOC_TYPE, OTHER_DOC_TYPE } = require('./employeeDocTypes');
const attachments = require('./attachments');
const D = require('./docRegister');
const P = require('./policyRegister');
const { needsSignature } = require('./policySign');

const { dayOfDate, istToday, isDay, toDate, cleanLine, cleanText } = D;
const REQUIRED_KEY = 'docregister.required';
const AGREEMENT_KINDS = D.KINDS.filter((k) => k !== 'Document');
const MAX_BYTES = 5 * 1024 * 1024;
const NEW_JOINER_DAYS = 90;

const bad = (error, status = 400) => ({ error, status });
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const live = (p) => p.published && (p.approvalStatus || 'Approved') === 'Approved';
const ownEmployee = (user) => prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true, name: true, department: true, dateOfJoining: true } });
const working = (extra = []) => prisma.employee.findMany({
  where: { AND: [{ employmentStatus: { notIn: EXITED } }, NOT_SYSTEM_EMPLOYEE, ...extra] },
  select: { id: true, employeeCode: true, name: true, department: true, designation: true, dateOfJoining: true, userId: true }, orderBy: { name: 'asc' },
});
const send = async (userIds, note) => {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length) await require('./notify').notifyUsers(ids, note); // eslint-disable-line global-require
  return ids.length;
};

// A picture, PDF or Word file, checked by its first bytes (utils/attachments.js).
function storeFile(file) {
  try { return { stored: attachments.store(file, { maxBytes: MAX_BYTES, allowWord: true }) }; } catch (e) {
    return bad(e.code === 'BAD_TYPE' ? 'Only PDF, Word and picture files can be attached.' : attachments.MESSAGE[e.code] || 'That file could not be saved.');
  }
}

// ------------------------------------------------------------------------------------------------------------- policy files
const currentNoOf = async (policyId) => {
  const v = await prisma.policyVersion.findFirst({ where: { policyId }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } });
  return v ? v.versionNo : 1;
};
const fileView = (f) => ({ versionNo: f.versionNo, hasFile: !!f.fileStored, fileName: f.fileName || '', text: f.body || '', addedBy: f.addedByName || '', addedAt: f.addedAt });

async function filesOf(policyId) {
  return (await prisma.policyFile.findMany({ where: { policyId }, orderBy: { versionNo: 'desc' } })).map(fileView);
}

/** HR keeps the wording of one version. file and / or text. A version's file may be replaced; the others are never touched. */
async function saveFile(user, policyId, { versionNo, text, file }) {
  const p = await prisma.policyDocument.findUnique({ where: { id: String(policyId) } });
  if (!p) return bad('There is no such policy.', 404);
  const current = await currentNoOf(p.id);
  const n = versionNo ? Number(versionNo) : current;
  if (!Number.isInteger(n) || n < 1 || n > current) return bad(`Choose a version from 1 to ${current}.`);
  const body = cleanText(text, 40000);
  if (!body && !file) return bad('Attach the policy file or paste its wording.');
  const old = await prisma.policyFile.findUnique({ where: { policyId_versionNo: { policyId: p.id, versionNo: n } } });
  const data = { title: p.title, addedByName: user.name || null, addedAt: new Date() };
  if (body) data.body = body;
  if (file) {
    const s = storeFile(file);
    if (s.error) return s;
    Object.assign(data, { fileStored: s.stored.billFile, fileName: s.stored.billName, fileMime: s.stored.billMime });
  }
  await prisma.policyFile.upsert({ where: { policyId_versionNo: { policyId: p.id, versionNo: n } }, create: { policyId: p.id, versionNo: n, ...data }, update: data });
  if (file && old && old.fileStored) attachments.remove(old.fileStored);
  await logAudit({ userId: user.id, action: `Policy wording saved (version ${n})`, entity: 'PolicyDocument', entityId: p.id, toValue: `${p.title}${data.fileName ? `: ${data.fileName}` : ''}` });
  return { files: await filesOf(p.id) };
}

/** The wording to read. HR: any version, also of a deleted policy. Anybody else: the current version of a policy sent to them. */
async function readFile(user, policyId, versionNo, isHr) {
  const id = String(policyId);
  let n = versionNo ? Number(versionNo) : null;
  if (!isHr) {
    const p = await prisma.policyDocument.findUnique({ where: { id } });
    const own = await ownEmployee(user);
    if (!p || !live(p) || !own || !reachesEmployee(p, own)) return bad('This policy was not sent to you.', 403);
    n = null; // only the newest wording on file
  }
  const where = n ? { policyId: id, versionNo: n } : { policyId: id };
  const f = await prisma.policyFile.findFirst({ where, orderBy: { versionNo: 'desc' } });
  if (!f) return bad('No wording has been saved for this policy.', 404);
  return { file: f };
}

/** The policies this login may read the wording of. */
async function readable(user, isHr) {
  const have = [...new Set((await prisma.policyFile.findMany({ select: { policyId: true } })).map((f) => f.policyId))];
  if (!have.length || isHr) return { policyIds: have };
  const own = await ownEmployee(user);
  const policies = await prisma.policyDocument.findMany({ where: { id: { in: have } } });
  return { policyIds: own ? policies.filter((p) => live(p) && reachesEmployee(p, own)).map((p) => p.id) : [] };
}

/** Deleted policies whose wording was kept. */
async function removedPolicies() {
  const files = await prisma.policyFile.findMany({ orderBy: [{ policyId: 'asc' }, { versionNo: 'desc' }] });
  if (!files.length) return { rows: [] };
  const alive = new Set((await prisma.policyDocument.findMany({ where: { id: { in: [...new Set(files.map((f) => f.policyId))] } }, select: { id: true } })).map((p) => p.id));
  const m = new Map();
  files.filter((f) => !alive.has(f.policyId)).forEach((f) => {
    if (!m.has(f.policyId)) m.set(f.policyId, { policyId: f.policyId, title: f.title || 'Policy', versions: [] });
    m.get(f.policyId).versions.push(fileView(f));
  });
  return { rows: [...m.values()] };
}

// ------------------------------------------------------------------------------------------------------------- accept by, reminders
// For every live policy: where each person stands and, when "accept within N days" is set, by when and whether that day has passed.
// Counting starts on the latest of: the day the version that must be accepted came out, and the day the person joined.
async function standing(now = Date.now()) {
  const [ctx, rules, people] = await Promise.all([P.loadAll(), prisma.policyRule.findMany(), working()]);
  const today = istToday(now);
  const ruleOf = new Map(rules.map((r) => [r.policyId, r]));
  const joined = new Map(people.map((e) => [e.id, dayOfDate(e.dateOfJoining)]));
  return ctx.policies.filter(live).map((p) => {
    const w = P.work(p, ctx);
    const rule = ruleOf.get(p.id) || null;
    const reack = w.versions.find((v) => v.versionNo === w.reackFrom && v.requireReack);
    const out = dayOfDate(reack ? reack.recordedAt : p.createdAt);
    const list = w.people.map((x) => {
      const j = joined.get(x.employeeId) || null;
      const from = j && j > out ? j : out;
      const dueOn = rule && rule.acceptWithinDays ? addDays(from, rule.acceptWithinDays) : null;
      const open = x.state !== 'Current';
      return { ...x, joined: j, dueOn: open ? dueOn : null, late: open && !!dueOn && dueOn < today };
    });
    return { policy: p, rule, people: list, versions: w.versions };
  });
}

const ruleView = (r) => ({ acceptWithinDays: r ? r.acceptWithinDays : null, lastRemindedOn: r ? dayOfDate(r.lastRemindedOn) : null });

// Map(userId -> the day they last opened this policy's wording)
async function openedBy(policyId) {
  const RL = require('./readLog'); // eslint-disable-line global-require
  await RL.ensure();
  const rows = await prisma.$queryRawUnsafe('SELECT "userId", MAX("at") AS "at" FROM "ReadLog" WHERE "entity" = ? AND "entityId" = ? GROUP BY "userId"', 'PolicyText', policyId);
  return new Map(rows.map((r) => [r.userId, istToday(Date.parse(r.at))]));
}

async function acceptance(policyId) {
  const all = await standing();
  const one = all.find((x) => x.policy.id === String(policyId));
  if (!one) {
    const rule = await prisma.policyRule.findUnique({ where: { policyId: String(policyId) } });
    return { rule: ruleView(rule), published: false, waiting: [], late: 0 };
  }
  const opened = await openedBy(one.policy.id);
  const waiting = one.people.filter((x) => x.state !== 'Current').map(({ userId, ...x }) => ({ ...x, openedOn: opened.get(userId) || null }));
  return { rule: ruleView(one.rule), published: true, waiting, late: waiting.filter((x) => x.late).length };
}

async function setRule(user, policyId, body) {
  const p = await prisma.policyDocument.findUnique({ where: { id: String(policyId) } });
  if (!p) return bad('There is no such policy.', 404);
  const raw = (body || {}).acceptWithinDays;
  const days = raw === '' || raw === null || raw === undefined ? null : Number(raw);
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) return bad('"Accept within" is a whole number of days, 1 to 365.');
  await prisma.policyRule.upsert({ where: { policyId: p.id }, create: { policyId: p.id, acceptWithinDays: days }, update: { acceptWithinDays: days } });
  await logAudit({ userId: user.id, action: 'Policy acceptance deadline saved', entity: 'PolicyDocument', entityId: p.id, toValue: `${p.title}: ${days ? `within ${days} days` : 'no deadline'}` });
  return acceptance(p.id);
}

/** HR presses "Remind those who have not accepted". */
async function remindPolicy(user, policyId) {
  const one = (await standing()).find((x) => x.policy.id === String(policyId));
  if (!one) return bad('This policy is not published to employees.', 409);
  const waiting = one.people.filter((x) => x.state !== 'Current');
  if (!waiting.length) return bad('Everybody has accepted it.', 409);
  const told = await send(waiting.map((x) => x.userId), { title: `📘 Please read and accept: ${one.policy.title}`, message: `${one.policy.title} is waiting for you in Employee Services → Documents. Please read it and accept it.`, open: '/employee-services?tab=documents' });
  await prisma.policyRule.upsert({ where: { policyId: one.policy.id }, create: { policyId: one.policy.id, lastRemindedOn: toDate(istToday()) }, update: { lastRemindedOn: toDate(istToday()) } });
  await logAudit({ userId: user.id, action: 'Policy acceptance reminder sent', entity: 'PolicyDocument', entityId: one.policy.id, toValue: `${one.policy.title}: ${told} people` });
  return { told, waiting: waiting.length };
}

/** People who joined in the last 90 days and the mandatory policies each has or has not accepted. */
async function newJoiners() {
  const all = (await standing()).filter((x) => needsSignature(x.policy));
  const from = addDays(istToday(), -NEW_JOINER_DAYS);
  const people = (await working()).filter((e) => { const j = dayOfDate(e.dateOfJoining); return j && j >= from; });
  const rows = people.map((e) => {
    const mine = all.map((x) => ({ x, me: x.people.find((y) => y.employeeId === e.id) })).filter((y) => y.me);
    const open = mine.filter((y) => y.me.state !== 'Current');
    return {
      employeeId: e.id, employeeCode: e.employeeCode, name: e.name, department: e.department, joined: dayOfDate(e.dateOfJoining),
      mandatory: mine.length, accepted: mine.length - open.length, waiting: open.map((y) => y.x.policy.title), late: open.filter((y) => y.me.late).length,
    };
  }).sort((a, b) => b.waiting.length - a.waiting.length || b.joined.localeCompare(a.joined));
  return { days: NEW_JOINER_DAYS, mandatoryPolicies: all.length, rows };
}

/** The same review plan for every policy that has none. */
async function planAll(user, body) {
  const months = Number((body || {}).reviewEveryMonths);
  if (!Number.isInteger(months) || months < 1 || months > 60) return bad('Reviewed every N months: a whole number from 1 to 60.');
  const [policies, regs] = await Promise.all([prisma.policyDocument.findMany({ select: { id: true } }), prisma.policyRegister.findMany({ select: { policyId: true, reviewEveryMonths: true } })]);
  const has = new Set(regs.filter((r) => r.reviewEveryMonths).map((r) => r.policyId));
  let done = 0;
  for (const p of policies.filter((x) => !has.has(x.id))) { // eslint-disable-line no-restricted-syntax
    const out = await P.setReview(user, p.id, { reviewEveryMonths: months, ownerName: (body || {}).ownerName }); // eslint-disable-line no-await-in-loop
    if (!out.error) done += 1;
  }
  return { done };
}

/** The employee's own: mandatory policies still to accept for the first time, with the wording there is to read. */
async function myMandatory(user) {
  const own = await ownEmployee(user);
  if (!own) return [];
  const all = (await standing()).filter((x) => needsSignature(x.policy));
  const withText = new Set((await prisma.policyFile.findMany({ select: { policyId: true } })).map((f) => f.policyId));
  return all.map((x) => ({ x, me: x.people.find((y) => y.employeeId === own.id) }))
    .filter((y) => y.me && y.me.state === 'Not acknowledged')
    .map((y) => ({ policyId: y.x.policy.id, title: y.x.policy.title, dueOn: y.me.dueOn, late: y.me.late, hasWording: withText.has(y.x.policy.id) }));
}

/** Called after a first acceptance on the Documents page: the version accepted is written down, not worked out later from the date. */
async function noteVersionAccepted(policyId, employeeId, signedName) {
  const versionNo = await currentNoOf(policyId);
  await prisma.policyAckVersion.upsert({ where: { policyId_employeeId_versionNo: { policyId, employeeId, versionNo } }, update: signedName ? { signedName } : {}, create: { policyId, employeeId, versionNo, signedName: signedName || null } });
  return versionNo;
}

// ------------------------------------------------------------------------------------------------------------- agreements to accept
const agreementView = (a, people) => ({
  id: a.id, kind: a.kind, title: a.title, text: a.body || '', hasFile: !!a.fileStored, fileName: a.fileName || '', expiresOn: dayOfDate(a.expiresOn),
  closed: !!a.closedAt, createdBy: a.createdByName || '', createdAt: a.createdAt,
  ...(people ? { sent: people.length, accepted: people.filter((p) => p.acceptedAt).length } : {}),
});

async function agreements() {
  const [list, people] = await Promise.all([prisma.staffAgreement.findMany({ orderBy: { createdAt: 'desc' } }), prisma.staffAgreementPerson.findMany({ select: { agreementId: true, acceptedAt: true } })]);
  return { kinds: AGREEMENT_KINDS, rows: list.map((a) => agreementView(a, people.filter((p) => p.agreementId === a.id))) };
}

async function agreementDetail(id) {
  const a = await prisma.staffAgreement.findUnique({ where: { id: String(id) } });
  if (!a) return bad('There is no such agreement.', 404);
  const people = await prisma.staffAgreementPerson.findMany({ where: { agreementId: a.id }, orderBy: { employeeName: 'asc' } });
  return {
    agreement: agreementView(a, people),
    people: people.map((p) => ({ employeeId: p.employeeId, name: p.employeeName, employeeCode: p.employeeCode, department: p.department, acceptedAt: p.acceptedAt, typedName: p.typedName || '' })),
  };
}

/** HR writes the agreement and chooses the people. body: { kind, title, text, expiresOn?, audience } -> { agreement } */
async function createAgreement(user, body) {
  const b = body || {};
  const kind = String(b.kind || 'NDA');
  if (!AGREEMENT_KINDS.includes(kind)) return bad('Choose what this is: NDA or an agreement.');
  const title = cleanLine(b.title, 120);
  if (!title) return bad('Give the agreement a name.');
  const text = cleanText(b.text, 40000);
  if (text.length < 20 && !b.withFile) return bad('Write the wording the person is accepting, or attach it as a file.');
  const expiresOn = b.expiresOn ? String(b.expiresOn).slice(0, 10) : null;
  if (expiresOn && (!isDay(expiresOn) || expiresOn <= istToday())) return bad('The expiry date must be a date after today.');
  const aud = parseAudience(b);
  if (!aud) return bad('Choose who it is sent to.');
  const resolved = await resolveAudience(user, aud);
  if (!resolved.ok) return bad(resolved.error, resolved.status);
  const people = await working([{ id: { in: resolved.employees.map((e) => e.id) } }]);
  if (!people.length) return bad('Nobody working now is in that choice.');
  const a = await prisma.staffAgreement.create({ data: { kind, title, body: text || null, expiresOn: expiresOn ? toDate(expiresOn) : null, createdByName: user.name || null, createdById: user.id } });
  await prisma.$transaction(people.map((e) => prisma.staffAgreementPerson.create({ data: { agreementId: a.id, employeeId: e.id, employeeName: e.name, employeeCode: e.employeeCode, department: e.department } })));
  await logAudit({ userId: user.id, action: `${kind} sent for acceptance`, entity: 'StaffAgreement', entityId: a.id, toValue: `${title}: ${people.length} people` });
  return { agreement: agreementView(a, people.map(() => ({ acceptedAt: null }))) };
}

/** Tell the people who have not accepted yet. Used once after sending and by HR's "Remind" button. */
async function remindAgreement(user, id) {
  const a = await prisma.staffAgreement.findUnique({ where: { id: String(id) } });
  if (!a) return bad('There is no such agreement.', 404);
  if (a.closedAt) return bad('This agreement is closed.', 409);
  const open = await prisma.staffAgreementPerson.findMany({ where: { agreementId: a.id, acceptedAt: null }, select: { employeeId: true } });
  if (!open.length) return bad('Everybody has accepted it.', 409);
  const people = await working([{ id: { in: open.map((p) => p.employeeId) } }]);
  const told = await send(people.map((e) => e.userId), { title: `✍️ Please read and accept: ${a.title}`, message: `The ${a.kind === 'NDA' ? 'NDA' : 'agreement'} "${a.title}" is waiting for you in Employee Services → Documents.`, open: '/employee-services?tab=documents' });
  await logAudit({ userId: user ? user.id : null, action: 'Agreement reminder sent', entity: 'StaffAgreement', entityId: a.id, toValue: `${a.title}: ${told} people` });
  return { told, waiting: open.length };
}

/** The file with the wording. Attached after the agreement is made, before anybody has accepted. */
async function attachAgreementFile(user, id, file) {
  const a = await prisma.staffAgreement.findUnique({ where: { id: String(id) } });
  if (!a) return bad('There is no such agreement.', 404);
  if (await prisma.staffAgreementPerson.count({ where: { agreementId: a.id, acceptedAt: { not: null } } })) return bad('Somebody has already accepted it, so its wording can no longer change.', 409);
  const s = storeFile(file);
  if (s.error) return s;
  await prisma.staffAgreement.update({ where: { id: a.id }, data: { fileStored: s.stored.billFile, fileName: s.stored.billName, fileMime: s.stored.billMime } });
  if (a.fileStored) attachments.remove(a.fileStored);
  await logAudit({ userId: user.id, action: 'Agreement file attached', entity: 'StaffAgreement', entityId: a.id, toValue: s.stored.billName });
  return { ok: true };
}

async function agreementFile(user, id, isHr) {
  const a = await prisma.staffAgreement.findUnique({ where: { id: String(id) } });
  if (!a || !a.fileStored) return bad('There is no file with this agreement.', 404);
  if (!isHr) {
    const own = await ownEmployee(user);
    if (!own || !(await prisma.staffAgreementPerson.findFirst({ where: { agreementId: a.id, employeeId: own.id } }))) return bad('This agreement was not sent to you.', 403);
  }
  return { file: a };
}

async function closeAgreement(user, id) {
  const a = await prisma.staffAgreement.findUnique({ where: { id: String(id) } });
  if (!a) return bad('There is no such agreement.', 404);
  await prisma.staffAgreement.update({ where: { id: a.id }, data: { closedAt: new Date() } });
  await logAudit({ userId: user.id, action: 'Agreement closed to new acceptances', entity: 'StaffAgreement', entityId: a.id, toValue: a.title });
  return { ok: true };
}

async function myAgreements(user) {
  const own = await ownEmployee(user);
  if (!own) return { rows: [] };
  const mine = await prisma.staffAgreementPerson.findMany({ where: { employeeId: own.id } });
  if (!mine.length) return { rows: [] };
  const list = await prisma.staffAgreement.findMany({ where: { id: { in: mine.map((m) => m.agreementId) } }, orderBy: { createdAt: 'desc' } });
  const of = new Map(mine.map((m) => [m.agreementId, m]));
  return { rows: list.filter((a) => (a.body || a.fileStored) && (of.get(a.id).acceptedAt || !a.closedAt)).map((a) => ({ ...agreementView(a), acceptedAt: of.get(a.id).acceptedAt, myName: own.name })) };
}

/** The person accepts: types their full name. An item appears in the expiry tracker, and the history says how it was accepted. */
async function acceptAgreement(user, id, body, ip) {
  const own = await ownEmployee(user);
  if (!own) return bad('No employee record is linked to this login.', 404);
  const a = await prisma.staffAgreement.findUnique({ where: { id: String(id) } });
  if (!a) return bad('There is no such agreement.', 404);
  const me = await prisma.staffAgreementPerson.findFirst({ where: { agreementId: a.id, employeeId: own.id } });
  if (!me) return bad('This agreement was not sent to you.', 403);
  if (me.acceptedAt) return bad('You have already accepted it.', 409);
  if (a.closedAt) return bad('This agreement is closed. Please speak to HR.', 409);
  if (!a.body && !a.fileStored) return bad('The wording is not attached yet. Please speak to HR.', 409);
  const typed = cleanLine((body || {}).typedName, 120);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-zऀ-ൿ]+/g, '');
  if (norm(typed) !== norm(own.name)) return bad(`Type your full name as it is on record: ${own.name}`);
  const now = new Date();
  // claim first, so two presses cannot make two tracker items
  const claimed = await prisma.staffAgreementPerson.updateMany({ where: { id: me.id, acceptedAt: null }, data: { acceptedAt: now, typedName: typed, ip: cleanLine(ip, 60) || null } });
  if (!claimed.count) return bad('You have already accepted it.', 409);
  const emp = await prisma.employee.findUnique({ where: { id: own.id }, select: { employeeCode: true, department: true } });
  const item = await prisma.trackedDocument.create({
    data: {
      employeeId: own.id, employeeCode: emp.employeeCode, employeeName: own.name, department: emp.department || null, kind: a.kind, title: a.title,
      issuedOn: toDate(istToday()), expiresOn: a.expiresOn, note: 'Accepted inside TeamLink (typed name)', createdByName: a.createdByName,
      history: JSON.stringify([{ at: now.toISOString(), by: own.name, action: 'Accepted online', note: `Typed name "${typed}"`, to: dayOfDate(a.expiresOn) }]),
    },
  });
  await prisma.staffAgreementPerson.update({ where: { id: me.id }, data: { trackedDocumentId: item.id } });
  await logAudit({ userId: user.id, action: `${a.kind} accepted online`, entity: 'StaffAgreement', entityId: a.id, toValue: `${own.name}: ${a.title}` });
  return { ok: true };
}

// ------------------------------------------------------------------------------------------------------------- pending documents
const CHOOSABLE = DOC_TYPES.filter((t) => ![PHOTO_DOC_TYPE, OTHER_DOC_TYPE].includes(t)).concat(PHOTO_DOC_TYPE);

async function requiredTypes() {
  const row = await prisma.appSetting.findUnique({ where: { key: REQUIRED_KEY } }).catch(() => null);
  let v = [];
  try { v = JSON.parse((row && row.value) || '[]'); } catch { v = []; }
  return (Array.isArray(v) ? v : []).filter((t) => CHOOSABLE.includes(t));
}
async function saveRequired(user, body) {
  const types = [...new Set(Array.isArray((body || {}).types) ? body.types.map(String) : [])].filter((t) => CHOOSABLE.includes(t));
  const value = JSON.stringify(types);
  await prisma.appSetting.upsert({ where: { key: REQUIRED_KEY }, create: { key: REQUIRED_KEY, value, updatedById: user.id }, update: { value, updatedById: user.id } });
  await logAudit({ userId: user.id, action: 'Documents everybody must give were changed', entity: 'DocRegister', entityId: REQUIRED_KEY, toValue: types.join(', ') || 'none' });
  return pending();
}

async function pending({ q = '' } = {}) {
  const types = await requiredTypes();
  const people = await working();
  const have = new Map();
  if (types.length) {
    (await prisma.employeeDocument.findMany({ where: { docType: { in: types } }, select: { employeeId: true, docType: true } }))
      .forEach((d) => { if (!have.has(d.employeeId)) have.set(d.employeeId, new Set()); have.get(d.employeeId).add(d.docType); });
  }
  const needle = cleanLine(q, 80).toLowerCase();
  const rows = !types.length ? [] : people.map((e) => ({ employeeId: e.id, employeeCode: e.employeeCode, name: e.name, department: e.department, missing: types.filter((t) => !(have.get(e.id) || new Set()).has(t)), userId: e.userId }))
    .filter((r) => r.missing.length && (!needle || `${r.name} ${r.employeeCode || ''}`.toLowerCase().includes(needle)))
    .sort((a, b) => b.missing.length - a.missing.length || a.name.localeCompare(b.name));
  return { types, choices: CHOOSABLE, total: people.length, complete: types.length ? people.length - rows.length : 0, rows: rows.map(({ userId, ...r }) => r) };
}

/** HR presses "Remind" on the pending list: each person is told only their own missing documents. */
async function remindPendingDocs(user) {
  const { rows } = await pending();
  if (!rows.length) return bad('Nobody is missing a document.', 409);
  const users = new Map((await working([{ id: { in: rows.map((r) => r.employeeId) } }])).map((e) => [e.id, e.userId]));
  let told = 0;
  for (const r of rows) { // eslint-disable-line no-restricted-syntax
    told += await send([users.get(r.employeeId)], { title: '📎 Documents pending', message: `Please upload in your profile: ${r.missing.join(', ')}.`, open: '/employee-services?tab=documents' }); // eslint-disable-line no-await-in-loop
  }
  await logAudit({ userId: user.id, action: 'Pending documents reminder sent', entity: 'DocRegister', entityId: 'pending', toValue: `${told} people` });
  return { told };
}

/** Uploaded documents that normally carry an expiry date (passport, licence, visa ...) with no date in the tracker. */
const EXPIRES = /passport|licen[cs]e|visa|permit|insurance|registration|medical|fitness|police|verification/i;
async function withoutExpiry() {
  const [docs, people, linked] = await Promise.all([
    prisma.employeeDocument.findMany({ select: { id: true, employeeId: true, docType: true, docName: true, fileName: true, uploadedAt: true }, orderBy: { uploadedAt: 'desc' } }),
    working(),
    prisma.trackedDocument.findMany({ where: { status: 'Active', documentId: { not: null } }, select: { documentId: true } }),
  ]);
  const of = new Map(people.map((e) => [e.id, e]));
  const done = new Set(linked.map((l) => l.documentId));
  const rows = docs.filter((d) => of.has(d.employeeId) && !done.has(d.id) && EXPIRES.test(`${d.docType} ${d.docName || ''}`))
    .map((d) => { const e = of.get(d.employeeId); return { documentId: d.id, employeeId: e.id, employeeCode: e.employeeCode, name: e.name, department: e.department, title: d.docName || d.docType, docType: d.docType, uploadedOn: dayOfDate(d.uploadedAt) }; });
  return { rows };
}

/** An expiry date typed while uploading a file: the tracker item is made and linked to that file. */
async function trackUpload(user, employee, doc, expiresOn) {
  const day = String(expiresOn || '').slice(0, 10);
  if (!isDay(day) || doc.docType === PHOTO_DOC_TYPE) return null;
  return prisma.trackedDocument.create({
    data: {
      employeeId: employee.id, employeeCode: employee.employeeCode, employeeName: employee.name, department: employee.department || null, kind: 'Document',
      title: cleanLine(doc.docName || doc.docType, 120), documentId: doc.id, expiresOn: toDate(day), createdByName: user ? user.name : null,
      history: JSON.stringify([{ at: new Date().toISOString(), by: user ? user.name : 'System', action: 'Added while uploading the file', to: day }]),
    },
  });
}

// ------------------------------------------------------------------------------------------------------------- automatic reminders
/** Part of the daily reminder job. Needs the reminders ON and "also remind people who have not accepted" ticked. Once a week each. */
async function remindWaiting({ now = Date.now(), notify } = {}) {
  const st = await D.getSettings();
  if (!st.enabled || !st.tellPending) return { skipped: true };
  const today = istToday(now);
  const tell = notify || require('./notify').notifyUsers; // eslint-disable-line global-require
  const weekAgo = addDays(today, -7);
  const told = [];
  for (const x of await standing(now)) { // eslint-disable-line no-restricted-syntax
    const late = x.people.filter((p) => p.late && p.userId);
    if (!late.length || (x.rule && x.rule.lastRemindedOn && dayOfDate(x.rule.lastRemindedOn) > weekAgo)) continue; // eslint-disable-line no-continue
    await tell(late.map((p) => p.userId), { title: `📘 Overdue: please accept ${x.policy.title}`, message: `${x.policy.title} should have been accepted by now. Please read it in Employee Services → Documents and accept it.`, open: '/employee-services?tab=documents' }).catch(() => null); // eslint-disable-line no-await-in-loop
    await prisma.policyRule.update({ where: { policyId: x.policy.id }, data: { lastRemindedOn: toDate(today) } }); // eslint-disable-line no-await-in-loop
    told.push({ policyId: x.policy.id, people: late.length });
  }
  return { told };
}

module.exports = {
  AGREEMENT_KINDS, CHOOSABLE, filesOf, saveFile, readFile, readable, removedPolicies, standing, acceptance, setRule, remindPolicy, newJoiners, planAll, myMandatory,
  noteVersionAccepted, agreements, agreementDetail, createAgreement, remindAgreement, attachAgreementFile, agreementFile, closeAgreement, myAgreements,
  acceptAgreement, requiredTypes, saveRequired, pending, remindPendingDocs, withoutExpiry, trackUpload, remindWaiting,
};
