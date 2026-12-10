// AI Marketing > "post after the client approves": the client's own accounts are picked by themselves, and an AI writes the post text (marketing/itemPlan.js accountsFor, writeFor).
//   node backend/test-fixtures/mkPostPlanAuto.test.js   (throw-away copy of prisma/sandbox.db; the social accounts and the AI are stand-ins: nothing is posted)
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const BACK = path.resolve(__dirname, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-auto-'));
const tmp = path.join(work, 'copy.db'); fs.copyFileSync(path.join(BACK, 'prisma', 'sandbox.db'), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`; process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1'; process.env.UPLOAD_DIR = path.join(work, 'uploads');
fs.mkdirSync(path.join(process.env.UPLOAD_DIR, 'mk-images'), { recursive: true });
const S = require('../src/outreach/store');
const SA = require('../src/utils/socialAccounts'); const AI = require('../src/marketing/ai');
const Cfg = require('../src/marketing/settings'); const Img = require('../src/marketing/images'); const CR = require('../src/marketing/clientReview'); const R = require('../src/marketing/projects'); const Plan = require('../src/marketing/itemPlan');

const acc = (id, platform, name, over = {}) => ({ id, platform, name, status: 'Connected', ...over });
const ALL = [
  acc('fbA', 'facebook', 'Alpha Page', { viaClient: true, clientId: 'cA', clientName: 'Alpha Clinic' }), acc('igA', 'instagram', 'alphaclinic', { viaClient: true, clientId: 'cA', clientName: 'Alpha Clinic' }),
  acc('fbB', 'facebook', 'Beta Page', { viaClient: true, clientId: 'cB', clientName: 'Beta Foods' }), acc('fbOwn', 'facebook', 'TeamLink Page'), acc('fbKept', 'facebook', 'Alpha second page'),
  acc('yt', 'youtube', 'A channel'),
];
SA.readAll = async () => ALL;
SA.list = async () => ALL.reduce((o, a) => { (o[a.platform] = o[a.platform] || []).push(a); return o; }, {});

(async () => {
  const admin = await require('../src/db').user.findFirst({ where: { status: 'Active', OR: [{ role: 'SUPER_ADMIN' }, { atsRole: 'SUPER_ADMIN' }] } }); assert.ok(admin, 'the test database has an active admin');
  await Img.ensure(); await CR.ensure(); await R.ensure(); await Plan.ensure();
  await Cfg.saveClientAccounts({ 'n:alpha clinic': { accountIds: ['fbKept'] } });
  const now = Date.now();
  await S.run('INSERT INTO "OmniMkProject" (id, title, clientId, clientName, platforms, occasion, brief, status, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?)', 'prjA', 'Skin camp', 'cA', 'Alpha Clinic', JSON.stringify(['instagram', 'facebook', 'linkedin']), 'Skin care week', 'Please tell people that simple daily habits keep skin healthy. Post on insta and facebook.', 'working', now, now);
  const banner = async (over = {}) => { const m = await Img.createBanner(admin, { size: '1:1', layout: 'showcase', headline: 'Healthy skin', headline2: 'starts today', sub: 'Simple care every day', title: 'Skin', ...over }); assert.ok(m.item, JSON.stringify(m)); return m.item; };
  const forAlpha = await banner({ projectId: 'prjA' }); const loose = await banner({ title: 'No request' });

  // ---- 1 the accounts ----
  let a = await Plan.accountsFor(admin, forAlpha.id, {});
  assert.equal(a.client, 'Alpha Clinic');
  assert.deepEqual(a.pick.slice().sort(), ['fbA', 'fbKept', 'igA'], 'the client\'s own accounts (connected in their login, and the ones kept for them) are picked');
  assert.ok(!a.accounts.some((x) => x.id === 'fbB'), 'another company\'s account is never offered');
  assert.ok(a.accounts.some((x) => x.id === 'fbOwn' && !x.mine) && !a.accounts.some((x) => x.platform === 'youtube'), 'our own page can still be chosen by hand; no YouTube for a picture');
  assert.deepEqual(a.missing, ['LinkedIn'], 'a platform they asked for and have not connected is named');
  a = await Plan.accountsFor(admin, loose.id, { clientName: 'Beta Foods' });
  assert.deepEqual([a.client, a.pick], ['Beta Foods', ['fbB']], 'the client named in the send window');
  assert.ok(!a.accounts.some((x) => x.id === 'fbA' || x.id === 'igA'));
  a = await Plan.accountsFor(admin, loose.id, {}); assert.deepEqual([a.client, a.pick], ['', []], 'nobody named: nothing is picked');
  a = await Plan.accountsFor(admin, loose.id, { clientName: 'New Client' }); assert.deepEqual(a.pick, [], 'a client with nothing connected: nothing is picked');
  assert.equal((await Plan.accountsFor(admin, 'nope', {})).status, 404);
  console.log('PASS the accounts: the client\'s own are picked by themselves, never another company\'s');

  // ---- 2 the AI writes the post ----
  const asked = [];
  AI.generate = async (args) => { asked.push(args); return { result: { caption: 'Healthy skin grows from small daily habits. Drink water and protect it from the sun. Get 50% off this week! Create a banner for our post.', hashtags: ['SkinCare', 'BestClinic', '#HealthyHabits'] }, demo: false }; };
  let w = await Plan.writeFor(admin, forAlpha.id, {});
  assert.equal(w.ai, true, JSON.stringify(w));
  const tagsIn = (t) => t.match(/#[\p{L}\p{N}_]+/gu) || [];
  assert.ok(w.text.startsWith('Healthy skin grows from small daily habits.') && w.text.includes('#SkinCare') && w.text.includes('#HealthyHabits'), w.text);
  assert.equal(tagsIn(w.text).length, 5, `with Instagram: five good hashtags, no more: ${w.text}`); assert.ok(w.text.includes('#AlphaClinic'), 'the business has its own');
  assert.ok(!/50%|Create a banner|BestClinic/.test(w.text), `a made-up offer, an instruction and "best" are left out: ${w.text}`);
  assert.ok(!/tmlink|teamlink/i.test(w.text), 'our own website and hashtags never go on a client\'s post');
  assert.ok(asked[0].prompt.includes('simple daily habits keep skin healthy') && asked[0].prompt.includes('Healthy skin') && asked[0].prompt.includes('Business: Alpha Clinic'), 'the AI gets the client\'s request and the words on the picture');
  w = await Plan.writeFor(admin, forAlpha.id, { instagram: false }); assert.ok(tagsIn(w.text).length > 5 && tagsIn(w.text).length <= 10, `without Instagram: more: ${w.text}`);
  const hiring = await banner({ title: 'Hiring', headline: 'We are hiring', headline2: 'in Hyderabad', sub: 'Openings for freshers' });
  w = await Plan.writeFor(admin, hiring.id, { clientName: 'Beta Foods' }); assert.ok(w.text.includes('#Hiring') && w.text.includes('#HyderabadJobs') && w.text.includes('#BetaFoods'), `subject, place and business: ${w.text}`);
  w = await Plan.writeFor(admin, forAlpha.id, { max: 280 }); assert.ok(w.text.length <= 280, String(w.text.length));
  AI.generate = async () => { throw new Error('model is busy'); };
  w = await Plan.writeFor(admin, forAlpha.id, {});
  assert.equal(w.ai, false); assert.ok(w.text.includes('Healthy skin starts today.') && /busy/.test(w.note), JSON.stringify(w));
  assert.equal((await Plan.writeFor(admin, 'nope', {})).status, 404);
  console.log('PASS the post text: written from the request and the picture, nothing made up, plain words when the AI cannot answer');
  console.log('mkPostPlanAuto: all passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
