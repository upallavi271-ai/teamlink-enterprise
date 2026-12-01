// ---------------------------------------------------------------------------
// THE CRM AGENT ON THE CLIENT (STAFFING) SIDE (founder 2026-12-01: in the Client CRM "how many clients are there" answered
// "0 accounts" - the CRM's own product accounts). With the Client CRM open (side = 'client'), or when the question names the
// staffing side, questions about clients, requirements, agreements, joinings and BDEs are answered from the ATS tables, counted
// the way the ATS Clients page counts them:
//   status    Active / New (no requirement yet) / Inactive / Paused - "New" = an active client with no requirement ever and no
//             Active agreement (pages/Clients.jsx statusOf)
//   agreement signed (SIGNED / ACTIVE) or unsigned, over the clients that are not Inactive / Archived (the Clients page's view)
//   requirements open (anything not CLOSED / CANCELLED) and closed, by the requirement's department
// Only what this login may see (utils/scope.js clientWhere / requirementWhere). null = not a staffing question.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const DEPTS = [[/\bedu(cation)?\b|\bcolleges?\b/i, 'Education'], [/\bmed(ical)?\b|\bhospitals?\b/i, 'Medical'], [/\bmfg\b|\bmanufactur\w*|\bnon[- ]?it\b/i, 'Manufacturing']];
const SIGNED = ['SIGNED', 'ACTIVE'];
const CLOSED = ['CLOSED', 'CANCELLED'];

function statusOf(c, jobs) {
  const s = String(c.status || '').trim();
  if (['Paused', 'Suspended'].includes(s)) return 'Paused';
  if (s === 'Archived' || s === 'Inactive') return s;
  if (!(jobs > 0) && c.agreementStatus !== 'ACTIVE') return 'New';
  return 'Active';
}
const istMonth = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);
const n = (x) => Number(x || 0).toLocaleString('en-IN');

async function answer(user, question, { side } = {}) {
  const q = String(question || '').toLowerCase();
  const staffing = side === 'client' || /\bstaffing\b|\bats\b/.test(q);
  if (!staffing) return null;
  const SC = require('../utils/scope'); // eslint-disable-line global-require
  const dept = (DEPTS.find(([re]) => re.test(q)) || [])[1] || null;
  const deptWord = dept ? ` in ${dept === 'Manufacturing' ? 'Non IT MFG' : dept}` : '';
  const clientWhere = { AND: [SC.clientWhere(user), { status: { not: 'Archived' } }, ...(dept ? [{ ownerDepartment: dept }] : [])] };

  // requirements (open / closed)
  if (/\b(req|reqs|requirements?|jobs?|openings?|vacanc\w*|positions?)\b/.test(q)) {
    const rows = await prisma.requirement.groupBy({ by: ['department', 'status'], where: { AND: [SC.requirementWhere(user), ...(dept ? [{ department: dept === 'Manufacturing' ? { in: ['Manufacturing', 'Non IT Medical'] } : dept }] : [])] }, _count: { _all: true } });
    const by = new Map();
    rows.forEach((r) => { const k = r.department || 'No department'; const o = by.get(k) || { open: 0, closed: 0 }; if (CLOSED.includes(String(r.status))) o.closed += r._count._all; else o.open += r._count._all; by.set(k, o); });
    const open = [...by.values()].reduce((s, o) => s + o.open, 0); const closed = [...by.values()].reduce((s, o) => s + o.closed, 0);
    const lines = [...by.entries()].sort((a, b) => b[1].open - a[1].open).map(([d, o]) => `• ${d}: ${n(o.open)} open, ${n(o.closed)} closed`);
    return { intent: 'staffing-requirements', text: [`Requirements${deptWord}: ${n(open)} open, ${n(closed)} closed (${n(open + closed)} in all)`, ...lines].join('\n'), items: [] };
  }

  const clients = await prisma.client.findMany({ where: clientWhere, select: { id: true, name: true, status: true, agreementStatus: true, ownerDepartment: true, bdeOwner: true, _count: { select: { requirements: true } } } });
  const st = clients.map((c) => ({ c, s: statusOf(c, c._count.requirements) }));

  // joinings
  if (/\bjoin(ed|ing|ings|s)?\b/.test(q)) {
    const month = /\b(this )?month\b/.test(q);
    const ids = clients.map((c) => c.id);
    const where = { stage: { in: ['JOINED', 'HIRED'] }, requirement: { clientId: { in: ids } } };
    const all = await prisma.application.findMany({ where, select: { joinedAt: true, joiningDate: true } });
    const m = istMonth();
    const list = month ? all.filter((a) => String(a.joiningDate || (a.joinedAt ? new Date(new Date(a.joinedAt).getTime() + 5.5 * 3600e3).toISOString() : '')).slice(0, 7) === m) : all;
    return { intent: 'staffing-joinings', text: `${month ? `Joinings this month (${m})` : 'Joinings, all time'}${deptWord}: ${n(list.length)} (still working; people who left later are not counted)`, items: [] };
  }

  // agreements
  if (/\b(agreements?|signed|unsigned|sign)\b/.test(q)) {
    const view = st.filter((x) => x.s !== 'Inactive');
    const signed = view.filter((x) => SIGNED.includes(String(x.c.agreementStatus).toUpperCase())).length;
    return { intent: 'staffing-agreements', text: `Agreements${deptWord} (clients not inactive: ${n(view.length)}): ${n(signed)} signed, ${n(view.length - signed)} unsigned`, items: [] };
  }

  // BDEs
  if (/\bbdes?\b|client managers?/.test(q)) {
    const by = new Map();
    clients.forEach((c) => { const k = c.bdeOwner || 'No BDE yet'; by.set(k, (by.get(k) || 0) + 1); });
    return { intent: 'staffing-bdes', text: [`Clients by BDE${deptWord}:`, ...[...by.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `• ${k}: ${n(v)}`)].join('\n'), items: [] };
  }

  // clients (also the default: "what is the client crm", "how many clients")
  const count = (s) => st.filter((x) => x.s === s).length;
  const byDept = new Map();
  if (!dept) clients.forEach((c) => { const k = c.ownerDepartment === 'Manufacturing' ? 'Non IT MFG' : (c.ownerDepartment || 'No department'); byDept.set(k, (byDept.get(k) || 0) + 1); });
  const lines = [
    `• Active: ${n(count('Active'))}`, `• New (no requirement yet): ${n(count('New'))}`, `• Inactive: ${n(count('Inactive'))}`, count('Paused') ? `• Paused: ${n(count('Paused'))}` : null,
    ...[...byDept.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `• ${k}: ${n(v)} clients`),
  ].filter(Boolean);
  const intro = /what is|what's|explain/.test(q) ? 'The Client CRM is the staffing side: the clients we hire for, with their agreements, requirements, BDEs and follow-ups, read from the ATS.\n' : '';
  return { intent: 'staffing-clients', text: `${intro}Clients${deptWord}: ${n(clients.length)}\n${lines.join('\n')}`, items: [] };
}

module.exports = { answer };
