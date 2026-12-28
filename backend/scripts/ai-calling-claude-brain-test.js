#!/usr/bin/env node
/**
 * AI CALLING THINKS WITH CLAUDE + THE CLAUDE USE REPORT (founder 2026-12-26: "AI calling should use Claude as its brain too, replying the way Indians talk in Telugu, Hindi and
 * English; report in the AI Calling administration how much Claude uses for AI calling and for the Omni-Channel agent, who used how much, which recruiter used it most;
 * if it is too much I will raise the limit a little above what it uses").
 *
 *   - utils/aiAgent.js   purpose 'calling': its own model ("AI Calling model", default Haiku 5.5) and weekly token limit; Test asks that model too
 *   - utils/ai.js        claudeBlocker('calling'): key / credits / the call limit / the all-Claude limit; claudeInfo('calling')
 *   - calling/brain.js   Claude FIRST, then the OpenAI key, then the script; masks the candidate's words; one AI call log row per answer under the recruiter who started the
 *                        call (tokens, speed, failures); a refused key / unknown model rests 60 s; a slow answer is given up
 *   - utils/mktb/gov.js  withOwner (Omni bot answers logged under the chat's recruiter, never counted against that login's own AI credits), claudeReport (who, where, day by day,
 *                        speed, limits, expected week end, the limit to set)
 *   - routes/aiCalling.js GET /admin/claude-usage; the AI Calling admin page shows it
 * SANDBOX ONLY: a COPY of the sandbox database, in this process; the only network use is a stand-in "Anthropic" server on 127.0.0.1.
 *   TEST_SOURCE_DB=<path to a current-schema sandbox.db> node scripts/ai-calling-claude-brain-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { DatabaseSync } = require('node:sqlite');

const SOURCE = process.env.TEST_SOURCE_DB || path.resolve(__dirname, '..', 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-call-claude-${process.pid}.db`).split(path.sep).join('/');
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY}'`);
src.close();
const putCardDirect = (values, extra = {}) => {
  const db = new DatabaseSync(COPY);
  db.exec('DELETE FROM "Integration" WHERE "id" = \'ai-claude\'');
  db.prepare('INSERT INTO "Integration" ("id","enabled","connected","state","values","updatedAt") VALUES (?,?,?,?,?,?)')
    .run('ai-claude', extra.enabled === 0 ? 0 : 1, 1, 'Connected', JSON.stringify({ 'Anthropic API key': 'sk-ant-test-not-real', Model: 'claude-opus-5', ...values }), Date.now());
  db.close();
};
{
  const db = new DatabaseSync(COPY);
  db.exec('DROP TABLE IF EXISTS "AiCallLog"');
  db.exec(`CREATE TABLE "AiCallLog" ("id" TEXT PRIMARY KEY, "at" TEXT NOT NULL, "userId" TEXT, "userName" TEXT, "role" TEXT, "purpose" TEXT,
    "path" TEXT, "channel" TEXT, "provider" TEXT, "model" TEXT, "inChars" INTEGER, "outChars" INTEGER, "masked" INTEGER, "maskedKinds" TEXT,
    "ms" INTEGER, "outcome" TEXT, "error" TEXT, "inTokens" INTEGER, "outTokens" INTEGER)`);
  db.close();
  putCardDirect({});
}

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 900)}` : ''}`); } };
const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', 'src', rel), 'utf8');
const front = (rel) => fs.readFileSync(path.resolve(__dirname, '..', '..', 'frontend', 'src', rel), 'utf8');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

(async () => {
  // ---- the stand-in Anthropic server ------------------------------------------------------------------------------------------------
  const KNOWN = new Set(['claude-opus-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
  const seen = []; // every request body
  let mode = 'ok'; // ok | slow | max_tokens | echo
  const answer = (over = {}) => JSON.stringify({
    intent: 'answer', language: 'Telugu', experienceYears: 3, location: 'Warangal', noticeDays: -1, noticeText: '', callbackText: '', callbackAt: '', callbackClear: false,
    question: '', answeredFromFacts: false, declineReason: '', leadIn: 'ఓకే, మూడు ఏళ్ళు, బాగుంది.', ...over,
  });
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      let j = {};
      try { j = JSON.parse(body); } catch { j = {}; }
      seen.push(j);
      res.setHeader('content-type', 'application/json');
      if (!KNOWN.has(j.model)) { res.statusCode = 404; res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: `model: ${j.model}` } })); return; }
      const isCall = !!(j.output_config && j.output_config.format); // a brain question (structured), not a Test ping
      if (!isCall) { res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: j.model, stop_reason: 'end_turn', content: [{ type: 'text', text: 'ready' }], usage: { input_tokens: 10, output_tokens: 1 } })); return; }
      if (mode === 'slow') await sleep(1600);
      let text = answer();
      const asked = JSON.stringify(j.messages || []);
      if (mode === 'echo') { const m = /\[PHONE_\d+\]/.exec(asked); text = answer({ intent: 'later', callbackText: m ? `call me on ${m[0]}` : 'none', leadIn: '' }); }
      res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: j.model, stop_reason: mode === 'max_tokens' ? 'max_tokens' : 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 2000, output_tokens: 120 } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    TEAMLINK_SANDBOX: '1', TEST_MODE: '1', TEST_ALLOW_AI: '1', AI_PROVIDER: 'ollama', DATABASE_URL: `file:${COPY}`, AI_CALL_BRAIN_MS: '800',
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`,
  });
  delete process.env.AI_ASSISTANT_CLAUDE; delete process.env.AI_CALL_BRAIN; delete process.env.AI_CALL_BRAIN_MODEL;
  const gov = require('../src/utils/mktb/gov');
  const AI = require('../src/utils/ai');
  const A = require('../src/utils/aiAgent');
  const S = require('../src/utils/mktb/store');
  const IS = require('../src/utils/integrationStore');
  const brain = require('../src/calling/brain');
  const CALLING = gov.CALLING_PURPOSE;

  const putCard = async (values, extra = {}) => {
    await S.x('DELETE FROM "Integration" WHERE "id" = ?', 'ai-claude');
    await S.x('INSERT INTO "Integration" ("id","enabled","connected","state","values","updatedAt") VALUES (?,?,?,?,?,?)', 'ai-claude', extra.enabled === 0 ? 0 : 1, 1, 'Connected', JSON.stringify({ 'Anthropic API key': 'sk-ant-test-not-real', Model: 'claude-opus-5', ...values }), Date.now());
    await IS.readConfig('ai-claude').catch(() => {});
  };
  const clear = () => S.x('DELETE FROM "AiCallLog"');
  let seq = 0;
  const add = async ({ minutesAgo = 5, at = null, purpose, provider = 'claude', model = 'claude-haiku-5-5', outcome = 'ok', error = null, i = 100, o = 10, ms = 800, userId = null, userName = 'system', role = null, path: p = null }) => {
    seq += 1;
    await S.x('INSERT INTO "AiCallLog" ("id","at","userId","userName","role","purpose","path","provider","model","outcome","error","inTokens","outTokens","ms") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      `r${seq}`, at || new Date(Date.now() - minutesAgo * 60000).toISOString(), userId, userName, role, purpose, p, provider, model, outcome, error, provider === 'claude' ? i : null, provider === 'claude' ? o : null, ms);
  };
  const lastRow = async () => { await sleep(120); return (await S.q('SELECT * FROM "AiCallLog" ORDER BY "at" DESC, "id" DESC LIMIT 1'))[0]; }; // the brain writes its log row without making the call wait
  const dlg = (who = { callId: 'call-1', userId: 'u-asha', userName: 'Asha Reddy', role: 'RECRUITER' }) => ({
    purpose: 'Screening', language: 'Telugu', who,
    data: { jobTitle: 'Java Developer', location: 'Hyderabad', salary: '6 to 8 LPA' }, fields: {}, knowledge: [],
    st: { transcript: [{ who: 'assistant', text: 'మీకు ఎన్ని ఏళ్ళ ఎక్స్పీరియన్స్ ఉంది?' }], lastAsk: 'How many years of experience do you have?' },
  });

  // ===== A. the Claude card: the "calling" purpose ======================================================================================
  const c0 = await A.agentConfig('calling');
  check('1 agentConfig("calling"): configured, the default model is Haiku 5.5, no call limit', c0.configured === true && c0.model === 'claude-haiku-5-5' && c0.callingTokenLimit === 0 && c0.reserved !== true, c0);
  const cAsk = await A.agentConfig('assistant');
  const cNone = await A.agentConfig();
  check('2 the Assistant keeps its own model; a caller with no purpose is still refused, and the refusal now names the phone-call brain', cAsk.model === 'claude-opus-5' && cNone.reserved === true && /phone-call brain/.test(cNone.reason), { cAsk: cAsk.model, cNone });
  await putCard({ 'AI Calling model': 'claude-sonnet-5-5', 'Weekly token limit (AI Calling)': '1500000' });
  const c1 = await A.agentConfig('calling');
  check('3 the card\'s "AI Calling model" and "Weekly token limit (AI Calling)" are read (the limit as a plain number, not a secret)', c1.model === 'claude-sonnet-5-5' && c1.callingTokenLimit === 1500000 && IS.isSecretField('ai-claude', 'Weekly token limit (AI Calling)') === false && IS.isSecretField('ai-claude', 'AI Calling model') === false, { c1 });
  const catalog = read('utils/adminCatalog.js');
  check('4 both new boxes are on the Claude card of the Integrations screen, and its text says AI calls use Claude', /\['AI Calling model', 'claude-haiku-5-5'\]/.test(catalog) && /\['Weekly token limit \(AI Calling\)', '0'\]/.test(catalog) && /brain of AI phone calls/.test(catalog));
  await putCard({});

  // ===== B. the brain =====================================================================================================================
  A.resetClient(); brain.resetChannel();
  const ch = await brain.channel();
  check('5 channel(): Claude, with Haiku 5.5 (the default model for calls)', ch && ch.kind === 'claude' && ch.model === 'claude-haiku-5-5', ch && { kind: ch.kind, model: ch.model });
  await clear(); seen.length = 0;
  const r1 = await brain.think(dlg(), 'నాకు మూడు ఏళ్ళ ఎక్స్పీరియన్స్ ఉంది');
  check('6 think(): Claude answered - the meaning, the facts and a natural Telugu lead-in come back', r1 && r1.intent === 'answer' && r1.language === 'Telugu' && r1.experienceYears === 3 && r1.location === 'Warangal' && /ఓకే/.test(r1.leadIn), r1);
  check('7 the request went to the Haiku model with the structured-output schema, "thinking" off and the Telugu / Hindi / English style rules in the system text', seen.length === 1 && seen[0].model === 'claude-haiku-5-5' && seen[0].output_config && seen[0].output_config.format && seen[0].thinking && seen[0].thinking.type === 'disabled' && /మీరు/.test(seen[0].system) && /आप/.test(seen[0].system) && /SPOKEN/.test(seen[0].system), { model: seen[0] && seen[0].model });
  const row1 = await lastRow();
  check('8 ONE log row: purpose "AI Calling (phone brain)", under the recruiter who started the call, the call in the path, Claude\'s own token counts, the speed', row1 && row1.purpose === 'AI Calling (phone brain)' && row1.userId === 'u-asha' && row1.userName === 'Asha Reddy' && row1.role === 'RECRUITER' && row1.path === 'ai-call:call-1' && row1.provider === 'claude' && row1.model === 'claude-haiku-5-5' && row1.inTokens === 2000 && row1.outTokens === 120 && row1.outcome === 'ok' && row1.ms >= 0, row1);
  await brain.think(dlg(null), 'ok');
  const row2 = await lastRow();
  check('9 a call nobody started (automatic) is logged as "Automatic call" with no login', row2.userName === 'Automatic call' && row2.userId === null && row2.path === 'ai-call', row2);

  // masking
  mode = 'echo'; seen.length = 0; await clear();
  const r3 = await brain.think(dlg(), 'sure, call me later on 9876543210 please');
  const sentText = JSON.stringify(seen[0].messages) + seen[0].system;
  check('10 the candidate\'s phone number never leaves the server (the model saw [PHONE_1]) and comes back in the answer', !/9876543210/.test(sentText) && /\[PHONE_1\]/.test(sentText) && r3 && /9876543210/.test(r3.callbackText), { callbackText: r3 && r3.callbackText });
  const row3 = await lastRow();
  check('11 the log row says how many values were masked (never the text itself)', row3.masked === 1 && row3.maskedKinds === 'PHONE', row3);
  mode = 'ok';

  // model choice
  await putCard({ 'AI Calling model': 'claude-sonnet-5-5' });
  A.resetClient(); brain.resetChannel(); seen.length = 0;
  await brain.think(dlg(), 'ok');
  check('12 "AI Calling model" on the card picks the model for calls', seen[0] && seen[0].model === 'claude-sonnet-5-5', seen[0] && seen[0].model);
  process.env.AI_CALL_BRAIN_MODEL = 'claude-opus-5'; seen.length = 0;
  await brain.think(dlg(), 'ok');
  check('13 AI_CALL_BRAIN_MODEL on the server beats the card', seen[0] && seen[0].model === 'claude-opus-5', seen[0] && seen[0].model);
  delete process.env.AI_CALL_BRAIN_MODEL;
  await putCard({}); A.resetClient(); brain.resetChannel();

  // an unusable answer still used tokens
  mode = 'max_tokens'; await clear();
  const r4 = await brain.think(dlg(), 'ok');
  const row4 = await lastRow();
  check('14 an answer cut off by max_tokens gives nothing (the script goes on) but its tokens are counted: outcome failed, provider claude, tokens kept', r4 === null && row4.outcome === 'failed' && row4.provider === 'claude' && row4.inTokens === 2000 && /cut off/.test(row4.error), row4);
  mode = 'ok';

  // slow: LIMIT is 800 ms in this test, the stand-in needs 1600
  mode = 'slow'; await clear();
  const t0 = Date.now();
  const r5 = await brain.think(dlg(), 'ok');
  const took = Date.now() - t0;
  const row5 = await lastRow();
  check('15 a too-slow answer is given up at the time limit (the call goes on with the script) and logged as failed "too slow" with no tokens', r5 === null && took < 1500 && row5.outcome === 'failed' && /too slow/.test(row5.error) && row5.provider === null && row5.inTokens === null, { took, row5 });
  mode = 'ok';

  // refused model: rests
  await putCard({ 'AI Calling model': 'claude-nope-9' });
  A.resetClient(); brain.resetChannel(); await clear(); seen.length = 0;
  const r6 = await brain.think(dlg(), 'ok');
  const row6 = await lastRow();
  check('16 a model Anthropic does not know (404): nothing comes back, the log row names the reason in plain words', r6 === null && row6.outcome === 'failed' && /does not recognise that model id/.test(row6.error), row6);
  const n1 = seen.length;
  const r7 = await brain.think(dlg(), 'again');
  check('17 Claude then rests for a minute: the next answer does not wait for the same refusal (no new request), and channel() is empty', r7 === null && seen.length === n1 && (await brain.channel()) === null, { n1, now: seen.length });
  brain.resetChannel();
  check('18 saving the card (resetChannel) ends the rest', (await brain.channel()) !== null);
  await putCard({}); A.resetClient(); brain.resetChannel();

  // limits
  await putCard({ 'Weekly token limit (AI Calling)': '1000' });
  await clear(); await add({ purpose: CALLING, i: 900, o: 200 }); gov.resetTokenCache();
  const b1 = await AI.claudeBlocker('calling');
  const b2 = await AI.claudeBlocker('assistant');
  check('19 the AI Calling weekly limit used up blocks AI calls only (the Assistant is not blocked)', b1 && /AI Calling weekly token limit, 1,000, is used up/.test(b1.why) && b2 === null, { b1, b2 });
  check('20 with the limit used up the brain is off (no OpenAI key): channel() is empty and think() gives nothing without any request', (await brain.channel()) === null && (await brain.think(dlg(), 'ok')) === null);
  await putCard({ 'Weekly token limit (all Claude use)': '1000' }); await clear(); await add({ purpose: 'AI Assistant (Ask)', i: 1500, o: 0 }); gov.resetTokenCache();
  const b3 = await AI.claudeBlocker('calling');
  check('21 the all-Claude limit blocks AI calls too', b3 && /weekly token limit for Claude/.test(b3.why), b3);
  const info = await AI.claudeInfo('calling');
  check('22 claudeInfo("calling") says so and carries the numbers for the screen', info.ready === false && info.model === 'claude-haiku-5-5' && info.tokensUsed === 1500 && info.callingTokensUsed === 0 && info.tokenLimit === 1000, info);

  // OpenAI as the backup
  const O = require('../src/utils/openaiCalling');
  const origConfigured = O.configured;
  O.configured = async () => true;
  const chB = await brain.channel();
  check('23 Claude blocked and an OpenAI key saved: OpenAI is the backup brain', chB && chB.kind === 'openai', chB && chB.kind);
  await putCard({}); A.resetClient(); brain.resetChannel(); gov.resetTokenCache();
  const chC = await brain.channel();
  check('24 Claude ready: Claude goes first even when an OpenAI key is saved', chC && chC.kind === 'claude', chC && chC.kind);
  O.configured = origConfigured;
  process.env.AI_CALL_BRAIN = 'off';
  check('25 AI_CALL_BRAIN=off still switches the brain off', (await brain.channel()) === null && (await brain.available()) === false);
  delete process.env.AI_CALL_BRAIN;
  await putCard({}, { enabled: 0 }); A.resetClient(); brain.resetChannel();
  check('26 the Claude card switched off: no Claude brain', (await brain.channel()) === null);
  await putCard({}); A.resetClient(); brain.resetChannel();

  // the call brings its owner to the brain
  const D = require('../src/calling/dialogue');
  const P = require('../src/calling/scripts').PURPOSES[0];
  const dd = new D.Dialogue({ purpose: typeof P === 'string' ? P : P.key, language: 'English', data: {}, fields: {}, who: { callId: 'c9', userId: 'u1', userName: 'Ravi' } });
  check('27 the dialogue keeps who the call belongs to; the web-talk builder passes it (Brain.whoFromCall)', dd.who && dd.who.userName === 'Ravi' && /who: brain \? await Brain\.whoFromCall\(row\)/.test(read('calling/webTalk.js')));
  const w = await brain.whoFromCall({ id: 'cX', initiatedById: 'nobody', initiatedByName: 'Neha', initiatedVia: 'sip' });
  check('28 whoFromCall: the recruiter who started the call (a login that cannot be found only has no role)', w && w.callId === 'cX' && w.userName === 'Neha' && w.userId === 'nobody' && w.role === null && w.via === 'sip', w);

  // ===== C. Test button =======================================================================================================================
  A.resetClient(); seen.length = 0;
  const t1 = await A.testConnection();
  check('29 Test asks the Assistant model, the Omni bot model and the AI Calling model (3 tiny calls) and all answered', t1.ok && t1.omni && t1.omni.ok && t1.calling && t1.calling.ok && t1.calling.model === 'claude-haiku-5-5' && seen.map((x) => x.model).join() === 'claude-opus-5,claude-sonnet-5-5,claude-haiku-5-5', { seen: seen.map((x) => x.model), t1 });
  check('30 the sentence names the AI Calling model', /answered; the Omni bot model claude-sonnet-5-5 answered too; the AI Calling model claude-haiku-5-5 answered too$/.test(A.testSummary(t1)), A.testSummary(t1));
  await putCard({ 'AI Calling model': 'claude-nope-9', 'Omni bot model': 'claude-opus-5' }); A.resetClient(); seen.length = 0;
  const t2 = await A.testConnection();
  const s2 = A.testSummary(t2);
  check('31 a wrong AI Calling model: Test still passes for the Assistant but says Failed and names the box; a model two boxes share is asked once', t2.ok && t2.calling && t2.calling.ok === false && /Failed — the AI Calling model claude-nope-9 did not answer/.test(s2) && /"AI Calling model" box/.test(s2) && seen.length === 2, { s2, n: seen.length });
  await putCard({}); A.resetClient(); brain.resetChannel();

  // ===== D. the Omni bot under the recruiter ================================================================================================
  const og = await gov.withOwner({ id: 'u-ravi', name: 'Ravi Kumar', role: 'RECRUITER' }, async () => gov.context({ surface: 'omni' }));
  const og0 = gov.context({ surface: 'omni' });
  const ogReq = await gov.runAs({ id: 'u-admin', name: 'Admin Person', role: 'SUPER_ADMIN' }, async () => gov.withOwner({ id: 'u-ravi', name: 'Ravi Kumar' }, async () => gov.context({ surface: 'omni' })));
  const ogAsk = await gov.withOwner({ id: 'u-ravi', name: 'Ravi Kumar' }, async () => gov.context({ surface: 'assistant' }));
  check('32 inside withOwner the Omni bot\'s answers are logged under the recruiter; with no owner it is "Omni-Channel bot"; a signed-in person wins; other surfaces ignore the owner', og.userId === 'u-ravi' && og.userName === 'Ravi Kumar' && og.role === 'RECRUITER' && og0.userName === 'Omni-Channel bot' && og0.userId === null && ogReq.userName === 'Admin Person' && ogAsk.userName === 'system', { og, og0, ogReq, ogAsk });
  await clear();
  await S.saveSetting('ai.monthlyLimit', '1');
  await add({ purpose: gov.OMNI_PURPOSE, userId: 'u-ravi', userName: 'Ravi Kumar' });
  await add({ purpose: gov.OMNI_PURPOSE, userId: 'u-ravi', userName: 'Ravi Kumar' });
  await add({ purpose: CALLING, userId: 'u-ravi', userName: 'Ravi Kumar' });
  check('33 a recruiter\'s own AI-credit count does not include what the bot and the calls used under his name', (await gov.usedThisMonth('u-ravi')) === 0, await gov.usedThisMonth('u-ravi'));
  let limitErr = null; let botOk = null;
  await gov.withOwner({ id: 'u-ravi', name: 'Ravi Kumar' }, async () => { botOk = await gov.wrap('app-json', async () => 'bot answer', 'sys', [], { surface: 'omni' }); });
  await add({ purpose: 'Messaging', userId: 'u-ravi', userName: 'Ravi Kumar', provider: 'groq' }); // one real question of his own: the limit of 1 is reached
  try { await gov.runAs({ id: 'u-ravi', name: 'Ravi Kumar' }, () => gov.wrap('app', async () => 'x', 'sys', [], {})); } catch (e) { limitErr = e; }
  check('34 the bot is never stopped by that login\'s per-person AI limit, while his own question is', botOk === 'bot answer' && limitErr && limitErr.code === 'AI_LIMIT', { botOk, limitErr: limitErr && limitErr.code });
  await S.saveSetting('ai.monthlyLimit', '0');
  const ag = require('../src/omniwa/agent');
  const ownerA = await ag.ownerOf({ ownerUserId: 'u-x', ownerName: 'Owner X', campaignId: 'c1' });
  await require('../src/omniwa/schema').ensure().catch(() => {});
  await S.x('INSERT OR REPLACE INTO "OmniWaCampaign" ("id","name","senderUserId","senderName","createdAt") VALUES (?,?,?,?,?)', 'camp-1', 'Java drive', 'u-camp', 'Camp Sender', Date.now());
  const ownerB = await ag.ownerOf({ campaignId: 'camp-1' });
  const ownerC = await ag.ownerOf({ campaignId: 'camp-none' });
  const ownerD = await ag.ownerOf({});
  check('35 ownerOf: the chat\'s own recruiter first, else the sender of the campaign that started it, else nobody', ownerA.id === 'u-x' && ownerA.name === 'Owner X' && ownerB.id === 'u-camp' && ownerB.name === 'Camp Sender' && ownerC === null && ownerD === null, { ownerA, ownerB, ownerC, ownerD });
  check('36 omniwa/agent.js runs every turn inside withOwner', /gov'\)\.withOwner\(owner, \(\) => runTurnInner\(row, defaults, now\)\)/.test(read('omniwa/agent.js')));

  // ===== E. the report =========================================================================================================================
  await clear();
  const now = Date.now();
  const first = new Date(gov.weekStartIso()).getTime(); // Monday 00:00 IST of this week
  const mAt = (min) => new Date(Math.max(first + 60000, now - min * 60000)).toISOString(); // inside this week even early on a Monday
  // AI calls: Asha 3 phone calls (6 answers), Ravi 1 phone call (2 answers), one automatic call (1 answer); ms 100..800 for the speed check
  const A_ = { userId: 'u-asha', userName: 'Asha Reddy', role: 'RECRUITER' }; const R_ = { userId: 'u-ravi', userName: 'Ravi Kumar', role: 'TL' };
  for (let k = 0; k < 6; k += 1) await add({ at: mAt(10 + k), purpose: CALLING, ...A_, path: `ai-call:c${(k % 3) + 1}`, i: 2000, o: 100, ms: 100 * (k + 1) });
  for (let k = 0; k < 2; k += 1) await add({ at: mAt(20 + k), purpose: CALLING, ...R_, path: 'ai-call:c4', i: 2000, o: 100, ms: 700 + k * 100 });
  await add({ at: mAt(30), purpose: CALLING, userName: 'Automatic call', path: 'ai-call:c5', i: 2000, o: 100, ms: 300 });
  await add({ at: mAt(31), purpose: CALLING, provider: null, outcome: 'failed', error: 'the brain was too slow (over 2500 ms)', ...A_, path: 'ai-call:c1', ms: 2500 });
  await add({ at: mAt(32), purpose: CALLING, provider: null, outcome: 'failed', error: 'Anthropic API error 529 — Overloaded', ...A_, path: 'ai-call:c1', ms: 400 });
  // Omni bot: 4 answers under Asha's chats, 6 under the bot itself, 3 by the backup; Assistant (Ravi, two spellings of the purpose), Agent (Asha)
  for (let k = 0; k < 4; k += 1) await add({ at: mAt(40 + k), purpose: gov.OMNI_PURPOSE, model: 'claude-sonnet-5-5', ...A_, i: 2200, o: 140, ms: 1500 });
  for (let k = 0; k < 6; k += 1) await add({ at: mAt(50 + k), purpose: gov.OMNI_PURPOSE, model: 'claude-sonnet-5-5', userName: 'Omni-Channel bot', i: 2200, o: 140, ms: 1700 });
  for (let k = 0; k < 3; k += 1) await add({ at: mAt(60 + k), purpose: gov.OMNI_PURPOSE, provider: 'groq', model: 'llama', userName: 'Omni-Channel bot', error: 'Claude did not answer (x); the backup model answered' });
  await add({ at: mAt(70), purpose: 'AI Assistant (Ask)', model: 'claude-opus-5', ...R_, i: 3000, o: 400, ms: 2400 });
  await add({ at: mAt(71), purpose: 'AI Assistant', model: 'claude-opus-5', ...R_, i: 3000, o: 400, ms: 2600 });
  await add({ at: mAt(72), purpose: 'AI Agent (Do)', model: 'claude-opus-5', ...A_, i: 1000, o: 100, ms: 1300 });
  // last week
  const prevAt = new Date(first - 3 * 864e5).toISOString(); // last Friday, 00:00 IST
  await add({ at: prevAt, purpose: CALLING, ...A_, path: 'ai-call:old', i: 5000, o: 500 });
  await putCard({ 'Weekly token limit (all Claude use)': '1000000', 'Weekly token limit (Omni bot)': '30000', 'Weekly token limit (AI Calling)': '15000' });
  const rep = await gov.claudeReport({});
  const f = Object.fromEntries(rep.features.map((x) => [x.key, x]));
  check('37 the report: five lines in a fixed order, this week (Monday to Sunday, Indian time), and 8 weeks to pick from', rep.features.map((x) => x.key).join() === 'calling,omni,ask,do,other' && rep.period.current === true && rep.period.from === gov.weekStartIso() && rep.period.daysInPeriod === 7 && rep.weekOptions.length === 8 && /\(this week\)/.test(rep.weekOptions[0].label) && rep.weekOptions[0].week === rep.period.week, { keys: rep.features.map((x) => x.key), period: rep.period, weeks: rep.weekOptions });
  check('38 AI calls: 9 answers, 18,900 tokens, 6 phone calls (c1..c5 and Ravi\'s c4 = 5 distinct), 2 that gave nothing, one of them too slow', f.calling.calls === 9 && f.calling.tokens === 9 * 2100 && f.calling.phoneCalls === 5 && f.calling.failed === 2 && f.calling.tooSlow === 1 && f.calling.models.join() === 'claude-haiku-5-5', f.calling);
  check('39 Omni bot: 10 Claude answers, 3 answered by the backup instead', f.omni.calls === 10 && f.omni.tokens === 10 * 2340 && f.omni.backup === 3, f.omni);
  check('40 Assistant (both spellings of its purpose) and Agent', f.ask.calls === 2 && f.ask.tokens === 6800 && f.do.calls === 1 && f.do.tokens === 1100 && f.other.calls === 0, { ask: f.ask, do: f.do });
  check('41 speed of the AI call answers from the logged times (typical = middle, slowest 10% = the top)', f.calling.p50Ms !== null && f.calling.p90Ms >= f.calling.p50Ms && f.calling.avgMs > 0 && f.omni.p50Ms >= 1500, { p50: f.calling.p50Ms, p90: f.calling.p90Ms, avg: f.calling.avgMs });
  const sumTokens = f.calling.tokens + f.omni.tokens + f.ask.tokens + f.do.tokens;
  check('42 the total is the sum of the lines', rep.total.tokens === sumTokens && rep.total.calls === 22, { total: rep.total, want: sumTokens });
  const pp = Object.fromEntries(rep.people.map((x) => [x.userName, x]));
  check('43 people, most tokens first: Asha (calls + her Omni chats + the Agent), Ravi (calls + the Assistant), the bot itself, the automatic calls', rep.people.map((x) => x.userName).join() === 'Omni-Channel bot,Asha Reddy,Ravi Kumar,Automatic call'
    || rep.people.map((x) => x.userName).join() === 'Asha Reddy,Omni-Channel bot,Ravi Kumar,Automatic call', rep.people.map((x) => `${x.userName}:${x.tokens}`));
  check('44 Asha: her phone calls (3), her AI-call tokens, her Omni chats and the Agent; her share of all tokens is right', pp['Asha Reddy'].phoneCalls === 3 && pp['Asha Reddy'].features.calling.tokens === 6 * 2100 && pp['Asha Reddy'].features.omni.calls === 4 && pp['Asha Reddy'].features.do.calls === 1 && pp['Asha Reddy'].role === 'RECRUITER'
    && Math.abs(pp['Asha Reddy'].sharePct - Math.round((pp['Asha Reddy'].tokens / sumTokens) * 1000) / 10) < 0.01, pp['Asha Reddy']);
  check('45 Ravi: 1 phone call, the Assistant twice; the automatic call has no login', pp['Ravi Kumar'].phoneCalls === 1 && pp['Ravi Kumar'].features.ask.calls === 2 && pp['Automatic call'].userId === null && pp['Automatic call'].features.calling.calls === 1, { ravi: pp['Ravi Kumar'], auto: pp['Automatic call'] });
  check('46 days: today\'s row holds the same total, split by line', rep.days.length >= 1 && rep.days.reduce((n, d) => n + d.tokens, 0) === sumTokens && rep.days.every((d) => /^\d{4}-\d\d-\d\d$/.test(d.day)), rep.days.map((d) => `${d.day}:${d.tokens}`));
  check('47 limits (this week only): used and percent per limit, from the same numbers', rep.limits.total.limit === 1000000 && rep.limits.total.used === sumTokens && rep.limits.omni.limit === 30000 && rep.limits.omni.used === f.omni.tokens && rep.limits.omni.pct === Math.round((f.omni.tokens / 30000) * 1000) / 10 && rep.limits.calling.limit === 15000 && rep.limits.calling.pct > 100, rep.limits);
  const stepOf = (n) => (n >= 10e6 ? 1e6 : n >= 1e6 ? 5e5 : 1e5);
  const want = Math.max(f.calling.projectedTokens, f.calling.lastWeekTokens) * 1.2;
  check('48 expected week end = tokens so far spread over the whole week; the limit to set = the higher of that and what last week really used, + 20%, rounded up to a round number', f.calling.projectedTokens === Math.round((f.calling.tokens / rep.period.daysElapsed) * 7) && f.calling.lastWeekTokens === 5500 && rep.total.lastWeekTokens === 5500 && f.calling.suggestedLimit >= want && f.calling.suggestedLimit - want < stepOf(want) && f.calling.suggestedLimit % stepOf(want) === 0 && rep.headroomPercent === 20, { calling: f.calling, want });
  check('49 nothing used = no suggestion', f.other.suggestedLimit === null && f.other.tokens === 0);
  check('50 a Claude answer from the first days of the week carries a plain "rough guess" note only while fewer than 3 days have passed', (rep.period.daysElapsed < 3) === (typeof rep.projectionNote === 'string'), { d: rep.period.daysElapsed, note: rep.projectionNote });
  const lastWeekDay = prevAt.slice(0, 10); // a day inside last week
  const rep2 = await gov.claudeReport({ week: lastWeekDay });
  const f2 = Object.fromEntries(rep2.features.map((x) => [x.key, x]));
  check('51 last week: only its rows, no limits block, "expected" = what was used', rep2.period.current === false && rep2.limits === null && f2.calling.calls === 1 && f2.calling.tokens === 5500 && f2.omni.calls === 0 && f2.calling.projectedTokens === 5500 && rep2.total.tokens === 5500, { period: rep2.period, calling: f2.calling });
  const rep3 = await gov.claudeReport({ week: 'garbage' });
  const rep4 = await gov.claudeReport({ week: '2999-01-05' });
  check('52 an invalid or future week falls back to this week', rep3.period.current === true && rep4.period.current === true);
  const prices = require('../src/utils/claudePrices');
  const cost = prices.costUsd('claude-haiku-5-5', 9 * 2000, 9 * 100) + prices.costUsd('claude-sonnet-5-5', 10 * 2200, 10 * 140) + 2 * prices.costUsd('claude-opus-5', 3000, 400) + prices.costUsd('claude-opus-5', 1000, 100);
  check('53 the estimated cost is added up per model from the published prices (Haiku is far cheaper than Sonnet)', Math.abs(rep.total.estUsd - cost) < 0.011 && f.calling.estUsd < f.omni.estUsd, { got: rep.total.estUsd, want: cost, calling: f.calling.estUsd, omni: f.omni.estUsd });

  // ===== E2. the limits are WEEKLY: Monday 00:00 IST to the next Monday 00:00 IST (founder 2026-12-28: "its not monthly, its weekly") ==============
  check('W1 weekStartIso: Monday 11:00 IST, Sunday 23:59 IST and Monday 00:00 IST sharp fall in the right Indian week', gov.weekStartIso(new Date('2026-12-28T05:30:00Z')) === '2026-12-27T18:30:00.000Z' && gov.weekStartIso(new Date('2026-12-27T18:29:00Z')) === '2026-12-20T18:30:00.000Z' && gov.weekStartIso(new Date('2026-12-27T18:30:00Z')) === '2026-12-27T18:30:00.000Z');
  await clear();
  const wFirst = new Date(gov.weekStartIso()).getTime();
  await add({ at: new Date(wFirst - 3600e3).toISOString(), purpose: CALLING, ...A_, path: 'ai-call:w-old', i: 5000, o: 0 }); // last Sunday 23:30 IST: last week
  await add({ at: new Date(wFirst + 60e3).toISOString(), purpose: CALLING, ...A_, path: 'ai-call:w-new', i: 700, o: 0 }); // Monday 00:01 IST: this week
  gov.resetTokenCache();
  const wUsed = await gov.claudeTokens();
  check('W2 the tokens the limits are checked against count only this week (what was used before Monday 00:00 IST is not counted)', wUsed.total === 700 && wUsed.calling === 700 && wUsed.omni === 0, wUsed);
  const wRep = await gov.claudeReport({ week: '2026-12-23' }); // a Wednesday of 21-27 Dec 2026
  check('W3 a picked week is the whole Monday-to-Sunday week that holds the date, in Indian time', wRep.period.week === '2026-12-21' && wRep.period.from === '2026-12-20T18:30:00.000Z' && wRep.period.to === '2026-12-27T18:30:00.000Z' && wRep.period.current === false && /21 Dec/.test(wRep.period.label) && /27 Dec 2026/.test(wRep.period.label), wRep.period);
  check('W4 the picker lists 8 weeks, newest first, every one starting on a Monday', wRep.weekOptions.length === 8 && wRep.weekOptions.every((w) => new Date(`${w.week}T00:00:00Z`).getUTCDay() === 1) && wRep.weekOptions[0].week > wRep.weekOptions[7].week, wRep.weekOptions.map((w) => w.week));
  check('W5 the three limit boxes on the card are weekly everywhere: card, messages, report and the other screens', !/onthly token limit/.test(read('utils/adminCatalog.js') + read('utils/aiAgent.js') + read('utils/ai.js') + read('utils/integrationStore.js') + read('utils/mktb/gov.js')) && !/onthly token limit/.test(front('components/aicalling/AiClaudeUse.jsx') + front('components/mktb/AiGovernance.jsx') + front('components/omni/pages/WaAiSettingsPage.jsx')) && /Used this week/.test(front('components/omni/pages/WaAiSettingsPage.jsx')));

  // ===== F. the route and the screen ===========================================================================================================
  const router = require('../src/routes/aiCalling');
  const find = (stack) => { for (const l of stack) { if (l.route && l.route.path === '/claude-usage') return l.route; if (l.handle && l.handle.stack) { const r = find(l.handle.stack); if (r) return r; } } return null; };
  const route = find(router.stack);
  check('54 GET /api/ai-calling/admin/claude-usage exists behind the Integrations "view" permission', !!route && route.stack.length >= 2 && /requirePerm\(null, 'administration', 'Integrations', 'view'\), async \(req, res\) => \{\s*try \{\s*const report = await require\('\.\.\/utils\/mktb\/gov'\)\.claudeReport/.test(read('routes/aiCalling.js')));
  let payload = null; let code = 200;
  await route.stack[route.stack.length - 1].handle({ query: {} }, { json: (b) => { payload = b; }, status(c) { code = c; return this; } });
  check('55 the route answers with the report, the Claude status for calls, and whether the OpenAI backup / the switch-off apply', code === 200 && payload && payload.features.length === 5 && payload.status && payload.status.surface === 'calling' && typeof payload.openaiBackup === 'boolean' && payload.brainOff === false, payload && Object.keys(payload));
  const ui = front('components/aicalling/AiClaudeUse.jsx');
  const admin = front('components/aicalling/AiCallingAdmin.jsx');
  check('56 the AI Calling administration shows the report (before the OpenAI backup box) and the box reads the new route', /import AiClaudeUse from '\.\/AiClaudeUse\.jsx';/.test(admin) && /<AiClaudeUse \/>\s*<AiBrainOpenAI \/>/.test(admin) && /ai-calling\/admin\/claude-usage/.test(ui));
  check('57 the box shows where Claude is used, who used it, day by day, the limits and the limit to set', /Where Claude is used/.test(ui) && /Who used Claude/.test(ui) && /Day by day/.test(ui) && /Weekly token limit/.test(ui) && /Limit to set|limit to set/.test(ui) && /data\.headroomPercent/.test(ui));
  check('58 the OpenAI box says it is now the backup, not the main brain', /Backup AI brain: OpenAI key/.test(front('components/aicalling/AiBrainOpenAI.jsx')) && !/exactly as before/.test(front('components/aicalling/AiBrainOpenAI.jsx')));

  // the old behaviour that must not change
  const refused = await A.agentConfig('bill');
  check('59 other features (bill reading, the AI meeting ...) are still refused the key', refused.reserved === true && refused.configured === false);

  server.close();
  try { fs.unlinkSync(COPY); } catch { /* the temp copy */ }
  console.log(`\n${total - failed}/${total} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('TEST CRASHED:', e); process.exit(2); });
