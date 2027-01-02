#!/usr/bin/env node
/**
 * #132001 in plain words (utils/whatsappCloud.js + outreach/tplWaba.js notThereText): a template approved in another number's WhatsApp account.
 * SANDBOX ONLY: a COPY of the sandbox database and a stand-in Meta on loopback. Nothing real is called or sent.
 *   node scripts/wa-template-not-here-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-wa-not-here-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();
const PORT = Number(process.env.TEST_PORT) || 4047;
const FAKE = `http://127.0.0.1:${PORT}`;
Object.assign(process.env, {
  TEAMLINK_SANDBOX: '1', TEST_MODE: '1', TL_TEST_FAKE_GRAPH: '1', TL_DEV_MESSAGING_BASE_URL: FAKE, TEST_MOCK_PORTS: String(PORT),
  DATABASE_URL: `file:${COPY.split(path.sep).join('/')}`, INTEGRATION_SECRET_KEY: crypto.randomBytes(32).toString('hex'),
});

// "Meta": two WhatsApp Business Accounts; a template is held by one account only
const W1 = '200000000000001'; const W2 = '200000000000002';
const P1 = '100000000000011'; const P2 = '100000000000022';
const held = { [W1]: { only_in_one: 'APPROVED', in_both: 'APPROVED', waiting: 'PENDING' }, [W2]: { in_both: 'APPROVED' } };
const posted = [];
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const u = new URL(req.url, FAKE);
    const [, id, sub] = u.pathname.match(/^\/v\d+\.\d+\/([^/]+)(?:\/(\w+))?$/) || [];
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (sub === 'message_templates') {
      const want = u.searchParams.get('name');
      return send(200, { data: Object.entries(held[id] || {}).filter(([n]) => n === want).map(([n, status]) => ({ id: '1', name: n, status, language: 'en', components: [{ type: 'BODY', text: 'Hello from us.' }] })) });
    }
    if (sub === 'messages') {
      const p = JSON.parse(body); const waba = id === P1 ? W1 : W2;
      posted.push({ id, template: p.template && p.template.name });
      if (id === P2 && p.template && p.template.name === 'pay_broken') return send(400, { error: { message: '(#131042) Business eligibility payment issue', code: 131042 } });
      if (p.template && (held[waba][p.template.name] !== 'APPROVED' || p.template.name === 'in_both' && p.to.endsWith('999'))) {
        return send(404, { error: { message: '(#132001) Template name does not exist in the translation', code: 132001 } });
      }
      return send(200, { messages: [{ id: `wamid.${posted.length}` }] });
    }
    return send(200, { id, display_phone_number: '+91 90000 00000', verified_name: 'ZZ', quality_rating: 'GREEN', data: [] });
  });
});

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 500)}` : ''}`); } };

let prisma;
async function stop(code) {
  fake.close();
  if (prisma) await prisma.$disconnect().catch(() => {});
  setTimeout(() => { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } } process.exit(code); }, 500);
}

(async () => {
  await new Promise((r) => { fake.listen(PORT, '127.0.0.1', r); });
  require('../src/utils/sandbox');
  prisma = require('../src/db');
  const CAT = require('../src/utils/adminCatalog');
  const { writeValues } = require('../src/utils/integrationStore');
  const WN = require('../src/utils/waNumbers');
  const wa = require('../src/utils/whatsappCloud');
  const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' } });
  const w = await writeValues('whatsapp', { [CAT.WA_FIELDS.display]: '+91 90000 00000', [CAT.WA_FIELDS.phoneId]: P1, [CAT.WA_FIELDS.wabaId]: W1, [CAT.WA_FIELDS.token]: `EAAZZ${'x'.repeat(40)}`, [CAT.WA_FIELDS.language]: 'en' });
  await prisma.integration.upsert({ where: { id: 'whatsapp' }, create: { id: 'whatsapp', values: JSON.stringify(w.values), enabled: true, connected: true, state: 'Connected' }, update: { values: JSON.stringify(w.values), enabled: true, connected: true, state: 'Connected' } });
  const made = await WN.create({ id: admin.id, name: admin.name }, { label: 'Second desk', displayNumber: '+91 90000 10002', phoneNumberId: P2, wabaId: W2, tokenMode: 'own', token: `EAAZZ${'y'.repeat(40)}` });
  check('a second number with its own account is set up', !made.error, made);
  const rows = await WN.listRows();
  const one = rows.find((r) => r.phoneNumberId === P1).id; const two = rows.find((r) => r.phoneNumberId === P2).id;
  const send = (name, numberId, to) => wa.sendWhatsApp({ to, kind: 'bulk', text: 'x', vars: [], template: { name, language: 'en' }, numberId, automatic: true });

  // THE NUMBER TEAMLINK PICKS BY ITSELF (no numberId): the template goes from the number that has it. "only_in_two" is not on the default number.
  held[W2].only_in_two = 'APPROVED';
  const auto = (name, to, extra = {}) => wa.sendWhatsApp({ to, kind: 'bulk', text: 'x', vars: [], template: { name, language: 'en' }, automatic: true, ...extra });
  let at = posted.length;
  let a = await auto('only_in_two', '9000000801');
  check('not on the default number: Meta refuses once, then it goes from the number that has it', a.ok === true && a.numberId === two && a.numberLabel === 'Second desk' && posted.slice(at).map((p) => p.id).join() === `${P1},${P2}`, { a, tried: posted.slice(at) });
  at = posted.length;
  a = await auto('only_in_one', '9000000802');
  check('on the default number: sent from it, once', a.ok === true && a.numberId === one && posted.length === at + 1, a);
  at = posted.length;
  a = await auto('never_made', '9000000803');
  check('no number has it: one try, and the words say so', a.ok === false && a.code === 132001 && /None of your numbers/.test(a.error) && posted.length === at + 1, { a, tried: posted.slice(at) });
  at = posted.length;
  a = await wa.sendWhatsApp({ to: '9000000804', kind: 'bulk', text: 'x', vars: [], template: { name: 'only_in_two', language: 'en' }, numberId: one, automatic: true });
  check('a number somebody chose is never changed', a.ok === false && a.numberId !== two && posted.length === at + 1 && posted[at].id === P1, { a, tried: posted.slice(at) });
  held[W2].pay_broken = 'APPROVED';
  at = posted.length;
  a = await auto('pay_broken', '9000000809');
  check("the other number cannot send either: the first answer stands, so a caller's own fallback still runs", a.ok === false && a.code === 132001 && a.numberId !== two && posted.slice(at).map((p) => p.id).join() === `${P1},${P2}`, { a, tried: posted.slice(at) });
  // a PERSON (no numberId): an Admin may use every number, so it switches; an employee with no access to the other number keeps the first answer
  const plain = await prisma.user.findFirst({ where: { role: 'EMPLOYEE' } });
  at = posted.length;
  a = await wa.sendWhatsApp({ to: '9000000805', kind: 'bulk', text: 'x', vars: [], template: { name: 'only_in_two', language: 'en' }, userId: plain.id });
  check('a person not allowed on that number: it is not used', a.ok === false && a.code === 132001 && posted.slice(at).map((p) => p.id).join() === P1, { a, tried: posted.slice(at) });
  at = posted.length;
  a = await wa.sendWhatsApp({ to: '9000000806', kind: 'bulk', text: 'x', vars: [], template: { name: 'only_in_two', language: 'en' }, userId: admin.id });
  check('an Admin, who may use every number: it goes from the number that has it', a.ok === true && a.numberId === two, { a, tried: posted.slice(at) });
  // a template TeamLink's own record ties to the other account is stopped BEFORE Meta: the switch works from there too
  await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "OutreachTemplate" ("id" TEXT PRIMARY KEY, "name" TEXT, "waTemplateName" TEXT, "waApprovalStatus" TEXT, "extra" TEXT)');
  held[W2].tied_to_two = 'APPROVED';
  await prisma.$executeRawUnsafe('INSERT INTO "OutreachTemplate" ("id","name","waTemplateName","waApprovalStatus","extra") VALUES (?,?,?,?,?)', 'zz1', 'Tied', 'tied_to_two', 'approved', JSON.stringify({ meta: { wabaId: W2 } }));
  at = posted.length;
  a = await auto('tied_to_two', '9000000807');
  check('stopped before Meta on the default number: goes from the other one, one request only', a.ok === true && a.numberId === two && posted.slice(at).map((p) => p.id).join() === P2, { a, tried: posted.slice(at) });
  at = posted.length;
  a = await wa.sendWhatsApp({ to: '9000000808', kind: 'bulk', text: 'x', vars: [], template: { name: 'tied_to_two', language: 'en' }, numberId: one, automatic: true });
  check('the same with a chosen number: stays stopped, nothing reaches Meta', a.ok === false && a.code === 'TEMPLATE_OTHER_ACCOUNT' && posted.length === at, { a, tried: posted.slice(at) });
  posted.length = 0;

  let r = await send('only_in_one', one, '9000000701');
  check('a template the number has: sent as before', r.ok === true, r);
  r = await send('only_in_one', two, '9000000702');
  check('refused on the other number: says so, names the number that has it, code stays 132001', r.ok === false && r.code === 132001 && /is not approved on the WhatsApp account of "Second desk", so the message was not sent/.test(r.error) && /It is approved on: Main number/.test(r.error), r);
  check('the words fit the 400 characters the send log keeps', r.error.length <= 400, r.error.length);
  r = await send('never_made', one, '9000000703');
  check('the same for a name nobody has', r.error.length <= 400, r.error.length);
  check('a name no account has: says to check the name', r.ok === false && r.code === 132001 && /None of your numbers has an approved template of this name/.test(r.error), r);
  r = await send('waiting', one, '9000000704');
  check('still waiting at Meta: said as not approved', r.ok === false && /is not approved on/.test(r.error), r);
  r = await send('in_both', one, '9000000999');
  check("the account has it and Meta still refuses: Meta's own words stay", r.ok === false && /does not exist in the translation/.test(r.error) && !/is not approved on/.test(r.error), r);
  check('every send was tried exactly once (nothing repeated)', posted.length === 5, posted);

  console.log(`\n${total - failed}/${total} passed`);
  await stop(failed ? 1 : 0);
})().catch(async (e) => { console.error(e); await stop(1); });
