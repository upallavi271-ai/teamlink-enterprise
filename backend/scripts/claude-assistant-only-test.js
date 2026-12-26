#!/usr/bin/env node
/**
 * CLAUDE ONLY FOR THE AI ASSISTANT, THE AI AGENT AND THE OMNI-CHANNEL AI BOT (founder 2026-12-19: "not for AI calling, not for anything else"; 2026-12-21: the Omni bot too,
 * token based, Ollama as the backup).
 * Stand-ins for both providers (utils/ai.js setTestProviders): which provider each kind of call goes to, the effort sent, the
 * "no credits" and "model does not take effort" answers, the switch that puts the two back on the local model, and that the key is
 * handed out to no other feature (utils/aiAgent.js agentConfig).
 * SANDBOX ONLY: a COPY of the sandbox database, in this process; nothing reaches a model, a phone or the network.
 *   TEST_SOURCE_DB=<path to a current-schema sandbox.db> node scripts/claude-assistant-only-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const SOURCE = process.env.TEST_SOURCE_DB || path.resolve(__dirname, '..', 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-claude-only-${process.pid}.db`).split(path.sep).join('/');
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY}'`);
src.close();
// the call log as it was BEFORE the token columns (an old table is only added to, never remade): the first use must add them
{
  const old = new DatabaseSync(COPY);
  old.exec('DROP TABLE IF EXISTS "AiCallLog"');
  old.exec(`CREATE TABLE "AiCallLog" ("id" TEXT PRIMARY KEY, "at" TEXT NOT NULL, "userId" TEXT, "userName" TEXT, "role" TEXT, "purpose" TEXT,
    "path" TEXT, "channel" TEXT, "provider" TEXT, "model" TEXT, "inChars" INTEGER, "outChars" INTEGER, "masked" INTEGER, "maskedKinds" TEXT,
    "ms" INTEGER, "outcome" TEXT, "error" TEXT)`);
  old.close();
}
Object.assign(process.env, { TEAMLINK_SANDBOX: '1', TEST_MODE: '1', TEST_ALLOW_AI: '1', AI_PROVIDER: 'ollama', DATABASE_URL: `file:${COPY}` });
delete process.env.AI_ASSISTANT_CLAUDE;
const AI = require('../src/utils/ai');
const agentLib = require('../src/utils/aiAgent');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 700)}` : ''}`); } };

let claudeCalls = []; let localCalls = []; let claudeOpts = [];
let claudeDoes = 'answer'; // answer | nocredit | noeffort | overloaded | timeout | notfound | refusal
const PROVIDERS = {
  claude: async (body, opts) => {
    claudeCalls.push(body); claudeOpts.push(opts || {});
    // the real API: a conversation that ends on the assistant's own turn is refused (22 Dec 2026, 26 Omni bot calls)
    const lastMsg = (body.messages || [])[(body.messages || []).length - 1];
    if (lastMsg && lastMsg.role === 'assistant') { const e = new Error('This model does not support assistant message prefill. The conversation must end with a user message.'); e.status = 400; throw e; }
    if (claudeDoes === 'nocredit') { const e = new Error('Your credit balance is too low to access the Anthropic API.'); e.status = 400; throw e; }
    if (claudeDoes === 'overloaded') { const e = new Error('Overloaded'); e.status = 529; throw e; }
    if (claudeDoes === 'timeout') { const e = new Error('Request timed out.'); e.name = 'APIConnectionTimeoutError'; throw e; }
    if (claudeDoes === 'notfound') { const e = new Error('model: claude-opus-9 not found'); e.status = 404; throw e; }
    if (claudeDoes === 'refusal') return { model: body.model, stop_reason: 'refusal', content: [], usage: { input_tokens: 300, output_tokens: 5 } };
    if (claudeDoes === 'noeffort' && body.output_config) { const e = new Error('output_config.effort: this model does not support the effort setting'); e.status = 400; throw e; }
    const json = /single JSON object/.test(String(body.system || ''));
    return { model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: json ? JSON.stringify({ action: 'clarify', summary: 'from claude' }) : 'Claude says you have 12 casual leaves.' }], usage: { input_tokens: 900, output_tokens: 20 } };
  },
  ollama: async ({ json }) => { localCalls.push(json ? 'json' : 'text'); return json ? JSON.stringify({ action: 'clarify', summary: 'from local' }) : 'The local model says you have 12 casual leaves.'; },
};
AI.setTestProviders(PROVIDERS);
const fresh = () => { claudeCalls = []; localCalls = []; claudeOpts = []; claudeDoes = 'answer'; };
const hist = [{ role: 'user', content: 'How many casual leaves do I have?' }];

(async () => {
  // 1 the Assistant (Ask) goes to Claude, at low effort, and never touches the local model
  fresh();
  const a = await AI.chat('You answer from the facts.', hist, { surface: 'assistant', timeoutMs: 30000 });
  check('1 Assistant: answered by Claude, nothing sent to the local model', /Claude says/.test(a) && claudeCalls.length === 1 && !localCalls.length, { a, c: claudeCalls.length, l: localCalls.length });
  check('2 Assistant: low effort is asked for', claudeCalls[0] && claudeCalls[0].output_config && claudeCalls[0].output_config.effort === 'low', claudeCalls[0] && claudeCalls[0].output_config);

  // 3 the Agent (Do) goes to Claude too (JSON)
  fresh();
  const j = await AI.chatJson('You plan one action.', hist, { surface: 'agent', timeoutMs: 30000 });
  check('3 Agent: planned by Claude, nothing sent to the local model', j.summary === 'from claude' && claudeCalls.length === 1 && !localCalls.length, { j, c: claudeCalls.length, l: localCalls.length });

  // 4 every other call keeps the server's own provider (local)
  fresh();
  const o = await AI.chat('You write a message.', hist, {});
  const oj = await AI.chatJson('You score a resume.', hist, {});
  check('4 any other feature (no surface): the local model, Claude not called', /local model/.test(o) && oj.summary === 'from local' && !claudeCalls.length && localCalls.length === 2, { o, oj, c: claudeCalls.length, l: localCalls });

  // 5 a feature that asks for Claude by name (the AI meeting, the CRM sales assistant) is refused before anything is sent
  fresh();
  let err = null;
  try { await AI.chatJson('You answer a lead.', hist, { provider: 'claude', model: 'claude-opus-5-5', effort: 'low', fallbacks: true, timeoutMs: 20000 }); } catch (e) { err = e; }
  check('5 a feature asking for Claude by name is refused, Claude not called', err instanceof AI.AiError && err.code === 'not_configured' && /reserved for the AI Assistant, the AI Agent, the Omni-Channel AI bot and the AI phone-call brain/.test(err.message) && !claudeCalls.length, { code: err && err.code, msg: err && err.message, c: claudeCalls.length });
  fresh();
  err = null;
  try { await AI.chat('You answer a lead.', hist, { provider: 'claude' }); } catch (e) { err = e; }
  check('6 same for plain text', err instanceof AI.AiError && err.code === 'not_configured' && !claudeCalls.length, { code: err && err.code });

  // 7 no credits left: the call is answered by the local model, no error shown
  fresh(); claudeDoes = 'nocredit';
  const nc = await AI.chat('You answer from the facts.', hist, { surface: 'assistant' });
  check('7 no credits: the Assistant answers with the local model instead of an error', /local model/.test(nc) && claudeCalls.length === 1 && localCalls.length === 1, { nc, c: claudeCalls.length, l: localCalls.length });
  fresh(); claudeDoes = 'nocredit';
  const ncj = await AI.chatJson('You plan one action.', hist, { surface: 'agent' });
  check('8 no credits: the Agent plans with the local model instead of an error', ncj.summary === 'from local' && localCalls.length === 1, { ncj });

  // 9 a model that does not take the effort setting: sent again without it, then not asked again
  fresh(); claudeDoes = 'noeffort';
  const ne = await AI.chat('You answer from the facts.', hist, { surface: 'assistant' });
  check('9 a model without the effort setting still answers (second try without it)', /Claude says/.test(ne) && claudeCalls.length === 2 && !claudeCalls[1].output_config && !localCalls.length, { ne, c: claudeCalls.map((b) => !!b.output_config) });
  fresh(); claudeDoes = 'noeffort';
  await AI.chat('You answer from the facts.', hist, { surface: 'assistant' });
  check('10 ... and the next call does not ask for it again', claudeCalls.length === 1 && !claudeCalls[0].output_config, claudeCalls.map((b) => !!b.output_config));

  // 11 the switch: AI_ASSISTANT_CLAUDE=off puts the two back on the server's own provider
  fresh(); process.env.AI_ASSISTANT_CLAUDE = 'off';
  const off = await AI.chat('You answer from the facts.', hist, { surface: 'assistant' });
  const offj = await AI.chatJson('You plan one action.', hist, { surface: 'agent' });
  check('11 AI_ASSISTANT_CLAUDE=off: both use the local model again', /local model/.test(off) && offj.summary === 'from local' && !claudeCalls.length, { off, offj, c: claudeCalls.length });
  delete process.env.AI_ASSISTANT_CLAUDE;
  check('12 providerFor: assistant and agent -> claude, anything else -> the server\'s own', (await AI.providerFor('assistant')) === 'claude' && (await AI.providerFor('agent')) === 'claude' && (await AI.providerFor('ai-calling')) === 'ollama' && (await AI.providerFor(undefined)) === 'ollama');

  // 13 the status dot of the panel follows the provider that answers
  const st = await AI.checkStatus({ surface: 'assistant' });
  check('13 status for the panel says Claude while Claude answers', st && st.provider === 'claude', st);

  // 14 the key is handed to no other feature
  const none = await agentLib.agentConfig();
  const calling = await agentLib.agentConfig('ai-calling');
  const idea = await agentLib.agentConfig('idea');
  check('14 no purpose / AI calling / idea screener: no key, "not configured", reserved', [none, calling, idea].every((c) => c.configured === false && c.apiKey === '' && c.reserved === true && /reserved for the AI Assistant, the AI Agent, the Omni-Channel AI bot and the AI phone-call brain/.test(c.reason)), [none, calling, idea]);
  const asst = await agentLib.agentConfig('assistant');
  const ag = await agentLib.agentConfig('agent');
  const tst = await agentLib.agentConfig('test');
  check('15 the Assistant, the Agent and the Test button are not blocked by the reservation', [asst, ag, tst].every((c) => !c.reserved), [asst, ag, tst]);

  // 16 the screens pass the surface (a call without it would silently stay on the local model)
  const read = (f) => fs.readFileSync(path.resolve(__dirname, '..', 'src', f), 'utf8');
  check('16 routes/assistant.js asks as surface "assistant"', /surface: 'assistant'/.test(read('routes/assistant.js')));
  check('17 routes/agent.js asks as surface "agent" and shows the Assistant status', /surface: 'agent'/.test(read('routes/agent.js')) && /checkStatus\(\{ surface: 'assistant' \}\)/.test(read('routes/agent.js')));
  check('18 the Agent\'s intent helper asks as surface "agent"', (read('ai/intent/llm.js').match(/surface: 'agent'/g) || []).length === 2);
  const others = ['calling/brain.js', 'calling/voicebot.js', 'utils/ideaAi.js', 'utils/docFill.js', 'utils/billOcr/providers/claudeVision.js', 'utils/portalIntegrations.js'];
  check('19 AI calling, the idea screener, document fill, bill reading and the portal sync never ask for the key under an allowed purpose', others.every((f) => !/agentConfig\(\s*['"](assistant|agent|app|status|test)['"]/.test(read(f))), others);

  // ---- 2026-12-19 (second request): the local model replaces Claude whenever Claude does not answer; Claude's tokens and cost are shown ----
  const gov = require('../src/utils/mktb/gov');
  const lastRow = async () => (await gov.callLog({ limit: 1 }))[0];

  // 20-23 any failure of Claude -> the local model answers, no error shown, and the reason is kept in the call log
  for (const [n, mode, re] of [[20, 'overloaded', /Overloaded|overloaded|busy/i], [21, 'timeout', /time|slow/i], [22, 'notfound', /not found|model|404/i]]) {
    fresh(); claudeDoes = mode;
    const r = await AI.chat('You answer from the facts.', hist, { surface: 'assistant', timeoutMs: 30000 });
    const row = await lastRow();
    check(`${n} Claude "${mode}": the Assistant answers with the local model, no error`, /local model/.test(r) && claudeCalls.length === 1 && localCalls.length === 1, { r, c: claudeCalls.length, l: localCalls.length });
    check(`${n}b ... and the call log says why (provider local, "Claude did not answer", no tokens)`, row && row.provider === 'local' && /^Claude did not answer/.test(row.error || '') && re.test(row.error) && !row.inTokens, row);
  }
  fresh(); claudeDoes = 'overloaded';
  const oj2 = await AI.chatJson('You plan one action.', hist, { surface: 'agent', timeoutMs: 30000 });
  check('23 Claude overloaded: the Agent plans with the local model', oj2.summary === 'from local' && localCalls.length === 1, oj2);

  // 24 a refusal is Claude's answer: it is not hidden by asking the local model
  fresh(); claudeDoes = 'refusal';
  let refErr = null;
  try { await AI.chat('You answer from the facts.', hist, { surface: 'assistant' }); } catch (e) { refErr = e; }
  const refRow = await lastRow();
  check('24 a refusal is passed on (the local model is not asked), and its tokens are still counted', refErr instanceof AI.AiError && refErr.code === 'refusal' && !localCalls.length && refRow.provider === 'claude' && refRow.inTokens === 300 && refRow.outTokens === 5 && refRow.outcome === 'failed', { code: refErr && refErr.code, l: localCalls.length, refRow });

  // 25 the time: Claude gets 60% of the screen's time, so the local model still has the rest
  fresh();
  await AI.chat('You answer from the facts.', hist, { surface: 'assistant', timeoutMs: 40000 });
  check('25 Claude is given 60% of the time limit (24 s of 40 s)', claudeOpts[0] && claudeOpts[0].timeout === 24000 && claudeOpts[0].maxRetries === 0, claudeOpts[0]);

  // 26 the tokens Claude reports are kept in the call log
  fresh();
  await AI.chat('You answer from the facts.', hist, { surface: 'assistant', model: 'claude-opus-5-5', timeoutMs: 30000 });
  const okRow = await lastRow();
  check('26 a Claude answer is logged with provider claude, its model and its tokens (900 in / 20 out), no fall-back note', okRow.provider === 'claude' && okRow.model === 'claude-opus-5-5' && okRow.inTokens === 900 && okRow.outTokens === 20 && !okRow.error, okRow);
  fresh();
  await AI.chat('You write a message.', hist, {});
  const locRow = await lastRow();
  check('27 a local answer is logged without tokens', locRow.provider === 'local' && !locRow.inTokens && !locRow.outTokens, locRow);

  // 28 the summary the screen shows: calls, tokens, estimated cost (prices from utils/claudePrices.js), fall-backs, share of the credits
  const sum = await gov.summary();
  const cu = sum.claude;
  // Claude rows so far: 9 (test 1..11 answers incl. 9/10 effort retry) are counted by the log, not by hand - check the parts that are certain
  const priced = cu.models.find((m) => m.model === 'claude-opus-5-5');
  check('28 summary.claude: opus-5-5 row = 1 call, 900 in / 20 out, about US$0.004 (4 + 20 per million)', priced && priced.calls === 1 && priced.inTokens === 900 && priced.outTokens === 20 && priced.estUsd === 0.004, priced);
  check('29 summary.claude: totals add up, a model with no known price is flagged and not guessed', cu.calls >= 2 && cu.inTokens === cu.models.reduce((s, m) => s + m.inTokens, 0) && cu.unpriced === true && cu.models.filter((m) => m.estUsd == null).every((m) => m.priced === null), cu);
  check('30 summary.claude: counts the fall-backs and gives the last reason; credits default US$200 with a percentage', cu.localInstead >= 4 && cu.lastLocalInstead && /^Claude /.test(cu.lastLocalInstead.why) && cu.credits === 200 && typeof cu.usedPercent === 'number', cu);
  const prices = require('../src/utils/claudePrices');
  check('31 price list: Opus 5.5 = 4/20, Opus 5 = 5/25, Sonnet 5.5 = 2/10, Haiku 5.5 = 0.1/0.5 per million; unknown model = no price', prices.costUsd('claude-opus-5-5', 1e6, 1e6) === 24 && prices.costUsd('claude-opus-5', 1e6, 1e6) === 30 && prices.costUsd('claude-sonnet-5-5', 1e6, 1e6) === 12 && Math.abs(prices.costUsd('claude-haiku-5-5', 1e6, 1e6) - 0.6) < 1e-9 && prices.costUsd('llama3.2:3b', 5, 5) === null);

  // 32 the old call-log table got its two token columns (and nothing was lost)
  const chk = new DatabaseSync(COPY, { readOnly: true });
  const cols = chk.prepare('PRAGMA table_info("AiCallLog")').all().map((c) => c.name);
  chk.close();
  check('32 an older AiCallLog table was given the inTokens and outTokens columns', cols.includes('inTokens') && cols.includes('outTokens'), cols);

  // 33 Claude never set up on this site: the local model answers quietly (normal state, not counted as "instead of Claude")
  const cfgNow = await agentLib.agentConfig('assistant');
  if (cfgNow.configured) {
    console.log('  --  33 skipped: the sandbox copy has a Claude key saved');
  } else {
    AI.setTestProviders({ ollama: PROVIDERS.ollama }); fresh();
    const q = await AI.chat('You answer from the facts.', hist, { surface: 'assistant', timeoutMs: 30000 });
    const qRow = await lastRow();
    check('33 no Claude key on this site: the local model answers, nothing is recorded as a fall-back', /local model/.test(q) && !claudeCalls.length && qRow.provider === 'local' && !qRow.error, { q, qRow });
    AI.setTestProviders(PROVIDERS);
  }

  // 34 the screen reads the new figures
  const jsx = fs.readFileSync(path.resolve(__dirname, '..', '..', 'frontend', 'src', 'components', 'mktb', 'AiGovernance.jsx'), 'utf8');
  check('34 AI governance > AI calls shows the Claude usage card and the tokens column', /ClaudeUsage/.test(jsx) && /s\.claude/.test(jsx) && /Tokens \(Claude\)/.test(jsx) && /Estimated cost/.test(jsx));

  // ---- 2026-12-21 (third request): where Claude is used, who uses it, day by day ----
  // 35 Ask and Do are told apart in the log
  fresh();
  await AI.chat('You answer from the facts.', hist, { surface: 'assistant', model: 'claude-opus-5-5' });
  const askRow = await lastRow();
  fresh();
  await AI.chatJson('You plan one action.', hist, { surface: 'agent', model: 'claude-opus-5-5' });
  const doRow = await lastRow();
  check('35 the Assistant is logged as "AI Assistant (Ask)" and the Agent as "AI Agent (Do)"', askRow.purpose === 'AI Assistant (Ask)' && doRow.purpose === 'AI Agent (Do)', { a: askRow.purpose, d: doRow.purpose });

  // 36-39 usage by feature, person and day (two logins, rows put straight in the sandbox copy; the model is priced 2 / 10 per million)
  const todayIst = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const wr = new DatabaseSync(COPY);
  const put = wr.prepare('INSERT INTO "AiCallLog" ("id","at","userId","userName","role","purpose","provider","model","inChars","outChars","masked","ms","outcome","inTokens","outTokens") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const nowIso = new Date().toISOString();
  for (let i = 0; i < 3; i += 1) put.run(`t-a${i}`, nowIso, 'U1', 'Asha Rao', 'TL', 'AI Assistant (Ask)', 'claude', 'claude-sonnet-5-5', 100, 50, 0, 900, 'ok', 1000, 100);
  put.run('t-a3', nowIso, 'U1', 'Asha Rao', 'TL', 'AI Agent (Do)', 'claude', 'claude-sonnet-5-5', 100, 50, 0, 900, 'ok', 2000, 200);
  for (let i = 0; i < 2; i += 1) put.run(`t-b${i}`, nowIso, 'U2', 'Ravi Kumar', 'RECRUITER', 'AI Assistant (Ask)', 'claude', 'claude-sonnet-5-5', 100, 50, 0, 900, 'ok', 500, 50);
  put.run('t-c0', nowIso, 'U1', 'Asha Rao', 'TL', 'AI Assistant (Ask)', 'local', 'llama3.2:3b', 100, 50, 0, 900, 'ok', null, null); // a local answer is not Claude
  wr.close();
  const cu2 = (await gov.summary()).claude;
  const asha = cu2.byPerson.find((p) => p.userId === 'U1');
  const ravi = cu2.byPerson.find((p) => p.userId === 'U2');
  check('36 byPerson: Asha = 4 Claude calls, 5,000 in / 500 out, about US$0.015, Ask 3 / Do 1; her local answer is not counted', asha && asha.calls === 4 && asha.inTokens === 5000 && asha.outTokens === 500 && asha.estUsd === 0.015 && asha.features['AI Assistant (Ask)'] === 3 && asha.features['AI Agent (Do)'] === 1 && asha.role === 'TL', asha);
  check('37 byPerson: Ravi = 2 calls, 1,000 in / 100 out, about US$0.003; the person with more tokens comes first', ravi && ravi.calls === 2 && ravi.inTokens === 1000 && ravi.estUsd === 0.003 && cu2.byPerson.indexOf(asha) < cu2.byPerson.indexOf(ravi), { ravi, order: cu2.byPerson.map((p) => p.userName) });
  const ask = cu2.byFeature.find((f) => f.purpose === 'AI Assistant (Ask)');
  const doo = cu2.byFeature.find((f) => f.purpose === 'AI Agent (Do)');
  check('38 byFeature: Ask and Do each have calls, tokens and an average per call; their totals match the card', ask && doo && ask.calls >= 5 && doo.calls >= 1 && ask.avgTokens > 0 && cu2.byFeature.reduce((s, f) => s + f.calls, 0) === cu2.calls && cu2.byFeature.reduce((s, f) => s + f.inTokens, 0) === cu2.inTokens, cu2.byFeature);
  const today = cu2.byDay.find((d) => d.day === todayIst);
  check('39 byDay: today (Indian date) is there, newest first, and the days add up to the month', today && today.calls >= 7 && cu2.byDay[0].day === todayIst && cu2.byDay.reduce((s, d) => s + d.calls, 0) === cu2.calls && cu2.byDay.reduce((s, d) => s + d.outTokens, 0) === cu2.outTokens, { todayIst, days: cu2.byDay.map((d) => [d.day, d.calls]) });
  const onlyAsha = await gov.callLog({ limit: 50, userId: 'U1' });
  check('40 the call log can be filtered to one person (their 5 rows: 4 Claude + 1 local), with tokens', onlyAsha.length === 5 && onlyAsha.every((r) => r.userId === 'U1') && onlyAsha.filter((r) => r.inTokens > 0).length === 4, onlyAsha.length);
  check('41 the screen shows Where Claude is used / Who uses Claude / Day by day, and a name filters the log', /Where Claude is used/.test(jsx) && /Who uses Claude this month/.test(jsx) && /Day by day/.test(jsx) && /userId=/.test(jsx));


  // ---- 2026-12-21: the Omni-Channel WhatsApp AI bot uses Claude too; monthly token limits; the backup answers when Claude cannot ----
  const omniOpts = (extra = {}) => ({ surface: 'omni', timeoutMs: 120000, model: 'qwen3:4b', localFallback: async (sys, h, o) => { localCalls.push('omni-backup'); if (o.meta) o.meta.provider = 'groq'; return { reply: 'from the backup' }; }, ...extra });
  // 42 the key and the model of the bot
  const om = await agentLib.agentConfig('omni');
  const as2 = await agentLib.agentConfig('assistant');
  check('42 omni: not reserved, its own default model (Sonnet 5.5); the Assistant keeps its own model', om.reserved !== true && om.model === 'claude-sonnet-5-5' && as2.model === 'claude-opus-5' && om.tokenLimit === 0 && om.omniTokenLimit === 0, { om: om.model, as: as2.model });
  check('43 providerFor: omni -> claude while Claude is ready', (await AI.providerFor('omni')) === 'claude');

  // 44 Claude answers the bot: the backup is not called, the local model's name is not sent to Claude, the row says "Omni-Channel AI bot" with tokens
  fresh(); gov.resetTokenCache();
  const o1 = await AI.chatJson('You are the WhatsApp assistant.', hist, omniOpts());
  const row44 = await lastRow();
  check('44 omni: Claude answers (JSON), the backup chain is not called', o1.summary === 'from claude' && claudeCalls.length === 1 && !localCalls.length, { o1, c: claudeCalls.length, l: localCalls });
  check('45 omni: Claude is not asked for the LOCAL model name (qwen3:4b)', claudeCalls[0] && claudeCalls[0].model !== 'qwen3:4b', claudeCalls[0] && claudeCalls[0].model);
  check('46 omni: logged as "Omni-Channel AI bot" / "Omni-Channel bot", Claude, with its tokens', row44.purpose === 'Omni-Channel AI bot' && row44.userName === 'Omni-Channel bot' && row44.provider === 'claude' && row44.inTokens === 900 && row44.outTokens === 20, row44);

  // 47-48 Claude fails -> the bot's backup chain answers inside the same call, one log row with the reason
  fresh(); claudeDoes = 'overloaded';
  const o2 = await AI.chatJson('You are the WhatsApp assistant.', hist, omniOpts());
  const row47 = await lastRow();
  check('47 omni: Claude overloaded -> the backup chain answers (its parsed answer is returned as is)', o2.reply === 'from the backup' && claudeCalls.length === 1 && localCalls.join() === 'omni-backup', { o2, l: localCalls });
  check('48 omni: ONE log row, "Claude did not answer ... backup", provider of the backup', row47.purpose === 'Omni-Channel AI bot' && /Claude did not answer/.test(row47.error || '') && /backup/.test(row47.error || '') && row47.provider === 'groq', row47);
  fresh(); claudeDoes = 'overloaded';
  const o2b = await AI.chatJson('You are the WhatsApp assistant.', hist, omniOpts({ localFallback: undefined }));
  check('49 omni without a backup chain: the local model (Ollama) answers, as for the Assistant', o2b.summary === 'from local' && localCalls.join() === 'json', { o2b, l: localCalls });

  // 50-53 monthly token limits (the log of this month already holds far more than 1,000 Claude tokens, and some of it is the bot's)
  gov.resetTokenCache();
  const used = await gov.claudeTokens();
  check('50 claudeTokens: this month\'s Claude tokens in all and by the bot (local answers not counted)', used.total > 10000 && used.omni >= 920 && used.omni < used.total, used);
  fresh(); PROVIDERS.limits = { tokenLimit: 1000, omniTokenLimit: 0 };
  const o3 = await AI.chatJson('You are the WhatsApp assistant.', hist, omniOpts());
  const row51 = await lastRow();
  check('51 all-Claude monthly limit used up: the bot goes to the backup, Claude is not called, the reason is logged', o3.reply === 'from the backup' && !claudeCalls.length && /monthly token limit for Claude, 1,000, is used up/.test(row51.error || ''), { o3, c: claudeCalls.length, err: row51.error });
  fresh();
  const a3 = await AI.chat('You answer from the facts.', hist, { surface: 'assistant', timeoutMs: 30000 });
  check('52 ... and the Assistant is held by the all-Claude limit too (the local model answers)', /local model/.test(a3) && !claudeCalls.length, { a3 });
  fresh(); PROVIDERS.limits = { tokenLimit: 0, omniTokenLimit: 5 };
  const o4 = await AI.chatJson('You are the WhatsApp assistant.', hist, omniOpts());
  const row53 = await lastRow();
  const a4 = await AI.chat('You answer from the facts.', hist, { surface: 'assistant', timeoutMs: 30000 });
  check('53 the bot\'s own limit stops only the bot: the backup answers it, Claude still answers the Assistant', o4.reply === 'from the backup' && /Omni-Channel bot's monthly token limit, 5, is used up/.test(row53.error || '') && /Claude says/.test(a4) && claudeCalls.length === 1, { o4, row: row53.error, a4 });
  fresh(); PROVIDERS.limits = { tokenLimit: 100000000, omniTokenLimit: 100000000 };
  const o5 = await AI.chatJson('You are the WhatsApp assistant.', hist, omniOpts());
  check('54 limits far above the use: Claude answers the bot again', o5.summary === 'from claude' && claudeCalls.length === 1 && !localCalls.length, { o5 });
  fresh(); PROVIDERS.limits = { tokenLimit: 0, omniTokenLimit: 5 };
  const info = await AI.claudeInfo('omni');
  const infoOk = await AI.claudeInfo('assistant');
  check('55 claudeInfo (the Omni settings screen): omni is not ready with the reason and the numbers; the Assistant is ready', info.ready === false && /monthly token limit/.test(info.why) && info.omniTokenLimit === 0 && infoOk.ready === true && infoOk.model, { info, infoOk });
  delete PROVIDERS.limits; gov.resetTokenCache();

  // 56 the summary and the screens
  const sm = (await gov.summary()).claude;
  check('56 summary: tokensUsed, omniTokensUsed and the limits (0 = none) are there; the bot is its own feature row', sm.tokensUsed > 0 && sm.omniTokensUsed > 0 && sm.tokenLimit === 0 && sm.omniTokenLimit === 0 && sm.tokenLimitPercent === null && sm.byFeature.some((f) => f.purpose === 'Omni-Channel AI bot'), { t: sm.tokensUsed, o: sm.omniTokensUsed, f: sm.byFeature.map((f) => f.purpose) });
  const agentSrc = read('omniwa/agent.js');
  check('57 omniwa/agent.js asks every model step as surface "omni" with the fast-AI-then-local chain as the backup', /surface: 'omni', localFallback: fastThenLocal/.test(agentSrc) && /async function fastThenLocal/.test(agentSrc));
  const cat = read('utils/adminCatalog.js');
  const store = read('utils/integrationStore.js');
  check('58 the Claude card has the Omni bot model and the two monthly token limits, and the limits are not treated as secrets', /'Omni bot model'/.test(cat) && /'Monthly token limit \(all Claude use\)'/.test(cat) && /'Monthly token limit \(Omni bot\)'/.test(cat) && /NOT_SECRET[\s\S]*Monthly token limit \(all Claude use\)/.test(store));
  check('59 the screens: Omni AI settings page shows Claude/backup and the usage card shows both limits', /Claude \(\{claude\.model\}\) answers first/.test(fs.readFileSync(path.resolve(__dirname, '..', '..', 'frontend', 'src', 'components', 'omni', 'pages', 'WaAiSettingsPage.jsx'), 'utf8')) && /Monthly token limit \(Omni bot\)/.test(jsx));
  check('60 routes/omniWa.js settings returns the Claude status', /claude: await ai\.claudeInfo\('omni'\)/.test(read('routes/omniWa.js')));


  // 61-62 the bot's real entry point (omniwa/agent.js modelJson): Claude first; when Claude fails, what answered before (fast AI - no key in this copy - then the local model)
  const Omni = require('../src/omniwa/agent');
  fresh();
  const m1 = await Omni.modelJson('You are the WhatsApp assistant.', hist, { model: 'qwen3:4b', timeoutMs: 120000 });
  check('61 Omni agent modelJson: Claude answers first, the local model is not asked', m1.summary === 'from claude' && claudeCalls.length === 1 && !localCalls.length, { m1, l: localCalls });
  fresh(); claudeDoes = 'nocredit';
  const m2 = await Omni.modelJson('You are the WhatsApp assistant.', hist, { model: 'qwen3:4b', timeoutMs: 120000 });
  const rowM2 = await lastRow();
  check('62 Omni agent modelJson: Claude has no credits -> the local model (Ollama) answers with the bot\'s own model name, one log row says why', m2.summary === 'from local' && claudeCalls.length === 1 && localCalls.length === 1 && rowM2.purpose === 'Omni-Channel AI bot' && /no credit|credit/i.test(rowM2.error || ''), { m2, l: localCalls, err: rowM2.error });
  fresh(); gov.resetTokenCache();

  // 63-65 a chat that ENDS on the bot's own message (the person's last message had no words: a photo, a voice note): Claude refuses such a
  // conversation (400 "assistant message prefill"), so it carries one neutral user line and Claude still answers (no backup, no error row)
  const endsOnBot = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello! Are you looking for a job?' }];
  fresh();
  const m3 = await Omni.modelJson('You are the WhatsApp assistant.', endsOnBot, { timeoutMs: 120000 });
  const sent3 = claudeCalls[0] && claudeCalls[0].messages;
  const row3 = await lastRow();
  check('63 a chat ending on the bot\'s own message: Claude still answers it (not the backup), and the call ends with a user line', m3.summary === 'from claude' && claudeCalls.length === 1 && !localCalls.length && sent3 && sent3[sent3.length - 1].role === 'user' && /nothing new in words/.test(sent3[sent3.length - 1].content) && row3.provider === 'claude' && !row3.error, { m3, l: localCalls, sent3, row3 });
  check('64 ... the person\'s own words and the bot\'s message are kept in order before that line', sent3.length === 3 && sent3[0].role === 'user' && sent3[0].content === 'Hi' && sent3[1].role === 'assistant' && sent3[1].content === 'Hello! Are you looking for a job?', sent3);
  fresh();
  await Omni.modelJson('You are the WhatsApp assistant.', [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'One' }, { role: 'assistant', content: 'Two' }], { timeoutMs: 120000 });
  const sent4 = claudeCalls[0] && claudeCalls[0].messages;
  check('65 two bot messages in a row at the end are joined, then the one user line; a chat that already ends with the user is sent as it is', sent4.length === 3 && sent4[1].content === 'One\n\nTwo' && sent4[2].role === 'user' && claudeCalls.length === 1, sent4);
  fresh();
  await Omni.modelJson('You are the WhatsApp assistant.', hist, { timeoutMs: 120000 });
  check('65b ... a chat that ends with the user gets no extra line', claudeCalls[0].messages.length === 1 && claudeCalls[0].messages[0].content === hist[0].content, claudeCalls[0].messages);
  fresh(); gov.resetTokenCache();

  try { fs.rmSync(COPY, { force: true }); fs.rmSync(`${COPY}-wal`, { force: true }); fs.rmSync(`${COPY}-shm`, { force: true }); } catch { /* temp copy */ }
  console.log(`\n${total - failed}/${total} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
