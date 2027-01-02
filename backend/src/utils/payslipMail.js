// ---------------------------------------------------------------------------
// PAYSLIPS BY EMAIL (founder 2027-01-02: payslips go by email too, and can be downloaded from there).
//
// A person presses "Email payslips" in Payroll: each chosen employee gets THEIR
// OWN payslip as a PDF attached to a mail at the address on their profile.
//   - nothing is sent by itself;
//   - only approved records (never Draft / waiting for approval: those figures can still change);
//   - the same PDF the Download button gives; the mail text carries no amounts.
// Sent in the background, one by one (the mail server is slow and allows a
// limited number an hour). What happened to each person is kept in AppSetting
// `payslip.mail:<month>`, so after a restart the list shows who is still not sent.
// ---------------------------------------------------------------------------
const { PassThrough } = require('stream');
const prisma = require('../db');
const mailer = require('./mailer');
const { renderPayslip } = require('./payslipPdf');
const NISH = require('./payslipPdfNish');
const { logAudit } = require('./audit');

const ISSUED = ['APPROVED', 'SYNCED_TO_ACCOUNTS', 'PAID'];
const keyOf = (month) => `payslip.mail:${month}`;
const jobs = new Map(); // month -> the send that is running (or ran last) in this process

const addressOf = (e) => String((e && (e.email || e.personalEmail)) || '').trim();
const usable = (a) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(a);

async function readState(month) {
  const row = await prisma.appSetting.findUnique({ where: { key: keyOf(month) } });
  try { return row ? JSON.parse(row.value) : {}; } catch { return {}; }
}

let saving = Promise.resolve(); // one write at a time
function remember(month, employeeId, patch) {
  saving = saving.then(async () => {
    const state = await readState(month);
    state[employeeId] = { ...(state[employeeId] || {}), ...patch };
    const value = JSON.stringify(state);
    await prisma.appSetting.upsert({ where: { key: keyOf(month) }, update: { value }, create: { key: keyOf(month), value } });
  }).catch((e) => console.error('[payslip mail] the send could not be noted:', e.message));
  return saving;
}

const jobView = (job) => (job ? {
  running: job.running, total: job.total, sent: job.sent, failed: job.failed, pending: [...job.pending], startedAt: job.startedAt, by: job.byName,
} : null);

// Who has an issued payslip this month, where it would go, and what happened the last time.
async function list(month, employeeWhere) {
  const entries = await prisma.employeePayrollRun.findMany({
    where: { month, employee: employeeWhere },
    include: { employee: { select: { name: true, employeeCode: true, email: true, personalEmail: true } } },
    orderBy: { employee: { name: 'asc' } },
  });
  const slips = await prisma.payslip.findMany({ where: { month, employeeId: { in: entries.map((e) => e.employeeId) } }, select: { employeeId: true, generatedAt: true } });
  const slipOf = new Map(slips.map((s) => [s.employeeId, s]));
  const state = await readState(month);
  const people = entries.filter((e) => ISSUED.includes(e.status) && slipOf.has(e.employeeId)).map((e) => {
    const last = state[e.employeeId] || {};
    const email = addressOf(e.employee);
    return {
      employeeId: e.employeeId,
      employeeCode: e.employee.employeeCode || null,
      name: e.employee.name,
      email: usable(email) ? email : null,
      sentAt: last.sentAt || null,
      sentTo: last.sentTo || null,
      error: last.error || null,
      // the payslip was issued again after it was mailed (re-opened, corrected, approved again)
      changed: !!(last.sentAt && last.slipAt !== slipOf.get(e.employeeId).generatedAt.toISOString()),
    };
  });
  return { people, notApproved: entries.filter((e) => !ISSUED.includes(e.status)).length, job: jobView(jobs.get(month)) };
}

function pdfOf(payload) {
  return new Promise((resolve, reject) => {
    const out = new PassThrough();
    const chunks = [];
    out.on('data', (c) => chunks.push(c));
    out.on('end', () => resolve(Buffer.concat(chunks)));
    out.on('error', reject);
    try { renderPayslip(payload, out); } catch (e) { reject(e); }
  });
}

function letterFor(p) {
  const company = p.nishView ? NISH.COMPANY.name : p.company.name;
  return {
    subject: `Payslip for ${p.period} - ${company}`,
    text: [
      `Dear ${p.employee.name},`,
      '',
      `Your payslip for ${p.period}${p.periodRange ? ` (pay period ${p.periodRange})` : ''} is attached to this email as a PDF.`,
      'Open the attachment to see it or download it.',
      '',
      'You can also download it any time after signing in: Payroll > My Payslips.',
      '',
      'This email is confidential and meant only for you. If it reached you by mistake, please delete it and tell HR.',
      '',
      'Regards,',
      company,
    ].join('\n'),
  };
}

async function sendOne(month, employeeId, payslipPayload) {
  const slip = await prisma.payslip.findUnique({ where: { employeeId_month: { employeeId, month } }, include: { employee: true } });
  // looked at again just before sending: a record re-opened after the button was pressed is not mailed
  const record = await prisma.employeePayrollRun.findUnique({ where: { employeeId_month: { employeeId, month } }, select: { status: true } });
  if (!slip || !record || !ISSUED.includes(record.status)) return { ok: false, error: 'This salary is not approved any more, so it was not sent.' };
  const to = addressOf(slip.employee);
  if (!usable(to)) return { ok: false, error: 'No email address on the profile.' };
  const payload = await payslipPayload(slip);
  const safe = (s) => String(s || '').replace(/[^A-Za-z0-9_-]+/g, '-');
  const result = await mailer.sendMail({
    to,
    ...letterFor(payload),
    attachments: [{ filename: `Payslip-${safe(payload.employee.employeeCode || payload.employee.name)}-${payload.month}.pdf`, content: await pdfOf(payload), contentType: 'application/pdf' }],
    useEmployeeFrom: false,
    waitForSlot: true, // over the mail server's hourly limit: waits for the next free minute
    canWait: true, // and leaves room for sign-in and leave mails
  });
  return { ...result, to, slipId: slip.id, slipAt: slip.generatedAt.toISOString() };
}

async function run(month, job, payslipPayload) {
  for (const employeeId of [...job.pending]) {
    let result;
    try { result = await sendOne(month, employeeId, payslipPayload); } catch (e) { result = { ok: false, error: String(e.message || e).slice(0, 300) }; }
    if (result.ok) {
      job.sent += 1;
      await remember(month, employeeId, { sentAt: new Date().toISOString(), sentTo: result.to, slipAt: result.slipAt, by: job.byName, error: null });
    } else {
      job.failed += 1;
      await remember(month, employeeId, { error: result.error || 'Not sent.' });
    }
    await logAudit({ userId: job.byId, action: result.ok ? 'Payslip emailed' : 'Payslip email not sent', entity: 'Payslip', entityId: result.slipId || employeeId, toValue: `${month}${result.to ? ` -> ${result.to}` : ''}` });
    job.pending.delete(employeeId);
  }
  job.running = false;
}

// Starts the background send for these people (already checked to be in the caller's scope). One at a time per month.
function start(month, employeeIds, actor, payslipPayload) {
  const now = jobs.get(month);
  if (now && now.running) return null;
  const job = { running: true, total: employeeIds.length, sent: 0, failed: 0, pending: new Set(employeeIds), startedAt: new Date().toISOString(), byId: actor.id, byName: actor.name };
  jobs.set(month, job);
  run(month, job, payslipPayload).catch((e) => { job.running = false; console.error('[payslip mail] stopped:', e.message); });
  return jobView(job);
}

module.exports = { list, start, ISSUED, letterFor };
