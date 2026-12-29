// People who applied on tmlink.in, sent into the portal: POST /api/integrations/teamlink/candidates/website-applicants
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { startTestDb, applyTestEnv } from '../../job_portal-main/api/test/harness.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job_portal-main');

test('website applicants: added once with the positions, somebody already there keeps their details', async () => {
  const dbh = await startTestDb(5637);
  applyTestEnv(dbh.url, { DISABLE_BACKGROUND_WORK: 'true' });
  process.env.JOB_PORTAL_SYNC_TOKEN = 'tok-test';
  const raw = (s, p) => dbh.db.query(s, p);
  await raw(`insert into candidates (id,name,email,phone,source,source_details) values ('c_old','Old Person','old@mailbox-teamlink-tests.in','9351700001','Referral','by Bhavana')`);
  const express = createRequire(join(ROOT, 'api', 'package.json'))('express');
  const { teamlinkFrontRouter } = await import('../teamlink-integration.mjs');
  const app = express();
  app.use(teamlinkFrontRouter({ root: ROOT, express }));
  const server = app.listen(0);
  const send = async (body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/integrations/teamlink/candidates/website-applicants`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-teamlink-token': 'tok-test' }, body: JSON.stringify(body) })).json();
  const people = [
    { name: 'New  Person', email: 'new@mailbox-teamlink-tests.in', phone: '09351700002', positions: ['TL', 'HR Recruiter', 'TL'], lastApplied: '27-12-2026' },
    { name: 'Old Person', email: 'other@mailbox-teamlink-tests.in', phone: '9351700001', positions: ['HR'] },
    { name: 'No Contact', email: 'x', phone: '12', positions: ['HR'] },
  ];
  try {
    assert.deepEqual(await send({ people, dryRun: true }), { dryRun: true, received: 3, added: 1, updated: 1, skipped: 1 });
    assert.equal((await raw('select count(*)::int as n from candidates')).rows[0].n, 1);
    assert.equal((await send({ people })).added, 1);
    assert.equal((await send({ people })).added, 0);
    const rows = (await raw('select name, phone, source, source_details from candidates order by name')).rows;
    assert.deepEqual(rows, [
      { name: 'New Person', phone: '9351700002', source: 'TeamLink Website', source_details: 'Applied on tmlink.in for: TL, HR Recruiter (last 27-12-2026)' },
      { name: 'Old Person', phone: '9351700001', source: 'Referral', source_details: 'Applied on tmlink.in for: HR | by Bhavana' },
    ]);
  } finally {
    server.close();
    await dbh.stop();
  }
});
