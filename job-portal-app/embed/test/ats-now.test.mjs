// After a Send to ATS is answered, TeamLink is told to look at once. node --test job-portal-app/embed/test/ats-now.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { atsNow } from '../ats-now.mjs';

const run = (status, method = 'POST', fetchImpl, extra = {}) => {
  const calls = [];
  const res = new EventEmitter();
  res.statusCode = status;
  let passed = false;
  atsNow({ api: 'http://tl.test/', secret: 's', fetchImpl: fetchImpl || (async (u, o) => { calls.push({ u, o }); return {}; }), ...extra })({ method }, res, () => { passed = true; });
  res.emit('finish');
  return { calls, passed };
};

test('a successful send tells TeamLink to look now', () => {
  const r = run(200);
  assert.equal(r.passed, true);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].u, 'http://tl.test/api/public/job-portal/shortlisted-now');
  assert.equal(r.calls[0].o.headers['x-job-portal-secret'], 's');
});

test('a refused send, a read, or no secret says nothing', () => {
  assert.equal(run(409).calls.length, 0);
  assert.equal(run(200, 'GET').calls.length, 0);
  assert.equal(run(200, 'POST', undefined, { secret: '' }).calls.length, 0);
});

test('TeamLink being unreachable breaks nothing', async () => {
  const r = run(201, 'POST', async () => { throw new Error('down'); });
  assert.equal(r.passed, true);
  await new Promise((x) => setTimeout(x, 10));
});
