// The 15-minute template check must recognise a template it already has (2026-12-04: names with "__" were added again every time).
// Runs on a throwaway database only:  TEST_MODE=1 DATABASE_URL="file:./sandbox.db" node scripts/meta-template-sync-test.js
require('dotenv').config();
if (!/sandbox/i.test(String(process.env.DATABASE_URL))) { console.error('Refusing: this test writes rows, use a sandbox database.'); process.exit(1); }
const prisma = require('../src/db');
const S = require('../src/outreach/store');
const { knownTemplates } = require('../src/outreach/tplFromMeta');

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed += 1; };
const add = (id, name, wa, at) => S.run(`INSERT INTO "OutreachTemplate" (id, name, channel, audience, promotional, body, waTemplateName, waLanguage, waApprovalStatus, status, createdByName, createdAt, updatedAt)
  VALUES (?,?,'whatsapp','candidate_lead',0,'zz test body',?,'en_US','approved','active','zz test',?,?)`, id, name, wa, at, at);

(async () => {
  await S.run('DELETE FROM "OutreachTemplate" WHERE id LIKE \'zz%\'');
  await add('zz1', 'zz__double_underscore', 'zz__double_underscore', 1000);
  await add('zz2', 'zz__double_underscore', 'zz__double_underscore', 2000);
  await add('zz3', 'zz_trailing_', 'zz_trailing_', 1000);
  await add('zz4', 'Zz Typed Here', null, 1000);
  await add('zz5', 'zz_plain', 'zz_plain', 1000);
  const known = await knownTemplates();
  check('a name with a double underscore is found', known.find('zz__double_underscore')?.id === 'zz1');
  check('a name ending in an underscore is found', known.find('zz_trailing_')?.id === 'zz3');
  check('a template typed here is still matched by its cleaned-up name', known.find('zz_typed_here')?.id === 'zz4');
  check('a plain name is found', known.find('zz_plain')?.id === 'zz5');
  check('a template we do not have is not found', known.find('zz_not_here') === null);
  known.add({ id: 'zz9', name: 'zz__new', waTemplateName: 'zz__new' });
  check('one added in this run is found again', known.find('zz__new')?.id === 'zz9');
  await S.run('DELETE FROM "OutreachTemplate" WHERE id LIKE \'zz%\'');
  console.log(failed ? `${failed} FAILED` : 'all passed');
  process.exitCode = failed ? 1 : 0;
})().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
