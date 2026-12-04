// A text the SMS gate holds must leave the queue (2026-12-04: the same ten were tried every minute, 444,000 records). Throwaway database
// only, nothing is sent (the sender is replaced):  TEST_MODE=1 DATABASE_URL="file:./sandbox.db" node scripts/held-sms-queue-test.js
require('dotenv').config();
if (!/sandbox/i.test(String(process.env.DATABASE_URL))) { console.error('Refusing: this test writes rows, use a sandbox database.'); process.exit(1); }
const prisma = require('../src/db');
const messaging = require('../src/utils/messaging');
const worker = require('../src/utils/mailWorker');

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  got ${JSON.stringify(got)}`}`); if (!ok) failed += 1; };
const HELD = 'SMS Push Platform accepted the test SMS, but no delivery report has come back yet.';
const DAY = 86400000;

(async () => {
  const cand = await prisma.candidate.create({ data: { name: 'zz held queue', email: 'zz.held@example.test', phone: '9800000001' } });
  const calls = [];
  let answer = () => ({ ok: false, notConfigured: true, error: HELD });
  messaging.send = async (channel, opts) => { calls.push({ channel, to: opts.to }); return answer(channel); };
  messaging.channelStatus = async () => ({ Email: { configured: true }, SMS: { configured: true }, WhatsApp: { configured: false } });
  const row = (channel, i, extra = {}) => prisma.candidateMessage.create({
    data: { candidateId: cand.id, channel, template: 'ZZ', trigger: 'zz test', recipient: channel === 'Email' ? 'zz@example.test' : `98000000${String(i).padStart(2, '0')}`, body: 'zz', status: 'QUEUED', ...extra },
  });
  const mine = (channel, status) => prisma.candidateMessage.count({ where: { candidateId: cand.id, channel, status } });
  try {
    await prisma.candidateMessage.deleteMany({ where: { status: { in: ['QUEUED', 'RETRY'] } } });
    for (let i = 0; i < 25; i += 1) await row('SMS', i, { createdAt: new Date(Date.now() - (25 - i) * 60000) }); // eslint-disable-line no-await-in-loop
    await worker.runOnce(); await worker.runOnce(); await worker.runOnce();
    check('25 held texts are each tried once', calls.length === 25, calls.length);
    check('none is left in the queue', (await mine('SMS', 'QUEUED')) === 0, await mine('SMS', 'QUEUED'));
    check('they are recorded as not sent', (await mine('SMS', 'NOT_SENT_NO_PROVIDER')) === 25, await mine('SMS', 'NOT_SENT_NO_PROVIDER'));
    const one = await prisma.candidateMessage.findFirst({ where: { candidateId: cand.id, channel: 'SMS' } });
    check('with the reason', one.statusDetail.startsWith('Not sent: SMS Push Platform') && one.sentAt === null, one.statusDetail);
    await worker.runOnce();
    check('the next minute tries nothing', calls.length === 25, calls.length);

    calls.length = 0;
    answer = () => ({ ok: true, providerRef: 'zz-ref', response: 'ok' });
    const old = await row('SMS', 40, { createdAt: new Date(Date.now() - 3 * DAY) });
    const retryDue = await row('SMS', 41, { createdAt: new Date(Date.now() - 3 * DAY), status: 'RETRY', attempts: 1, nextAttemptAt: new Date(Date.now() - 60000) });
    const fresh = await row('SMS', 42);
    await worker.runOnce();
    const after = async (r) => (await prisma.candidateMessage.findUnique({ where: { id: r.id } })).status;
    check('a text that waited three days is not sent late', (await after(old)) === 'NOT_SENT_NO_PROVIDER' && !calls.some((c) => c.to === old.recipient), await after(old));
    check('a retry that has just become due is still sent', (await after(retryDue)) === 'SENT', await after(retryDue));
    check('a new text is sent as before', (await after(fresh)) === 'SENT', await after(fresh));

    answer = () => ({ ok: false, transient: true, error: 'busy' });
    const t = await row('SMS', 43);
    await worker.runOnce();
    check('a temporary failure is still retried later', (await after(t)) === 'RETRY', await after(t));

    answer = () => ({ ok: false, notConfigured: true, error: 'no mailbox' });
    const mail = await row('Email', 0, { createdAt: new Date(Date.now() - 3 * DAY) });
    await worker.runOnce();
    check('email keeps its old behaviour (stays queued)', (await after(mail)) === 'QUEUED', await after(mail));
  } finally {
    await prisma.candidateMessage.deleteMany({ where: { candidateId: cand.id } });
    await prisma.candidate.delete({ where: { id: cand.id } });
  }
  console.log(failed ? `${failed} FAILED` : 'all passed');
  process.exitCode = failed ? 1 : 0;
})().catch((e) => { console.error(e.message.slice(0, 400)); process.exitCode = 1; }).finally(() => prisma.$disconnect());
