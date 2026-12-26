#!/usr/bin/env node
/**
 * THE OMNI AI SCREEN TELLS THE TRUTH ABOUT CLAUDE (founder 2026-12-26: "Claude is not working as the AI agent in Omni-Channel").
 * 22-26 Dec 2026 Anthropic did not know the bot's model name (404), the backup AI answered every WhatsApp message, the Omni settings banner still said
 * "Claude answers first" and the Integrations Test said "answered" (it never asked the bot's model). Checks:
 *   - utils/mktb/gov.js claudeRecentOmni: what really answered the last answers (counts, the newest-first failing streak, the reason, the 72 h window)
 *   - utils/ai.js claudeInfo('omni').recent, and a Test that passed after the last failed answer clears the warning
 *   - utils/aiAgent.js testConnection: asks the bot's model too (a stand-in Anthropic server on 127.0.0.1 answers 200 for known models and 404 for others),
 *     testSummary words it ("Failed" when the bot's model is refused)
 *   - the Omni settings page source and the two Test routes use them
 * SANDBOX ONLY: a COPY of the sandbox database, in this process; the only network use is a stand-in server on 127.0.0.1.
 *   TEST_SOURCE_DB=<path to a current-schema sandbox.db> node scripts/omni-claude-truth-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { DatabaseSync } = require('node:sqlite');

const SOURCE = process.env.TEST_SOURCE_DB || path.resolve(__dirname, '..', 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-omni-truth-${process.pid}.db`).split(path.sep).join('/');
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY}'`);
src.close();
{
  const db = new DatabaseSync(COPY);
  db.exec('DROP TABLE IF EXISTS "AiCallLog"');
  db.exec(`CREATE TABLE "AiCallLog" ("id" TEXT PRIMARY KEY, "at" TEXT NOT NULL, "userId" TEXT, "userName" TEXT, "role" TEXT, "purpose" TEXT,
    "path" TEXT, "channel" TEXT, "provider" TEXT, "model" TEXT, "inChars" INTEGER, "outChars" INTEGER, "masked" INTEGER, "maskedKinds" TEXT,
    "ms" INTEGER, "outcome" TEXT, "error" TEXT, "inTokens" INTEGER, "outTokens" INTEGER)`);
  // the Claude card as the founder has it: key saved (a test value), Assistant model claude-opus-5, the bot's model a name Anthropic does not know
  db.exec('DELETE FROM "Integration" WHERE "id" = \'ai-claude\'');
  const values = JSON.stringify({ 'Anthropic API key': 'sk-ant-test-not-real', Model: 'claude-opus-5', 'Omni bot model': 'claude-sonnet-9-9' });
  db.prepare('INSERT INTO "Integration" ("id","enabled","connected","state","values","updatedAt") VALUES (?,?,?,?,?,?)').run('ai-claude', 1, 1, 'Connected', values, Date.now());
  db.close();
}

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 700)}` : ''}`); } };
const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', 'src', rel), 'utf8');
const front = (rel) => fs.readFileSync(path.resolve(__dirname, '..', '..', 'frontend', 'src', rel), 'utf8');

(async () => {
  // the stand-in Anthropic server: known models answer, anything else is a 404 like the real API
  const KNOWN = new Set(['claude-opus-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
  const asked = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      let model = '';
      try { model = JSON.parse(body).model; } catch { model = ''; }
      asked.push(model);
      res.setHeader('content-type', 'application/json');
      if (KNOWN.has(model)) {
        res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model, stop_reason: 'end_turn', content: [{ type: 'text', text: 'ready' }], usage: { input_tokens: 10, output_tokens: 1 } }));
      } else {
        res.statusCode = 404;
        res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: `model: ${model}` } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    TEAMLINK_SANDBOX: '1', TEST_MODE: '1', TEST_ALLOW_AI: '1', AI_PROVIDER: 'ollama', DATABASE_URL: `file:${COPY}`,
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`,
  });
  delete process.env.AI_ASSISTANT_CLAUDE;
  const gov = require('../src/utils/mktb/gov');
  const AI = require('../src/utils/ai');
  const agentLib = require('../src/utils/aiAgent');
  const S = require('../src/utils/mktb/store');

  const PURPOSE = 'Omni-Channel AI bot';
  const NOT_KNOWN = 'Claude did not answer (Anthropic does not recognise that model id (404). Check the Model field in Integrations.); the backup model answered';
  let seq = 0;
  const add = async ({ minutesAgo, provider, purpose = PURPOSE, outcome = 'ok', error = null }) => {
    seq += 1;
    await S.x('INSERT INTO "AiCallLog" ("id","at","purpose","provider","model","outcome","error","inTokens","outTokens") VALUES (?,?,?,?,?,?,?,?,?)',
      `t${seq}`, new Date(Date.now() - minutesAgo * 60000).toISOString(), purpose, provider, provider === 'claude' ? 'claude-haiku-5-5' : 'llama3.2:3b', outcome, error, provider === 'claude' ? 100 : null, provider === 'claude' ? 10 : null);
  };
  const clear = () => S.x('DELETE FROM "AiCallLog"');

  // 1 an empty log
  await clear();
  const r0 = await gov.claudeRecentOmni();
  check('1 no answers logged: zero calls, no streak, no reason', r0.calls === 0 && r0.streak === 0 && r0.lastReason === null && r0.byClaude === 0 && r0.byBackup === 0, r0);

  // 2 the 22-26 Dec picture: the newest 5 answers came from the backup because the model was refused; before them Claude answered
  await clear();
  await add({ minutesAgo: 600, provider: 'claude' });
  await add({ minutesAgo: 590, provider: 'claude' });
  await add({ minutesAgo: 300, provider: 'groq', error: 'Claude did not answer (Anthropic API error 529 — Overloaded); the backup model answered' });
  for (let i = 0; i < 5; i += 1) await add({ minutesAgo: 50 - i * 10, provider: i % 2 ? 'groq' : 'local', error: NOT_KNOWN });
  await add({ minutesAgo: 1, provider: 'local', purpose: 'AI Assistant (Ask)', error: NOT_KNOWN }); // another feature: not counted
  const r1 = await gov.claudeRecentOmni();
  check('2 the newest 5 answers by the backup with the refused model and one earlier overloaded answer: streak 6 (every Claude failure counts), 2 by Claude, 6 by the backup', r1.calls === 8 && r1.streak === 6 && r1.byClaude === 2 && r1.byBackup === 6 && r1.failed === 0, r1);
  check('3 the reason is Anthropic\'s own words without the wrapper, and its time is the newest failed answer\'s', r1.lastReason === 'Anthropic does not recognise that model id (404). Check the Model field in Integrations.' && Date.now() - Date.parse(r1.lastReasonAt) < 11 * 60000, r1);

  // 4 Claude answered the newest message: the streak is over, the last reason is still shown for the numbers line
  await add({ minutesAgo: 0.1, provider: 'claude' });
  const r2 = await gov.claudeRecentOmni();
  check('4 the newest answer came from Claude: streak 0, the older reason is kept, 3 by Claude', r2.streak === 0 && r2.byClaude === 3 && /does not recognise/.test(r2.lastReason || ''), r2);

  // 5 the window: answers older than 72 hours are not counted; a row where nothing answered counts as failed
  await clear();
  await add({ minutesAgo: 80 * 60, provider: 'claude' });
  await add({ minutesAgo: 5, provider: null, outcome: 'failed', error: 'timed out' });
  await add({ minutesAgo: 4, provider: 'claude' });
  const r3 = await gov.claudeRecentOmni();
  check('5 an answer 80 hours old is outside the window; a call nobody answered counts as failed', r3.calls === 2 && r3.failed === 1 && r3.byClaude === 1 && r3.streak === 0, r3);

  // 6 claudeInfo for the Omni screen carries it; the Assistant's info does not
  await clear();
  for (let i = 0; i < 3; i += 1) await add({ minutesAgo: 30 - i * 5, provider: 'local', error: NOT_KNOWN });
  const info = await AI.claudeInfo('omni');
  const infoAsk = await AI.claudeInfo('assistant');
  check('6 claudeInfo(omni): Claude is "ready" (key, credits and limits fine) AND recent shows 3 failed answers in a row; the Assistant\'s info has no recent', info.ready === true && info.recent && info.recent.streak === 3 && infoAsk.recent === null, { info, infoAsk });

  // 7 a Test that FAILED after the failures does not clear the warning; one that passed does
  const failedAt = Date.now();
  await S.x('UPDATE "Integration" SET "lastTest" = ?, "lastTestResult" = ? WHERE "id" = ?', failedAt, 'Model claude-opus-5 answered. Failed — the Omni bot model claude-sonnet-9-9 did not answer: x', 'ai-claude');
  const infoF = await AI.claudeInfo('omni');
  check('7 a Test whose result says Failed leaves the warning on', infoF.recent.streak === 3, infoF.recent);
  await S.x('UPDATE "Integration" SET "lastTest" = ?, "lastTestResult" = ? WHERE "id" = ?', Date.now() + 1000, 'Model claude-opus-5 answered; the Omni bot model claude-haiku-5-5 answered too', 'ai-claude');
  const infoP = await AI.claudeInfo('omni');
  check('8 a Test that passed after the newest failed answer clears it (streak 0, the time of the test is returned)', infoP.recent.streak === 0 && !!infoP.recent.testedOkAt, infoP.recent);
  await S.x('UPDATE "Integration" SET "lastTest" = ?, "lastTestResult" = ? WHERE "id" = ?', Date.now() - 3600000, 'Model claude-opus-5 answered', 'ai-claude');
  const infoOld = await AI.claudeInfo('omni');
  check('9 a passing Test from BEFORE the failures does not clear it', infoOld.recent.streak === 3, infoOld.recent);

  // 10 the Test button: the bot's model is the refused one -> still ok for the Assistant, but it says so
  await S.x('UPDATE "Integration" SET "lastTest" = NULL, "lastTestResult" = NULL WHERE "id" = ?', 'ai-claude');
  agentLib.resetClient();
  asked.length = 0;
  const t1 = await agentLib.testConnection();
  check('10 Test with a wrong "Omni bot model": the Assistant model answered, the bot\'s model did not (404), both were asked', t1.ok === true && t1.model === 'claude-opus-5' && t1.omni && t1.omni.ok === false && t1.omni.model === 'claude-sonnet-9-9' && /does not recognise that model id/.test(t1.omni.error) && asked.join() === 'claude-opus-5,claude-sonnet-9-9,claude-haiku-5-5', { t1, asked });
  const sum1 = agentLib.testSummary(t1);
  check('11 the sentence starts "Model claude-opus-5 answered", then says Failed and names the bot\'s model and the box to fix', /^Model claude-opus-5 answered\. Failed — the Omni bot model claude-sonnet-9-9 did not answer: /.test(sum1) && /"Omni bot model" box/.test(sum1) && /Fail/.test(sum1), sum1);

  // 12 fix the box (a real model name): both answer
  await S.x('UPDATE "Integration" SET "values" = ? WHERE "id" = ?', JSON.stringify({ 'Anthropic API key': 'sk-ant-test-not-real', Model: 'claude-opus-5', 'Omni bot model': 'claude-haiku-5-5' }), 'ai-claude');
  agentLib.resetClient(); asked.length = 0;
  const t2 = await agentLib.testConnection();
  const sum2 = agentLib.testSummary(t2);
  check('12 Test with a real bot model: both answered, the sentence says so, no "Failed"', t2.ok && t2.omni && t2.omni.ok && /^Model claude-opus-5 answered; the Omni bot model claude-haiku-5-5 answered too; the AI Calling model claude-haiku-5-5 answered too$/.test(sum2) && !/Fail/.test(sum2) && asked.join() === 'claude-opus-5,claude-haiku-5-5', { t2, sum2, asked });

  // 13 the box empty = the bot's default model (Sonnet 5.5), asked too; the same model as the Assistant's is asked once
  await S.x('UPDATE "Integration" SET "values" = ? WHERE "id" = ?', JSON.stringify({ 'Anthropic API key': 'sk-ant-test-not-real', Model: 'claude-opus-5' }), 'ai-claude');
  agentLib.resetClient(); asked.length = 0;
  const t3 = await agentLib.testConnection();
  check('13 the Omni box empty: the bot\'s default model (claude-sonnet-5-5) is asked', t3.ok && t3.omni && t3.omni.model === 'claude-sonnet-5-5' && t3.omni.ok && asked.join() === 'claude-opus-5,claude-sonnet-5-5,claude-haiku-5-5', { t3, asked });
  await S.x('UPDATE "Integration" SET "values" = ? WHERE "id" = ?', JSON.stringify({ 'Anthropic API key': 'sk-ant-test-not-real', Model: 'claude-sonnet-5-5' }), 'ai-claude');
  agentLib.resetClient(); asked.length = 0;
  const t4 = await agentLib.testConnection();
  check('14 the bot\'s model the same as the Assistant\'s: asked once, no omni part (the AI Calling model, Haiku by default, is the only other one asked)', t4.ok && !t4.omni && asked.join() === 'claude-sonnet-5-5,claude-haiku-5-5' && agentLib.testSummary(t4) === 'Model claude-sonnet-5-5 answered; the AI Calling model claude-haiku-5-5 answered too', { t4, asked });

  // 15 the Assistant's own model refused: Failed as before, the bot's model is not asked
  await S.x('UPDATE "Integration" SET "values" = ? WHERE "id" = ?', JSON.stringify({ 'Anthropic API key': 'sk-ant-test-not-real', Model: 'claude-opus-9' }), 'ai-claude');
  agentLib.resetClient(); asked.length = 0;
  const t5 = await agentLib.testConnection();
  check('15 the Assistant\'s model refused: Failed (as before) and only that model was asked', t5.ok === false && /^Failed — Anthropic does not recognise that model id/.test(agentLib.testSummary(t5)) && asked.length === 1, { t5, asked });
  check('16 testSummary of nothing is a plain Failed', /^Failed — /.test(agentLib.testSummary(null)));

  // 17 the wiring: both Test routes, the settings route and the screen
  const admin = read('routes/admin.js');
  check('17 both Test routes (the card\'s Test and test-message) use testSummary and keep the card Connected when only the bot\'s model fails', (admin.match(/aiAgent\.testSummary\(/g) || []).length >= 4 && /probe\.omni && !probe\.omni\.ok/.test(admin) && /result\.omni && !result\.omni\.ok/.test(admin));
  check('18 routes/omniWa.js settings still returns claudeInfo(omni), which now carries recent', /claude: await ai\.claudeInfo\('omni'\)/.test(read('routes/omniWa.js')));
  const page = front('components/omni/pages/WaAiSettingsPage.jsx');
  check('19 the Omni AI settings page warns when the newest answers came from the backup, and still says "Claude (model) answers first" otherwise', /rc\.streak > 0/.test(page) && /NOT answering this bot/.test(page) && /Claude \(\{claude\.model\}\) answers first/.test(page) && /by the backup AI/.test(page));

  server.close();
  try { fs.rmSync(COPY, { force: true }); fs.rmSync(`${COPY}-wal`, { force: true }); fs.rmSync(`${COPY}-shm`, { force: true }); } catch { /* temp copy */ }
  console.log(`\n${total - failed}/${total} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
