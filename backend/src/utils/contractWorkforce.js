// ---------------------------------------------------------------------------
// CONTRACT AND MANPOWER VENDORS (HR gap area 10, 2026-12-04; questions 257-267, 492, 537). A section inside Administration > HR audit
// checks: the contractors, their licences and registrations, the workers they supply, the monthly person-days, PF / ESIC challans and
// invoice check, periodic ratings, and the lists of what is missing. HR's own register: no pay is worked out and no bill is paid or
// blocked from here. HR, Admin and the Super Admin change it; whoever opens the HR audit checks reads it.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const { withoutSystemAccounts } = require('./systemAccounts');

const KEY = 'contract.settings';
const DEFAULTS = { principalRegNo: '', principalRegOn: '', soonDays: 60 };

const CONTRACTOR_FIELDS = [
  { key: 'name', type: 'text', required: true, label: 'Contractor name' }, { key: 'services', type: 'text', required: true, label: 'What they supply' },
  { key: 'contactName', type: 'text', label: 'Contact person' }, { key: 'contactPhone', type: 'text', label: 'Phone' },
  { key: 'licenceNo', type: 'text', label: 'Labour licence number' }, { key: 'licenceExpires', type: 'date', label: 'Licence valid till' },
  { key: 'pfCode', type: 'text', label: 'PF code' }, { key: 'esiCode', type: 'text', label: 'ESIC code' }, { key: 'gstin', type: 'text', label: 'GSTIN' },
  { key: 'insuranceExpires', type: 'date', label: 'Insurance valid till' }, { key: 'agreementStart', type: 'date', label: 'Agreement from' }, { key: 'agreementEnd', type: 'date', label: 'Agreement till' },
  { key: 'billingBasis', type: 'select', options: ['Per person per day', 'Per person per month', 'Fixed fee', 'Other'], label: 'Billing basis' }, { key: 'note', type: 'long', label: 'Note' }, { key: 'active', type: 'bool', label: 'Active' },
];
const WORKER_FIELDS = [
  { key: 'contractorId', type: 'text', required: true, label: 'Contractor' }, { key: 'name', type: 'text', required: true, label: 'Worker name' }, { key: 'role', type: 'text', required: true, label: 'Work they do' },
  { key: 'core', type: 'bool', label: 'Core work of the company' }, { key: 'startOn', type: 'date', required: true, label: 'Started on' }, { key: 'endOn', type: 'date', label: 'Ended on' },
  { key: 'dayRate', type: 'money', label: 'Billing rate per day' }, { key: 'uan', type: 'text', label: 'UAN' }, { key: 'esiNo', type: 'text', label: 'ESIC number' },
  { key: 'inductionOn', type: 'date', label: 'Induction done on' }, { key: 'policiesAcceptedOn', type: 'date', label: 'Company policies accepted on' }, { key: 'reviewedOn', type: 'date', label: 'Contract-labour review on' },
];
const MONTH_FIELDS = [
  { key: 'contractorId', type: 'text', required: true, label: 'Contractor' }, { key: 'month', type: 'month', required: true, label: 'Month' },
  { key: 'personDays', type: 'money', required: true, label: 'Person-days worked' }, { key: 'attendanceRef', type: 'text', label: 'Attendance sheet or proof' },
  { key: 'pfChallanNo', type: 'text', label: 'PF challan number' }, { key: 'pfPaidOn', type: 'date', label: 'PF paid on' }, { key: 'esiChallanNo', type: 'text', label: 'ESIC challan number' }, { key: 'esiPaidOn', type: 'date', label: 'ESIC paid on' },
  { key: 'invoiceNo', type: 'text', label: 'Invoice number' }, { key: 'invoiceAmount', type: 'money', label: 'Invoice amount' }, { key: 'note', type: 'long', label: 'Note' },
];
const REVIEW_FIELDS = [
  { key: 'contractorId', type: 'text', required: true, label: 'Contractor' }, { key: 'onDate', type: 'date', required: true, label: 'Reviewed on' },
  { key: 'quality', type: 'int', min: 1, max: 5, required: true, label: 'Quality of people (1-5)' }, { key: 'timeliness', type: 'int', min: 1, max: 5, required: true, label: 'On time (1-5)' },
  { key: 'compliance', type: 'int', min: 1, max: 5, required: true, label: 'Compliance papers (1-5)' }, { key: 'note', type: 'long', label: 'Note' },
];
const KINDS = {
  contractors: { model: 'contractor', entity: 'Contractor', fields: CONTRACTOR_FIELDS, words: (r) => r.name },
  workers: { model: 'contractWorker', entity: 'ContractWorker', fields: WORKER_FIELDS, words: (r) => r.name },
  months: { model: 'contractorMonth', entity: 'ContractorMonth', fields: MONTH_FIELDS, words: (r) => `${r.month}, ${r.personDays} person-days` },
  reviews: { model: 'contractorReview', entity: 'ContractorReview', fields: REVIEW_FIELDS, words: (r) => r.onDate },
};

async function save(user, kind, id, body) {
  const k = KINDS[kind];
  if (!k) return K.bad('There is no such register.', 404);
  if (!K.isHr(user)) return K.bad('Only HR and Admin change this.', 403);
  const contractorId = body.contractorId || (id && (await prisma[k.model].findUnique({ where: { id } }) || {}).contractorId);
  if (kind !== 'contractors' && !(contractorId && await prisma.contractor.findUnique({ where: { id: String(contractorId) } }))) return K.bad('Choose the contractor.');
  if (kind === 'months') {
    const month = body.month || null;
    const clash = month ? await prisma.contractorMonth.findFirst({ where: { contractorId: String(contractorId), month, id: id ? { not: id } : undefined } }) : null;
    if (clash) return K.bad('That month is already recorded for this contractor. Change that line.', 409);
  }
  const extra = kind === 'contractors' && body.active === undefined && !id ? { active: true } : {};
  return K.save(user, k.model, k.entity, k.fields, id, body, extra, k.words);
}
async function remove(user, kind, id) {
  const k = KINDS[kind];
  if (!k) return K.bad('There is no such register.', 404);
  if (!K.isHr(user)) return K.bad('Only HR and Admin change this.', 403);
  if (kind === 'contractors' && (await prisma.contractWorker.count({ where: { contractorId: id } })) + (await prisma.contractorMonth.count({ where: { contractorId: id } }))) return K.bad('This contractor has workers or months on record. Mark it not active instead.', 409);
  return K.remove(user, k.model, k.entity, id, k.words);
}
async function saveSettings(user, body) {
  if (!K.isHr(user)) return K.bad('Only HR and Admin change this.', 403);
  const c = K.clean([{ key: 'principalRegNo', type: 'text', label: 'Registration number' }, { key: 'principalRegOn', type: 'date', label: 'Registered on' }, { key: 'soonDays', type: 'int', min: 1, max: 365, required: true, label: 'Warn before (days)' }], body || {}, await K.setting(KEY, DEFAULTS));
  if (c.error) return c;
  return { settings: await K.saveSetting(user, KEY, c.data, 'Contract labour settings changed') };
}

async function overview() {
  const [cfg, contractors, workers, months, reviews] = await Promise.all([
    K.setting(KEY, DEFAULTS), prisma.contractor.findMany({ orderBy: { name: 'asc' } }), prisma.contractWorker.findMany({ orderBy: { startOn: 'desc' } }),
    prisma.contractorMonth.findMany({ orderBy: [{ month: 'desc' }] }), prisma.contractorReview.findMany({ orderBy: { onDate: 'desc' } }),
  ]);
  const today = K.istToday();
  const soon = K.addDays(today, cfg.soonDays || 60);
  const lastMonth = new Date(Date.parse(`${today.slice(0, 7)}-01T00:00:00Z`) - 86400000).toISOString().slice(0, 7);
  const nameOf = new Map(contractors.map((c) => [c.id, c.name]));
  const active = contractors.filter((c) => c.active);
  const working = workers.filter((w) => !w.endOn || w.endOn >= today);
  const issues = [];
  const issue = (kind, who, words) => issues.push({ kind, who, words });
  if (active.length && !cfg.principalRegNo) issue('Company', 'Principal employer', 'The principal employer registration number is not recorded.');
  active.forEach((c) => {
    for (const [key, label] of [['licenceExpires', 'Labour licence'], ['insuranceExpires', 'Insurance'], ['agreementEnd', 'Agreement']]) { // eslint-disable-line no-restricted-syntax
      if (!c[key]) issue('Papers', c.name, `${label}: no date on record.`);
      else if (c[key] < today) issue('Expired', c.name, `${label} ended on ${c[key]}.`);
      else if (c[key] <= soon) issue('Ending soon', c.name, `${label} ends on ${c[key]}.`);
    }
    if (!c.licenceNo) issue('Papers', c.name, 'Labour licence number missing.');
    if (!c.pfCode || !c.esiCode) issue('Papers', c.name, 'PF or ESIC code missing.');
    const m = months.find((x) => x.contractorId === c.id && x.month === lastMonth);
    const supplied = workers.some((w) => w.contractorId === c.id && w.startOn.slice(0, 7) <= lastMonth && (!w.endOn || w.endOn.slice(0, 7) >= lastMonth));
    if (supplied && !m) issue('Month missing', c.name, `Nothing recorded for ${lastMonth}.`);
    if (m && (!m.pfChallanNo || !m.esiChallanNo)) issue('Challan missing', c.name, `${lastMonth}: PF or ESIC challan not recorded.`);
  });
  working.forEach((w) => {
    const days = K.gap(w.startOn, today);
    if (w.core && days > 240 && !(w.reviewedOn && w.reviewedOn >= K.addDays(today, -365))) issue('Over 240 days', `${w.name} (${nameOf.get(w.contractorId) || ''})`, `Core work for ${days} days with no contract-labour review in the last year.`);
    if (!w.uan || !w.esiNo) issue('Worker numbers', `${w.name} (${nameOf.get(w.contractorId) || ''})`, 'UAN or ESIC number missing.');
    if (!w.inductionOn || !w.policiesAcceptedOn) issue('Induction', `${w.name} (${nameOf.get(w.contractorId) || ''})`, 'Induction or policy acceptance not recorded.');
  });
  // invoice against days worked, where billing is per day and rates are known
  const monthView = months.map((m) => {
    const c = contractors.find((x) => x.id === m.contractorId);
    const rates = workers.filter((w) => w.contractorId === m.contractorId && w.dayRate).map((w) => w.dayRate);
    const rate = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null;
    const expected = c && c.billingBasis === 'Per person per day' && rate ? Math.round(rate * m.personDays) : null;
    const differs = expected !== null && m.invoiceAmount ? Math.round(((m.invoiceAmount - expected) / expected) * 100) : null;
    if (differs !== null && Math.abs(differs) > 5) issue('Invoice', c.name, `${m.month}: invoice ${m.invoiceAmount} is ${differs > 0 ? 'above' : 'below'} the days worked (about ${expected}).`);
    return { ...m, contractor: nameOf.get(m.contractorId) || '', expected, differsPct: differs };
  });
  const card = contractors.map((c) => {
    const mine = reviews.filter((r) => r.contractorId === c.id);
    const avg = (k) => (mine.length ? Math.round((mine.reduce((n, r) => n + r[k], 0) / mine.length) * 10) / 10 : null);
    return { id: c.id, name: c.name, workers: working.filter((w) => w.contractorId === c.id).length, reviews: mine.length, quality: avg('quality'), timeliness: avg('timeliness'), compliance: avg('compliance'), lastReview: mine[0] ? mine[0].onDate : '', openIssues: issues.filter((i) => i.who === c.name || i.who.endsWith(`(${c.name})`)).length };
  });
  // the same amount on the same day from two different vendors: worth a look before it is paid twice
  const bills = await prisma.vendorBillSubmission.findMany({ where: { status: { not: 'REJECTED' }, withdrawnAt: null }, select: { id: true, vendorId: true, total: true, billDate: true, billCode: true, vendor: { select: { name: true } } } }).catch(() => []);
  const seen = new Map();
  bills.forEach((b) => { const k = `${b.billDate}|${Math.round(b.total * 100)}`; if (!seen.has(k)) seen.set(k, []); seen.get(k).push(b); });
  const sameBills = [...seen.values()].filter((l) => new Set(l.map((b) => b.vendorId)).size > 1).map((l) => ({ date: l[0].billDate, amount: l[0].total, bills: l.map((b) => `${b.vendor ? b.vendor.name : ''} ${b.billCode}`) }));
  // recruitment agencies, from the partner portal's own records
  const partners = await prisma.partner.findMany({ select: { id: true, name: true, status: true, agreementTo: true, submissions: { select: { status: true, duplicateReason: true } } } }).catch(() => []);
  const agencies = partners.map((p) => {
    const n = p.submissions.length;
    const count = (re) => p.submissions.filter((s) => re.test(s.status || '')).length;
    const dup = p.submissions.filter((s) => s.duplicateReason).length;
    return { name: p.name, status: p.status, submitted: n, selected: count(/select|offer|join/i), joined: count(/join/i), duplicates: dup, duplicatePct: n ? Math.round((dup / n) * 100) : null, agreementTo: p.agreementTo ? String(p.agreementTo instanceof Date ? p.agreementTo.toISOString() : p.agreementTo).slice(0, 10) : '' };
  });
  // contract-type staff in TeamLink itself, for the same eye
  const own = await prisma.employee.findMany({ where: withoutSystemAccounts({ employeeType: 'Contract' }), select: { id: true, name: true, employeeCode: true, dateOfJoining: true, employmentStatus: true } });
  return {
    settings: cfg, contractors, workers: workers.map((w) => ({ ...w, contractor: nameOf.get(w.contractorId) || '', days: K.gap(w.startOn, w.endOn || today) })), months: monthView,
    reviews: reviews.map((r) => ({ ...r, contractor: nameOf.get(r.contractorId) || '' })), scorecard: card, issues, sameBills, agencies,
    counts: { contractors: active.length, workers: working.length, issues: issues.length, ownContractStaff: own.filter((e) => !['Exited', 'Relieved', 'Terminated'].includes(e.employmentStatus)).length },
  };
}

async function table(what) {
  const o = await overview();
  const T = {
    contractors: { name: 'Contractors', headers: ['Name', 'Supplies', 'Licence', 'Licence till', 'PF code', 'ESIC code', 'Agreement till', 'Active'], rows: o.contractors.map((c) => [c.name, c.services, c.licenceNo, c.licenceExpires, c.pfCode, c.esiCode, c.agreementEnd, c.active ? 'Yes' : 'No']) },
    workers: { name: 'Contract workers', headers: ['Worker', 'Contractor', 'Work', 'Core', 'Started', 'Ended', 'Days', 'UAN', 'ESIC', 'Induction', 'Policies accepted'], rows: o.workers.map((w) => [w.name, w.contractor, w.role, w.core ? 'Yes' : 'No', w.startOn, w.endOn, w.days, w.uan, w.esiNo, w.inductionOn, w.policiesAcceptedOn]) },
    months: { name: 'Contractor months and challans', headers: ['Month', 'Contractor', 'Person-days', 'PF challan', 'PF paid', 'ESIC challan', 'ESIC paid', 'Invoice', 'Amount', 'Expected', 'Difference %'], rows: o.months.map((m) => [m.month, m.contractor, m.personDays, m.pfChallanNo, m.pfPaidOn, m.esiChallanNo, m.esiPaidOn, m.invoiceNo, m.invoiceAmount, m.expected, m.differsPct]) },
    issues: { name: 'Contract compliance issues', headers: ['Kind', 'Who', 'What is wrong'], rows: o.issues.map((i) => [i.kind, i.who, i.words]) },
  };
  return T[what] || null;
}

module.exports = { KINDS, overview, save, remove, saveSettings, table };
