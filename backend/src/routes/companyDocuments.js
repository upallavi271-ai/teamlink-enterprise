// ---------------------------------------------------------------------------
// OUR COMPANY'S PAPERS, SHARED WITH ANYONE (founder 2026-12-04: "company related gst, pan etc... ee documents anni verey clients ledha
// existing clients ki pdfs share cheyyali antey, asalu em cheyyali, yela cheyyali" -> "sir evarikaina share cheyyalai anukuntey chesey laaga")
//
// Staff (Super Admin / Admin and the HR approver - Purna Sir; utils/agreementWorkflow.js rolesOf):
//   GET    /api/company-documents/access              { canManage }
//   GET    /api/company-documents                     the papers + every share
//   POST   /api/company-documents                     upload (multipart: file, title, docType, expiryDate, note)
//   PATCH  /api/company-documents/:id                 title / type / expiry / note; a new file replaces the copy (multipart)
//   POST   /api/company-documents/:id/archive         hide it (nothing is deleted; ?undo=1 brings it back)
//   GET    /api/company-documents/:id/file            open it
//   POST   /api/company-documents/share               { docIds, clientIds[] } -> each client's portal  |  { docIds, link: { recipient, days } } -> a link
//   POST   /api/company-documents/shares/:id/revoke   take a share back
// Client login (mounted at /api/portal/client/company-documents, inside the client portal allow-list):
//   GET    /                                          the papers shared with THEIR company
//   GET    /:id/file                                  one of them
// Anyone with the link (no login, mounted at /api/public/company-doc):
//   GET    /:token                                    a small page listing the papers      GET /:token/:docId   the file
// PDF / JPG / PNG, checked by their bytes, at most 5 MB (utils/attachments.js).
// ---------------------------------------------------------------------------
const express = require('express');
const crypto = require('crypto');
const prisma = require('../db');
const { requireAuth } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const attachments = require('../utils/attachments');
const WF = require('../utils/agreementWorkflow');

const wrap = (fn) => (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };
const DOC_TYPES = ['GST certificate', 'PAN card', 'MSME / Udyam', 'Incorporation certificate', 'Cancelled cheque', 'Company profile', 'Other'];
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const clean = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const typeOf = (v) => DOC_TYPES.find((t) => t.toLowerCase() === String(v || '').toLowerCase()) || 'Other';
const idsOf = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } };
const notReady = (res) => res.status(503).json({ error: 'Company documents open after the database update. Please try again in a few minutes.' });
const tableMissing = (e) => /no such table|does not exist|CompanyDocument/i.test(String(e && e.message));

function publicBase(req) {
  if (process.env.APP_BASE_URL) return String(process.env.APP_BASE_URL).replace(/\/+$/, '');
  const origin = req.headers && req.headers.origin;
  if (origin) return String(origin).replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`.replace(':4010', ':5183');
}
const linkOf = (req, token) => `${publicBase(req)}/api/public/company-doc/${token}`;

function expiryState(d) {
  if (!d.expiryDate) return null;
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  if (d.expiryDate < today) return 'Expired';
  const soon = new Date(Date.now() + 330 * 60000 + 30 * 86400000).toISOString().slice(0, 10);
  return d.expiryDate <= soon ? 'Expiring soon' : 'Valid';
}
const shapeDoc = (d) => ({
  id: d.id, title: d.title, docType: d.docType, fileName: d.fileName, fileMime: d.fileMime, fileSize: d.fileSize,
  expiryDate: d.expiryDate, expiry: expiryState(d), note: d.note, uploadedByName: d.uploadedByName, createdAt: d.createdAt, updatedAt: d.updatedAt,
  archived: !!d.archivedAt,
});

function sendFile(res, d, download) {
  const full = attachments.resolveStored(d.fileStored);
  if (!full) return res.status(404).json({ error: 'That file is no longer on the server.' });
  res.set('Cache-Control', 'private, no-store');
  if (d.fileMime) res.type(d.fileMime);
  res.set('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${String(d.fileName || d.title || 'document').replace(/[^\w.\- ()]+/g, '-')}"`);
  return res.sendFile(full);
}

async function readUpload(req, res) {
  let parsed;
  try { parsed = await attachments.parseMultipart(req); } catch (err) {
    res.status(err.code === 'TOO_LARGE' ? 413 : 400).json({ error: err.code === 'TOO_LARGE' ? 'That file is over 5 MB. Please upload a smaller one.' : 'Choose a file to upload.' });
    return null;
  }
  let stored = null;
  if (parsed.file) {
    try { stored = attachments.store(parsed.file); } catch (err) {
      res.status(400).json({ error: err.code === 'CONTENT_MISMATCH' ? 'That file is not really a PDF / JPG / PNG.' : (err.code === 'TOO_LARGE' ? 'That file is over 5 MB.' : 'Only PDF, JPG or PNG files can be uploaded.') });
      return null;
    }
    if (!/\.(pdf|png|jpg)$/i.test(stored.billFile)) { attachments.remove(stored.billFile); res.status(400).json({ error: 'Only PDF, JPG or PNG files can be uploaded.' }); return null; }
  }
  return { fields: parsed.fields || {}, stored };
}

// ======================= staff =======================
const staff = express.Router();
staff.use(requireAuth);
async function mayManage(user) {
  try { const r = await WF.rolesOf(user); return !!(r.admin || r.hr); } catch { return false; }
}
staff.use(wrap(async (req, res, next) => {
  if (req.path === '/access') return next();
  if (!(await mayManage(req.user))) return res.status(403).json({ error: 'Company documents are kept by the Super Admin, the Admin and HR.' });
  return next();
}));
const actorOf = (req) => req.user.name || req.user.email || 'Staff';
const audit = (req, action, entityId, toValue, fromValue) => logAudit({ userId: req.user.id, actorName: actorOf(req), action, entity: 'CompanyDocument', entityId, fromValue: fromValue ? String(fromValue).slice(0, 300) : undefined, toValue: toValue ? String(toValue).slice(0, 300) : undefined }).catch(() => null);

staff.get('/access', wrap(async (req, res) => res.json({ canManage: await mayManage(req.user) })));

// the clients to pick from (names only; HR may not have the Clients list itself): not archived, ?q= name, with whether they have a portal login
staff.get('/clients', wrap(async (req, res) => {
  const q = clean(req.query.q, 60);
  const where = { AND: [{ OR: [{ status: null }, { status: { not: 'Archived' } }] }, ...(q ? [{ name: { contains: q } }] : [])] };
  const rows = await prisma.client.findMany({ where, select: { id: true, name: true, status: true }, orderBy: { name: 'asc' }, take: q ? 50 : 1000 });
  const withLogin = new Set((await prisma.user.findMany({ where: { clientId: { in: rows.map((c) => c.id) }, role: 'CLIENT', status: 'Active' }, select: { clientId: true } }).catch(() => [])).map((u) => u.clientId));
  res.json({ rows: rows.map((c) => ({ id: c.id, name: c.name, status: c.status || 'Active', portal: withLogin.has(c.id) })) });
}));

staff.get('/', wrap(async (req, res) => {
  let docs; let shares;
  try {
    [docs, shares] = await Promise.all([
      prisma.companyDocument.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.companyDocumentShare.findMany({ orderBy: { createdAt: 'desc' } }),
    ]);
  } catch (e) { if (tableMissing(e)) return notReady(res); throw e; }
  const cids = [...new Set(shares.map((s) => s.clientId).filter(Boolean))];
  const clients = cids.length ? await prisma.client.findMany({ where: { id: { in: cids } }, select: { id: true, name: true } }) : [];
  const cname = new Map(clients.map((c) => [c.id, c.name]));
  const title = new Map(docs.map((d) => [d.id, d.title]));
  const now = Date.now();
  res.json({
    docTypes: DOC_TYPES,
    docs: docs.map(shapeDoc),
    shares: shares.map((s) => ({
      id: s.id, kind: s.kind, clientId: s.clientId, to: s.kind === 'CLIENT' ? (cname.get(s.clientId) || 'Client') : s.kind === 'MAIL' ? `${s.clientId && cname.get(s.clientId) ? `${cname.get(s.clientId)}: ` : ''}${s.recipient || ''}` : (s.recipient || 'Anyone with the link'),
      docs: idsOf(s.docIds).map((id) => ({ id, title: title.get(id) || '(paper)' })),
      link: s.kind === 'LINK' && s.token ? linkOf(req, s.token) : null,
      expiresAt: s.expiresAt, expired: !!(s.expiresAt && s.expiresAt.getTime() < now), note: s.note,
      sharedByName: s.sharedByName, createdAt: s.createdAt, revoked: !!s.revokedAt, revokedAt: s.revokedAt, revokedByName: s.revokedByName,
      opens: s.opens, lastOpenedAt: s.lastOpenedAt,
    })),
  });
}));

staff.post('/', wrap(async (req, res) => {
  const up = await readUpload(req, res);
  if (!up) return undefined;
  if (!up.stored) return res.status(400).json({ error: 'Choose a file to upload.' });
  const f = up.fields;
  const expiry = clean(f.expiryDate, 10);
  if (expiry && !YMD.test(expiry)) { attachments.remove(up.stored.billFile); return res.status(400).json({ error: 'The expiry date does not look right.' }); }
  const docType = typeOf(f.docType);
  let d;
  try {
    d = await prisma.companyDocument.create({
      data: {
        title: clean(f.title, 120) || docType, docType, fileStored: up.stored.billFile, fileName: up.stored.billName, fileMime: up.stored.billMime, fileSize: up.stored.billSize,
        expiryDate: expiry || null, note: clean(f.note, 300) || null, uploadedById: req.user.id, uploadedByName: actorOf(req),
      },
    });
  } catch (e) { attachments.remove(up.stored.billFile); if (tableMissing(e)) return notReady(res); throw e; }
  await audit(req, 'Company document added', d.id, `${d.docType}: ${d.title} (${d.fileName})`);
  return res.status(201).json({ doc: shapeDoc(d), message: 'Added. Now share it with a client or make a link.' });
}));

staff.patch('/:id', wrap(async (req, res) => {
  const d = await prisma.companyDocument.findUnique({ where: { id: String(req.params.id) } });
  if (!d) return res.status(404).json({ error: 'That paper is not here.' });
  const multipart = /multipart\/form-data/i.test(String(req.headers['content-type'] || ''));
  let f = req.body || {}; let stored = null;
  if (multipart) { const up = await readUpload(req, res); if (!up) return undefined; f = up.fields; stored = up.stored; }
  const data = {};
  if (f.title !== undefined) data.title = clean(f.title, 120) || d.title;
  if (f.docType !== undefined) data.docType = typeOf(f.docType);
  if (f.note !== undefined) data.note = clean(f.note, 300) || null;
  if (f.expiryDate !== undefined) {
    const e = clean(f.expiryDate, 10);
    if (e && !YMD.test(e)) { if (stored) attachments.remove(stored.billFile); return res.status(400).json({ error: 'The expiry date does not look right.' }); }
    data.expiryDate = e || null;
  }
  // a new copy (a renewed GST certificate ...): every share now gives the new file. The old file stays on the server (nothing is deleted).
  if (stored) Object.assign(data, { fileStored: stored.billFile, fileName: stored.billName, fileMime: stored.billMime, fileSize: stored.billSize });
  const n = await prisma.companyDocument.update({ where: { id: d.id }, data });
  if (stored) await audit(req, 'Company document: new copy uploaded', d.id, `${n.fileName} (old file kept: ${d.fileStored})`, d.fileName);
  const changed = ['title', 'docType', 'note', 'expiryDate'].filter((k) => data[k] !== undefined && data[k] !== d[k]);
  if (changed.length) await audit(req, 'Company document changed', d.id, changed.map((k) => `${k}: ${data[k] || '-'}`).join('; '), changed.map((k) => `${k}: ${d[k] || '-'}`).join('; '));
  return res.json({ doc: shapeDoc(n), message: stored ? 'New copy saved. Everyone it is shared with now gets this one.' : 'Saved.' });
}));

staff.post('/:id/archive', wrap(async (req, res) => {
  const d = await prisma.companyDocument.findUnique({ where: { id: String(req.params.id) } });
  if (!d) return res.status(404).json({ error: 'That paper is not here.' });
  const undo = String(req.query.undo || (req.body || {}).undo || '') === '1' || (req.body || {}).undo === true;
  const n = await prisma.companyDocument.update({ where: { id: d.id }, data: undo ? { archivedAt: null, archivedByName: null } : { archivedAt: new Date(), archivedByName: actorOf(req) } });
  await audit(req, undo ? 'Company document brought back' : 'Company document archived', d.id, d.title);
  return res.json({ doc: shapeDoc(n), message: undo ? 'Back in the list. Shares give it again.' : 'Archived: nobody can open it now, the file is kept. "Bring back" undoes it.' });
}));

staff.get('/:id/file', wrap(async (req, res) => {
  const d = await prisma.companyDocument.findUnique({ where: { id: String(req.params.id) } });
  if (!d) return res.status(404).json({ error: 'That paper is not here.' });
  return sendFile(res, d, !!req.query.download);
}));

staff.post('/share', wrap(async (req, res) => {
  const b = req.body || {};
  const want = [...new Set((Array.isArray(b.docIds) ? b.docIds : []).map(String))];
  const docs = want.length ? await prisma.companyDocument.findMany({ where: { id: { in: want }, archivedAt: null } }) : [];
  if (!docs.length) return res.status(400).json({ error: 'Tick at least one paper to share.' });
  const docIds = JSON.stringify(docs.map((d) => d.id));
  const names = docs.map((d) => d.title).join(', ');
  const note = clean(b.note, 300) || null;
  const by = { sharedById: req.user.id, sharedByName: actorOf(req) };
  if (b.link) {
    const days = Math.min(Math.max(Number(b.link.days) || 30, 1), 365);
    const token = crypto.randomBytes(24).toString('base64url');
    const s = await prisma.companyDocumentShare.create({ data: { kind: 'LINK', recipient: clean(b.link.recipient, 120) || null, docIds, token, expiresAt: new Date(Date.now() + days * 86400000), note, ...by } });
    await logAudit({ userId: req.user.id, actorName: actorOf(req), action: 'Company documents shared by link', entity: 'CompanyDocumentShare', entityId: s.id, toValue: `${s.recipient || 'anyone'}: ${names} (${days} days)`.slice(0, 300) }).catch(() => null);
    return res.status(201).json({ link: linkOf(req, token), expiresAt: s.expiresAt, message: `Link ready, open for ${days} day${days === 1 ? '' : 's'}. Copy it into WhatsApp or a mail.` });
  }
  const cids = [...new Set((Array.isArray(b.clientIds) ? b.clientIds : []).map(String))];
  const clients = cids.length ? await prisma.client.findMany({ where: { id: { in: cids } }, select: { id: true, name: true } }) : [];
  if (!clients.length) return res.status(400).json({ error: 'Pick at least one client, or make a link.' });
  const logins = await prisma.user.findMany({ where: { clientId: { in: clients.map((c) => c.id) }, role: 'CLIENT', status: 'Active' }, select: { id: true, clientId: true } }).catch(() => []);
  const { notifyUsers } = require('../utils/notify'); // eslint-disable-line global-require
  for (const c of clients) { // eslint-disable-line no-restricted-syntax
    const s = await prisma.companyDocumentShare.create({ data: { kind: 'CLIENT', clientId: c.id, docIds, note, ...by } }); // eslint-disable-line no-await-in-loop
    await logAudit({ userId: req.user.id, actorName: actorOf(req), action: 'Company documents shared with client', entity: 'Client', entityId: c.id, toValue: names.slice(0, 300) }).catch(() => null); // eslint-disable-line no-await-in-loop
    const ids = logins.filter((u) => u.clientId === c.id).map((u) => u.id);
    if (ids.length) await notifyUsers(ids, { title: 'Company documents shared with you', message: `${names} - open them in your portal, Company documents.`, open: '/client-portal?tab=companydocs' }).catch(() => null); // eslint-disable-line no-await-in-loop
    void s;
  }
  const noLogin = clients.filter((c) => !logins.some((u) => u.clientId === c.id)).map((c) => c.name);
  return res.status(201).json({
    message: `Shared with ${clients.length} client${clients.length === 1 ? '' : 's'}. They see it in their portal, Company documents.${noLogin.length ? ` No portal login yet: ${noLogin.slice(0, 5).join(', ')}${noLogin.length > 5 ? ` and ${noLogin.length - 5} more` : ''} - make a link for them instead.` : ''}`,
    noLogin,
  });
}));

// BY MAIL (founder 2026-12-04: "yes, add the mail button"): the papers as PDF attachments, to the mail IDs picked from a client's saved
// contacts (or typed). Sent from the company mail with Reply-To the sender; ONE explicit send, so the "ATS mails off" rule does not apply.
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[A-Za-z]{2,}$/;
staff.get('/clients/:id/emails', wrap(async (req, res) => {
  const c = await prisma.client.findUnique({ where: { id: String(req.params.id) } });
  if (!c) return res.status(404).json({ error: 'Client not found.' });
  const out = []; const seen = new Set();
  const add = (email, name, role) => {
    String(email || '').split(/[\s,;/]+/).map((e) => e.trim().toLowerCase().replace(/\.$/, '')).filter((e) => EMAIL.test(e)).forEach((e) => {
      if (seen.has(e)) return; seen.add(e); out.push({ email: e, name: clean(name, 80) || null, role: role || null });
    });
  };
  add(c.contactEmail, c.contactName, 'Main contact');
  add(c.recruitmentContactEmail, c.recruitmentContactName, 'Recruitment');
  add(c.secondaryContactEmail, c.secondaryContactName, 'Second contact');
  add(c.billingContactEmail, c.billingContactName, 'Billing');
  const list = await prisma.$queryRawUnsafe('SELECT name, role, designation, email, notes FROM "ClientContact" WHERE "clientId" = ?', c.id).catch(() => []);
  list.forEach((x) => {
    add(x.email, x.name, x.designation || x.role);
    const also = String(x.notes || '').match(/Also mail:\s*([^\n]+)/i);
    if (also) add(also[1], x.name, `${x.designation || x.role || 'Contact'} (other mail)`);
  });
  return res.json({ client: { id: c.id, name: c.name }, rows: out });
}));

staff.post('/mail', wrap(async (req, res) => {
  const b = req.body || {};
  const want = [...new Set((Array.isArray(b.docIds) ? b.docIds : []).map(String))];
  const docs = want.length ? await prisma.companyDocument.findMany({ where: { id: { in: want }, archivedAt: null }, orderBy: { title: 'asc' } }) : [];
  if (!docs.length) return res.status(400).json({ error: 'Tick at least one paper to send.' });
  const to = [...new Set((Array.isArray(b.to) ? b.to : String(b.to || '').split(/[\s,;]+/)).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
  const bad = to.filter((e) => !EMAIL.test(e));
  if (bad.length) return res.status(400).json({ error: `This mail ID does not look right: ${bad[0]}` });
  if (!to.length) return res.status(400).json({ error: 'Pick or type at least one mail ID.' });
  if (to.length > 10) return res.status(400).json({ error: 'At most 10 mail IDs in one send.' });
  const client = b.clientId ? await prisma.client.findUnique({ where: { id: String(b.clientId) }, select: { id: true, name: true } }) : null;
  const files = [];
  for (const d of docs) { // eslint-disable-line no-restricted-syntax
    const full = attachments.resolveStored(d.fileStored);
    if (!full) return res.status(404).json({ error: `The file of "${d.title}" is no longer on the server. Upload a new copy first.` });
    const ext = (String(d.fileName || '').match(/\.(pdf|png|jpe?g)$/i) || ['.pdf'])[0];
    files.push({ filename: `${d.title.replace(/[^\w.\- ()]+/g, ' ').trim()}${ext}`, path: full, contentType: d.fileMime || 'application/pdf' });
  }
  const co = await prisma.company.findFirst({ select: { name: true } }).catch(() => null);
  const company = (co && co.name) || 'TeamLink';
  let reply = {};
  try { const id = await require('../utils/candidateComms').senderIdentity(req.user); if (id.senderEmail) reply = { senderEmail: id.senderEmail, senderName: id.senderName }; } catch { reply = {}; } // eslint-disable-line global-require
  const who = reply.senderName || actorOf(req);
  const note = clean(b.message, 1000);
  const subject = clean(b.subject, 150) || `${company} - company documents`;
  const text = [
    'Dear Sir / Madam,', '',
    `Greetings from ${company}!`, '',
    note || 'Please find attached our company documents for your records:',
    ...docs.map((d) => `  - ${d.title}`), '',
    'If you need anything else, just reply to this mail.', '',
    'Regards,', who, company,
  ].join('\n');
  const out = await require('../utils/mailer').sendMail({ // eslint-disable-line global-require
    to: to[0], cc: to.slice(1), subject, text, attachments: files, ...reply, useEmployeeFrom: false, fromName: company,
  });
  const names = docs.map((d) => d.title).join(', ');
  if (!out || !out.ok) {
    const why = (out && out.error) || 'mail is not set up';
    await logAudit({ userId: req.user.id, actorName: actorOf(req), action: 'Company documents mail NOT sent', entity: 'CompanyDocument', toValue: `${to.join(', ')}: ${String(why).slice(0, 200)}` }).catch(() => null);
    return res.status(502).json({ error: `The mail was not sent: ${why}` });
  }
  const s = await prisma.companyDocumentShare.create({ data: { kind: 'MAIL', clientId: client ? client.id : null, recipient: to.join(', ').slice(0, 500), docIds: JSON.stringify(docs.map((d) => d.id)), note: note || null, sharedById: req.user.id, sharedByName: actorOf(req) } });
  await logAudit({ userId: req.user.id, actorName: actorOf(req), action: 'Company documents mailed', entity: client ? 'Client' : 'CompanyDocumentShare', entityId: client ? client.id : s.id, toValue: `${to.join(', ')}: ${names}`.slice(0, 300), reason: `Mail server answer: ${String(out.response || out.providerRef || '').slice(0, 180)}` }).catch(() => null); // the server's own answer + message id, to trace a mail that did not arrive
  return res.status(201).json({ message: `Mail sent to ${to.join(', ')} with ${docs.length} PDF${docs.length === 1 ? '' : 's'} attached. It can take 5-10 minutes to reach their inbox (the mail server checks the PDFs first).${reply.senderEmail ? ` Replies come to ${reply.senderEmail}.` : ''}` });
}));

staff.post('/shares/:id/revoke', wrap(async (req, res) => {
  const s = await prisma.companyDocumentShare.findUnique({ where: { id: String(req.params.id) } });
  if (!s || s.revokedAt) return res.status(404).json({ error: 'That share is not open.' });
  await prisma.companyDocumentShare.update({ where: { id: s.id }, data: { revokedAt: new Date(), revokedByName: actorOf(req) } });
  await logAudit({ userId: req.user.id, actorName: actorOf(req), action: 'Company documents share taken back', entity: 'CompanyDocumentShare', entityId: s.id, toValue: s.kind === 'LINK' ? (s.recipient || 'link') : s.clientId }).catch(() => null);
  return res.json({ ok: true, message: s.kind === 'LINK' ? 'The link no longer opens.' : 'Taken back: the client no longer sees these papers.' });
}));

// ======================= client portal =======================
const portal = express.Router();
portal.use(requireAuth);
portal.use((req, res, next) => {
  const u = req.user;
  if (!u || !(u.role === 'CLIENT' || u.atsRole === 'CLIENT') || !u.clientId) return res.status(403).json({ error: 'The client portal is for client logins.' });
  return next();
});
async function sharedWithClient(clientId) {
  const shares = await prisma.companyDocumentShare.findMany({ where: { kind: 'CLIENT', clientId, revokedAt: null }, orderBy: { createdAt: 'desc' } });
  const first = new Map();
  shares.forEach((s) => idsOf(s.docIds).forEach((id) => { if (!first.has(id) || first.get(id) > s.createdAt) first.set(id, s.createdAt); }));
  if (!first.size) return [];
  const docs = await prisma.companyDocument.findMany({ where: { id: { in: [...first.keys()] }, archivedAt: null }, orderBy: { title: 'asc' } });
  return docs.map((d) => ({ d, sharedAt: first.get(d.id) }));
}
portal.get('/', wrap(async (req, res) => {
  let list;
  try { list = await sharedWithClient(req.user.clientId); } catch (e) { if (tableMissing(e)) return res.json({ rows: [] }); throw e; }
  res.json({ rows: list.map(({ d, sharedAt }) => ({ id: d.id, title: d.title, docType: d.docType, fileName: d.fileName, fileSize: d.fileSize, expiryDate: d.expiryDate, sharedAt, updatedAt: d.updatedAt })) });
}));
portal.get('/:id/file', wrap(async (req, res) => {
  const list = await sharedWithClient(req.user.clientId);
  const hit = list.find((x) => x.d.id === String(req.params.id));
  if (!hit) return res.status(404).json({ error: 'That document is not shared with you.' });
  await logAudit({ userId: req.user.id, actorName: req.user.name, action: 'Company document opened by client', entity: 'CompanyDocument', entityId: hit.d.id, toValue: hit.d.title }).catch(() => null);
  return sendFile(res, hit.d, !!req.query.download);
}));

// ======================= anyone with the link =======================
const pub = express.Router();
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
async function linkShare(token) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ''))) return null;
  const s = await prisma.companyDocumentShare.findUnique({ where: { token: String(token) } }).catch(() => null);
  if (!s || s.kind !== 'LINK' || s.revokedAt || (s.expiresAt && s.expiresAt.getTime() < Date.now())) return null;
  return s;
}
const gone = (res) => res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link closed</title><body style="font-family:system-ui,sans-serif;max-width:560px;margin:60px auto;padding:0 16px;color:#222"><h2>This link is closed</h2><p>It has expired or was taken back. Please ask the person who sent it for a new one.</p></body>');
pub.get('/:token', wrap(async (req, res) => {
  const s = await linkShare(req.params.token);
  if (!s) return gone(res);
  const docs = await prisma.companyDocument.findMany({ where: { id: { in: idsOf(s.docIds) }, archivedAt: null }, orderBy: { title: 'asc' } });
  await prisma.companyDocumentShare.update({ where: { id: s.id }, data: { opens: { increment: 1 }, lastOpenedAt: new Date() } }).catch(() => null);
  const company = process.env.COMPANY_NAME || 'TeamLink';
  const rows = docs.map((d) => `<li style="margin:10px 0;padding:12px 14px;border:1px solid #ddd;border-radius:8px;list-style:none"><b>${esc(d.title)}</b><div style="color:#666;font-size:13px">${esc(d.docType)}${d.expiryDate ? ` · valid till ${esc(d.expiryDate)}` : ''}</div><a href="${esc(s.token)}/${esc(d.id)}" target="_blank" rel="noopener">Open</a> · <a href="${esc(s.token)}/${esc(d.id)}?download=1">Download</a></li>`).join('');
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  return res.type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(company)} documents</title><body style="font-family:system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#222"><h2>${esc(company)}: company documents</h2>${s.recipient ? `<p>Shared with ${esc(s.recipient)}.</p>` : ''}<ul style="padding:0">${rows || '<li style="list-style:none">No documents are open on this link now.</li>'}</ul><p style="color:#888;font-size:12px">This link is open till ${esc(new Date(s.expiresAt.getTime() + 330 * 60000).toISOString().slice(0, 10))}.</p></body>`);
}));
pub.get('/:token/:docId', wrap(async (req, res) => {
  const s = await linkShare(req.params.token);
  if (!s || !idsOf(s.docIds).includes(String(req.params.docId))) return gone(res);
  const d = await prisma.companyDocument.findFirst({ where: { id: String(req.params.docId), archivedAt: null } });
  if (!d) return gone(res);
  await prisma.companyDocumentShare.update({ where: { id: s.id }, data: { opens: { increment: 1 }, lastOpenedAt: new Date() } }).catch(() => null);
  res.set('X-Robots-Tag', 'noindex');
  return sendFile(res, d, !!req.query.download);
}));

module.exports = { staff, portal, pub, DOC_TYPES };
