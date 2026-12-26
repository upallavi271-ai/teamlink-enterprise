// A campaign for another role than the number's usual one gets that role's own chat; the usual roles keep the founder's scripts (2026-12-26).
'use strict';
const assert = require('assert');
const C = require('../src/omniwa/roleCampaign');

(async () => {
  const run = async (dept, message) => C.jobsFor({ campaignId: 'c1', numberId: 'n1' }, { departments: async () => [dept], sent: async () => [message] });
  const ad = (title, more = '') => `Dear X,\n\n*Position:* ${title}\n📍 Location: Hyderabad\n${more}`;
  for (const d of ['hr', 'education', 'medical', 'bde']) {
    const [job] = await run(d, ad('Accounts Executive'));
    assert(job && job.title === 'Accounts Executive', d);
  }
  assert.strictEqual((await run('hr', ad('HR Recruiter'))).length, 0);
  assert.strictEqual((await run('education', ad('Assistant Professor'))).length, 0);
  assert.strictEqual((await run('education', ad('Computer Science', 'Engineering College, Guntur'))).length, 0);
  assert.strictEqual((await run('medical', ad('Staff Nurse'))).length, 0);
  assert.strictEqual((await run('bde', ad('Sales Executive', 'This is regarding your hiring requirement.'))).length, 0);
  assert.strictEqual((await run('manufacturing', ad('Accounts Executive'))).length, 0); // mfgRole's own
  // no role line of its own (reminders, "your application for the ... position"): the number's chat stays
  assert.strictEqual((await run('education', 'Dear X, this is about your application for the sravanthi position.')).length, 0);
  assert.strictEqual((await run('hr', 'Your HR Recruiter interview is tomorrow.')).length, 0);
  console.log('omniRoleCampaign: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
