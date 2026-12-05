// ---------------------------------------------------------------------------
// DOES THE UPLOADED DOCUMENT SAY WHAT THE RECORD SAYS? (founder 2026-12-05: "after the employee uploads a document, check
// whether the field is correct; if something wrong was entered, show that field as invalid")
//
// Aadhaar, PAN and bank documents are read ON THIS SERVER: pdf-parse for a PDF that has text, else the same free OCR the
// resumes use (utils/resumeOcr.js, tesseract). Nothing leaves the server.
// WARN ONLY: nothing is refused, blocked or changed. A photo can be read wrongly, so a note is a prompt to look, not proof.
// KEPT: per field 'match' | 'mismatch' | 'unreadable' | 'empty', and a fingerprint of the saved values that were compared.
// Never the words of the document, never the date or number read from it, and nothing of it in the log.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const fs = require('fs');
const prisma = require('../db');
const attachments = require('./attachments');
const ocr = require('./resumeOcr');

const CHECKS = {
  Aadhaar: ['name', 'dateOfBirth', 'aadhaar'],
  PAN: ['name', 'dateOfBirth', 'panNumber'],
  'Bank Document': ['name', 'bankAccountNumber', 'ifscCode'],
};
const LABELS = { name: 'name', dateOfBirth: 'date of birth', aadhaar: 'Aadhaar number', panNumber: 'PAN number', bankAccountNumber: 'account number', ifscCode: 'IFSC code' };
const KEY = (docId) => `doccheck.${docId}`;

// ---- the saved values -------------------------------------------------------
// A date of birth is stored as a moment; read it as the day in India so a legacy midnight-IST value is not the day before.
const dayInIndia = (d) => (d ? new Date(new Date(d).getTime() + 5.5 * 3600000).toISOString().slice(0, 10) : '');
const digits = (s) => String(s || '').replace(/\D/g, '');
function savedValues(e) {
  return {
    name: String(e.name || '').trim(),
    dateOfBirth: dayInIndia(e.dateOfBirth),
    aadhaar: String(e.aadhaarLast4 || digits(e.aadhaarNumber).slice(-4) || ''),
    panNumber: String(e.panNumber || '').replace(/\s+/g, '').toUpperCase(),
    bankAccountNumber: digits(e.bankAccountNumber),
    ifscCode: String(e.ifscCode || '').replace(/\s+/g, '').toUpperCase(),
  };
}
const fingerprint = (docType, v) => crypto.createHash('sha256').update((CHECKS[docType] || []).map((f) => `${f}=${v[f]}`).join('|')).digest('hex').slice(0, 24);

// ---- comparing --------------------------------------------------------------
const words = (s) => String(s || '').toUpperCase().replace(/[^A-Z]+/g, ' ').trim().split(' ').filter(Boolean);
function oneEditApart(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; let j = 0; let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; } // eslint-disable-line no-continue
    edits += 1; if (edits > 1) return false;
    if (a.length > b.length) i += 1; else if (b.length > a.length) j += 1; else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
// Every real part of the name is somewhere on the document (initials are ignored; one misread letter is forgiven in a long word).
function nameOnPage(name, text) {
  const all = words(name).filter((t) => t.length >= 2);
  const parts = all.filter((t) => t.length >= 3).length ? all.filter((t) => t.length >= 3) : all;
  if (!parts.length) return null;
  const page = words(text);
  const joined = page.join('');
  return parts.every((t) => page.includes(t) || joined.includes(t) || (t.length >= 5 && page.some((w) => oneEditApart(w, t))));
}

const DATE = /(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*((?:19|20)\d{2})/g;
const pad = (n) => String(n).padStart(2, '0');
const datesIn = (s) => [...String(s || '').matchAll(DATE)].map((m) => `${m[3]}-${pad(m[2])}-${pad(m[1])}`);
const BIRTH = /D\.?\s?O\.?\s?B\b|date of birth|birth|పుట్టిన|जन्म/i;
function dobStatus(entered, text, docType) {
  const lines = String(text || '').split(/\r?\n/);
  const labelled = [];
  lines.forEach((l, i) => { if (BIRTH.test(l)) labelled.push(...(datesIn(l).length ? datesIn(l) : datesIn(`${lines[i + 1] || ''} ${lines[i + 2] || ''}`).slice(0, 1))); });
  if (labelled.length) return labelled.includes(entered) ? 'match' : 'mismatch';
  const yob = /year of birth\s*[:\-]?\s*((?:19|20)\d{2})/i.exec(text);
  if (yob) return entered.startsWith(yob[1]) ? 'match' : 'mismatch';
  const any = datesIn(text);
  if (any.includes(entered)) return 'match';
  return docType === 'PAN' && any.length === 1 ? 'mismatch' : 'unreadable'; // a PAN card carries only the birth date
}

function aadhaarStatus(last4, text) {
  const { aadhaarShape } = require('./employeeVerification'); // eslint-disable-line global-require
  const full = [...String(text || '').matchAll(/(?<!\d)\d{4}[ \t]?\d{4}[ \t]?\d{4}(?![ \t]?\d)/g)].map((m) => digits(m[0])).filter((d) => aadhaarShape(d).ok);
  const masked = [...String(text || '').matchAll(/[Xx*]{4}[ \t]?[Xx*]{4}[ \t]?(\d{4})/g)].map((m) => m[1]);
  const seen = [...full.map((d) => d.slice(-4)), ...masked];
  if (!seen.length) return 'unreadable';
  return seen.includes(last4) ? 'match' : 'mismatch';
}

const AS_LETTER = { 0: 'O', 1: 'I', 5: 'S', 8: 'B', 2: 'Z', 6: 'G' };
const AS_DIGIT = { O: '0', I: '1', L: '1', S: '5', B: '8', Z: '2', G: '6', D: '0', Q: '0' };
// A PAN is five letters, four digits, a letter: a 0 read where a letter must be is an O, and so on.
function asPan(raw) {
  const out = [...raw].map((c, i) => ((i < 5 || i === 9) ? (AS_LETTER[c] || c) : (AS_DIGIT[c] || c))).join('');
  return /^[A-Z]{5}\d{4}[A-Z]$/.test(out) ? out : null;
}
const panNumbersIn = (text) => (String(text || '').toUpperCase().match(/\b[A-Z0-9]{10}\b/g) || []).map(asPan).filter(Boolean);
const ifscIn = (text) => (String(text || '').toUpperCase().match(/\b[A-Z]{4}[0O][A-Z0-9]{6}\b/g) || []).map((c) => `${c.slice(0, 4)}0${c.slice(5)}`);
const hasAccount = (account, text) => account.length >= 8 && String(text || '').split(/\r?\n/).some((l) => digits(l).includes(account));
const labelledAccounts = (text) => [...String(text || '').matchAll(/(?:a\/?c|acc(?:ount|t)?)\.?\s*(?:no|number|num)?\.?[^0-9\n]{0,12}(\d{9,18})/gi)].map((m) => m[1]);

// Is this readable, and the side of the document that carries the details?
const MARKS = {
  Aadhaar: /aadhaar|government of india|govt\.? of india|uidai|ఆధార్|आधार|\b\d{4}\s\d{4}\s\d{4}\b/i,
  PAN: /income\s*tax|permanent account|\b[A-Z]{5}\d{4}[A-Z]\b/i,
  'Bank Document': /bank|ifsc|a\/c|account|branch/i,
};
const AADHAAR_FRONT = /D\.?O\.?B\b|date of birth|year of birth|\bmale\b|\bfemale\b|పురుష|స్త్రీ|पुरुष|महिला/i;

// -> { field: 'match' | 'mismatch' | 'unreadable' | 'empty' }
function compare(docType, v, text) {
  const fields = CHECKS[docType] || [];
  const readable = ocr.letterCount(text) >= 30 && !!MARKS[docType] && MARKS[docType].test(text);
  const out = {};
  fields.forEach((f) => {
    if (!v[f]) { out[f] = 'empty'; return; }
    if (!readable) { out[f] = 'unreadable'; return; }
    if (f === 'dateOfBirth') out[f] = dobStatus(v[f], text, docType);
    else if (f === 'aadhaar') out[f] = aadhaarStatus(v[f], text);
    else if (f === 'panNumber') {
      const seen = panNumbersIn(text);
      out[f] = seen.includes(v[f]) ? 'match' : (seen.some((p) => p[3] === 'P') ? 'mismatch' : 'unreadable');
    } else if (f === 'ifscCode') {
      const seen = ifscIn(text);
      out[f] = seen.includes(v[f]) ? 'match' : (seen.length ? 'mismatch' : 'unreadable');
    } else if (f === 'bankAccountNumber') {
      out[f] = hasAccount(v[f], text) ? 'match' : (labelledAccounts(text).length ? 'mismatch' : 'unreadable');
    } else {
      const on = nameOnPage(v[f], text);
      // Only the side that carries the holder's name may say "does not match": the back of an Aadhaar card has an address and a
      // parent's name, a cheque may print no name at all.
      const front = docType === 'Aadhaar' ? AADHAAR_FRONT.test(text)
        : docType === 'PAN' ? panNumbersIn(text).length > 0
          : hasAccount(v.bankAccountNumber, text);
      out[f] = on ? 'match' : (on === false && front ? 'mismatch' : 'unreadable');
    }
  });
  return out;
}

// ---- reading ----------------------------------------------------------------
async function readText(doc) {
  const full = attachments.resolveStored(doc.file);
  if (!full) return { text: '', why: 'The file is no longer on the server.' };
  const buf = fs.readFileSync(full);
  if (doc.mime === 'application/pdf') {
    let text = '';
    try {
      const { PDFParse } = require('pdf-parse'); // eslint-disable-line global-require
      const parser = new PDFParse({ data: Buffer.from(buf) });
      try { text = (await parser.getText()).text || ''; } finally { await parser.destroy().catch(() => {}); }
    } catch (e) {
      if (/password/i.test(`${e && e.name} ${e && e.message}`)) return { text: '', why: 'The PDF is password protected, so it could not be read.' };
    }
    if (ocr.letterCount(text) >= ocr.MIN_LETTERS) return { text, why: null };
    const r = await ocr.ocrBuffer(buf, 'pdf');
    return { text: `${text}\n${r.text || ''}`, why: r.error ? 'The text could not be read from this PDF.' : null };
  }
  // TWO READINGS of a photo, joined: as it was taken (turned upright) and cleaned up (grey, larger, more contrast). Tried on the
  // server with a sample card, each one skipped a line the other found.
  const pictures = [];
  try {
    const sharp = require('sharp'); // eslint-disable-line global-require
    pictures.push([await sharp(buf).rotate().resize({ width: 3000, height: 3000, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer(), 'jpg']);
    pictures.push([await sharp(buf).rotate().resize({ width: 2000, height: 2600, fit: 'inside' }).grayscale().normalise().png().toBuffer(), 'png']);
  } catch { if (!pictures.length) pictures.push([buf, doc.mime === 'image/png' ? 'png' : 'jpg']); }
  const texts = [];
  let failed = 0;
  for (const [picture, kind] of pictures) {
    const r = await ocr.ocrBuffer(picture, kind); // eslint-disable-line no-await-in-loop
    texts.push(r.text || '');
    if (r.error) failed += 1;
  }
  return { text: texts.join('\n'), why: failed === pictures.length ? 'The text could not be read from this picture.' : null };
}

// ---- running and remembering -------------------------------------------------
async function save(rec) {
  const value = JSON.stringify(rec);
  await prisma.appSetting.upsert({ where: { key: KEY(rec.docId) }, create: { key: KEY(rec.docId), value }, update: { value } });
  return rec;
}
const running = new Map(); // docId -> promise, so one document is never read twice at once

function run(docId) {
  if (running.has(docId)) return running.get(docId);
  const job = (async () => {
    const doc = await prisma.employeeDocument.findUnique({ where: { id: docId }, include: { employee: true } });
    if (!doc || !CHECKS[doc.docType]) return null;
    const base = { docId, employeeId: doc.employeeId, docType: doc.docType };
    await save({ ...base, state: 'checking', at: new Date().toISOString() });
    let read;
    try { read = await readText(doc); } catch { read = { text: '', why: 'The file could not be read.' }; }
    const values = savedValues(doc.employee);
    const fields = compare(doc.docType, values, read.text);
    const why = read.why || (Object.values(fields).every((s) => s === 'unreadable' || s === 'empty') ? 'The details could not be read from this file. A clear, straight photo of the whole card works best.' : null);
    return save({ ...base, state: 'done', fields, why, fp: fingerprint(doc.docType, values), at: new Date().toISOString() });
  })().finally(() => running.delete(docId));
  running.set(docId, job);
  return job;
}
// Fire and forget (after an upload): never delays or fails the upload.
function queue(docId) {
  setImmediate(() => { run(docId).catch((e) => console.error('[doc-check] not completed:', String((e && e.message) || e).slice(0, 120))); }); // eslint-disable-line no-console
}

// What the screens need: one line per checked document, and per field the documents it disagrees with.
async function forEmployee(employee) {
  const docs = await prisma.employeeDocument.findMany({ where: { employeeId: employee.id, docType: { in: Object.keys(CHECKS) } }, select: { id: true, docType: true } });
  const rows = docs.length ? await prisma.appSetting.findMany({ where: { key: { in: docs.map((d) => KEY(d.id)) } } }) : [];
  const byDoc = new Map(rows.map((r) => { try { const v = JSON.parse(r.value); return [v.docId, v]; } catch { return [null, null]; } }));
  const values = savedValues(employee);
  const items = docs.map((d) => {
    if (running.has(d.id)) return { docId: d.id, docType: d.docType, state: 'checking' };
    const rec = byDoc.get(d.id);
    if (!rec) return { docId: d.id, docType: d.docType, state: 'not-checked' };
    // the record changed since it was compared, or the server restarted in the middle: read the file again
    const stale = rec.state === 'done' && rec.fp !== fingerprint(d.docType, values);
    const stuck = rec.state === 'checking' && !running.has(d.id) && Date.now() - new Date(rec.at).getTime() > 120000;
    if (stale || stuck) { queue(d.id); return { docId: d.id, docType: d.docType, state: 'checking' }; }
    if (rec.state !== 'done') return { docId: d.id, docType: d.docType, state: 'checking' };
    return {
      docId: d.id, docType: d.docType, state: 'done', why: rec.why || null, at: rec.at,
      matched: Object.keys(rec.fields).filter((f) => rec.fields[f] === 'match').map((f) => LABELS[f]),
      mismatched: Object.keys(rec.fields).filter((f) => rec.fields[f] === 'mismatch').map((f) => LABELS[f]),
      unread: Object.keys(rec.fields).filter((f) => rec.fields[f] === 'unreadable').map((f) => LABELS[f]),
      fields: rec.fields,
    };
  });
  // A field is noted only when NO file of that kind agrees with it (front and back are often two uploads).
  const notes = {};
  Object.keys(CHECKS).forEach((type) => {
    const done = items.filter((i) => i.docType === type && i.state === 'done');
    CHECKS[type].forEach((f) => {
      if (done.some((i) => i.fields[f] === 'mismatch') && !done.some((i) => i.fields[f] === 'match')) (notes[f] = notes[f] || []).push(type);
    });
  });
  return { items: items.map(({ fields, ...rest }) => rest), notes };
}

module.exports = { CHECKS, LABELS, savedValues, compare, run, queue, forEmployee, readText };
