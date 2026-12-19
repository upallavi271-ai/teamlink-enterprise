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
Object.assign(process.env, { TEAMLINK_SANDBOX: '1', TEST_MODE: '1', TEST_ALLOW_AI: '1', AI_PROVIDER: 'ollama', DATABASE_URL: `file:${COPY}` });
delete process.env.AI_ASSISTANT_CLAUDE;
const AI = require('../src/utils/ai');
const agentLib = require('../src/utils/aiAgent');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 700)}` : ''}`); } };

let claudeCalls = []; let localCalls = [];
let claudeDoes = 'answer'; // answer | nocredit | noeffort
AI.setTestProviders({
  claude: async (body) => {
    claudeCalls.push(body);
    if (claudeDoes === 'nocredit') { const e = new Error('Your credit balance is too low to access the Anthropic API.'); e.status = 400; throw e; }
    if (claudeDoes === 'noeffort' && body.output_config) { const e = new Error('output_config.effort: this model does not support the effort setting'); e.status = 400; throw e; }
    const json = /single JSON object/.test(String(body.system || ''));
    return { model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: json ? JSON.stringify({ action: 'clarify', summary: 'from claude' }) : 'Claude says you have 12 casual leaves.' }], usage: { input_tokens: 900, output_tokens: 20 } };
  },
  ollama: async ({ json }) => { localCalls.push(json ? 'json' : 'text'); return json ? JSON.stringify({ action: 'clarify', summary: 'from local' }) : 'The local model says you have 12 casual leaves.'; },
});
const fresh = () => { claudeCalls = []; localCalls = []; claudeDoes = 'answer'; };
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

  try { fs.rmSync(COPY, { force: true }); fs.rmSync(`${COPY}-wal`, { force: true }); fs.rmSync(`${COPY}-shm`, { force: true }); } catch { /* temp copy */ }
  console.log(`\n${total - failed}/${total} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
