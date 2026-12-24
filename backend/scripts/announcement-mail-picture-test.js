// ---------------------------------------------------------------------------
// An announcement's picture goes in its email (utils/announcementMail.js). Practice copy only (prisma/sandbox.db);
// the mail and text senders are fakes, so nothing leaves the machine.
//   node scripts/announcement-mail-picture-test.js
// ---------------------------------------------------------------------------
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const BACK = path.join(__dirname, '..');
const DB = path.join(BACK, 'prisma', 'sandbox.db');
if (!fs.existsSync(DB)) { console.error('No practice copy (prisma/sandbox.db).'); process.exit(1); }
const url = `file:${DB.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1'; process.env.DATABASE_URL = url;
require(path.join(BACK, 'node_modules/dotenv')).config({ path: path.join(BACK, '.env'), override: false });
process.env.DATABASE_URL = url;
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ann-mail-'));

const sent = [];
const load = Module._load;
Module._load = function stub(request, parent, isMain) {
  if (request === './messaging' && /audience\.js$/.test((parent && parent.filename) || '')) {
    return {
      send: async (channel, opts) => { sent.push({ channel, ...opts }); return { ok: true }; },
      channelStatus: async () => ({ Email: { configured: true }, SMS: { configured: true }, WhatsApp: { configured: false } }),
    };
  }
  return load.call(this, request, parent, isMain);
};

const prisma = require('../src/db');
const attachments = require('../src/utils/attachments');
const audience = require('../src/utils/audience');
const HN = require('../src/utils/hrmsNotify');
const { pictureMail } = require('../src/utils/announcementMail');

let pass = 0; let fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)); } };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const RUN = `ZZPIC ${Date.now()}`;
const LINE = 'This notice has a picture. Open Announcements to see it.';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const user = await prisma.user.findUnique({ where: { email: 'recruiter@teamlink.test' } });
  const made = [];
  const notice = async (name, media, message) => {
    const row = await prisma.announcement.create({ data: { title: `${RUN} ${name}`, body: 'x', category: 'Event', target: 'All Employees', date: '2026-12-24', postedBy: 'ZZ test', ...(media ? { delivery: JSON.stringify({ media }) } : {}) } });
    made.push(row.id);
    return { id: row.id, title: `Announcement: ${row.title}`, message };
  };
  const stored = attachments.store({ filename: 'christmas tree.png', contentType: 'image/png', data: PNG }, {});
  const picture = { file: stored.billFile, name: stored.billName, mime: 'image/png', size: PNG.length };
  const words = `Party <b>today</b> & sweets. Join: https://meet.example.in/abc\n\n${LINE}`;
  try {
    console.log('A. the notice posted with Email ticked');
    const n = await notice('party', picture, words);
    await audience.deliver({ employees: [{ userId: user.id, name: 'ZZ One', email: 'zz.one@zz-pic.co.in', phone: '9999999999' }], channels: ['Email', 'SMS'], title: n.title, message: n.message });
    await wait(1500);
    const mail = sent.find((s) => s.channel === 'Email');
    const sms = sent.find((s) => s.channel === 'SMS');
    ok('the email has the picture inside it', !!mail && /<img src="cid:announcement-picture"/.test(mail.html || ''), mail);
    ok('and attached, from the stored file', !!mail && mail.attachments && mail.attachments[0].cid === 'announcement-picture' && mail.attachments[0].contentType === 'image/png' && fs.existsSync(mail.attachments[0].path), mail && mail.attachments);
    ok('the "open Announcements to see it" line is not in the styled email', !!mail && !(mail.html || '').includes(LINE));
    ok('typed < > & are shown as typed, the link is a link', !!mail && mail.html.includes('Party &lt;b&gt;today&lt;/b&gt; &amp; sweets') && mail.html.includes('<a href="https://meet.example.in/abc">'), mail && mail.html);
    ok('the plain text is still there', !!mail && mail.text === words);
    ok('a text message gets no picture', !!sms && !sms.html && !sms.attachments, sms);

    console.log('B. the other ways the same notice is emailed');
    const later = new Date(Date.now() + 10 * 60000);
    const settings = { ...(await HN.getSettings()), emailsOn: true, emailsOnAt: new Date(Date.now() - 3600000).toISOString() };
    const mails = [];
    const mailer = async (m) => { mails.push(m); return { ok: true }; };
    await HN.bellsToEmail({ now: later, mailer, settings, testMode: true, scope: { userIds: [user.id] } });
    const bell = mails.find((m) => m.subject.includes(n.title));
    ok('the check that emails bell alerts sends the picture too', !!bell && !!bell.attachments && /cid:announcement-picture/.test(bell.html || ''), bell);
    await prisma.notification.create({ data: { userId: user.id, title: n.title, message: n.message, channel: 'Email', recipient: 'zz.one@zz-pic.co.in', status: 'Failed: busy (will retry, 3 left)', read: true } });
    mails.length = 0;
    await HN.retryFailed({ now: later, mailer, settings, testMode: true, scope: { userIds: [user.id] } });
    const again = mails.find((m) => m.subject.includes(n.title));
    ok('so does trying a failed email again', !!again && !!again.attachments, again);

    console.log('C. when there is no picture to show, the email is as before');
    const none = async (label, row) => { const r = await pictureMail({ title: row.title, text: row.message, madeAt: new Date() }); ok(label, !r.html && !r.attachments, r); };
    await none('a notice without a picture', await notice('plain', null, 'Just words.'));
    await none('a video keeps its own line', await notice('video', { ...picture, mime: 'video/mp4' }, 'x\n\nThis notice has a video. Open Announcements to see it.'));
    const gone = await notice('gone', picture, words);
    await prisma.announcement.delete({ where: { id: gone.id } });
    await none('a deleted notice', gone);
    const lost = await notice('lost', { ...picture, file: 'f'.repeat(32) + '.png' }, words);
    await none('a picture that is no longer on the server', lost);
    await none('an alert that is not an announcement', { title: 'Leave approved', message: words });

    console.log('D. what the mail server is actually handed');
    const nodemailer = require(path.join(BACK, 'node_modules/nodemailer'));
    const built = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({ from: 'a@zz-pic.co.in', to: 'b@zz-pic.co.in', subject: 's', text: mail.text, html: mail.html, attachments: mail.attachments });
    const raw = built.message.toString();
    ok('the picture travels with the email, tied to its place in it', /Content-I[Dd]: <announcement-picture>/.test(raw) && /Content-Type: image\/png/.test(raw), raw.slice(0, 200));
  } finally {
    await prisma.notification.deleteMany({ where: { title: { startsWith: `Announcement: ${RUN}` } } });
    await prisma.announcement.deleteMany({ where: { title: { startsWith: RUN } } });
    fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => { console.error(e); process.exit(1); });
