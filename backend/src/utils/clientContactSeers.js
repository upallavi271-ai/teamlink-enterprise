// ---------------------------------------------------------------------------
// WHO SEES A CLIENT'S PHONE NUMBERS AND MAIL IDS (founder 2026-12-09: "clients yokka contact details only super admin, purna sir & bde ki
// matramey kanipinchali").
//
//   seesClientContacts(user)  true for: the Super Admin, the BDE team (BDE and BDE TL), the agreement HR approver(s) - employee code TL309
//                             (Purna Sir) by default, the same people the CRM and the agreement workflow name (AppSetting agreementWorkflow) -
//                             and a client's own login (its own company). Everybody else, Admins and Managers included, keeps every other
//                             part of the client record they had, but no phone, mobile, WhatsApp or e-mail of the client or its people.
//   warm()                    reads the approver logins (cached 5 minutes; the check itself stays synchronous for the response filters).
// Accounts' billing view (utils/clientRedact.js level 'billing') is not changed here.
// ---------------------------------------------------------------------------
const prisma = require('../db');

let approverIds = new Set();
let at = 0;
let loading = null;

async function load() {
  let codes = ['TL309'];
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: 'agreementWorkflow' } });
    const o = row ? JSON.parse(row.value) : {};
    if (Array.isArray(o.approvers) && o.approvers.length) codes = o.approvers.map((c) => String(c || '').trim()).filter(Boolean);
  } catch { /* the default approver */ }
  const wanted = [...new Set(codes.flatMap((c) => [c, c.toUpperCase()]))];
  const emps = await prisma.employee.findMany({ where: { employeeCode: { in: wanted } }, select: { userId: true } }).catch(() => []);
  approverIds = new Set(emps.map((e) => e.userId).filter(Boolean));
  at = Date.now();
}
function warm() {
  if (loading) return loading;
  if (at && Date.now() - at < 5 * 60000) return Promise.resolve();
  loading = load().catch(() => {}).finally(() => { loading = null; });
  return loading;
}
warm();

function seesClientContacts(user) {
  if (!user) return false;
  warm(); // refresh in the background; this answer uses the last read
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.id && approverIds.has(user.id)) return true;
  try {
    const S = require('./scope'); // eslint-disable-line global-require
    const role = S.clientViewRole(user); // the BDE TL counts as 'bde'
    if (role === 'bde' || role === 'client') return true;
  } catch { /* not allowed */ }
  return false;
}

// Every column of a Client row that is a way to reach the client or its people.
const CLIENT_REACH_FIELDS = [
  'contactPhone', 'contactEmail', 'contactWhatsApp', 'contactAltPhone', 'secondaryContactPhone', 'secondaryContactEmail',
  'recruitmentContactEmail', 'recruitmentContactPhone', 'billingContactEmail', 'billingContactPhone', 'landline',
  'companyEmail', 'billingEmail', 'invoiceEmail', 'agreementVerifyMobile', 'commPrimary', 'commSecondary', 'commChannels',
];

module.exports = { seesClientContacts, warm, CLIENT_REACH_FIELDS };
