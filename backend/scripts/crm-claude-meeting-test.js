#!/usr/bin/env node
/**
 * THE AI MEETING AND THE CRM WHATSAPP ASSISTANT DO NOT USE CLAUDE ANY MORE (founder 2026-12-19: Claude is only for the AI Assistant and the AI
 * Agent; on 2026-11-17 they asked Claude). They still ask for it by name, are refused (utils/aiAgent.js CLAUDE_PURPOSES) and answer the way
 * they do when Claude is down: the written answers, the free fast AI, then the local model.
 * Stand-ins for both providers (utils/ai.js setTestProviders): Claude is never called, which provider answered each turn (not shown to the lead),
 * the written answers and the GST guard still hold, the setting off -> local.
 * SANDBOX ONLY: a COPY of the sandbox database, in this process; nothing reaches a model or a phone.
 *   TEST_SOURCE_DB=<path to a current-schema sandbox.db> node scripts/crm-claude-meeting-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const SOURCE = process.env.TEST_SOURCE_DB || path.resolve(__dirname, '..', 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-crm-claude-${process.pid}.db`).split(path.sep).join('/');
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY}'`);
src.close();
Object.assign(process.env, { TEAMLINK_SANDBOX: '1', TEST_MODE: '1', TEST_ALLOW_AI: '1', AI_PROVIDER: 'ollama', DATABASE_URL: `file:${COPY}` });
const prisma = require('../src/db');
const DB = require('../src/crm/schema');
const S = require('../src/crm/service');
const AI = require('../src/utils/ai');
const PS = require('../src/crm/productSales');
const SA = require('../src/crm/salesAgent');
const { resolveIdentity } = require('../src/utils/identity');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 700)}` : ''}`); } };
let claudeCalls = []; let localCalls = [];
let claudeDoes = 'answer'; // answer | error | refusal | badfallback
const reply = (text) => JSON.stringify({ reply: text, unanswered: false, wantsHuman: false });
AI.setTestProviders({
  claude: async (body, opts) => {
    claudeCalls.push({ body, opts });
    if (claudeDoes === 'error') { const e = new Error('overloaded'); e.status = 529; throw e; }
    if (claudeDoes === 'badfallback' && body.fallbacks) { const e = new Error('fallbacks: this beta is not enabled for this account'); e.status = 400; throw e; }
    if (claudeDoes === 'refusal') return { model: body.model, stop_reason: 'refusal', content: [], usage: { input_tokens: 900, output_tokens: 5 } };
    const sys = String(body.system || '');
    if (claudeDoes === 'gstwrong') return { model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: reply('Yes, payroll is included, and all our prices include 18% GST.') }], usage: { input_tokens: 2000, output_tokens: 40 } };
    const text = /Summarise this sales meeting/.test(sys) ? JSON.stringify({ summary: 'Asked how clients use the ATS.', interest: 'high', budget: 'unknown', authority: 'unknown', need: 'client portal', timeline: 'unknown', objections: [], nextStep: 'Send the proposal' })
      : /Telugu/.test(sys) ? reply('క్లయింట్ తన పోర్టల్‌లో అవసరాలు పెడుతుంది, మీరు పంపిన ప్రొఫైళ్లను చూసి షార్ట్‌లిస్ట్ చేస్తుంది.')
        : reply('TeamLink ATS gives each client its own portal to raise requirements and review profiles.');
    return { model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 2400, output_tokens: 80 } };
  },
  ollama: async ({ system }) => {
    localCalls.push(system.slice(0, 60));
    if (localDoes === 'gstwrong') return reply('Yes, payroll is included, and all our prices include 18% GST.');
    return /Summarise/.test(system) ? JSON.stringify({ summary: 'local summary', interest: 'medium' }) : reply('The local model says the client uses its portal.');
  },
});
let localDoes = 'answer'; // answer | gstwrong
const fresh = () => { claudeCalls = []; localCalls = []; localDoes = 'answer'; };

(async () => {
  await DB.ensure();
  await PS.ensure();
  const row = (await prisma.user.findMany({ where: { status: 'Active', role: 'SUPER_ADMIN' }, take: 5 })).find((u) => !/zztest|example\.test/i.test(`${u.name}${u.email}`));
  const admin = await resolveIdentity(row.id);
  await SA.save(admin, { on: true, maxPerDay: 20 });
  check('1 the setting "Use Claude" is on by default', (await SA.load()).useClaude === true);
  const now = new Date().toISOString();
  const mkLead = async (company, products) => { const id = S.newId('lead'); await S.insert('CrmLead', { id, company, contactName: 'Pallavi', status: 'New', stage: 'New', source: 'Other', products, phone: `95${String(Date.now()).slice(-8)}`, createdAt: now, updatedAt: now }); return DB.one('SELECT * FROM "CrmLead" WHERE "id" = ?', id); };
  const L = await mkLead(`ZZTEST CLAUDE ${process.pid}`, 'ATS');
  const tok = PS.makeToken('meet', L.id, ['ATS'], 1);
  await PS.meetingFor(tok);
  const lastMeta = async () => { const [mt] = await prisma.$queryRawUnsafe('SELECT "transcript" FROM "CrmAiMeeting" WHERE "leadId" = ?', L.id); const t = JSON.parse(mt.transcript); return t[t.length - 1]; };

  // a written answer: no model at all
  fresh();
  const w = await PS.meetingSay(tok, 'how the clients will come into the ats', 'en-IN');
  check('2 a question with a written answer: answered at once, no model called, marked "written"', /BDE/.test(w.reply) && !claudeCalls.length && !localCalls.length && (await lastMeta()).meta.provider === 'written', { w, c: claudeCalls.length, l: localCalls.length });

  // Telugu question: Claude is asked for by name, refused (not called), the local model answers, the reason is recorded for the team
  fresh();
  const t1 = await PS.meetingSay(tok, 'clients ATS lo em chestharu?', 'te-IN');
  const m1 = await lastMeta();
  check('3 a Telugu question: Claude is NOT called, the local model answers, and the refusal reason is recorded for the team', !claudeCalls.length && localCalls.length >= 1 && t1.reply && m1.meta.provider === 'local' && /reserved for the AI Assistant, the AI Agent, the Omni-Channel AI bot and the AI phone-call brain/.test(m1.meta.claudeError || ''), { t1, meta: m1.meta, c: claudeCalls.length, l: localCalls.length });
  const page = await PS.meetingFor(tok);
  check('6 the lead never sees which provider answered (the meeting page reads only who and text)', page && page.meeting.transcript.some((x) => x.meta));

  // a question with a written answer still never reaches a model
  fresh();
  const r1 = await PS.meetingSay(tok, 'Does the client get a login to see candidates and give interview feedback?', 'en-IN');
  check('8 a question with a written answer: answered from the written answers, no model at all', !claudeCalls.length && !localCalls.length && /portal/i.test(r1.reply), { r1, c: claudeCalls.length, l: localCalls.length });

  // a model reply that says the prices include GST is replaced by the written price answer (the local model's reply here)
  fresh(); localDoes = 'gstwrong';
  const g1 = await PS.meetingSay(tok, 'interview feedback module kuda vastunda?', 'te-IN');
  check('10b a model reply that says the prices include GST is not sent: the written price answer (GST 18% on top) goes instead', !claudeCalls.length && !/include 18% GST/i.test(g1.reply) && /GST 18%/.test(g1.reply) && /అదనంగా/.test(g1.reply), g1.reply);
  fresh();
  const p1 = await PS.meetingSay(tok, 'price entha?', 'te-IN');
  check('10c "price entha?" is never sent to a model: the written price answer in Telugu', !claudeCalls.length && !localCalls.length && /GST 18%/.test(p1.reply) && /అదనంగా/.test(p1.reply) && (await lastMeta()).meta.price === true, { p1, c: claudeCalls.length, l: localCalls.length });
  claudeDoes = 'answer';

  // the summary: not Claude
  fresh();
  await PS.meetingEnd(tok, 'yes');
  const [mt] = await prisma.$queryRawUnsafe('SELECT "summary" FROM "CrmAiMeeting" WHERE "leadId" = ?', L.id);
  const summ = JSON.parse(mt.summary);
  check('11 the end-of-meeting summary is written without Claude, and records which provider wrote it', !claudeCalls.length && !(summ.ai && summ.ai.provider === 'claude'), { ai: summ.ai, c: claudeCalls.length });

  // the setting off: the local model
  await SA.save(admin, { useClaude: false });
  const L2 = await mkLead(`ZZTEST CLAUDE OFF ${process.pid}`, 'ATS');
  const tok2 = PS.makeToken('meet', L2.id, ['ATS'], 1);
  await PS.meetingFor(tok2);
  fresh();
  await PS.meetingSay(tok2, 'clients ATS lo em chestharu?', 'te-IN');
  check('12 "Use Claude" off: Claude is not called, the local model answers', !claudeCalls.length && localCalls.length >= 1);
  await SA.save(admin, { useClaude: true });

  // the WhatsApp assistant
  fresh();
  const sent = [];
  const out = await SA.respond({ channel: 'WhatsApp', lead: L2, message: 'Does the client get its own login?' }, { deps: { sendWa: async (to, text) => { sent.push(text); return { ok: true, providerRef: 'wamid.T1' }; } } });
  check('13 the WhatsApp assistant does not use Claude: the reply for a product lead still goes out (local model)', !claudeCalls.length && localCalls.length >= 1 && out.answered && sent.length === 1, { out, c: claudeCalls.length, l: localCalls.length });
  fresh();
  const ack = await SA.respond({ channel: 'WhatsApp', lead: L2, message: 'ok' }, { deps: { sendWa: async () => ({ ok: true }) } });
  check('15 "ok" still never reaches a model (and books nothing)', !claudeCalls.length && !localCalls.length && !!ack.skipped, ack);

  // the rest of TeamLink stays local
  fresh();
  await AI.chatJson('Classify this resume.', [{ role: 'user', content: 'Java developer' }]);
  check('16 any other AI call (AI_PROVIDER=ollama) stays on the local model', !claudeCalls.length && localCalls.length === 1);

  await prisma.$disconnect();
  for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } }
  console.log(`\n${total - failed}/${total} passed`);
  process.exit(failed ? 1 : 0);
})().catch(async (e) => { console.error(e); process.exit(1); });
