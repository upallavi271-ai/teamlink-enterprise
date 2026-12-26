// "Send message to candidate" (2026-12-26): what the recruiter's tick means. No database, nothing is sent.
//   node test-fixtures/tellChoice.test.js
const assert = require('assert');
const tell = require('../src/utils/tellChoice');

const old = { interviewAt: new Date(Date.now() - 20 * 864e5) };
const recent = { interviewAt: new Date(Date.now() - 3600e3) };
const ask = (value, app) => {
  let out;
  tell.middleware({ headers: value === undefined ? {} : { [tell.HEADER]: value } }, {}, () => { out = [tell.choice(), tell.quiet(app)]; });
  return out;
};

assert.deepStrictEqual(ask('no', recent), ['no', true], 'not ticked: nothing to the candidate');
assert.deepStrictEqual(ask('no', {}), ['no', true], 'not ticked, no interview date');
assert.deepStrictEqual(ask('yes', old), ['yes', false], 'ticked: sent also for an old interview');
assert.deepStrictEqual(ask(undefined, old), [null, true], 'no tick on screen, old interview: quiet as before');
assert.deepStrictEqual(ask(undefined, recent), [null, false], 'no tick on screen, recent interview: sent as before');
assert.deepStrictEqual(ask(undefined, {}), [null, false], 'no tick on screen, no interview date: sent as before');
assert.deepStrictEqual(ask('maybe', recent), [null, false], 'any other word is not an answer');

(async () => {
  // the answer stays with its own request through awaits, and two requests do not mix
  const seen = await Promise.all(['yes', 'no'].map((v, i) => tell.run(v, async () => {
    await new Promise((r) => setTimeout(r, i ? 5 : 20));
    return tell.choice();
  })));
  assert.deepStrictEqual(seen, ['yes', 'no']);
  assert.strictEqual(tell.choice(), null);
  console.log('tellChoice: all checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
