// ---------------------------------------------------------------------------
// CANDIDATE DETAILS FORM (founder 2026-12-05): for people who do not want to type in WhatsApp. Our own page, one secret link per chat.
//   prefilled with what we already hold -> fill -> see everything -> "Yes, continue with my profile" (saved) or "Edit / add more details"
//   after it is saved it can be edited ONCE more; the newest answers are the ones kept
//   saved on the ATS candidate of THIS WhatsApp number only (never found by what is typed into the form), with the resume and a note of every answer
// public: GET /api/public/candidate-form/:token (the page), POST the same (multipart: data = JSON, resume = file)
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const express = require('express');
const S = require('../outreach/store');
const F = require('./candidateFormFields');

const SITE = () => String(process.env.APP_BASE_URL || 'https://teamlink.teamlinks.in').replace(/\/+$/, '');
const MAX_SUBMITS = 2; // the first save and one edit
const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };

let ready = null;
const ensure = () => {
  if (!ready) {
    ready = S.run('CREATE TABLE IF NOT EXISTS "OmniWaCandForm" ("token" TEXT NOT NULL PRIMARY KEY, "convId" TEXT NOT NULL UNIQUE, "data" TEXT, "resumeName" TEXT, "submits" INTEGER NOT NULL DEFAULT 0, "candidateId" TEXT, "createdAt" BIGINT NOT NULL, "updatedAt" BIGINT NOT NULL)')
      .catch((e) => { ready = null; throw e; });
  }
  return ready;
};

/** The chat's own link, made the first time it is asked for. */
async function linkFor(conv) {
  if (!conv || !conv.id) return null;
  await ensure();
  const have = (await S.q('SELECT token FROM "OmniWaCandForm" WHERE convId = ?', conv.id))[0];
  const now = Date.now();
  const token = have ? have.token : crypto.randomBytes(18).toString('base64url');
  if (!have) await S.run('INSERT INTO "OmniWaCandForm" (token, convId, createdAt, updatedAt) VALUES (?,?,?,?)', token, conv.id, now, now);
  return `${SITE()}/api/public/candidate-form/${token}`;
}

async function load(token) {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(String(token || ''))) return null;
  await ensure();
  const row = (await S.q('SELECT * FROM "OmniWaCandForm" WHERE token = ?', token))[0];
  if (!row) return null;
  const conv = (await S.q('SELECT * FROM "OmniWaConv" WHERE id = ?', row.convId))[0];
  return conv ? { row, conv } : null;
}

// what the page starts with: the last saved form, else what the chat and our records already know
async function prefill(row, conv) {
  if (row.data) return parse(row.data);
  const record = (await require('./educationConfirm').record(conv).catch(() => null)) || {}; // eslint-disable-line global-require
  const said = (parse(conv.collected).edu || {}).answers || {};
  const get = (k) => { const v = said[k] || record[k]; return v && v !== 'told earlier' ? String(v) : ''; };
  const phone = String(conv.e164 || '').replace(/^91(?=\d{10}$)/, '');
  return { name: get('name') || conv.name || '', contact: phone, whatsapp: phone, email: get('email'), currentLocation: get('location') };
}

// where we have jobs now (only the place names leave)
async function jobPlaces() {
  try {
    const prisma = require('../db'); // eslint-disable-line global-require
    const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
    const rows = await prisma.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES }, internal: false, department: 'Education' }, select: { location: true }, take: 500 });
    return [...new Set(rows.map((r) => String(r.location || '').trim()).filter(Boolean))].sort().slice(0, 40);
  } catch { return []; }
}

// the ATS candidate of this WhatsApp number: the one the chat is linked to, else the one with this phone, else a new one
async function saveCandidate(conv, d) {
  const prisma = require('../db'); // eslint-disable-line global-require
  let c = conv.candidateId ? await prisma.candidate.findUnique({ where: { id: conv.candidateId } }) : null;
  if (!c) c = await require('../utils/jobPortalBridge').findCandidateByContact({ email: null, phone: String(conv.e164).slice(-10) }); // eslint-disable-line global-require
  const fields = F.toCandidate(d);
  if (c) {
    const { phone, ...rest } = fields;
    c = await prisma.candidate.update({ where: { id: c.id }, data: { ...rest, ...(c.phone ? {} : { phone }) } });
  } else c = await prisma.candidate.create({ data: { ...fields, source: 'WhatsApp form', firstSource: 'WhatsApp form' } });
  try { require('../utils/candidateListCache').markCandidateDirty(c.id); } catch { /* optional */ } // eslint-disable-line global-require
  return c;
}

const refuse = (status, error) => ({ status, error });

async function submit(token, data, file) {
  const found = await load(token);
  if (!found) return refuse(404, 'This link is not in use.');
  const { row, conv } = found;
  const used = Number(row.submits);
  if (used >= MAX_SUBMITS) return refuse(409, 'Your details are already saved and the one edit is used.');
  const d = F.clean(data);
  const missing = F.missing(d, !!(file || row.resumeName));
  if (missing.length) return refuse(400, `Please fill: ${missing.join(', ')}.`);
  const store = require('../utils/resumeStore'); // eslint-disable-line global-require
  if (file) {
    try {
      const { kind } = store.validateResumeFile(file, { images: false });
      if (!['pdf', 'doc', 'docx'].includes(kind)) return refuse(400, 'Please attach the resume as a PDF or Word file.');
    } catch (e) { return refuse(400, e.code === 'TOO_LARGE' ? 'The resume is larger than 10 MB.' : 'Please attach the resume as a PDF or Word file.'); }
  }
  // one save at a time wins: a double press does not use up the edit
  const took = await S.run('UPDATE "OmniWaCandForm" SET submits = submits + 1, updatedAt = ? WHERE token = ? AND submits = ?', Date.now(), token, used);
  if (!took) return refuse(409, 'Your details are being saved.');
  try {
    const prisma = require('../db'); // eslint-disable-line global-require
    const c = await saveCandidate(conv, d);
    if (file) await store.saveOriginalResume({ candidateId: c.id, file, note: 'WhatsApp details form' });
    await prisma.candidateNote.create({ data: { candidateId: c.id, body: `${used ? 'Details edited' : 'Details given'} in the WhatsApp form:\n${F.summary(d)}`, authorName: 'WhatsApp details form', authorRole: 'Candidate' } });
    await S.run('UPDATE "OmniWaCandForm" SET data = ?, resumeName = COALESCE(?, resumeName), candidateId = ? WHERE token = ?', JSON.stringify(d), file ? String(file.filename).slice(0, 120) : null, c.id, token);
    // the chat knows: nothing in the form is asked again
    const mem = parse(conv.collected);
    const edu = mem.edu || { campaignId: conv.campaignId || null };
    const { awaitTime, callAt, field, nearOffer, ...rest } = edu;
    mem.edu = { ...rest, key: null, done: true, formDone: true, answers: { ...(edu.answers || {}), ...F.toAnswers(d) } };
    await S.run('UPDATE "OmniWaConv" SET collected = ?, candidateId = COALESCE(candidateId, ?), updatedAt = ? WHERE id = ?', JSON.stringify(mem), c.id, Date.now(), conv.id);
    if (conv.ownerUserId) await require('../utils/notify').notifyUsers([conv.ownerUserId], { title: `Details form: ${d.name}`, message: `${d.qualifications.join(', ')} · ${d.currentLocation || '-'}`, open: `/candidates/${c.id}` }).catch(() => null); // eslint-disable-line global-require
    return { status: 201, canEdit: used + 1 < MAX_SUBMITS };
  } catch (err) {
    await S.run('UPDATE "OmniWaCandForm" SET submits = ? WHERE token = ?', used, token);
    throw err;
  }
}

const router = express.Router();
const hits = new Map();
function allowed(key) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < 15 * 60000);
  list.push(now);
  if (hits.size > 5000) hits.clear();
  hits.set(key, list);
  return list.length <= 40;
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex');
  if (!allowed(req.ip)) return res.status(429).send('Too many tries. Please wait a few minutes.');
  return next();
});
router.get('/:token', wrap(async (req, res) => {
  const Page = require('./candidateFormPage'); // eslint-disable-line global-require
  const found = await load(req.params.token);
  if (!found) return res.status(404).type('html').send(Page.notice('This link is not in use.'));
  if (Number(found.row.submits) >= MAX_SUBMITS) return res.type('html').send(Page.notice('Your details are saved. The one edit is already used.'));
  return res.type('html').send(Page.form({ data: await prefill(found.row, found.conv), jobPlaces: await jobPlaces(), hasResume: found.row.resumeName || '', editing: Number(found.row.submits) > 0 }));
}));
router.post('/:token', wrap(async (req, res) => {
  const store = require('../utils/resumeStore'); // eslint-disable-line global-require
  let up;
  try { up = await store.parseResumeUpload(req); } catch (e) { return res.status(e.code === 'TOO_LARGE' ? 413 : 400).json({ error: e.code === 'TOO_LARGE' ? 'The resume is larger than 10 MB.' : 'Please send the form again.' }); }
  const file = up.file && up.file.data && up.file.data.length ? up.file : null;
  const out = await submit(req.params.token, parse(up.fields.data), file);
  return res.status(out.status).json(out);
}));

module.exports = { router, linkFor, load, submit, prefill, MAX_SUBMITS };
