#!/usr/bin/env node
/**
 * CLAUDE ONLY FOR THE AI ASSISTANT AND THE AI AGENT (founder 2026-12-19: "not for AI calling, not for anything else").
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
  check('5 a feature asking for Claude by name is refused, Claude not called', err instanceof AI.AiError && err.code === 'not_configured' && /reserved for the AI Assistant and the AI Agent/.test(err.message) && !claudeCalls.length, { code: err && err.code, msg: err && err.message, c: claudeCalls.length });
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
  check('14 no purpose / AI calling / idea screener: no key, "not configured", reserved', [none, calling, idea].every((c) => c.configured === false && c.apiKey === '' && c.reserved === true && /reserved for the AI Assistant and the AI Agent/.test(c.reason)), [none, calling, idea]);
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

  try { fs.rmSync(COPY, { force: true }); fs.rmSync(`${COPY}-wal`, { force: true }); fs.rmSync(`${COPY}-shm`, { force: true }); } catch { /* temp copy */ }
  console.log(`\n${total - failed}/${total} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
