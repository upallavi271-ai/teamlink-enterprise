// ---------------------------------------------------------------------------
// Joining — the fork in the road, in one place.
//
// Every requirement and every application carries a HIRING TYPE, and the whole
// downstream flow turns on it:
//
//   Client Placement        Selected -> Offer -> Offer Accepted -> Documents
//                           -> Joining Scheduled -> Joined Client
//                           -> Billing Pending -> Invoice -> Receivable
//                           -> Payment -> Bank Reconciliation
//
//   TeamLink Internal Hire  Selected -> Internal Offer -> Accepted -> Documents
//                           -> Joining Scheduled -> Joined -> Hired
//                           -> HRMS Employee Creation -> HRMS
//
// The two rules this file exists to hold:
//   1. ONLY a client placement ever raises an invoice.
//   2. ONLY an internal hire ever becomes an HRMS employee. A selected client
//      candidate is the CLIENT's employee, never TeamLink's, and must never be
//      pushed into HRMS.
//
// raiseJoiningInvoice() below is the invoice-on-joining path that used to live
// inline in routes/applications.js (the prototype's confirmClientJoining, line
// 9099). It moved here unchanged in arithmetic so that the pipeline stage move
// and the Joining workspace both call the SAME one — there is no second
// invoice path.
// ---------------------------------------------------------------------------

const prisma = require('../db');
const { logAudit } = require('./audit');

const CLIENT_PLACEMENT = 'Client Placement';
const INTERNAL_HIRE = 'TeamLink Internal Hire';
const HIRING_TYPES = [CLIENT_PLACEMENT, INTERNAL_HIRE];

const OFFER_STATUSES = ['Not Issued', 'Offer Released', 'Offer Accepted', 'Offer Declined'];
const DOCUMENT_STATUSES = ['Pending', 'Submitted', 'Verified'];
const JOINING_STATUSES = ['Not Scheduled', 'Will Join', 'Not Interested', 'Joining Scheduled', 'Joined', 'Dropped'];
const BILLING_STATUSES = ['Not Applicable', 'Billing Pending', 'Invoiced'];

// The stored hiringType wins; a row written before the column existed falls
// back to the requirement's own internal flag. Never guessed from anything else.
function hiringTypeOf(application, requirement) {
  if (application && application.hiringType) return application.hiringType;
  const req = requirement || (application && application.requirement);
  if (req && req.hiringType) return req.hiringType;
  if (req && req.internal) return INTERNAL_HIRE;
  return CLIENT_PLACEMENT;
}

function isInternalHire(application, requirement) {
  return hiringTypeOf(application, requirement) === INTERNAL_HIRE;
}

// yyyy-mm-dd plus n days.
function offsetDate(from, days) {
  const d = from ? new Date(from) : new Date();
  if (Number.isNaN(d.getTime())) return null;
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// ATS -> Accounts. Candidate Joined -> Billing Pending -> Invoice -> Receivable.
//
// Every figure comes from the client's agreed commercial terms:
//   amount = annual CTC x the agreement's fee %
//   GST    = amount x the client's GST %      (added — the client pays it)
//   TDS    = amount x the client's TDS %      (deducted at source)
//   what the client actually transfers = amount + GST - TDS
//     (utils/accounts.js invoiceTotal — the single definition of that sum)
//   invoice date = joining + 6 days, due date = invoice + 6 days (joining + 12)
//
// Raised exactly once, keyed on candidate + requirement.
// ---------------------------------------------------------------------------
// ATS layout v3 — the Joined popup's commission %. Who may set it: the logins
// that may see a client's commercial terms (Super Admin / Admin / TL / STL /
// BDE, and an Accounts login). Anyone else → null (the agreement's fee % is
// used). Returns the number or null.
const FEE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'STL', 'TL', 'BDE'];
function mayHandleFee(user) {
  if (!user) return false;
  // eslint-disable-next-line global-require
  const { roleForProduct } = require('./permissions');
  const ats = roleForProduct(user, 'ats') || user.atsRole;
  return FEE_ROLES.includes(user.role) || FEE_ROLES.includes(ats) || !!(user.accountsRole && user.accountsRole !== 'NONE');
}
function feeOverrideFor(user, value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 50) return null;
  return mayHandleFee(user) ? Math.round(n * 100) / 100 : null;
}

// The note on an invoice whose fee waits for the candidate's CTC in the ATS.
const FEE_TBD = 'FEE TO BE FILLED: the ATS has no CTC for this joining yet. It fills by itself when the CTC is entered in the ATS.';

// Invoices made without a CTC get their fee as soon as the application has one: fee = CTC x the invoice's fee %, GST / TDS from the client's rates.
// Run whenever the invoice register is built (cheap: it only looks at invoices carrying the note). Never throws.
async function fillFeePlaceholders() {
  let filled = 0;
  try {
    const open = await prisma.invoice.findMany({ where: { notes: { startsWith: 'FEE TO BE FILLED' }, amount: 0, candidateId: { not: null }, requirementId: { not: null } }, include: { client: true } });
    if (!open.length) return 0;
    // eslint-disable-next-line global-require
    const TAX = require('./invoiceTax');
    const company = (await prisma.company.findFirst()) || {};
    for (const inv of open) { // eslint-disable-line no-restricted-syntax
      // eslint-disable-next-line no-await-in-loop
      const app = await prisma.application.findFirst({ where: { candidateId: inv.candidateId, requirementId: inv.requirementId }, select: { offeredCtc: true } });
      if (!app || !(Number(app.offeredCtc) > 0)) continue; // eslint-disable-line no-continue
      // the invoice's own fee % when it has one; a slab agreement picks its band from the CTC now (utils/atsFlowConfig.js feeFor)
      let pct = inv.feePercent != null ? Number(inv.feePercent) : (inv.client && inv.client.agreementFeePercent != null ? Number(inv.client.agreementFeePercent) : 8.33);
      if (inv.feePercent == null && inv.client && inv.client.feeType === 'SLAB') {
        const FC = require('./atsFlowConfig'); // eslint-disable-line global-require
        // eslint-disable-next-line no-await-in-loop
        const f = FC.feeFor(inv.client, Number(app.offeredCtc), { slabs: await FC.slabsOf(inv.client.id) });
        if (f.feePercent != null) pct = f.feePercent;
      }
      const amount = require('./atsFlowConfig').feeOfCtc(app.offeredCtc, pct); // eslint-disable-line global-require
      const def = TAX.defaultsFor(inv.client, company, { gst: 0, tds: 0 });
      const tax = TAX.calcTax({ base: amount, ...def });
      // eslint-disable-next-line no-await-in-loop
      await prisma.invoice.update({
        where: { id: inv.id },
        data: { ...TAX.writeData(tax, {}), offeredCtc: Number(app.offeredCtc), feePercent: pct, notes: `Fee filled from the ATS CTC on ${new Date().toISOString().slice(0, 10)}` },
      });
      // eslint-disable-next-line no-await-in-loop
      await logAudit({ userId: null, action: 'Invoice fee filled from the ATS CTC', entity: 'Invoice', entityId: inv.id, toValue: String(amount) }).catch(() => {});
      filled += 1;
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[joining] could not fill fee placeholders:', err.message);
  }
  return filled;
}

async function raiseJoiningInvoice({
  application, existing, userId, feePercent: feeOverride = null, again = false,
}) {
  const requirement = existing.requirement;
  const client = requirement && requirement.client;
  if (!client) return null;

  // Rule 1: an internal TeamLink hire is not billable to anyone. No invoice.
  if (isInternalHire(application, requirement)) return null;

  // The ATS's own moves never bring back a cancelled invoice (somebody removed it); `again` is a person asking for a new one.
  const already = await prisma.invoice.findFirst({
    where: { candidateId: existing.candidateId, requirementId: existing.requirementId, ...(again ? { status: { not: 'Cancelled' } } : {}) },
  });
  if (already) return already;

  // THE FEE TYPE OF THE AGREEMENT (founder ATS audit 2026-11-17, utils/atsFlowConfig.js feeFor): % of CTC (as before), a FIXED
  // amount per joining (feeType FIXED / PER_CANDIDATE + feeAmount) or SLABS (CTC bands -> %). The Joined popup may still record the
  // commission % actually agreed for THIS placement, which wins. Invoices already raised are never re-priced.
  const agreed = client.agreementFeePercent != null ? client.agreementFeePercent : 8.33;
  // No CTC in the ATS yet (founder 2026-11-14: "salary lekapoyina invoices lo ravali"): the invoice is made anyway, with a fee of 0 and a note, so the joining is in
  // Accounts at once; the fee is filled by itself as soon as the ATS has the CTC (fillFeePlaceholders). Never a guessed salary.
  // A fixed fee does not wait for the CTC.
  const hasCtc = Number(application.offeredCtc) > 0;
  const ctc = hasCtc ? Number(application.offeredCtc) : null;
  // eslint-disable-next-line global-require
  const FC = require('./atsFlowConfig');
  const fee = FC.feeFor(client, ctc, { slabs: client.feeType === 'SLAB' ? await FC.slabsOf(client.id) : null, override: feeOverride });
  const feePercent = fee.feePercent;
  const amount = fee.amount != null ? fee.amount : 0;
  const waitsForCtc = fee.amount == null;
  // GST / TDS (P4): the client's rates (18% / 10% when it has none) and its
  // GST / TDS Applicable flags; CGST + SGST or IGST from the two states;
  // amounts to 2 decimals — the one calculation in utils/invoiceTax.js.
  // eslint-disable-next-line global-require
  const TAX = require('./invoiceTax');
  const taxDef = TAX.defaultsFor(client, (await prisma.company.findFirst()) || {}, { gst: 0, tds: 0 });
  const tax = TAX.calcTax({ base: amount, ...taxDef });
  const { gst, tds, gstPercent, tdsPercent } = tax;

  const joiningDate = application.joiningDate || new Date().toISOString().slice(0, 10);
  // Joined IS the billing step (founder 2026-11-13: "join avuthey challu malli raise invoice endhuku"): the invoice takes its number now, in the client's own
  // series, so it is in the invoice register at once and nobody has to press "Raise invoice" afterwards. A failure here leaves it numberless, as before.
  let invoiceNumber;
  try {
    // eslint-disable-next-line global-require
    invoiceNumber = await require('../routes/invoices').numberForNewInvoice(client.id, offsetDate(joiningDate, 6));
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[joining] could not number the invoice:', err.message);
  }
  const invoice = await prisma.invoice.create({
    data: {
      clientId: client.id,
      ...(invoiceNumber ? { invoiceNumber } : {}),
      candidateId: existing.candidateId,
      requirementId: existing.requirementId,
      amount,
      gst,
      tds,
      // The rates actually applied to THIS invoice, so the register and the
      // printable invoice never have to re-derive them from the client.
      gstPercent,
      tdsPercent,
      ...TAX.writeData(tax, {}),
      status: 'Pending',
      joiningDate,
      invoiceDate: offsetDate(joiningDate, 6),
      dueDate: (await require('./clientDepth').creditDueDate(client.id, offsetDate(joiningDate, 6))) || offsetDate(joiningDate, 12), // the client's credit days after the invoice date, else 6 days more as before
      feePercent,
      offeredCtc: ctc,
      ...(waitsForCtc ? { notes: FEE_TBD } : (fee.feeType !== 'PERCENT_CTC' ? { notes: `Fee: ${fee.basis}` } : {})),
      paymentTerms: client.paymentTerms || 'Invoice 6 days after joining; payment due within 6 days of invoice',
    },
  });
  await logAudit({
    userId, action: 'Invoice generated from ATS (Client Joining)', entity: 'Invoice',
    entityId: invoice.id, toValue: 'Pending',
    // eslint-disable-next-line no-nested-ternary
    ...(feeOverride != null && Number(feeOverride) > 0 && Number(feeOverride) !== Number(agreed) ? { reason: `Commission ${feePercent}% set at joining (agreement ${agreed}%)` } : (fee.feeType !== 'PERCENT_CTC' ? { reason: fee.basis } : {})),
  });
  // Client hiring (2026-10-13): Accounts is told ONCE that a joined candidate's invoice draft is waiting.
  await require('./clientTrack').onInvoiceDraft({ application, existing, invoice, userId }); // eslint-disable-line global-require
  return invoice;
}

// ---------------------------------------------------------------------------
// TeamLink internal hire -> HRMS. One employee = one user = one login. The
// employee record is created here, and (2026-11-03, founder: "join ayyaka, HRMS
// employee kinda generate ipoyyi, offer letter, joining letter, onboarding & login
// credentials velthai") the joining pack goes out at once: login + set-password
// email, the joining letter PDF, the welcome email with the first-day checklist,
// bells for HR and the manager (utils/internalOnboarding.js). Nothing about a
// client placement ever reaches this function.
// ---------------------------------------------------------------------------
const DEFAULT_ONBOARDING_TASKS = [
  'Offer letter signed', 'ID proof collected', 'PAN card collected',
  'Laptop/asset assigned', 'Reporting manager introduction', 'System access provisioned', 'Company email assigned',
];

async function createHrmsEmployee({ application, candidate, requirement, userId }) {
  // Rule 2: never for a client placement.
  if (!isInternalHire(application, requirement)) return null;
  if (application.hrmsEmployeeId) {
    return prisma.employee.findUnique({ where: { id: application.hrmsEmployeeId } });
  }

  // ALREADY AN EMPLOYEE (audit Q134): somebody re-hired, or already added by HR by hand - the same email or phone on an employee
  // record links to it instead of making a second one.
  {
    const or = [];
    if (candidate.email) or.push({ email: String(candidate.email).trim() });
    if (candidate.phone) or.push({ phone: String(candidate.phone).trim() });
    const existing = or.length ? await prisma.employee.findFirst({ where: { OR: or }, orderBy: { createdAt: 'desc' } }).catch(() => null) : null;
    if (existing) {
      await prisma.application.update({ where: { id: application.id }, data: { hrmsEmployeeId: existing.id } });
      await logAudit({ userId, action: 'Internal hire linked to an existing employee (same email / phone)', entity: 'Employee', entityId: existing.id, toValue: existing.employeeCode || existing.name }).catch(() => {});
      return existing;
    }
  }
  // The next TL<nnn> — the same series Add Employee issues (utils/employeeCode.js).
  // eslint-disable-next-line global-require
  const employeeCode = await require('./employeeCode').nextEmployeeCode();
  // the offer letter's designation and the department / team HR picked at "Joined" (routes/walkin.js, appSetting internalOffer.<id>)
  const offered = await require('./offerLetterMail').readOverride(application.id).catch(() => ({})); // eslint-disable-line global-require
  const employee = await prisma.employee.create({
    data: {
      employeeCode,
      name: candidate.name,
      email: candidate.email || null,
      phone: candidate.phone || null,
      department: offered.joinDepartment || requirement.department || null,
      designation: offered.designation || requirement.title || null,
      ...(offered.joinTeam ? { team: offered.joinTeam } : {}),
      location: candidate.location || requirement.location || null,
      branch: requirement.location || null,
      employeeType: requirement.employmentType === 'Contract' ? 'Contract' : 'Full-time',
      employmentStatus: 'On Probation',
      employmentExperience: Number(candidate.experienceYears) > 0 ? 'Experienced' : 'Fresher',
      skills: candidate.skills || null,
      dateOfJoining: application.joiningDate ? new Date(application.joiningDate) : new Date(),
      onboardingTasks: JSON.stringify(DEFAULT_ONBOARDING_TASKS.map((task) => ({ task, completed: false }))),
    },
  });
  await prisma.application.update({
    where: { id: application.id },
    data: { hrmsEmployeeId: employee.id },
  });
  require('./stationeryKit').onActive(employee.id); // default stationery kit, once (utils/stationeryKit.js)
  // the address they came with stays on the record for good; the login moves to the company email when HR gives it (utils/companyEmail.js)
  if (candidate.email) await prisma.$executeRawUnsafe('UPDATE "Employee" SET "personalEmail" = ? WHERE "id" = ?', String(candidate.email).trim().toLowerCase(), employee.id).catch(() => {});
  if (userId) await prisma.notification.create({ data: { userId, title: `Give ${candidate.name} a company email`, message: 'Open the employee page: Login & company email.', channel: 'In-App', recipient: `company-email-due|${employee.id}`, status: 'Sent' } }).catch(() => {});
  await logAudit({
    userId,
    action: 'HRMS employee created from ATS (TeamLink Internal Hire)',
    entity: 'Employee',
    entityId: employee.id,
    toValue: employeeCode,
  });
  // Spec B2: the person's identity is now this employee — the candidate
  // login retires and frees the email for the employee login.
  // eslint-disable-next-line global-require
  try { await require('./portalLogins').retireCandidateLogin({ candidateId: candidate.id, employeeId: employee.id, userId }); } catch { /* ignore */ }
  // The joining pack (login, joining letter, welcome email, bells). Never blocks the employee record; the Joining screen
  // shows what went out and offers "Send joining pack" again.
  try {
    // eslint-disable-next-line global-require
    employee.joiningPack = await require('./internalOnboarding').sendJoiningPack({ employeeId: employee.id, applicationId: application.id, actorId: userId });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[joining] the joining pack did not go out:', err.message);
  }
  return employee;
}

// ---------------------------------------------------------------------------
// The ONE place a joining is recorded, whichever screen triggered it — the
// Joining workspace's "Mark Joined", or a stage move to Joined on the
// candidate pipeline. It stamps the joining columns and then forks:
//   Client Placement  -> Billing Pending -> invoice raised -> Invoiced
//   Internal Hire     -> Not Applicable  -> no invoice, ever
//   Internal Hire     -> the HRMS employee record is created (2026-10-03,
//                        change list §12 — it used to wait for a separate
//                        "Create HRMS Employee" click, which stays as a retry)
// ---------------------------------------------------------------------------
async function onApplicationJoinedInner({
  application, existing, userId, feePercent = null, joinInfo = null, actor = null, via = null,
}) {
  const internal = isInternalHire(application, existing.requirement);
  require('./webhooks').emit('candidate.joined', { applicationId: application.id, candidateId: application.candidateId || existing.candidateId, requirementId: application.requirementId || existing.requirementId, joinedAt: (application.joinedAt || new Date()).toISOString ? (application.joinedAt || new Date()).toISOString() : String(application.joinedAt) }); // eslint-disable-line global-require
  await prisma.application.update({
    where: { id: application.id },
    data: {
      hiringType: hiringTypeOf(application, existing.requirement),
      joiningStatus: 'Joined',
      joinedAt: application.joinedAt || new Date(),
      billingStatus: internal ? 'Not Applicable' : 'Billing Pending',
    },
  });
  // Spec B2: joined -> the candidate's portal login retires (one person, one
  // identity). Never blocks the joining.
  // eslint-disable-next-line global-require
  try { await require('./portalLogins').retireCandidateLogin({ candidateId: application.candidateId || existing.candidateId, userId }); } catch { /* ignore */ }
  // JOINING & DROP (2026-10-17): the ONE joining record for this application (when, where, who), its history, and the people told
  // (client, recruiter, TL, BDE, HR, the candidate - joindrop/notify.js). Never blocks the joining; recruiter joinings are not touched.
  try {
    let who = actor;
    if (!who && userId) who = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, role: true, atsRole: true } });
    // eslint-disable-next-line global-require
    await require('../joindrop/core').recordJoined({ applicationId: application.id, actor: who || null, info: joinInfo || {}, via });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[joining] could not write the joining record:', err.message);
  }
  // REFERRAL PAYOUT (ATS audit 2026-11-18, Q616): a referred candidate's joining proposes the referral bonus from the bonus rules, for the
  // Super Admin to approve (utils/referralPayout.js). Never blocks the joining.
  try { await require('./referralPayout').onJoined({ applicationId: application.id, userId }); } catch { /* optional */ } // eslint-disable-line global-require
  // Change list §12 "Joined" (2026-10-03): an internal hire's HRMS employee
  // record is now created HERE, automatically, the moment they join — no
  // second button to forget. createHrmsEmployee() is idempotent (it returns
  // the existing employee when hrmsEmployeeId is set) and still refuses a
  // client placement. "Create HRMS Employee" on Joining stays as the retry.
  if (internal) {
    try {
      const candidate = existing.candidate
        || await prisma.candidate.findUnique({ where: { id: application.candidateId || existing.candidateId } });
      if (candidate && existing.requirement) {
        await createHrmsEmployee({
          application: { ...application, hrmsEmployeeId: application.hrmsEmployeeId || existing.hrmsEmployeeId },
          candidate,
          requirement: existing.requirement,
          userId,
        });
      }
    } catch (err) {
      // The joining is recorded either way; the Joining screen offers the retry.
      // eslint-disable-next-line no-console
      console.error('[joining] could not create the HRMS employee:', err.message);
    }
    return null;
  }
  // JOINING PROOF BEFORE BILLING (Extra 753, Admin switch "Require joining proof before billing", OFF by default): without the proof file the
  // invoice waits; uploading the proof raises it (utils/atsWork/people.js uploadProof).
  const proofWait = await require('./atsWork/people').proofGate(application).catch(() => null); // eslint-disable-line global-require
  if (proofWait) {
    await prisma.application.update({ where: { id: application.id }, data: { billingStatus: 'Waiting for joining proof' } }).catch(() => null);
    await logAudit({ userId, action: 'Invoice held: joining proof missing', entity: 'Application', entityId: application.id, toValue: 'Waiting for joining proof' });
    return null;
  }
  const invoice = await raiseJoiningInvoice({
    application, existing, userId, feePercent,
  });
  if (invoice) {
    await prisma.application.update({
      where: { id: application.id },
      data: { billingStatus: 'Invoiced' },
    });
    require('./webhooks').emit('invoice.created', { invoiceId: invoice.id, number: invoice.invoiceNumber || invoice.number || null, clientId: invoice.clientId || null, total: invoice.total != null ? invoice.total : (invoice.amount != null ? invoice.amount : null) }); // eslint-disable-line global-require
  }
  // B7: a partner-sourced joining drafts the partner's payout (needs the
  // invoice) and tells the partner. Never throws; nothing for non-partner rows.
  try {
    const PT = require('./partners'); // eslint-disable-line global-require
    await PT.syncSubmission(application.id, { userId });
    await PT.onJoined({ applicationId: application.id, invoice, userId });
  } catch { /* partners are optional */ }
  return invoice;
}

// The same joining twice does nothing (Audit 619: one small table of event type + key), and a confirmed joining drafts the payout proposals
// (Audit 616, only when the Admin switch is on; never posts money).
async function onApplicationJoined(args) {
  const W = require('./atsWork/core'); // eslint-disable-line global-require
  const { application, existing } = args;
  const key = `${application.id}:${application.joiningDate || (existing && existing.joiningDate) || ''}`;
  if (!(await W.claimEvent('joining', key))) {
    return prisma.invoice.findFirst({ where: { candidateId: existing.candidateId, requirementId: existing.requirementId } });
  }
  try {
    const invoice = await onApplicationJoinedInner(args);
    await require('./atsWork/lifecycle').onJoined(application.id, args.actor || { id: args.userId }).catch(() => null); // eslint-disable-line global-require
    return invoice;
  } catch (e) { await W.releaseEvent('joining', key); throw e; }
}

// ---------------------------------------------------------------------------
// INTERNAL HIRE: JOINED → HIRED once the HRMS employee exists (e2e gap 9).
// onApplicationJoined() makes the employee automatically, but the step used
// to stay at "Joined" and still offer "Create HRMS Employee". The callers
// (the Joining checklist's "Joined", and the pipeline move for Admins) call
// this AFTER writing their own Joined history row, so the history reads
// … → Joined → Hired in order. Idempotent; never throws.
// ---------------------------------------------------------------------------
async function finishInternalHire(applicationId, user) {
  try {
    const app = await prisma.application.findUnique({
      where: { id: applicationId },
      include: { candidate: true, requirement: { include: { client: true } } },
    });
    if (!app || app.stage !== 'JOINED' || !app.hrmsEmployeeId || !isInternalHire(app, app.requirement)) return null;
    const emp = await prisma.employee.findUnique({ where: { id: app.hrmsEmployeeId }, select: { employeeCode: true } });
    const hired = await prisma.application.update({ where: { id: app.id }, data: { stage: 'HIRED' } });
    // eslint-disable-next-line global-require
    await require('./stageEvents').recordWorkflowMove({
      user, existing: app, application: hired, toStage: 'HIRED',
      action: `Hired — HRMS employee ${emp ? emp.employeeCode : ''} created`.trim(),
    });
    await logAudit({
      userId: user ? user.id : null, action: 'Internal hire moved to Hired (HRMS)', entity: 'Application',
      entityId: app.id, fromValue: 'Joined', toValue: 'Hired',
    });
    return hired;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[joining] could not move the internal hire to Hired:', err.message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// SELECTED DOES NOT LEAD TO ONE PLACE. IT BRANCHES.
//
// The pipeline runs SELECTED -> OFFER -> OFFER_ACCEPTED -> JOINED for every
// application, and for a CLIENT PLACEMENT that is wrong. TeamLink does not
// extend an offer to somebody it is placing at Orbit — Orbit does. The offer
// stages are an INTERNAL HIRE concept, and running a client placement through
// them produces a pipeline that says TeamLink offered a job it never offered.
//
//   SELECTED
//      |
//      +-- Client Placement --> JOINED --> invoice --> payment --> bank
//      |                        (the client confirms the joining)
//      |
//      +-- Internal Hire ----> OFFER --> OFFER_ACCEPTED --> JOINED
//                              (we make the offer, so these stages are real)
//                                                            --> HRMS employee
//
// The END of the branch was already right: onApplicationJoined() raises an
// invoice for a placement and creates an HRMS employee for an internal hire,
// and has done since it was written. What was missing is the MIDDLE — nothing
// stopped a client placement being walked through OFFER first.
//
// Returns null when the move is fine, or a sentence saying why it is not.
// ---------------------------------------------------------------------------
const OFFER_STAGES = ['OFFER', 'OFFER_ACCEPTED'];
// THE ACTUAL WORKFLOW (2026-09-29) supersedes the branch drawn above in one
// respect: a CLIENT placement also goes Selected → Offer → Offer Accepted →
// Joining. The offer is the client's; the recruiter RECORDS it (with the CTC
// the placement fee is worked out on). So the offer stages are no longer
// refused for a client placement. What stays true: only a client placement
// is invoiced, only an internal hire reaches HRMS, and an internal hire has
// no BDE / client steps at all.
const CLIENT_ONLY_STAGES = ['WITH_BDE', 'BDE_APPROVED', 'SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED'];

function stageAllowedForHiringType(toStage, application, requirement) {
  const internal = isInternalHire(application, requirement);
  if (internal && CLIENT_ONLY_STAGES.includes(toStage)) {
    return 'This is a TeamLink internal hire — there is no BDE review or client submission. '
      + 'After the HR check the candidate goes to Interview.';
  }
  // §35 — HIRED is the internal-hire end state (it hands over to HRMS). A
  // client placement ends at Joined, which hands over to Accounts.
  if (!internal && toStage === 'HIRED') {
    return 'Hired is for TeamLink internal hires (it creates the HRMS employee). A client placement '
      + 'ends at Joined — the client confirms the joining and Accounts raises the invoice.';
  }
  return null;
}

// The named moves available FROM a stage, for this kind of hire. The UI draws
// buttons from this, so a recruiter never sees a button the server will
// refuse — which is the only honest way to offer one.
function nextActionsFor(stage, application, requirement) {
  const internal = isInternalHire(application, requirement);
  if (stage !== 'SELECTED') return null;
  return internal
    ? [
      { id: 'extend_offer', label: 'Extend Offer', to: 'OFFER' },
      { id: 'hold', label: 'Hold', to: 'HOLD' },
      { id: 'reject', label: 'Reject', to: 'REJECTED' },
    ]
    : [
      // The client's offer, recorded (Offers → Record Offer, with the CTC).
      { id: 'record_offer', label: 'Record Offer', to: 'OFFER' },
      { id: 'hold', label: 'Hold', to: 'HOLD' },
      { id: 'reject', label: 'Reject', to: 'REJECTED' },
    ];
}

// ---------------------------------------------------------------------------
// B9.8 — "DID NOT JOIN", one rule for the Joining report and the dashboard.
// A person who was marked "Did not join" (joiningStatus Dropped) is a
// did-not-join WHATEVER step the row sits on — Selected, Offer accepted,
// Interview done — not only when the step is Rejected. The imported free-text
// values ("Not joined", "wont join" …) count too, as do declined offers.
// ---------------------------------------------------------------------------
const NOT_JOINING_TEXT = /not\s*join|won'?t\s*join|wont|dropp/i;
function didNotJoin(a) {
  if (!a) return false;
  if (a.stage === 'JOINED' || a.stage === 'HIRED') return false;
  if (a.joiningStatus === 'Dropped') return true;
  return NOT_JOINING_TEXT.test(String(a.joiningStatus || ''));
}

// B9.10 — DATES SANITY. A joining / interview / offer date typed as 2203 or
// 1954 is a slip, not a plan: the year must sit in 2000 .. (this year + 2).
// Returns the problem in plain words, or null when the date is fine / empty.
function dateYearProblem(value, label = 'date') {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return `The ${label} is not a date.`;
  const y = d.getFullYear();
  const max = new Date().getFullYear() + 2;
  if (y < 2000 || y > max) return `The ${label} year ${y} looks wrong — it must be between 2000 and ${max}. Check the date and try again.`;
  return null;
}

// ---------------------------------------------------------------------------
// EVERY JOINING GETS ITS INVOICE (founder 2026-11-30: "candidates join ithey, automatic ga invoice vellali"). The Joined step already raises
// it (onApplicationJoined). A joining that came in another way - an import, a sheet, a step fixed by hand - had none. This sweep raises the
// missing ones the same way (raiseJoiningInvoice: the agreement's fee, GST/TDS, the client's number series, a 0 fee waiting for the CTC),
// for client joinings from AUTO_INVOICE_FROM on. Since 2026-12-09 the sweep reaches back to 2026-01-01 (Accounts' history before that is left alone); a candidate who already has an
// invoice with that client is left alone; an internal hire never gets one; the "joining proof before billing" switch still holds it.
// Runs 1 minute after start and then every 30 minutes (AUTO_INVOICE_MS=0 turns it off), and when the invoice register opens.
// ---------------------------------------------------------------------------
const AUTO_INVOICE_FROM = '2026-01-01'; // founder 2026-12-09: every joining reaches Accounts, not only the new months
let invoiceSweeping = null;
async function raiseMissingJoiningInvoices() {
  if (invoiceSweeping) return invoiceSweeping;
  invoiceSweeping = (async () => {
    let raised = 0;
    const apps = await prisma.application.findMany({
      where: { stage: { in: ['JOINED', 'HIRED'] }, joiningDate: { gte: AUTO_INVOICE_FROM }, requirement: { internal: false } },
      include: { requirement: { include: { client: true } }, candidate: true },
    });
    for (const app of apps) { // eslint-disable-line no-restricted-syntax
      try {
        if (!app.requirement || !app.requirement.client || isInternalHire(app, app.requirement)) continue; // eslint-disable-line no-continue
        // eslint-disable-next-line no-await-in-loop
        const has = await prisma.invoice.findFirst({ where: { candidateId: app.candidateId, OR: [{ requirementId: app.requirementId }, { clientId: app.requirement.clientId }] }, select: { id: true } });
        if (has) continue; // eslint-disable-line no-continue
        // Accounts' older invoices were typed in by hand: the same person under the same client by NAME also counts as already invoiced.
        // eslint-disable-next-line no-await-in-loop
        // Capitals and spaces do not make a new person: a deleted (cancelled) invoice of theirs keeps this sweep away too.
        const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const byName = app.candidate && plain(app.candidate.name) ? (await prisma.invoice.findMany({ where: { clientId: app.requirement.clientId }, select: { candidate: { select: { name: true } } } })).some((i) => i.candidate && plain(i.candidate.name) === plain(app.candidate.name)) : false;
        if (byName) continue; // eslint-disable-line no-continue
        // eslint-disable-next-line no-await-in-loop, global-require
        if (await require('./atsWork/people').proofGate(app).catch(() => null)) continue; // eslint-disable-line no-continue
        // eslint-disable-next-line no-await-in-loop
        const inv = await raiseJoiningInvoice({ application: app, existing: app, userId: null });
        if (inv) {
          // eslint-disable-next-line no-await-in-loop
          await prisma.application.update({ where: { id: app.id }, data: { billingStatus: 'Invoiced' } });
          // eslint-disable-next-line no-await-in-loop
          await logAudit({ userId: null, action: 'Invoice raised for a joining that had none (joined outside the Joined step)', entity: 'Invoice', entityId: inv.id, toValue: inv.invoiceNumber || 'Pending' }).catch(() => {});
          raised += 1;
        }
      } catch (err) {
        console.error('[joining] could not raise the missing invoice:', app.id, err.message); // eslint-disable-line no-console
      }
    }
    return raised;
  })().finally(() => { invoiceSweeping = null; });
  return invoiceSweeping;
}
let invoiceTimer = null;
function startInvoiceSweep() {
  if (invoiceTimer || process.env.AUTO_INVOICE_MS === '0') return;
  const every = Number(process.env.AUTO_INVOICE_MS) || 30 * 60 * 1000;
  setTimeout(() => raiseMissingJoiningInvoices().catch(() => null), 60 * 1000).unref();
  invoiceTimer = setInterval(() => raiseMissingJoiningInvoices().catch(() => null), every);
  invoiceTimer.unref();
}

module.exports = {
  raiseMissingJoiningInvoices,
  startInvoiceSweep,
  AUTO_INVOICE_FROM,
  fillFeePlaceholders,
  FEE_TBD,
  didNotJoin,
  dateYearProblem,
  OFFER_STAGES,
  CLIENT_ONLY_STAGES,
  stageAllowedForHiringType,
  nextActionsFor,
  CLIENT_PLACEMENT,
  INTERNAL_HIRE,
  HIRING_TYPES,
  OFFER_STATUSES,
  DOCUMENT_STATUSES,
  JOINING_STATUSES,
  BILLING_STATUSES,
  hiringTypeOf,
  isInternalHire,
  offsetDate,
  raiseJoiningInvoice,
  createHrmsEmployee,
  onApplicationJoined,
  finishInternalHire,
  feeOverrideFor,
  mayHandleFee,
};
