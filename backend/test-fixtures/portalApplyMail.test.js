// A portal application mails the requirement's recruiter and TL who applied for what.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mailApplied } = require('../src/utils/portalApplyMail');

const prisma = { user: { findMany: async ({ where }) => [{ email: 'rec@x.test', name: 'Rec' }, { email: 'tl@x.test', name: 'TL' }].slice(0, where.id.in.length) } };
const candidate = { id: 'c1', name: 'Asha', phone: '9000000000', email: 'a@x.test' };

test('the recruiter and the TL are each mailed the name and the position', async () => {
  const got = [];
  const r = await mailApplied({ candidate, requirement: { title: 'Staff Nurse', recruiterId: 'u1', tlId: 'u2' }, applicationId: 'a1' }, { prisma, send: async (to, subject, text) => { got.push({ to, subject, text }); return { ok: true }; } });
  assert.equal(r.sent, 2);
  assert.equal(got[0].subject, 'New application: Asha - Staff Nurse');
  assert.match(got[1].text, /Asha applied on the Job Portal for Staff Nurse/);
});

test('no recruiter and no TL: nothing is sent', async () => {
  const r = await mailApplied({ candidate, requirement: { title: 'X' }, applicationId: 'a2' }, { prisma, send: async () => { throw new Error('must not send'); } });
  assert.equal(r.sent, 0);
});
