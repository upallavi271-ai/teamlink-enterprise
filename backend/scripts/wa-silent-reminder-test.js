#!/usr/bin/env node
/**
 * WhatsApp AI: the reminder to a candidate who does not answer (omniwa/silentRemind.js).
 * SANDBOX ONLY: works on a COPY of the database (VACUUM INTO a temp file). Sending is replaced by a stand-in, so no message can leave.
 *   node scripts/wa-silent-reminder-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || [path.join(BACK, 'prisma', 'sandbox.db'), path.join(BACK, 'prisma', 'ai-sandbox.db')].find((f) => fs.existsSync(f));
if (!SOURCE) { console.log('No database to copy (prisma/sandbox.db or prisma/ai-sandbox.db).'); process.exit(2); }
const COPY = path.join(os.tmpdir(), `zz-wa-remind-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();
// the stop-list table the send rules read comes from a migration a fresh sandbox may not have
const copy = new DatabaseSync(COPY);
if (!copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'OutreachSuppression'").get()) copy.exec(fs.readFileSync(path.join(BACK, 'prisma', 'migrations', '20261014100000_outreach_core', 'migration.sql'), 'utf8'));
copy.close();
process.env.DATABASE_URL = `file:${COPY.split(path.sep).join('/')}`;
process.env.TEST_MODE = '1';
process.env.TEAMLINK_SANDBOX = '1';
process.env.JWT_SECRET = 'wa-remind-test';

let failed = 0; let total = 0;
const ok = (name, cond, extra = '') => { total += 1; if (!cond) failed += 1; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); };

(async () => {
  const S = require('../src/outreach/store');
  const prisma = require('../src/db');
  const Agent = require('../src/omniwa/agent');
  const Cfg = require('../src/omniwa/config');
  const R = require('../src/omniwa/silentRemind');
  const { ensure } = require('../src/omniwa/schema');
  await ensure();

  const HOUR = 3600000;
  const base = Date.now();
  let clock = base;
  const sent = [];
  // the stand-in: notes the message and writes it on the chat as the real sendText does
  Agent.sendText = async (conv, text) => {
    sent.push({ e164: conv.e164, text });
    await S.run('INSERT INTO "OmniWaMessage" (id, e164, convId, direction, body, status, aiGenerated, at, createdAt) VALUES (?,?,?,\'OUT\',?,\'sent\',1,?,?)', S.newId('wam'), conv.e164, conv.id, text, clock, clock);
    return { ok: true };
  };
  const quiet = (v) => { const value = JSON.stringify(v); return prisma.appSetting.upsert({ where: { key: 'omni-quiet' }, update: { value }, create: { key: 'omni-quiet', value } }); };
  let omniWritten = false;
  const run = async (at) => { clock = at; sent.length = 0; await R.sweep(at, { omni: async () => omniWritten, sandboxToo: true }); return sent; };

  await S.run('DELETE FROM "OmniWaConv"');
  await S.run('DELETE FROM "OmniWaMessage"');
  await Cfg.save({ name: 'test' }, { enabled: true, testNumbers: [], hoursOn: false });
  await quiet({ enabled: false, from: '21:00', to: '08:00' });

  let seq = 0;
  const msg = (conv, dir, body, at, ai = 0) => S.run('INSERT INTO "OmniWaMessage" (id, e164, convId, direction, body, status, aiGenerated, at, createdAt) VALUES (?,?,?,?,?,?,?,?,?)', S.newId('wam'), conv.e164, conv.id, dir, body, dir === 'IN' ? 'received' : 'sent', ai, at, at);
  /** a chat: they wrote `ago` hours ago, the AI answered a minute later */
  async function chat({ ago = 3, said = 'Yes', asked = 'Do you have this qualification?', mode = 'ai', state = 'active', collected = {}, numberId = null, pendingAt = null } = {}) {
    seq += 1;
    const conv = { id: `zzc${seq}`, e164: `919000000${String(seq).padStart(3, '0')}` };
    const last = base - ago * HOUR;
    await S.run('INSERT INTO "OmniWaConv" (id, e164, personType, name, createdAt, updatedAt, mode, state, collected, lastInboundAt, numberId, pendingAt) VALUES (?,?,\'LEAD\',\'Test\',?,?,?,?,?,?,?,?)', conv.id, conv.e164, last, last, mode, state, JSON.stringify(collected), last, numberId, pendingAt);
    await msg(conv, 'IN', said, last);
    if (asked !== null) await msg(conv, 'OUT', asked, last + 60000, 1);
    return conv;
  }
  const got = (conv) => sent.filter((m) => m.e164 === conv.e164);
  const clear = async () => { await S.run('DELETE FROM "OmniWaConv"'); await S.run('DELETE FROM "OmniWaMessage"'); };

  // ---- the switch
  const a = await chat();
  await run(base);
  ok('switched off: nothing is sent', sent.length === 0);
  ok('the switch is OFF until someone turns it on', (await R.read()).on === false);
  await R.save({ on: true });
  const rule = await R.read();
  ok('on: every 2 hours, at most 3', rule.on && rule.everyHours === 2 && rule.max === 3);

  // ---- one silent chat, hour by hour
  await run(base);
  ok('silent 3 hours: one reminder', got(a).length === 1, `${got(a).length}`);
  ok('it repeats the question the AI asked', got(a)[0] && got(a)[0].text.includes('Do you have this qualification?'), got(a)[0] && got(a)[0].text.replace(/\n/g, ' | '));
  await run(base + 60000);
  ok('a minute later: nothing more', got(a).length === 0);
  await run(base + 1.9 * HOUR);
  ok('1.9 hours after the reminder: still nothing', got(a).length === 0);
  await run(base + 2 * HOUR);
  ok('2 hours after: the second reminder', got(a).length === 1 && /Just a reminder/.test(got(a)[0].text) && got(a)[0].text.includes('Do you have this qualification?'));
  await run(base + 4 * HOUR);
  ok('2 more hours: the third and last, without the question', got(a).length === 1 && /reply here any time/.test(got(a)[0].text) && !got(a)[0].text.includes('?'), got(a)[0] && got(a)[0].text);
  await run(base + 6 * HOUR);
  ok('after the third: never again', got(a).length === 0);

  // ---- they answer, and fall silent again: a new count
  await msg(a, 'IN', 'Yes I have', base + 7 * HOUR);
  await msg(a, 'OUT', 'Can you join within 15 days?', base + 7 * HOUR + 60000, 1);
  await S.run('UPDATE "OmniWaConv" SET lastInboundAt = ? WHERE id = ?', base + 7 * HOUR, a.id);
  await run(base + 9.5 * HOUR);
  ok('after a new answer the count starts again', got(a).length === 1 && got(a)[0].text.includes('Can you join within 15 days?'));

  // ---- chats that must be left alone
  await clear();
  const early = await chat({ ago: 1 });
  const noQ = await chat({ asked: 'Thank you. Our team will contact you.' });
  const link = await chat({ asked: 'Please apply here: https://x.example/apply?job=1' });
  const person = await chat(); await msg(person, 'OUT', 'Hi, I am from HR', base - HOUR, 0);
  const noAi = await chat({ asked: null });
  const notInt = await chat({ state: 'not_interested' });
  const needs = await chat({ state: 'needs_human' });
  const paused = await chat({ mode: 'paused' });
  const stopped = await chat({ mode: 'off', state: 'stopped' });
  const later = await chat({ said: 'I will reply tomorrow' });
  const no = await chat({ said: 'no thanks' });
  const bye = await chat({ said: 'ok thank you' });
  const old = await chat({ ago: 23.5 });
  const running = await chat({ pendingAt: base });
  const timed = await chat({ collected: { edu: { key: 'name', callAt: base + 3 * HOUR } } });
  const optOut = await chat(); await S.run('INSERT INTO "OmniWaOptOut" (e164, source, text, at) VALUES (?,\'reply\',\'STOP\',?)', optOut.e164, base);
  await S.run('INSERT OR REPLACE INTO "OmniWaAiProfile" (numberId, enabled, updatedAt) VALUES (\'zznum-off\', 0, ?)', base);
  const offNumber = await chat({ numberId: 'zznum-off' });
  await run(base);
  const none = [['silent only 1 hour', early], ['the AI asked nothing', noQ], ['only an apply link (no question)', link], ['a person wrote after', person], ['the AI never answered', noAi], ['said not interested', notInt],
    ['waiting for a person', needs], ['AI paused', paused], ['asked to stop', stopped], ['said "tomorrow"', later], ['said no', no], ['said thank you', bye], ['more than 23 hours: outside WhatsApp window', old],
    ['their message is being answered', running], ['they gave a time to be called', timed], ['on a stop list', optOut], ['AI off for that number', offNumber]];
  for (const [name, c] of none) ok(`left alone: ${name}`, got(c).length === 0, got(c)[0] ? got(c)[0].text : '');

  await clear();
  const c1 = await chat();
  omniWritten = true; await run(base);
  ok('left alone: someone wrote from Omni-Channel', got(c1).length === 0);
  omniWritten = false;
  await quiet({ enabled: true, from: '00:00', to: '23:59' }); await run(base);
  ok('left alone: quiet hours', got(c1).length === 0);
  await quiet({ enabled: false, from: '21:00', to: '08:00' });
  await Cfg.save({ name: 'test' }, { testNumbers: ['919111111111'] }); await run(base);
  ok('left alone: AI limited to test numbers', got(c1).length === 0);
  await Cfg.save({ name: 'test' }, { testNumbers: [], enabled: false }); await run(base);
  ok('left alone: AI switched off', got(c1).length === 0);
  await Cfg.save({ name: 'test' }, { enabled: true }); await run(base);
  ok('and with all that gone it is reminded', got(c1).length === 1);

  // ---- the Education talk: Telugu, and the question still owed
  await clear();
  const e = await chat({ asked: 'Mee qualification emiti?', collected: { edu: { key: 'name', te: true, awaitTime: true, answers: {} } } });
  await run(base);
  ok('Telugu talk: the reminder is in Telugu', got(e).length === 1 && /kosam chusthunnamu/.test(got(e)[0].text), got(e)[0] && got(e)[0].text.replace(/\n/g, ' | '));
  ok('the question still owed is asked again', got(e)[0] && got(e)[0].text.split('\n').length > 1);
  const after = JSON.parse((await S.q('SELECT collected FROM "OmniWaConv" WHERE id = ?', e.id))[0].collected);
  ok('the count is kept on the chat, the education talk is not lost', after.silent.n === 1 && after.edu.key === 'name' && after.edu.awaitTime === false);

  // ---- what the first day showed (2026-12-15)
  await clear();
  const refused = [await chat({ said: "No I'm not interested", asked: 'Or are you interested in another job role?' }), await chat({ said: 'No need to' }), await chat({ said: 'I will send you resume latter' }),
    await chat({ said: 'will give my personal details once I completed the course' }), await chat({ said: 'Naku interest ledu' }), await chat({ said: "please don't message me" })];
  const more = [];
  for (const said of ['Not willing to relocate', 'No.. Sorry', 'Currently no', "Don't send this type of message", 'No sir there is no requirement', 'Please dont respond on this number']) more.push([said, await chat({ said })]);
  const engaged = [];
  for (const said of ['No issues, I can join', "I don't have nmc registration, is it needed", 'Available to join', 'I Have 8 years of experience in IT']) engaged.push([said, await chat({ said })]);
  const offer = await chat({ asked: 'Okay. Do you have any other doubts? Please ask us here.' });
  const both = await chat({ asked: 'May I know your full name?\nDo you have any other doubts? Please ask us here.' });
  const yes = await chat({ said: 'interested' });
  const will = await chat({ said: 'Yes I will attend the interview' });
  await run(base);
  ['not interested', 'no need', 'will send later', 'will give details', 'interest ledu', "don't message"].forEach((w, i) => ok(`left alone: said "${w}"`, got(refused[i]).length === 0, got(refused[i])[0] ? got(refused[i])[0].text : ''));
  for (const [said, c] of more) ok(`left alone: said "${said}"`, got(c).length === 0);
  for (const [said, c] of engaged) ok(`still reminded: said "${said}"`, got(c).length === 1);
  ok('left alone: the AI only offered help with doubts', got(offer).length === 0);
  ok('a real question beside the doubts line is the one repeated', got(both)[0] && got(both)[0].text.includes('May I know your full name?') && !/doubts/.test(got(both)[0].text));
  ok('"interested" and "I will attend" are still reminded', got(yes).length === 1 && got(will).length === 1);

  // the Education talk already had its own reminder at 20 minutes: two more, not three
  await clear();
  const busyOne = await chat({ asked: 'Mee qualification emiti?', collected: { edu: { key: 'name', answers: {}, reminded: true } } });
  await msg(busyOne, 'OUT', 'Hello, are you busy right now? Shall we message you later?\nPlease tell us what time suits you, and we will connect with you then.', base - 2.6 * HOUR, 1);
  const seen = [];
  for (const h of [0, 2, 4, 6]) { await run(base + h * HOUR); seen.push(...got(busyOne).map((m) => m.text)); }
  ok('education: after the 20-minute one, two more and no third', seen.length === 2 && /Just a reminder/.test(seen[0]) && /have not heard/.test(seen[1]), `${seen.length}`);

  // ---- did somebody write from Omni-Channel? (its calls are stand-ins here)
  const GI = require('../src/utils/greenStartIntegrations');
  let thread = [];
  GI.signIn = async () => ({ token: 't' });
  GI.readWaMap = async () => ({});
  GI.workspacesOf = async () => [{ id: 'w1', name: 'One' }];
  GI.call = async (method, url) => (url.startsWith('/conversations?') ? { items: [{ id: 'c1', lastMessageAt: new Date(base).toISOString() }] } : { items: thread, total: thread.length });
  const chatNow = { e164: '919000000999', numberId: null };
  thread = [{ direction: 'inbound', createdAt: new Date(base).toISOString() }, { direction: 'outbound', createdAt: new Date(base - 5 * HOUR).toISOString() }];
  ok('Omni-Channel: nothing newer from our side = carry on', (await R.writtenInOmni(chatNow, base - 2 * HOUR)) === false);
  thread = [{ direction: 'outbound', createdAt: new Date(base - HOUR).toISOString() }];
  ok('Omni-Channel: a newer message from our side = leave the chat', (await R.writtenInOmni(chatNow, base - 2 * HOUR)) === true);
  GI.signIn = async () => { throw new Error('down'); };
  ok('Omni-Channel cannot be asked = nothing is sent', (await R.writtenInOmni(chatNow, base - 2 * HOUR)) === true);

  console.log(`\n${total - failed} passed, ${failed} failed`);
  await prisma.$disconnect();
  for (const f of [COPY, `${COPY}-wal`, `${COPY}-shm`]) { try { fs.unlinkSync(f); } catch { /* not there */ } }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
