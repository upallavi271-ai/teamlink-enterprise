// ---------------------------------------------------------------------------
// CLIENT CRM DRILL-DOWNS (founder 2026-12-01: "vaati meedha click chesthey drill downs raavali (only dhaani related info raavali)"):
// a number on the Client CRM overview opens ITS OWN rows, not a client list -
//   requirements      the requirements of the clients in view (open ones for "Open requirements")
//   joinings          the people who joined at those clients (still working)
//   money             the unpaid invoices of those clients, with what is still due and how late
// The clients in view come from the page (its filters); only what this login may see is returned (utils/scope.js), and money only
// for a login that may see invoices (the Clients page's rule). POST /api/crm/staffing/drill { kind, clientIds, open }.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const CLOSED = ['CLOSED', 'CANCELLED'];
const ist = (d) => (d ? new Date(new Date(d).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) : null);

async function drill(user, { kind, clientIds, open } = {}) {
  const SC = require('../utils/scope'); // eslint-disable-line global-require
  const ids = (Array.isArray(clientIds) ? clientIds : []).map(String).slice(0, 5000);
  if (!ids.length) return { rows: [] };
  if (kind === 'requirements') {
    const reqs = await prisma.requirement.findMany({
      where: { AND: [SC.requirementWhere(user), { clientId: { in: ids } }, ...(open ? [{ status: { notIn: CLOSED } }] : [])] },
      select: { id: true, reqCode: true, title: true, status: true, department: true, openings: true, createdAt: true, recruiterId: true, tlId: true, client: { select: { id: true, name: true } }, _count: { select: { applications: true } } },
      orderBy: { createdAt: 'desc' }, take: 2000,
    });
    const uids = [...new Set(reqs.flatMap((r) => [r.recruiterId, r.tlId]).filter(Boolean))];
    const names = new Map((await prisma.user.findMany({ where: { id: { in: uids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const joined = new Map((await prisma.application.groupBy({ by: ['requirementId'], where: { requirementId: { in: reqs.map((r) => r.id) }, stage: { in: ['JOINED', 'HIRED'] } }, _count: { _all: true } })).map((g) => [g.requirementId, g._count._all]));
    return {
      rows: reqs.map((r) => ({
        id: r.id, code: r.reqCode, title: r.title, status: r.status, open: !CLOSED.includes(r.status), department: r.department, openings: r.openings,
        client: r.client.name, clientId: r.client.id, recruiter: names.get(r.recruiterId) || null, tl: names.get(r.tlId) || null,
        added: ist(r.createdAt), candidates: r._count.applications, joined: joined.get(r.id) || 0,
      })),
    };
  }
  if (kind === 'joinings') {
    // the Clients page's Joined number: a person whose joining record says Dropped is left out (utils/joinedRule.js)
    const leftOut = await require('../utils/joinedRule').excludedIds(); // eslint-disable-line global-require
    const apps = await prisma.application.findMany({
      where: { AND: [SC.applicationWhere ? SC.applicationWhere(user) : {}, { stage: { in: ['JOINED', 'HIRED'] } }, { requirement: { clientId: { in: ids } } }, ...(leftOut.size ? [{ id: { notIn: [...leftOut] } }] : [])] },
      select: { id: true, joiningDate: true, joinedAt: true, ownerRecruiterId: true, candidateId: true, candidate: { select: { name: true } }, requirement: { select: { reqCode: true, title: true, department: true, client: { select: { id: true, name: true } } } } },
      take: 5000,
    });
    const uids = [...new Set(apps.map((a) => a.ownerRecruiterId).filter(Boolean))];
    const names = new Map((await prisma.user.findMany({ where: { id: { in: uids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return {
      rows: apps.map((a) => ({
        id: a.id, candidateId: a.candidateId, candidate: a.candidate.name, joinedOn: String(a.joiningDate || ist(a.joinedAt) || '').slice(0, 10) || null,
        client: a.requirement.client.name, clientId: a.requirement.client.id, requirement: `${a.requirement.reqCode || ''} ${a.requirement.title}`.trim(), department: a.requirement.department,
        recruiter: names.get(a.ownerRecruiterId) || null,
      })).sort((x, y) => String(y.joinedOn || '').localeCompare(String(x.joinedOn || ''))),
    };
  }
  if (kind === 'money') {
    const { can } = require('../middleware/auth'); // eslint-disable-line global-require
    if (!(await can(user, 'accounts', 'accounts', 'Invoices', 'view'))) return { rows: [], hidden: true };
    const { invoiceOutstanding, invoiceTotal } = require('../utils/accounts'); // eslint-disable-line global-require
    const inv = await prisma.invoice.findMany({
      where: { AND: [SC.invoiceWhere(user), { clientId: { in: ids } }, { status: { not: 'Cancelled' } }] }, // a cancelled invoice is owed by nobody
      select: { id: true, invoiceNumber: true, status: true, invoiceDate: true, dueDate: true, amount: true, gst: true, tds: true, receivedAmount: true, clientId: true, client: { select: { name: true, agreementStatus: true } }, candidate: { select: { name: true } } },
      take: 5000,
    });
    // founder 2026-12-08 ("agreement leni vaallaki ... invoice ki"): an invoice of a client with no signed agreement says so (only on this
    // screen, never on the invoice the client gets); the step is the agreement workflow's (utils/agreementWorkflow.js)
    const AW = require('../utils/agreementWorkflow'); // eslint-disable-line global-require
    const wfOf = await AW.loadRows([...new Set(inv.map((i) => i.clientId).filter(Boolean))]).catch(() => new Map());
    const unsignedOf = (i) => {
      if (!i.client) return null;
      const st = AW.stageOf(i.client, wfOf.get(i.clientId) || null);
      return ['SIGNED', 'ACTIVE'].includes(st) ? null : AW.labelOf(st, null);
    };
    const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    const rows = inv.map((i) => {
      const owed = Math.max(0, invoiceOutstanding(i));
      const due = i.dueDate ? String(i.dueDate).slice(0, 10) : null;
      const late = owed > 0.5 && due && due < today ? Math.floor((Date.parse(today) - Date.parse(due)) / 86400000) : 0;
      return { id: i.id, number: i.invoiceNumber, client: i.client ? i.client.name : '', clientId: i.clientId, candidate: i.candidate ? i.candidate.name : null, invoiceDate: i.invoiceDate ? String(i.invoiceDate).slice(0, 10) : null, dueDate: due, total: Math.round(invoiceTotal(i)), received: Math.round(Number(i.receivedAmount || 0)), outstanding: Math.round(owed), daysLate: late, status: i.status, noAgreement: unsignedOf(i) };
    }).filter((r) => r.outstanding > 0.5).sort((a, b) => b.daysLate - a.daysLate || b.outstanding - a.outstanding);
    return { rows };
  }
  return { rows: [] };
}

module.exports = { drill };
