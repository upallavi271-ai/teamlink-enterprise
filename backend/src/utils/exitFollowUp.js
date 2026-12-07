// ---------------------------------------------------------------------------
// EXIT FOLLOW-UP (HR gap area 13, 2026-12-05; questions 518-524). A section beside the Resignation screen.
//
// What HR needs to see AFTER somebody resigns or leaves: the kind of exit, whether it is one the company minds losing, how long the
// full and final settlement took, notice not served, company assets still with them, money paid for months after they left, early
// leavers, and whether their confidentiality duties were reminded. Worked out from records the app already keeps, plus what HR types
// here. Nothing here changes an exit, a settlement, an asset or a payment.
//   Who: HR, Admin and Super Admin only.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const exitDate = require('./exitDate');
const attrition = require('./attrition');
const PC = require('./payrollCycle');
const { selfFiled } = require('./resignationCancel');

const LEAVING = ['Notice Period', 'Exit Process'];
const KINDS = ['Resigned by choice', 'Asked to leave', 'Agreed by both', 'Contract or internship ended', 'Stopped coming', 'Retired', 'Other'];
const REGRET = ['Yes', 'No', 'Not sure'];
const RECOVERY = ['Nothing to recover', 'To recover', 'Recovered', 'Let off'];
const REHIRE = ['Yes', 'No', 'Only with approval'];
const SETTLE_DAYS = 30; // the same 30 days the HR audit check uses

const FIELDS = [
  { key: 'exitKind', type: 'select', options: KINDS, label: 'Kind of exit' },
  { key: 'regrettable', type: 'select', options: REGRET, label: 'A loss we mind' },
  { key: 'dutiesRemindedOn', type: 'date', label: 'Confidentiality duties reminded on' },
  { key: 'dutiesNote', type: 'text', label: 'How they were reminded', max: 500 },
  { key: 'recoveryStatus', type: 'select', options: RECOVERY, label: 'Recovery' },
  { key: 'recoveryFor', type: 'text', label: 'What is to be recovered', max: 500 },
  { key: 'recoveryAmount', type: 'money', label: 'Amount to recover (Rs)' },
  { key: 'recoveredAmount', type: 'money', label: 'Amount recovered (Rs)' },
  { key: 'note', type: 'long', label: 'Note' },
  { key: 'rehire', type: 'select', options: REHIRE, label: 'May be taken back' },
  { key: 'rehireReason', type: 'text', label: 'Why', max: 500 },
];

const monthsOf = (v) => Math.min(36, Math.max(3, Number.parseInt(v, 10) || 12));
const avg = (list) => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null);

// Everybody who left in the window, or has resigned and not left yet.
async function rows({ months } = {}) {
  const today = K.istToday();
  const from = K.addDays(today, -Math.round(monthsOf(months) * 30.5));
  const everyone = await attrition.people();
  const mine = everyone.filter((p) => (p.lwd && p.lwd >= from && (p.gone || LEAVING.includes(p.employmentStatus))) || (!p.gone && LEAVING.includes(p.employmentStatus)));
  const ids = mine.map((p) => p.id);
  const { cycle } = await PC.getSettings();
  const [records, follow, fnfs, assets, pay, awards] = await Promise.all([
    exitDate.liveRecords(ids),
    prisma.hrExitFollowUp.findMany({ where: { employeeId: { in: ids } } }),
    prisma.fnfRequest.findMany({ where: { employeeId: { in: ids } }, orderBy: { createdAt: 'asc' } }),
    prisma.asset.findMany({ where: { assignedToId: { in: ids } }, select: { assignedToId: true, assetCode: true, name: true } }),
    prisma.employeePayrollRun.findMany({ where: { employeeId: { in: ids }, netPay: { gt: 0 }, status: { notIn: ['DRAFT', 'REJECTED'] } }, select: { employeeId: true, month: true, netPay: true } }),
    prisma.incentiveAward.findMany({ where: { employeeId: { in: ids }, status: { in: ['Approved', 'Paid'] }, payMonth: { not: null } }, select: { employeeId: true, payMonth: true, amount: true, ruleName: true } }),
  ]);
  const followOf = new Map(follow.map((f) => [f.employeeId, f]));
  const fnfOf = new Map(fnfs.map((f) => [f.employeeId, f])); // the newest wins
  const dayOf = (v) => (v ? new Date(v.getTime() + 330 * 60000).toISOString().slice(0, 10) : null);

  const list = mine.map((p) => {
    const rec = records.get(p.id);
    const d = rec && rec.detail;
    const lwd = p.lwd || null;
    const left = !!lwd && lwd < today && (p.gone || LEAVING.includes(p.employmentStatus));
    const tenure = p.joined && lwd ? K.gap(p.joined, lwd) : null;
    const notice = d && d.noticePeriodDays != null ? d.noticePeriodDays : null;
    // notice served only means something for the person's own resignation: for an exit HR started, the date on the form is not when notice was given
    const hrStarted = !!d && !selfFiled(d);
    const served = d && !hrStarted && d.resignationDate && lwd && K.isDay(String(d.resignationDate).slice(0, 10)) ? Math.max(0, K.gap(String(d.resignationDate).slice(0, 10), lwd)) : null;
    const f = fnfOf.get(p.id) || null;
    const settledOn = f && f.processedAt ? dayOf(f.processedAt) : null;
    const settleDays = settledOn && lwd ? Math.max(0, K.gap(lwd, settledOn)) : null;
    const waitingDays = left && !settledOn ? K.gap(lwd, today) : null;
    // the pay month that holds the last working day (16th to 15th months included): only months after that one are "after leaving"
    const lastMonth = lwd ? [...((PC.monthOfDate(lwd, cycle) || {}).months || [lwd.slice(0, 7)])].sort().pop() : null;
    const after = lwd && left ? [
      ...pay.filter((x) => x.employeeId === p.id && x.month > lastMonth).map((x) => ({ what: 'Salary', month: x.month, amount: x.netPay })),
      ...awards.filter((x) => x.employeeId === p.id && x.payMonth > lastMonth).map((x) => ({ what: x.ruleName || 'Incentive', month: x.payMonth, amount: x.amount })),
    ] : [];
    const held = assets.filter((a) => a.assignedToId === p.id).map((a) => `${a.assetCode} ${a.name}`);
    return {
      employeeId: p.id, name: p.name, code: p.employeeCode, department: p.dept, designation: p.designation || '', joined: p.joined, lwd, left,
      reason: p.reason || '', tenureDays: tenure,
      early: left && tenure != null ? (tenure <= 90 ? 'Within 90 days' : tenure <= 180 ? '91 to 180 days' : null) : null,
      noticeDays: notice, hrStarted, servedDays: served, shortfallDays: notice != null && served != null && served < notice ? notice - served : 0,
      assets: held,
      settlement: f ? f.status : left ? 'No record' : null, settledOn, settleDays, waitingDays,
      paidAfter: after, paidAfterAmount: K.money(after.reduce((a, x) => a + x.amount, 0)),
      follow: followOf.get(p.id) || null,
    };
  }).sort((a, b) => String(b.lwd || '').localeCompare(String(a.lwd || '')));
  // people marked as left with no last working day cannot be placed in any period; say how many
  return { list, undated: everyone.filter((p) => p.undated).length };
}

const count = (list, key) => {
  const m = new Map();
  list.forEach((x) => { const k = key(x); m.set(k, (m.get(k) || 0) + 1); });
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, count: n }));
};

async function overview(user, query = {}) {
  if (!K.isHr(user)) return K.bad('Exit follow-up is for HR and Admin.', 403);
  const { list, undated } = await rows(query);
  const left = list.filter((x) => x.left);
  const settled = left.filter((x) => x.settleDays != null);
  const early = left.filter((x) => x.early);
  const money = (rowsOf, pick) => K.money(rowsOf.reduce((a, x) => a + (pick(x.follow) || 0), 0));
  const toRecover = list.filter((x) => x.follow && x.follow.recoveryStatus === 'To recover');
  return {
    months: monthsOf(query.months), kinds: KINDS, regret: REGRET, recovery: RECOVERY, rehire: REHIRE, settleLimit: SETTLE_DAYS,
    rows: list,
    summary: {
      left: left.length, leaving: list.length - left.length, undated,
      byKind: count(left, (x) => (x.follow && x.follow.exitKind) || 'Not marked'),
      regretted: left.filter((x) => x.follow && x.follow.regrettable === 'Yes').length,
      settled: settled.length, averageSettleDays: avg(settled.map((x) => x.settleDays)),
      settledLate: settled.filter((x) => x.settleDays > SETTLE_DAYS).length,
      waitingLate: left.filter((x) => x.waitingDays != null && x.waitingDays > SETTLE_DAYS).length,
      early90: early.filter((x) => x.early === 'Within 90 days').length,
      early180: early.filter((x) => x.early === '91 to 180 days').length,
      earlyByDepartment: count(early, (x) => x.department),
      hrStarted: list.filter((x) => x.hrStarted).length,
      notReminded: list.filter((x) => !(x.follow && x.follow.dutiesRemindedOn)).length,
      shortNotice: list.filter((x) => x.shortfallDays > 0).length,
      holdingAssets: left.filter((x) => x.assets.length).length,
      paidAfter: left.filter((x) => x.paidAfter.length).length,
      toRecover: money(toRecover, (f) => f.recoveryAmount) - money(toRecover, (f) => f.recoveredAmount),
      recovered: money(list.filter((x) => x.follow), (f) => f.recoveredAmount),
    },
  };
}

async function save(user, employeeId, body) {
  if (!K.isHr(user)) return K.bad('Exit follow-up is for HR and Admin.', 403);
  const person = await prisma.employee.findUnique({ where: { id: String(employeeId) }, select: { id: true, userId: true, employeeCode: true } });
  if (!person) return K.bad('That employee is not there any more.', 404);
  if (person.userId === user.id) return K.bad('Somebody else records your own exit.', 403);
  const old = await prisma.hrExitFollowUp.findUnique({ where: { employeeId: person.id } });
  const c = K.clean(FIELDS, body || {}, old);
  if (c.error) return c;
  if (c.data.recoveryStatus === 'To recover' && !c.data.recoveryFor) return K.bad('Write what is to be recovered.');
  if (c.data.recoveredAmount && c.data.recoveryAmount != null && c.data.recoveredAmount > c.data.recoveryAmount) return K.bad('More is shown as recovered than is to be recovered.');
  if (c.data.dutiesRemindedOn && c.data.dutiesRemindedOn > K.istToday()) return K.bad('The reminder date is in the future.');
  if (c.data.rehire && c.data.rehire !== 'Yes' && !c.data.rehireReason) return K.bad('Write why this person may not simply be taken back.');
  const data = { ...c.data, updatedByName: user.name || null };
  await prisma.hrExitFollowUp.upsert({ where: { employeeId: person.id }, create: { employeeId: person.id, ...data }, update: data });
  await K.audit(user, 'Exit follow-up saved', 'HrExitFollowUp', person.id, `${person.employeeCode || ''} ${data.exitKind || ''}`.trim());
  return { ok: true };
}

async function table(user, query = {}) {
  const o = await overview(user, query);
  if (o.error) return o;
  const f = (x) => x.follow || {};
  if (query.what === 'turnaround') {
    return {
      name: 'Settlement turnaround', headers: ['Employee code', 'Name', 'Department', 'Last working day', 'Settlement', 'Settled on', 'Days taken', 'Days waiting', `Over ${SETTLE_DAYS} days`],
      rows: o.rows.filter((x) => x.left).map((x) => [x.code, x.name, x.department, x.lwd, x.settlement, x.settledOn, x.settleDays, x.waitingDays, (x.settleDays ?? x.waitingDays ?? 0) > SETTLE_DAYS ? 'Yes' : 'No']),
    };
  }
  return {
    name: 'Exit follow-up',
    headers: ['Employee code', 'Name', 'Department', 'Joined', 'Last working day', 'Reason', 'Kind of exit', 'A loss we mind', 'Early leaver', 'Notice days', 'Served', 'Short by', 'Assets still held', 'Paid after leaving', 'Recovery', 'To recover', 'Recovered', 'Duties reminded on', 'May be taken back', 'Why'],
    rows: o.rows.map((x) => [x.code, x.name, x.department, x.joined, x.lwd, x.reason, f(x).exitKind, f(x).regrettable, x.early, x.noticeDays, x.servedDays, x.shortfallDays || '', x.assets.join('; '), x.paidAfterAmount || '', f(x).recoveryStatus, f(x).recoveryAmount, f(x).recoveredAmount, f(x).dutiesRemindedOn, f(x).rehire, f(x).rehireReason]),
  };
}

module.exports = { KINDS, overview, save, table };
