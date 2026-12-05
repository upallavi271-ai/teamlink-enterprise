#!/usr/bin/env node
// ---------------------------------------------------------------------------
// DOCUMENT CHECK (founder 2026-12-05). Made-up people and made-up numbers only. Runs in-process on a COPY of the database:
//   TL_TEST_DB=C:/path/copy.db node scripts/doc-check-test.js
// The text reader is a stand-in program (OCR_TESSERACT_BIN), so what is "on the card" is exactly what the test says.
// ---------------------------------------------------------------------------
const fs = require('fs');
const os = require('os');
const path = require('path');

const BACK = path.resolve(__dirname, '..');
const DB = String(process.env.TL_TEST_DB || '');
if (!DB || /(^|[\\/])dev\.db$/i.test(DB)) { console.error('Refusing: set TL_TEST_DB to a COPY of the database (never dev.db).'); process.exit(2); }
require(path.join(BACK, 'node_modules/dotenv')).config({ path: path.join(BACK, '.env'), override: false });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-doccheck-'));
process.env.UPLOAD_DIR = path.join(TMP, 'uploads');
const CARD = path.join(TMP, 'card.txt');
const STUB = path.join(TMP, 'tesseract-stub.js');
fs.writeFileSync(STUB, `const fs=require('fs');const a=process.argv.slice(2);
if(a.includes('--list-langs')){console.log('List of available languages (1):\\neng');process.exit(0)}
if(a.includes('--version')){console.log('tesseract 5.0.0');process.exit(0)}
process.stdout.write(fs.readFileSync(${JSON.stringify(CARD)},'utf8'));`);
process.env.OCR_TESSERACT_BIN = STUB;

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass += 1; else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail !== undefined ? `  -> ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
};

// a made-up 12-digit number with a correct check digit
const D = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]];
const P = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]];
const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];
const aadhaar = (eleven) => { let c = 0; String(eleven).split('').reverse().forEach((ch, i) => { c = D[c][P[(i + 1) % 8][Number(ch)]]; }); return `${eleven}${INV[c]}`; };
const NUM = aadhaar('23456789012');
const grouped = `${NUM.slice(0, 4)} ${NUM.slice(4, 8)} ${NUM.slice(8)}`;

(async () => {
  const dc = require(path.join(BACK, 'src/utils/docCheck'));
  const person = { name: 'Ravi Kumar Testperson', dateOfBirth: new Date('1996-03-14'), aadhaarLast4: NUM.slice(-4), panNumber: 'ABCPK1234L', bankAccountNumber: '12345678901234', ifscCode: 'HDFC0001234' };
  const v = dc.savedValues(person);
  const aadhaarFront = `Government of India\nRavi Kumar Testperson\nDOB: 14/03/1996\nMALE\n${grouped}\n`;
  let r = dc.compare('Aadhaar', v, aadhaarFront);
  check('1 Aadhaar front agreeing with the record: name, birth date, number all match', r.name === 'match' && r.dateOfBirth === 'match' && r.aadhaar === 'match', r);
  r = dc.compare('Aadhaar', { ...v, dateOfBirth: '1996-04-14' }, aadhaarFront);
  check('2 a wrongly typed birth date is a mismatch; the rest still match', r.dateOfBirth === 'mismatch' && r.name === 'match' && r.aadhaar === 'match', r);
  r = dc.compare('Aadhaar', { ...v, name: 'Suresh Testperson', aadhaar: '9999' }, aadhaarFront);
  check('3 a wrong name and wrong last four digits are mismatches', r.name === 'mismatch' && r.aadhaar === 'mismatch', r);
  r = dc.compare('Aadhaar', v, `Unique Identification Authority of India\nAddress: S/O Mohan Rao, 12-3 Main Road, Hyderabad\n${grouped}\n`);
  check('4 the BACK of the card never says the name is wrong', r.name === 'unreadable' && r.aadhaar === 'match', r);
  r = dc.compare('Aadhaar', v, 'zzz 12 qq');
  check('5 an unreadable photo says unreadable, never wrong', Object.values(r).every((s) => s === 'unreadable'), r);
  const panText = 'INCOME TAX DEPARTMENT  GOVT. OF INDIA\nRAVI KUMAR TESTPERSON\nMOHAN RAO TESTPERSON\nDate of Birth\n14/03/1996\nPermanent Account Number Card\nABCPK1234L\n';
  r = dc.compare('PAN', v, panText);
  check('6 PAN card agreeing with the record', r.name === 'match' && r.dateOfBirth === 'match' && r.panNumber === 'match', r);
  r = dc.compare('PAN', { ...v, panNumber: 'ABCPK1234M' }, panText);
  check('7 a PAN typed with one wrong letter is a mismatch', r.panNumber === 'mismatch', r);
  r = dc.compare('PAN', v, panText.replace('ABCPK1234L', 'ABCPKI234L'));
  check('8 a 1 misread as I on the card does not make a mismatch', r.panNumber === 'match', r);
  const passbook = 'HDFC BANK  Branch: Madhapur\nName: Ravi Kumar Testperson\nA/c No: 12345678901234\nIFSC: HDFC0001234\n';
  r = dc.compare('Bank Document', v, passbook);
  check('9 bank passbook agreeing with the record', r.name === 'match' && r.bankAccountNumber === 'match' && r.ifscCode === 'match', r);
  r = dc.compare('Bank Document', { ...v, bankAccountNumber: '12345678901235', ifscCode: 'HDFC0009999' }, passbook);
  check('10 a wrong account number and IFSC are mismatches', r.bankAccountNumber === 'mismatch' && r.ifscCode === 'mismatch', r);
  r = dc.compare('PAN', { ...v, panNumber: '' }, panText);
  check('11 a detail that was never entered is "empty", not wrong', r.panNumber === 'empty', r);

  // the whole path on a database copy: upload, read, notes, who may press Check
  const prisma = require(path.join(BACK, 'src/db'));
  const jwt = require(path.join(BACK, 'node_modules/jsonwebtoken'));
  const express = require(path.join(BACK, 'node_modules/express'));
  const sharp = require(path.join(BACK, 'node_modules/sharp'));
  const { resolveIdentity, tokenPayload } = require(path.join(BACK, 'src/utils/identity'));
  const emp = await prisma.employee.findFirst({ where: { employmentStatus: 'Active', userId: { not: null }, user: { role: { notIn: ['SUPER_ADMIN', 'ADMIN', 'HR'] } } } });
  const other = await prisma.employee.findFirst({ where: { employmentStatus: 'Active', userId: { not: null }, id: { not: emp.id }, user: { role: { notIn: ['SUPER_ADMIN', 'ADMIN', 'HR'] } } } });
  const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' } });
  await prisma.employee.update({ where: { id: emp.id }, data: { name: person.name, dateOfBirth: new Date('1996-04-14'), panNumber: person.panNumber } });
  const tokenFor = async (userId) => jwt.sign(tokenPayload(await resolveIdentity(userId)), process.env.JWT_SECRET, { expiresIn: '1h' });
  const app = express();
  app.use(express.json());
  app.use('/api/employees', require(path.join(BACK, 'src/routes/employees')));
  app.use((err, req, res, next) => { res.status(500).json({ error: 'Something went wrong', why: err.message }); }); // eslint-disable-line no-unused-vars
  const srv = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
  const API = `http://127.0.0.1:${srv.address().port}/api/employees`;
  const call = async (token, method, p, body, form) => {
    const res = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: form || (body ? JSON.stringify(body) : undefined) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const wait = async (fn) => { for (let i = 0; i < 60; i += 1) { const x = await fn(); if (x) return x; await new Promise((res) => setTimeout(res, 250)); } return null; }; // eslint-disable-line no-await-in-loop
  try {
    const self = await tokenFor(emp.userId); const hr = await tokenFor(admin.id); const stranger = await tokenFor(other.userId);
    fs.writeFileSync(CARD, panText);
    const png = await sharp({ create: { width: 600, height: 380, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const fd = new FormData();
    fd.append('docType', 'PAN');
    fd.append('file', new Blob([png], { type: 'image/png' }), 'pan.png');
    let x = await call(self, 'POST', `/${emp.id}/documents`, null, fd);
    check('12 the employee uploads a PAN picture: accepted as before', x.status === 201, x);
    const docId = x.body.id;
    const done = await wait(async () => { const c = await call(self, 'GET', `/${emp.id}/doc-check`); return c.body.items && c.body.items.find((i) => i.docId === docId && i.state === 'done') ? c.body : null; });
    check('13 it is read by itself: the birth date does not match, the name and PAN do', !!done && done.notes.dateOfBirth && done.notes.dateOfBirth[0] === 'PAN' && !done.notes.name && !done.notes.panNumber, done);
    check('14 the answer carries no text or number read from the card', !!done && !JSON.stringify(done).includes('ABCPK1234L') && !JSON.stringify(done).includes('14/03/1996'), done);
    const kept = await prisma.appSetting.findUnique({ where: { key: `doccheck.${docId}` } });
    check('15 what is kept has no words, number or date from the card', !!kept && !/ABCPK1234L|14\/03\/1996|MOHAN|1996-0/.test(kept.value), kept && kept.value);
    x = await call(self, 'POST', `/${emp.id}/doc-check`, { docId });
    check('16 the Check button is HR\'s: the employee is refused', x.status === 403, x);
    x = await call(stranger, 'GET', `/${emp.id}/doc-check`);
    check('17 another employee cannot see the result', x.status === 403, x);
    await prisma.employee.update({ where: { id: emp.id }, data: { dateOfBirth: new Date('1996-03-14') } });
    const fixed = await wait(async () => { const c = await call(self, 'GET', `/${emp.id}/doc-check`); return c.body.items && c.body.items[0].state === 'done' && !c.body.notes.dateOfBirth ? c.body : null; });
    check('18 after the birth date is corrected the note goes', !!fixed, fixed);
    await prisma.appSetting.delete({ where: { key: `doccheck.${docId}` } });
    x = await call(hr, 'GET', `/${emp.id}/doc-check`);
    check('19 an older file shows "not checked" and HR may check it', x.body.canCheck === true && x.body.items.some((i) => i.docId === docId && i.state === 'not-checked'), x);
    x = await call(hr, 'POST', `/${emp.id}/doc-check`, { docId });
    check('20 HR presses Check: it is read and matches', x.status === 200 && x.body.items.some((i) => i.docId === docId && i.state === 'done' && i.mismatched.length === 0), x);
  } catch (e) {
    fail += 1; console.log('ERR', e.stack);
  } finally {
    srv.close();
    await prisma.$disconnect().catch(() => {});
    fs.rmSync(TMP, { recursive: true, force: true });
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
