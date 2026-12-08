#!/usr/bin/env node
// ---------------------------------------------------------------------------
// WHATSAPP FLOW "TeamLink Candidate Registration" -> ATS candidate (omniwa/candidateFlow.js) - acceptance test (2026-12-07).
//   cd backend && TEST_SOURCE_DB=<a made-up or sandbox database> node scripts/waflow-registration-test.js
//
// SAFE BY CONSTRUCTION (same rules as scripts/recruiter-wa-chat-test.js)
//   * the source database is only OPENED READ-ONLY to take a VACUUM INTO copy in the OS temp folder; every test runs on that copy (deleted at the end)
//   * the app under test is a SECOND server on a free port between 4061 and 4099 with TEST_MODE=1 and made-up secrets
//   * "Meta" is a LOCAL FAKE Graph API (scripts/lib/waFakeMeta.js, loopback); this process blocks every non-loopback request
//   * every fixture is named ZZTEST and lives only in the copy; no phone number is printed
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { spawn, execSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { startFake, signedWebhook } = require('./lib/waFakeMeta');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const RUN = Date.now().toString(36);
const TAG = 'ZZTEST WFL';
let pass = 0; let fail = 0;
const failed = [];
const check = (n, ok, d) => {
  if (ok) pass += 1; else { fail += 1; failed.push(n); }
  const shown = !ok && d != null ? String(typeof d === 'string' ? d : JSON.stringify(d)).replace(/\+?\d[\d\s]{9,}\d/g, '[number]').slice(0, 600) : '';
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${shown ? `  -> ${shown}` : ''}`);
};
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(150); } };

// ---- the copy ---------------------------------------------------------------------------------------------------------
if (!fs.existsSync(SOURCE)) { console.error(`No source database at ${SOURCE} (set TEST_SOURCE_DB)`); process.exit(2); }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-flow-'));
const COPY = path.join(TMP, 'copy.db');
{
  const ro = new DatabaseSync(SOURCE, { readOnly: true });
  ro.exec('PRAGMA busy_timeout = 30000');
  ro.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
  ro.close();
}
const DBURL = `file:${COPY.split(path.sep).join('/')}?socket_timeout=60`;
Object.assign(process.env, {
  DATABASE_URL: DBURL, JWT_SECRET: `wflow-test-${RUN}`, INTEGRATION_SECRET_KEY: `wflow-test-integration-key-${RUN}-0123456789`,
  MESSAGE_JOB_DIR: path.join(TMP, 'jobs'), UPLOAD_DIR: path.join(TMP, 'uploads'), TEAMLINK_SANDBOX_FILES: path.join(TMP, 'files'),
});
execSync('npx prisma db push --skip-generate --accept-data-loss', { cwd: BACK, env: process.env, stdio: 'ignore' }); // the copy only
{
  const raw0 = new DatabaseSync(COPY);
  raw0.exec('PRAGMA busy_timeout = 30000');
  for (const t of ['WaMessageMap', 'WaThread', 'WaNumberAccess', 'WaNumber']) { try { raw0.exec(`DELETE FROM "${t}"`); } catch { /* no such table */ } }
  try { raw0.exec('DELETE FROM "AppSetting" WHERE key = \'waflow.registration\''); } catch { /* none */ }
  raw0.close();
}
const raw = new DatabaseSync(COPY);
raw.exec('PRAGMA busy_timeout = 30000');
const one = (sql, ...p) => raw.prepare(sql).get(...p);
const all = (sql, ...p) => raw.prepare(sql).all(...p);

function portFree(port) {
  return new Promise((resolve) => { const s = net.createServer(); s.once('error', () => resolve(false)); s.once('listening', () => s.close(() => resolve(true))); s.listen(port, '127.0.0.1'); });
}
async function freePort() {
  for (let p = 4061; p <= 4099; p += 1) { if (p !== 4045 && (await portFree(p)) && (await portFree(p))) return p; }
  throw new Error('No free port between 4061 and 4099');
}
let server = null;
async function startServer(port, env) {
  const log = { text: '' };
  const proc = spawn(process.execPath, ['src/index.js'], { cwd: BACK, env: { ...process.env, ...env, PORT: String(port) } });
  proc.stdout.on('data', (d) => { log.text += d; });
  proc.stderr.on('data', (d) => { log.text += d; });
  server = { proc, log };
  const api = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i += 1) {
    try { const r = await fetch(`${api}/api/health`); if (r.ok) return { api, proc, log }; } catch { /* not yet */ }
    await sleep(1000);
  }
  return null;
}

async function finish(code) {
  try { if (server) server.proc.kill(); } catch { /* gone */ }
  await sleep(800);
  try { raw.close(); } catch { /* closed */ }
  try { await require(path.join(BACK, 'src/db')).$disconnect(); } catch { /* none */ }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { console.log(`(temp folder left behind: ${e.message})`); }
  console.log(`\n${pass} passed, ${fail} failed${failed.length ? `\nFAILED: ${failed.join(' | ')}` : ''}`);
  process.exit(code == null ? (fail ? 1 : 0) : code);
}

(async () => {
  const fake = await startFake({ run: RUN });
  const FAKE = `http://127.0.0.1:${fake.port}`;
  process.env.TL_DEV_MESSAGING_BASE_URL = FAKE;
  process.env.TL_TEST_FAKE_GRAPH = '1';
  const guardedFetch = globalThis.fetch;
  globalThis.fetch = function netGuard(input, init) {
    const u = new URL(typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url));
    if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(u.hostname)) return Promise.reject(new TypeError(`TEST BLOCKED outbound to ${u.hostname}`));
    return guardedFetch(input, init);
  };
  const prisma = require(path.join(BACK, 'src/db'));
  const CAT = require(path.join(BACK, 'src/utils/adminCatalog'));
  const { writeValues } = require(path.join(BACK, 'src/utils/integrationStore'));
  const FF = require(path.join(BACK, 'src/omniwa/candidateFlowFields'));
  const CF = require(path.join(BACK, 'src/omniwa/candidateFlow'));
  const setSwitch = (v) => prisma.appSetting.upsert({ where: { key: 'waflow.registration' }, create: { key: 'waflow.registration', value: JSON.stringify(v) }, update: { value: JSON.stringify(v) } });

  // ---- one WhatsApp connection (the old single card) on the fake -------------------------------------------------------
  const T0 = `EAAZZFLOW${RUN}${'x'.repeat(24)}`; const SECRET0 = `zz-flow-secret-${RUN}`; const VERIFY0 = `zz-flow-verify-${RUN}`;
  const P0 = '100000000000071'; const W0 = '200000000000071'; const D0 = '+91 90000 00071';
  fake.phones[P0] = { token: T0, meta: { display_phone_number: D0, verified_name: 'ZZ Flow', quality_rating: 'GREEN', status: 'CONNECTED' } };
  fake.wabas[W0] = [P0];
  const w = await writeValues('whatsapp', {
    [CAT.WA_FIELDS.display]: D0, [CAT.WA_FIELDS.phoneId]: P0, [CAT.WA_FIELDS.wabaId]: W0, [CAT.WA_FIELDS.token]: T0,
    [CAT.WA_FIELDS.language]: 'en', [CAT.WA_FIELDS.appSecret]: SECRET0, [CAT.WA_FIELDS.verifyToken]: VERIFY0,
  });
  await prisma.integration.upsert({ where: { id: 'whatsapp' }, create: { id: 'whatsapp', values: JSON.stringify(w.values), enabled: true, connected: true, state: 'Connected' }, update: { values: JSON.stringify(w.values), enabled: true, connected: true, state: 'Connected' } });

  // ---- fixtures ---------------------------------------------------------------------------------------------------------
  const base = { passwordHash: 'x', hrmsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: false, accountsAccess: false, atsAccess: true, status: 'Active' };
  const uRec = await prisma.user.create({ data: { ...base, name: `${TAG} Recruiter ${RUN}`, email: `zz-wfl-rec-${RUN}@example.test`, username: `zz-wfl-rec-${RUN}@example.test`, role: 'EMPLOYEE', atsRole: 'RECRUITER', atsDepartment: 'Education', atsScopeDepartments: 'Education' } });
  const REFCODE = `ZZT${RUN}`.toUpperCase().slice(0, 20);
  const emp = await prisma.employee.create({ data: { employeeCode: REFCODE, name: `${TAG} Referrer ${RUN}`, email: `zz-wfl-emp-${RUN}@example.test`, phone: '9000000071', designation: 'Employee', employmentStatus: 'Active' } });
  let seq = 31000 + Math.floor(Math.random() * 500);
  const nextPhone = () => { seq += 1; return `90000${seq}`; };
  const OLD_EMAIL = `zz-wfl-old-${RUN}@zz-wfl.in`;
  const existing = await prisma.candidate.create({ data: { name: `${TAG} Existing ${RUN}`, email: OLD_EMAIL, phone: nextPhone(), location: 'ZZ Old Town', source: 'Naukri' } });
  const OTHER_EMAIL = `zz-wfl-other-${RUN}@zz-wfl.in`;
  const other = await prisma.candidate.create({ data: { name: `${TAG} Other ${RUN}`, email: OTHER_EMAIL, phone: nextPhone(), source: 'Naukri' } });
  const quiet = await prisma.candidate.create({ data: { name: `${TAG} Quiet ${RUN}`, phone: nextPhone(), source: 'Naukri', doNotContact: true } });
  const fillMe = await prisma.candidate.create({ data: { name: `${TAG} Fill ${RUN}`, email: `zz-wfl-fill-${RUN}@zz-wfl.in`, phone: nextPhone(), source: 'Naukri' } });

  const PDF = Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% ${TAG} resume ${RUN}\ntrailer << /Root 1 0 R >>\n%%EOF\n`);
  const shaHex = crypto.createHash('sha256').update(PDF).digest('hex');
  const shaB64 = crypto.createHash('sha256').update(PDF).digest('base64');
  fake.media[`zzres${RUN}a`] = { mime: 'application/pdf', bytes: PDF };
  fake.media[`zzres${RUN}b`] = { mime: 'application/pdf', bytes: PDF };
  fake.media[`zzres${RUN}png`] = { mime: 'image/png', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]) };

  const answers = (over = {}) => ({
    form: FF.MARKER, flow_token: 'unused',
    full_name: `${TAG} New ${RUN}`, dob: '1995-04-12', gender: 'Female', marital_status: 'Single', languages: 'Telugu, English', native_place: 'ZZ Village', address: 'ZZ Street 1',
    email: `zz-wfl-new-${RUN}@zz-wfl.in`, mobile: '', qualification: 'M.Tech / M.E', qualification_other: '', specialization: 'CSE', institute: 'ZZ College', passing_year: '2018',
    eligibility_tests: 'GATE', council_registration: '', total_experience: '5', relevant_experience: '4', current_company: 'ZZ Co', current_designation: 'Lecturer', skills: 'Python, Teaching',
    current_salary: '40000', expected_salary: '55000', salary_per: 'month', current_location: 'ZZ City', preferred_locations: 'Hyderabad, Vijayawada', relocate: 'Yes',
    notice_period: '30 Days', available_from: '2027-01-15', employment_type: 'Full Time', work_mode: 'Office',
    referred_by_employee_id: REFCODE.toLowerCase(), referred_by_name: '', referrer_phone: '', documents_available: ['Aadhaar', 'PAN'], other_info: 'ZZ note',
    resume: [{ file_name: 'zz-resume.pdf', mime_type: 'application/pdf', sha256: shaHex, id: `zzres${RUN}a` }], consent: true,
    ...over,
  });
  const flowPayload = (from, id, response, name = 'ZZ Flow Person') => ({
    object: 'whatsapp_business_account',
    entry: [{ id: W0, changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { display_phone_number: D0, phone_number_id: P0 },
      contacts: [{ profile: { name }, wa_id: from }],
      messages: [{ context: { from: '919000000071', id: `wamid.flowsent.${RUN}` }, from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'interactive',
        interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', body: 'Sent', response_json: typeof response === 'string' ? response : JSON.stringify(response) } } }],
    } }] }],
  });
  let mid = 0;
  const newId = () => { mid += 1; return `wamid.flow.${RUN}.${mid}`; };
  const candByPhone = (p10) => all('SELECT * FROM "Candidate" WHERE phone LIKE ?', `%${p10}`);
  const notesOf = (id) => all('SELECT body FROM "CandidateNote" WHERE candidateId = ? ORDER BY createdAt', id).map((r) => r.body);

  // ---- pure parts (no server) ------------------------------------------------------------------------------------------
  {
    check('U1 parseReply: broken JSON / too large / not an object are refused', !FF.parseReply({ response_json: '{x' }).ok && !FF.parseReply({ response_json: `"${'a'.repeat(70000)}"` }).ok && !FF.parseReply({ response_json: '[1]' }).ok && FF.parseReply({ response_json: '{"a":1}' }).ok);
    const d = FF.clean({ full_name: ' <b>Ravi</b>  K ', email: 'BAD', mobile: '12345', passing_year: '99', total_experience: '4,5 yrs', dob: '1990-13-45', consent: 'true', documents_available: 'Aadhaar,PAN' });
    check('U2 clean: HTML stripped, bad email / mobile / year / date dropped, consent read, list split', d.full_name === 'Ravi K' && d.email === '' && d.mobile === '' && d.passing_year === '' && d.dob === '' && d.consent === true && d.documents.length === 2, d);
    const c = FF.toCandidate(FF.clean(answers({ mobile: '9123456780' })), { e164: '919000012345' });
    check('U3 toCandidate: phone is the WhatsApp number, typed mobile goes to alternatePhone, salary keeps its unit', c.phone === '9000012345' && c.alternatePhone === '9123456780' && c.currentSalary === '40000 per month' && c.experienceYears === 5 && c.education === 'M.Tech / M.E', c);
    const t = CF.makeToken({ numberId: 'n1', requirementId: 'r1', userId: 'u1' });
    const r1 = CF.readToken(t); const forged = CF.readToken(`${t.slice(0, -2)}xx`); const old = CF.readToken(CF.makeToken({ userId: 'u1', now: Date.now() - 31 * 86400000 }));
    check('U4 flow_token: round trip, a changed signature and a 31-day-old token are refused', r1.valid && r1.userId === 'u1' && r1.requirementId === 'r1' && !forged.valid && !old.valid && old.expired === true && !CF.readToken('unused').valid, { r1, forged, old });
    check('U5 sha256 check: hex and base64 accepted, a wrong hash refused, an unknown form not judged', CF._test.shaMatches(shaHex, PDF) && CF._test.shaMatches(shaB64, PDF) && !CF._test.shaMatches('0'.repeat(64), PDF) && CF._test.shaMatches('abc', PDF));
    check('U7 the details Flow (the founder one) is known by its Green Start token or by its questions, never mistaken for ours', FF.isDetailsFlow({ flow_token: `gsft_1689283552788383_${'0'.repeat(32)}` }) && FF.isDetailsFlow({ full_name: 'a', contact_number: '1', available_documents: [] }) && !FF.isDetailsFlow({ form: FF.MARKER, full_name: 'a', contact_number: '1', salary_period: 'x' }) && !FF.isDetailsFlow({ full_name: 'a' }) && FF.flowIdOfToken('gsft_12_' + 'f'.repeat(32)) === '12');
    check('U6 chat words: ours vs another Flow', CF.chatWords({ response_json: JSON.stringify({ form: FF.MARKER }) }) === '[Registration form submitted]' && CF.chatWords({ response_json: '{"x":1}' }) === '[Form submitted]');
  }

  const port = await freePort();
  const SERVER_ENV = {
    TEST_MODE: '1', TL_TEST_FAKE_GRAPH: '1', TL_DEV_MESSAGING_BASE_URL: FAKE, TEST_MOCK_PORTS: String(fake.port), TL_WA_MEDIA_WAIT: '1',
    TL_WA_FLOW_RETRY_MS: '0,40,40', TL_WA_FLOW_GAP_MS: '1500', MSG_RATE_WHATSAPP: '50', TL_COMM_SEND_LIMIT: '400',
  };
  const s1 = await startServer(port, SERVER_ENV);
  check('0 the test server (copy database, fake Meta, TEST_MODE) is up', !!s1, '');
  if (!s1) { console.log(server ? server.log.text.slice(-3000) : ''); await finish(1); return; }
  const API = s1.api;
  const send = (from, response, id = newId(), secret = SECRET0, name) => signedWebhook(API, flowPayload(from, id, response, name), secret);

  try {
    // ---- A: switched OFF (the default) ---------------------------------------------------------------------------------
    const pOff = nextPhone();
    const rOff = await send(`91${pOff}`, answers({ full_name: `${TAG} Off ${RUN}` }));
    await sleep(300);
    check('A1 switch OFF: Meta gets 200, no candidate is made, the log says why', rOff.status === 200 && candByPhone(pOff).length === 0 && /switch is off/.test(server.log.text), rOff);

    await setSwitch({ numbers: [P0] });

    // ---- B: a new person -----------------------------------------------------------------------------------------------
    const pNew = nextPhone(); const eNew = `91${pNew}`;
    const tok = CF.makeToken({ numberId: '', userId: uRec.id });
    const firstId = newId();
    const rNew = await send(eNew, answers({ flow_token: tok }), firstId);
    const cNew = (await until(() => candByPhone(pNew)[0])) || null;
    check('B1 new person: 200 and ONE candidate with source "WhatsApp Flow"', rNew.status === 200 && cNew && candByPhone(pNew).length === 1 && cNew.source === 'WhatsApp Flow' && cNew.firstSource === 'WhatsApp Flow', { rNew: rNew.body, c: cNew && cNew.source });
    if (cNew) {
      check('B2 the columns: name, email, phone (WhatsApp number), dob, gender, qualification, specialisation, institute, year',
        cNew.name === `${TAG} New ${RUN}` && cNew.email === `zz-wfl-new-${RUN}@zz-wfl.in` && cNew.phone === pNew && cNew.dob === '1995-04-12' && cNew.gender === 'Female' && cNew.education === 'M.Tech / M.E' && cNew.specialization === 'CSE' && cNew.institute === 'ZZ College' && cNew.passingYear === '2018', cNew);
      check('B3 experience, salary (with unit), locations, notice, availability, work prefs, languages, address',
        cNew.experienceYears === 5 && cNew.relevantExperienceYears === 4 && cNew.currentSalary === '40000 per month' && cNew.expectedSalary === '55000 per month' && cNew.location === 'ZZ City' && cNew.preferredLocation === 'Hyderabad, Vijayawada'
        && cNew.noticePeriod === '30 Days' && cNew.availability === 'Available from 2027-01-15' && cNew.preferredEmploymentType === 'Full Time' && cNew.preferredWorkMode === 'Office' && cNew.languagesKnown === 'Telugu, English' && cNew.address === 'ZZ Street 1', cNew);
      check('B4 consent GIVEN from the Flow, with the message as proof', cNew.consentStatus === 'GIVEN' && cNew.consentSource === 'whatsapp-flow' && /WhatsApp Flow, message/.test(cNew.consentProof || '') && !!cNew.consentAt, cNew);
      check('B5 referral: the employee ID typed (any case) is matched to the active employee', cNew.referredByEmployeeId === emp.id, cNew.referredByEmployeeId);
      const n = notesOf(cNew.id).join('\n');
      check('B6 a note with every answer, also those with no column (relocate, documents, anything else)', /Registered through the WhatsApp Flow/.test(n) && /Willing to relocate: Yes/.test(n) && /Documents available: Aadhaar, PAN/.test(n) && /Anything else: ZZ note/.test(n) && !n.includes(pNew), n.slice(0, 300));
      const res = all('SELECT * FROM "CandidateResume" WHERE candidateId = ?', cNew.id);
      const cNow = one('SELECT resumeName FROM "Candidate" WHERE id = ?', cNew.id);
      check('B7 the resume was fetched from (fake) Meta and saved as the ORIGINAL, sha256 matched', res.length === 1 && res[0].kind === 'ORIGINAL' && res[0].sha256 === shaHex && cNow.resumeName === 'zz-resume.pdf' && fake.received.some((x) => x.kind === 'media_download' && x.media === `zzres${RUN}a` && x.accepted), res.map((x) => x.kind));
      const added = one('SELECT * FROM "CandidateAddedBy" WHERE candidateId = ?', cNew.id);
      check('B8 the sender in the signed flow_token keeps seeing the person (CandidateAddedBy)', added && added.userId === uRec.id && added.via === 'whatsapp-flow', added);
      const aud = one('SELECT action FROM "AuditLog" WHERE entityId = ? AND action LIKE \'%WhatsApp Flow%\'', cNew.id);
      check('B9 audit row "Candidate created (WhatsApp Flow)"', aud && aud.action === 'Candidate created (WhatsApp Flow)', aud);
      check('B10 confirmation switch OFF: nothing sent to the person', !fake.received.some((x) => x.kind === 'messages' && x.body && x.body.to === eNew));
      const conv = (() => { try { return one('SELECT pendingAt, lastText FROM "OmniWaConv" WHERE e164 = ?', eNew); } catch { return 'no table'; } })();
      check('B11 the WhatsApp chat shows "[Registration form submitted]" and NO AI answer is queued for it', conv && conv !== 'no table' && conv.lastText === '[Registration form submitted]' && conv.pendingAt == null, conv);

      // ---- C: Meta sends the same call again --------------------------------------------------------------------------
      const before = notesOf(cNew.id).length;
      const rAgain = await send(eNew, answers({ flow_token: tok }), firstId);
      await sleep(600);
      check('C1 the same message again (Meta retry): 200, no second candidate, no second note', rAgain.status === 200 && candByPhone(pNew).length === 1 && notesOf(cNew.id).length === before, { n: notesOf(cNew.id).length, before });
    }

    // ---- D: a person already on file --------------------------------------------------------------------------------
    const rEx = await send(`91${existing.phone}`, answers({ full_name: `${TAG} Existing Renamed ${RUN}`, email: `zz-wfl-exnew-${RUN}@zz-wfl.in`, resume: [], referred_by_employee_id: '', referred_by_name: 'ZZ Friend' }));
    await sleep(400);
    const exNow = one('SELECT * FROM "Candidate" WHERE id = ?', existing.id);
    const exNotes = notesOf(existing.id).join('\n');
    check('D1 already on file (same WhatsApp number): the SAME candidate is updated, no new one', rEx.status === 200 && candByPhone(existing.phone).length === 1 && exNow.email === `zz-wfl-exnew-${RUN}@zz-wfl.in` && exNow.name === `${TAG} Existing Renamed ${RUN}`, exNow);
    check('D2 phone and the original source are kept; outside referrer saved by name', exNow.phone === existing.phone && exNow.source === 'Naukri' && exNow.referredByName === 'ZZ Friend', exNow);
    check('D3 the note keeps the old values ("Replaced by these answers")', /Details updated through the WhatsApp Flow/.test(exNotes) && /Replaced by these answers/.test(exNotes) && exNotes.includes(OLD_EMAIL) && /Current location: was "ZZ Old Town"/.test(exNotes), exNotes.slice(0, 400));
    check('D4 no resume in the answers: nothing fetched, no resume row', all('SELECT id FROM "CandidateResume" WHERE candidateId = ?', existing.id).length === 0);

    // ---- E: typed email belongs to ANOTHER candidate --------------------------------------------------------------------
    await sleep(1600);
    const pE = nextPhone();
    await send(`91${pE}`, answers({ full_name: `${TAG} Email Clash ${RUN}`, email: OTHER_EMAIL, resume: [] }));
    const cE = await until(() => candByPhone(pE)[0]);
    const otherNow = one('SELECT * FROM "Candidate" WHERE id = ?', other.id);
    check('E1 typed email of another candidate: a NEW candidate for this WhatsApp number, the other one untouched, the note points to Duplicates',
      cE && cE.id !== other.id && otherNow.name === other.name && otherNow.phone === other.phone && /also belongs to another candidate/.test(notesOf(cE.id).join('\n')), cE && notesOf(cE.id));

    // ---- F: refused ----------------------------------------------------------------------------------------------------
    const pBad = nextPhone();
    const rBad = await send(`91${pBad}`, answers({ full_name: `${TAG} BadSig ${RUN}` }), newId(), 'wrong-secret');
    check('F1 wrong signature: 403 and nothing saved', rBad.status === 403 && candByPhone(pBad).length === 0, rBad.status);
    const pNo = nextPhone();
    await send(`91${pNo}`, answers({ full_name: `${TAG} NoConsent ${RUN}`, consent: false }));
    await sleep(300);
    check('F2 no consent tick: not saved', candByPhone(pNo).length === 0);
    const pOther = nextPhone();
    await send(`91${pOther}`, { flow_token: 'unused', some_other_flow: 'yes' });
    await sleep(300);
    check('F3 another Flow (no registration marker): not saved as a candidate', candByPhone(pOther).length === 0);
    const pJunk = nextPhone();
    const rJunk = await send(`91${pJunk}`, '{not json');
    await sleep(300);
    check('F4 broken response_json: still 200 to Meta, nothing saved, server alive', rJunk.status === 200 && candByPhone(pJunk).length === 0 && (await fetch(`${API}/api/health`)).ok);

    // ---- G: resume problems ------------------------------------------------------------------------------------------
    const pSha = nextPhone();
    await send(`91${pSha}`, answers({ full_name: `${TAG} Sha ${RUN}`, email: '', resume: [{ file_name: 'x.pdf', mime_type: 'application/pdf', sha256: '0'.repeat(64), id: `zzres${RUN}b` }] }));
    const cSha = await until(() => candByPhone(pSha)[0]);
    await until(() => /was not received/.test(notesOf(cSha ? cSha.id : '').join('\n')));
    check('G1 resume with a wrong sha256: candidate saved, resume NOT kept, the note says so', cSha && all('SELECT id FROM "CandidateResume" WHERE candidateId = ?', cSha.id).length === 0 && /did not match/.test(notesOf(cSha.id).join('\n')), cSha && notesOf(cSha.id));
    const pPng = nextPhone();
    await send(`91${pPng}`, answers({ full_name: `${TAG} Png ${RUN}`, email: '', resume: [{ file_name: 'x.png', mime_type: 'image/png', sha256: '', id: `zzres${RUN}png` }] }));
    const cPng = await until(() => candByPhone(pPng)[0]);
    await until(() => /was not received/.test(notesOf(cPng ? cPng.id : '').join('\n')));
    check('G2 a picture instead of a PDF / Word: not kept, not even downloaded', cPng && /not a PDF or Word/.test(notesOf(cPng.id).join('\n')) && !fake.received.some((x) => x.kind === 'media_download' && x.media === `zzres${RUN}png`), cPng && notesOf(cPng.id));
    const pGone = nextPhone();
    const lookups0 = fake.received.filter((x) => x.kind === 'media_lookup' && x.media === `zzgone${RUN}`).length;
    await send(`91${pGone}`, answers({ full_name: `${TAG} Gone ${RUN}`, email: '', resume: [{ file_name: 'x.pdf', mime_type: 'application/pdf', sha256: '', id: `zzgone${RUN}` }] }));
    const cGone = await until(() => candByPhone(pGone)[0]);
    await until(() => /was not received/.test(notesOf(cGone ? cGone.id : '').join('\n')));
    check('G3 Meta does not give the file: tried 3 times, candidate kept, the note asks for the resume in the chat',
      cGone && fake.received.filter((x) => x.kind === 'media_lookup' && x.media === `zzgone${RUN}`).length - lookups0 === 3 && /send it in the WhatsApp chat/.test(notesOf(cGone.id).join('\n')), cGone && fake.received.filter((x) => x.media === `zzgone${RUN}`).length);

    // ---- H: one a minute -----------------------------------------------------------------------------------------------
    const pTwice = nextPhone();
    await send(`91${pTwice}`, answers({ full_name: `${TAG} Twice ${RUN}`, email: '', resume: [] }));
    await send(`91${pTwice}`, answers({ full_name: `${TAG} Twice Again ${RUN}`, email: '', resume: [] }));
    await sleep(400);
    const cTw = candByPhone(pTwice);
    check('H1 two submissions inside the gap: the first saved, the second not', cTw.length === 1 && cTw[0].name === `${TAG} Twice ${RUN}` && notesOf(cTw[0].id).length === 1 && /second registration .* within a minute/.test(server.log.text), cTw.map((c) => c.name));

    // ---- I: confirmation message ON ------------------------------------------------------------------------------------
    await setSwitch({ numbers: [P0], confirm: true });
    await sleep(1600);
    const pC = nextPhone(); const eC = `91${pC}`;
    const from0 = fake.received.length;
    await send(eC, answers({ full_name: `Zzconfirm ${TAG} ${RUN}`, email: '', resume: [{ file_name: 'r.pdf', mime_type: 'application/pdf', sha256: shaHex, id: `zzres${RUN}a` }] }));
    const msgC = await until(() => fake.received.slice(from0).find((x) => x.kind === 'messages' && x.accepted && x.body && x.body.to === eC));
    const cC = candByPhone(pC)[0];
    const rowC = cC ? one('SELECT * FROM "CandidateMessage" WHERE candidateId = ? AND template = \'WA_FLOW_CONFIRM\'', cC.id) : null;
    const textC = msgC && msgC.body && msgC.body.text ? msgC.body.text.body : JSON.stringify(msgC && msgC.body);
    check('I1 confirm ON: one "Thank you Zzconfirm ... saved" message from the same number, logged on the candidate as SENT',
      !!msgC && /Thank you Zzconfirm\. Your details are saved with TeamLink Consultants/.test(textC) && !/send your resume/.test(textC) && rowC && rowC.status === 'SENT' && !!rowC.providerRef, { textC, row: rowC && rowC.status });
    await sleep(1600);
    const pC2 = nextPhone(); const eC2 = `91${pC2}`;
    const from1 = fake.received.length;
    await send(eC2, answers({ full_name: `Zznoresume ${TAG} ${RUN}`, email: '', resume: [{ file_name: 'x.pdf', mime_type: 'application/pdf', sha256: '', id: `zzgone2${RUN}` }] }));
    const msgC2 = await until(() => fake.received.slice(from1).find((x) => x.kind === 'messages' && x.accepted && x.body && x.body.to === eC2), 10000);
    const text2 = msgC2 && msgC2.body && msgC2.body.text ? msgC2.body.text.body : '';
    check('I2 resume not received: the message also asks for it', /Please send your resume here as a PDF/.test(text2), text2);
    await sleep(1600);
    const from2 = fake.received.length;
    await send(`91${quiet.phone}`, answers({ full_name: `${TAG} Quiet ${RUN}`, email: '', resume: [] }));
    await sleep(800);
    check('I3 a "do not contact" person: saved, but no message is sent', !fake.received.slice(from2).some((x) => x.kind === 'messages' && x.body && x.body.to === `91${quiet.phone}`) && /Details updated/.test(notesOf(quiet.id).join('\n')));

    // ---- J: update = fill ----------------------------------------------------------------------------------------------
    await setSwitch({ numbers: [P0], update: 'fill' });
    await sleep(1600);
    await send(`91${fillMe.phone}`, answers({ full_name: `${TAG} Fill Renamed ${RUN}`, email: `zz-wfl-fillnew-${RUN}@zz-wfl.in`, resume: [] }));
    await sleep(500);
    const fNow = one('SELECT * FROM "Candidate" WHERE id = ?', fillMe.id);
    check('J1 update=fill: name and email already there are kept, empty columns are filled', fNow.name === fillMe.name && fNow.email === fillMe.email && fNow.location === 'ZZ City' && fNow.education === 'M.Tech / M.E', fNow);

    // ---- K: forged token, numbers not on the list -------------------------------------------------------------------------
    await setSwitch({ numbers: [P0] });
    await sleep(1600);
    const pF = nextPhone();
    await send(`91${pF}`, answers({ full_name: `${TAG} Forged ${RUN}`, email: '', resume: [], flow_token: `${tok.slice(0, -3)}abc` }));
    const cF = await until(() => candByPhone(pF)[0]);
    check('K1 a forged flow_token: still saved, but nobody is attached as its sender', cF && !one('SELECT * FROM "CandidateAddedBy" WHERE candidateId = ?', cF.id), cF && cF.id);
    await setSwitch({ numbers: ['100000000000999'] });
    const pK = nextPhone();
    await send(`91${pK}`, answers({ full_name: `${TAG} OtherNumber ${RUN}`, email: '', resume: [] }));
    await sleep(400);
    check('K2 the switch names another number: answers on this number are not saved', candByPhone(pK).length === 0);

    // ---- P: the founder's own Flow (8 Dec: Meta Flow 1689283552788383, the web details form's questions, codes for choices, no consent tick) ----
    await setSwitch({ numbers: [P0] });
    await sleep(1600);
    const details = (over = {}) => ({
      flow_token: `gsft_1689283552788383_${'ab'.repeat(16)}`, full_name: `${TAG} Details ${RUN}`, contact_number: '9123456780', whatsapp_number: '', alternate_number: '',
      email: `zz-wfl-det-${RUN}@zz-wfl.in`, qualification: ['BTECH', 'MBA'], teaching_experience: '2', industry_experience: '3', experience_field: 'IT',
      current_salary: '30000', expected_salary: '40000', salary_period: 'MONTHLY', current_location: 'ZZ Town', preferred_locations: ['HYDERABAD', 'KHAMMAM'],
      state: 'ANDHRA_PRADESH', other_location: 'Vizag', available_documents: ['10TH', 'EXPERIENCE'], notice_period: '30_DAYS',
      resume: [{ file_name: 'cv.pdf', mime_type: 'application/pdf', sha256: shaHex, id: `zzres${RUN}a` }],
      friend1_name: 'ZZ Friend', friend1_mobile: '9000000001', friend1_qualification: 'MSC', friend2_name: '', friend2_mobile: '', friend2_qualification: '',
      additional_information: 'ZZ weekend', ...over,
    });
    const pD = nextPhone(); const eD = `91${pD}`;
    const rD = await send(eD, details());
    const cD = await until(() => candByPhone(pD)[0]);
    check('P1 the founder\'s Flow (sent by Green Start): ONE new candidate, source "WhatsApp Flow", phone = the WhatsApp number, the typed contact number kept as the other number',
      rD.status === 200 && cD && cD.source === 'WhatsApp Flow' && cD.phone === pD && cD.alternatePhone === '9123456780' && cD.email === `zz-wfl-det-${RUN}@zz-wfl.in` && cD.name === `${TAG} Details ${RUN}`, cD);
    if (cD) {
      check('P2 the Flow\'s codes are turned into words: qualification, salary per month, preferred places + state, notice period; experience summed',
        cD.education === 'B.Tech / B.E, MBA' && cD.currentSalary === '30000 per month' && cD.expectedSalary === '40000 per month' && cD.preferredLocation === 'Hyderabad, Khammam, Vizag, Andhra Pradesh'
        && cD.noticePeriod === '30 Days' && cD.experienceYears === 5 && cD.location === 'ZZ Town', cD);
      check('P3 no consent tick in this Flow: consent stays "Not recorded" (never set as given)', cD.consentStatus == null && cD.consentAt == null, cD.consentStatus);
      const nD = notesOf(cD.id).join('\n');
      check('P4 the note keeps every answer: documents, the friends (references), anything else, and says consent was not asked',
        /Documents available: 10th Memo, Experience Letters/.test(nD) && /References: ZZ Friend \/ 9000000001 \/ MSC/.test(nD) && /Anything else: ZZ weekend/.test(nD) && /Consent: not asked in this Flow/.test(nD) && /Other experience: 3 years in IT/.test(nD), nD.slice(0, 500));
      check('P5 the resume of the founder\'s Flow is fetched and saved as the original', all('SELECT id FROM "CandidateResume" WHERE candidateId = ?', cD.id).length === 1);
      const convD = (() => { try { return one('SELECT lastText, pendingAt FROM "OmniWaConv" WHERE e164 = ?', eD); } catch { return null; } })();
      check('P6 the chat shows "[Registration form submitted]" and no AI answer is queued', convD && convD.lastText === '[Registration form submitted]' && convD.pendingAt == null, convD);
    }
    const pD2 = nextPhone();
    await send(`91${pD2}`, details({ flow_token: 'unused', full_name: `${TAG} Details Meta ${RUN}`, email: '', contact_number: '', qualification: ['PHD', 'NEW_COURSE'], resume: [], teaching_experience: '', industry_experience: '' }));
    const cD2 = await until(() => candByPhone(pD2)[0]);
    check('P7 the same Flow sent straight from Meta (no Green Start token) is known by its questions; an unknown code is written in words; nothing typed = no experience, no email',
      cD2 && cD2.education === 'Ph.D, New Course' && cD2.experienceYears == null && cD2.email == null && cD2.alternatePhone == null, cD2);

    // ---- L: sending the Flow (in this process, to the fake) --------------------------------------------------------------
    const WA = require(path.join(BACK, 'src/utils/whatsappCloud'));
    const fromL = fake.received.length;
    const sIn = await WA.sendFlow({ to: eNew, flowId: '1234567890', cta: 'Register now', body: 'Please register', token: tok, screen: 'PERSONAL', data: { full_name: 'ZZ' }, automatic: true });
    const sentL = fake.received.slice(fromL).find((x) => x.kind === 'messages');
    const ia = sentL && sentL.body && sentL.body.interactive;
    check('L1 inside 24 hours: an interactive "flow" message with flow_id, CTA, the signed token and pre-filled data',
      sIn.ok && ia && ia.type === 'flow' && ia.action.name === 'flow' && ia.action.parameters.flow_id === '1234567890' && ia.action.parameters.flow_token === tok && ia.action.parameters.flow_cta === 'Register now'
      && ia.action.parameters.flow_message_version === '3' && ia.action.parameters.flow_action_payload.screen === 'PERSONAL' && ia.action.parameters.flow_action_payload.data.full_name === 'ZZ', { sIn, ia });
    const cold = `91${nextPhone()}`;
    const sOut = await WA.sendFlow({ to: cold, flowId: '1234567890', cta: 'Register', body: 'x', token: tok, automatic: true });
    check('L2 outside 24 hours with no Flow template: nothing sent, a plain reason', !sOut.ok && sOut.code === 'OUTSIDE_24H' && !fake.received.slice(fromL).some((x) => x.body && x.body.to === cold), sOut);
    const sTpl = await WA.sendFlow({ to: cold, flowId: '1234567890', token: tok, template: { name: 'zz_flow_invite', language: 'en' }, automatic: true });
    const tplMsg = fake.received.slice(fromL).find((x) => x.kind === 'messages' && x.body && x.body.to === cold);
    const btn = tplMsg && tplMsg.body.template && tplMsg.body.template.components[0];
    check('L3 outside 24 hours with a Flow template: the template, its FLOW button carrying the token', sTpl.ok && btn && btn.sub_type === 'flow' && btn.parameters[0].action.flow_token === tok, { sTpl, btn });

    // ---- M: the web details form still saves through the shared step ----------------------------------------------------
    try {
      const S = require(path.join(BACK, 'src/outreach/store'));
      const Form = require(path.join(BACK, 'src/omniwa/candidateForm'));
      const pW = nextPhone(); const convId = `wacZZ${RUN}`;
      await S.run('INSERT INTO "OmniWaConv" (id, e164, personType, name, createdAt, updatedAt) VALUES (?,?,?,?,?,?)', convId, `91${pW}`, 'LEAD', 'ZZ Form', Date.now(), Date.now());
      const link = await Form.linkFor({ id: convId });
      const token = link.split('/').pop();
      const out = await Form.submit(token, { name: `${TAG} WebForm ${RUN}`, contact: pW, email: `zz-wfl-web-${RUN}@zz-wfl.in`, qualifications: ['MBA'], currentSalary: '0', expectedSalary: '20000', salaryPer: 'month', documents: ['Aadhaar'] }, { filename: 'cv.pdf', contentType: 'application/pdf', data: PDF });
      const cW = candByPhone(pW)[0];
      check('M1 the web details form (5 Dec) still saves a new "WhatsApp form" candidate with its resume', out.status === 201 && cW && cW.source === 'WhatsApp form' && all('SELECT id FROM "CandidateResume" WHERE candidateId = ?', cW.id).length === 1, { out, src: cW && cW.source });
    } catch (e) { check('M1 the web details form (5 Dec) still saves a new "WhatsApp form" candidate with its resume', false, e.message); }

    // ---- N: sweeps -----------------------------------------------------------------------------------------------------
    const logText = server.log.text;
    const leaked = [pNew, existing.phone, pE, pC].filter((p) => logText.includes(p));
    check('N1 the server log never shows a full phone number, the token or the app secret', !leaked.length && !logText.includes(T0) && !logText.includes(SECRET0), leaked.length);
    check('N2 the server raised no unhandled error', !/Unhandled|TypeError|ReferenceError/.test(logText), logText.split('\n').filter((l) => /Unhandled|TypeError|ReferenceError/.test(l)).slice(0, 5));
  } catch (e) {
    check('the test itself crashed', false, e.stack);
  }
  await finish();
})();
